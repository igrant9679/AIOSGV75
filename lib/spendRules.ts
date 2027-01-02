/**
 * Rule 145: the subscriptions & spend agent's pure half (no imports; scripts/test-spend.mjs). Amounts read from what the
 * email classifier wrote, payments grouped by merchant, recurring ones found from their dates, months added up, and the
 * things worth a word: a renewal soon, a price that went up, a subscription that only ever sends receipts.
 */

export interface PaymentIn {
  id: string;
  at: number;
  merchant: string;
  domain: string;
  amount?: string;
  recurring?: boolean;
  subject: string;
  /** rule 375: the money came to the owner (a refund, a statement credit) */
  back?: boolean;
  /** rule 375: it only pays off the owner's own card */
  card?: boolean;
  /** rule 379: what was paid for, as the email names it */
  what?: string;
}
export interface DueIn {
  id: string;
  at: number;
  text: string;
  amount?: string;
  by?: string;
  from: string;
  status: string;
  /** it is charged, or sent, without the owner doing anything */
  autopay?: boolean;
  subject?: string;
}

export interface Money {
  value: number;
  currency: string;
}

const SIGNS: Record<string, string> = { $: "USD", "US$": "USD", "£": "GBP", "€": "EUR", "¥": "JPY", "₹": "INR", "C$": "CAD", "CA$": "CAD", "A$": "AUD", "AU$": "AUD", "R$": "BRL", "₦": "NGN", "₩": "KRW" };
const CODES = /\b(USD|GBP|EUR|CAD|AUD|JPY|INR|NGN|BRL|CHF|SEK|NOK|DKK|NZD|ZAR|MXN|KRW|SGD|HKD)\b/i;

/** Rule 363: an amount as people write it: "$12.99", "£5.00", "CA$40.00"; a code nobody knows stays in front of its number. */
export function moneyWords(m: Money): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: m.currency }).format(m.value);
  } catch {
    return `${m.currency} ${m.value.toFixed(2)}`;
  }
}
/** a number in the money something is charged in */
export const inMoneyOf = (value: number, amount?: Money): string => (amount ? moneyWords({ value, currency: amount.currency }) : value.toFixed(2));
/** Several currencies are never added up: "$30.00 + €12.50". */
export const totalsWords = (t: Record<string, number>): string => Object.entries(t).map(([currency, value]) => moneyWords({ currency, value })).join(" + ") || "nothing";
/** "2026-12" → "December 2026" */
export const monthWords = (ym: string): string => (/^\d{4}-\d{2}$/.test(ym) ? new Date(`${ym}-15T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }) : ym);

/** "$12.99", "£5", "USD 1,200.00", "12,50 €", "€1.234,56" → { value, currency }; null when there is no number. */
export function parseAmount(s?: string): Money | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, " ").trim();
  const num = /-?\d[\d.,' ]*\d|\d/.exec(t)?.[0];
  if (!num) return null;
  let n = num.replace(/[' ]/g, "");
  const lastDot = n.lastIndexOf("."), lastComma = n.lastIndexOf(",");
  if (lastComma > lastDot) {
    // "1.234,56" or "12,50": the comma is the decimal mark when 1-2 digits follow it
    n = /,\d{1,2}$/.test(n) ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
  } else n = n.replace(/,/g, "");
  const value = Math.abs(Number(n));
  if (!Number.isFinite(value)) return null;
  let currency = CODES.exec(t)?.[1]?.toUpperCase();
  if (!currency) for (const [sign, code] of Object.entries(SIGNS).sort((a, b) => b[0].length - a[0].length)) if (t.includes(sign)) {
    currency = code;
    break;
  }
  return { value: Math.round(value * 100) / 100, currency: currency ?? "USD" };
}

const BACK = /\bstatement credits?\b|(?<!\bnon[- ]?)\brefund(?:s|ed)?\b(?! (?:polic|term|window|request))|\bcash ?back (?:payment|reward|deposit|redemption|credit|is|was|has)\b|\bcredits? (?:is|are) on (?:the|its|their) way\b|\bcredited to your\b/i;
const ISSUER = /\b(?:american express|amex|bank of america|barclays?|barclaycard|capital one|chase|citi|citibank|comenity|credit union|discover|synchrony|u\.?s\.? bank|wells fargo|credit cards?)\b|\bcard\)?\s*$/i;
const NO_ISSUER = /\b(?:gift|greeting|post|business|birthday|trading|playing) ?cards?\b/i;
/** a bank is paid for more than its card: these are spending */
const OWED = /\b(?:mortgages?|loans?|lending|auto|car|home|rent|lease|escrow|insurance|memberships?|subscriptions?|tuition|premium)\b/i;
const TOOK = /\b(?:received|got|thanks for|thank you for|posted|processed|confirm\w*|scheduled)\b.{0,30}\bpayment\b|\bpayment\b.{0,40}\b(?:received|posted|processed|confirm\w*|complete\w*|scheduled|credited)\b/i;
/**
 * Rule 375: a payment in the ledger that isn't spending. "back": the money came to the owner. "card": it pays off their own card, and what was
 * bought with it has its own receipts. The sorter says so itself since this rule; what was noted before is told by its words.
 */
export function notSpent(p: Pick<PaymentIn, "merchant" | "subject" | "back" | "card">): "back" | "card" | null {
  if (p.back || BACK.test(p.subject)) return "back";
  return p.card || (ISSUER.test(p.merchant) && !NO_ISSUER.test(p.merchant) && TOOK.test(p.subject) && !OWED.test(`${p.merchant} ${p.subject}`)) ? "card" : null;
}

/** One name per merchant: "Netflix, Inc." / "netflix.com" / "NETFLIX" → "netflix". */
export function merchantKey(merchant: string, domain = ""): string {
  const fromDomain = domain
    .toLowerCase()
    .replace(/^(mail|email|e|info|billing|noreply|no-reply|accounts?|payments?|receipts?|news|notify|notifications?)\./, "")
    .split(".")
    .slice(-2, -1)[0];
  const m = merchant
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|gmbh|plc|pbc|sa|bv|pty)\b\.?/g, "")
    .replace(/\.(com|net|org|io|co|ai|app)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  // a payment processor's name says nothing about what was bought: use the sender's domain
  if (!m || /^(paypal|stripe|square|apple|google|google payments|app store)$/.test(m)) return fromDomain || m || "unknown";
  return m.split(" ").slice(0, 3).join(" ");
}

export interface Subscription {
  key: string;
  name: string;
  domain: string;
  cadence: "weekly" | "monthly" | "quarterly" | "yearly" | "unknown";
  /** the latest amount */
  amount?: Money;
  /** what it costs a month (yearly / 12 …), in its own currency */
  monthly?: number;
  count: number;
  first: number;
  last: number;
  /** when the next charge is expected */
  next?: number;
  /** the latest amount is higher than the one before */
  priceUp?: { from: number; to: number };
  payments: { at: number; amount?: Money; subject: string }[];
}

const DAY = 86_400_000;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const CADENCE_DAYS = { weekly: 7, monthly: 30.44, quarterly: 91.3, yearly: 365.25, unknown: 0 };
export function cadenceOf(gapsDays: number[]): Subscription["cadence"] {
  if (!gapsDays.length) return "unknown";
  const g = median(gapsDays);
  const c: Subscription["cadence"] = g >= 5 && g <= 9 ? "weekly" : g >= 25 && g <= 35 ? "monthly" : g >= 80 && g <= 100 ? "quarterly" : g >= 340 && g <= 390 ? "yearly" : "unknown";
  if (c === "unknown") return c;
  // a steady rhythm: at least two thirds of the gaps near it (a missed month counts as two)
  const step = CADENCE_DAYS[c];
  const near = gapsDays.filter((x) => {
    const k = Math.max(1, Math.round(x / step));
    return k <= 2 && Math.abs(x - k * step) <= step * 0.3;
  }).length;
  return near * 3 >= gapsDays.length * 2 ? c : "unknown";
}
const PER_MONTH = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12, unknown: 0 };

/**
 * Recurring payments: a merchant paid at a steady rhythm (2+ times), or once when the classifier said it renews
 * (then the rhythm is a guess from the wording: "annual" / "year" → yearly, else monthly).
 */
export function findSubscriptions(payments: PaymentIn[]): Subscription[] {
  const groups = new Map<string, PaymentIn[]>();
  for (const p of payments) {
    if (notSpent(p)) continue;
    const k = merchantKey(p.merchant, p.domain);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const out: Subscription[] = [];
  for (const [key, list0] of groups) {
    // one payment per day per merchant (a receipt and its invoice are one charge)
    const list = list0.sort((a, b) => a.at - b.at).filter((p, i, a) => i === 0 || p.at - a[i - 1].at > DAY * 0.9);
    const gaps = list.slice(1).map((p, i) => (p.at - list[i].at) / DAY);
    let cadence = cadenceOf(gaps);
    const said = list.some((p) => p.recurring);
    if (cadence === "unknown") {
      if (!said) continue;
      cadence = list.some((p) => /annual|year|yearly|12[- ]month/i.test(p.subject)) ? "yearly" : list.length === 1 || gaps.every((g) => g > 20) ? "monthly" : "unknown";
      if (cadence === "unknown") continue;
    }
    const amounts = list.map((p) => parseAmount(p.amount));
    const lastAmt = [...amounts].reverse().find(Boolean) ?? undefined;
    const prevAmt = amounts.slice(0, -1).reverse().find((a) => a && lastAmt && a.currency === lastAmt.currency);
    // two plans with one company (10, 20, 10, 20) is no price that goes up each time: higher than each of the three before it
    const before = Math.max(0, ...amounts.slice(0, -1).slice(-3).map((a) => (a && a.currency === lastAmt?.currency ? a.value : 0)));
    const last = list[list.length - 1];
    out.push({
      key,
      name: last.merchant || key,
      domain: last.domain,
      cadence,
      amount: lastAmt,
      monthly: lastAmt ? Math.round(lastAmt.value * PER_MONTH[cadence] * 100) / 100 : undefined,
      count: list.length,
      first: list[0].at,
      last: last.at,
      next: Math.round(last.at + CADENCE_DAYS[cadence] * DAY),
      priceUp: prevAmt && lastAmt && lastAmt.value > Math.max(before, prevAmt.value) * 1.02 ? { from: prevAmt.value, to: lastAmt.value } : undefined,
      payments: list.slice(-24).map((p, i, a) => ({ at: p.at, amount: amounts[amounts.length - a.length + i] ?? undefined, subject: p.subject })),
    });
  }
  return out.sort((a, b) => (b.monthly ?? 0) - (a.monthly ?? 0));
}

/** Rule 340: the months worth a line: up to the first one a payment was seen in. What lies before says nothing. */
export function knownMonths<T extends { count: number; unsaid?: number }>(newestFirst: T[]): T[] {
  const first = newestFirst.map((m) => m.count + (m.unsaid ?? 0) > 0).lastIndexOf(true);
  return newestFirst.slice(0, first + 1);
}

export interface Month {
  month: string;
  totals: Record<string, number>;
  count: number;
  /** payments whose email gives no amount: they are in no total, and the page says so (rule 375) */
  unsaid: number;
  /** rule 377: who got it, the most first */
  who: Company[];
}
export interface Company {
  key: string;
  name: string;
  totals: Record<string, number>;
  count: number;
  unsaid: number;
  /** rule 379: what the payments were for, the most frequent first */
  what?: What[];
}
interface What {
  what: string;
  n: number;
}
/** One more of it; "Creator plan" and "creator plan." are one thing. */
function also(list: What[], what: string, n = 1): void {
  const plain = (s: string) => s.toLowerCase().replace(/[\s.,;:]+$/, "");
  const had = list.find((x) => plain(x.what) === plain(what));
  if (had) had.n += n;
  else list.push({ what, n });
  list.sort((a, b) => b.n - a.n);
}
/** "Creator plan ×7 · Storage", "… · 2 other things" */
export function whatWords(list: What[] | undefined, most = 3): string {
  const all = list ?? [];
  const shown = all.length === most + 1 ? all : all.slice(0, most); // "1 other thing" says less than its name
  return [...shown.map((x) => `${x.what}${x.n > 1 ? ` ×${x.n}` : ""}`), ...(all.length > shown.length ? [`${all.length - shown.length} other things`] : [])].join(" · ");
}
/** "3 more payments don't say how much in the email." */
export const unsaidWords = (n: number): string => `${n} more ${n === 1 ? "payment doesn't" : "payments don't"} say how much in the email.`;
const wordsOf = (s: string): string[] => s.toLowerCase().replace(/\b(?:inc|llc|ltd|limited|corp|corporation|gmbh|plc|pbc)\b\.?/g, " ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** What it was for, unless that only says the company again: "Garden Cloud" from Garden Cloud, or from "Seed Ltd. (Garden Cloud)". */
export function whatFor(p: Pick<PaymentIn, "what" | "merchant">): string | undefined {
  if (!p.what) return undefined;
  const company = new Set(wordsOf(p.merchant));
  return wordsOf(p.what).every((w) => company.has(w)) ? undefined : p.what;
}
/**
 * Each charge once. A receipt and its invoice come on one day with one amount; two receipts of one kind with two numbers are two charges
 * (rule 377: a company that takes $10 twice in a day took $20). `a` is null for a charge whose email gives no amount. `what` may stand in either
 * of the two (rule 379).
 */
function charges(payments: PaymentIn[]): { p: PaymentIn; key: string; a: Money | null; what?: string }[] {
  const keyOf = (p: PaymentIn) => merchantKey(p.merchant, p.domain);
  const day = (p: PaymentIn) => `${keyOf(p)}|${new Date(p.at).toDateString()}`;
  const spent = payments.filter((p) => !notSpent(p));
  const said = new Set(spent.filter((p) => parseAmount(p.amount)).map(day));
  const out: { p: PaymentIn; key: string; a: Money | null; what?: string }[] = [];
  // one company's emails of one day about one amount: by kind (receipt, invoice), what each is for
  const seen = new Map<string, { counted: typeof out; kinds: Map<string, Map<string, string | undefined>> }>();
  for (const p of spent) {
    const a = parseAmount(p.amount);
    if (!a) {
      if (!said.has(day(p))) out.push({ p, key: keyOf(p), a, what: whatFor(p) }); // the invoice beside a receipt that says it is the same charge
      continue;
    }
    const id = `${day(p)}|${a.value}|${a.currency}`;
    const same = seen.get(id) ?? { counted: [], kinds: new Map<string, Map<string, string | undefined>>() };
    seen.set(id, same);
    const subject = p.subject.toLowerCase().trim();
    const kind = subject.replace(/\S*\d\S*/g, "#");
    const told = same.kinds.get(kind) ?? new Map<string, string | undefined>();
    told.set(subject, told.get(subject) ?? whatFor(p));
    same.kinds.set(kind, told);
    if (told.size <= same.counted.length) continue;
    const one = { p, key: keyOf(p), a };
    same.counted.push(one);
    out.push(one);
  }
  // rule 379: as many names as one kind gives: a receipt that names nothing takes its invoice's, never another receipt's
  for (const { counted, kinds } of seen.values()) {
    const names = [...kinds.values()].map((k) => [...k.values()].filter((x): x is string => !!x)).sort((x, y) => y.length - x.length)[0];
    counted.forEach((c, i) => void (c.what = names[i]));
  }
  return out;
}
const plus = (t: Record<string, number>, m: Money): void => void (t[m.currency] = Math.round(((t[m.currency] ?? 0) + m.value) * 100) / 100);
/** Who got the most first. Amounts in different money can't be compared: the one most payments were made in goes first, then the next. */
function mostFirst(who: Company[]): Company[] {
  const used: Record<string, number> = {};
  for (const c of who) for (const currency of Object.keys(c.totals)) used[currency] = (used[currency] ?? 0) + c.count;
  const order = Object.keys(used).sort((a, b) => used[b] - used[a] || Number(b === "USD") - Number(a === "USD") || a.localeCompare(b));
  const more = (a: Company, b: Company) => order.map((k) => (b.totals[k] ?? 0) - (a.totals[k] ?? 0)).find((d) => d) ?? 0;
  return who.sort((a, b) => more(a, b) || b.count + b.unsaid - a.count - a.unsaid || a.name.localeCompare(b.name));
}

/** Spending per month (YYYY-MM) per currency, newest first, `months` of them. */
export function monthlyTotals(payments: PaymentIn[], months = 12, now = Date.now()): Month[] {
  const d = new Date(now);
  const keys: string[] = [];
  for (let i = 0; i < months; i++) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    keys.push(`${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`);
  }
  const rows = new Map(keys.map((k) => [k, { month: k, totals: {} as Record<string, number>, count: 0, unsaid: 0, who: [] as Company[] }]));
  for (const { p, key, a, what } of charges([...payments].sort((x, y) => y.at - x.at))) {
    const dt = new Date(p.at);
    const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const row = rows.get(k);
    if (!row) continue;
    let its = row.who.find((c) => c.key === key);
    if (!its) row.who.push((its = { key, name: p.merchant || key, totals: {}, count: 0, unsaid: 0 })); // newest first: the name as it is written now
    if (what) also((its.what ??= []), what);
    for (const x of [row, its]) {
      if (!a) x.unsaid++;
      else {
        x.count++;
        plus(x.totals, a);
      }
    }
  }
  for (const row of rows.values()) mostFirst(row.who);
  return keys.map((k) => rows.get(k)!);
}

/** Rule 377: several months as one: who got the most of all of it. */
export function together(months: Month[]): Month {
  const all: Month = { month: "", totals: {}, count: 0, unsaid: 0, who: [] };
  const add = (to: { totals: Record<string, number>; count: number; unsaid: number }, x: { totals: Record<string, number>; count: number; unsaid: number }) => {
    for (const [currency, value] of Object.entries(x.totals)) plus(to.totals, { currency, value });
    to.count += x.count;
    to.unsaid += x.unsaid;
  };
  for (const m of months) {
    add(all, m);
    for (const c of m.who) {
      let its = all.who.find((x) => x.key === c.key);
      if (!its) all.who.push((its = { key: c.key, name: c.name, totals: {}, count: 0, unsaid: 0 }));
      add(its, c);
      for (const w of c.what ?? []) also((its.what ??= []), w.what, w.n);
    }
  }
  mostFirst(all.who);
  return all;
}
const times = (n: number): string => `${n} payment${n === 1 ? "" : "s"}`;
/** "$84.50 · 7 payments", "$12.00 · 2 payments, 1 without an amount", "2 payments, no amount" */
export function companyWords(c: Pick<Company, "totals" | "count" | "unsaid">): string {
  if (!c.count) return c.unsaid ? `${times(c.unsaid)}, no amount` : "nothing seen";
  const n = c.count + c.unsaid;
  return `${totalsWords(c.totals)}${n > 1 ? ` · ${times(n)}` : ""}${c.unsaid ? `, ${c.unsaid} without an amount` : ""}`;
}
/** For the month's message: "The largest: Seed Ltd. ($84.50 in 7 payments), Oakline ($60.00) and Fern Shop ($35.00)." */
export function mostWords(m: Month): string {
  const who = m.who.filter((c) => c.count);
  if (!who.length) return "";
  const one = (c: Company) => `${c.name} (${totalsWords(c.totals)}${c.count > 1 ? ` in ${times(c.count)}` : ""})`;
  if (who.length === 1) return `All of it went to ${who[0].name.replace(/[.\s]+$/, "")}.`;
  const named = who.slice(0, 3).map(one);
  return `${who.length > 3 ? "The largest:" : "It went to"} ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}.`;
}

export interface Flag {
  key: string;
  kind: "renews-soon" | "price-up" | "only-receipts" | "due" | "adds-up" | "extra-use";
  text: string;
  sub?: string;
  at?: number;
  /** since when it is worth saying: a date that is still to come can't tell how long something has waited */
  since?: number;
  /** a payment that goes out by itself: news for the brief, nothing to do (rule 334) */
  auto?: true;
  /** rule 377: said on the page only: it rings nowhere and is no card */
  here?: true;
}

/**
 * Rule 377: many small payments to one company in a month. None of them is a subscription, so nothing said what they come to. This month or the
 * last one: four or more, and a tenth of that month's spending. A weekly subscription is four a month too: its cost stands in its own row.
 */
export function addsUp(months: Month[], subs: Pick<Subscription, "key" | "cadence">[] = []): Flag[] {
  const weekly = new Set(subs.filter((s) => s.cadence === "weekly").map((s) => s.key));
  const done = new Set<string>();
  const out: Flag[] = [];
  months.slice(0, 2).forEach((m, i) => {
    for (const c of m.who) {
      if (done.has(c.key) || weekly.has(c.key) || c.count < 4) continue;
      const most = Object.entries(c.totals).find(([currency, value]) => value >= (m.totals[currency] ?? 0) / 10);
      if (!most) continue;
      done.add(c.key);
      const before = months[i + 1]?.who.find((x) => x.key === c.key && x.count);
      const name = (ym: string) => monthWords(ym).split(" ")[0];
      out.push({ key: `adds:${c.key}:${m.month}`, kind: "adds-up", here: true, text: `${c.name}: ${times(c.count)} in ${name(m.month)}, ${totalsWords(c.totals)} together${before ? ` (${name(months[i + 1].month)}: ${before.count}, ${totalsWords(before.totals)})` : ""}.${c.what?.length ? ` For: ${whatWords(c.what).replace(/\.$/, "")}.` : ""}` });
    }
  });
  return out;
}

/**
 * "Your payment of $40.00 is scheduled for January 4": the owner has arranged it, or it is arranged. Read from the subject
 * and the summary, so what was noted before the sorter knew `autopay` for it is right too. "No payment is scheduled" isn't.
 */
export function paysItself(...texts: (string | undefined)[]): boolean {
  return texts.some((t) => !!t && !/\bno (?:\w+ )?payment\b|\b(?:unless|until|if|once|when|before)\b.{0,40}\bpayment\b/i.test(t) && /\b(?:payment|autopay|transfer)\b.{0,80}\b(?:is|was|are|has been|have been)\s+(?:now\s+)?(?:scheduled|set up)\b/i.test(t));
}

/**
 * The day a bill is due, as the reader's own day: its noon. "2027-01-04" alone is midnight in London, which is still the 3rd
 * in New York: every bill was announced a day early there. Anything with a time in it keeps its own day.
 */
export function dueDay(by: string | undefined): number | null {
  if (!by) return null;
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(by.trim());
  if (bare) return new Date(+bare[1], +bare[2] - 1, +bare[3], 12).getTime();
  const at = Date.parse(by);
  return Number.isFinite(at) ? new Date(at).setHours(12, 0, 0, 0) : null;
}
const longDay = (at: number): string => new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
/** "is due tomorrow (Friday, January 1)". */
export function dueWords(at: number, now: number): string {
  const days = Math.round((new Date(at).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / DAY);
  return days === 0 ? "is due today" : days === 1 ? `is due tomorrow (${longDay(at)})` : days < 0 ? `was due ${longDay(at)}` : `is due ${longDay(at)}`;
}
/** "2027-01-04" in a list: "Mon, Jan 4". A day it can't be sure of stays as it was written. */
export function shortDay(by: string | undefined): string {
  const at = by && /^\d{4}-\d{2}-\d{2}/.test(by.trim()) ? dueDay(by) : null;
  return at === null ? (by ?? "") : new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}
/** A payment's day in a list: "by Mon, Jan 4", "goes out by itself Mon, Jan 4". */
export function payDay(f: { by?: string; autopay?: boolean; subject?: string; text?: string }): string {
  const day = shortDay(f.by);
  if (f.autopay || paysItself(f.subject, f.text)) return `goes out by itself${day ? ` ${day}` : ""}`;
  return day ? `by ${day}` : "";
}
/** "goes out by itself Monday, January 4". */
function outWords(at: number, now: number): string {
  const days = Math.round((new Date(at).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / DAY);
  return days === 0 ? "goes out by itself today" : days === 1 ? `goes out by itself tomorrow (${longDay(at)})` : `goes out by itself ${longDay(at)}`;
}

/**
 * What to tell the owner. `marks` are the owner's own answers per subscription ("keep" silences "only receipts",
 * "cancel" is their note to cancel it). `domains` says when mail other than receipts last came from each sender.
 */
export function flagsFor(subs: Subscription[], dues: DueIn[], domains: Record<string, { paid?: number; other?: number }>, marks: Record<string, "keep" | "cancel">, now = Date.now()): Flag[] {
  const out: Flag[] = [];
  const money = (s: Subscription) => (s.amount ? moneyWords(s.amount) : "");
  for (const s of subs) {
    if (s.next && s.next > now - 3 * DAY && s.next - now < (s.cadence === "yearly" ? 21 : 4) * DAY && s.next - now > -3 * DAY)
      out.push({ key: `renew:${s.key}:${new Date(s.next).toISOString().slice(0, 10)}`, kind: "renews-soon", sub: s.key, at: s.next, since: Math.max(s.last, s.next - (s.cadence === "yearly" ? 21 : 4) * DAY), text: `${s.name} renews about ${longDay(s.next)}${money(s) ? ` (${money(s)})` : ""}${marks[s.key] === "cancel" ? ": you marked it to cancel" : ""}.` });
    if (s.priceUp) out.push({ key: `price:${s.key}:${s.priceUp.to}`, kind: "price-up", sub: s.key, text: `${s.name} went up from ${inMoneyOf(s.priceUp.from, s.amount)} to ${inMoneyOf(s.priceUp.to, s.amount)}.` });
    const other = domains[s.domain]?.other ?? 0;
    if (marks[s.key] !== "keep" && s.count >= 2 && now - s.last < 60 * DAY && now - other > 90 * DAY)
      out.push({ key: `quiet:${s.key}`, kind: "only-receipts", sub: s.key, text: `${s.name}: only receipts from them for 90+ days. Still using it?` });
  }
  for (const d of dues) {
    if (d.status !== "open" || !d.by) continue;
    const by = dueDay(d.by);
    if (by !== null && (d.autopay || paysItself(d.subject, d.text))) {
      if (by - now < 7 * DAY && by >= new Date(now).setHours(0, 0, 0, 0)) out.push({ key: `due:${d.id}`, kind: "due", at: by, since: Math.max(d.at, by - 7 * DAY), auto: true, text: `${d.text}${d.amount ? ` (${d.amount})` : ""} ${outWords(by, now)}.` });
      continue;
    }
    if (by !== null && by - now < 7 * DAY && by - now > -2 * DAY) out.push({ key: `due:${d.id}`, kind: "due", at: by, since: Math.max(d.at, by - 7 * DAY), text: `${d.text}${d.amount ? ` (${d.amount})` : ""} ${dueWords(by, now)}.` });
  }
  return out;
}

/** Where usage credits are switched off: a team's are its owner's, on another page than one's own. */
const creditsSwitch = (plan?: string): string => (/team|enterprise/i.test(plan ?? "") ? "Organization settings, Usage (an owner of the team)" : "Settings, Usage");
/** Rule 378: a Claude login that is past its plan and charged by use: once a day while it lasts, and a new day begins at eight, not at midnight. */
export function chargedFlags(logins: { account: string; label: string; plan?: string; at: number }[]): Flag[] {
  return logins.map((l) => ({ key: `extra:${l.account}:${new Date(l.at - 8 * 3_600_000).toLocaleDateString("sv")}`, kind: "extra-use" as const, at: l.at, since: l.at, text: `${l.label} is past its plan and charged by use now. To stop it, switch off Usage credits on claude.ai: ${creditsSwitch(l.plan)}.` }));
}

/** Monthly cost of the subscriptions, per currency. */
export function subscriptionTotals(subs: Subscription[], marks: Record<string, "keep" | "cancel"> = {}): Record<string, number> {
  const t: Record<string, number> = {};
  for (const s of subs) if (s.amount && s.monthly) t[s.amount.currency] = Math.round(((t[s.amount.currency] ?? 0) + (marks[s.key] === "cancel" ? 0 : s.monthly)) * 100) / 100;
  return t;
}
