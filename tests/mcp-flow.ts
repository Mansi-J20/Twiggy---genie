import { Client as CurrentClient, StreamableHTTPClientTransport as CurrentTransport } from "@modelcontextprotocol/client";
import { Client as LegacyClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as LegacyTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Result = { isError?: boolean; structuredContent?: unknown; content?: unknown };
export type Connection = {
  tools: () => Promise<string[]>;
  call: (name: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; code?: string; data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  close: () => Promise<void>;
};

/** Connects with either the current SDK (2026-07-28 protocol) or the previous one (2025). */
export async function connect(kind: "current" | "legacy", url: string, token: string, fetch?: Fetch): Promise<Connection> {
  const options = { requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch };
  const info = { name: `twiggy-check-${kind}`, version: "1.0.0" };
  const client =
    kind === "current"
      ? new CurrentClient(info, { versionNegotiation: { mode: "auto" } })
      : new LegacyClient(info);
  const transport =
    kind === "current" ? new CurrentTransport(new URL(url), options) : new LegacyTransport(new URL(url), options);
  await (client as { connect: (t: unknown) => Promise<void> }).connect(transport);
  return {
    tools: async () => (await client.listTools()).tools.map((t) => t.name).sort(),
    call: async (name, args = {}) => {
      const result = (await client.callTool({ name, arguments: args })) as Result;
      const text = (result.content as { text?: string }[] | undefined)?.[0]?.text ?? "";
      // Refusals from our tools are JSON. The SDK's own input errors are plain sentences.
      const data = result.structuredContent ?? (text.startsWith("{") ? JSON.parse(text) : { message: text });
      return { ok: !result.isError, code: data.error?.code, data };
    },
    close: () => client.close(),
  };
}

const expectThat = (condition: unknown, message: string) => {
  if (!condition) throw new Error(`MCP check failed: ${message}`);
};

export const TOOL_NAMES = [
  "add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart",
];

/** A full order through all eight tools, with the main refusals along the way. */
export async function fullOrder(mcp: Connection): Promise<string[]> {
  const log: string[] = [];
  const note = (line: string) => void log.push(line);

  expectThat((await mcp.tools()).join() === TOOL_NAMES.join(), "all eight tools are listed");
  note("tools/list: 8 tools");
  const found = await mcp.call("search_restaurants", { max_price: 400, limit: 3 });
  const restaurant = found.data.restaurants[0];
  expectThat(found.ok && restaurant, "search finds an open restaurant");
  const dish = restaurant.dishes[0];
  note(`search_restaurants: ${restaurant.restaurant_id} ${dish.dish_id} ₹${dish.price}`);
  const menu = await mcp.call("get_menu", { restaurant_id: restaurant.restaurant_id });
  expectThat(menu.data.dishes.length === 25, "the menu has 25 dishes");
  note("get_menu: 25 dishes");

  expectThat((await mcp.call("place_order", { confirmation_id: "cnf_none" })).code === "CONFIRMATION_INVALID", "no order without a preview");
  await mcp.call("add_to_cart", { dish_id: dish.dish_id });
  const cart = await mcp.call("add_to_cart", { dish_id: dish.dish_id, quantity: 2, mode: "set" });
  expectThat(cart.data.total === dish.price * 2, "the cart total is right");
  expectThat((await mcp.call("view_cart")).data.total === cart.data.total, "view_cart agrees");
  note(`add_to_cart, view_cart: total ₹${cart.data.total}`);

  const preview = await mcp.call("preview_order");
  const order = await mcp.call("place_order", { confirmation_id: preview.data.confirmation_id });
  expectThat(order.ok && order.data.status === "PLACED", "the order is placed");
  expectThat((await mcp.call("place_order", { confirmation_id: preview.data.confirmation_id })).code === "CONFIRMATION_USED", "the id works once");
  note("preview_order, place_order: placed once, reuse refused");
  expectThat((await mcp.call("track_order", { order_id: order.data.order_id })).ok, "tracking works");
  expectThat((await mcp.call("cancel_order", { order_id: order.data.order_id })).data.status === "CANCELLED", "cancelling works");
  note("track_order, cancel_order: cancelled");
  return log;
}
