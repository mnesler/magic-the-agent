// Did the user explicitly confirm a deck deletion that the assistant had just asked about? The model sometimes
// re-runs the dry run (confirm: false) after an explicit "yes", so the delete-deck tool checks the conversation
// itself instead of trusting the model to pass confirm: true.

interface MessagePartLike {
  type?: string;
  text?: string;
  toolName?: string;
}

interface MessageLike {
  role?: string;
  content?:
    | string
    | MessagePartLike[]
    | { parts?: MessagePartLike[]; content?: string };
}

function textOf(message: MessageLike | undefined): string {
  const c = message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c
      .filter((p) => p?.type === "text")
      .map((p) => p?.text ?? "")
      .join(" ");
  }
  if (Array.isArray(c?.parts)) {
    return c.parts
      .filter((p) => p?.type === "text")
      .map((p) => p?.text ?? "")
      .join(" ");
  }
  return typeof c?.content === "string" ? c.content : "";
}

const YES = /^\s*(yes|yep|yeah|yup|sure|confirm(ed)?|go ahead|do it|delete (it|the deck|my deck)|ok(ay)?,? delete)\b/i;
const HEDGE = /\b(no|not|don'?t|do not|wait|cancel|stop|never ?mind|actually|but|instead)\b/i;

export function userConfirmedDeletion(
  messages: unknown[] | undefined,
  targetDeckName?: string,
): boolean {
  if (!Array.isArray(messages)) return false;
  const typed = messages as MessageLike[];
  const lastUser = [...typed]
    .map((m, i) => ({ m, i }))
    .reverse()
    .find(({ m }) => m?.role === "user");
  if (!lastUser) return false;
  const reply = textOf(lastUser.m).trim();
  if (reply.length === 0 || reply.length > 80 || !YES.test(reply) || HEDGE.test(reply)) return false;

  const before = typed.slice(0, lastUser.i);
  // Scope strictly to the immediately preceding assistant turn (everything
  // after the second-to-last user message) so an unrelated dry-run from
  // 10 turns earlier cannot accidentally authorize a later deletion.
  let prevUserIdx = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i]?.role === "user") {
      prevUserIdx = i;
      break;
    }
  }
  const prevTurn = before.slice(prevUserIdx + 1);
  if (prevTurn.length === 0) return false;

  const dryRunInPrevTurn = prevTurn.some(
    (m) => Array.isArray(m?.content) && m.content.some((p) => p?.toolName === "deleteDeck"),
  );
  const prevAssistant = [...prevTurn]
    .reverse()
    .find((m) => m?.role === "assistant" && textOf(m).trim().length > 0);
  const asked = prevAssistant ? textOf(prevAssistant) : "";
  const askedToConfirm =
    /delet/i.test(asked) && /(confirm|are you sure|reply|say|yes)/i.test(asked);

  if (!dryRunInPrevTurn && !askedToConfirm) return false;

  // If the assistant explicitly quoted a deck name in its confirmation ask,
  // make sure it matches the deck now being deleted.
  if (targetDeckName && asked) {
    const quoted = asked.match(/"([^"]+)"/);
    if (quoted && quoted[1].toLowerCase() !== targetDeckName.toLowerCase()) {
      return false;
    }
  }

  return true;
}
