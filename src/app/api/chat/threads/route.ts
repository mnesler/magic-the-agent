import { auth } from "@clerk/nextjs/server";
import { memory } from "@/lib/mastra/memory";
import { ensureStorageReady } from "@/lib/mastra/storage";

// Lists the user's conversation threads (newest activity first) so the chat
// header can offer switching back to an older conversation -- previously
// "new thread" permanently orphaned the old one.
export async function GET() {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  await ensureStorageReady();

  const { threads } = await memory.listThreads({
    filter: { resourceId: userId },
    orderBy: { field: "updatedAt", direction: "DESC" },
    perPage: 50,
  });

  return Response.json({
    threads: threads.map((t) => ({
      id: t.id,
      title: t.title || "New conversation",
      updatedAt: t.updatedAt,
    })),
  });
}
