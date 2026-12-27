import { previewOrder } from "@/lib/commerce/orders";
import { contracts } from "@/lib/mcp/contracts";
import { readJson, requireUser, route } from "@/lib/http/api";

export const POST = route(async (request) => {
  const userId = await requireUser(request);
  const { max_total } = await readJson(request, contracts.preview_order.input);
  return Response.json(await previewOrder(userId, max_total));
});
