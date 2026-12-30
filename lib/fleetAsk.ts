import { lastIsGood } from "./peerWaitRules";

/**
 * Rule 265: one question to several machines at once, for something the owner is looking at. Who answers within `waitMs` is
 * shown as it is now; who doesn't, with its last answer when that is at most `keepMs` old, while the new one is still on its
 * way and stands ready for the next look. The same question to the same machine is never asked twice at a time.
 * On globalThis, because each route is a bundle of its own.
 */
export interface Answer<T> {
  host: string;
  label: string;
  value?: T;
  /** set: this is its last answer, that many milliseconds old */
  old?: number;
  /** no answer yet and none to show */
  late?: boolean;
  error?: Error;
}
const G = ((globalThis as unknown as { __mcFleetAsk?: { last: Map<string, { at: number; value: unknown }>; going: Map<string, Promise<unknown>> } }).__mcFleetAsk ??= { last: new Map(), going: new Map() });
const keyOf = (host: string, p: string) => `${host.toLowerCase()} ${p}`;

export async function askMachines<T>(p: string, machines: { host: string; label?: string }[], o: { waitMs: number; timeoutMs: number; keepMs: number }): Promise<Answer<T>[]> {
  const { peerFetch } = await import("./peer");
  return Promise.all(
    machines.map(async (m): Promise<Answer<T>> => {
      const who = { host: m.host, label: m.label || m.host };
      const k = keyOf(m.host, p);
      let going = G.going.get(k) as Promise<T> | undefined;
      if (!going) {
        const mine: Promise<T> = peerFetch<T>(m.host, p, { timeoutMs: o.timeoutMs })
          .then((value) => {
            if (G.going.get(k) === mine) G.last.set(k, { at: Date.now(), value }); // forgotten meanwhile: it is from before that change
            return value;
          })
          .finally(() => {
            if (G.going.get(k) === mine) G.going.delete(k);
          });
        mine.catch(() => {});
        G.going.set(k, mine);
        going = mine;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slow = new Promise<"slow">((r) => (timer = setTimeout(() => r("slow"), o.waitMs)));
      try {
        const got = await Promise.race([going.then((value) => ({ value })), slow]);
        if (got !== "slow") return { ...who, value: got.value };
      } catch (e) {
        return { ...who, error: e as Error };
      } finally {
        clearTimeout(timer);
      }
      const last = G.last.get(k);
      return last && lastIsGood(last.at, Date.now(), o.keepMs) ? { ...who, value: last.value as T, old: Math.max(0, Date.now() - last.at) } : { ...who, late: true };
    }),
  );
}

/** Something was just changed on that machine (or anywhere): what it said before doesn't count any more. */
export function forgetAnswers(host?: string): void {
  const of = host ? `${host.toLowerCase()} ` : "";
  for (const map of [G.last, G.going]) for (const k of [...map.keys()]) if (k.startsWith(of)) map.delete(k);
}
