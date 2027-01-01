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

/**
 * What a device is called on the list of those that get notifications. An iPad, and an iPhone set to ask for desktop
 * sites, says it is a Mac; a Mac has no touch screen, so touch points tell them apart, and the screen's shorter side
 * tells a phone from a tablet. A phone filed as a Mac would never count as the owner's phone (rule 219).
 */
export function deviceName(ua: string, touchPoints: number, shortSide: number): string {
  const touchMac = /Macintosh/.test(ua) && touchPoints > 1;
  const dev = /iPhone/.test(ua) || (touchMac && shortSide > 0 && shortSide < 500) ? "iPhone" : /iPad/.test(ua) || touchMac ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "A device";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return br ? `${dev} (${br})` : dev;
}

/**
 * Rule 223: a "Mac" that signed up before the page could tell an iPad from a Mac (rule 219) may be the owner's iPad or
 * iPhone. On 2026-12-25 the owner said, twice, that notifications were on; the only Apple device on the list was "Mac
 * (Safari)" from 8 Dec, and nobody there has a Mac. `touch` is what the page on that device said about its screen;
 * unset = never asked. The device puts its own name right the next time Daedalus is opened on it, or the owner says so.
 */
export function maybePhone(d: { label?: string; touch?: boolean }): boolean {
  return d.touch === undefined && /^Mac\b/.test(String(d.label ?? ""));
}

/** The label the owner's own answer gives such a device. */
export function saidLabel(label: string | undefined, kind: "phone" | "computer"): string {
  const br = /\(([^)]+)\)/.exec(String(label ?? ""))?.[1];
  return kind === "phone" ? `iPad or iPhone${br ? ` (${br})` : ""}` : String(label ?? "") || "A computer";
}

/** What a test sent from the list says: it names the entry, so whoever hears it ring knows which one it is. */
export function deviceTestNote(d: { label?: string; at?: number }): { title: string; body: string } {
  const since = d.at ? new Date(d.at).toLocaleDateString("en-US", { day: "numeric", month: "short" }) : "";
  return { title: "This is the one", body: `Daedalus lists this device as ${d.label || "a browser"}${since ? `, signed up ${since}` : ""}.` };
}

/**
 * What the page says about the device it is open on (rule 219). `mine` = its browser has a notification address and
 * the owner allowed it; `known` = Daedalus has that address on its list (null: it couldn't be asked); `sameNetwork` =
 * the address was made for the network on the page. "On" on the browser's word alone was wrong twice over: a device
 * dropped from the list still read as on, and so did one whose network sends its alerts somewhere else.
 */
export function deviceState(o: { mine: boolean; known: boolean | null; sameNetwork: boolean }): "off" | "on" | "lost" | "elsewhere" {
  if (!o.mine) return "off";
  if (o.known !== false) return "on";
  return o.sameNetwork ? "lost" : "elsewhere";
}

/** Where the owner's alerts go instead of to the devices signed up here; null when these get them. */
export const alertsElsewhere = (mode: AlertsTo, hermes?: string | null): string | null => (mode === "telegram" ? "Telegram" : mode === "hermes" && hermes ? "the Hermes app" : null);
/** …and what a device that is signed up says about it. */
export function deviceBypassed(mode: AlertsTo, hermes?: string | null): string | null {
  if (mode === "telegram") return "This device is signed up, but your alerts go to Telegram, so it only gets a test.";
  if (mode === "hermes" && hermes) return "This device is signed up, but your alerts go to the Hermes app, so it gets one only when Hermes can't be reached.";
  return null;
}

export type DeviceIs = ReturnType<typeof deviceState> | "checking" | "unsupported" | "ios-install" | "blocked";
/**
 * Rule 350: the Inbox's notification settings in one line, folded: does this device get them, and do others? `others` =
 * the reader's own devices besides this one (an assistant's phone isn't told what the owner is); `phone` = this is a phone
 * or tablet; `elsewhere` = where the alerts go when not to devices. `bad` when somebody would wait for a ring that never
 * comes; `open` when the next step is a button inside.
 */
export function deviceSays(o: { state: DeviceIs; others: number; phone: boolean; viewer?: boolean; viaHome?: boolean; elsewhere?: string | null; unsure?: boolean }): { text: string; bad?: boolean; open?: boolean } {
  if (o.viaHome) return { text: "They come to you through your own network." };
  if (o.state === "checking") return { text: "Looking…" };
  const rest = o.others === 1 ? "1 other device" : `${o.others} other devices`;
  if (o.elsewhere) return { text: o.state === "on" ? `On here, but your alerts go to ${o.elsewhere}.` : `They go to ${o.elsewhere}.` };
  if (o.state === "lost") return { text: "This device fell off the list, so nothing reaches it. Switch them on again.", bad: true, open: true };
  if (o.unsure) return { text: "One device on the list may be your iPad or iPhone: say which it is.", bad: true };
  if (o.state === "on") return { text: `On here${o.others ? `, and on ${rest}` : ""}.` };
  if (o.viewer) return { text: "Off here. Switch them on to get the morning brief." };
  if (o.others && !o.phone) return { text: `Not on this device. ${o.others === 1 ? "1 other device gets" : `${o.others} other devices get`} them.` };
  const how = o.state === "blocked" ? "blocked in this browser" : o.state === "ios-install" ? "only from the home screen here" : o.state === "unsupported" ? "not possible in this browser" : "off";
  return { text: `${o.phone ? "On this phone they are" : "No device gets them yet: here they are"} ${how}.`, bad: true, open: true };
}

/** A phone notification other than an explicit test is sent unless alerts go to Telegram only. */
export function pushAllowed(mode: AlertsTo, test: boolean): boolean {
  return test || mode !== "telegram";
}

/** Where the first sentence of a long line ends: "PC-1 has been offline for 10 minutes." and what follows it. */
const sentences = (s: string): [string, string] => {
  const m = /^(.{12,110}?[.!?])\s+(?=\S)/.exec(s);
  return m ? [m[1], s.slice(m[0].length)] : [s, ""];
};
/**
 * A Telegram text as a phone notification: its first line the title, the rest the body. Of a text in one
 * line the first sentence is the title (rule 280): it used to stand there twice, once cut off.
 */
export function mirrorNote(text: string): { title: string; body: string } {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const [first, more] = lines.length > 1 ? [lines[0], lines.slice(1).join(" · ")] : sentences(lines[0] ?? "Daedalus");
  // rule 363: generous here; the door every alert goes through cuts both where a word ends
  return { title: first.replace(/:$/, "").slice(0, 400), body: (more || first).slice(0, 1200) };
}

/**
 * Rule 221: a network managed from the owner's own one, with nothing set up on it (rule 216). On 25 Dec the owner set
 * Alerts go to: Phone on both networks; here it changes nothing, and signing the phone up here would take it off
 * their own network, because one browser follows one network.
 */
export const VIA_HOME = "This network's alerts already come to you through your own network, so there is nothing to switch on here. To get them on this device, pick your own network at the top left and switch notifications on there: a device follows one network.";

/** What the setting does, in the owner's words, for the Inbox and Health. `phones` = the owner's phones and tablets;
 *  `hermes` = the machine whose Hermes the phone app is paired with; `unsure` = a "Mac" that may be a phone (rule 223). */
export function alertsToSay(mode: AlertsTo, phones: number, hermes?: string | null, viaHome = false, unsure?: string | null): string {
  if (viaHome) return VIA_HOME;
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
      : unsure
        ? `Alerts are set to go to your phone. ${unsure} gets them, but it may be a Mac or your iPad or iPhone (an iPad says it is a Mac), so they go to Telegram as well until you say which: press Test beside it in the list above and see what rings.`
        : "Alerts are set to go to your phone, but no phone or tablet of yours is signed up (a computer's browser only shows them while it runs), so they still go to Telegram. Switch notifications on on your phone.";
  return phones > 0
    ? `Every alert goes to Telegram and to your phone (${n}, and any computer of yours signed up here).`
    : "Every alert goes to Telegram, and to your phone too once one is signed up.";
}
