import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse } from "ai";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/lib/mastra";
import { memory } from "@/lib/mastra/memory";
import { ensureStorageReady } from "@/lib/mastra/storage";
import { withRetry } from "@/lib/http/with-retry";

export const maxDuration = 30;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await req.json();
  const { messages, threadId, trigger, goopMode } = body;

  if (!threadId || typeof threadId !== "string") {
    return new Response("Missing threadId", { status: 400 });
  }

  await ensureStorageReady();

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
  requestContext.set("goopMode", Boolean(goopMode));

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