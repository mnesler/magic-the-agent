import { Mastra } from "@mastra/core/mastra";
import { deckAgent } from "@/lib/mastra/agents/deck-agent";

export const mastra = new Mastra({
  agents: { deckAgent },
});