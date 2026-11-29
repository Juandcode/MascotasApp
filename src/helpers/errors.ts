const ERROR_STATUS = {
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  unprocessable: 422,
  internal: 500,
  upstream: 502,
  unavailable: 503,
} as const;

type ErrorKind = keyof typeof ERROR_STATUS;

export type HttpErrorStatus = (typeof ERROR_STATUS)[ErrorKind];

export type ErrorResult = {
  ok: false;
  status: HttpErrorStatus;
  error: string;
};

export class AppError extends Error {
  constructor(
    public readonly status: HttpErrorStatus,
    public readonly publicMessage: string,
    options?: { cause?: unknown },
  ) {
    super(publicMessage, options);
    this.name = "AppError";
  }
}

export const Errors = Object.fromEntries(
  Object.entries(ERROR_STATUS).map(([kind, status]) => [
    kind,
    (msg: string, cause?: unknown) => new AppError(status, msg, { cause }),
  ]),
) as Record<ErrorKind, (msg: string, cause?: unknown) => AppError>;

export function toErrorResult(
  error: unknown,
  fallbackMessage = "Error interno del servidor",
): ErrorResult {
  if (error instanceof AppError) {
    return { ok: false, status: error.status, error: error.publicMessage };
  }
  return { ok: false, status: ERROR_STATUS.internal, error: fallbackMessage };
}

export async function attempt<T>(
  fn: () => Promise<T>,
  toError: (cause: unknown) => AppError,
): Promise<T> {
  try {
    return await fn();
  } catch (cause) {
    throw toError(cause);
  }
}
