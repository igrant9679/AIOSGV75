/**
 * Rule 391: which of the owner's mailboxes an email comes from, said before it goes. Until 2 January 2027 only the product
 * updates let them pick one. A client's update, a meeting's follow-up, a watcher's email and the reports went from
 * whichever mailbox was connected first, no card said so, and where none was connected a Yes failed with no way on.
 * Pure and client-safe, no imports (scripts/test-sender.mjs). lib/mailAgent.ts (`senders`, `senderFor`) keeps them.
 */
export interface Mailbox {
  id: string;
  label: string;
  address: string;
}
/** The mailboxes an email can go from, and the one the owner made their usual sender (else the first). */
export interface Senders {
  list: Mailbox[];
  usual: string;
}
/** …for one email: the one it goes from ("" when none is connected). */
export interface FromView {
  id: string;
  list: Mailbox[];
  /** the mailbox chosen for it isn't connected now (signed out, paused, removed): `id` is the one offered instead; with `fixed` nothing goes */
  lost?: true;
  /** it is set somewhere else (an update's stream) */
  fixed?: true;
}

export const CONNECT_AT = "/mail?tab=settings";
export const NO_MAILBOX = "No mailbox is connected in this network, so no email can go out from here yet.";
/** an update's stream names a mailbox that isn't connected: its emails fail, they never leave from another address */
export const LOST_MAILBOX = "The mailbox chosen in this update's stream isn't connected now, so its emails can't go. Connect it again, or choose another one in the stream.";

/** `own`: the mailbox chosen for this email, its client or its stream. */
export function fromView(s: Senders, own?: string, fixed = false): FromView {
  const has = (id?: string) => !!id && s.list.some((m) => m.id === id);
  const id = has(own) ? own! : has(s.usual) ? s.usual : (s.list[0]?.id ?? "");
  return { id, list: s.list, ...(own && !has(own) ? { lost: true as const } : {}), ...(fixed ? { fixed: true as const } : {}) };
}

/** The mailbox a card shows, and so the one it sends with: the one picked there while it is still connected, else the offered one. */
export const shownBox = (f?: FromView, picked?: string): Mailbox | undefined => f?.list.find((m) => m.id === picked) ?? f?.list.find((m) => m.id === f.id);

export const mailboxSay = (m: Pick<Mailbox, "label" | "address">): string => (m.label && m.label !== m.address ? `${m.label} (${m.address})` : m.address);

/** Every client whose sender isn't the usual one. "" takes the choice back: the usual sender again. */
export function cleanSenders(v: unknown, prev: Record<string, string>, known: string[]): Record<string, string> {
  const out = { ...prev };
  if (v && typeof v === "object")
    for (const [k, id] of Object.entries(v as Record<string, unknown>)) {
      if (!known.includes(k)) continue;
      if (typeof id === "string" && /^[\w-]{1,60}$/.test(id)) out[k] = id;
      else delete out[k];
    }
  return out;
}

/** What another machine says about it, checked on arrival. */
export function cleanFrom(v: unknown): FromView | undefined {
  const f = v as Partial<FromView> | null;
  if (!f || typeof f !== "object" || typeof f.id !== "string" || !Array.isArray(f.list)) return undefined;
  const t = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : "");
  const list = f.list.filter((m) => m && typeof m.id === "string" && typeof m.address === "string").slice(0, 30).map((m) => ({ id: t(m.id, 60), label: t(m.label, 80), address: t(m.address, 254) }));
  return { id: list.some((m) => m.id === f.id) ? f.id : "", list, ...(f.lost === true ? { lost: true as const } : {}), ...(f.fixed === true ? { fixed: true as const } : {}) };
}
