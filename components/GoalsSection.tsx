"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Panel from "./ui/Panel";
import RingDial from "./ui/RingDial";
import NumberTicker from "./ui/NumberTicker";
import EmptyState from "./ui/EmptyState";
import StatusOrb from "./ui/StatusOrb";
import HowItWorks from "./ui/HowItWorks";
import NotRead from "./ui/NotRead";
import RemoveButton from "./ui/RemoveButton";
import { useKept } from "./ui/useKept";
import { askFor } from "@/lib/askFor";
import { goalNotes } from "@/lib/noteKinds";
import { GOAL_MAX, goalWords } from "@/lib/noteMergeRules";
import MicButton, { type MicState } from "./MicButton";
import { IconPlus, IconCheck } from "./icons";
import { useMission } from "./store";

interface Task {
  text: string;
  done: boolean;
}

export default function GoalsSection() {
  const { addEvent, vaultOk, registry, workspace, setWorkspace } = useMission();
  const [loaded, setLoaded] = useState(false);
  const [why, setWhy] = useState(""); // the list couldn't be read: an empty one here would be saved over the real one
  const [again, setAgain] = useState(0);
  const [draft, setDraft] = useState("");
  const [mic, setMic] = useState<MicState>({ listening: false, interim: "" });
  const inputRef = useRef<HTMLInputElement>(null);
  const { value: tasks, state: saveState, open, close, change } = useKept(goalNotes, {
    failed: (why, forGood) => addEvent("VAULT", `Goals not saved${forGood ? "" : " yet, it tries again by itself"}: ${why}`, "rose"),
  });

  useEffect(() => {
    let gone = false;
    setLoaded(false);
    void (async () => {
      const at = Date.now();
      const { data, why } = await askFor<{ tasks: Task[]; on?: string }>(`/api/vault/goals?workspace=${encodeURIComponent(workspace)}`);
      if (gone) return;
      if (data) open(workspace, data.tasks ?? [], { asked: at, on: data.on });
      else close();
      setWhy(why ?? "");
      setLoaded(Boolean(data));
    })();
    return () => {
      gone = true;
    };
  }, [workspace, again, open, close]);

  const persist = useCallback(
    (next: Task[] | ((now: Task[]) => Task[])) => {
      if (loaded) change(next);
    },
    [change, loaded],
  );

  const addTask = useCallback(
    (text: string) => {
      const t = goalWords(text);
      if (!t || !loaded) return;
      setDraft("");
      // on what is there by now: one breath of dictation can bring several goals before the page is drawn again
      persist((now) => [...now, { text: t, done: false }]);
      addEvent("GOALS", `New goal: ${t.slice(0, 60)}`, "cyan");
      inputRef.current?.focus();
    },
    [persist, addEvent, loaded],
  );

  const toggle = (i: number) => {
    const next = tasks.map((t, idx) => (idx === i ? { ...t, done: !t.done } : t));
    persist(next);
    if (next[i].done) addEvent("GOALS", `Completed: ${next[i].text.slice(0, 60)} ✓`, "lime");
  };

  const remove = (i: number) => persist(tasks.filter((_, idx) => idx !== i));

  const doneCount = tasks.filter((t) => t.done).length;
  const frac = tasks.length > 0 ? doneCount / tasks.length : 0;

  const saveLabel =
    saveState === "saving" ? "saving…" : saveState === "saved" ? "synced to vault" : saveState === "error" ? "not saved yet, trying again" : saveState === "refused" ? "not saved" : "";

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      <Panel
        title="Goals"
        right={
          <div className="flex items-center gap-2.5">
            <select
              value={workspace}
              onChange={(e) => setWorkspace(e.target.value)}
              aria-label="Workspace"
              className="cursor-pointer rounded-lg border border-line bg-panel-2 px-2 py-1 font-mono text-[10px] text-ink-dim outline-none focus:border-line-bright"
            >
              {registry.workspaces.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <StatusOrb accent={vaultOk ? "lime" : "rose"} size={8} pulsing={false} />
            <span className="font-mono text-[10px] text-ink-dim">
              {vaultOk === false ? "vault offline" : saveLabel || "Goals.md"}
            </span>
          </div>
        }
      >
        {why && <NotRead what="Your goals" why={why} again={() => setAgain((n) => n + 1)} />}
        {/* add goal */}
        <div className="border-b border-line px-4 py-3">
          <div
            className="flex items-center gap-1.5 rounded-2xl border border-line bg-panel-2 p-1.5 transition-colors focus-within:border-line-bright"
            style={mic.listening ? { borderColor: "rgba(251,113,133,0.4)" } : undefined}
          >
            <input
              ref={inputRef}
              value={mic.listening && mic.interim ? `${draft ? draft + " " : ""}${mic.interim}` : draft}
              onChange={(e) => setDraft(e.target.value)}
              readOnly={mic.listening && Boolean(mic.interim)}
              maxLength={GOAL_MAX}
              onKeyDown={(e) => {
                if (e.key === "Enter") addTask(draft);
              }}
              placeholder={mic.listening ? "Listening…" : "Add a goal… (Enter to save)"}
              aria-label="New goal"
              className="h-10 min-w-0 flex-1 bg-transparent px-3 text-[13.5px] text-ink outline-none placeholder:text-ink-faint"
            />
            <MicButton onFinal={(t) => setDraft((prev) => (prev ? `${prev.replace(/\s+$/, "")} ${t}` : t))} onState={setMic} />
            <motion.button
              whileTap={{ scale: 0.9 }}
              onClick={() => addTask(draft)}
              disabled={!draft.trim() || !loaded}
              aria-label="Add goal"
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-gradient-to-br from-cyan-600 to-neon-cyan text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-30"
            >
              <IconPlus width={16} height={16} />
            </motion.button>
          </div>
        </div>

        {/* how far along: a line here, a ring beside it on a wide screen */}
        {tasks.length > 0 && (
          <p className="flex items-center gap-3 px-5 pt-3 text-[12px] text-ink-dim xl:hidden">
            {doneCount} of {tasks.length} done
            <span aria-hidden className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel-2">
              <i className="block h-full rounded-full bg-neon-lime transition-[width]" style={{ width: `${frac * 100}%` }} />
            </span>
          </p>
        )}

        {/* task list */}
        <div className="px-3 py-3 xl:min-h-80">
          {loaded && tasks.length === 0 && (
            <div className="py-8">
              <EmptyState accent="lime" title="No goals set" hint="Type or dictate one above — it lands in your Obsidian vault as a checkbox task." />
            </div>
          )}
          <ul className="flex flex-col gap-1">
            <AnimatePresence initial={false}>
              {tasks.map((t, i) => (
                <motion.li
                  key={`${i}-${t.text}`}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={{ duration: 0.2 }}
                  className="group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[0.03]"
                >
                  <button
                    role="checkbox"
                    aria-checked={t.done}
                    aria-label={t.text}
                    onClick={() => toggle(i)}
                    className={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-all ${
                      t.done
                        ? "border-neon-lime bg-neon-lime text-black"
                        : "border-line-bright bg-transparent hover:border-neon-lime/60"
                    }`}
                  >
                    {t.done && <IconCheck width={13} height={13} />}
                  </button>
                  <span
                    className={`min-w-0 flex-1 break-words py-1 text-[13.5px] leading-6 transition-all ${
                      t.done ? "text-ink-faint line-through" : "text-ink"
                    }`}
                  >
                    {t.text}
                  </span>
                  <RemoveButton what={`the goal “${t.text}”`} onRemove={() => remove(i)} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </div>
        <div className="border-t border-line px-5 py-1.5">
          <HowItWorks>
            <p>Each goal is a line with a checkbox in your vault&apos;s note Goals.md, one note for each workspace. Change them here or in Obsidian: both keep up. An agent can add one too: tell it “add a goal to …”.</p>
          </HowItWorks>
        </div>
      </Panel>

      <div className="hidden xl:block">
        <Panel title="Progress" delay={0.05}>
          <div className="flex flex-col items-center gap-3 p-5">
            <RingDial frac={frac} accent={frac >= 1 && tasks.length > 0 ? "lime" : "cyan"} size={150} stroke={9}>
              <span className="font-mono text-2xl font-bold text-ink">
                <NumberTicker value={frac * 100} decimals={0} suffix="%" />
              </span>
              <span className="font-mono text-[10px] text-ink-faint">
                {doneCount}/{tasks.length}
              </span>
            </RingDial>
            <p className="text-center text-[12px] text-ink-dim">{tasks.length === 0 ? "Nothing set yet" : frac >= 1 ? "All done" : `${tasks.length - doneCount} to go`}</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
