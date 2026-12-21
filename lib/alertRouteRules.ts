/**
 * Rule 197: where the network's alerts go: the phone, Telegram, or both. Pure, client-safe (the Inbox draws the
 * same choice), tested by scripts/test-alert-route.mjs.
 *
 * The owner asked for it (2026-12-21) to retire Telegram now that Hermes Mobile can stand in for Talos: until then
 * some alerts went ONLY to Telegram (Health failures, startup files, schedule and run results, the daily summary,
 * approvals, Talos's digest) and the rest to both. `sendTelegram` is now the one door for an alert's Telegram copy:
 * it sends it to Telegram, to the phone, or both, by the network's setting (vault Cluster/settings.json `alertsTo`).
 * A caller that already sends its own phone notification says so (`pushed`), so nothing reaches the phone twice.
 * Nothing is lost by choosing the phone too early: with no phone of the owner's signed up, Telegram stands in.
 */
export type AlertsTo = "both" | "phone" | "telegram";
export const ALERTS_TO: AlertsTo[] = ["both", "phone", "telegram"];

export function cleanAlertsTo(v: unknown): AlertsTo {
  return v === "phone" || v === "telegram" ? v : "both";
}

/**
 * For one alert handed to `sendTelegram`: send it to Telegram, and/or send a phone copy (`mirror`).
 * `phones` = the owner's devices signed up for notifications; `test` = an explicit Telegram test, sent whatever.
 */
export function telegramPlan(o: { mode: AlertsTo; pushed: boolean; test: boolean; phones: number }): { telegram: boolean; mirror: boolean; standIn: boolean } {
  if (o.test || o.mode === "telegram") return { telegram: true, mirror: false, standIn: false };
  if (o.mode === "phone") return o.phones > 0 ? { telegram: false, mirror: !o.pushed, standIn: false } : { telegram: true, mirror: false, standIn: true };
  return { telegram: true, mirror: !o.pushed && o.phones > 0, standIn: false };
}

/** A phone notification other than an explicit test is sent unless alerts go to Telegram only. */
export function pushAllowed(mode: AlertsTo, test: boolean): boolean {
  return test || mode !== "telegram";
}

/** A Telegram text as a phone notification: its first line the title, the rest the body, both short. */
export function mirrorNote(text: string): { title: string; body: string } {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const title = (lines[0] ?? "Daedalus").slice(0, 120);
  const rest = lines.slice(1).join(" · ");
  return { title, body: (rest || title).slice(0, 280) };
}

/** What the setting does, in the owner's words, for the Inbox and Health. */
export function alertsToSay(mode: AlertsTo, phones: number): string {
  if (mode === "telegram") return "Alerts go to Telegram only: your own devices signed up here get nothing but a test.";
  if (mode === "phone")
    return phones > 0
      ? `Alerts go to your phone only (${phones === 1 ? "1 device" : `${phones} devices`}); nothing is sent to Telegram. Talos still answers on Telegram if its gateway runs.`
      : "Alerts are set to go to your phone, but no phone of yours is signed up, so they still go to Telegram. Switch notifications on below.";
  return phones > 0
    ? `Every alert goes to Telegram and to your phone (${phones === 1 ? "1 device" : `${phones} devices`}).`
    : "Every alert goes to Telegram, and to your phone once one is signed up.";
}
