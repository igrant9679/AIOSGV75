"use client";

import { counted } from "@/lib/countWords";
import Product from "@/components/Product";
import { useCallback, useEffect, useState } from "react";
import Panel from "../ui/Panel";
import { frontSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";
import { ago } from "./common";
import RemoveButton from "../ui/RemoveButton";

/** Fleet → Web front (rule 55): this machine's connection to the hosted web front, its switch, and sign-in passkeys. */

type View = { url: string | null; hasKey: boolean; environment?: string | null; mode: "full" | "view" | "off"; connector?: { on: boolean; epoch: number }; passkeys: { id: string; name: string; addedAt: number }[]; setupPending: boolean; state: { connected: boolean; at: number; note?: string; served?: number }; code?: string; sent?: string[]; failed?: string[]; error?: string };
const field = "rounded-md border border-line bg-transparent px-2 py-1 font-mono text-[11px] text-ink outline-none";
const MODES: [View["mode"], string, string][] = [
  ["full", "Full", "Everything you can do here, except settings that take keys"],
  ["view", "View only", "Look, but change nothing"],
  ["off", "Off", "This machine doesn't connect to the web front"],
];

export default function WebFrontPanel() {
  const [v, setV] = useState<View | null>(null);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const load = useCallback(() => {
    fetch("/api/web-front")
      .then((r) => (r.status === 403 ? (setHidden(true), null) : r.json()))
      .then((j) => j && !j.error && setV(j))
      .catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  const act = async (body: Record<string, unknown>, done?: (r: View) => string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r: View = await (await fetch("/api/web-front", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      if (r.error) setMsg({ text: r.error, bad: true });
      else {
        setV(r);
        if (r.code) setCode(r.code);
        setMsg({ text: done ? done(r) : "Saved." });
      }
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setBusy(false);
  };
  // on the web front itself this panel has nothing to show: its settings live on each machine
  if (hidden) return null;
  return (
    <Panel title="Web front" says={v ? frontSay(v) : { text: "Looking…" }}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Use <Product />{" "}from any browser, through a web address of your own. This machine calls out to it; nothing on the internet can call in. You sign in there with a passkey. Settings that take keys stay on the machines.
        </p>
        {v && (
          <>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: v.state.connected ? "#22c55e" : "#94a3b8" }} />
              {v.url ? (
                <>
                  <span className="text-ink">{v.state.connected ? "Connected to" : "Not connected to"}</span>
                  <a className="underline" href={v.url} target="_blank" rel="noreferrer">
                    {v.url.replace(/^https?:\/\//, "")}
                  </a>
                  {!v.state.connected && v.state.note && <span>({v.state.note})</span>}
                  {v.state.connected && typeof v.state.served === "number" && <span>· {counted(v.state.served, "request")} since it connected</span>}
                </>
              ) : (
                <span>Not set up on this machine.</span>
              )}
            </div>
            {v.environment && (
              <p className="rounded-lg border border-line px-3 py-2 text-[12px] text-ink">
                This is the managed network <b>{v.environment}</b>, managed from another fleet&apos;s web front. Its owner can use this fleet&apos;s app from there, within what this machine allows below (view only, or off, at any time). Its data stays here; the other fleet collects only a summary (machines, usage, running work, failures, counts) for its reports. Sign-in passkeys and setup codes belong to the managing fleet, not to this one.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wide">What it may do here</span>
              {MODES.map(([m, label, tip]) => (
                <button key={m} title={tip} disabled={busy} onClick={() => void act({ action: "mode", mode: m }, () => `Set to ${label.toLowerCase()}. It applies at once.`)} className={`rounded-md border px-2 py-1 font-mono text-[11px] ${v.mode === m ? "border-line-bright bg-white/10 font-semibold text-ink" : "border-line text-ink-dim"}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 font-mono text-[10px]">
                Web front address
                <input className={`${field} w-72`} placeholder="https://your-front.up.railway.app" value={url} onChange={(e) => setUrl(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1 font-mono text-[10px]">
                Its machine key
                <input className={`${field} w-64`} type="password" autoComplete="off" placeholder={v.hasKey ? "saved (paste to replace)" : "paste the key"} value={key} onChange={(e) => setKey(e.target.value)} />
              </label>
              <SmallButton accent disabled={busy || !url || !key} onClick={() => void act({ action: "connect", url, key }, () => (setKey(""), "Saved. It connects within a few seconds."))}>
                {v.url ? "Change" : "Connect"}
              </SmallButton>
              {v.url && (
                <>
                  <SmallButton disabled={busy} onClick={() => void act({ action: "share" }, (r) => `Sent to ${r.sent?.length ? r.sent.join(", ") : "no machine"}.${r.failed?.length ? ` Not sent: ${r.failed.join("; ")}` : ""}`)} title="Pass this address and key to your other machines over your own network, so a backup can stand in when the master is off. A machine must allow changes from your other machines to accept it. The primary machine (your Work home) also does this by itself every 10 minutes, except for machines you disconnected on purpose.">
                    Send to my other machines
                  </SmallButton>
                  <RemoveButton words verb="Disconnect" ask="Disconnect this machine?" what="this machine from the web front" disabled={busy} onRemove={() => act({ action: "disconnect" }, () => "Disconnected on this machine.")} />
                </>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-wide">Sign-in passkeys</span>
                <SmallButton disabled={busy || !v.url} onClick={() => void act({ action: "setup-code" }, () => "Type this code on the web front's sign-in page. It works once, for 15 minutes.")} title="A one-time code that lets a phone or computer create its passkey on the web front">
                  New setup code
                </SmallButton>
                {code && (
                  <span className="rounded-md border border-line-bright px-2 py-1 font-mono text-[14px] tracking-[0.2em] text-ink" aria-label="Setup code">
                    {code.slice(0, 4)} {code.slice(4)}
                  </span>
                )}
              </div>
              {v.passkeys.length ? (
                <ul className="flex flex-col gap-1 font-mono text-[11px]">
                  {v.passkeys.map((p) => (
                    <li key={p.id} className="flex items-center gap-2">
                      <span className="text-ink">{p.name}</span>
                      <span>added {ago(p.addedAt)} ago</span>
                      <RemoveButton words look="underline" verb="Remove" what={`the passkey ${p.name}`} disabled={busy} onRemove={() => act({ action: "remove-passkey", id: p.id }, () => "Removed. Your other machines drop it too, within a minute of being connected.")} />
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="font-mono text-[11px]">None yet. Make a setup code, then open the web front on the device you want to sign in from.</span>
              )}
            </div>
          </>
        )}
        {v && v.url && (
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wide">Claude connector</span>
              <SmallButton disabled={busy} onClick={() => void act({ action: "connector", on: !(v.connector?.on ?? true) }, () => (v.connector?.on ?? true ? "Switched off on this machine." : "Switched on on this machine."))}>
                {v.connector?.on ?? true ? "Switch off here" : "Switch on here"}
              </SmallButton>
              {!v.environment && <SmallButton disabled={busy} onClick={() => confirm("Sign Claude out everywhere? Every Claude app connected to Daedalus must connect again.") && void act({ action: "connector-signout" }, () => "Signed out. Old connections stop working within 20 seconds.")}>
                Sign Claude out
              </SmallButton>}
            </div>
            <span className="text-[12px] leading-relaxed">
              {v.environment
                ? `The owner of the managing network can reach this network from Claude through their own connector. Claude reads what Daedalus shows here and proposes changes; every change waits for a Yes in this network's Inbox. ${v.connector?.on ?? true ? "Allowed on this machine." : "Switched off on this machine."}`
                : `Use Daedalus from Claude (the apps, Claude Duet, Claude Code): in Claude, Settings → Connectors → Add custom connector, address ${v.url}/mcp, then sign in with your passkey. Claude can read everything Daedalus shows you, on every network and machine, ask it anything and propose any change; every change still waits for your Yes in the Inbox, Board or phone. It never sees keys or passwords. ${v.connector?.on ?? true ? "Allowed on this machine." : "Switched off on this machine."}`}
            </span>
          </div>
        )}
        {msg && <div className={`font-mono text-[11px] ${msg.bad ? "text-neon-rose" : "text-ink"}`}>{msg.text}</div>}
      </div>
    </Panel>
  );
}
