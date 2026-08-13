import { auth } from "@clerk/nextjs/server";
import { convertMessages } from "@mastra/core/agent";
import { memory } from "@/lib/mastra/memory";
import { ensureStorageReady } from "@/lib/mastra/storage";

// Returns the full message history of a thread as AI SDK v5 UIMessages so
// the client can hydrate useChat after a page reload. Without this the
// agent "remembers" the conversation (Mastra Memory) while the user stares
// at an empty chat -- and any pending proposal card becomes unreachable.
export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const threadId = new URL(req.url).searchParams.get("threadId");
  if (!threadId) return new Response("Missing threadId", { status: 400 });

  await ensureStorageReady();

  const thread = await memory.getThreadById({ threadId });
  // A thread that doesn't exist yet is just a brand-new conversation.
  if (!thread) return Response.json({ messages: [] });
  if (thread.resourceId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }

  const { messages } = await memory.recall({ threadId, perPage: false });
  return Response.json({ messages: convertMessages(messages).to("AIV5.UI") });
}
