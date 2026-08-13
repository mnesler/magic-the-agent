import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse } from "ai";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/lib/mastra";
import { memory } from "@/lib/mastra/memory";
import { ensureStorageReady } from "@/lib/mastra/storage";
import { withRetry } from "@/lib/http/with-retry";
import { getActiveDeck } from "@/lib/decks/deck-service";
import type { ChatRequestContext } from "@/lib/mastra/deck-context";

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

  const requestContext = new RequestContext<ChatRequestContext>();
  requestContext.set("userId", userId);
  requestContext.set("goopMode", Boolean(goopMode));
  // Resolved once per request and pinned here -- see deck-context.ts for
  // why every deck-scoped tool and the agent's system prompt must read this
  // pin instead of re-querying the active deck mid-stream.
  const activeDeck = await getActiveDeck(userId);
  requestContext.set("activeDeckId", activeDeck?.id ?? null);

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