import type { ContentfulStatusCode } from "hono/utils/http-status";

/** Erreur renvoyée au client sous la forme { error: { code, message } }. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, details?: unknown) => new ApiError(400, code, message, details);
export const unauthorized = (message = "Authentification requise") => new ApiError(401, "unauthorized", message);
export const forbidden = (code: string, message: string) => new ApiError(403, code, message);
export const notFound = (message = "Introuvable") => new ApiError(404, "not_found", message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const tooLarge = (message: string) => new ApiError(413, "file_too_large", message);
export const quotaExceeded = (code: string, message: string) => new ApiError(429, code, message);
export const unavailable = (code: string, message: string) => new ApiError(503, code, message);
