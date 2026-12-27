import { headers } from "next/headers";
import { getAuth } from "@/lib/auth/auth";
import { findProfile, type Profile } from "@/lib/commerce/profile";

export type PageUser = { name: string; profile: Profile | null };

/** The logged-in user for a page, or null. */
export async function pageUser(): Promise<PageUser | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  return { name: session.user.name, profile: (await findProfile(session.user.id)) ?? null };
}
