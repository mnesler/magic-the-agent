function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error("Aborted"));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { attempts?: number; signal?: AbortSignal; baseDelayMs?: number } = {},
): Promise<T> {
  const { attempts = 3, signal, baseDelayMs = 500 } = opts;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) throw new Error("Aborted");
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const e = err as {
        statusCode?: unknown;
        status?: unknown;
        name?: unknown;
        isRetryable?: unknown;
        data?: { error?: { code?: unknown } };
      };
      const status = e?.statusCode ?? e?.data?.error?.code ?? e?.status;
      const retryableStatus =
        status === 408 ||
        status === 429 ||
        (typeof status === "number" && status >= 500 && status < 600);
      const retryable =
        retryableStatus ||
        e?.name === "AI_RetryableError" ||
        (e?.name === "AI_APICallError" && status == null && e?.isRetryable !== false);
      if (!retryable || i === attempts - 1) throw err;
      const base = Math.min(baseDelayMs * 2 ** i, 4000);
      const delay = Math.round(base * (0.75 + Math.random() * 0.5));
      await sleep(delay, signal);
    }
  }
  throw lastErr;
}
