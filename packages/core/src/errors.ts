export class AppError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    public readonly code = "bad_request",
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what = "Resource") => new AppError(`${what} not found`, 404, "not_found");
export const forbidden = (msg = "You do not have permission to do this") => new AppError(msg, 403, "forbidden");
export const quotaExceeded = (msg: string) => new AppError(msg, 402, "quota_exceeded");
