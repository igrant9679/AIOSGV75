"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { Proc } from "@/lib/terminal";
import { ago } from "../hub/common";
import { SmallButton } from "../hub/SessionPanel";
import type { Place } from "./api";

/**
 * The Workbench's terminal and live preview (rule 85), for a project on THIS machine, in a browser on this
 * machine. A command runs, its output shows, a prompt can be answered and the command stopped. Not a full
 * terminal: programs that redraw the whole screen won't look right here.
 */
interface ListView {
  procs: Proc[];
  dev: string | null;
  scripts: string[];
  error?: string;
}

async function api<T>(init: { get?: string; post?: object }): Promise<T> {
  const r = init.post ? await fetch("/api/terminal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.post) }) : await fetch(`/api/terminal?${init.get}`);
  const b = (await r.json()) as T & { error?: string; reauth?: boolean; front?: boolean };
  // rule 136: through the web front the machine may ask for the passkey again, or say the switch is off
  if (!r.ok) throw Object.assign(new Error(b.error ?? `HTTP ${r.status}`), { reauth: b.reauth === true, front: b.front === true });
  return b;
}

/** The web front's passkey prompt, then back to this page (rule 136). */
const reauthHref = () => `/_front/login#again=1&next=${encodeURIComponent(window.location.pathname + window.location.search)}`;

/** At the machine: may the owner's phone use this terminal through the web front? (rule 136) */
function FrontSwitch({ owner }: { owner: boolean }) {
  const [s, setS] = useState<{ on: boolean; viaFront: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ on: boolean; viaFront: boolean }>({ get: "front=1" }).then(setS).catch(() => {});
  }, []);
  if (!s || s.viaFront) return null;
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-ink-dim" title="Lets your own sign-in on the web front (your phone) type commands here, after confirming your passkey; never an assistant's. Every command from there is logged and sent to your phone and Telegram. Changed here only.">
      <input
        type="checkbox"
        checked={s.on}
        disabled={!owner || busy}
        onChange={async (e) => {
          setBusy(true);
          try {
            setS({ ...s, ...(await api<{ on: boolean }>({ post: { op: "front-setting", on: e.target.checked } })) });
          } catch {
            /* stays as it was */
          }
          setBusy(false);
        }}
      />
      Allow from my phone (web front)
    </label>
  );
}

function ErrorLine({ err }: { err: { text: string; reauth?: boolean } | null }) {
  if (!err) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: err.reauth ? ACCENTS.amber.base : ACCENTS.rose.base }}>
      {err.text}
      {err.reauth && (
        <a href={reauthHref()} className="rounded-md px-2 py-0.5 font-semibold text-white" style={{ background: "var(--ac-violet)" }}>
          Confirm with passkey
        </a>
      )}
    </p>
  );
}

/** Follow one command's output while it runs. */
function useOutput(id: string | null) {
  const [out, setOut] = useState("");
  const [proc, setProc] = useState<Proc | null>(null);
  const next = useRef(0);
  useEffect(() => {
    setOut("");
    setProc(null);
    next.current = 0;
    if (!id) return;
    let on = true;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await api<Proc & { out: string; next: number; cut?: boolean }>({ get: `id=${encodeURIComponent(id)}&from=${next.current}` });
        if (!on) return;
        if (r.out) setOut((cur) => (r.cut ? "…(the start of the output was dropped)…\n" : "") + (cur + r.out).slice(-400_000));
        next.current = r.next;
        setProc(r);
        t = setTimeout(tick, r.running ? 700 : 5000);
      } catch {
        if (on) setProc((p) => (p ? { ...p, running: false } : p));
      }
    };
    void tick();
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [id]);
  return { out, proc };
}

function Output({ text, tall }: { text: string; tall?: boolean }) {
  const box = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={`${tall ? "h-[52vh]" : "h-40"} overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-black/[0.82] p-3 font-mono text-[11.5px] leading-[17px] text-[#d6e2f0]`}
    >
      {text || " "}
    </pre>
  );
}

const input = "min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-[var(--page-accent)]";

export function TerminalView({ place, owner }: { place: Place; owner: boolean }) {
  const [list, setList] = useState<ListView | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [cmd, setCmd] = useState("");
  const [err, setErr] = useState<{ text: string; reauth?: boolean } | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const { out, proc } = useOutput(id);

  const load = useCallback(async () => {
    try {
      const v = await api<ListView>({ get: `folder=${encodeURIComponent(place.folder)}` });
      setList(v);
      setId((cur) => cur ?? v.procs.find((p) => p.kind === "run")?.id ?? null);
    } catch (e) {
      setErr({ text: (e as Error).message, reauth: (e as { reauth?: boolean }).reauth });
    }
  }, [place.folder]);
  useEffect(() => {
    setId(null);
    setList(null);
    setErr(null);
    void load();
  }, [load]);

  const run = async (line: string) => {
    const c = line.trim();
    if (!c) return;
    setErr(null);
    try {
      if (proc?.running && proc.id === id) await api({ post: { op: "input", id, text: c } });
      else {
        const r = await api<{ proc: Proc }>({ post: { op: "run", folder: place.folder, command: c } });
        setId(r.proc.id);
        setHistory((h) => [c, ...h.filter((x) => x !== c)].slice(0, 50));
        void load();
      }
      setCmd("");
      setHi(-1);
    } catch (e) {
      setErr({ text: (e as Error).message, reauth: (e as { reauth?: boolean }).reauth });
    }
  };
  const running = Boolean(proc?.running);
  const runs = list?.procs.filter((p) => p.kind === "run") ?? [];
  return (
    <div className="flex flex-col gap-2">
      <FrontSwitch owner={owner} />
      {!owner && <p className="text-[11px]" style={{ color: ACCENTS.amber.base }}>Typing commands on a machine is the owner&apos;s. You can read what ran here, and use the Preview tab.</p>}
      {runs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {runs.slice(0, 8).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setId(p.id)}
              title={`${p.command}\nstarted ${ago(p.at)} ago${p.by ? ` by ${p.by}` : ""}`}
              className={`max-w-[220px] cursor-pointer truncate rounded-md border px-2 py-0.5 font-mono text-[10px] ${p.id === id ? "border-[var(--page-accent)] text-ink" : "border-line text-ink-dim hover:text-ink"}`}
            >
              <span style={{ color: p.running ? ACCENTS.amber.base : p.code === 0 ? ACCENTS.lime.base : ACCENTS.rose.base }}>●</span> {p.command}
            </button>
          ))}
        </div>
      )}
      <Output text={id ? out : "Type a command below. It runs in this project's folder on this machine."} tall />
      {proc && (
        <p className="font-mono text-[10px] text-ink-faint">
          {proc.command} · {proc.running ? "running" : proc.code === 0 ? "finished" : `ended with code ${proc.code ?? "?"}`}
        </p>
      )}
      <ErrorLine err={err} />
      <div className="flex items-center gap-2">
        <span className="font-mono text-[12px] text-ink-faint">{running ? "›" : "$"}</span>
        <input
          value={cmd}
          disabled={!owner}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void run(cmd);
            if (e.key === "ArrowUp" && history.length) {
              const n = Math.min(hi + 1, history.length - 1);
              setHi(n);
              setCmd(history[n]);
              e.preventDefault();
            }
            if (e.key === "ArrowDown") {
              const n = hi - 1;
              setHi(n);
              setCmd(n >= 0 ? history[n] : "");
            }
          }}
          placeholder={running ? "The command is running: type here to answer a prompt" : "npm install, npm test, git log --oneline -5 …"}
          spellCheck={false}
          autoCapitalize="off"
          className={input}
        />
        {running ? (
          <SmallButton disabled={!owner} onClick={() => void api({ post: { op: "stop", id } }).catch((e: Error) => setErr({ text: e.message }))}>
            Stop
          </SmallButton>
        ) : (
          <SmallButton accent disabled={!owner || !cmd.trim()} onClick={() => void run(cmd)}>
            Run
          </SmallButton>
        )}
      </div>
      {owner && list && list.scripts.length > 0 && !running && (
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-ink-faint">
          this project&apos;s scripts:
          {list.scripts.slice(0, 10).map((s) => (
            <button key={s} type="button" onClick={() => setCmd(s === "start" || s === "test" ? `npm ${s}` : `npm run ${s}`)} className="cursor-pointer rounded border border-line px-1.5 py-px text-ink-dim hover:text-ink">
              {s}
            </button>
          ))}
        </div>
      )}
      <p className="text-[10px] leading-4 text-ink-faint">Commands run as you on this computer and are noted in its log. Not a full terminal: programs that take over the screen (editors, interactive menus) won&apos;t work here.</p>
    </div>
  );
}

export function PreviewView({ place, owner }: { place: Place; owner: boolean }) {
  const [list, setList] = useState<ListView | null>(null);
  const [cmd, setCmd] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bump, setBump] = useState(0);
  const [pathIn, setPathIn] = useState("/");
  const live = list?.procs.find((p) => p.kind === "preview" && p.running) ?? null;
  const last = live ?? list?.procs.find((p) => p.kind === "preview") ?? null;
  const { out, proc } = useOutput(last?.id ?? null);
  const port = proc?.port ?? live?.port;
  const up = Boolean(proc ? proc.running : live);

  const load = useCallback(async () => {
    try {
      const v = await api<ListView>({ get: `folder=${encodeURIComponent(place.folder)}` });
      setList(v);
      setCmd((c) => c || v.dev || "");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [place.folder]);
  useEffect(() => {
    setList(null);
    setCmd("");
    setErr(null);
    void load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (post: object) => {
    setBusy(true);
    setErr(null);
    try {
      await api({ post });
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
    void load();
  };
  const src = port ? `http://localhost:${port}${pathIn.startsWith("/") ? pathIn : `/${pathIn}`}` : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {up ? (
          <>
            <span className="font-mono text-[11px]" style={{ color: port ? ACCENTS.lime.base : ACCENTS.amber.base }}>
              {port ? `running on port ${port}` : "starting…"}
            </span>
            {port && (
              <>
                <input value={pathIn} onChange={(e) => setPathIn(e.target.value)} aria-label="Page" className={`${input} max-w-[220px]`} spellCheck={false} />
                <SmallButton onClick={() => setBump((n) => n + 1)}>Reload</SmallButton>
                <a href={src ?? "#"} target="_blank" rel="noreferrer" className="font-mono text-[10px] text-ink-dim underline">
                  open in a tab
                </a>
              </>
            )}
            <span className="flex-1" />
            <SmallButton disabled={busy} onClick={() => void act({ op: "preview-stop", id: last?.id })}>
              Stop the preview
            </SmallButton>
          </>
        ) : (
          <>
            <input value={cmd} onChange={(e) => setCmd(e.target.value)} disabled={!owner} placeholder={list?.dev ?? "the command that starts this project (npm run dev)"} className={input} spellCheck={false} />
            <SmallButton accent disabled={busy || (!cmd.trim() && !list?.dev)} onClick={() => void act({ op: "preview-start", folder: place.folder, command: owner ? cmd.trim() || undefined : undefined })}>
              {busy ? "Starting…" : "Start the preview"}
            </SmallButton>
          </>
        )}
      </div>
      {err && <p className="text-[11px]" style={{ color: ACCENTS.rose.base }}>{err}</p>}
      {list && !list.dev && !up && <p className="text-[11px] text-ink-faint">This project doesn&apos;t say how to start it yet. Ask the session to add a dev script{owner ? ", or type the command above" : ""}.</p>}
      {up && src && (
        // the project's own page, served by its dev server on this machine
        <iframe key={`${src}|${bump}`} src={src} title="Preview" className="h-[58vh] w-full rounded-xl border border-line bg-white" />
      )}
      {last && <Output text={out} />}
      <p className="text-[10px] leading-4 text-ink-faint">The preview is this project&apos;s own dev server on this computer; the page shows in a browser on this computer. Edits a session makes appear here as the dev server reloads.</p>
    </div>
  );
}
