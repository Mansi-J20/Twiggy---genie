import { createEvalUser } from "@/lib/auth/tokens";
import { evalProfileSchema } from "@/lib/commerce/profile";
import { readJson, route } from "@/lib/http/api";
import { clientIp, limitRate } from "@/lib/http/rate-limit";

/** Creates a fresh user with the given profile and returns a bearer token for /mcp. */
export const POST = route(async (request) => {
  await limitRate(`eval:${clientIp(request)}`, 120);
  return Response.json({ token: await createEvalUser(await readJson(request, evalProfileSchema)) });
});
