"use client";

import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";

/**
 * What the message box gained for coding (rule 81): pictures and files (paste, drop or pick), a skill to start
 * the message with, and which model answers. Kept apart from SessionPanel.tsx so the box itself stays readable.
 */
export interface Attached {
  id: string;
  name: string;
  size: number;
  /** a local preview for pictures */
  preview?: string;
}

const MAX = 6;
const MAX_BYTES = 8 * 1024 * 1024;
const OK = /\.(png|jpe?g|gif|webp|pdf|txt|md|csv|tsv|json|log|xml|ya?ml|html|css|jsx?|tsx?|py|sql|sh|ps1|diff|patch|svg|toml|ini)$/i;

const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("couldn't read the file"));
    r.readAsDataURL(f);
  });

/** Files for one message: uploaded to this machine as they are added; `ids` go with the message. */
export function useAttachments() {
  const [items, setItems] = useState<Attached[]>([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const count = useRef(0);
  count.current = items.length;

  const add = useCallback(async (files: File[]) => {
    setError(null);
    for (const f of files) {
      if (count.current >= MAX) return setError(`Up to ${MAX} files a message.`);
      // a pasted screenshot has no useful name
      const name = f.name && f.name !== "image.png" ? f.name : `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`;
      if (!OK.test(name)) {
        setError(`${name}: that kind of file can't be attached. Pictures, PDFs and text or code files can.`);
        continue;
      }
      if (f.size > MAX_BYTES) {
        setError(`${name} is over 8 MB.`);
        continue;
      }
      count.current++;
      setBusy((n) => n + 1);
      try {
        const r = await fetch("/api/hub/attach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, data: await toBase64(f) }) });
        const b = (await r.json()) as { id?: string; name?: string; size?: number; error?: string };
        if (!r.ok || !b.id) throw new Error(b.error ?? `HTTP ${r.status}`);
        setItems((cur) => [...cur, { id: b.id!, name: b.name ?? name, size: b.size ?? f.size, preview: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined }]);
      } catch (e) {
        count.current--;
        setError(`${name}: ${(e as Error).message}`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }, []);

  const remove = useCallback((id: string) => setItems((cur) => cur.filter((x) => x.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);
  const onPaste = useCallback(
    (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void add(files);
    },
    [add],
  );
  const onDrop = useCallback(
    (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void add(files);
    },
    [add],
  );
  return { items, ids: items.map((x) => x.id), busy: busy > 0, error, add, remove, clear, onPaste, onDrop };
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function AttachChips({ items, busy, onRemove }: { items: Attached[]; busy: boolean; onRemove: (id: string) => void }) {
  if (!items.length && !busy) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {items.map((a) => (
        <span key={a.id} className="flex items-center gap-1.5 rounded-lg border border-line bg-black/[0.06] py-1 pl-1 pr-2 font-mono text-[10px] text-ink-dim" title={`${a.name} · ${kb(a.size)}`}>
          {a.preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={a.preview} alt="" className="h-8 w-8 rounded object-cover" />
          ) : (
            <span className="flex h-8 w-8 items-center justify-center rounded bg-black/[0.12] text-[9px] uppercase">{a.name.split(".").pop()}</span>
          )}
          <span className="max-w-[140px] truncate">{a.name}</span>
          <button type="button" onClick={() => onRemove(a.id)} aria-label={`Remove ${a.name}`} className="cursor-pointer text-ink-faint hover:text-ink">
            ×
          </button>
        </span>
      ))}
      {busy && <span className="font-mono text-[10px] text-ink-faint">adding…</span>}
    </div>
  );
}

/** The + button: pick files from this computer. */
export function AttachButton({ onFiles, disabled }: { onFiles: (f: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.md,.json,.csv,.log,.ts,.tsx,.js,.jsx,.py,.sql,.yml,.yaml,.toml,.diff,.patch"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        title="Attach pictures or files (or paste a screenshot, or drop files on the box). Up to 6, 8 MB each."
        className="cursor-pointer rounded-md border border-line px-1.5 py-1 text-[10px] text-ink-dim hover:bg-white/[0.06] disabled:opacity-40"
      >
        + Attach
      </button>
    </>
  );
}

/** Claude's models by their short names; "" = whatever that machine's Claude Code uses by default. */
export const CLAUDE_MODELS: { value: string; label: string }[] = [
  { value: "", label: "Default model" },
  { value: "opus", label: "Opus (hardest work)" },
  { value: "sonnet", label: "Sonnet (everyday)" },
  { value: "haiku", label: "Haiku (quick, light)" },
];

interface SetupMachine {
  host: string;
  self?: boolean;
  skills?: string[];
  plugins?: { id: string; enabled?: boolean; skills?: string[] }[];
}
let setupCache: { at: number; machines: SetupMachine[] } | null = null;

/** Skills on the machine that will run the message; picking one starts the message with "/skill-name". */
export function SkillPicker({ host, onPick, disabled }: { host?: string; onPick: (skill: string) => void; disabled?: boolean }) {
  const [skills, setSkills] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || skills) return;
    void (async () => {
      try {
        if (!setupCache || Date.now() - setupCache.at > 5 * 60_000) {
          const r = await fetch("/api/hub/setup");
          setupCache = { at: Date.now(), machines: ((await r.json()) as { machines?: SetupMachine[] }).machines ?? [] };
        }
        const m = setupCache.machines.find((x) => (host ? x.host.toLowerCase() === host.toLowerCase() : x.self)) ?? setupCache.machines.find((x) => x.self);
        const own = m?.skills ?? [];
        const fromPlugins = (m?.plugins ?? []).filter((p) => p.enabled !== false).flatMap((p) => (p.skills ?? []).map((s) => `${p.id.split("@")[0]}:${s}`));
        setSkills([...own, ...fromPlugins].sort((a, b) => a.localeCompare(b)));
      } catch {
        setSkills([]);
      }
    })();
  }, [open, skills, host]);
  useEffect(() => setSkills(null), [host]);
  return (
    <span className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        title="Start the message with one of that machine's Claude skills"
        className="cursor-pointer rounded-md border border-line px-1.5 py-1 text-[10px] text-ink-dim hover:bg-white/[0.06] disabled:opacity-40"
      >
        / Skill
      </button>
      {open && (
        <span className="absolute bottom-full left-0 z-30 mb-1 flex max-h-64 w-64 flex-col overflow-y-auto rounded-lg border border-line p-1 shadow-xl" style={{ background: "var(--color-panel)" }}>
          {skills === null && <span className="px-2 py-1 text-[10px] text-ink-faint">Loading…</span>}
          {skills?.length === 0 && <span className="px-2 py-1 text-[10px] text-ink-faint">No skills found on that machine (Fleet → Setup lists them).</span>}
          {skills?.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                onPick(s);
                setOpen(false);
              }}
              className="cursor-pointer truncate rounded px-2 py-1 text-left font-mono text-[10.5px] text-ink-dim hover:bg-white/[0.08] hover:text-ink"
            >
              /{s}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
