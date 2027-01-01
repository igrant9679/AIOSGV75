import { spawn } from "child_process";
import { mirrorNote, telegramPlan } from "./alertRouteRules";
import { plainText } from "./plainAlertRules";
import { effectiveNetSettings } from "./netSettings";
import { howToStart } from "./plainStart";

/**
 * Telegram delivery to the owner. Two transports, in preference order:
 *
 *  1. `TELEGRAM_BOT_TOKEN` set → POST straight to the Bot API. Works on ANY
 *     machine, which is the point: schedules/watchers/nudges run only on the
 *     cluster MASTER (see the `if (!isMaster) return` gates in scheduler.ts),
 *     so whichever node holds the lease is the one that needs to send. When the
 *     master moved to a laptop without OpenClaw installed, every scheduled
 *     notification silently vanished — the spawn failed, `false` was returned,
 *     and the run still looked successful.
 *  2. no token → spawn `openclaw` as before. Keeps existing installs working
 *     with no config change.
 *
 * Sending over HTTP does NOT conflict with OpenClaw's gateway: that conflict is
 * on `getUpdates` (long-polling), which only one consumer may hold. Receiving —
 * i.e. answering approvals from the phone — still requires the gateway.
 */
/** The chat messages go to: TELEGRAM_TARGET in .env.local, else the network settings in the vault. */
function target(): string {
  return effectiveNetSettings().chatId;
}

/** Bot API rejects a sendMessage payload over 4096 chars. Mission reports run long. */
const MAX_TELEGRAM_CHARS = 4096;

function chunk(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}

/** Why the last send on this module instance failed (kept short: shown in a schedule's status). */
let lastError = "";
export function lastTelegramError(): string {
  return lastError;
}

/** Tries per part. A scheduled report once failed for good on one passing hiccup (Legion7, 2026-11-29 19:00)
 *  while every other message that day went through, so network errors, 429 and 5xx are tried again. */
const ATTEMPTS = 3;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendPart(token: string, part: string): Promise<string | null> {
  let why = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // No parse_mode: report bodies contain arbitrary Markdown-ish text and a
        // stray `*` or `_` would make Telegram 400 the whole message.
        body: JSON.stringify({ chat_id: target(), text: part, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return null;
      const body = await res.text().catch(() => "");
      let desc = body.slice(0, 200);
      let retryAfter = 0;
      try {
        const j = JSON.parse(body) as { description?: string; parameters?: { retry_after?: number } };
        desc = j.description ?? desc;
        retryAfter = j.parameters?.retry_after ?? 0;
      } catch {
        /* not JSON */
      }
      why = `Bot API ${res.status}: ${desc}`;
      console.error(`[telegram] ${why} (try ${attempt} of ${ATTEMPTS})`);
      // 4xx other than 429 won't change on a retry (bad chat id, revoked token)
      if (res.status !== 429 && res.status < 500) return why;
      await pause(Math.min(60, retryAfter || 5 * attempt) * 1000);
    } catch (err) {
      why = `request failed: ${(err as Error).message}`;
      console.error(`[telegram] Bot API ${why} (try ${attempt} of ${ATTEMPTS})`);
      if (attempt < ATTEMPTS) await pause(5000 * attempt);
    }
  }
  return why || "unknown error";
}

async function sendViaBotApi(token: string, text: string): Promise<boolean> {
  // Long reports are split rather than truncated so nothing is silently lost.
  for (const part of chunk(text, MAX_TELEGRAM_CHARS)) {
    const why = await sendPart(token, part);
    if (why) {
      lastError = why.replace(/\s+/g, " ").slice(0, 160);
      return false;
    }
  }
  return true;
}

function sendViaOpenClaw(text: string): Promise<boolean> {
  // rule 314: an alert holds other people's words (an email's subject, an error's title), so no shell may read it
  const s = howToStart(process.env.OPENCLAW_BIN || "openclaw", ["message", "send", "--channel", "telegram", "--target", target(), "--message", text]);
  if ("why" in s) {
    lastError = `no bot token is set, and ${s.why.charAt(0).toLowerCase()}${s.why.slice(1)}`.slice(0, 160);
    console.error(`[telegram] ${lastError} Set TELEGRAM_BOT_TOKEN to send without OpenClaw.`);
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const child = spawn(s.file, s.args, { windowsVerbatimArguments: !!s.verbatim, windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      lastError = "openclaw send timed out after 120 s";
      console.error("[telegram] openclaw send timed out after 120s");
      resolve(false);
    }, 120_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      // Failures used to be entirely silent — the #1 reason a missing message
      // was impossible to diagnose. Say something before returning false.
      if (code !== 0) {
        lastError = `openclaw send exited ${code}`;
        console.error(`[telegram] openclaw send exited ${code} (is OpenClaw installed on this machine?)`);
      }
      resolve(code === 0);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      lastError = `could not start openclaw: ${err.message}`.slice(0, 160);
      console.error(`[telegram] could not spawn openclaw: ${err.message} — set TELEGRAM_BOT_TOKEN to send without it`);
      resolve(false);
    });
  });
}

type SendOpts = { pushed?: boolean; test?: boolean; standIn?: boolean };
/** Telegram, a phone copy, or both, for one alert under the network's setting as it is now. */
async function planFor(opts: SendOpts): Promise<{ telegram: boolean; mirror: boolean; standIn: boolean }> {
  if (opts.standIn) return { telegram: true, mirror: false, standIn: true };
  const { alertsTo } = effectiveNetSettings();
  let phones = alertsTo === "telegram" || opts.test ? 0 : await import("./push").then((m) => m.ownerPhones()).catch(() => 0);
  if (alertsTo === "hermes" && !opts.test) phones += (await import("./hermesPush").then((m) => m.hermesPushMachines()).catch(() => [])).length ? 1 : 0;
  return telegramPlan({ mode: alertsTo, pushed: opts.pushed === true, test: opts.test === true, phones });
}
/** Would this alert have a Telegram copy at all? For a text that is worth making only then (rule 238). */
export const telegramTakes = async (opts: SendOpts): Promise<boolean> => (await planFor(opts)).telegram;

/**
 * An alert's Telegram copy. Rule 197: by the network's "Alerts go to" setting it goes to Telegram, to the owner's
 * phone, or both (`telegramPlan`, lib/alertRouteRules.ts). `pushed`: the caller sends its own phone notification, so
 * no second one is made; `test`: an explicit Telegram test, always sent to Telegram; `url`: the page a phone copy
 * opens. Returns whether it reached Telegram or a phone.
 */
export async function sendTelegram(said: string, opts: { pushed?: boolean; test?: boolean; url?: string; tag?: string; /** the Hermes app and the phone both failed: Telegram stands in (rule 206) */ standIn?: boolean; /** rule 363: a step to allow or refuse: letter for letter */ exact?: boolean } = {}): Promise<boolean> {
  const { botToken, chatId, alertsTo } = effectiveNetSettings();
  const text = opts.exact ? said : plainText(said);
  const push = await import("./push");
  const plan = await planFor(opts);
  let mirrored = false;
  if (plan.mirror) {
    const n = mirrorNote(text);
    const r = await push.sendPush({ title: n.title, body: n.body, tag: opts.tag || `alert-${tagOf(n.title)}`, url: opts.url || "/inbox" }, undefined, { exact: opts.exact }).catch(() => null);
    mirrored = (r?.sent ?? 0) > 0;
  }
  if (!plan.telegram) return mirrored;
  let ok = false;
  lastError = "";
  if (!chatId) {
    lastError = "no chat ID set";
    console.error("[telegram] no chat ID set - Settings -> This network -> Telegram");
  } else ok = await (botToken ? sendViaBotApi(botToken, text) : sendViaOpenClaw(text));
  // rule 113: every message is recorded with whether Telegram took it
  const how = botToken ? "Bot API" : "OpenClaw";
  const standIn = opts.standIn ? "; the Hermes app couldn't be reached, so Telegram stood in" : plan.standIn ? `; alerts are set to go to the ${alertsTo === "hermes" ? "Hermes app, but no phone is paired" : "phone, but no phone is signed up"}, so Telegram stood in` : "";
  void import("./notifyLog").then((m) => m.logNotify({ channel: "telegram", what: text, ok, detail: (ok ? `accepted by Telegram (${how})` : lastError || "not sent") + standIn }));
  return ok || mirrored;
}

/** A short, stable tag for a phone copy: the same alert again replaces the last one instead of piling up. */
function tagOf(s: string): string {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}

/** How this machine would send right now (for Health and the settings page). */
export function telegramTransport(): "bot" | "openclaw-or-none" {
  return effectiveNetSettings().botToken ? "bot" : "openclaw-or-none";
}

export interface BotChat {
  id: string;
  title: string;
  type: string;
}

/**
 * Who the bot is and which chats have messaged it lately - so the settings page can
 * fill in the chat ID after "send your bot any message". Uses getUpdates, which fails
 * with 409 while a gateway (OpenClaw) is long-polling the same bot.
 */
export async function inspectBot(token: string): Promise<{ ok: true; bot: string; chats: BotChat[] } | { ok: false; error: string }> {
  const t = token.trim();
  if (!t) return { ok: false, error: "No bot token set." };
  const call = async (method: string) => {
    const res = await fetch(`https://api.telegram.org/bot${t}/${method}`, { signal: AbortSignal.timeout(15_000) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string };
    return { status: res.status, ...j };
  };
  try {
    const me = await call("getMe");
    if (!me.ok) {
      return { ok: false, error: me.status === 401 || me.status === 404 ? "Telegram rejected the bot token - copy it again from @BotFather." : (me.description ?? `Telegram error ${me.status}`) };
    }
    const bot = (me.result as { username?: string; first_name?: string }) ?? {};
    const up = await call("getUpdates");
    if (!up.ok) {
      if (up.status === 409) {
        return { ok: false, error: `@${bot.username}: another program (likely OpenClaw's gateway) is reading this bot's messages, so chats can't be listed here. Get the chat ID from OpenClaw, or stop its gateway for a minute and try again.` };
      }
      return { ok: false, error: up.description ?? `Telegram error ${up.status}` };
    }
    type Chat = { id: number; type: string; title?: string; first_name?: string; last_name?: string; username?: string };
    type Upd = { message?: { chat?: Chat }; my_chat_member?: { chat?: Chat } };
    const seen = new Map<string, BotChat>();
    for (const u of (up.result as Upd[]) ?? []) {
      const c = u.message?.chat ?? u.my_chat_member?.chat;
      if (!c) continue;
      const title = c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || (c.username ? `@${c.username}` : String(c.id));
      seen.set(String(c.id), { id: String(c.id), title, type: c.type });
    }
    return { ok: true, bot: bot.username ? `@${bot.username}` : (bot.first_name ?? "bot"), chats: [...seen.values()].reverse() };
  } catch (e) {
    const cause = (e as Error & { cause?: { code?: string; message?: string } }).cause;
    const why = cause?.code || cause?.message || (e as Error).message;
    return { ok: false, error: `Couldn't reach Telegram (${why}). Check this machine's internet connection.` };
  }
}
