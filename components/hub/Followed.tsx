"use client";

import Link from "next/link";
import FoldPanel from "../ui/FoldPanel";
import type { SessionSummary } from "@/lib/sessions";
import { counted } from "@/lib/countWords";
import { followed } from "@/lib/directRules";
import { launchSurface } from "@/lib/launchSurface";
import { toolLabel } from "@/lib/sessionTools";
import { ago } from "./common";

/** Rule 361: which programs' sessions are followed, and what isn't, for whoever runs work outside Daedalus. Folded: read once. */
export default function Followed({ sessions }: { sessions: SessionSummary[] }) {
  const rows = followed(sessions, toolLabel, (o) => launchSurface(o) !== "background");
  return (
    <FoldPanel title="What is followed" says={rows.length ? rows.map((r) => `${r.label} ${r.sessions}`).join(" · ") : undefined}>
      <div className="flex flex-col gap-3 p-4 text-[13px] leading-5 text-ink-dim">
        <p>A session you run yourself on one of the machines, in the program’s own window, stands in this list within a minute. Daedalus tells you when it asks you something, and about 45 minutes after it goes quiet it writes a note of it into the shared memory.</p>
        {rows.length > 0 && (
          <ul className="flex flex-col gap-1">
            {rows.map((r) => (
              <li key={r.label} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold text-ink">{r.label}</span>
                <span>
                  {counted(r.sessions, "session")} on {counted(r.machines, "machine")}, the newest {ago(r.last)} ago
                </span>
              </li>
            ))}
          </ul>
        )}
        <p>Claude Code and Codex (0.148 or newer) take your answer from here, also while their window is open. Gemini CLI and ZCode take no messages from outside: those you answer at that machine.</p>
        <p>One thing stays in their own windows: when Codex, Gemini CLI or ZCode asks for your permission before a step, none of them writes that down, so Daedalus can’t tell you. A session that stands still for long may be waiting for that.</p>
        <p>
          A new session in one of them can start with what earlier ones did in its project:{" "}
          <Link href="/fleet#session-notes" className="text-ink underline underline-offset-2">
            Fleet → Session notes
          </Link>
          .
        </p>
        <p>
          Not in this list: chats on a website or a phone (chatgpt.com, claude.ai, gemini.google.com), because no computer of yours keeps them. ChatGPT’s and Claude’s can come into the shared memory through{" "}
          <Link href="/import" className="text-ink underline underline-offset-2">
            a data export
          </Link>
          .
        </p>
      </div>
    </FoldPanel>
  );
}
