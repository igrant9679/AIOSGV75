/**
 * Does a session's last reply leave it waiting on the owner? (rule 68; pure and client-safe, tested by
 * scripts/test-needs-you.mjs)
 *
 * Claude Code marks a session "waiting" only while it sits at a permission prompt. A turn that ENDS by asking the
 * owner to do something ("the WordPress sign-in has expired again… once you're signed in, I'll…") left the session
 * merely "idle", and nothing anywhere said it was waiting (2026-12-02). This reads the end of the reply and says
 * whether it asks the owner to sign in, approve, answer or do something before the work can go on. Optional offers
 * at the end of a finished reply ("Want me to also…?") are not a wait.
 */

export type AskReason = "sign-in" | "approve" | "question" | "action";

export interface OwnerAsk {
  reason: AskReason;
  /** the sentence that asks, cleaned and clipped */
  text: string;
}

export const ASK_LABEL: Record<AskReason, string> = {
  "sign-in": "Waiting for you to sign in",
  approve: "Waiting for your go-ahead",
  question: "Waiting for your answer",
  action: "Waiting for you to do something",
};

/** Plain text of a reply's end: no code blocks, no markdown marks, whitespace squeezed. */
function plain(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|^#+\s*|^>\s*/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function sentences(par: string): string[] {
  return par
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((x) => x.trim())
    .filter(Boolean);
}

const clip = (s: string, n = 220) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// the owner is asked to act ("once you're signed in, I'll…", "please click…", "let me know when…")
const TO_YOU =
  /\b(once you(?:'ve|'re| have| are)?|when you(?:'ve|'re| have| are)?|after you(?:'ve| have)?|as soon as you|please\b|can you\b|could you\b|would you\b|you(?:'ll| will)? need to|you have to|you must|let me know|tell me when|reply\b|waiting (?:for|on) you|i(?:'ll| will) (?:wait|continue|carry on|pick (?:it|this) up|resume)|needs? you(?:r)?\b|up to you|on your side|your (?:turn|call))/i;
const SIGN_IN =
  /\b(sign(?:ed|ing)?[- ]?in|log(?:ged|ging)?[- ]?in|re-?auth\w*|authenticat\w*|two-factor|2fa|mfa|verification code|one-time code|passkey|captcha|session (?:has )?expired|sign-in (?:has )?expired|login (?:has )?expired)\b/i;
const APPROVE = /\b(confirm|approve|approval|go[- ]ahead|ok to|okay to|your ok\b|your okay|permission to|sign[- ]off)\b/i;
const ACTION =
  /\b(?:please|you(?:'ll| will)? need to|can you|could you|once you(?:'ve| have)?|after you(?:'ve| have)?|when you(?:'ve| have)?)\s+(?:\w+\s+){0,2}?(run|click|open|paste|send|upload|install|restart|add|share|grant|enable|accept|check|press|choose|pick|select|enter|type|provide|set|turn on|turn off|connect|plug|allow|download|drag|copy|move|delete|create|scan|approve|sign|log)\b/i;
// optional offers at the end of a finished reply: not a wait
const OFFER =
  /^(?:want\b|do you want me to|would you like me to|shall i also|should i also|if you(?:'d)? like|if you want|happy to|i can also|i could also|let me know if you(?:'d)? (?:like|want)|any(?:thing)? else)\b/i;
// a closing line that only offers more help
const FAREWELL = /^(?:let me know if (?:you|there)|hope (?:this|that) helps|anything else)\b/i;
const NOT_WAITING = /\b(?:nothing|anything|whether|no (?:\w+ )?(?:is|are)|isn't|is not|aren't|are not|not)\b[^.?!]{0,40}\b(?:waiting|waits) (?:on|for) you\b/i;

/**
 * What the reply asks of the owner, judged from its last paragraph (and the one before when the last is short), or
 * null when it doesn't ask anything that blocks the work.
 */
export function asksOwner(reply: string | null | undefined): OwnerAsk | null {
  if (!reply) return null;
  const pars = plain(String(reply))
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter((p) => p && !/^[-*•]?\s*$/.test(p));
  if (!pars.length) return null;
  // the end of the reply: the last paragraph, plus the one before when the last is a short line
  let tail = pars.slice(-1);
  if (pars.length > 1 && tail[0].length < 160) tail = pars.slice(-2);
  // "Nothing is waiting on you", "whether anything waits on you": a report, not an ask
  const sents = tail.flatMap(sentences).filter((s) => !FAREWELL.test(s) && !NOT_WAITING.test(s));
  if (!sents.length) return null;

  const signIn = sents.find((s) => SIGN_IN.test(s) && (TO_YOU.test(s) || /\bexpired\b/i.test(s) || /\bsign-in page\b/i.test(s)));
  if (signIn) return { reason: "sign-in", text: clip(signIn) };

  // a real question at the very end (not an optional offer)
  const last = sents[sents.length - 1];
  if (/\?\s*$/.test(last) && !OFFER.test(last) && !/\balso\b/i.test(last)) {
    return { reason: APPROVE.test(last) || /^(?:should|shall|can|may) i\b/i.test(last) ? "approve" : "question", text: clip(last) };
  }
  const approve = sents.find((s) => APPROVE.test(s) && (TO_YOU.test(s) || /^(?:confirm|approve|say yes|reply yes)\b/i.test(s)) && !OFFER.test(s));
  if (approve) return { reason: "approve", text: clip(approve) };
  const action = sents.find((s) => ACTION.test(s) && !OFFER.test(s));
  if (action) return { reason: "action", text: clip(action) };
  const waits = sents.find((s) => /\b(waiting (?:for|on) you|i(?:'ll| will) (?:wait|continue|carry on|resume) (?:once|when|after|as soon as)|over to you)\b/i.test(s));
  if (waits) return { reason: "action", text: clip(waits) };
  return null;
}
