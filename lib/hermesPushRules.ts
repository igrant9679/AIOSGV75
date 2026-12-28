/**
 * Rule 206: alerts to the Hermes phone app, the pure part (no imports; scripts/test-hermes-push.mjs).
 *
 * The app's own Hermes plugin registers a send-only target, "push": `hermes send --to push` reaches every phone
 * paired with that Hermes. Daedalus asks Hermes whether it is there and sends through it; it never reads the
 * pairing (it holds a key), only whether the file exists and when it changed, which says when to ask again.
 */
export interface HermesPushRecord {
  at: number;
  ready: boolean;
  /** the Bot (profile) whose Hermes the phone is paired with; unset = the default one */
  bot?: string;
  /** names and times of the pairing files when it was asked */
  sig: string;
  why?: string;
}

export interface PushNoteText {
  title: string;
  body: string;
  url?: string;
  /** what the owner can do about it (rule 219) */
  how?: string;
}

const HOUR = 3_600_000;

/** Is "push" among the targets `hermes send --list push --json` printed? Anything but its own JSON is a no. */
export function pushListed(code: number | null, out: string): boolean {
  if (code !== 0) return false;
  try {
    const j = JSON.parse(out.slice(out.indexOf("{"))) as { platforms?: Record<string, unknown> };
    return !!j.platforms && typeof j.platforms === "object" && Object.keys(j.platforms).some((k) => k.toLowerCase() === "push");
  } catch {
    return false;
  }
}

/** What `hermes send --to push --json` said. Exit code 0 AND no error in its answer; its words are shortened. */
export function sendResult(code: number | null, out: string, err: string): { ok: boolean; error?: string } {
  let said = "";
  try {
    const j = JSON.parse(out.slice(out.indexOf("{"))) as { error?: unknown; success?: unknown };
    if (typeof j.error === "string") said = j.error;
    else if (code === 0) return { ok: true };
  } catch {
    if (code === 0 && !err.trim()) return { ok: true };
  }
  const why = (said || err || (code === null ? "Hermes didn't finish in time" : `Hermes ended with code ${code}`)).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\s+/g, " ").trim();
  return { ok: false, error: why.slice(0, 200) };
}

/** A note from another machine (or a caller) as plain short text; null when it holds nothing. */
export function cleanNote(v: unknown): PushNoteText | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const line = (x: unknown, n: number) => (typeof x === "string" ? x.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "");
  const title = line(o.title, 120);
  const body = line(o.body, 300);
  if (!title && !body) return null;
  const url = typeof o.url === "string" && /^https:\/\/[^\s]{3,300}$/.test(o.url) ? o.url : undefined;
  const how = line(o.how, 160);
  return { title: title || body, body: title ? body : "", ...(url ? { url } : {}), ...(how ? { how } : {}) };
}

/** The message Hermes is given: the title, the line under it, and where it opens. */
/**
 * Rule 219: an alert in the Hermes app is a chat with a box to type in, and the owner asked what to do there (2026-12-25).
 * What waits for a press says so. Hermes can't press it, and on a PC its app opens links in its own browser, where the
 * owner isn't signed in and shouldn't be: Hermes's AI uses that same browser.
 */
export function howTo(tag: string | undefined): string | undefined {
  const t = String(tag ?? "");
  const pc = "On a PC, open Daedalus in your own browser.";
  if (/^wait-(perm|missed):/.test(t)) return `Press Allow or Deny in Daedalus: a reply here doesn't count. ${pc}`;
  if (/^wait-(card|approval):/.test(t) || /^(?:teams-updates$|client-pulse$|meeting-fu-)/.test(t)) return `Press Yes or No in Daedalus: a reply here doesn't count. ${pc}`;
  if (/^wait-/.test(t)) return `${/^wait-needs:/.test(t) ? "Answer it" : t === "wait-many" ? "Answer them" : "Open it"} in Daedalus. ${pc}`;
  return undefined;
}

export function noteText(n: PushNoteText): string {
  return [n.title, n.body !== n.title ? n.body : "", n.how ?? "", n.url ?? ""].filter(Boolean).join("\n");
}

/** Ask Hermes again? At once when a pairing file came, went or changed; else every 6 hours (a day when none is there). */
export function askAgain(rec: HermesPushRecord | null, sig: string, now: number): boolean {
  if (!rec || rec.sig !== sig || rec.at > now) return true;
  return now - rec.at > (sig ? 6 : 24) * HOUR;
}

/** The machines to try, in order: this one, the front door's, then the others that are on and say they can. */
export function pushOrder<T extends { host: string; ready: boolean; online: boolean }>(machines: T[], self: string, door?: string | null): T[] {
  const rank = (m: T) => (m.host.toLowerCase() === self.toLowerCase() ? 0 : door && m.host.toLowerCase() === door.toLowerCase() ? 1 : 2);
  return machines.filter((m) => m.ready && m.online).sort((a, b) => rank(a) - rank(b) || a.host.localeCompare(b.host));
}

export interface RetireStep {
  id: "reach" | "route" | "hermes" | "talos" | "token";
  /** check = Daedalus can't tell: the owner looks */
  state: "done" | "todo" | "check";
  text: string;
  href?: string;
  link?: string;
}

/**
 * What is left before the Telegram bot can go. Telegram did two jobs: it brought alerts, and Talos answered there.
 * Empty when this network has no Telegram set up. Daedalus changes none of it by itself.
 */
export function telegramRetire(o: { telegramSet: boolean; to: string; phones: number; hermes?: string | null; bots: { label: string; telegram?: string }[] }): RetireStep[] {
  if (!o.telegramSet) return [];
  const on = o.bots.filter((b) => b.telegram === "true").map((b) => b.label);
  const unsaid = o.bots.filter((b) => b.telegram !== "true" && b.telegram !== "false").map((b) => b.label);
  const moved = o.to === "phone" || o.to === "hermes";
  return [
    o.hermes
      ? { id: "reach", state: "done", text: `Alerts can reach your phone without Telegram: the Hermes app is paired with ${o.hermes}.` }
      : o.phones > 0
        ? { id: "reach", state: "done", text: `Alerts can reach your phone without Telegram: ${o.phones === 1 ? "a phone is" : `${o.phones} phones are`} signed up above.` }
        : { id: "reach", state: "todo", text: "Give alerts another way to your phone: pair the Hermes app with the Hermes that answers the Hub, or use Add your phone above." },
    o.to === "phone" && !o.phones
      ? { id: "route", state: "todo", text: "Alerts are set to go to your phone, but no phone is signed up, so Telegram still gets them. Open this page on the phone and press Switch on." }
      : moved ? { id: "route", state: "done", text: "Alerts no longer go to Telegram." } : { id: "route", state: "todo", text: "Set Alerts go to to Phone or Hermes app. Telegram still stands in when neither can be reached." },
    on.length
      ? { id: "hermes", state: "todo", text: `Hermes itself answers on Telegram on ${on.join(", ")}: switch Answers on Telegram off there.`, href: "/settings#models-settings", link: "Models & settings" }
      : unsaid.length
        ? { id: "hermes", state: "check", text: `Hermes doesn't say whether it answers on Telegram on ${unsaid.join(", ")}. If one does, switch Answers on Telegram off there.`, href: "/settings#models-settings", link: "Models & settings" }
        : { id: "hermes", state: "done", text: "Hermes's own Telegram channel is off on every machine." },
    { id: "talos", state: "check", text: "Talos stops answering on Telegram once its gateway stops: switch off Telegram failover first (Fleet → Talos), then run openclaw gateway stop on the machine it runs on. Ask the same things in the Hermes app or the Hub.", href: "/fleet#talos", link: "Fleet → Talos" },
    { id: "token", state: "todo", text: "Last, when the lines above are done: clear the bot token and chat for this network. Alerts then have no stand-in on Telegram.", href: "/settings#this-network", link: "This network" },
  ];
}
