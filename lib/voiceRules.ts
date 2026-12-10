/** Voice input's pure parts (rule 135; lib/voice.ts). Tested in scripts/test-voice.mjs. */

/** About two minutes of speech in any browser's format, with room to spare. */
export const VOICE_MAX_BYTES = 8 * 1024 * 1024;

/** The file ending faster-whisper's decoder should see for a browser's recording type. */
export function voiceExt(mime: string): string {
  const m = String(mime ?? "").toLowerCase();
  if (m.includes("webm")) return ".webm";
  if (m.includes("ogg")) return ".ogg";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return ".m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  if (m.includes("wav")) return ".wav";
  return ".webm";
}

/** A recording type as sent by a browser, checked: audio/…, no more than one parameter list. */
export function cleanMime(mime: unknown): string {
  const m = typeof mime === "string" ? mime.trim().toLowerCase().slice(0, 80) : "";
  return /^audio\/[a-z0-9.+-]+(;\s*codecs=[a-z0-9.,"' -]+)?$/.test(m) ? m : "audio/webm";
}

/** Base64 from a JSON body, decoded and size-checked. Null when it isn't a recording. */
export function audioFrom(b64: unknown): Buffer | null {
  if (typeof b64 !== "string" || b64.length < 100 || b64.length > Math.ceil((VOICE_MAX_BYTES * 4) / 3) + 8) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64.slice(0, 2000))) return null;
  const buf = Buffer.from(b64, "base64");
  return buf.length >= 64 ? buf : null;
}

/** What goes into the text box: the words, with a space between them and what was already typed. */
export function appendSpoken(current: string, spoken: string): string {
  const s = spoken.replace(/\s+/g, " ").trim();
  if (!s) return current;
  if (!current.trim()) return s;
  return /[\s\n]$/.test(current) ? current + s : `${current} ${s}`;
}
