export interface ApiErrorLike {
  readonly code: string;
  readonly message: string;
  readonly retryAfterSeconds?: number | undefined;
  readonly status?: number | undefined;
}

export function isThrottledApiError(error: ApiErrorLike): boolean {
  return (
    error.status === 429 ||
    error.code === "PROPOSAL_THROTTLED"
  );
}

export function apiErrorTitle(
  error: ApiErrorLike,
  fallback: string
): string {
  return isThrottledApiError(error)
    ? "Too many requests right now"
    : fallback;
}
