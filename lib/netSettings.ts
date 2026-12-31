import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import { cleanAlertsTo, type AlertsTo } from "./alertRouteRules";
import { cleanAlertsDrafts, cleanAlertsGather, cleanAlertsWait } from "./inboxRules";
import { vaultInfo } from "./vault";
import { readStoredSync, readToChange, replaceFile } from "./safeWrite";

/**
 * Network-wide settings: one file in the shared vault,
 * "<vault>/Agentic OS/Cluster/settings.json", so every machine in a network
 * reads the same owner name, app name and Telegram bot without per-machine setup.
 * A second, unrelated network simply has its own vault, and so its own file.
 *
 * Precedence for each value: environment variable (.env.local) > this file > default.
 * The defaults reproduce the original network's behaviour when the file doesn't exist
 * at all (older installs never wrote one). A network created by the installer always
 * has the file, so it never inherits the original network's Telegram chat.
 */
export interface NetSettings {
  v: 1;
  /** e.g. "Home lab" - shown on the settings page and in Telegram headers */
  networkName: string;
  /** the person the agents work for, used in agent prompts */
  ownerName: string;
  /** header title, e.g. "AI OPERATIONS CONTROL" */
  appName: string;
  /** header subtitle, e.g. "LOCAL AI OPERATIONS DECK" */
  appTagline: string;
  /** the product's name in running text (Guide, messages, prompts), e.g. "Agentic Operations Control" */
  productName?: string;
  telegram: { botToken: string; chatId: string };
  /** rule 197: where alerts go (phone, Telegram or both; both when unset) */
  alertsTo?: AlertsTo;
  /** rule 259: minutes a question waits before it rings, for whoever sits at its session (0, 5 or 10) */
  alertsWait?: number;
  /** rule 264: after a ring, how many minutes whatever starts waiting is gathered into one alert (0, 10 or 30) */
  alertsGather?: number;
  /** rule 290: at least so many minutes between two alerts about updates written by themselves (0 or 180) */
  alertsDrafts?: number;
  updatedAt?: number;
  updatedBy?: string;
}

const LEGACY_CHAT_ID = "7284896916";
/**
 * The app's name, the same on every machine in every network: "Daedalus - AI Control Center". The owner's rule
 * (2026-12-03): it is NOT a setting and must not be customized per network (a network's settings file may still
 * hold old appName / appTagline / productName values; they are ignored). See AGENTS.md rule 71.
 */
export const APP_NAME = "Daedalus";
export const APP_SUBTITLE = "AI Control Center";
export const APP_TITLE = `${APP_NAME} - ${APP_SUBTITLE}`;
export const DEFAULT_APP_NAME = APP_NAME;
export const DEFAULT_APP_TAGLINE = APP_SUBTITLE;
export const DEFAULT_PRODUCT_NAME = APP_NAME;

function file(): string {
  return path.join(vaultInfo().base, "Cluster", "settings.json");
}

function blank(): NetSettings {
  return { v: 1, networkName: "", ownerName: "", appName: "", appTagline: "", productName: "", telegram: { botToken: "", chatId: "" } };
}

function whole(j: Partial<NetSettings>): NetSettings {
  const b = blank();
  return {
    ...b,
    ...j,
    v: 1,
    telegram: { ...b.telegram, ...(j.telegram ?? {}) },
  };
}

let cache: { at: number; value: NetSettings | null } | null = null;
const TTL_MS = 30_000;

/** The stored file, or null when this network has none (older installs). Cached 30 s. */
export function readNetSettingsSync(): NetSettings | null {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  let value: NetSettings | null = null;
  let failed = false;
  try {
    value = whole(readStoredSync(file()));
  } catch (e) {
    failed = (e as NodeJS.ErrnoException).code !== "ENOENT";
    if (failed) value = cache?.value ?? null; // half-synced file: keep the last good copy
  }
  cache = { at: Date.now() - (failed ? TTL_MS - 3_000 : 0), value };
  return value;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Values in effect on this machine (env > file > default). */
export function effectiveNetSettings() {
  const f = readNetSettingsSync();
  const hasFile = f !== null;
  const envToken = str(process.env.TELEGRAM_BOT_TOKEN);
  const envChat = str(process.env.TELEGRAM_TARGET);
  return {
    hasFile,
    networkName: str(f?.networkName),
    ownerName: str(f?.ownerName) || (hasFile ? "" : "Idris"),
    // fixed, whatever the file says (rule 71)
    appName: APP_NAME,
    appTagline: APP_SUBTITLE,
    productName: APP_NAME,
    botToken: envToken || str(f?.telegram.botToken),
    botTokenFrom: envToken ? ("this machine (.env.local)" as const) : str(f?.telegram.botToken) ? ("network settings" as const) : null,
    chatId: envChat || str(f?.telegram.chatId) || (hasFile ? "" : LEGACY_CHAT_ID),
    chatIdFrom: envChat ? ("this machine (.env.local)" as const) : str(f?.telegram.chatId) ? ("network settings" as const) : hasFile ? null : ("built-in default" as const),
    alertsTo: cleanAlertsTo(f?.alertsTo),
    alertsWait: cleanAlertsWait(f?.alertsWait),
    alertsGather: cleanAlertsGather(f?.alertsGather),
    alertsDrafts: cleanAlertsDrafts(f?.alertsDrafts),
  };
}

/** The product's name in running text: always "Daedalus" (rule 71). */
export function productName(): string {
  return effectiveNetSettings().productName;
}

/** Owner's name for agent prompts; "the user" when none is set. */
export function ownerName(): string {
  return effectiveNetSettings().ownerName || "the user";
}

function maskToken(t: string): string {
  if (!t) return "";
  const id = t.split(":")[0] ?? "";
  return `${id}:••••${t.slice(-4)}`;
}

/** Safe to send to the browser: the bot token is masked. */
export function publicNetSettings() {
  const e = effectiveNetSettings();
  const v = vaultInfo();
  return {
    hasFile: e.hasFile,
    file: file(),
    networkName: e.networkName,
    ownerName: e.ownerName,
    appName: e.appName,
    appTagline: e.appTagline,
    productName: e.productName,
    obsidianVault: path.basename(v.root.replace(/[\\/]+$/, "")),
    vaultRoot: v.root,
    vaultOk: existsSync(v.root),
    telegram: {
      tokenSet: Boolean(e.botToken),
      tokenMasked: maskToken(e.botToken),
      tokenFrom: e.botTokenFrom,
      chatId: e.chatId,
      chatIdFrom: e.chatIdFrom,
    },
    alertsTo: e.alertsTo,
    alertsWait: e.alertsWait,
    alertsGather: e.alertsGather,
    alertsDrafts: e.alertsDrafts,
  };
}

export type NetSettingsPatch = Partial<Omit<NetSettings, "v" | "telegram">> & { telegram?: Partial<NetSettings["telegram"]> };

/** Merge a change into the vault file (creating it). Empty strings clear a value. */
export async function writeNetSettings(patch: NetSettingsPatch, by: string): Promise<NetSettings> {
  const f = file();
  // as it is now, not as it was half a minute ago: another machine may have changed something else in it
  const stored = await readToChange(f);
  let cur = stored ? whole(stored) : null;
  if (!cur) {
    // first save on a network that had no file: start from what's in effect, so
    // saving one field doesn't silently drop the defaults this network relied on
    const e = effectiveNetSettings();
    cur = {
      ...blank(),
      ownerName: e.ownerName,
      telegram: { botToken: e.botTokenFrom === "network settings" ? e.botToken : "", chatId: e.chatIdFrom === "built-in default" ? e.chatId : "" },
    };
  }
  const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : undefined);
  const next: NetSettings = {
    ...cur,
    ...(patch.networkName !== undefined ? { networkName: clip(patch.networkName, 80) ?? "" } : {}),
    ...(patch.ownerName !== undefined ? { ownerName: clip(patch.ownerName, 80) ?? "" } : {}),
    ...(patch.alertsTo !== undefined ? { alertsTo: cleanAlertsTo(patch.alertsTo) } : {}),
    ...(patch.alertsWait !== undefined ? { alertsWait: cleanAlertsWait(patch.alertsWait) } : {}),
    ...(patch.alertsGather !== undefined ? { alertsGather: cleanAlertsGather(patch.alertsGather) } : {}),
    ...(patch.alertsDrafts !== undefined ? { alertsDrafts: cleanAlertsDrafts(patch.alertsDrafts) } : {}),
    // the app's name is fixed (rule 71): any old custom name is cleared, and a new one is never stored
    appName: "",
    appTagline: "",
    productName: "",
    telegram: {
      botToken: patch.telegram?.botToken !== undefined ? (clip(patch.telegram.botToken, 200) ?? "") : cur.telegram.botToken,
      chatId: patch.telegram?.chatId !== undefined ? (clip(patch.telegram.chatId, 40) ?? "") : cur.telegram.chatId,
    },
    v: 1,
    updatedAt: Date.now(),
    updatedBy: by,
  };
  await fs.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify(next, null, 2));
  cache = { at: Date.now(), value: next };
  return next;
}

/** Valid-looking bot token: "<digits>:<35ish url-safe chars>". */
export function looksLikeBotToken(t: string): boolean {
  return /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t.trim());
}
