import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

export function errorResponse(err: unknown): Response {
  if (err instanceof NotFoundError) return new Response(err.message, { status: 404 });
  if (err instanceof ForbiddenError) return new Response(err.message, { status: 403 });
  if (err instanceof ValidationError) return new Response(err.message, { status: 400 });
  if (err instanceof ConflictError) return new Response(err.message, { status: 409 });
  console.error(err);
  return new Response("Internal Server Error", { status: 500 });
}
