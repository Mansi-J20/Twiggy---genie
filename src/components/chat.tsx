"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ToolResult } from "@/lib/genie/tools";
import { openOptions, optionName } from "@/lib/genie/options";
import type { GenieMessage } from "@/lib/genie/turn";
import type { ToolOutput } from "@/lib/mcp/contracts";
import { api } from "./api";
import { CartPanel, type Cart } from "./cart-panel";
import { Dish } from "./icons";
import { OrderStatus } from "./order-status";
import { RichText } from "./rich-text";
import { ToolTrace, type TracePart } from "./tool-trace";

type Saved = { id: string; messages: GenieMessage[] };

export function Chat({ city }: { city: string }) {
  const [saved, setSaved] = useState<Saved>();
  useEffect(() => {
    api<{ chat: Saved | null }>("/api/chat")
      .then(({ chat }) => setSaved(chat ?? { id: crypto.randomUUID(), messages: [] }))
      .catch(() => setSaved({ id: crypto.randomUUID(), messages: [] }));
  }, []);
  if (!saved) return <main className="chat-layout" aria-busy="true" />;
  return <Conversation key={saved.id} saved={saved} city={city} onNew={() => setSaved({ id: crypto.randomUUID(), messages: [] })} />;
}

const STARTERS = [
  "Something spicy under ₹300 in 30 minutes",
  "A light lunch, no dairy",
  "Best rated dessert near me",
];

function Conversation({ saved, city, onNew }: { saved: Saved; city: string; onNew: () => void }) {
  const [text, setText] = useState("");
  const [cart, setCart] = useState<Cart>();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const refreshCart = useCallback(() => void api<Cart>("/api/cart").then(setCart).catch(() => undefined), []);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<GenieMessage>({
        api: "/api/chat",
        // Only the new words are sent. The server keeps the history.
        prepareSendMessagesRequest: ({ id, messages }) => ({
          body: { id, text: messages.at(-1)!.parts.map((p) => (p.type === "text" ? p.text : "")).join("") },
        }),
      }),
    [],
  );
  const { messages, sendMessage, status, error } = useChat<GenieMessage>({
    id: saved.id,
    messages: saved.messages,
    transport,
    onFinish: refreshCart,
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(refreshCart, [refreshCart]);
  // The cart follows each tool result while Genie is still working.
  const shownCart = (busy ? latestCart(messages.at(-1)) : undefined) ?? cart;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = (message: string) => {
    if (busy || !message.trim()) return;
    setText("");
    void sendMessage({ text: message.trim() });
    input.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(text);
  };

  return (
    <main className="chat-layout">
      <section className="chat" aria-label="Chat with Genie">
        <div className="messages">
          {messages.length === 0 && (
            <div className="starters">
              <div className="plates">
                {["Street Food", "Biryani", "North Indian", "Chinese"].map((cuisine) => <Dish key={cuisine} cuisine={cuisine} size={92} />)}
              </div>
              <h1>What are you hungry for?</h1>
              <p className="muted">Genie looks at restaurants open now in {city}.</p>
              {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)}>{s}</button>)}
            </div>
          )}
          {messages.map((message, i) => (
            <Message key={message.id} message={message} active={!busy && i === messages.length - 1} onReply={send} />
          ))}
          {status === "submitted" && <p className="working" role="status">Genie is thinking…</p>}
          {error && <p className="error" role="alert">That message did not go through. Nothing was ordered. Please try again.</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <textarea
            ref={input}
            value={text}
            rows={1}
            maxLength={1000}
            placeholder="Tell Genie what you want"
            aria-label="Message"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
            }}
          />
          <button type="submit" className="primary" disabled={busy || !text.trim()}>Send</button>
          {messages.length > 0 && <button type="button" className="link" disabled={busy} onClick={onNew}>New chat</button>}
        </form>
      </section>
      <CartPanel cart={shownCart} busy={busy} onChange={setCart} onCheckout={() => send("Review my order")} />
    </main>
  );
}

function toolParts(message?: GenieMessage): TracePart[] {
  return (message?.parts ?? []).flatMap((p) => (p.type === "dynamic-tool" ? [p as TracePart] : []));
}

function latestCart(message?: GenieMessage): Cart | undefined {
  const part = toolParts(message).findLast((p) => ["add_to_cart", "view_cart"].includes(p.toolName) && (p.output as ToolResult | undefined)?.ok);
  return part && ((part.output as { data: Cart }).data);
}

function Message({ message, active, onReply }: { message: GenieMessage; active: boolean; onReply: (text: string) => void }) {
  const tools = toolParts(message);
  const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n\n");
  if (message.role === "user") return <div className="message user"><RichText text={text} /></div>;

  const last = tools.at(-1);
  const result = last?.output as ToolResult | undefined;
  const awaitingYes =
    (last?.toolName === "preview_order" && result?.ok) ||
    (last?.toolName === "place_order" && result && !result.ok && result.error.code === "ADDITIONAL_CONFIRMATION_REQUIRED");
  const refused = result && !result.ok ? result.error : undefined;
  const overLimit = last?.toolName === "preview_order" && refused?.code === "MAX_TOTAL_EXCEEDED" ? Number(refused.details?.max_total) : undefined;
  // Above the saved budget or ₹2,000 the user can continue, with a second yes, or reduce the cart.
  const preview = last?.toolName === "preview_order" && result?.ok ? (result.data as ToolOutput<"preview_order">) : undefined;
  const reasons = preview?.extra_confirmation_reasons ?? [];
  const within = reasons.includes("OVER_BUDGET") ? preview!.budget : reasons.length > 0 ? 2000 : undefined;
  const options = active && !awaitingYes ? [...new Set(openOptions(text).map(optionName).filter(Boolean))] : [];
  const placed = last?.toolName === "place_order" && result?.ok ? (result.data as ToolOutput<"place_order">) : undefined;
  return (
    <div className="message genie">
      {tools.length > 0 && <ToolTrace parts={tools} />}
      {text && <div className="bubble"><RichText text={text} /></div>}
      {placed && <OrderStatus orderId={placed.order_id} />}
      {options.length > 1 && (
        <div className="options" role="group" aria-label="Pick one">
          {options.map((option) => (
            <button key={option} type="button" className="secondary" onClick={() => onReply(option)}>{option}</button>
          ))}
        </div>
      )}
      {active && overLimit && (
        <div className="row">
          <button type="button" className="primary" onClick={() => onReply(`Go above ₹${overLimit} for this order`)}>Go above ₹{overLimit}</button>
          <button type="button" className="secondary" onClick={() => onReply(`Bring my cart under ₹${overLimit}`)}>Bring it within ₹{overLimit}</button>
        </div>
      )}
      {active && awaitingYes && (
        <div className="row">
          <button type="button" className="primary" onClick={() => onReply("Yes")}>{within && result?.ok ? `Continue with ₹${preview!.total}` : "Yes, place it"}</button>
          {within && <button type="button" className="secondary" onClick={() => onReply(`Bring my cart under ₹${within}`)}>Bring it within ₹{within}</button>}
          <button type="button" className="secondary" onClick={() => onReply("Show me other options")}>Other options</button>
          <button type="button" className="secondary" onClick={() => onReply("No")}>Not yet</button>
        </div>
      )}
    </div>
  );
}
