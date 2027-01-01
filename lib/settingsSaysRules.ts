import { counted } from "./countWords";
import { few, type Says } from "./fleetSaysRules";
import { currentState, type BotSignIn } from "./hermesSignInRules";
import { noProviderPicked } from "./hermesModelRules";

/**
 * Rule 352: what each part of Settings says about itself while it is folded. Settings was 11,800 pixels on a phone: every form of every part stood open, and
 * whether something was wrong in one of them was only seen by reading all of it. `bad` makes a line amber: only for what the owner can put right there.
 * No answer yet = "Looking…", never a guess. Pure, tested by scripts/test-settings-page.mjs.
 */
export const LOOKING: Says = { text: "Looking…" };

const botName = (b: { name: string; title?: string }) => (b.name === "default" ? "Hermes" : b.title || b.name);

type Bot = { name: string; title?: string; model?: string; provider?: string; ultra?: boolean; signIn?: BotSignIn };
type HermesMachine = { label: string; online?: boolean; bots: Bot[] };

/** Can this Bot answer, and if not, why: the one test for the row, its machine's line and the whole part's line. */
export function botTrouble(b: Bot, now: number): "signin" | "soon" | "model" | null {
  const st = b.ultra ? currentState(b.signIn, now) : "ok";
  if (st === "expired" || st === "out") return "signin";
  if (!b.model || noProviderPicked(b.provider)) return "model";
  return st === "soon" ? "soon" : null;
}

/** One machine's Hermes in a line: how many Bots it has, and which of them can't answer. */
export function hermesMachineSays(m: HermesMachine, now: number): Says {
  const of = (t: string) => m.bots.filter((b) => botTrouble(b, now) === t).map(botName);
  const [signin, model, soon] = [of("signin"), of("model"), of("soon")];
  if (signin.length) return { text: `${few(signin)} can't answer: the Google sign-in ran out`, bad: true };
  if (model.length) return { text: `No model picked for ${few(model)}`, bad: true };
  if (soon.length) return { text: `The Google sign-in of ${few(soon)} ends soon`, bad: true };
  const main = m.bots.find((b) => b.name === "default");
  const others = m.bots.filter((b) => b.name !== "default").map(botName);
  return { text: [main?.model ?? "", others.length ? `also ${few(others, 3)}` : ""].filter(Boolean).join(" · ") };
}

export function hermesSays(machines: HermesMachine[] | null, door: { ready: boolean; label?: string; host?: string } | null | undefined, now: number): Says {
  if (!machines) return LOOKING;
  const has = machines.filter((m) => m.bots.length);
  if (!has.length) return { text: "No machine has Hermes yet" };
  const troubled = (t: string) => has.flatMap((m) => m.bots.filter((b) => botTrouble(b, now) === t).map((b) => ({ bot: botName(b), on: m.label })));
  const names = (l: { bot: string; on: string }[]) => {
    const bots = [...new Set(l.map((x) => x.bot))];
    return bots.length === 1 ? `${bots[0]} on ${few(l.map((x) => x.on))}` : few(l.map((x) => `${x.bot} on ${x.on}`));
  };
  const signin = troubled("signin");
  if (signin.length) return { text: `${names(signin)} can't answer: the Google sign-in ran out`, bad: true };
  const model = troubled("model");
  if (model.length) return { text: `No model picked for ${names(model)}`, bad: true };
  const soon = troubled("soon");
  if (soon.length) return { text: `The Google sign-in of ${names(soon)} ends soon`, bad: true };
  return { text: `${door?.ready && (door.label || door.host) ? `${door.label || door.host} answers you on the Hub. ` : ""}Hermes on ${counted(has.length, "machine")}` };
}

export function ownWorkSays(own: { label: string; model: string; def: string }[] | null): Says {
  if (!own) return LOOKING;
  const mine = own.filter((u) => u.model !== u.def).map((u) => u.label);
  if (!mine.length) return { text: `${counted(own.length, "job")}, each on its usual Claude model` };
  return { text: `You changed ${few(mine)}; the other ${own.length - mine.length} are on their usual model` };
}

type LoginOf = { state?: string };
type ToolMachine = { label: string; claude?: LoginOf; codex?: LoginOf; clis: { claude?: string; codex?: string } };
const signedIn = (n: number, of: number) => `Signed in on ${n === of && n > 1 ? `all ${n} machines` : counted(n, "machine")}`;

/** Codex's sign-ins in a line. A machine without Codex, or never signed in to it, is a choice and no trouble; one on an API key is billed for every run. */
export function codexSays(machines: ToolMachine[]): Says {
  const on = (...states: string[]) => machines.filter((m) => states.includes(m.codex?.state ?? "")).map((m) => m.label);
  const [out, billed, ok] = [on("out", "failing"), on("api"), on("ok")];
  if (out.length) return { text: `Signed out on ${few(out)}`, bad: true };
  if (billed.length) return { text: `On an API key that is billed for every run on ${few(billed)}`, bad: true };
  return { text: ok.length ? signedIn(ok.length, machines.length) : "Not signed in on any machine" };
}

/** Claude's and Codex's sign-ins, as their rows inside say them; then whether the tools are being updated. */
export function toolsSays(machines: ToolMachine[] | null, updating: boolean): Says {
  if (!machines) return LOOKING;
  const on = (tool: "claude" | "codex", ...states: string[]) => machines.filter((m) => states.includes(m[tool]?.state ?? "")).map((m) => m.label);
  const out = { claude: on("claude", "out", "failing"), codex: on("codex", "out", "failing") };
  const words: string[] = [];
  if (out.claude.length) words.push(`Claude is signed out on ${few(out.claude)}`);
  if (out.codex.length) words.push(`Codex is signed out on ${few(out.codex)}`);
  if (on("codex", "api").length) words.push(`Codex is billed for every run on ${few(on("codex", "api"))}`);
  const soon = on("claude", "soon");
  if (soon.length) words.push(`${out.claude.length ? "it ends" : "Claude's sign-in ends"} soon on ${few(soon)}`);
  if (words.length) return { text: words.join("; "), bad: true };
  if (updating) return { text: "Their newest versions are being installed" };
  const ok = on("claude", "ok").length;
  return { text: ok ? `Claude is signed in on ${ok === machines.length && ok > 1 ? `all ${ok}` : counted(ok, "machine")}` : "" };
}

export function setupLeftSays(v: { line: string; items: { title: string; state: string; when: string }[] } | null): Says {
  if (!v) return LOOKING;
  const now = v.items.filter((i) => i.state === "todo" && i.when === "now").map((i) => i.title);
  return now.length ? { text: few(now), bad: true } : { text: v.line };
}

type Llm = { name: string; hasKey?: boolean };
export function modelsSays(llms: Llm[] | null): Says {
  if (!llms) return LOOKING;
  const bare = llms.filter((l) => !l.hasKey).map((l) => l.name);
  if (bare.length) return { text: `No key yet for ${few(bare)}`, bad: true };
  return { text: llms.length ? few(llms.map((l) => l.name), 3) : "None added yet" };
}

/** Claude Code, Codex and Hermes on every machine: a machine that is off is behind too, and gets the newer one when it is on again. */
export function levelSays(machines: { label: string; online: boolean; behind: boolean }[]): string {
  const late = machines.filter((m) => m.behind).sort((a, b) => Number(b.online) - Number(a.online));
  return late.length ? `Behind on at least one tool: ${few(late.map((m) => (m.online ? m.label : `${m.label} (off)`)))}` : "The same everywhere";
}

/** Services and sites that are connected by a key: who is, by name. None is no trouble: most people need none of them. */
export function connectedSays(list: { label: string; configured: boolean }[] | null): Says {
  if (!list) return LOOKING;
  const on = list.filter((s) => s.configured).map((s) => s.label);
  return { text: on.length ? `${few(on, 3)} connected` : "None connected" };
}

/** What the owner added themselves: names, or that there is none. */
export const addedSays = (names: string[] | null): Says => (names ? { text: names.length ? few(names, 3) : "None added" } : LOOKING);

export function networkSays(net: { networkName: string; vaultOk: boolean; telegram: { chatId: string; tokenSet: boolean } } | null): Says {
  if (!net) return LOOKING;
  if (!net.vaultOk) return { text: "This machine's vault folder can't be found", bad: true };
  return { text: `${net.networkName || "No name yet"} · Telegram ${net.telegram.chatId && net.telegram.tokenSet ? "is set up" : "isn't set up"}` };
}

export function phoneSays(v: { enabled: boolean; listening: boolean; pinSet?: boolean; devices: unknown[] } | null): Says {
  if (!v) return LOOKING;
  if (!v.enabled) return { text: "Off on this machine" };
  if (!v.listening) return { text: "On, but phones can't reach this machine", bad: true };
  return { text: v.devices.length ? `On · ${counted(v.devices.length, "device")} signed in` : "On · no device signed in" };
}

type NodeOf = { host: string; label: string };
export function groupSays(st: { self: string; master: string | null; masterIsSelf: boolean; vaultOk: boolean; config: { enabled: boolean; role: string }; nodes: NodeOf[] } | null): Says {
  if (!st) return LOOKING;
  if (!st.config.enabled) return { text: "This machine works by itself" };
  if (!st.vaultOk) return { text: "The vault can't be reached, so the machines don't hear of each other", bad: true };
  const master = st.nodes.find((n) => n.host === st.master);
  const who = st.masterIsSelf ? "This machine is the master" : st.master ? `${master?.label || st.master} is the master` : "";
  return who ? { text: `${who} · ${counted(st.nodes.length, "machine")}` } : { text: "No machine is the master", bad: true };
}

/** The day a generated note says it was written ("date:" in its first lines), or null. */
export const noteDay = (note: string): string | null => /^---[\s\S]{0,400}?\ndate:\s*(\d{4}-\d{2}-\d{2})/.exec(note)?.[1] ?? null;

/**
 * The profile is written by the master and read by every machine. A machine that isn't the master keeps the state of the last time IT wrote one:
 * Settings said "refreshed 63d ago · failed" over a profile of the day before. So the note's own day counts, and a failure only when it came after it.
 */
export function profileSays(v: { exists: boolean; note: string; lastRun: number | null; lastStatus: string | null } | null, dayText: (day: string) => string): Says {
  if (!v) return LOOKING;
  const day = noteDay(v.note);
  if (profileFailed(v)) return { text: `The last try didn't work${day ? `; written ${dayText(day)}` : ""}`, bad: true };
  if (!v.exists) return { text: "Not written yet" };
  return { text: day ? `What every agent knows about you, written ${dayText(day)}` : "What every agent knows about you" };
}

/** Did the last try of this machine fail, with no newer profile since? */
export function profileFailed(v: { note: string; lastRun: number | null; lastStatus: string | null }): boolean {
  if (!v.lastRun || !/^(failed|not refreshed)/.test(v.lastStatus ?? "")) return false;
  const day = noteDay(v.note);
  const d = new Date(v.lastRun);
  const tried = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return !day || tried >= day;
}

/**
 * The part of Settings an address means. "Models & settings" was one panel with four tabs, and cards, notifications and notes that are already out lead to
 * "#models-settings", with "?part=sessions" or "#claude=<machine>" for the sign-ins: they all still arrive.
 */
export function settingsPart(hash: string, search: string): "hermes" | "claude-codex" | null {
  const q = new URLSearchParams(search);
  if (/^#(claude|codex)=/.test(hash)) return "claude-codex";
  if (q.get("signin")) return "hermes";
  if (hash === "#models-settings") return q.get("part") === "sessions" ? "claude-codex" : "hermes";
  return !hash && q.get("part") === "sessions" ? "claude-codex" : null;
}
