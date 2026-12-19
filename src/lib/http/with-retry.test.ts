import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "./with-retry";

describe("withRetry", () => {
  it("does NOT retry non-retryable 4xx AI_APICallError", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        withRetry(
          async () => {
            calls++;
            const err = new Error("Bad Request") as Error & { statusCode?: number };
            err.name = "AI_APICallError";
            err.statusCode = 400;
            throw err;
          },
          { attempts: 3, baseDelayMs: 1 },
        ),
      /Bad Request/,
    );
    assert.equal(calls, 1);
  });

  it("retries 429 and 503 errors until success", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) {
          const err = new Error("Rate limited") as Error & { statusCode?: number };
          err.statusCode = calls === 1 ? 429 : 503;
          throw err;
        }
        return "ok";
      },
      { attempts: 3, baseDelayMs: 1 },
    );
    assert.equal(result, "ok");
    assert.equal(calls, 3);
  });

  it("aborts immediately during backoff sleep when AbortSignal fires", async () => {
    const controller = new AbortController();
    let calls = 0;
    const start = Date.now();
    setTimeout(() => controller.abort(), 15);

    await assert.rejects(
      () =>
        withRetry(
          async () => {
            calls++;
            const err = new Error("Transient") as Error & { statusCode?: number };
            err.statusCode = 500;
            throw err;
          },
          { attempts: 3, baseDelayMs: 2_000, signal: controller.signal },
        ),
      /Aborted/,
    );
    assert.equal(calls, 1);
    assert.ok(Date.now() - start < 500, "should abort without waiting full backoff");
  });
});
