import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { getCommanderSynergies, type CommanderSynergyCard } from "@/lib/cards/synergy-repo";
import {
  getCardByName,
  searchCommanderCandidates,
  isCommanderEligible,
} from "@/lib/cards/card-repo";
import type { MTGCard } from "@/lib/cards/types";

export const commanderSynergiesTool = createTool({
  id: "commander-synergies",
  description:
    "Cards the community actually plays with a commander, from EDHREC deck statistics (tens of thousands of real decklists). Returns cards ranked by synergy score -- how much MORE often a card is played with this commander than in other decks that could run it -- with inclusion rates. Defaults to the loaded deck's commander (excluding cards already in the deck); pass commanderName to answer about ANY commander instead, e.g. when the user asks what people play with a commander that is not their current one. Use whenever the user asks what cards work well with a commander, what people play with it, what staples they're missing, or wants data-backed (rather than semantic-search) recommendations. Do NOT answer such questions from lookup-card searches -- one call here is the whole answer.",
  inputSchema: z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("How many cards to return (default 20)"),
    commanderName: z
      .string()
      .optional()
      .describe(
        "Ask about this commander instead of the loaded deck's (full name preferred, e.g. 'Krenko, Mob Boss'). Omit to use the loaded deck's commander.",
      ),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    status: z.enum(["ok", "partial", "no_data", "error"]),
    message: z.string().optional(),
    commanders: z.array(
      z.object({
        name: z.string(),
        totalDecks: z
          .number()
          .nullable()
          .describe("How many EDHREC decklists this commander's stats are drawn from"),
      }),
    ),
    results: z.array(
      z.object({
        cardId: z.string(),
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        imageUrl: z.string(),
        priceUsd: z.number().nullable(),
        synergyPct: z
          .number()
          .describe("EDHREC synergy: percentage-point lift over comparable decks; higher = more commander-specific"),
        inclusionPct: z.number().describe("Percent of this commander's decks that run the card"),
        category: z
          .string()
          .describe("EDHREC list the card charts on (highsynergycards, topcards, gamechangers, creatures, ...)"),
        withCommander: z.string().describe("Which commander this stat is for (matters for partner decks)"),
      }),
    ),
  }),
  execute: async ({ limit, commanderName }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const deck = await getRequestDeck(ctx);
    const hasDeck = deck !== null;
    const resultLimit = limit ?? 20;

    // Which commander(s) to answer for: an explicitly named one wins over
    // the loaded deck (users routinely ask about commanders they don't
    // have loaded -- that must not silently answer for the wrong one).
    let targets: MTGCard[];
    if (commanderName) {
      const exact = await getCardByName(commanderName);
      let target = exact && isCommanderEligible(exact) ? exact : null;
      if (exact && !target) {
        return {
          hasDeck,
          status: "no_data" as const,
          message: `${exact.name} is a real card but cannot be a commander -- tell the user that instead of guessing.`,
          commanders: [],
          results: [],
        };
      }
      if (!target) {
        // Partial/misspelled name: only accept an unambiguous match among
        // commander-eligible cards; on ambiguity, hand the choices back.
        const candidates = await searchCommanderCandidates(commanderName, 5);
        if (candidates.length === 1) target = candidates[0];
        else if (candidates.length > 1) {
          return {
            hasDeck,
            status: "no_data" as const,
            message: `Multiple commanders match "${commanderName}": ${candidates.map((c) => c.name).join("; ")}. Ask the user which one they mean.`,
            commanders: [],
            results: [],
          };
        }
      }
      if (!target) {
        return {
          hasDeck,
          status: "no_data" as const,
          message: `No commander named "${commanderName}" found -- ask the user to check the spelling.`,
          commanders: [],
          results: [],
        };
      }
      targets = [target];
    } else {
      if (!deck) {
        return {
          hasDeck: false,
          status: "no_data" as const,
          message: "No deck is loaded and no commanderName was given -- ask which commander they're curious about, or have them load a deck.",
          commanders: [],
          results: [],
        };
      }
      targets = deck.commanders;
    }

    // Only filter out in-deck cards when answering for the loaded deck's
    // own commander -- for a named other commander the user is browsing,
    // their current deck's contents are irrelevant.
    const inDeckIds =
      !commanderName && deck
        ? [...deck.commanders.map((c) => c.id), ...deck.cards.map((e) => e.card.id)]
        : [];

    // Partner decks: fetch each commander's page and interleave. Over-fetch
    // per commander so the merged, deduped list can still fill the limit.
    const perCommander = await Promise.all(
      targets.map(async (commander) => ({
        commander,
        ...(await getCommanderSynergies(commander, {
          excludeIds: inDeckIds,
          limit: resultLimit,
        })),
      })),
    );

    type Entry = CommanderSynergyCard & { withCommander: string };
    const byCardId = new Map<string, Entry>();
    for (const { commander, results } of perCommander) {
      for (const r of results) {
        const existing = byCardId.get(r.card.id);
        if (!existing || r.synergyScore > existing.synergyScore) {
          byCardId.set(r.card.id, { ...r, withCommander: commander.name });
        }
      }
    }
    const merged = Array.from(byCardId.values())
      .sort((a, b) => b.synergyScore - a.synergyScore)
      .slice(0, resultLimit);

    const okCount = perCommander.filter((p) => p.status === "ok").length;
    let status: "ok" | "partial" | "no_data" | "error";
    if (okCount === perCommander.length) status = "ok";
    else if (merged.length > 0) status = "partial";
    else if (perCommander.some((p) => p.status === "error")) status = "error";
    else status = "no_data";

    let message: string | undefined;
    if (status === "error") {
      message =
        "Could not reach EDHREC and no cached data exists for this commander yet -- tell the user community data is temporarily unavailable and offer semantic suggestions instead.";
    } else if (status === "no_data") {
      message =
        "EDHREC has no page for this commander (too obscure or too new) -- say so honestly and offer semantic suggestions instead.";
    } else if (status === "partial") {
      const failed = perCommander
        .filter((p) => p.status !== "ok")
        .map((p) => p.commander.name)
        .join(", ");
      message = `No EDHREC data for ${failed}; results cover the other commander only.`;
    }

    return {
      hasDeck,
      status,
      message,
      commanders: perCommander.map((p) => ({
        name: p.commander.name,
        totalDecks: p.totalDecks,
      })),
      results: merged.map((r) => ({
        cardId: r.card.id,
        name: r.card.name,
        manaCost: r.card.manaCost,
        type: r.card.type,
        imageUrl: r.card.imageUrl,
        priceUsd: r.card.priceUsd,
        synergyPct: Math.round(r.synergyScore * 100),
        inclusionPct: Math.round(r.inclusionRate * 100),
        category: r.category,
        withCommander: r.withCommander,
      })),
    };
  },
});
