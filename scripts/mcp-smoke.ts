/**
 * Places and cancels a real test order on a running server with two MCP clients.
 * Usage: npm run mcp:smoke -- https://your-app.vercel.app
 */
import { connect, fullOrder } from "../tests/mcp-flow";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");
for (const kind of ["current", "legacy"] as const) {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "eggetarian", allergens: [], city: "Hyderabad", budget: 1500 }),
  });
  if (!response.ok) throw new Error(`Could not get a test token: ${response.status} ${await response.text()}`);
  const mcp = await connect(kind, `${base}/mcp`, ((await response.json()) as { token: string }).token);
  console.log(`\n${kind} client`);
  for (const line of await fullOrder(mcp)) console.log(`  ok  ${line}`);
  await mcp.close();
}
