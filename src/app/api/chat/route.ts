import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse } from "ai";
import { mastra } from "@/lib/mastra";

export const maxDuration = 30;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await req.json();

  const stream = await handleChatStream({
    mastra,
    agentId: "deckAgent",
    params: {
      ...body,
      requestContext: { userId },
    },
  });

  return createUIMessageStreamResponse({ stream });
}