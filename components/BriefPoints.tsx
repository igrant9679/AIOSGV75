"use client";

import Markdown from "./Markdown";
import { ACCENTS } from "@/lib/accents";
import { pointDone, type BriefPart, type PointMarks } from "@/lib/briefPointRules";
import { plainWords } from "@/lib/morningRules";

/** Rule 270: the morning brief as its points, each with a circle to tap; what is done is dimmed, with the reason. */
export default function BriefPoints({ parts, marks, onMark }: { parts: BriefPart[]; marks: PointMarks; onMark: (id: string, done: boolean) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {parts.map((p, i) => {
        if (p.kind === "heading")
          return (
            <p key={i} className={`font-semibold ${i ? "mt-2" : ""}`}>
              {plainWords(p.text)}
            </p>
          );
        if (p.kind === "text") return <Markdown key={i}>{p.text}</Markdown>;
        const done = pointDone(p, parts, marks);
        const m = marks[p.id!];
        return (
          <div key={i} className={`flex items-start gap-1 ${p.parent ? "ml-7" : ""}`}>
            {p.holds ? (
              <span className="w-7 shrink-0 text-center text-ink-faint">{done ? <span style={{ color: ACCENTS.lime.base }}>✓</span> : p.mark}</span>
            ) : (
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                aria-label={`Done: ${plainWords(p.text).slice(0, 80)}`}
                title={done ? "Not done after all" : "Done"}
                onClick={() => onMark(p.id!, !done)}
                className="-my-1 flex h-8 w-7 shrink-0 cursor-pointer items-center justify-center"
              >
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full border text-[10px] leading-none" style={done ? { borderColor: ACCENTS.lime.base, color: ACCENTS.lime.base } : { borderColor: "var(--color-ink-faint)", color: "var(--color-ink-dim)" }}>
                  {done ? "✓" : p.mark === "•" ? "" : p.mark!.replace(".", "")}
                </span>
              </button>
            )}
            <div className="min-w-0 flex-1">
              <div className={done ? "opacity-55" : ""}>
                <Markdown>{p.text}</Markdown>
              </div>
              {done && m?.why && (
                <p className="text-[12px] leading-snug" style={{ color: ACCENTS.lime.base }}>
                  {m.why}
                  <span className="text-ink-faint">{` · seen ${new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</span>
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
