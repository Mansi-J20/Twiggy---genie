import { findProfile, profileSchema, saveProfile } from "@/lib/commerce/profile";
import { readJson, requireUser, route } from "@/lib/http/api";

export const GET = route(async (request) => Response.json({ profile: (await findProfile(await requireUser(request))) ?? null }));

export const PUT = route(async (request) => {
  const userId = await requireUser(request);
  return Response.json({ profile: await saveProfile(userId, await readJson(request, profileSchema)) });
});
