import { PostgresStore } from "@mastra/pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

export const storage = new PostgresStore({
  id: "magic-the-agent-storage",
  connectionString,
});
