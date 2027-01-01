import StatusOrb from "./StatusOrb";

/** On, or not: green, or an empty ring. Red is for what went wrong (rule 359). */
export default function OnOff({ on }: { on: boolean }) {
  return on ? <StatusOrb accent="lime" pulsing={false} size={7} /> : <span aria-hidden className="inline-flex h-[7px] w-[7px] shrink-0 rounded-full border" style={{ borderColor: "var(--color-ink-faint)" }} />;
}
