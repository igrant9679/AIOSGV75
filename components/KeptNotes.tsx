"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { resumeNotes, unsentNotes, watchUnsent, type Unsent } from "@/lib/keptNotes";
import "@/lib/noteKinds";
import { pageNet } from "@/lib/pageNet";

const NONE: Unsent[] = [];
const BOX = "mb-4 rounded-xl border border-line bg-panel px-4 py-3 text-[13px] leading-relaxed text-ink";
const BUTTON = "rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink hover:border-ink-dim";

/** Words that won't be taken however often they are sent: whoever wrote them takes them somewhere else, or gives them up. */
function Refused({ note }: { note: Unsent }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const words = note.text;
  const copy = () =>
    navigator.clipboard.writeText(words).then(
      () => setCopied(words),
      () => setShown(true), // this browser doesn't let a page copy: then they stand here
    );
  return (
    <div role="status" className={BOX}>
      <p>
        Not saved: what you wrote in {note.what}. {note.why} It is still in this browser.
      </p>
      {shown && <textarea readOnly rows={6} value={words} aria-label={`What you wrote in ${note.what}`} className="mt-2 w-full rounded-lg border border-line bg-transparent p-2 text-[13px]" />}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={BUTTON} onClick={() => void copy()}>
          {copied === words ? "Copied" : "Copy"}
        </button>
        <button type="button" className={BUTTON} onClick={() => window.confirm(`Throw away what you wrote in ${note.what}? ${copied === words ? "You copied it before." : "It isn't saved anywhere else."}`) && note.drop()}>
          Throw away
        </button>
      </div>
    </div>
  );
}

/**
 * Rules 319 and 320: which network this page belongs to, and the words an earlier page couldn't save any more. Says when words are
 * refused, and when others can't be saved and the page they were typed on isn't open any more.
 */
export default function KeptNotes() {
  const unsent = useSyncExternalStore(watchUnsent, unsentNotes, () => NONE);
  useEffect(() => {
    let timer = 0;
    let gone = false;
    void pageNet().then(() => {
      if (gone) return;
      resumeNotes();
      timer = window.setInterval(resumeNotes, 100_000);
    });
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, []);
  const waiting = [...new Set(unsent.filter((u) => !u.why).map((u) => u.what))];
  const which = waiting.length > 1 ? `${waiting.slice(0, -1).join(", ")} and ${waiting[waiting.length - 1]}` : waiting[0];
  return (
    <>
      {unsent.map((u) => u.why && <Refused key={u.id} note={u} />)}
      {which && (
        <p role="status" className={BOX}>
          Not saved yet: what you wrote in {which}. It is kept in this browser, and Daedalus tries again by itself.
        </p>
      )}
    </>
  );
}
