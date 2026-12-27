import { replacePersonalToken } from "@/lib/auth/tokens";
import { requireUser, route } from "@/lib/http/api";

/** Issues the user's personal MCP token and revokes the previous one. It is shown only once. */
export const POST = route(async (request) => Response.json({ token: await replacePersonalToken(await requireUser(request)) }));
