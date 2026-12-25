/**
 * Which machine may say that others are gone, and when the owner has really been told (rule 215). Pure:
 * scripts/test-steady.mjs.
 *
 * On 25 Dec 2026 Idris-2's Wi-Fi driver let go of the network about twice an hour, for 25 minutes at a time. Each
 * time, everything it could still read (its own copy of the vault) said that the others had stopped checking in, so
 * between 2:46 AM and noon it tried 100 times to say that Legion7 and WINAI5 had gone quiet and that nothing was
 * master. None of it was true, and none of it got out: it had no connection. But each try was first written down as
 * "the owner was told", so once that note reached Legion7 it sent about 21 messages saying it was master "again".
 * A real outage noticed by a machine that can't send would have been marked as told in the same way, and lost.
 */

/** what one look at this machine's own connection found */
export interface Look {
  /** connected to the web front and hearing from it; null = this network has no web front set up here */
  front: boolean | null;
  /** the internet answers; only asked when the front isn't connected (null = not asked) */
  net: boolean | null;
}

export interface ReachState {
  /** the last look */
  at: number;
  /** connected to the front without a break since (0 = not connected) */
  frontSince: number;
  /** on the internet without a break since (0 = not on it) */
  netSince: number;
  hasFront: boolean;
}

/** looks come every minute; a longer silence means this PC slept, stalled or restarted, and what it knows is old */
export const LOOK_GAP_MS = 3 * 60_000;
/** connected this long, it has heard from every machine that is on (heartbeats: 20 s over the front, 1-2 min by OneDrive) */
export const STEADY_MS = 5 * 60_000;
/** a front is set up but not connected: the internet alone must have worked this long (the front itself may be down) */
export const STEADY_NO_FRONT_MS = 15 * 60_000;

export function noteLook(was: ReachState | null, look: Look, now: number): ReachState {
  const unbroken = was && now - was.at <= LOOK_GAP_MS && now >= was.at ? was : null;
  const up = look.front === true || look.net === true;
  return {
    at: now,
    frontSince: look.front === true ? unbroken?.frontSince || now : 0,
    netSince: up ? unbroken?.netSince || now : 0,
    hasFront: look.front !== null,
  };
}

/** May this machine say that others are off? Only once its own connection has been steady for a while. */
export function mayJudge(s: ReachState | null, now: number): boolean {
  if (!s || now - s.at > LOOK_GAP_MS) return false;
  if (s.frontSince && now - s.frontSince >= STEADY_MS) return true;
  return s.netSince > 0 && now - s.netSince >= (s.hasFront ? STEADY_NO_FRONT_MS : STEADY_MS);
}

// ─── a claim is "I am telling the owner"; it counts only once somebody was told ───

export interface Tried {
  at: number;
  n: number;
}
/** the part of a vault record that says whether the owner was told */
export interface Claim {
  /** when the owner was told (or, with told: false, when a machine started telling them) */
  alertedAt?: number;
  alertedBy?: string;
  /** false while it is being sent; a record from before rule 215 has no such field and counts as told */
  told?: boolean;
  /** machines that tried and reached nobody */
  tried?: Record<string, Tried>;
}

/** how long a started send may take before it counts as lost (looking for the machine, the Hermes app and Telegram each have timeouts) */
export const CLAIM_MS = 6 * 60_000;
const TRY_AGAIN_MS = 10 * 60_000;
const TRY_LATER_MS = 60 * 60_000;
/** per machine and message: three tries 10 minutes apart, then hourly; a network with no phone or Telegram isn't asked for ever */
export const MAX_TRIES = 8;

export const wasTold = (c: Claim): boolean => Boolean(c.alertedAt) && c.told !== false;

/** May this machine try (again) now? Its own failed tries space it out; another machine's don't hold it up. */
export function mayTry(tried: Claim["tried"], me: string, now: number): boolean {
  const t = tried?.[me];
  if (!t) return true;
  if (t.n >= MAX_TRIES) return false;
  return now - t.at >= (t.n < 3 ? TRY_AGAIN_MS : TRY_LATER_MS);
}

/** Should this machine tell the owner now? Not when they were told, and not while a send is still going, here (it can outlast a tick) or elsewhere. */
export function mayTell(c: Claim, me: string, now: number): boolean {
  if (wasTold(c)) return false;
  if (c.alertedAt && now - c.alertedAt < CLAIM_MS) return false;
  return mayTry(c.tried, me, now);
}

export function noteTry(tried: Claim["tried"], me: string, now: number): Record<string, Tried> {
  return { ...tried, [me]: { at: now, n: (tried?.[me]?.n ?? 0) + 1 } };
}

/** The record while a machine is telling the owner. */
export function claim<T extends Claim>(c: T, me: string, now: number): T {
  return { ...c, alertedAt: now, alertedBy: me, told: false };
}

/**
 * The record after the send: told, or free again for the next try. Nobody told also takes `alertedAt` out, so a
 * machine still on an older version doesn't read it as told.
 */
export function settle<T extends Claim>(c: T, me: string, now: number, reached: boolean): T {
  const { alertedAt, alertedBy, told: _told, tried, ...rest } = c;
  if (reached) return { ...rest, alertedAt, alertedBy } as T;
  return { ...rest, tried: noteTry(tried, me, now) } as T;
}

/** an "is back" nobody got is tried this often in all, then let go: it is old news by then */
export const BACK_TRIES = 3;

// ─── a machine that keeps dropping off ───

/** this many separate drops in a day and the next one is said once, as a pattern */
export const DROPS_A_DAY = 3;

export interface DropEvent {
  key: string;
  text: string;
}
/**
 * The first three times in a day that a machine goes offline are said each time; after that one message says that it
 * keeps dropping, and the rest of the day's drops are not said one by one (Idris-2 made one an hour all night).
 * `seen` holds the keys already said (`off:<host>:<hour>`) with when.
 */
export function foldDrops<T extends DropEvent>(events: T[], seen: Record<string, number>, names: Record<string, string>, day: string, now: number): DropEvent[] {
  const hostOf = (k: string) => k.slice(4, k.lastIndexOf(":"));
  const out: DropEvent[] = [];
  for (const ev of events) {
    if (!ev.key.startsWith("off:") || seen[ev.key]) {
      out.push(ev);
      continue;
    }
    const host = hostOf(ev.key);
    const before = Object.entries(seen).filter(([k, at]) => k.startsWith("off:") && hostOf(k) === host && now - at < 86_400_000).length;
    if (before < DROPS_A_DAY) {
      out.push(ev);
      continue;
    }
    out.push({
      key: `flap:${host}:${day}`,
      text: `📶 ${names[host] || host} keeps dropping off: this is at least the ${ordinal(before + 1)} time in 24 hours. If it is on, its network connection is the likely cause: plug in a network cable, or look at its Wi-Fi. You won't be told about each drop again today.`,
    });
  }
  return out;
}
const ordinal = (n: number) => {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};
