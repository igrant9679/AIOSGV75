import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanSkips, setupItems, setupLine, type SetupFacts, type SetupItem } from "./setupLeftRules";
import { readStoredSync } from "./safeWrite";

/**
 * Rule 229: the facts behind "what is left to set up", read on the agents' home (their mailboxes, calendars and test
 * accounts are only there). Each is read by itself: one that fails says "couldn't be checked", never "to do".
 */
const FILE = () => path.join(vaultInfo().base, "Cluster", "setup-skips.json");
function readSkips(): string[] {
  try {
    return cleanSkips(readStoredSync(FILE()));
  } catch {
    return [];
  }
}

const READ_MS = 12_000;
/** the fact, `null` when it couldn't be read in time, `undefined` when it doesn't apply here */
async function fact<T>(applies: boolean, read: () => Promise<T> | T): Promise<T | null | undefined> {
  if (!applies) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve().then(read), new Promise<null>((r) => (timer = setTimeout(() => r(null), READ_MS)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function facts(): Promise<SetupFacts> {
  const [{ moduleOn }, { homeAskedAt }, { readConfig, clusterStatus }] = await Promise.all([import("./modules"), import("./netAlerts"), import("./cluster")]);
  const managed = (await homeAskedAt().catch(() => null)) !== null;
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  const mine = !managed;
  const [alerts, mail, calendars, projectHomes, incidents, streams, testerLogins, community, assistants, levelup, autoInstall, backup, waitAtSignIn, startMemory] = await Promise.all([
    fact(mine, async () => {
      const [{ ownerPhones, ownerDevices }, { maybePhone }, { effectiveNetSettings }, { telegramTransport }, { hermesPushMachines }] = await Promise.all([import("./push"), import("./alertRouteRules"), import("./netSettings"), import("./telegram"), import("./hermesPush")]);
      return { to: String(effectiveNetSettings().alertsTo), phones: await ownerPhones(), app: (await hermesPushMachines()).length > 0, unsure: (await ownerDevices()).find((d) => maybePhone(d))?.label ?? null, telegram: telegramTransport() === "bot" };
    }),
    // also in a network looked after from another one: its emails go from a mailbox of its own (rules 391, 393)
    fact(moduleOn("mail"), async () => {
      const v = await (await import("./mailAgent")).mailView();
      const ended = new Set(v.troubles.filter((t) => t.signIn).map((t) => t.id)); // it has a sign-in, and the server refuses it
      return v.accounts.filter((x) => x.enabled).map((x) => ({ label: x.label, signedIn: x.signedIn && !ended.has(x.id), trial: x.trial }));
    }),
    fact(mine && moduleOn("meetings"), async () => {
      const [m, a] = await Promise.all([(await import("./meetings")).meetingsView(), (await import("./mailAgent")).mailView()]);
      return m.calendars.filter((c) => c.enabled).length + a.accounts.filter((x) => (x as { calendar?: boolean }).calendar === true).length;
    }),
    fact(true, async () => (await import("./projectHomes")).readHomes().length),
    fact(mine && moduleOn("incidents"), async () => {
      const v = await (await import("./incidents")).incidentsView();
      return { apps: v.apps.length, signature: Boolean(v.settings.signature.trim()) };
    }),
    fact(mine && moduleOn("teamsupdates"), async () => {
      const s = (await (await import("./teamsUpdates")).teamsUpdatesView()).streams;
      return { total: s.length, on: s.filter((x) => x.enabled).length };
    }),
    fact(moduleOn("tester") && process.platform === "win32", async () => (await (await import("./testerLogins")).listLogins()).length),
    fact(mine && moduleOn("community"), async () => Boolean((await (await import("./communityPost")).postingView()).posting.account)),
    fact(true, async () => (await import("./people")).readPeople().filter((p) => !p.off).length),
    fact(mine && moduleOn("levelup"), async () => (await import("./levelup")).levelupConnected()),
    fact(true, async () => (await import("./autoUpdate")).readAutoSettings().on),
    fact(true, async () => {
      const c = (await import("./vaultBackup")).readBackupConfig();
      return { on: Boolean(c?.enabled), lastAt: c?.lastAt };
    }),
    fact(true, async () => {
      const [{ knownMachine, readWakeInfo }, st] = await Promise.all([import("./wake"), clusterStatus()]);
      const out: string[] = [];
      for (const n of st.nodes) {
        if (n.role !== "primary" && n.role !== "backup") continue;
        const w = n.self ? readWakeInfo() : ((await knownMachine(n.host))?.wake ?? null);
        if (w?.autoLogon === false) out.push(n.label || n.host);
      }
      return out;
    }),
    fact(true, async () => {
      const v = await (await import("./startMemory")).startMemoryView();
      return { on: v.on, there: v.lines.length > 0, waiting: v.waiting };
    }),
  ]);
  return { managed, home: label, alerts, mail, calendars, projectHomes, incidents, streams, testerLogins, community, assistants, levelup, autoInstall, backup, waitAtSignIn, startMemory };
}

export async function setupLeftView(): Promise<{ items: SetupItem[]; line: string; now: number }> {
  const items = setupItems(await facts(), readSkips());
  return { items, line: setupLine(items), now: items.filter((i) => i.state === "todo" && i.when === "now").length };
}

/** "Not for me" and its undo. Kept in the vault, so every machine's page agrees. */
export async function setupLeftPost(b: Record<string, unknown>): Promise<unknown> {
  const id = String(b.id ?? "");
  if ((b.action !== "skip" && b.action !== "unskip") || !cleanSkips({ skips: [id] }).length) throw Object.assign(new Error("Say which line, and skip or unskip."), { status: 400 });
  if (!(await vaultAvailable())) throw Object.assign(new Error("The vault isn't available on this machine, so nothing was saved."), { status: 503 });
  const skips = b.action === "skip" ? [...new Set([...readSkips(), id])] : readSkips().filter((x) => x !== id);
  const f = FILE();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await (await import("./safeWrite")).replaceFile(f, JSON.stringify({ skips }, null, 2));
  return setupLeftView();
}
