import { Mastra } from "@mastra/core/mastra";
import { deckAgent } from "@/lib/mastra/agents/deck-agent";
import { storage } from "./storage";

export const mastra = new Mastra({
  agents: { deckAgent },
  storage,
});