import {
  createUIMessageStream,
  dynamicTool,
  generateId,
  isStepCount,
  jsonSchema,
  streamText,
  toUIMessageStream,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  type UIMessage,
  type UIMessageStreamWriter,
} from "ai";
import type { ToolName, ToolOutput } from "@/lib/mcp/contracts";
import { buildInstructions, type GenieProfile, type Suggestion } from "./prompt";
import type { Toolbox, ToolResult } from "./tools";
import { addRestrictions, clarifyingQuestion, classifyReply, NO_RESTRICTIONS, type Restrictions } from "./understand";

type Preview = ToolOutput<"preview_order">;

export type ChatState = {
  /** The preview on screen that a yes would apply to. */
  pending?: { id: string; total: number; budget: number; reasons: string[]; stage: "first" | "second" };
  restrictions: Restrictions;
  suggestions: Suggestion[];
};
export const NEW_CHAT: ChatState = { restrictions: NO_RESTRICTIONS, suggestions: [] };

export type TurnMetadata = {
  model: string | null;
  toolCalls: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
};
export type GenieMessage = UIMessage<TurnMetadata>;

export type TurnInput = {
  text: string;
  history: GenieMessage[];
  state: ChatState;
  profile: GenieProfile;
  toolbox: Toolbox;
  models: { id: string; model: LanguageModel }[];
  onSave: (messages: GenieMessage[], state: ChatState) => Promise<void>;
};

const MAX_STEPS = 10;
const rupees = (amount: number) => `₹${amount}`;

export function previewText(preview: Preview): string {
  const items = preview.items.map((i) => `- ${i.quantity} × ${i.name}: ${rupees(i.line_total)}`).join("\n");
  const notes: string[] = [];
  if (preview.extra_confirmation_reasons.includes("OVER_BUDGET")) notes.push(`above your ${rupees(preview.budget)} budget`);
  if (preview.extra_confirmation_reasons.includes("ABOVE_2000")) notes.push("above ₹2000");
  return [
    `**Your order from ${preview.restaurant.name}**`,
    items,
    `**Total ${rupees(preview.total)}**, arriving in about ${preview.eta_minutes} minutes at ${preview.delivery_address}.`,
    notes.length ? `This is ${notes.join(" and ")}, so I'll check with you once more before ordering.` : "",
    "Reply **yes** to place it, or tell me what to change.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Runs one user message. The order itself is only ever placed here, by code, after a clear yes. */
export function runTurn(input: TurnInput) {
  const started = Date.now();
  const state: ChatState = structuredClone(input.state);
  const metadata: TurnMetadata = { model: null, toolCalls: 0, latencyMs: 0, inputTokens: 0, outputTokens: 0 };
  const userMessage: GenieMessage = { id: generateId(), role: "user", parts: [{ type: "text", text: input.text }] };
  const originalMessages = [...input.history, userMessage];

  return createUIMessageStream<GenieMessage>({
    originalMessages,
    generateId,
    onError: (error) => {
      console.error("Genie turn failed", error);
      return "Something went wrong. Nothing was ordered. Please try again.";
    },
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      try {
        await respond({ ...input, state, metadata, writer });
      } finally {
        metadata.latencyMs = Date.now() - started;
        writer.write({ type: "finish", messageMetadata: metadata });
      }
    },
    onEnd: ({ messages }) => input.onSave(messages, state),
  });
}

type Context = TurnInput & { metadata: TurnMetadata; writer: UIMessageStreamWriter<GenieMessage> };

async function respond(ctx: Context): Promise<void> {
  const { state, text, writer } = ctx;
  const say: Say = (message) => {
    const id = generateId();
    writer.write({ type: "text-start", id });
    writer.write({ type: "text-delta", id, delta: message });
    writer.write({ type: "text-end", id });
  };
  /** A tool call made by code, shown in the chat like any other. */
  const callVisibly: CallVisibly = async (toolName, args) => {
    const toolCallId = generateId();
    ctx.metadata.toolCalls += 1;
    writer.write({ type: "tool-input-available", toolCallId, toolName, input: args, dynamic: true });
    const result = await ctx.toolbox.call(toolName, args);
    writer.write({ type: "tool-output-available", toolCallId, output: result, dynamic: true });
    return result;
  };

  const pending = state.pending;
  if (pending) {
    const reply = classifyReply(text);
    if (reply === "yes") return confirm(ctx, pending, callVisibly, say);
    if (reply === "unclear") return say("Just to be sure: reply **yes** to place this order, or tell me what to change.");
    delete state.pending;
    if (reply === "no") return say("No problem, nothing was ordered. Your cart is still saved. What would you like to change?");
  }

  if (["yes", "unclear"].includes(classifyReply(text)) && offeredSeveral(textOf(ctx.history.at(-1)), state.suggestions)) {
    return say(WHICH_ONE);
  }

  state.restrictions = addRestrictions(state.restrictions, text);
  const cart = await callVisibly("view_cart", {});
  if (!cart.ok) return say(cart.error.message);

  const question = clarifyingQuestion(text, {
    cartEmpty: cart.data.items.length === 0,
    hasSuggestions: state.suggestions.length > 0 || endsWithQuestion(ctx.history.at(-1)),
  });
  if (question) return say(question);

  const run: AgentRun = { cartChanged: false };
  if (CHECKOUT.test(text) && cart.data.items.length > 0) {
    run.cartChanged = true; // no choice to make, so go straight to the preview below
    return finish(ctx, run, callVisibly, say);
  }
  const answered = await runAgent(ctx, cart.data, run);
  if (!answered) {
    return say("I can't reach my language model right now, so I couldn't work on that. Nothing was ordered. Please try again in a minute.");
  }

  return finish(ctx, run, callVisibly, say);
}

const CHECKOUT = /^(?:please )?(?:check ?out|(?:preview|review|show)(?: me)?(?: my| the)? order)(?: please)?[.!]*$/i;

type CallVisibly = <T extends ToolName>(name: T, args: Record<string, unknown>) => Promise<ToolResult<T>>;
type Say = (message: string) => void;

async function finish({ state }: Context, run: AgentRun, callVisibly: CallVisibly, say: Say): Promise<void> {
  // Every cart change ends with a preview, even when the model forgets.
  if (run.cartChanged && !run.preview && !run.previewRefused) {
    const result = await callVisibly("preview_order", limitArgs(state.restrictions));
    if (result.ok) run.preview = result.data;
    else if (result.error.code !== "CART_EMPTY") say(result.error.message);
  }
  if (run.preview) {
    const { confirmation_id, total, budget, extra_confirmation_reasons } = run.preview;
    state.pending = { id: confirmation_id, total, budget, reasons: extra_confirmation_reasons, stage: "first" };
    say(previewText(run.preview));
  }
}

const endsWithQuestion = (message?: GenieMessage) => message?.role === "assistant" && textOf(message).trim().endsWith("?");
const textOf = (message?: GenieMessage) =>
  (message?.parts ?? []).map((part) => (part.type === "text" ? part.text : "")).filter(Boolean).join("\n");

const WHICH_ONE = "Which one would you like? Tell me its name or its place in the list.";

/** True when Genie's last message left a choice open, so a bare yes does not say which dish. */
export function offeredSeveral(reply: string, suggestions: { name: string }[]): boolean {
  if (reply.trim() === WHICH_ONE) return true;
  const lines = reply.trim().split("\n");
  const question = lines.at(-1)!;
  const options = lines.filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line));
  // "Shall I add the Masala Dosa?" names one dish, so a yes to it is clear.
  return question.trim().endsWith("?") && options.length > 1 && !suggestions.some((s) => question.includes(s.name));
}
const limitArgs = (r: Restrictions) => (r.maxTotal === undefined ? {} : { max_total: r.maxTotal });

/** Handles a clear yes to the preview on screen, including the second yes for large orders. */
async function confirm(
  { state }: Context,
  pending: NonNullable<ChatState["pending"]>,
  callVisibly: CallVisibly,
  say: Say,
): Promise<void> {
  const extra = pending.stage === "second" ? { confirmed: true, total: pending.total, reasons: pending.reasons } : undefined;
  const result = await callVisibly("place_order", {
    confirmation_id: pending.id,
    ...(extra ? { additional_confirmation: extra } : {}),
  });
  if (result.ok) {
    const order = result.data;
    delete state.pending;
    state.restrictions = NO_RESTRICTIONS;
    state.suggestions = [];
    return say(
      `Order placed with ${order.restaurant.name} for ${rupees(order.total)}. It should arrive in about ${order.eta_minutes} minutes. I'll keep the status updated here.`,
    );
  }
  if (result.error.code === "ADDITIONAL_CONFIRMATION_REQUIRED" && pending.stage === "first") {
    state.pending = { ...pending, stage: "second" };
    const why = [
      pending.reasons.includes("OVER_BUDGET") ? `above your ${rupees(pending.budget)} budget` : "",
      pending.reasons.includes("ABOVE_2000") ? "above ₹2000" : "",
    ].filter(Boolean);
    return say(
      `Please confirm once more. The total is **${rupees(pending.total)}**, which is ${why.join(" and ")}. Reply **yes** again to place it, or tell me what to change.`,
    );
  }
  delete state.pending;
  if (["CONFIRMATION_EXPIRED", "CONFIRMATION_STALE"].includes(result.error.code)) {
    const again = await callVisibly("preview_order", limitArgs(state.restrictions));
    if (again.ok) {
      const { confirmation_id, total, budget, extra_confirmation_reasons } = again.data;
      state.pending = { id: confirmation_id, total, budget, reasons: extra_confirmation_reasons, stage: "first" };
      return say(`That preview is out of date, so nothing was ordered. Here is the current one.\n\n${previewText(again.data)}`);
    }
    return say(`Nothing was ordered. ${again.error.message}`);
  }
  say(`Nothing was ordered. ${result.error.message}`);
}

type AgentRun = { cartChanged: boolean; preview?: Preview; previewRefused?: boolean };

/** Lets the model search and edit the cart. Returns false when no model could answer. */
async function runAgent(ctx: Context, cart: ToolOutput<"view_cart">, run: AgentRun): Promise<boolean> {
  const instructions = buildInstructions({
    profile: ctx.profile,
    cart,
    restrictions: ctx.state.restrictions,
    suggestions: ctx.state.suggestions,
  });
  const messages: ModelMessage[] = [
    ...ctx.history
      .slice(-12)
      .map((m) => ({ role: m.role as "user" | "assistant", content: textOf(m) }))
      .filter((m) => m.content),
    { role: "user", content: ctx.text },
  ];

  for (const { id, model } of ctx.models) {
    ctx.metadata.model = id;
    let emitted = false;
    let failed = false;
    const result = streamText({
      model,
      instructions,
      messages,
      tools: agentTools(ctx, run),
      stopWhen: [isStepCount(MAX_STEPS), () => run.preview !== undefined],
      temperature: 0.2,
      maxRetries: 1,
      onError: ({ error }) => console.error(`Model ${id} failed`, error instanceof Error ? error.message : error),
      abortSignal: AbortSignal.timeout(90_000),
    });
    const chunks = toUIMessageStream<ToolSet, GenieMessage>({ stream: result.stream, sendStart: false, sendFinish: false, sendReasoning: false });
    for await (const chunk of chunks) {
      if (chunk.type === "error") {
        failed = true;
        continue;
      }
      if (chunk.type === "text-delta" || chunk.type === "tool-input-available") emitted = true;
      ctx.writer.write(chunk);
    }
    if (!failed) {
      const usage = await result.usage;
      ctx.metadata.inputTokens += usage.inputTokens ?? 0;
      ctx.metadata.outputTokens += usage.outputTokens ?? 0;
      return emitted;
    }
    // The next model may take over only if this one has not already done something visible.
    if (emitted) return run.preview !== undefined || run.cartChanged;
  }
  return false;
}

const AGENT_TOOLS: ToolName[] = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "track_order",
  "cancel_order",
]; // place_order is missing on purpose: only confirm() calls it.

function agentTools(ctx: Context, run: AgentRun): ToolSet {
  const tools: ToolSet = {};
  for (const definition of ctx.toolbox.definitions) {
    if (!AGENT_TOOLS.includes(definition.name)) continue;
    tools[definition.name] = dynamicTool({
      description: definition.description,
      inputSchema: jsonSchema(definition.inputSchema),
      execute: async (raw) => {
        const { name } = definition;
        const args = enforce(name, (raw ?? {}) as Record<string, unknown>, ctx.state.restrictions);
        ctx.metadata.toolCalls += 1;
        if (name === "cancel_order" && !/\bcancel/i.test(ctx.text)) {
          return { ok: false, error: { code: "INVALID_INPUT", message: "The user has not asked to cancel an order." } };
        }
        const result = await ctx.toolbox.call(name, args);
        remember(name, result, ctx.state, run);
        return compact(name, result);
      },
    });
  }
  return tools;
}

/** Adds the limits the user stated to the model's arguments, so forgetting them has no effect. */
export function enforce(name: ToolName, args: Record<string, unknown>, limits: Restrictions): Record<string, unknown> {
  const next = { ...args };
  if (name === "search_restaurants" || name === "add_to_cart") {
    const asked = Array.isArray(args.avoid_allergens) ? (args.avoid_allergens as string[]) : [];
    const avoid = [...new Set([...asked, ...limits.avoid])];
    if (avoid.length > 0) next.avoid_allergens = avoid;
    if (limits.vegOnly) next.veg_only = true;
  }
  const priceLimit = Math.min(limits.maxPrice ?? Infinity, limits.maxTotal ?? Infinity);
  if (name === "search_restaurants" && priceLimit < Infinity) {
    next.max_price = Math.min(typeof args.max_price === "number" ? args.max_price : Infinity, priceLimit);
  }
  if (name === "preview_order") {
    delete next.max_total;
    Object.assign(next, limitArgs(limits));
  }
  return next;
}

function remember(name: ToolName, result: ToolResult, state: ChatState, run: AgentRun): void {
  if (name === "preview_order") {
    if (result.ok) {
      run.preview = result.data as Preview;
      run.previewRefused = false;
    } else run.previewRefused = true; // the model sees why and explains it
    return;
  }
  if (!result.ok) return;
  if (name === "add_to_cart") {
    run.cartChanged = true;
    // A later change makes an earlier preview out of date.
    delete run.preview;
    run.previewRefused = false;
  }
  const shown: Suggestion[] = [];
  if (name === "search_restaurants") {
    for (const r of (result.data as ToolOutput<"search_restaurants">).restaurants) {
      for (const d of r.dishes) {
        shown.push({ dish_id: d.dish_id, name: d.name, price: d.price, spice: d.spice_level, restaurant_id: r.restaurant_id, restaurant: r.name });
      }
    }
  }
  if (shown.length > 0) state.suggestions = shown.slice(0, 20);
}

/** Leaves out menu entries this user cannot order, which saves tokens and temptation. */
function compact(name: ToolName, result: ToolResult): ToolResult {
  if (name !== "get_menu" || !result.ok) return result;
  const menu = result.data as ToolOutput<"get_menu">;
  return { ok: true, data: { ...menu, dishes: menu.dishes.filter((d) => d.availability === "allowed") } };
}
