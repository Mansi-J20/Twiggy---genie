import { trackOrder } from "@/lib/commerce/orders";
import { requireUser, route } from "@/lib/http/api";

export const GET = route(async (request, { id }) => Response.json(await trackOrder(await requireUser(request), id)));
