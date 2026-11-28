// Pure HTTP error classes & constructors (safe to import in pure unit tests and server modules).

const DEFAULT_CODE: Record<number, string> = {
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "unprocessable",
  429: "too_many_requests",
};

export class HttpError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code || DEFAULT_CODE[status] || "error";
    this.details = details;
  }
}

export const badRequest = (msg: string, code?: string, details?: Record<string, unknown>) =>
  new HttpError(400, msg, code, details);
export const unauthorized = (msg = "Please sign in to continue", code?: string) => new HttpError(401, msg, code);
export const forbidden = (msg = "You do not have access to this resource", code?: string) =>
  new HttpError(403, msg, code);
export const notFound = (msg = "Not found", code?: string) => new HttpError(404, msg, code);
export const conflict = (msg: string, code?: string, details?: Record<string, unknown>) =>
  new HttpError(409, msg, code, details);
export const unprocessable = (msg: string, code?: string, details?: Record<string, unknown>) =>
  new HttpError(422, msg, code, details);
export const tooManyRequests = (msg: string, code?: string, details?: Record<string, unknown>) =>
  new HttpError(429, msg, code, details);
