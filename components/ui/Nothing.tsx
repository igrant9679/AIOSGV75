import type { ReactNode } from "react";
import type { Glyph as G } from "@/lib/glyphRules";
import Glyph from "./Glyph";
import Labyrinth from "./Labyrinth";

/**
 * Rule 329: a place with nothing in it. In the vivid look its picture stands in a small labyrinth above the words; in the
 * calm one the words stand alone, in the dress (`className`) they had. Only for what was asked and came back empty.
 */
export default function Nothing({ of, seed, className = "", children }: { of: G; seed: string; className?: string; children: ReactNode }) {
  return (
    <div className="nothing" data-tint={of.hue}>
      <span aria-hidden className="vivid-only nothing-pic">
        <Labyrinth seed={seed} rings={5} way={false} />
        <Glyph of={of} size="lg" />
      </span>
      <p className={className}>{children}</p>
    </div>
  );
}
