interface ErrorWithDigest {
  digest?: unknown;
}

interface ErrorWithArray {
  errors?: unknown;
}

interface NestedError {
  longMessage?: unknown;
  message?: unknown;
}

export function getErrorDigest(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  const { digest } = error as ErrorWithDigest;
  if (typeof digest !== "string") {
    return undefined;
  }

  return digest;
}

export function isNextRedirectError(error: unknown): boolean {
  const digest = getErrorDigest(error);
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

/**
 * The API answers errors as `{ error: "..." }`. Hono's `parseResponse` throws a
 * `DetailedError` whose message is only the status ("404 Not Found") and keeps
 * that body in `detail.data`, so read the body first.
 */
export function getApiErrorBody(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const data = (error as { detail?: { data?: unknown } }).detail?.data;
  // Plain-text bodies only: an HTML error page from a proxy is not a message.
  if (typeof data === "string" && data.trim().length > 0 && !data.trimStart().startsWith("<")) {
    return data;
  }
  if (typeof data === "object" && data !== null) {
    const body = data as { error?: unknown; message?: unknown };
    for (const value of [body.error, body.message]) {
      if (typeof value === "string" && value.trim().length > 0) {
        return value;
      }
    }
  }
  return undefined;
}

export function getErrorMessage(error: unknown, fallback: string): string {
  const apiMessage = getApiErrorBody(error);
  if (apiMessage) {
    return apiMessage;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return fallback;
}

export function getNestedErrorMessage(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  const { errors } = error as ErrorWithArray;
  if (!Array.isArray(errors) || errors.length === 0) {
    return undefined;
  }

  const firstError = errors[0];
  if (typeof firstError !== "object" || firstError === null) {
    return undefined;
  }

  const { longMessage } = firstError as NestedError;
  if (typeof longMessage === "string" && longMessage.trim().length > 0) {
    return longMessage;
  }

  const { message } = firstError as NestedError;
  if (typeof message === "string" && message.trim().length > 0) {
    return message;
  }

  return undefined;
}
