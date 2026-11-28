import "server-only";
import { NextResponse } from "next/server";
import { HttpError } from "./http-error";

export {
  HttpError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  tooManyRequests,
  unauthorized,
  unprocessable,
} from "./http-error";

/** `{ error: { message, code, ...details } }` response, the shape every client expects. */
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json(
      { error: { message: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) } },
      { status: err.status },
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json(
    { error: { message: "Something went wrong on our side. Please try again.", code: "server_error" } },
    { status: 500 },
  );
}

export const json = <T>(body: T, status = 200) => NextResponse.json(body, { status });
