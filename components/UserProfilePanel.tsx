"use client";

import { useCallback, useEffect, useState } from "react";
import Panel from "./ui/Panel";
import StatusOrb from "./ui/StatusOrb";
import Markdown from "./Markdown";
import { useMission } from "./store";
import { noteDay, profileFailed, profileSays } from "@/lib/settingsSaysRules";
import { shortDay } from "@/lib/spendRules";

interface ProfileData {
  exists: boolean;
  note: string;
  maxChars: number;
  lastRun: number | null;
  lastStatus: string | null;
  writer: string;
}

/** Strip frontmatter + the generated banner for display, same as injection does. */
function body(note: string): string {
  return note
    .replace(/^---[\s\S]*?---\s*/, "")
    .replace(/^#\s+User Profile[^\n]*\s*/, "")
    .replace(/^>[^\n]*\n?/gm, "")
    .trim();
}

export default function UserProfilePanel() {
  const { addEvent } = useMission();
  const [data, setData] = useState<ProfileData | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/profile");
      if (res.ok) setData((await res.json()) as ProfileData);
    } catch {
      /* server restarting */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setErr("");
    setNote("");
    setBusy(true);
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const j = (await res.json()) as { error?: string; chars?: number; compressed?: boolean; truncated?: boolean };
      if (!res.ok) {
        setErr(j.error ?? "refresh failed");
      } else {
        setNote(
          `Updated — ${j.chars} chars${j.compressed ? " (compressed to fit)" : ""}${j.truncated ? " (tail trimmed)" : ""}`,
        );
        addEvent("PROFILE", `user profile refreshed — ${j.chars} chars`, "violet");
        await load();
        setOpen(true);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const text = data ? body(data.note) : "";
  const day = data ? noteDay(data.note) : null;
  // rule 352: the profile's own day, not when THIS machine last tried to write one
  const failed = data ? profileFailed(data) : false;

  return (
    <Panel
      title="User Profile"
      says={profileSays(data, shortDay)}
      right={
        <span className="font-mono text-[10px] text-ink-faint">
          {data?.exists ? `${text.length}/${data.maxChars} chars · every agent sees this` : "not built yet"}
        </span>
      }
    >
      <div className="flex flex-col gap-3 p-4 sm:p-5">
        <p className="text-xs text-ink-dim">
          A maintained &ldquo;who you are working with&rdquo; note, distilled from your chats, goals, tasks and journal.
          It is injected into <strong>every</strong>{" "}agent&apos;s prompt, refreshes weekly on the cluster master, and is
          rewritten (not appended) each time. Edit{" "}
          <code className="font-mono text-[11px]">Agentic OS/User Profile.md</code> by hand to correct it — the next
          refresh merges your edit rather than discarding it.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <StatusOrb accent={data?.exists && !failed ? "lime" : "amber"} pulsing={false} size={8} />
          <span className="min-w-0 flex-1 basis-52 text-xs text-ink-dim">
            {!data ? "Looking…" : data.exists ? (day ? `Written ${shortDay(day)}` : "Written") : "Not written yet"}
            {failed && data?.lastStatus ? `. The last try on this machine: ${data.lastStatus.replace(/^(failed|not refreshed) · /, "")}` : ""}
          </span>
          <span className="flex gap-2">
          <button
            onClick={refresh}
            disabled={busy}
            className="cursor-pointer rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs text-ink transition hover:border-ink-faint disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Refreshing…" : "Refresh now"}
          </button>
          {data?.exists && (
            <button
              onClick={() => setOpen((o) => !o)}
              className="cursor-pointer rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs text-ink-dim transition hover:border-ink-faint"
            >
              {open ? "Hide" : "View"}
            </button>
          )}
          </span>
        </div>

        {err && <p className="text-xs text-neon-rose">{err}</p>}
        {note && <p className="text-xs text-neon-lime">{note}</p>}

        {open && text && (
          <div className="rounded-lg border border-line bg-surface-2 p-3">
            <Markdown>{text}</Markdown>
          </div>
        )}
      </div>
    </Panel>
  );
}
