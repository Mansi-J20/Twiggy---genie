import { listOrders, placeOrder } from "@/lib/commerce/orders";
import { contracts } from "@/lib/mcp/contracts";
import { readJson, requireUser, route } from "@/lib/http/api";

export const GET = route(async (request) => Response.json({ orders: await listOrders(await requireUser(request)) }));

export const POST = route(async (request) => {
  const userId = await requireUser(request);
  const input = await readJson(request, contracts.place_order.input);
  return Response.json(await placeOrder(userId, input.confirmation_id, input.additional_confirmation), { status: 201 });
});
