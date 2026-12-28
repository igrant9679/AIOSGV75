"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { SmallButton } from "./SessionPanel";
import { useMe } from "./PeoplePanel";

/**
 * Project homes (rule 199): the machine and folders each project lives on, for the whole network. Work, Incidents,
 * Community intake and LevelUp send a homed repository's work only there; a request that names the project (the Hub,
 * Hermes, Telegram, the Claude connector) starts there. Set here, the owner's alone; the folders are checked on the
 * machine when saved.
 */
interface Home {
  id: string;
  name: string;
  words: string[];
  repo?: string;
  host: string;
  hostLabel?: string;
  folder: string;
  code?: string;
  online?: boolean;
  accepts?: string;
  branch?: string;
  base?: string;
  uncommitted?: number;
  problem?: string | null;
  unread?: string;
}
interface Opt {
  host: string;
  label: string;
  online: boolean;
  folders: { folder: string; project?: string; last: number }[];
}

const field = "w-full min-w-0 rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]";
const lab = "pb-1 font-mono text-[10px] uppercase tracking-wider text-ink-faint";
const base = (p: string) => p.split(/[\\/]/).pop() || p;

export function ProjectHomesPanel({ suggest, onClose }: { suggest?: { name?: string; host?: string; folder?: string }; onClose?: () => void }) {
  const me = useMe();
  const owner = !me || me.role === "owner";
  const [homes, setHomes] = useState<Home[] | null>(null);
  const [live, setLive] = useState(false);
  const [opts, setOpts] = useState<Opt[] | null>(null);
  const [form, setForm] = useState<{ name: string; words: string; host: string; folder: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    const quick = await fetch("/api/project-homes").then((r) => r.json()).catch(() => null);
    if (quick?.homes) setHomes(quick.homes);
    const full = await fetch("/api/project-homes?live=1").then((r) => r.json()).catch(() => null);
    if (full?.homes) {
      setHomes(full.homes);
      setLive(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const openForm = (h?: Home) => {
    setMsg(null);
    setForm(
      h
        ? { name: h.name, words: h.words.join(", "), host: h.host, folder: h.folder, code: h.code ?? "" }
        : { name: suggest?.name && suggest.name !== "Unsorted" ? suggest.name : "", words: "", host: suggest?.host ?? "", folder: suggest?.folder ?? "", code: "" },
    );
    if (!opts) fetch("/api/project-homes?options=1").then((r) => r.json()).then((j) => setOpts(j.machines ?? [])).catch(() => setOpts([]));
  };

  const machine = useMemo(() => opts?.find((m) => m.host === form?.host), [opts, form?.host]);

  const save = async () => {
    if (!form) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/project-homes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", name: form.name, words: form.words.split(",").map((w) => w.trim()).filter(Boolean), host: form.host, folder: form.folder, code: form.code || undefined }),
      }).then((x) => x.json());
      if (r.error) setMsg({ text: r.error, bad: true });
      else {
        setMsg({ text: r.said });
        setForm(null);
        void load();
      }
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (h: Home) => {
    if (!window.confirm(`Take ${h.name}'s home away? Its work is then placed the usual way again (nothing on ${h.hostLabel ?? h.host} is touched).`)) return;
    const r = await fetch("/api/project-homes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove", id: h.id }) }).then((x) => x.json()).catch((e) => ({ error: String(e) }));
    setMsg(r.error ? { text: r.error, bad: true } : { text: r.said });
    void load();
  };

  return (
    <div className="panel flex min-w-0 flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">Project homes{homes ? ` · ${homes.length}` : ""}</h3>
        <span className="flex-1" />
        {owner && !form && (
          <SmallButton accent onClick={() => openForm()}>
            + Give a project a home
          </SmallButton>
        )}
        {onClose && <SmallButton onClick={onClose}>Close</SmallButton>}
      </div>
      <p className="text-xs leading-5 text-ink-dim">
        A project&apos;s home is the machine and folder it lives on. Work, Incidents, Community intake and LevelUp hand-offs send its work only
        there, and a request that names it (here on the Hub, from Hermes, Telegram or the Claude connector) starts there. Questions about
        it are answered as before.
      </p>

      {msg && (
        <p className="rounded-lg border px-3 py-2 text-xs leading-5" style={{ borderColor: msg.bad ? "var(--ac-amber, #f5a524)" : "var(--color-line)", color: msg.bad ? "var(--ac-amber, #f5a524)" : undefined }}>
          {msg.text}
        </p>
      )}

      {form && (
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0">
              <div className={lab}>Project name</div>
              <input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="The name you call it" maxLength={60} />
            </label>
            <label className="min-w-0">
              <div className={lab}>Also called (optional, commas)</div>
              <input className={field} value={form.words} onChange={(e) => setForm({ ...form, words: e.target.value })} placeholder="a short name, an old name" maxLength={300} />
            </label>
            <label className="min-w-0">
              <div className={lab}>Machine</div>
              <select className={field} value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value, folder: "", code: "" })} aria-label="Machine">
                <option value="" style={{ background: "var(--color-panel)" }}>
                  {opts ? "Pick a machine" : "Loading machines…"}
                </option>
                {(opts ?? []).map((m) => (
                  <option key={m.host} value={m.host} disabled={!m.online} style={{ background: "var(--color-panel)" }}>
                    {m.label}
                    {m.online ? "" : " (off)"}
                  </option>
                ))}
                {form.host && opts && !opts.some((m) => m.host === form.host) && (
                  <option value={form.host} style={{ background: "var(--color-panel)" }}>
                    {form.host}
                  </option>
                )}
              </select>
            </label>
            <label className="min-w-0">
              <div className={lab}>Folder (where its sessions start)</div>
              <input className={field} list="home-folders" value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} placeholder={form.host ? "Pick or paste a folder its sessions used" : "Pick a machine first"} disabled={!form.host} />
            </label>
            <label className="min-w-0 sm:col-span-2">
              <div className={lab}>Code folder, only if its code is somewhere else (optional)</div>
              <input className={field} list="home-folders" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="e.g. the clone beside a handoff folder of notes" disabled={!form.host} />
            </label>
            <datalist id="home-folders">
              {(machine?.folders ?? []).map((f) => (
                <option key={f.folder} value={f.folder}>
                  {f.project ?? base(f.folder)}
                </option>
              ))}
            </datalist>
          </div>
          <p className="text-[11px] leading-4 text-ink-faint">
            Both folders are checked on that machine when you save (only folders its sessions have used, or projects made there). The
            repository is read from the code folder&apos;s own GitHub link. Work and fixes run in the code folder; new sessions that name the
            project start there too.
          </p>
          <div className="flex flex-wrap gap-2">
            <SmallButton accent disabled={busy || !form.name.trim() || !form.host || !form.folder.trim()} onClick={() => void save()}>
              {busy ? "Checking on the machine…" : "Save"}
            </SmallButton>
            <SmallButton onClick={() => setForm(null)}>Cancel</SmallButton>
          </div>
        </div>
      )}

      {homes && homes.length === 0 && !form && <p className="text-xs text-ink-faint">No project has a home yet.</p>}
      {homes && homes.length > 0 && (
        <div className="flex flex-col divide-y divide-[var(--color-line)]">
          {homes.map((h) => (
            <div key={h.id} className="flex min-w-0 flex-col gap-1 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <b className="text-[13px] text-ink">{h.name}</b>
                <span className="text-xs text-ink-dim">
                  on <b>{h.hostLabel ?? h.host}</b>
                  {live && h.online === false ? " (off)" : ""}
                </span>
                {h.repo && <span className="font-mono text-[11px] text-ink-faint">{h.repo}</span>}
                <span className="flex-1" />
                {owner && (
                  <span className="flex gap-1.5">
                    <SmallButton onClick={() => openForm(h)}>Change</SmallButton>
                    <SmallButton onClick={() => void remove(h)}>Remove</SmallButton>
                  </span>
                )}
              </div>
              <div className="min-w-0 break-all font-mono text-[11px] leading-4 text-ink-faint">
                {h.code ? (
                  <>
                    code: {h.code}
                    <br />
                    sessions: {h.folder}
                  </>
                ) : (
                  h.folder
                )}
              </div>
              {h.words.length > 0 && <div className="text-[11px] text-ink-faint">Also called: {h.words.join(", ")}</div>}
              {live && (
                <div className="text-[11px] leading-4" style={{ color: h.problem || h.unread || h.online === false ? "var(--ac-amber, #f5a524)" : undefined }}>
                  {h.unread
                    ? `Couldn't check it: ${h.unread}.`
                    : h.problem
                      ? `Automatic fixes wait for you: ${h.problem}${h.uncommitted ? ` (${h.uncommitted} file${h.uncommitted === 1 ? "" : "s"} not committed)` : ""}.`
                      : h.branch
                        ? `On ${h.branch}${h.uncommitted ? `, ${h.uncommitted} file${h.uncommitted === 1 ? "" : "s"} not committed` : ", nothing uncommitted"}.`
                        : h.repo
                          ? ""
                          : "No GitHub repository in its folder: requests that name it go there; Work and Incidents don't use it."}
                  {h.online && h.accepts && h.accepts !== "edit" ? ` ${h.hostLabel ?? h.host} doesn't let other machines change files (Fleet → Sharing there).` : ""}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {homes && homes.length > 0 && !live && <p className="text-[11px] text-ink-faint">Checking each home&apos;s machine…</p>}
    </div>
  );
}
