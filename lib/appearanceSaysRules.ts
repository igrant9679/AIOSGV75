import type { Appearance, AppearanceKey, AppearanceOption, ThemeChoice } from "./appearance";
import { counted } from "./countWords";
import { agoWords, few, type Says } from "./fleetSaysRules";
import type { CustomLook, LookMenu } from "./lookCustom";

/**
 * Rule 357: what each part of Appearance says while it is folded: how it is set now. The page was 12,100 pixels on a phone, every choice of every part
 * one below the other, and what was chosen was found by reading them all. Nothing here is ever amber: a look is never wrong. Pure, tested by
 * scripts/test-appearance-says.mjs.
 */
const THEMES: Record<ThemeChoice, string> = { dark: "Dark", light: "Light", system: "Light or dark as the system is" };

/** what of each part is worth the line; the rest is counted when it isn't the usual */
const TOLD: Record<AppearanceOption["group"], AppearanceKey[]> = {
  Look: ["palette", "graphics"],
  Type: ["font", "scale"],
  Layout: ["sidebarSide", "density", "width"],
  Behavior: ["motion", "startPage"],
};
const SAY: Partial<Record<AppearanceKey, (label: string) => string>> = {
  graphics: (l) => `${l.toLowerCase()} graphics`,
  sidebarSide: (l) => `Menu ${l === "Top" ? "at the top" : `on the ${l.toLowerCase()}`}`,
  density: (l) => l.toLowerCase(),
  width: (l) => l.toLowerCase(),
  motion: (l) => (l === "Full" ? "Animations on" : l === "None" ? "No animations" : "Few animations"),
  startPage: (l) => `opens on ${l}`,
};

export function optionsSay(group: AppearanceOption["group"], options: AppearanceOption[], now: Appearance, usual: Appearance, theme: ThemeChoice): Says {
  const own = options.filter((o) => o.group === group);
  const told = TOLD[group].flatMap((key) => {
    const label = own.find((o) => o.key === key)?.choices.find((c) => c.value === now[key])?.label;
    return label ? [SAY[key]?.(label) ?? label] : [];
  });
  const other = own.filter((o) => !TOLD[group].includes(o.key) && now[o.key] !== usual[o.key]).length;
  return { text: [...(group === "Look" ? [THEMES[theme]] : []), ...told, ...(other ? [`${other} more changed`] : [])].join(" · ") };
}

export function colorsSay(look: CustomLook): Says {
  const n = (t: "dark" | "light") => Object.keys(look.colors?.[t] ?? {}).length;
  const parts = (["dark", "light"] as const).filter((t) => n(t)).map((t) => `${n(t)} in the ${t} theme`);
  return { text: parts.length ? `Your own: ${parts.join(", ")}` : "None of your own" };
}

export function sizesSay(look: CustomLook): Says {
  const fonts = [...new Set([look.fontUi, look.fontHeading, look.fontMono].filter((f): f is string => !!f).map((f) => f.split(",")[0].replace(/["']/g, "").trim()))];
  const parts = [
    ...(fonts.length ? [few(fonts)] : []),
    ...(look.zoom !== undefined ? [`size ${look.zoom}%`] : []),
    ...(look.radius !== undefined ? [`corners ${look.radius}px`] : []),
    ...(look.panelOpacity !== undefined ? [`panels ${look.panelOpacity}%`] : []),
    ...(look.sidebarWidth !== undefined ? [`menu ${look.sidebarWidth}px`] : []),
  ];
  return { text: parts.join(" · ") || "As the preset has them" };
}

export function backgroundSays(look: CustomLook): Says {
  const kind = look.background?.kind ?? "default";
  return { text: { default: "As the preset has it", none: "Plain", color: "A color of your own", gradient: "A gradient of your own", image: "Your picture" }[kind] };
}

export function menuSays(menu: LookMenu | undefined): Says {
  const named = Object.keys(menu?.labels ?? {}).length + Object.keys(menu?.groupLabels ?? {}).length;
  const moved = Object.keys(menu?.order ?? {}).length > 0 || (menu?.groupOrder?.length ?? 0) > 0;
  const parts = [
    ...(menu?.hidden?.length ? [`${counted(menu.hidden.length, "page")} hidden`] : []),
    ...(named ? [`${named} renamed`] : []),
    ...(moved ? ["in your own order"] : []),
    ...(menu?.hideSub || menu?.hideHost ? ["with less on it"] : []),
  ];
  return { text: parts.join(" · ") || "As it comes" };
}

export const savedSay = (names: string[]): Says => ({ text: names.length ? few(names) : "None yet" });

/** `meta`: undefined while nobody has answered yet */
export function fleetLookSays(meta: { at: number; by: string; name?: string } | null | undefined, follow: boolean, now: number): Says {
  if (meta === undefined) return { text: "Looking…" };
  if (!meta) return { text: "No look is shared: every browser has its own" };
  return { text: `${meta.name ? `“${meta.name}”` : "One look"} from ${meta.by}, ${agoWords(meta.at, now)}${follow ? "" : " · this browser keeps its own"}` };
}
