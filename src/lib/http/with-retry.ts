const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const { attempts = 3, signal } = opts;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) throw new Error("Aborted");
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const status = err?.statusCode ?? err?.data?.error?.code ?? err?.status;
      const retryable =
        status === 429 ||
        (typeof status === "number" && status >= 500 && status < 600) ||
        err?.name === "AI_APICallError" ||
        err?.name === "AI_RetryableError";
      if (!retryable || i === attempts - 1) throw err;
      const delay = Math.min(500 * 2 ** i, 4000);
      await sleep(delay);
    }
  }
  throw lastErr;
}
