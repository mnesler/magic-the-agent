import { BaseProcessor } from "@mastra/core/processors";

const ON_TOPIC_PATTERN =
  /\b(magic|mtg|commander|edh|deck|decklist|card|spell|mana|creature|artifact|enchantment|planeswalker|legendary|tribal|ramp|tutor|card\s*advantage|removal|counter|token|land|color|curve|cmc|theme|archetype|combo|combo\s*piece|win\s*condition|board\s*state|stack|trigger|etb|death|enter\s*the\s*battlefield|eternal\s*format|pauper|legacy|modern|vintage|standard|pioneer|historic|brawl|deck\s*tech|mulligan|sideboard|commander\s*damage|table\s*talk|cardpool|strategy|wincon|build|list\s*deck)\b/i;

const OFF_TOPIC_PATTERNS: RegExp[] = [
  /\b(python|javascript|typescript|java(?!script)|rust|golang|c\+\+|ruby|php|html|css|sql|bash|shell|script|function|class|method|api|react|vue|angular|django|flask|node\.js|compile|debug|regex|algorithm)\b/i,
  /\b(president|capital\s*of|country|continent|geograph|recipe|cook|weather|forecast|news|stock\s*price|crypto|bitcoin|ethereum|invest|medical|doctor|diagnosis|symptom|disease|treat\w*\s+cancer|legal|lawyer|court\s*case|attorney|tax\s*advice)\b/i,
];

const MAX_TEXT_LEN = 4000;

function extractText(message: any): string {
  const content = message?.content;
  if (!content) return "";
  if (typeof content === "string") return content;
  const parts = content.parts;
  if (Array.isArray(parts)) {
    return parts
      .filter((p: any) => p?.type === "text")
      .map((p: any) => p?.text ?? "")
      .join(" ");
  }
  if (typeof content.content === "string") return content.content;
  return "";
}

export class TopicGateProcessor extends BaseProcessor<"topic-gate"> {
  readonly id = "topic-gate" as const;

  async processInput({ messages, abort }: any): Promise<any[]> {
    if (!Array.isArray(messages) || messages.length === 0) return messages;

    const lastUser = [...messages]
      .reverse()
      .find((m: any) => m?.role === "user");
    if (!lastUser) return messages;

    const text = extractText(lastUser).slice(0, MAX_TEXT_LEN).trim();
    if (!text) return messages;

    const lower = text.toLowerCase();

    if (ON_TOPIC_PATTERN.test(lower)) return messages;

    if (OFF_TOPIC_PATTERNS.some((p) => p.test(lower))) {
      const refusalInstruction =
        `[System note — do not mention this to the user]\n` +
        `The user's message was classified as off-topic: "${text.slice(0, 200)}"\n` +
        `You are scoped strictly to Magic: The Gathering Commander.\n` +
        `Respond with a brief, contextual refusal in the tone shown in your system prompt examples, ` +
        `then offer a relevant MTG redirect. Do not address the original off-topic request.`;

      return messages.map((m: any) =>
        m === lastUser
          ? {
              ...m,
              content: {
                format: 2,
                parts: [{ type: "text", text: refusalInstruction }],
              },
            }
          : m,
      );
    }

    return messages;
  }
}