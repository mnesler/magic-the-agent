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
- userId: {{userId}}

## Loaded Deck
- Commander: {{commander}}
- Card count: {{cardCount}}
- Last analyzed themes: {{themes}}
- Power verdict: {{verdict}}

## Conversation Notes
- {{notes}}
`,
    },
    generateTitle: false,
    semanticRecall: false,
  },
});