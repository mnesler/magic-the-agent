import { Memory } from "@mastra/memory";
import { storage } from "./storage";

export const memory = new Memory({
  storage,
  options: {
    lastMessages: 20,
    workingMemory: {
      enabled: true,
      scope: "resource",
      template: `# Deck Agent — Working Memory

## User

## Loaded Deck

## Conversation Notes
`,
    },
    generateTitle: false,
    semanticRecall: false,
  },
});