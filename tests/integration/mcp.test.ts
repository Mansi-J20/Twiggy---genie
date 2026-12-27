import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/lib/db";
import { setTestNow } from "@/lib/commerce/clock";
import { handleMcp } from "@/lib/mcp/server";
import { DAYTIME, newUser } from "../helpers";
import { connect, fullOrder } from "../mcp-flow";

const URL_ = "http://localhost/mcp";
const inProcess = (input: string | URL | Request, init?: RequestInit) => handleMcp(new Request(input, init));

beforeEach(() => setTestNow(DAYTIME));
afterEach(() => setTestNow(undefined));
afterAll(() => closeDb());

describe.each(["current", "legacy"] as const)("with the %s MCP client", (kind) => {
  it("completes an order through all eight tools", async () => {
    const { token } = await newUser();
    const mcp = await connect(kind, URL_, token, inProcess);
    expect(await fullOrder(mcp)).toHaveLength(6);
    await mcp.close();
  });
});

it("refuses missing, malformed and unknown tokens", async () => {
  for (const authorization of [undefined, "Bearer nope", `Bearer twg_${"a".repeat(43)}`, "Basic abc"]) {
    const response = await handleMcp(new Request(URL_, { method: "POST", body: "{}", headers: authorization ? { authorization } : {} }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  }
});

it("ignores a user id passed as an argument", async () => {
  const owner = await newUser();
  const stranger = await newUser();
  const mine = await connect("current", URL_, owner.token, inProcess);
  const theirs = await connect("current", URL_, stranger.token, inProcess);
  await mine.call("add_to_cart", { dish_id: "D0001" });
  const seen = await theirs.call("view_cart", { user_id: owner.userId });
  expect(seen.data.items ?? []).toEqual([]);
  await mine.close();
  await theirs.close();
});

it("returns refusals the assistant can act on", async () => {
  const { token } = await newUser({ allergens: ["peanut"] });
  const mcp = await connect("current", URL_, token, inProcess);
  expect(await mcp.call("add_to_cart", { dish_id: "D0156" })).toMatchObject({ ok: false, code: "ALLERGEN_BLOCKED" });
  expect(await mcp.call("add_to_cart", { dish_id: "D0001" })).toMatchObject({ ok: false, code: "ALLERGEN_UNVERIFIED" });
  expect((await mcp.call("add_to_cart", { dish_id: "D0151", quantity: -1 })).ok).toBe(false);
  await mcp.close();
});
