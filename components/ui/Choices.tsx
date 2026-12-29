"use client";

/**
 * One of a few, side by side, the chosen one filled (rule 260). The Email settings marked it with a "●" in front of one of
 * three buttons that looked alike.
 */
export default function Choices<T extends string>({ label, value, options, onPick, disabled }: { label: string; value: T | null; options: readonly { v: T; l: string; title?: string }[]; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <span className="studio-seg" style={{ display: "inline-flex" }} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} disabled={disabled} title={o.title} onClick={() => value !== o.v && onPick(o.v)}>
          {o.l}
        </button>
      ))}
    </span>
  );
}
