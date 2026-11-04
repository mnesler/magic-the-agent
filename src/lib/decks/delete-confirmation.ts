// Did the user explicitly confirm a deck deletion that the assistant had just asked about? The model sometimes
// re-runs the dry run (confirm: false) after an explicit "yes", so the delete-deck tool checks the conversation
// itself instead of trusting the model to pass confirm: true.

function textOf(message: any): string {
  const c = message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.filter((p: any) => p?.type === "text").map((p: any) => p?.text ?? "").join(" ");
  if (Array.isArray(c?.parts)) return c.parts.filter((p: any) => p?.type === "text").map((p: any) => p?.text ?? "").join(" ");
  return typeof c?.content === "string" ? c.content : "";
}

const YES = /^\s*(yes|yep|yeah|yup|sure|confirm(ed)?|go ahead|do it|delete (it|the deck|my deck)|ok(ay)?,? delete)\b/i;
const HEDGE = /\b(no|not|don'?t|do not|wait|cancel|stop|never ?mind|actually|but|instead)\b/i;

export function userConfirmedDeletion(messages: any[] | undefined): boolean {
  if (!Array.isArray(messages)) return false;
  const lastUser = [...messages].map((m, i) => ({ m, i })).reverse().find(({ m }) => m?.role === "user");
  if (!lastUser) return false;
  const reply = textOf(lastUser.m).trim();
  if (reply.length === 0 || reply.length > 80 || !YES.test(reply) || HEDGE.test(reply)) return false;
  const before = messages.slice(0, lastUser.i);
  // Either deleteDeck was already called in this conversation (the dry run), or the assistant's last message asked.
  const dryRunHappened = before.some(
    (m) => Array.isArray(m?.content) && m.content.some((p: any) => p?.toolName === "deleteDeck"),
  );
  const prevAssistant = [...before].reverse().find((m) => m?.role === "assistant" && textOf(m).trim().length > 0);
  const asked = prevAssistant ? textOf(prevAssistant) : "";
  return dryRunHappened || (/delet/i.test(asked) && /(confirm|are you sure|reply|say|yes)/i.test(asked));
}
