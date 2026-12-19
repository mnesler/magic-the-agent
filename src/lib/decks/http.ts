import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export async function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, data: await req.json() };
  } catch {
    return { ok: false, response: new Response("Malformed JSON body", { status: 400 }) };
  }
}

export function errorResponse(err: unknown): Response {
  if (err instanceof NotFoundError) return new Response(err.message, { status: 404 });
  if (err instanceof ForbiddenError) return new Response(err.message, { status: 403 });
  if (err instanceof ValidationError) return new Response(err.message, { status: 400 });
  if (err instanceof ConflictError) return new Response(err.message, { status: 409 });
  if ((err as { code?: string })?.code === "22P02") {
    return new Response("Invalid identifier format", { status: 400 });
  }
  console.error(err);
  return new Response("Internal Server Error", { status: 500 });
}
