/**
 * Retries transient 429 rate-limit responses from the model API during batch eval runs.
 */
export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 4,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      attempt += 1;
      const isRateLimit =
        error instanceof Error &&
        (error.message.includes("429") ||
          (error as { status?: number }).status === 429);

      if (!isRateLimit || attempt >= maxAttempts) {
        throw error;
      }

      const delayMs = 2000 * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
