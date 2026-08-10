import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse } from "ai";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/lib/mastra";
import { memory } from "@/lib/mastra/memory";

export const maxDuration = 30;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await req.json();
  const { messages, threadId, trigger } = body;

  if (!threadId || typeof threadId !== "string") {
    return new Response("Missing threadId", { status: 400 });
  }

  let thread = await memory.getThreadById({ threadId });
  if (thread && thread.resourceId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!thread) {
    thread = await memory.createThread({
      threadId,
      resourceId: userId,
      title: "New conversation",
    });
  }

  const requestContext = new RequestContext();
  requestContext.set("userId", userId);

  const stream = await withRetry(() =>
    handleChatStream({
      mastra,
      agentId: "deckAgent",
      params: {
        messages,
        trigger,
        memory: {
          thread: threadId,
          resource: userId,
        },
        requestContext,
        abortSignal: req.signal,
      },
    }),
  );

  return createUIMessageStreamResponse({ stream });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T>(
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