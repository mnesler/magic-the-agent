// Plain-text site summary for LLM agents (https://llmstxt.org).
const BODY = `# Magic the Agent

> An AI-powered Magic: The Gathering Commander (EDH) deck assistant. Users load a deck, chat with an agent that searches cards, analyzes the deck, and proposes add/remove changes that the user approves.

## Pages

- [Home](/): Product overview and sign-in.
- [Chat](/chat): The deck-building assistant (requires sign-in).

## Notes

- Card data and images come from Scryfall.
- Unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy.
`;

export function GET() {
  return new Response(BODY, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
