import { Memory } from "@mastra/memory";
import { storage } from "./storage";

export const memory = new Memory({
  storage,
  options: {
    lastMessages: 20,
    workingMemory: {
      enabled: true,
      scope: "resource",
      // No "Loaded Deck" section here on purpose: which deck is active can
      // change between messages (multi-deck support), and working memory
      // persists per-user indefinitely -- if the model ever wrote deck
      // identity/contents here, a later deck switch would leave this
      // section stale, and the model would have no way to tell it apart
      // from the fresh, always-current deck block the system prompt
      // injects every request. Deck state must only ever come from that
      // block or a live tool call, never from here.
      template: `# Deck Agent — Working Memory

## User

## Preferences

## Conversation Notes
`,
    },
    generateTitle: false,
    semanticRecall: false,
  },
});