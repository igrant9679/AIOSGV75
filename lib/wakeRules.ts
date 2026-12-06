/**
 * Waking a machine that is off (rule 94). Pure, client-safe: tested by scripts/test-wake.mjs.
 *
 * A PC that is off listens on its WIRED network card for a "magic packet" (6 × 0xFF, then its card's address 16
 * times) when its BIOS and the card's driver allow it. Each machine records its own cards and settings
 * (lib/wake.ts) and carries them in its heartbeat, so the others still know them once it is off. A power cut on
 * 2026-12-06 left four desktops off, with nobody at home, and no machine had ever recorded their addresses.
 */

export interface WakeAdapter {
  /** "AA:BB:CC:DD:EE:FF" */
  mac: string;
  /** Ethernet (802.3). Wi-Fi almost never wakes a PC that is off. */
  wired: boolean;
  /** connected when it was read */
  up: boolean;
  /** the driver's "Wake on Magic Packet" (null: the driver has no such setting, or it couldn't be read) */
  magic: boolean | null;
  /** Realtek and others: "Shutdown Wake-On-Lan" (wake from fully off, not only from sleep) */
  shutdown: boolean | null;
  /** the card's name, e.g. "Realtek Gaming 2.5GbE Family Controller" */
  name?: string;
}

export interface WakeInfo {
  adapters: WakeAdapter[];
  /** Windows' Fast startup: on many boards a PC shut down with it on ignores the magic packet */
  fastStartup: boolean | null;
  /** Windows signs in by itself after a restart; without it Daedalus waits for someone to sign in */
  autoLogon: boolean | null;
  at: number;
}

const MAC_RE = /^([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})$/i;

/** "a0-d3-65-a0-21-ed" → "A0:D3:65:A0:21:ED"; null for anything else, the all-zero address and group addresses */
export function cleanMac(s: unknown): string | null {
  const m = MAC_RE.exec(String(s ?? "").trim());
  if (!m) return null;
  const parts = m.slice(1, 7).map((p) => p.toUpperCase());
  if (parts.every((p) => p === "00") || parts.every((p) => p === "FF")) return null;
  if (parseInt(parts[0], 16) & 1) return null; // a group (multicast) address is never a card's own
  return parts.join(":");
}

/** The magic packet for one card: 102 bytes. */
export function magicPacket(mac: string): Uint8Array {
  const clean = cleanMac(mac);
  if (!clean) throw new Error(`not a network card address: ${mac}`);
  const bytes = clean.split(":").map((h) => parseInt(h, 16));
  const out = new Uint8Array(102);
  out.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) out.set(bytes, 6 + i * 6);
  return out;
}

/** "192.168.4.43" on a /22 → "192.168.7.255" */
export function broadcastOf(ip: string, bits: number): string | null {
  const o = ip.split(".").map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255) || !(bits >= 1 && bits <= 30)) return null;
  const n = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
  const b = (n | (0xffffffff >>> bits)) >>> 0;
  return [24, 16, 8, 0].map((s) => (b >>> s) & 255).join(".");
}

const bool = (v: unknown): boolean | null => (v === true ? true : v === false ? false : null);

/** A heartbeat's `wake` as it arrives from another machine (or the vault): nothing in it is trusted. */
export function cleanWake(raw: unknown): WakeInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const adapters: WakeAdapter[] = [];
  for (const a of Array.isArray(r.adapters) ? r.adapters.slice(0, 12) : []) {
    if (!a || typeof a !== "object") continue;
    const x = a as Record<string, unknown>;
    const mac = cleanMac(x.mac);
    if (!mac || seen.has(mac)) continue;
    seen.add(mac);
    const name = typeof x.name === "string" ? x.name.replace(/[^\w ().,®™+/-]/g, "").slice(0, 80) : undefined;
    adapters.push({ mac, wired: x.wired === true, up: x.up === true, magic: bool(x.magic), shutdown: bool(x.shutdown), ...(name ? { name } : {}) });
    if (adapters.length >= 8) break;
  }
  const at = Number(r.at);
  return { adapters, fastStartup: bool(r.fastStartup), autoLogon: bool(r.autoLogon), at: Number.isFinite(at) && at > 0 ? at : 0 };
}

/** The cards to send to, best first: wired and connected, then wired, then the rest (sending costs nothing). */
export function wakeMacs(w: WakeInfo | null): string[] {
  if (!w) return [];
  const rank = (a: WakeAdapter) => (a.wired ? 0 : 2) + (a.up ? 0 : 1) + (a.magic === false ? 4 : 0);
  return [...w.adapters].sort((a, b) => rank(a) - rank(b)).map((a) => a.mac);
}

export interface WakeAdvice {
  /** worth pressing Wake for this machine */
  canWake: boolean;
  /** ok: wired with wake on; info: something the owner may want to change; warn: it can't be woken as it is */
  level: "ok" | "info" | "warn";
  /** one line on waking it over the network */
  wake: string;
  /** one line on what happens after a power cut */
  powerCut: string;
  /** what to change, in order, if anything */
  fixes: string[];
}

/** What this machine's settings mean for waking it and for a power cut, in words (Health, Fleet). */
export function wakeAdvice(w: WakeInfo | null, platform = "win32"): WakeAdvice {
  const bios = "In the BIOS, set \"Restore on AC power loss\" (or \"After power failure\") to Power On, so it starts by itself when the power comes back; Windows can't read that setting.";
  if (!w || !w.adapters.length)
    return { canWake: false, level: "info", wake: "Not recorded yet: this machine hasn't reported its network cards.", powerCut: "Unknown.", fixes: [] };
  const wired = w.adapters.filter((a) => a.wired);
  const live = wired.find((a) => a.up) ?? null;
  const fixes: string[] = [];
  let wake: string;
  let level: WakeAdvice["level"] = "ok";
  let canWake = true;
  if (!wired.length) {
    wake = "Only Wi-Fi: a PC that is off can't be woken over Wi-Fi. Plug in a network cable to be able to wake it from Daedalus.";
    level = "warn";
    canWake = false;
    fixes.push("Connect it to the router with a network cable.");
  } else if (!live) {
    wake = `Its wired card (${wired[0].name ?? wired[0].mac}) wasn't connected when it was read, so waking it only works once a cable is plugged in.`;
    level = "info";
    fixes.push("Connect it to the router with a network cable (Wi-Fi can't wake it).");
  } else if (live.magic === false) {
    wake = `"Wake on Magic Packet" is off for ${live.name ?? "its wired card"}.`;
    level = "warn";
    canWake = false;
    fixes.push(`Device Manager → Network adapters → ${live.name ?? "the wired card"} → Advanced: set "Wake on Magic Packet" to Enabled${live.shutdown === false ? ' and "Shutdown Wake-On-Lan" to Enabled' : ""}; on Power Management, tick "Allow this device to wake the computer".`);
  } else {
    wake = `Wired (${live.name ?? live.mac})${live.magic ? ', "Wake on Magic Packet" on' : ""}${live.shutdown === true ? ", wakes from fully off" : ""}. It still needs Wake-on-LAN allowed in the BIOS.`;
    if (live.shutdown === false) {
      level = "info";
      fixes.push(`Device Manager → Network adapters → ${live.name ?? "the wired card"} → Advanced: set "Shutdown Wake-On-Lan" to Enabled, or it wakes only from sleep.`);
    }
  }
  if (platform === "win32" && w.fastStartup === true) {
    if (level === "ok") level = "info";
    fixes.push("Turn off Fast startup (Control Panel → Power Options → Choose what the power buttons do): with it on, many PCs ignore the wake packet after a shutdown.");
  }
  const signsIn = w.autoLogon === true;
  const powerCut = signsIn
    ? "Windows signs in by itself, so Daedalus starts once the PC is on (by itself after a power cut only if the BIOS powers it on)."
    : "Windows waits at the sign-in screen after a restart, so Daedalus doesn't start until someone signs in.";
  if (!signsIn && platform === "win32") {
    if (level === "ok") level = "info";
    fixes.push("To have Daedalus come back after a power cut with nobody there, Windows must sign in by itself (Sysinternals Autologon, run by you on that PC; it keeps the password encrypted).");
  }
  fixes.push(bios);
  return { canWake, level, wake, powerCut, fixes };
}
