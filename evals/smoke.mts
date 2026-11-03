import { RequestContext } from "@mastra/core/request-context";
import { pool } from "@/lib/db/pool";
import { createDeck, setActiveDeck } from "@/lib/decks/deck-service";
import { mastra } from "@/lib/mastra";
import type { ChatRequestContext } from "@/lib/mastra/deck-context";

const userId = "eval-user";
const { rows } = await pool.query(
  `SELECT oracle_id AS id, name FROM mta_cards WHERE name = 'Atraxa, Praetors'' Voice' LIMIT 1`,
);
if (!rows[0]) throw new Error("commander not found");
const deck = await createDeck(userId, "eval smoke", [rows[0].id]);
await setActiveDeck(userId, deck.id);

const rc = new RequestContext<ChatRequestContext>();
rc.set("userId", userId);
rc.set("goopMode", false);
rc.set("activeDeckId", deck.id);
rc.set("threadId", crypto.randomUUID());

const agent = mastra.getAgent("deckAgent");
const res = await agent.generate("What's the mana curve of my deck?", { requestContext: rc, maxSteps: 5 });
console.log("TEXT:", res.text);
console.log("TOOLS:", res.steps.flatMap((s) => s.toolCalls.map((t) => t.payload?.toolName ?? (t as any).toolName)));
await pool.end();
process.exit(0);
