"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Voice input on the owner's own machines (rule 135): record in the browser, send the recording to this machine's
 * /api/voice, which turns it into text with faster-whisper here or on another of the owner's machines. Nothing goes to
 * a speech service. `available` is false until a machine says it can (one GET per page load, shared).
 */
let checked: Promise<{ ok: boolean; why?: string }> | null = null;
function voiceAvailable(): Promise<{ ok: boolean; why?: string }> {
  if (!checked)
    checked = fetch("/api/voice")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { here?: { ok?: boolean; why?: string }; fleet?: unknown[] } | null) => ({ ok: Boolean(j?.here?.ok || (j?.fleet?.length ?? 0) > 0), why: j?.here?.why }))
      .catch(() => ({ ok: false }));
  return checked;
}

const MAX_MS = 120_000;

function pickMime(): string {
  const R = (window as unknown as { MediaRecorder?: { isTypeSupported?: (t: string) => boolean } }).MediaRecorder;
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) if (R?.isTypeSupported?.(t)) return t;
  return "";
}

export type LocalVoiceState = "idle" | "recording" | "working";

export function useLocalVoice(onText: (text: string) => void) {
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<LocalVoiceState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => {
    const can = typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder !== "undefined";
    if (!can) return;
    let live = true;
    void voiceAvailable().then((v) => live && setAvailable(v.ok));
    return () => {
      live = false;
    };
  }, []);

  const stop = useCallback(() => {
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError("The microphone isn't allowed for this page. Allow it in the browser's site settings.");
      return;
    }
    const mime = pickMime();
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      rec.current = null;
      const blob = new Blob(chunks, { type: r.mimeType || mime || "audio/webm" });
      if (blob.size < 800) {
        setState("idle");
        return;
      }
      setState("working");
      try {
        const b64 = await new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result).split(",")[1] ?? "");
          fr.onerror = () => rej(new Error("couldn't read the recording"));
          fr.readAsDataURL(blob);
        });
        const resp = await fetch("/api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio: b64, mime: blob.type }) });
        const j = (await resp.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!resp.ok) throw new Error(j.error ?? `HTTP ${resp.status}`);
        if (j.text?.trim()) cb.current(j.text.trim());
        else setError("No words came through. Try again, closer to the microphone.");
      } catch (e) {
        setError((e as Error).message);
      }
      setState("idle");
    };
    rec.current = r;
    r.start(1000);
    setSecs(0);
    setState("recording");
    const t0 = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSecs(s);
      if (Date.now() - t0 > MAX_MS) stop();
    }, 500);
  }, [stop]);

  useEffect(
    () => () => {
      if (rec.current && rec.current.state !== "inactive") rec.current.stop();
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const toggle = useCallback(() => {
    if (state === "recording") stop();
    else if (state === "idle") void start();
  }, [state, start, stop]);

  return { available, state, error, secs, toggle };
}
