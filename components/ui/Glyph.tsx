import type { ComponentType, ReactNode, SVGProps } from "react";
import type { Glyph as G, GlyphHue, GlyphName } from "@/lib/glyphRules";
import { IconAgent, IconAlert, IconArticle, IconCalendar, IconCard, IconChat, IconCheck, IconChecklist, IconClock, IconEye, IconFlask, IconFolder, IconGlobe, IconHelp, IconImport, IconKey, IconLoop, IconMail, IconMegaphone, IconPeople, IconPulse, IconRocket, IconServer, IconShield, IconSpark, IconTerminal } from "../icons";

const PICTURES: Record<GlyphName, ComponentType<SVGProps<SVGSVGElement>>> = {
  mail: IconMail, question: IconHelp, shield: IconShield, card: IconCard, calendar: IconCalendar, globe: IconGlobe, server: IconServer, key: IconKey, loop: IconLoop, check: IconCheck, alert: IconAlert, chat: IconChat, people: IconPeople, flask: IconFlask, megaphone: IconMegaphone, article: IconArticle, folder: IconFolder, terminal: IconTerminal, list: IconChecklist, eye: IconEye, pulse: IconPulse, spark: IconSpark, robot: IconAgent, clock: IconClock, download: IconImport, rocket: IconRocket,
};

/** the picture alone, without its tile */
export function GlyphPicture({ of }: { of: G }) {
  const Picture = PICTURES[of.icon];
  return <Picture />;
}

/**
 * Rule 329: a tile with a picture in it, at the start of a card or a line. Drawn in the vivid look only; `calm` is what
 * stood there before (an emoji, a dot), and stays there in the calm one. Decoration: the words next to it say the same.
 */
export default function Glyph({ of, size = "md", dot, calm }: { of: G; size?: "sm" | "md" | "lg"; dot?: "amber" | "lime"; calm?: ReactNode }) {
  const Picture = PICTURES[of.icon];
  return (
    <>
      <span aria-hidden className={`vivid-only glyph glyph-${size}`} data-tint={of.hue} data-dot={dot}>
        <Picture />
      </span>
      {calm !== undefined && <span aria-hidden className="calm-only contents">{calm}</span>}
    </>
  );
}

/** the same tile around an emoji somebody chose themselves, or a letter */
export function GlyphOf({ hue, size = "md", children, calm }: { hue: GlyphHue; size?: "sm" | "md" | "lg"; children: ReactNode; calm?: ReactNode }) {
  return (
    <>
      <span aria-hidden className={`vivid-only glyph glyph-${size} glyph-own`} data-tint={hue}>{children}</span>
      {calm !== undefined && <span aria-hidden className="calm-only contents">{calm}</span>}
    </>
  );
}
