import { z, type ZodType } from "zod";
import { getAuth } from "@/lib/auth/auth";
import { verifyToken } from "@/lib/auth/tokens";
import { CommerceError, type ErrorCode } from "@/lib/commerce/errors";
import { appUrl } from "./app-url";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: unknown = {}) {
    super(message);
  }
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  INVALID_INPUT: 400,
  RESTAURANT_NOT_FOUND: 404,
  DISH_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  NOT_IN_CART: 404,
  CONFIRMATION_INVALID: 404,
  RATE_LIMITED: 429,
};

type Context = { params: Promise<Record<string, string>> };

/** Wraps a route: known refusals become clear JSON, and anything unexpected stays private. */
export function route(handler: (request: Request, params: Record<string, string>) => Promise<Response>) {
  return async (request: Request, context: Context): Promise<Response> => {
    try {
      return await handler(request, (await context.params) ?? {});
    } catch (error) {
      if (error instanceof HttpError) {
        return Response.json(
          { error: { code: error.code, message: error.message, details: error.details } },
          { status: error.status },
        );
      }
      if (error instanceof CommerceError) {
        return Response.json({ error: error.toJSON() }, { status: STATUS[error.code] ?? 409 });
      }
      console.error("Unexpected error", error);
      return Response.json(
        { error: { code: "INTERNAL_ERROR", message: "Something went wrong.", details: {} } },
        { status: 500 },
      );
    }
  };
}

/** Accepts a bearer token or a login session. The user never comes from the request body. */
export async function requireUser(request: Request): Promise<string> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer) {
    const token = await verifyToken(bearer);
    if (token) return token.userId;
    throw new HttpError(401, "UNAUTHENTICATED", "This token is not valid or has expired.");
  }
  // Cookies are sent automatically, so a write must come from our own pages.
  if (!["GET", "HEAD"].includes(request.method) && request.headers.get("origin") !== new URL(appUrl()).origin) {
    throw new HttpError(403, "BAD_ORIGIN", "Requests from other sites are not accepted.");
  }
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) throw new HttpError(401, "UNAUTHENTICATED", "Log in first.");
  return session.user.id;
}

export async function readJson<T extends ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  const text = await request.text();
  if (text.length > 20_000) throw new HttpError(413, "TOO_LARGE", "The request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "INVALID_INPUT", "The request body must be valid JSON.");
  }
  return parse(schema, body);
}

export function parse<T extends ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fields = result.error.issues.map((i) => ({ field: i.path.join(".") || "body", problem: i.message }));
  throw new HttpError(400, "INVALID_INPUT", fields.map((f) => `${f.field}: ${f.problem}`).join("; "), { fields });
}
