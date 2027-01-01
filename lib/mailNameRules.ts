/**
 * Rule 330: emails whose sender and subject couldn't be read. None of the owner's rules, "never move" senders or VIPs
 * can work for one, so nothing is moved on a guess; and the rows listed while it was so get their names back.
 * Pure, tested by scripts/test-gmail-order.mjs.
 */
import { addressOf, domainOf } from "./mailRules";

interface Head {
  from: string;
  subject: string;
  messageId?: string;
}
/** Read and nothing there: a real email has at least one of the three. */
export const nameless = (x: Head) => !x.messageId && !x.subject.trim() && !x.from.replace(/[<>\s]/g, "");

/** Most of what a mailbox gave has no sender: the reading is at fault, not the emails. */
export const unreadable = (list: Head[]): boolean => {
  const n = list.filter(nameless).length;
  return n >= 3 && n * 2 > list.length;
};

export interface NamedMail extends Head {
  date: number;
}
type Row = Head & { account: string; ref?: string; at?: number };
export interface NameState {
  activity: Row[];
  pending: Row[];
  looks?: Row[];
  important?: Row[];
  followups: (Row & { at: number; kind: string; status: string; stranger?: boolean })[];
  payments?: { account: string; ref: string; at: number; merchant: string; domain: string; subject: string }[];
  domains?: Record<string, { paid?: number; other?: number }>;
}

/** Everything of one mailbox that is listed. */
export const rowsOf = (st: NameState, account: string): Row[] => [...st.activity, ...st.pending, ...(st.looks ?? []), ...(st.important ?? []), ...st.followups].filter((x) => x.account === account);

/**
 * Gives one mailbox's rows their sender and subject back, by the ref each was listed under; a follow-up keeps no ref and
 * goes by the email's own time, when only one email has it. Says how many emails got their name.
 */
export function giveNames(st: NameState, account: string, mail: Map<string, NamedMail>, known: (from: string) => boolean): number {
  const done = new Set<string>();
  const give = (x: Row, m: NamedMail | undefined, key: string) => {
    if (!m || nameless(m)) return;
    x.from = m.from;
    x.subject = m.subject.slice(0, 200);
    if (m.messageId) x.messageId = m.messageId;
    done.add(key);
  };
  for (const list of [st.activity, st.pending, st.looks ?? [], st.important ?? []])
    for (const x of list) if (x.account === account && x.ref && nameless(x)) give(x, mail.get(x.ref), x.ref);
  const times = new Map<number, [string, NamedMail][]>();
  for (const e of mail) times.set(e[1].date, [...(times.get(e[1].date) ?? []), e]);
  for (const f of st.followups) {
    const one = f.account === account && nameless(f) ? times.get(f.at) : undefined;
    if (one?.length !== 1) continue;
    give(f, one[0][1], one[0][0]);
    if (f.kind === "asked" && known(f.from)) delete f.stranger;
  }
  const paid = new Set<string>();
  for (const p of st.payments ?? []) {
    if (p.account !== account) continue;
    paid.add(p.ref);
    const m = p.domain || p.subject ? undefined : mail.get(p.ref);
    if (!m || nameless(m)) continue;
    p.domain = domainOf(addressOf(m.from));
    p.subject = m.subject.slice(0, 200);
    if (!p.merchant) p.merchant = p.domain.slice(0, 100);
    done.add(p.ref);
  }
  for (const [ref, m] of mail) {
    const d = domainOf(addressOf(m.from));
    if (!d) continue;
    const seen = ((st.domains ??= {})[d] ??= {});
    const k = paid.has(ref) ? "paid" : "other";
    if (!seen[k] || seen[k]! < m.date) seen[k] = m.date;
  }
  return done.size;
}
