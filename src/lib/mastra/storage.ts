import { LibSQLStore } from "@mastra/libsql";

type StorageConfig = {
  url?: string;
  authToken?: string;
};

function buildStorage({ url, authToken }: StorageConfig = {}) {
  const resolvedUrl = url ?? process.env.DATABASE_URL ?? "file:./data/mastra.db";

  if (resolvedUrl.startsWith("file:") && !process.env.DATABASE_URL) {
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const dir = path.dirname(resolvedUrl.replace(/^file:/, ""));
    if (dir && !fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  return new LibSQLStore({
    id: "magic-the-agent-storage",
    url: resolvedUrl,
    ...(authToken ? { authToken } : {}),
  });
}

export const storage = buildStorage({
  url: process.env.DATABASE_URL,
  authToken: process.env.DATABASE_AUTH_TOKEN,
});