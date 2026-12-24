/**
 * Rule 197: where the network's alerts go: the phone, the Hermes app (rule 206), Telegram, or both. Pure, client-safe (the Inbox draws the
 * same choice), tested by scripts/test-alert-route.mjs.
 *
 * The owner asked for it (2026-12-21) to retire Telegram now that Hermes Mobile can stand in for Talos: until then
 * some alerts went ONLY to Telegram (Health failures, startup files, schedule and run results, the daily summary,
 * approvals, Talos's digest) and the rest to both. `sendTelegram` is now the one door for an alert's Telegram copy:
 * it sends it to Telegram, to the phone, or both, by the network's setting (vault Cluster/settings.json `alertsTo`).
 * A caller that already sends its own phone notification says so (`pushed`), so nothing reaches the phone twice.
 * Nothing is lost by choosing the phone too early: with no phone of the owner's signed up, Telegram stands in.
 *
 * "hermes" is the phone too, reached through the Hermes app instead of the browser (lib/hermesPush.ts): every phone
 * notification of the owner's goes there; when the app can't be reached the owner's signed-up devices get it, and
 * when none of those is a phone, Telegram does. Assistants' devices are never affected.
 */
export type AlertsTo = "both" | "phone" | "telegram" | "hermes";
export const ALERTS_TO: AlertsTo[] = ["both", "phone", "telegram", "hermes"];

export function cleanAlertsTo(v: unknown): AlertsTo {
  return v === "phone" || v === "telegram" || v === "hermes" ? v : "both";
}

/**
 * For one alert handed to `sendTelegram`: send it to Telegram, and/or send a phone copy (`mirror`).
 * `phones` = the owner's phones signed up for notifications, plus one when alerts go to the Hermes app and a machine
 * can reach it; `test` = an explicit Telegram test, sent whatever.
 */
export function telegramPlan(o: { mode: AlertsTo; pushed: boolean; test: boolean; phones: number }): { telegram: boolean; mirror: boolean; standIn: boolean } {
  if (o.test || o.mode === "telegram") return { telegram: true, mirror: false, standIn: false };
  if (o.mode === "phone" || o.mode === "hermes") return o.phones > 0 ? { telegram: false, mirror: !o.pushed, standIn: false } : { telegram: true, mirror: false, standIn: true };
  return { telegram: true, mirror: !o.pushed && o.phones > 0, standIn: false };
}

/**
 * A phone or tablet, by the label its browser signed up with ("iPhone (Safari)", "Android (Chrome)"). Only these
 * count as "your phone": a computer's browser shows a notification only while it runs, so with only computers
 * signed up (the owner's Windows Edge and Mac Safari, 2026-12-21) Telegram must still stand in.
 */
export function isPhoneLabel(label: string | undefined): boolean {
  return /^(iPhone|iPad|Android)\b/.test(String(label ?? ""));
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

/** What the setting does, in the owner's words, for the Inbox and Health. `phones` = the owner's phones and tablets;
 *  `hermes` = the machine whose Hermes the phone app is paired with. */
export function alertsToSay(mode: AlertsTo, phones: number, hermes?: string | null): string {
  if (mode === "telegram") return "Alerts go to Telegram only: your own devices signed up here get nothing but a test.";
  const n = phones === 1 ? "1 phone" : `${phones} phones`;
  if (mode === "hermes") {
    const next = phones > 0 ? `your phone's browser notifications (${n})` : "Telegram";
    return hermes
      ? `Alerts go to the Hermes app on your phone, through ${hermes}. When it can't be reached, they go to ${next}.`
      : `Alerts are set to go to the Hermes app, but no machine's Hermes has a phone paired yet, so they go to ${next}. In the app, add the Hermes that answers the Hub; Daedalus notices within a few minutes.`;
  }
  if (mode === "phone")
    return phones > 0
      ? `Alerts go to your phone only (${n}, and any computer of yours signed up here); nothing is sent to Telegram. Talos still answers on Telegram if its gateway runs.`
      : "Alerts are set to go to your phone, but no phone or tablet of yours is signed up (a computer's browser only shows them while it runs), so they still go to Telegram. Switch notifications on on your phone.";
  return phones > 0
    ? `Every alert goes to Telegram and to your phone (${n}, and any computer of yours signed up here).`
    : "Every alert goes to Telegram, and to your phone too once one is signed up.";
}
