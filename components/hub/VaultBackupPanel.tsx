"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { useCallback, useEffect, useState } from "react";
import { hourText } from "@/lib/hourWords";
import Panel from "../ui/Panel";
import { vaultBackupSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";

/** Vault backup (rule 61): a nightly copy of the vault to a private GitHub repository. */

type View = { config: { repo: string; enabled: boolean; hour: number; lastAt?: number; lastBy?: string; lastResult?: string; lastTryAt?: number } | null; canHere: boolean | null; error?: string };
const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";

export default function VaultBackupPanel() {
  const [v, setV] = useState<View | null>(null);
  const [repo, setRepo] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    fetch("/api/vault-backup").then((r) => r.json()).then((j: View) => (j.error ? setMsg({ text: j.error, bad: true }) : setV(j))).catch(() => {});
  }, []);
  useEffect(() => load(), [load]);
  const post = async (body: object, ok: (r: Record<string, unknown>) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await (await fetch("/api/vault-backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      setMsg(r.error ? { text: r.error, bad: true } : { text: ok(r) });
      load();
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  const c = v?.config;
  return (
    <Panel title="Vault backup" says={v ? vaultBackupSay(c, Date.now()) : { text: msg?.text ?? "Looking…" }}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <HowItWorks fresh={Boolean(v && !c)}>
          Every night the shared brain (your Obsidian vault) is copied to a private GitHub repository, so a note that was deleted, overwritten or mangled by a bad sync can be brought back. The machines&apos; keys and tokens (Agentic OS/Cluster) are never copied, and any file that looks like it holds a key is held back and named here. Any machine whose GitHub CLI is signed in as the repository&apos;s owner can make the copy; the first one that is on after the hour does.
        </HowItWorks>
        {c ? (
          <div className="flex flex-col gap-1 font-mono text-[11px]">
            <span>
              <span className="inline-block h-2 w-2 rounded-full align-middle" style={{ background: c.enabled ? "#22c55e" : "#94a3b8" }} /> <span className="text-ink">{c.enabled ? `Nightly after ${hourText(c.hour)} to` : "Switched off. Repository:"}</span> {c.repo} (private)
            </span>
            <span>{c.lastAt ? `Last copy ${ago(c.lastAt)} by ${c.lastBy ?? "?"}.` : "No copy yet."}</span>
            {c.lastResult && <span className={c.lastResult.startsWith("Didn't") ? "text-neon-rose" : ""}>{c.lastResult}</span>}
            <span>{v?.canHere ? "This machine can make the copy." : "This machine's GitHub CLI isn't signed in as the owner: another machine makes the copy."}</span>
          </div>
        ) : !v ? (
          !msg && <span className="font-mono text-[11px] text-ink-faint">Looking at the last copy…</span>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 font-mono text-[10px]">
              Private repository (owner/name; made if it doesn&apos;t exist)
              <input className={`${field} w-80 max-w-full`} value={repo} placeholder="your-github-name/vault-backup" onChange={(e) => setRepo(e.target.value.trim())} />
            </label>
            <SmallButton accent disabled={busy || !repo.includes("/")} onClick={() => void post({ action: "setup", repo }, () => "Set up. The first copy is made within half an hour, or press Copy now.")}>
              Set up
            </SmallButton>
          </div>
        )}
        {c && (
          <div className="flex flex-wrap gap-2">
            <SmallButton accent disabled={busy || !v?.canHere} onClick={() => void post({ action: "run" }, (r) => String(r.result ?? "Done."))}>
              {busy ? "Copying…" : "Copy now"}
            </SmallButton>
            <SmallButton disabled={busy} onClick={() => void post({ action: "enabled", enabled: !c.enabled }, () => (c.enabled ? "Nightly copy switched off." : "Nightly copy switched on."))}>
              {c.enabled ? "Switch off" : "Switch on"}
            </SmallButton>
          </div>
        )}
        {msg && <span className={`font-mono text-[11px] ${msg.bad ? "text-neon-rose" : "text-ink"}`}>{msg.text}</span>}
      </div>
    </Panel>
  );
}
