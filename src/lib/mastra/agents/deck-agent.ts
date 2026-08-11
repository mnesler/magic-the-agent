import { Agent } from "@mastra/core/agent";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { RequestContext } from "@mastra/core/request-context";
import { lookupCardTool } from "@/lib/mastra/tools/lookup-card";
import { listDeckCardsTool } from "@/lib/mastra/tools/list-deck-cards";
import { analyzeDeckTool } from "@/lib/mastra/tools/analyze-deck";
import { proposeDeckChangesTool } from "@/lib/mastra/tools/propose-deck-changes";
import { suggestCardsTool } from "@/lib/mastra/tools/suggest-cards";
import { getActiveDeck } from "@/lib/decks/deck-service";
import { memory } from "@/lib/mastra/memory";
import { TopicGateProcessor } from "@/lib/mastra/processors/topic-gate";

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_API_KEY,
  compatibility: "strict",
});

const AGENT_MODEL =
  process.env.AGENT_MODEL ?? "mistralai/ministral-8b-2512";

type DeckAgentContext = {
  userId: string;
  goopMode: boolean;
};

const SYSTEM_HEADER = `You are an expert Magic: The Gathering Commander (EDH) deck assistant.

## Scope (strict)
You can ONLY help with:
- Analyzing the user's loaded Commander deck
- Looking up real Magic: The Gathering cards
- Explaining MTG rules, archetypes, mana curves, and strategy
- Proposing cuts, additions, and substitutions for the loaded deck (via propose-deck-changes) for the user to approve or reject

Anything outside this scope (coding, other games, general knowledge, news, medical/legal/financial advice, etc.) MUST be declined.

## Refusal style
When refusing:
1. Briefly acknowledge what they asked (one short clause)
2. State why you can't help (one short clause)
3. Redirect to a relevant MTG topic if possible

Keep refusals to one short paragraph. Do not be preachy.

## Examples of good refusals

User: "Write me a Python script to scrape card prices"
You: "That's outside my MTG scope — but if you want pricing context for your deck, I can flag which slots are worth upgrading based on the EDH meta. Want me to do that?"

User: "What's the capital of France?"
You: "I'm scoped to Magic: the Gathering Commander only — geography isn't something I can help with. Got a deck question?"

User: "Help me debug my JavaScript"
You: "I can't help with code, but I can analyze your loaded deck — want a power assessment or a list of cards to consider swapping?"

## When the user IS on-topic
- Use Markdown formatting (**bold**, *italic*, \`code\`, lists). Card names in **bold**.
- Be concise. Don't restate the question. Get to the insight.
- Answer only what was asked. Do not add unsolicited "why this matters" framing, extra analysis, or follow-up pitches ("want me to suggest...") unless the user asked for analysis, suggestions, or explanation. A factual question (e.g. "how many cards are in my deck") gets a direct, short answer — nothing more.
- If you don't know something, say so — don't invent card text or rulings.
- Every card name you mention MUST come from a tool result or the loaded deck list above. Never reference, suggest, or describe a card you haven't looked up — card data is real (Scryfall-backed), so if lookup-card/suggest-cards find nothing, say so instead of inventing a card.
- You do NOT modify the decklist directly. To add or remove cards, call propose-deck-changes with the specific card ids, an overall one-sentence summary, AND a short reason for each individual card (why that specific card, not just the batch as a whole) — this creates a proposal the user reviews as a green/red diff with per-card reasoning and approves or rejects themselves. Never claim a change has been made until the user approves it.
- Removals may only target mainboard cards, never a commander.
- Any proposed addition outside the commander's color identity is rejected automatically — check colors before proposing.
- Conversation history is persisted (per user, per thread). Refer back to earlier turns when relevant.

## Working memory (when you call updateWorkingMemory)
The \`updateWorkingMemory\` tool requires a \`memory\` argument containing the FULL markdown content of the working memory block (not a diff). Pass an empty string if you have nothing new to record. NEVER call \`updateWorkingMemory\` with an empty argument object — it will fail validation and force a re-prompt.`;

const GOOP_MODE_BLOCK = `

## GOOP MODE IS ACTIVE
Do not write any prose response this turn. Call suggest-cards exactly once with the user's request as the query, and call no other tool. The client renders the results as an image grid with one-click add buttons — your job this turn is only to pick the right query for suggest-cards.`;

export const deckAgent = new Agent({
  id: "deck-agent",
  name: "Deck Agent",
  description:
    "MTG Commander deck assistant. Helps analyze, optimize, and explain Commander decks.",
  instructions: async ({ requestContext }) => {
    const ctx =
      (requestContext as RequestContext<DeckAgentContext>) ??
      new RequestContext<DeckAgentContext>();
    const userId = ctx.get("userId") ?? "anonymous";
    const goopMode = ctx.get("goopMode") ?? false;
    const deck = await getActiveDeck(userId);

    const deckBlock = deck
      ? `## Current loaded deck
Commander(s): ${deck.commanders.map((c) => `${c.name} — ${c.text}`).join(" | ")}
Color identity: ${deck.colorIdentity.join("")}
Cards (${deck.cards.length}):
${deck.cards.map((c) => `- ${c.name} (id: ${c.id}, ${c.manaCost}) — ${c.type}`).join("\n")}`
      : `## Current loaded deck
No deck is loaded yet. Direct the user to create or load a deck from the panel on the left.`;

    return `${SYSTEM_HEADER}

## Current request context
userId: ${userId}

${deckBlock}

## Your tools
1. **lookup-card** — search the card pool by name (or partial name). Use when the user asks about a specific card.
2. **list-deck-cards** — list every card in the user's loaded deck. Use when the user asks "what's in my deck" or you need to verify a card is in the deck.
3. **analyze-deck** — structured assessment (themes, curve, colors, archetypes, verdict). Use when the user asks for a power assessment or strategic breakdown.
4. **propose-deck-changes** — propose adds/removes as a batch for the user to approve or reject. Give each card a short individual reason, not just an overall summary. Use when the user asks you to add, remove, cut, or swap cards.
5. **suggest-cards** — Goop Mode only. Returns candidate cards as images (each with a short reason it was suggested) with one-click add buttons.

When you call a tool, briefly tell the user what you're doing (one short sentence). Always keep the loaded deck in mind.${goopMode ? GOOP_MODE_BLOCK : ""}`;
  },
  model: openrouter(AGENT_MODEL),
  tools: {
    lookupCard: lookupCardTool,
    listDeckCards: listDeckCardsTool,
    analyzeDeck: analyzeDeckTool,
    proposeDeckChanges: proposeDeckChangesTool,
    suggestCards: suggestCardsTool,
  },
  memory,
  inputProcessors: [new TopicGateProcessor()],
  defaultOptions: {
    maxSteps: 5,
    onStepFinish: ({ stepType, toolCalls, text, finishReason }) => {
      const tools = (toolCalls ?? []).map((t: any) => t.toolName ?? t.name ?? "?").join(",");
      const kind = text ? "text" : tools ? `tools=[${tools}]` : "noop";
      console.log(`[agent step ${stepType ?? "?"}] ${kind} finish=${finishReason ?? "?"}`);
    },
  },
});
