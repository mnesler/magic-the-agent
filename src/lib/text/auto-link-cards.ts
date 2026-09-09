// Wraps every occurrence of a known card name in **bold** markdown so the
// hover-preview (CardNameSpan, wired as the chat markdown `strong`
// renderer) fires for every card mention -- not just the ones the model
// happened to bold. LLM markdown discipline is inconsistent turn to turn
// (observed: the same card sometimes bold, sometimes plain, across
// otherwise-similar replies), so this makes hover coverage deterministic
// instead of dependent on the model remembering the "bold card names" rule.
const PROTECTED_SPAN = /(\*\*[^*]+\*\*|`[^`]+`|!?\[[^\]]*\]\([^)]*\))/g;
const MIN_NAME_LENGTH = 3; // skip degenerate/short tokens, if any slip in

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function autoLinkCardNames(markdown: string, knownNames: Iterable<string>): string {
  if (!markdown) return markdown;
  const names = Array.from(new Set(knownNames)).filter((n) => n.length >= MIN_NAME_LENGTH);
  if (names.length === 0) return markdown;

  // Longest name first: JS regex alternation takes the first alternative
  // that matches at a given position, not the longest, so without this
  // ordering a card whose name is a prefix/substring of a longer known
  // card name (e.g. two printings sharing a common word) could shadow it.
  names.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`\\b(?:${names.map(escapeRegExp).join("|")})\\b`, "gi");

  // Split on spans that must never be touched -- an existing **bold**
  // (already hover-enabled, don't double-wrap), `inline code`, or a
  // [link](url)/![image](url) -- and only run the name-wrap on the
  // segments in between. String#split with a capturing regex interleaves
  // matched groups into the result, so odd indices are always the
  // protected spans and even indices are always safe to rewrite.
  return markdown
    .split(PROTECTED_SPAN)
    .map((segment, i) => (i % 2 === 1 ? segment : segment.replace(pattern, (m) => `**${m}**`)))
    .join("");
}
