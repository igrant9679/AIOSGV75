"use client";

import { useEffect, useRef, useState } from "react";
import { cleanPointed, LABEL_MAX, AROUND_MAX, pointQuestion, type Pointed, type PointedKind } from "@/lib/pointRules";

/**
 * Rule 303: point at anything on the page and Help says what it means. A clear sheet lies over the page while it is on, so
 * the tap presses nothing under it. What was typed into a field is never read.
 */
const START_EVENT = "mc-point-start";
export const startPointing = (): void => void window.dispatchEvent(new CustomEvent(START_EVENT));

const CONTROL = "button,[role=button],[role=tab],[role=switch],[role=checkbox],a[href],input,select,textarea,label,summary";
const words = (e: Element | null | undefined): string => ((e as HTMLElement | null)?.innerText ?? "").trim();
const flat = (e: Element | null | undefined): string => words(e).replace(/\s+/g, " ");

/** the name of a field or a switch: its label, else what it calls itself */
function nameOf(e: HTMLElement): string {
  const labels = (e as HTMLInputElement).labels;
  const by = e.getAttribute("aria-labelledby");
  const own = labels?.length ? flat(labels[0]) : by ? flat(document.getElementById(by)) : "";
  return own || e.getAttribute("aria-label") || e.getAttribute("title") || e.getAttribute("placeholder") || "";
}

const away = (r: DOMRect, x: number, y: number): number => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
/** a finger isn't exact; further than this from any words is an empty place */
const NEAR = 40;

/** in a box with many words, the piece nearest to the finger */
function nearest(box: Element, x: number, y: number): Element {
  let e = box;
  for (let i = 0; i < 12 && flat(e).length > LABEL_MAX; i++) {
    let best: Element | null = null;
    let far = Infinity;
    for (const c of e.children) {
      if (!flat(c)) continue;
      const d = away(c.getBoundingClientRect(), x, y);
      if (d < far) [best, far] = [c, d];
    }
    if (!best) break;
    e = best;
  }
  return e;
}

/** What lies there, and the words round it. */
function look(under: HTMLElement, x: number, y: number): { on: Element; what: Pointed } | null {
  let on: Element = under;
  let kind: PointedKind = "text";
  let label = "";
  const c = under.closest<HTMLElement>(CONTROL);
  const field = c?.tagName === "LABEL" ? ((c as HTMLLabelElement).control as HTMLElement | null) : c;
  if (field && /^(?:INPUT|SELECT|TEXTAREA)$/.test(field.tagName)) {
    const type = (field as HTMLInputElement).type;
    kind = /^(?:checkbox|radio)$/.test(type) ? "switch" : /^(?:button|submit|reset)$/.test(type) ? "button" : "field";
    on = c!;
    label = nameOf(field) || (kind === "button" ? (field as HTMLInputElement).value : "");
  } else if (c && flat(c).length <= LABEL_MAX) {
    on = c;
    const role = c.getAttribute("role");
    kind = role === "switch" || role === "checkbox" ? "switch" : c.tagName === "A" ? "link" : c.tagName === "LABEL" ? "text" : "button";
    label = flat(c) || c.getAttribute("aria-label") || c.getAttribute("title") || "";
    // a button that is only a sign ("✕") is known by its name
    if (!/[\p{L}\p{N}]{2}/u.test(label)) label = c.getAttribute("aria-label") || c.getAttribute("title") || label;
  }
  if (!label) {
    while (!flat(on) && on.parentElement && on !== document.body) on = on.parentElement;
    on = nearest(on, x, y);
    if (away(on.getBoundingClientRect(), x, y) > NEAR) return null;
    // a word in bold belongs to its sentence
    while (on.parentElement && getComputedStyle(on).display === "inline" && flat(on.parentElement).length <= LABEL_MAX * 2) on = on.parentElement;
    label = flat(on);
  }
  let box: Element = on;
  while (box.parentElement && !/^(?:MAIN|BODY)$/.test(box.parentElement.tagName) && words(box.parentElement).length <= AROUND_MAX) box = box.parentElement;
  let heading = "";
  for (let e: Element | null = on; e && !heading && !/^(?:MAIN|BODY)$/.test(e.tagName); e = e.parentElement) heading = flat(e.querySelector("h1,h2,h3,h4,.panel-title"));
  const what = cleanPointed({ kind, label, heading, around: words(box) });
  return what && { on, what };
}

export default function PointAt({ onPick }: { onPick: (question: string, about: Pointed) => void }) {
  const [on, setOn] = useState(false);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [none, setNone] = useState(false);
  const picked = useRef(false);

  useEffect(() => {
    const start = () => {
      picked.current = false;
      setBox(null);
      setNone(false);
      setOn(true);
    };
    window.addEventListener(START_EVENT, start);
    return () => window.removeEventListener(START_EVENT, start);
  }, []);

  const show = (e: Element) => {
    const r = e.getBoundingClientRect();
    setBox({ x: r.left - 4, y: r.top - 4, w: r.width + 8, h: r.height + 8 });
  };
  const at = (x: number, y: number) => {
    const under = document.elementsFromPoint(x, y).find((e) => !e.closest("[data-point-ui]")) as HTMLElement | undefined;
    return under && !/^(?:HTML|BODY)$/.test(under.tagName) ? look(under, x, y) : null;
  };
  const pick = (f: ReturnType<typeof at>) => {
    if (picked.current) return;
    if (!f) return setNone(true);
    picked.current = true;
    show(f.on);
    // on a phone nothing was marked before the tap: a moment to see what was taken
    setTimeout(() => {
      setOn(false);
      onPick(pointQuestion(f.what), f.what);
    }, 260);
  };

  useEffect(() => {
    if (!on) return;
    const here = () => {
      const a = document.activeElement as HTMLElement | null;
      return a && a !== document.body && !a.closest("[data-point-ui]") ? a : null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        return setOn(false);
      }
      const a = here();
      if ((e.key !== "Enter" && e.key !== " ") || !a) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const r = a.getBoundingClientRect();
      pick(look(a, r.left + r.width / 2, r.top + r.height / 2));
    };
    const focus = () => here() && show(here()!);
    const move = () => !picked.current && setBox(null);
    window.addEventListener("keydown", key, true);
    window.addEventListener("focusin", focus);
    window.addEventListener("scroll", move, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("focusin", focus);
      window.removeEventListener("scroll", move, true);
    };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!on) return null;
  return (
    <div data-point-ui>
      <div
        className="point-sheet"
        onPointerMove={(e) => {
          if (picked.current || e.pointerType !== "mouse") return;
          const f = at(e.clientX, e.clientY);
          if (f) show(f.on);
          else setBox(null);
        }}
        onClick={(e) => pick(at(e.clientX, e.clientY))}
      />
      {box && <div className="point-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      <div className="point-say" role="status">
        <span>{none ? "Nothing is written there. Tap a word, a button or a field." : "Tap what you want explained. Nothing is pressed."}</span>
        <button type="button" onClick={() => setOn(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
