"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Panel from "./ui/Panel";
import StatusOrb from "./ui/StatusOrb";
import NotRead, { askFor } from "./ui/NotRead";
import { useCaret, useKept } from "./ui/useKept";
import { mergeText } from "@/lib/noteMergeRules";
import GlowTile from "./ui/GlowTile";
import EmptyState from "./ui/EmptyState";
import MicButton, { type MicState } from "./MicButton";
import { useMission } from "./store";

interface SearchHit {
  file: string;
  text: string;
  score: number;
}

function VaultSearchPanel() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  const run = async () => {
    if (!q.trim()) return;
    setSearching(true);
    try {
      const res = await fetch(`/api/vault/search?q=${encodeURIComponent(q)}`);
      setHits(res.ok ? (((await res.json()) as { results: SearchHit[] }).results ?? []) : []);
    } catch {
      setHits([]);
    } finally {
      setSearching(false);
    }
  };

  return (
    <Panel title="Vault Search" delay={0.08}>
      <div className="flex flex-col gap-2 p-3">
        <div className="flex gap-1.5">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") run();
            }}
            placeholder="Search every note…"
            aria-label="Search vault"
            className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-3 font-mono text-[11.5px] text-ink outline-none placeholder:text-ink-faint focus:border-line-bright"
          />
          <button
            onClick={run}
            disabled={!q.trim() || searching}
            className="cursor-pointer rounded-lg bg-neon-cyan/15 px-3 font-mono text-[11px] text-neon-cyan transition-colors hover:bg-neon-cyan/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {searching ? "…" : "Go"}
          </button>
        </div>
        {hits !== null && hits.length === 0 && <EmptyState compact accent="violet" title="No matches" hint="Try different words — the index covers every vault note." />}
        {hits?.map((h, i) => (
          <div key={i} className="rounded-lg border border-line bg-white/[0.02] p-2.5">
            <p className="mb-1 truncate font-mono text-[9.5px] text-neon-cyan">{h.file}</p>
            <p className="max-h-24 overflow-hidden whitespace-pre-wrap text-[11px] leading-4.5 text-ink-dim">{h.text}</p>
          </div>
        ))}
        <p className="px-1 text-[10px] leading-4 text-ink-faint">
          The same index feeds your agents — relevant excerpts from any note are injected into their context
          automatically.
        </p>
      </div>
    </Panel>
  );
}

/** Shared memory editor — the one file every agent reads and writes. */
export default function MemorySection() {
  const { memory, memoryWhy, refreshMemory, vaultOk, addEvent } = useMission();
  const [mic, setMic] = useState<MicState>({ listening: false, interim: "" });
  const box = useRef<HTMLTextAreaElement>(null);
  const keepCaret = useRef<(before: string, after: string) => void>(() => {});
  const { value: content, state: saveState, open, change, isDirty } = useKept<string, string>({
    empty: "",
    wait: 900,
    merge: mergeText,
    save: async (_of, mine, was, tried) => {
      const { data, why } = await askFor<{ content?: string }>("/api/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: mine, was, tried }),
      });
      if (!why) void refreshMemory();
      return { now: data?.content, why };
    },
    failed: (why) => addEvent("MEMORY", `Not saved yet, it tries again by itself: ${why}`, "rose"),
    onMerged: (before, after) => keepCaret.current(before, after),
  });
  keepCaret.current = useCaret(box, content);

  // what an agent just remembered shows here too, unless somebody is writing: then it comes with the next save
  useEffect(() => {
    if (memoryWhy === "" && !isDirty()) open("memory", memory);
  }, [memory, memoryWhy, open, isDirty]);

  const scheduleSave = useCallback(
    (next: string) => {
      if (memoryWhy === "") change(next); // not read yet: what is typed now would be all that is left of the note
    },
    [change, memoryWhy],
  );

  const dictate = useCallback(
    (phrase: string) => {
      const now = new Date(); // this clock's time, as in the lines the agents add
      const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", " ");
      const line = `- [${stamp} · You] ${phrase}`;
      scheduleSave(content ? `${content.replace(/\s+$/, "")}\n${line}` : line);
    },
    [content, scheduleSave],
  );

  const saveLabel = saveState === "saving" ? "saving…" : saveState === "saved" ? "saved to vault" : saveState === "error" ? "not saved yet, trying again" : "";
  const factCount = content.split(/\r?\n/).filter((l) => l.trim().startsWith("- ")).length;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      <Panel
        title="Shared Memory"
        right={
          <div className="flex items-center gap-2">
            <StatusOrb accent={vaultOk ? (saveState === "error" ? "rose" : "lime") : "rose"} size={8} pulsing={saveState === "saving"} />
            <span className="font-mono text-[10px] text-ink-dim" aria-live="polite">
              {vaultOk ? saveLabel || "Agentic OS/Memory.md" : "vault offline"}
            </span>
          </div>
        }
      >
        {memoryWhy && <NotRead what="The shared memory" why={memoryWhy} again={() => void refreshMemory()} />}
        <div className="relative">
          <textarea
            ref={box}
            value={mic.listening && mic.interim ? `${content.replace(/\s+$/, "")}\n- ${mic.interim}` : content}
            onChange={(e) => scheduleSave(e.target.value)}
            readOnly={mic.listening && Boolean(mic.interim)}
            disabled={!vaultOk || memoryWhy !== ""}
            placeholder={"Facts every agent should know.\n\n- [date · source] the fact…\n\nAgents add here automatically when they reply with <remember> tags — or dictate a fact with the mic."}
            aria-label="Shared memory"
            className="h-[calc(100dvh-19rem)] min-h-96 w-full resize-none bg-transparent px-6 py-5 font-mono text-[13px] leading-7 text-ink outline-none placeholder:text-ink-faint disabled:opacity-50"
          />
          <div className="absolute bottom-4 right-4 rounded-xl border border-line bg-panel-2/90 p-1 backdrop-blur">
            <MicButton onFinal={dictate} onState={setMic} />
          </div>
        </div>
      </Panel>

      <div className="flex flex-col gap-4">
        <VaultSearchPanel />

        <Panel title="How It Works" delay={0.05}>
          <div className="flex flex-col gap-3 p-4 text-[11.5px] leading-5 text-ink-dim">
            <p>
              <span className="text-neon-lime">Every agent reads this</span> before answering — Claude, OpenClaw, Hermes,
              and any LLM you add.
            </p>
            <p>
              <span className="text-neon-violet">Every agent can write here</span> by including{" "}
              <span className="font-mono">&lt;remember&gt;a fact&lt;/remember&gt;</span> in a reply. The tag is stripped
              from chat and the fact lands in this file.
            </p>
            <p>It&apos;s a normal note in your Obsidian vault — edit it there, here, or by voice.</p>
          </div>
        </Panel>

        <Panel title="Stats" delay={0.1}>
          <div className="grid grid-cols-2 gap-3 p-4">
            <GlowTile accent="cyan" label="Facts" value={factCount} />
            <GlowTile accent="magenta" label="Size" value={`${(content.length / 1024).toFixed(1)}kb`} />
          </div>
        </Panel>
      </div>
    </div>
  );
}
