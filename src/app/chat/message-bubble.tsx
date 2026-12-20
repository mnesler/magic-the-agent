"use client";

import { memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { UIMessage } from "ai";
import type { DeckDetail } from "@/lib/decks/types";
import { CardNameSpan } from "@/components/card-name-span";
import { GoopCardGrid, type GoopCardResult } from "@/components/goop-card-grid";
import { DeckProposalCard, type DeckProposalOutput } from "@/components/deck-proposal-card";
import { autoLinkCardNames } from "@/lib/text/auto-link-cards";
import { buildCardImageMap, extractTextContent, extractToolParts } from "./chat-utils";
import { ToolCallChip } from "./tool-call-chip";

const REMARK_PLUGINS = [remarkGfm];

function extractText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractText).join("");
  return "";
}

// Memoized so a streaming update to the newest message (a new `messages`
// array from useChat on every token) doesn't force every earlier, already-
// rendered bubble to re-run ReactMarkdown parsing -- only the bubble whose
// `message` object actually changed re-renders.
export const MessageBubble = memo(function MessageBubble({
  message,
  activeDeckId,
  onCardAdded,
  deckCardImages,
}: {
  message: UIMessage;
  activeDeckId: string | null;
  onCardAdded?: (updatedDeck?: DeckDetail) => void;
  // name(lowercase) -> imageUrl for every card currently in the active
  // deck, derived from the lifted activeDeck snapshot in ChatLayout.
  // Covers hover for cards the model mentions from its own knowledge of
  // the loaded deck, with no fresh tool call in this message to source an
  // image from.
  deckCardImages?: Map<string, string>;
}) {
  const isUser = message.role === "user";
  const parts = message.parts;

  const textContent = useMemo(() => extractTextContent(parts), [parts]);
  const toolParts = useMemo(() => extractToolParts(parts), [parts]);

  // goopModeActive is set server-side from the real per-request Goop Mode
  // flag (see suggest-cards.ts) -- gating on it here, not just on the
  // tool's presence, means a stray suggest-cards call made while Goop Mode
  // was off can't lock this reply into rendering as an image grid.
  const goopPart = toolParts.find(
    (p) =>
      p.type === "tool-suggestCards" &&
      p.state === "output-available" &&
      p.output?.goopModeActive === true,
  );
  // The LAST propose call wins: proposeChanges supersedes any earlier
  // pending proposal for the deck, so if the model retried the tool within
  // one turn, only the final proposal is still approvable -- rendering an
  // earlier one would show an Approve button that 409s when clicked.
  // fill-deck creates a proposal through the same service path, so its
  // result renders (and supersedes) identically.
  const proposalParts = toolParts.filter(
    (p) =>
      (p.type === "tool-proposeDeckChanges" || p.type === "tool-fillDeck") &&
      p.state === "output-available",
  );
  const proposalPart = proposalParts[proposalParts.length - 1] ?? null;
  const otherToolParts = toolParts.filter(
    (p) => p !== goopPart && !proposalParts.includes(p),
  );

  // Hover-preview images resolve from this message's own tool results
  // (lookup-card/suggest-cards/propose-deck-changes already carry
  // name+imageUrl) rather than a fresh client-side DB lookup -- the real
  // card catalog is Postgres-backed and can't be queried synchronously
  // during a markdown render pass.
  // Per-message tool results win over the deck-wide snapshot: a
  // just-suggested card's tool-carried image is definitely current, while
  // the deck snapshot could be a render behind a same-turn approval.
  const cardImages = useMemo(() => {
    const map = new Map(deckCardImages);
    for (const [name, url] of buildCardImageMap(toolParts)) {
      map.set(name, url);
    }
    return map;
  }, [deckCardImages, toolParts]);

  // Deterministically bold (and thus hover-enable) every mention of a
  // known card name, regardless of whether the model itself bolded it.
  const linkedText = useMemo(
    () =>
      isUser || !textContent
        ? textContent
        : autoLinkCardNames(textContent, cardImages.keys()),
    [isUser, textContent, cardImages],
  );

  const markdownComponents = useMemo<Components>(
    () => ({
      strong: (props) => (
        <CardNameSpan
          imageUrl={cardImages.get(extractText(props.children).toLowerCase())}
        >
          {props.children}
        </CardNameSpan>
      ),
    }),
    [cardImages],
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
        maxWidth: "85%",
        alignSelf: isUser ? "flex-end" : "flex-start",
      }}
    >
      <div
        style={{
          fontSize: "0.7rem",
          color: "var(--text-muted)",
          marginBottom: "0.25rem",
          textTransform: "uppercase",
          letterSpacing: "0.05em",
        }}
      >
        {isUser ? "You" : "Deck Agent"}
      </div>

      {otherToolParts.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
            marginBottom: "0.5rem",
            width: "100%",
          }}
        >
          {otherToolParts.map((part, i) => (
            <ToolCallChip key={part.toolCallId ?? i} part={part} />
          ))}
        </div>
      )}

      {goopPart && (
        <GoopCardGrid
          results={(goopPart.output?.results ?? []) as GoopCardResult[]}
          // Pin quick-adds to the deck the suggestions were generated for --
          // falling back to the active deck only for pre-deckId history.
          deckId={(goopPart.output?.deckId as string | undefined) ?? activeDeckId}
          message={goopPart.output?.message as string | undefined}
          onAdded={onCardAdded}
        />
      )}

      {textContent && !goopPart && (
        <div
          style={{
            background: isUser ? "var(--accent)" : "var(--bg-elev)",
            color: isUser ? "var(--accent-ink)" : "var(--text)",
            padding: "0.75rem 1rem",
            borderRadius: "8px",
            border: isUser ? "none" : "1px solid var(--border)",
            fontSize: "0.95rem",
            lineHeight: 1.6,
          }}
        >
          {isUser ? (
            textContent
          ) : (
            <div className="chat-markdown">
              <ReactMarkdown
                remarkPlugins={REMARK_PLUGINS}
                components={markdownComponents}
              >
                {linkedText}
              </ReactMarkdown>
            </div>
          )}
        </div>
      )}

      {proposalPart && (
        <DeckProposalCard
          output={proposalPart.output as unknown as DeckProposalOutput}
          activeDeckId={activeDeckId}
          onApproved={onCardAdded}
        />
      )}
    </div>
  );
});
