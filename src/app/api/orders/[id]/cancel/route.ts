import { cancelOrder } from "@/lib/commerce/orders";
import { requireUser, route } from "@/lib/http/api";

export const POST = route(async (request, { id }) => Response.json(await cancelOrder(await requireUser(request), id!)));
