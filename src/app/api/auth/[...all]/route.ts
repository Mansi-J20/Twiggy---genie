import { getAuth } from "@/lib/auth/auth";
import { CommerceError } from "@/lib/commerce/errors";
import { clientIp, limitRate } from "@/lib/http/rate-limit";

export const GET = (request: Request) => getAuth().handler(request);

export async function POST(request: Request): Promise<Response> {
  try {
    await limitRate(`auth:${clientIp(request)}`, 20);
  } catch (error) {
    if (error instanceof CommerceError) return Response.json({ message: error.message }, { status: 429 });
    throw error;
  }
  return getAuth().handler(request);
}
