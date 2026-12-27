import { requireProfile } from "@/lib/commerce/profile";
import { getMenu } from "@/lib/commerce/search";
import { requireUser, route } from "@/lib/http/api";

export const GET = route(async (request, { id }) =>
  Response.json(await getMenu(await requireProfile(await requireUser(request)), id!)),
);
