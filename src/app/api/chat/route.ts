import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse } from "ai";
import { RequestContext } from "@mastra/core/request-context";
import { mastra } from "@/lib/mastra";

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

  const requestContext = new RequestContext();
  requestContext.set("userId", userId);

  const stream = await handleChatStream({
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
    },
  });

  return createUIMessageStreamResponse({ stream });
}