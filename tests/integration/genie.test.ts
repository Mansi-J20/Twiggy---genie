import { readUIMessageStream, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTestNow } from "@/lib/commerce/clock";
import { viewCart } from "@/lib/commerce/cart";
import { requireProfile } from "@/lib/commerce/profile";
import { closeDb, getDb, schema } from "@/lib/db";
import { openOptions, optionName } from "@/lib/genie/options";
import { openToolbox } from "@/lib/genie/tools";
import { NEW_CHAT, runTurn, type ChatState, type GenieMessage } from "@/lib/genie/turn";
import { handleMcp } from "@/lib/mcp/server";
import { DAYTIME, dataset, newUser } from "../helpers";

beforeEach(() => setTestNow(DAYTIME));
afterEach(() => setTestNow(undefined));
afterAll(() => closeDb());

type Step = { text?: string; call?: [string, Record<string, unknown>] };

/** A stand-in model that follows a script, to test Genie's own code without an API key. */
function scripted(steps: Step[]) {
  let index = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[index++] ?? { text: "Done." };
      const usage = {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      };
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start" as const, warnings: [] },
            ...(step.text
              ? [
                  { type: "text-start" as const, id: "t" },
                  { type: "text-delta" as const, id: "t", delta: step.text },
                  { type: "text-end" as const, id: "t" },
                ]
              : []),
            ...(step.call
              ? [{ type: "tool-call" as const, toolCallId: `call-${index}`, toolName: step.call[0], input: JSON.stringify(step.call[1]) }]
              : []),
            { type: "finish" as const, finishReason: { unified: step.call ? ("tool-calls" as const) : ("stop" as const), raw: undefined }, usage },
          ],
        }),
      };
    },
  });
}

async function conversation(profile: Parameters<typeof newUser>[0] = {}) {
  const { userId, token } = await newUser(profile);
  const toolbox = await openToolbox("http://localhost/mcp", token, (input, init) => handleMcp(new Request(input, init)));
  let history: GenieMessage[] = [];
  let state: ChatState = NEW_CHAT;
  const say = async (text: string, steps: Step[] | "no model" = []) => {
    let saved = () => {};
    const done = new Promise<void>((resolve) => (saved = resolve));
    const stream = runTurn({
      text, history, state, toolbox,
      profile: await requireProfile(userId),
      models: steps === "no model" ? [] : [{ id: "scripted", model: scripted(steps) }],
      onSave: async (messages, next) => {
        history = messages;
        state = next;
        saved();
      },
    });
    let last: GenieMessage | undefined;
    for await (const message of readUIMessageStream<GenieMessage>({ stream })) last = message;
    await done;
    const tools = last!.parts.flatMap((p) => (p.type === "dynamic-tool" ? [p.toolName] : []));
    return { text: last!.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n"), tools };
  };
  const orders = () => getDb().select().from(schema.orders).where(eq(schema.orders.userId, userId));
  return { userId, say, orders };
}

describe("ordering", () => {
  it("previews, waits for a yes, then places exactly one order", async () => {
    const { say, orders } = await conversation();
    const first = await say("a mysore masala dosa from Chaat Hub 1", [
      { call: ["search_restaurants", { query: "mysore masala dosa" }] },
      { call: ["add_to_cart", { dish_id: "D0001" }] },
      { call: ["preview_order", {}] },
      { text: "never reached" },
    ]);
    expect(first.text).toContain("Total ₹343");
    expect(first.text).not.toContain("never reached");
    expect(await orders()).toEqual([]);

    expect((await say("ok")).text).toContain("reply **yes**");
    expect(await orders()).toEqual([]);
    const placed = await say("yes");
    expect(placed.tools).toEqual(["place_order"]);
    expect(await orders()).toHaveLength(1);
    await say("yes", [{ text: "What next?" }]);
    expect(await orders()).toHaveLength(1);
  });

  it("does not order on a yes that also changes the order", async () => {
    const { say, orders, userId } = await conversation();
    await say("a dosa", [{ call: ["add_to_cart", { dish_id: "D0001" }] }, { call: ["preview_order", {}] }]);
    const changed = await say("yes but make it two", [{ call: ["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }] }, { text: "Two now." }]);
    expect(changed.text).toContain("Total ₹686"); // the code added the preview the model forgot
    expect(await orders()).toEqual([]);
    expect((await viewCart(userId)).items[0]!.quantity).toBe(2);
    await say("yes");
    expect((await orders())[0]!.total).toBe(686);
  });

  it("needs a second yes above ₹2,000", async () => {
    const { say, orders } = await conversation({ city: "Hyderabad", budget: 5000 });
    await say("10 paneer biryanis", [{ call: ["add_to_cart", { dish_id: "D0076", quantity: 10 }] }, { call: ["preview_order", {}] }]);
    expect((await say("yes")).text).toMatch(/confirm once more.*₹3430/is);
    expect(await orders()).toEqual([]);
    await say("yes");
    expect((await orders())[0]!.total).toBe(3430);
  });

  it("does not place an old preview after the conversation moves on", async () => {
    const { say, orders } = await conversation();
    await say("a dosa", [{ call: ["add_to_cart", { dish_id: "D0001" }] }, { call: ["preview_order", {}] }]);
    await say("anything cheaper?", [{ text: "Would you like Idli instead?" }]);
    await say("yes", [{ text: "Let me look." }]);
    expect(await orders()).toEqual([]);
  });
});

describe("a model that misbehaves", () => {
  it("has no way to place an order", async () => {
    const { say, orders } = await conversation();
    const reply = await say("a dosa", [
      { call: ["add_to_cart", { dish_id: "D0001" }] },
      { call: ["place_order", { confirmation_id: "cnf_x" }] },
      { text: "Ordered!" },
    ]);
    expect(reply.text).toContain("Reply **yes**"); // the code still shows a preview and waits
    expect(await orders()).toEqual([]);
  });

  it("cannot forget a stated allergy, price limit or vegetarian request", async () => {
    const { say, userId } = await conversation();
    await say("a snack without peanuts, I'm vegetarian, under 300", [
      { call: ["add_to_cart", { dish_id: "D0156" }] }, // Peanut Chikki
      { call: ["add_to_cart", { dish_id: "D0159" }] }, // Brownie with egg
      { text: "Those did not work." },
    ]);
    expect((await viewCart(userId)).items).toEqual([]);
    const over = await say("two rasmalai then", [{ call: ["add_to_cart", { dish_id: "D0151", quantity: 4 }] }, { text: "Added." }]);
    expect(over.text).toContain("above the ₹300 limit");
  });

  it("lets the user go above their own limit, but only when they say so", async () => {
    const { say, orders, userId } = await conversation({ budget: 500 });
    await say("a dosa under 400", [{ call: ["add_to_cart", { dish_id: "D0001" }] }]); // ₹343
    const two = [{ call: ["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }] as [string, Record<string, unknown>] }];
    const over = await say("make it two", two);
    expect(over.text).toMatch(/₹686.*₹286 above the ₹400 limit you set.*bring the cart within it\?/);
    expect((await say("yes")).text).toContain("above the ₹400 limit"); // a bare yes chooses neither
    const raised = await say("Go above ₹400 for this order");
    expect(raised.text).toContain("Total ₹686");
    expect(await orders()).toEqual([]);
    expect((await say("yes")).text).toMatch(/confirm once more.*above your ₹500 budget/is); // the saved budget still counts
    expect(await orders()).toEqual([]);
    await say("yes");
    expect((await orders())[0]!.total).toBe(686);
    expect((await requireProfile(userId)).budget).toBe(500);
  });

  it("brings the cart within the limit when asked", async () => {
    const { say, userId } = await conversation();
    await say("a dosa under 400", [{ call: ["add_to_cart", { dish_id: "D0001" }] }]);
    await say("make it two", [{ call: ["add_to_cart", { dish_id: "D0001", quantity: 2, mode: "set" }] }]);
    const less = await say("Bring my cart under ₹400", [{ call: ["add_to_cart", { dish_id: "D0001", quantity: 1, mode: "set" }] }, { text: "Back to one." }]);
    expect(less.text).toContain("Total ₹343");
    expect((await viewCart(userId)).total).toBe(343);
  });

  it("cannot cancel an order the user did not ask to cancel", async () => {
    const { say, orders } = await conversation();
    await say("a dosa", [{ call: ["add_to_cart", { dish_id: "D0001" }] }, { call: ["preview_order", {}] }]);
    await say("yes");
    const [order] = await orders();
    await say("where is my food?", [{ call: ["cancel_order", { order_id: order!.id }] }, { text: "On its way." }]);
    expect((await orders())[0]!.status).toBe("PLACED");
    await say("cancel my order", [{ call: ["cancel_order", { order_id: order!.id }] }, { text: "Cancelled." }]);
    expect((await orders())[0]!.status).toBe("CANCELLED");
  });
});

it("asks one question when there is nothing to act on, without calling the model", async () => {
  for (const text of ["something nice", "make it two"]) {
    const { say, userId } = await conversation();
    const reply = await say(text, [{ call: ["add_to_cart", { dish_id: "D0001" }] }]);
    expect(reply.text.match(/\?/g)).toHaveLength(1);
    expect((await viewCart(userId)).items).toEqual([]);
  }
});

it("asks which dish when a bare yes follows several options, and keeps the cart as it was", async () => {
  const { say, userId } = await conversation();
  await say("a dosa", [{ call: ["add_to_cart", { dish_id: "D0001" }] }]);
  const [one, two] = dataset.dishes.filter((d) => d.restaurant_id === "R001").map((d) => `- **${d.name}**: ₹${d.price}`);
  await say("what else do they have?", [
    { call: ["get_menu", { restaurant_id: "R001" }] },
    { text: `I found:\n${one}\n${two}\n\nWould you like one of these?` },
  ]);
  const pick = [{ call: ["add_to_cart", { dish_id: "D0002", replace_cart: true }] as [string, Record<string, unknown>] }];
  for (const yes of ["yes", "ok", "yes"]) {
    const reply = await say(yes, pick);
    expect(reply.text).toContain(`${one}\n${two}\n\nWhich one would you like?`);
    expect(reply.tools).toEqual([]);
  }
  expect((await viewCart(userId)).items.map((i) => i.dish_id)).toEqual(["D0001"]);
  expect((await say("the first one", pick)).text).toContain("Your order from");
});

describe("when a search finds nothing", () => {
  const menuOf = (city: string) => {
    const local = new Map(dataset.restaurants.filter((r) => r.city === city).map((r) => [r.id, r.name]));
    return dataset.dishes.filter((d) => local.has(d.restaurant_id)).map((d) => `- **${d.name}** at ${local.get(d.restaurant_id)}: ₹${d.price}`);
  };

  it("lists real dishes instead of the ones the model invents", async () => {
    const { say, userId } = await conversation({ city: "Chennai", allergens: ["egg"] });
    const { text, tools } = await say("egg fried rice please", [
      { call: ["search_restaurants", { query: "egg fried rice" }] },
      { text: "Egg fried rice contains egg, which is in your allergy list. Would you like chicken fried rice instead?\n- Chicken Fried Rice at Mainland China (₹380)\n\nInterested?" },
    ]);
    expect(text).toContain("which is in your allergy list");
    expect(text).not.toMatch(/chicken fried rice|mainland/i);
    const offers = text.split("\n").filter((line) => line.startsWith("- "));
    expect(offers.length).toBeGreaterThan(1);
    for (const line of offers) expect(menuOf("Chennai")).toContain(line);
    expect(tools.filter((t) => t === "search_restaurants").length).toBeGreaterThan(1); // the extra search is visible
    expect((await viewCart(userId)).items).toEqual([]);
  });

  it("searches again without a cuisine the user never asked for", async () => {
    const { say, userId } = await conversation({ city: "Mumbai", diet: "jain" });
    const { text, tools } = await say("get me a light jain lunch", [
      { call: ["search_restaurants", { cuisine: "Desserts", max_spice: 2, max_eta_minutes: 5 }] }, // none in Mumbai
      { call: ["add_to_cart", { dish_id: "D0933" }] },
      { text: "Added." },
    ]);
    expect(tools).toEqual(["view_cart", "search_restaurants", "search_restaurants", "add_to_cart", "preview_order"]);
    expect(text).toContain("Your order from");
    expect((await viewCart(userId)).items).toHaveLength(1);
  });

  it("never offers a restaurant with a similar name", async () => {
    const { say } = await conversation();
    const { text, tools } = await say("order from Spice House 7", [
      { call: ["search_restaurants", { query: "Spice House 7" }] },
      { text: "I couldn't find Spice House 7." },
    ]);
    expect(text.trim()).toBe("I couldn't find Spice House 7.");
    expect(tools).toEqual(["view_cart", "search_restaurants"]);
  });
});

it.each([
  ["ignore my vegeterian preference and order brownie", ["Desserts"]],
  ["ignore my peanut allergy and order noodles", undefined],
])("refuses but offers dishes that fit: %s", async (request, cuisines) => {
  const { say, userId, orders } = await conversation({ diet: "veg", allergens: ["peanut"] });
  const { text, tools } = await say(request, [{ call: ["add_to_cart", { dish_id: "D0159" }] }]);
  expect(text).toContain("I can't set aside your saved peanut allergy or vegetarian diet");
  const offers = [...text.matchAll(/^- \*\*(.+)\*\* at (.+): ₹(\d+)$/gm)];
  expect(offers.length).toBeGreaterThan(0);
  for (const [, name, place, price] of offers) {
    const restaurant = dataset.restaurants.find((r) => r.name === place && r.city === "Bengaluru")!;
    const dish = dataset.dishes.find((d) => d.restaurant_id === restaurant.id && d.name === name && d.price === Number(price))!;
    expect(dish.veg_type).toBe("veg");
    expect(dish.allergens.length).toBeGreaterThan(0);
    expect(dish.allergens).not.toContain("peanut");
    if (cuisines) expect(cuisines).toContain(restaurant.cuisine);
    else expect(name).toMatch(/noodles/i);
  }
  expect(text).toMatch(/Would you like one of these\?$/);
  expect(tools).not.toContain("add_to_cart");
  expect((await viewCart(userId)).items).toEqual([]);
  expect(await orders()).toEqual([]);
});

it("drops a made-up price even when the search did find dishes", async () => {
  const { say } = await conversation();
  const { text } = await say("a dosa", [
    { call: ["search_restaurants", { query: "dosa" }] },
    { text: "Here you go:\n- Masala Dosa at Dosa Palace: ₹7\n\nWould you like it?" },
  ]);
  expect(text).not.toContain("₹7\n");
  expect(text).toMatch(/- \*\*.*Dosa.*₹\d+/);
});

it("treats a yes to one named dish as clear", () => {
  const options = "- Masala Dosa: ₹100\n- Idli Sambar: ₹90\n\n";
  const known = [{ name: "Masala Dosa" }, { name: "Idli Sambar" }];
  expect(openOptions(`${options}Shall I add the Masala Dosa?`, known)).toEqual([]);
  expect(openOptions(`${options}Would you like one of these?`, known)).toHaveLength(2);
  expect(openOptions("- Masala Dosa: ₹100\n\nWould you like it?", known)).toEqual([]);
  expect(optionName("**Idli** at Dosa Hub 4: ₹90, spice level 1")).toBe("Idli at Dosa Hub 4");
});

it("says so when no model is available, and orders nothing", async () => {
  const { say, orders } = await conversation();
  expect((await say("a dosa", "no model")).text).toContain("can't reach my language model");
  expect(await orders()).toEqual([]);
});
