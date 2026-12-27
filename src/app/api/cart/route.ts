import { addToCart, viewCart } from "@/lib/commerce/cart";
import { contracts } from "@/lib/mcp/contracts";
import { readJson, requireUser, route } from "@/lib/http/api";

export const GET = route(async (request) => Response.json(await viewCart(await requireUser(request))));

export const POST = route(async (request) => {
  const userId = await requireUser(request);
  return Response.json(await addToCart(userId, await readJson(request, contracts.add_to_cart.input)));
});
