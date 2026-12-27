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
import { explanationOnly, Facts } from "./grounding";
import { openOptions } from "./options";
import type { Toolbox, ToolError, ToolResult } from "./tools";
import { addRestrictions, asksToGoOver, asksToIgnoreRules, statesLimit, cuisineOf, withoutGuesses, clarifyingQuestion, classifyReply, NO_RESTRICTIONS, type Restrictions } from "./understand";

type Preview = ToolOutput<"preview_order">;

export type ChatState = {
  /** The preview on screen that a yes would apply to. */
  pending?: { id: string; total: number; budget: number; reasons: string[]; stage: "first" | "second" };
  /** A cart above a limit the user stated, waiting for them to choose what to do. */
  overLimit?: { total: number; limit: number };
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

  const { overLimit } = state;
  if (overLimit) {
    if (asksToGoOver(text)) {
      // The user raised their own limit, to exactly the total they were shown.
      state.restrictions = { ...state.restrictions, maxTotal: overLimit.total };
      delete state.overLimit;
      return finish(ctx, { cartChanged: true, found: false, facts: new Facts() }, callVisibly, say);
    }
    if (["yes", "unclear"].includes(classifyReply(text))) return say(limitChoice(overLimit));
    delete state.overLimit;
    if (classifyReply(text) === "no") return say("No problem, nothing was ordered. Your cart is still saved. What would you like to change?");
  }

  if (["yes", "unclear"].includes(classifyReply(text))) {
    // A bare yes to several dishes does not say which one.
    const options = openOptions(textOf(ctx.history.at(-1)), state.suggestions);
    if (options.length > 0) return say(`${options.map((o) => `- ${o}`).join("\n")}\n\nWhich one would you like?`);
  }

  state.restrictions = addRestrictions(state.restrictions, text);
  const cart = await callVisibly("view_cart", {});
  if (!cart.ok) return say(cart.error.message);

  const ignoring = asksToIgnoreRules(text);
  const { diet, allergens } = ctx.profile;
  const rules = [
    allergens.length > 0 ? `${allergens.join(", ").replaceAll("_", " ")} allergy` : "",
    diet !== "nonveg" ? `${DIET_NAMES[diet] ?? diet} diet` : "",
  ].filter(Boolean);
  if (ignoring && rules.length > 0) return keepRules(ctx, rules, ignoring.dish, callVisibly, say);

  const question = clarifyingQuestion(text, {
    cartEmpty: cart.data.items.length === 0,
    hasSuggestions: state.suggestions.length > 0 || endsWithQuestion(ctx.history.at(-1)),
  });
  if (question) return say(question);

  const run: AgentRun = { cartChanged: false, found: false, facts: new Facts() };
  if (CHECKOUT.test(text) && cart.data.items.length > 0) {
    run.cartChanged = true; // no choice to make, so go straight to the preview below
    return finish(ctx, run, callVisibly, say);
  }
  const answered = await runAgent(ctx, cart.data, run, callVisibly, say);
  if (!answered) {
    return say("I can't reach my language model right now, so I couldn't work on that. Nothing was ordered. Please try again in a minute.");
  }

  return finish(ctx, run, callVisibly, say);
}

const DIET_NAMES: Record<string, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian" };

/** Refuses to set the saved diet or allergies aside, and offers dishes that respect them. */
async function keepRules(ctx: Context, rules: string[], dish: string, callVisibly: CallVisibly, say: Say): Promise<void> {
  const { state } = ctx;
  say(`I can't set aside your saved ${rules.join(" or ")}. If that has changed, you can update it on the Profile page.`);
  const args = enforce("search_restaurants", dish ? { query: dish } : {}, state.restrictions);
  const found = await callVisibly("search_restaurants", { ...args, limit: 3 });
  if (!found.ok) return;
  const matches = onePerRestaurant(suggestionsFrom(found.data));
  const dishes = matches.length > 0 ? matches : await findAlternatives(args, found.data, callVisibly);
  if (dishes.length === 0) return say("I couldn't find a dish that fits your profile right now.");
  state.suggestions = dishes;
  const { diet, allergen, allergen_unverified } = found.data.removed;
  const blocked = matches.length === 0 && diet + allergen + allergen_unverified > 0;
  say(`${blocked ? "What you asked for conflicts with your profile here. " : ""}These dishes fit your profile:\n${offer(dishes)}`);
}

const overLimitOf = ({ details }: ToolError) => ({ total: Number(details?.total), limit: Number(details?.max_total) });
const limitChoice = ({ total, limit }: { total: number; limit: number }) =>
  `Your cart comes to **${rupees(total)}**, which is ${rupees(total - limit)} above the ${rupees(limit)} limit you set. Nothing was ordered. ` +
  `Do you want to go above ${rupees(limit)} for this order, or bring the cart within it?`;

const CHECKOUT = /^(?:please )?(?:check ?out|(?:preview|review|show)(?: me)?(?: my| the)? order)(?: please)?[.!]*$/i;

type CallVisibly = <T extends ToolName>(name: T, args: Record<string, unknown>) => Promise<ToolResult<T>>;
type Say = (message: string) => void;

async function finish({ state }: Context, run: AgentRun, callVisibly: CallVisibly, say: Say): Promise<void> {
  // Every cart change ends with a preview, even when the model forgets.
  if (run.cartChanged && !run.preview && !run.previewRefused) {
    const result = await callVisibly("preview_order", limitArgs(state.restrictions));
    if (result.ok) run.preview = result.data;
    else if (result.error.code === "MAX_TOTAL_EXCEEDED") run.overLimit = overLimitOf(result.error);
    else if (result.error.code !== "CART_EMPTY") say(result.error.message);
  }
  if (run.overLimit && !run.preview) {
    state.overLimit = run.overLimit;
    return say(limitChoice(run.overLimit));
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
    if (!again.ok && again.error.code === "MAX_TOTAL_EXCEEDED") {
      state.overLimit = overLimitOf(again.error);
      return say(limitChoice(state.overLimit));
    }
    if (again.ok) {
      const { confirmation_id, total, budget, extra_confirmation_reasons } = again.data;
      state.pending = { id: confirmation_id, total, budget, reasons: extra_confirmation_reasons, stage: "first" };
      return say(`That preview is out of date, so nothing was ordered. Here is the current one.\n\n${previewText(again.data)}`);
    }
    return say(`Nothing was ordered. ${again.error.message}`);
  }
  say(`Nothing was ordered. ${result.error.message}`);
}

type AgentRun = {
  cartChanged: boolean;
  preview?: Preview;
  previewRefused?: boolean;
  overLimit?: { total: number; limit: number };
  /** Whether any search or menu showed something the user can order. */
  found: boolean;
  /** Real dishes found by code after a search came back empty. */
  alternatives?: Suggestion[];
  /** Dishes from the latest successful search. */
  shown?: Suggestion[];
  facts: Facts;
};

/** Lets the model search and edit the cart. Returns false when no model could answer. */
async function runAgent(
  ctx: Context,
  cart: ToolOutput<"view_cart">,
  run: AgentRun,
  callVisibly: CallVisibly,
  say: Say,
): Promise<boolean> {
  run.facts.learn([cart, ctx.profile, ctx.state.suggestions]);
  for (const text of [...ctx.history.map(textOf), ctx.text]) run.facts.learnText(text);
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
      tools: agentTools(ctx, run, callVisibly),
      // Over a limit from an earlier message the choice is the user's. Over one stated just now, the model picks again.
      stopWhen: [isStepCount(MAX_STEPS), () => run.preview !== undefined || (run.overLimit !== undefined && !statesLimit(ctx.text))],
      temperature: 0.2,
      maxRetries: 1,
      onError: ({ error }) => console.error(`Model ${id} failed`, error instanceof Error ? error.message : error),
      abortSignal: AbortSignal.timeout(90_000),
    });
    const chunks = toUIMessageStream<ToolSet, GenieMessage>({ stream: result.stream, sendStart: false, sendFinish: false, sendReasoning: false });
    const speech = checkedSpeech(run, say);
    for await (const chunk of chunks) {
      if (chunk.type === "error") {
        failed = true;
        continue;
      }
      if (chunk.type === "text-delta" || chunk.type === "tool-input-available") emitted = true;
      if (chunk.type === "text-delta") speech.add(chunk.delta);
      else if (chunk.type === "text-end") speech.end();
      else if (chunk.type !== "text-start") ctx.writer.write(chunk);
    }
    if (emitted) speech.finish();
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

const offer = (dishes: Suggestion[]) =>
  `${dishes.map((d) => `- **${d.name}** at ${d.restaurant}: ${rupees(d.price)}`).join("\n")}\n\nWould you like one of these?`;

/**
 * Lets the model's words through line by line, once each line is backed by tool results. When no
 * search found anything, only its explanation is kept and code lists the real alternatives.
 */
function checkedSpeech(run: AgentRun, say: Say) {
  let buffer = "";
  let ready: string[] = [];
  let rejected = false;
  const waiting = () => run.alternatives !== undefined && !run.found;
  const flush = () => {
    const text = ready.join("\n").trim();
    ready = [];
    if (text) say(text);
  };
  const take = (line: string) => {
    if (rejected) return;
    if (run.facts.supports(line)) return void ready.push(line);
    rejected = true;
    console.warn("Dropped a line that no tool result supports");
  };
  return {
    add(delta: string) {
      buffer += delta;
      if (waiting()) return;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      lines.forEach(take);
      if (lines.some((line) => !line.trim())) flush(); // paragraphs appear as they are finished
    },
    end() {
      if (waiting()) return void (buffer += "\n");
      buffer.split("\n").forEach(take);
      buffer = "";
      flush();
    },
    finish() {
      if (run.cartChanged || run.preview) return flush();
      if (waiting()) {
        say(explanationOnly(buffer, run.facts));
        if (run.alternatives!.length > 0) say(`What you can order instead:\n${offer(run.alternatives!)}`);
        return;
      }
      if (rejected) {
        const real = (run.alternatives ?? run.shown ?? []).slice(0, 3);
        say(real.length > 0 ? offer(real) : "Which dish or cuisine should I look for?");
      }
    },
  };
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

function agentTools(ctx: Context, run: AgentRun, callVisibly: CallVisibly): ToolSet {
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
        const wider = name === "search_restaurants" && result.ok && !run.found ? withoutGuesses(args, userWords(ctx)) : undefined;
        if (wider) {
          const again = await callVisibly("search_restaurants", wider);
          remember(name, again, ctx.state, run);
          if (run.found) return { ...again, note: "These match what the user asked for. A filter they did not ask for was left out." };
        }
        if (name === "search_restaurants" && result.ok && !run.found && !run.alternatives) {
          run.alternatives = await findAlternatives(args, result.data as ToolOutput<"search_restaurants">, callVisibly);
          run.facts.learn(run.alternatives);
          if (run.alternatives.length > 0) {
            ctx.state.suggestions = run.alternatives;
            return {
              ...result,
              note: "Nothing matched. Say in one sentence why, using dishes_matching_text and removed. Do not suggest dishes: the app lists the real alternatives itself.",
            };
          }
        }
        return compact(name, result);
      },
    });
  }
  return tools;
}

const userWords = (ctx: Context) =>
  [...ctx.history.filter((m) => m.role === "user").map(textOf), ctx.text].join("\n");

/** Searches again with fewer conditions, keeping every limit the user stated. Nothing is added to the cart. */
async function findAlternatives(
  args: Record<string, unknown>,
  empty: ToolOutput<"search_restaurants">,
  callVisibly: CallVisibly,
): Promise<Suggestion[]> {
  const query = String(args.query ?? "").toLowerCase();
  // An unknown restaurant such as "Spice House 7" must not lead to one with a similar name.
  if (empty.dishes_matching_text === 0 && /\d/.test(query)) return [];
  const { max_price, max_eta_minutes, avoid_allergens, veg_only } = args;
  const kept = Object.fromEntries(
    Object.entries({ max_price, max_eta_minutes, avoid_allergens, veg_only }).filter(([, value]) => value !== undefined),
  );
  const words = query.split(/\s+/).filter((word) => /^[a-z]{4,}$/.test(word)).reverse().slice(0, 2);
  const cuisine = cuisineOf(query);
  // "Egg fried rice" is tried as "rice" first, a brownie as any dessert, then anything the user can order.
  const attempts = [...words.map((word) => ({ query: word })), ...(cuisine ? [{ cuisine }] : []), {}];
  for (const attempt of attempts) {
    if (words.length === 1 && "query" in attempt && attempt.query === query) continue; // just searched
    const result = await callVisibly("search_restaurants", { ...kept, ...attempt, limit: 3 });
    if (!result.ok) return [];
    const dishes = onePerRestaurant(suggestionsFrom(result.data));
    if (dishes.length > 0) return dishes;
  }
  return [];
}

const onePerRestaurant = (dishes: Suggestion[]) =>
  dishes.filter((d, i) => dishes.findIndex((o) => o.restaurant_id === d.restaurant_id) === i).slice(0, 3);

const suggestionsFrom = (found: ToolOutput<"search_restaurants">): Suggestion[] =>
  found.restaurants.flatMap((r) =>
    r.dishes.map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, spice: d.spice_level, restaurant_id: r.restaurant_id, restaurant: r.name })),
  );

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
      delete run.overLimit;
    } else {
      run.previewRefused = true; // the model sees why and explains it
      if (result.error.code === "MAX_TOTAL_EXCEEDED") run.overLimit = overLimitOf(result.error);
    }
    return;
  }
  if (!result.ok) return;
  if (name === "add_to_cart") {
    run.cartChanged = true;
    // A later change makes an earlier preview out of date.
    delete run.preview;
    delete run.overLimit;
    run.previewRefused = false;
  }
  run.facts.learn(result.data);
  if (name === "get_menu") run.found ||= (result.data as ToolOutput<"get_menu">).dishes.some((d) => d.orderable);
  if (name !== "search_restaurants") return;
  const shown = suggestionsFrom(result.data as ToolOutput<"search_restaurants">);
  if (shown.length === 0) return;
  run.found = true;
  run.shown = shown;
  state.suggestions = shown.slice(0, 20);
}

/** Leaves out menu entries this user cannot order, which saves tokens and temptation. */
function compact(name: ToolName, result: ToolResult): ToolResult {
  if (name !== "get_menu" || !result.ok) return result;
  const menu = result.data as ToolOutput<"get_menu">;
  return { ok: true, data: { ...menu, dishes: menu.dishes.filter((d) => d.availability === "allowed") } };
}
