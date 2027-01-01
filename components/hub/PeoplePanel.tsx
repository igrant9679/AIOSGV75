"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { ROLE_LABEL, WORK_HOME, pageShown, type Person, type Role } from "@/lib/peopleRules";
import Panel from "../ui/Panel";
import { peopleSay } from "@/lib/fleetSaysRules";
import { SmallButton } from "./SessionPanel";

/**
 * People (rule 84): the owner's assistants. Add a name, give a role, hand them a one-time code; they register
 * their own passkey on the web front and from then on what they ask carries their name and stays inside their role.
 */
interface View {
  me: { id: string; name: string; role: Role };
  people: (Person & { passkeys: number })[];
  roles: Record<Role, string>;
  local: string;
  frontUrl: string | null;
}

/** Who is signed in to this browser (the owner unless a person's passkey signed in, or this machine is set to someone). */
let meAsked: Promise<View["me"] | null> | null = null;
let meKnown: View["me"] | null = null;
export function useMe(): View["me"] | null {
  const [me, setMe] = useState<View["me"] | null>(meKnown);
  useEffect(() => {
    let on = true;
    // one request per page load, shared by the menu, the top bar, the page gate and the page itself
    meAsked ??= fetch("/api/people?me=1")
      .then((r) => (r.ok ? (r.json() as Promise<{ me: View["me"] }>) : null))
      .then((v) => (meKnown = v?.me ?? null))
      .catch(() => {
        meAsked = null; // a failed ask is tried again by the next part that needs it
        return null;
      });
    void meAsked.then((m) => on && m && setMe(m));
    return () => {
      on = false;
    };
  }, []);
  return me;
}

/**
 * A member or viewer who opens a page that isn't theirs: the start page takes them to Projects, any other
 * says whose it is. Tidiness, not protection (rule 84): the machine decides what they may change.
 */
export function PersonGate({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const pathname = usePathname();
  const router = useRouter();
  const stray = Boolean(me && me.role !== "owner" && !pageShown(me.role, pathname));
  useEffect(() => {
    if (stray && pathname === "/") router.replace(WORK_HOME);
  }, [stray, pathname, router]);
  if (!stray) return <>{children}</>;
  if (pathname === "/") return null;
  return (
    <div className="panel mx-auto mt-6 flex max-w-xl flex-col items-start gap-3 p-6">
      <p className="text-[16px] font-semibold text-ink">This page is the owner&apos;s</p>
      <p className="text-[13px] text-ink-dim">
        You are signed in as {me?.name} ({me ? ROLE_LABEL[me.role].toLowerCase() : ""}). Settings, machines, keys and the fleet&apos;s own controls are the owner&apos;s; your pages are the work: Projects, Workbench, Inbox, Work, Sessions and the Board.
      </p>
      <Link href={WORK_HOME} className="rounded-lg px-3.5 py-1.5 text-[13px] font-semibold text-white" style={{ background: "var(--ac-violet)" }}>
        Go to Projects
      </Link>
    </div>
  );
}

/** A small "who you are" tag for people who aren't the owner. */
export function MeBadge() {
  const me = useMe();
  if (!me || me.role === "owner") return null;
  return (
    <span className="studio-me min-w-0 truncate rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-ink-dim" title={me.role === "viewer" ? "You can look but not change anything." : "You can do the work (sessions, projects, the Workbench); settings and whole-fleet controls are the owner's."}>
      {me.name} · {ROLE_LABEL[me.role].toLowerCase()}
    </span>
  );
}

const sel = "rounded-md border border-line bg-transparent px-1.5 py-1 font-mono text-[11px] text-ink";

export default function PeoplePanel() {
  const [v, setV] = useState<View | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [invite, setInvite] = useState<{ id: string; code: string; url: string | null } | null>(null);
  const [removeAsk, setRemoveAsk] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/people");
      if (r.ok) setV((await r.json()) as View);
    } catch {
      /* keep the last view */
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: object): Promise<Record<string, unknown> | null> => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/people", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = (await r.json()) as Record<string, unknown>;
      if (!r.ok) throw new Error(String(b.error ?? `HTTP ${r.status}`));
      await load();
      setBusy(false);
      return b;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      setBusy(false);
      return null;
    }
  };

  if (!v) return null;
  const owner = v.me.role === "owner";
  return (
    <Panel title={`People · ${v.people.length}`} says={peopleSay(v.people)}>
      <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-5 text-ink-dim">
        <p className="text-ink-faint">
          Assistants who work here on your behalf, on your sign-ins. A person is a name on what they ask (jobs, commits, the log) and a role that limits what their browser may change. They sign in on the web front with their own passkey.
        </p>
        {msg && <p style={{ color: msg.ok ? ACCENTS.lime.base : ACCENTS.rose.base }}>{msg.text}</p>}
        {v.people.length === 0 && <p className="font-mono text-[11px] text-ink-faint">Nobody yet: everything is done as you.</p>}
        {v.people.map((p) => (
          <div key={p.id} className="flex flex-col gap-1.5 rounded-xl border border-line px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[12.5px] font-semibold ${p.off ? "text-ink-faint line-through" : "text-ink"}`}>{p.name}</span>
              <span className="font-mono text-[10px] text-ink-faint">
                {p.off ? "switched off" : p.passkeys ? `${p.passkeys} passkey${p.passkeys > 1 ? "s" : ""}` : "hasn't signed in yet"}
              </span>
              <span className="flex-1" />
              {owner && (
                <>
                  <select value={p.role} disabled={busy} onChange={(e) => void post({ action: "update", id: p.id, role: e.target.value })} className={sel} aria-label={`${p.name}'s role`} title={v.roles[p.role]}>
                    {(["member", "viewer", "owner"] as Role[]).map((r) => (
                      <option key={r} value={r} style={{ background: "var(--color-panel)" }}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  {!p.off && (
                    <span className="machine-only">
                      <SmallButton
                        disabled={busy || !v.frontUrl}
                        title={v.frontUrl ? "A one-time code (15 minutes) with which they register their own passkey on the web front" : "Connect this machine to the web front first (Fleet → Web front)"}
                        onClick={async () => {
                          const r = await post({ action: "invite", id: p.id });
                          if (r?.code) setInvite({ id: p.id, code: String(r.code), url: (r.url as string) ?? null });
                        }}
                      >
                        Sign-in code
                      </SmallButton>
                    </span>
                  )}
                  <SmallButton disabled={busy} onClick={() => void post({ action: "update", id: p.id, off: !p.off })} title={p.off ? "Let them sign in again (they need a new sign-in code)" : "Stop their sign-ins at once. Their name stays on past work."}>
                    {p.off ? "Switch on" : "Switch off"}
                  </SmallButton>
                  {removeAsk === p.id ? (
                    <>
                      <SmallButton accent disabled={busy} onClick={() => void post({ action: "remove", id: p.id }).then(() => setRemoveAsk(null))}>
                        Yes, remove
                      </SmallButton>
                      <SmallButton onClick={() => setRemoveAsk(null)}>No</SmallButton>
                    </>
                  ) : (
                    <SmallButton disabled={busy} onClick={() => setRemoveAsk(p.id)}>
                      Remove
                    </SmallButton>
                  )}
                </>
              )}
              {!owner && <span className="font-mono text-[10px]">{ROLE_LABEL[p.role]}</span>}
            </div>
            <p className="text-[10.5px] text-ink-faint">{v.roles[p.role]}</p>
            {invite?.id === p.id && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2" style={{ borderColor: ACCENTS.amber.border }}>
                <span className="rounded-md border border-line-bright px-2 py-1 font-mono text-[14px] tracking-[0.2em] text-ink" aria-label="Sign-in code">
                  {invite.code.slice(0, 4)} {invite.code.slice(4)}
                </span>
                <span className="min-w-0 flex-1 text-[11px] text-ink-dim">
                  Give {p.name} this code and the address {invite.url ? <b className="break-all text-ink">{invite.url}</b> : "of your web front"}. There they choose <b>Set up a passkey on this device</b>, type the code and make their own passkey. It works once, for 15 minutes, and only for {p.name}.
                </span>
                <SmallButton onClick={() => setInvite(null)}>Done</SmallButton>
              </div>
            )}
          </div>
        ))}
        {owner && (
          <div className="flex flex-wrap items-center gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className="min-w-[160px] flex-1 rounded-md border border-line bg-transparent px-2 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]" />
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} className={sel} aria-label="Role" title={v.roles[role]}>
              {(["member", "viewer"] as Role[]).map((r) => (
                <option key={r} value={r} style={{ background: "var(--color-panel)" }}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <SmallButton
              accent
              disabled={busy || name.trim().length < 2}
              onClick={async () => {
                if (await post({ action: "add", name: name.trim(), role })) setName("");
              }}
            >
              Add person
            </SmallButton>
          </div>
        )}
        {(owner || v.local !== "owner") && (
          <label className="machine-only flex flex-wrap items-center gap-2 border-t border-line pt-3">
            This machine&apos;s own screen is used by
            <select value={v.local} disabled={busy} onChange={(e) => void post({ action: "local", id: e.target.value })} className={sel}>
              <option value="owner" style={{ background: "var(--color-panel)" }}>
                me (the owner)
              </option>
              {v.people
                .filter((p) => !p.off)
                .map((p) => (
                  <option key={p.id} value={p.id} style={{ background: "var(--color-panel)" }}>
                    {p.name}
                  </option>
                ))}
            </select>
            <span className="text-[10.5px] text-ink-faint">Names the work started at this screen. It can&apos;t restrain someone who has the PC itself: roles are enforced for sign-ins through the web front.</span>
          </label>
        )}
        {!owner && <p className="text-[10.5px] text-ink-faint">You are signed in as {v.me.name} ({ROLE_LABEL[v.me.role].toLowerCase()}). People and roles are the owner&apos;s to change.</p>}
      </div>
    </Panel>
  );
}
