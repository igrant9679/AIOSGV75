"use client";

import { useLayoutEffect } from "react";
import { applyAppearance, applyTheme, readAppearance, readThemeChoice } from "./useAppearance";
import { applyLook, readLook } from "./useLook";

/**
 * Rule 337: the pages are drawn once, when the version is built, and the boot script (app/layout.tsx) puts the look on <html>
 * before they are seen. When one word of a page differs from what the browser would write, React throws the page away, draws it
 * again and leaves <html> bare: the page stood there in the old dark look. Put back here, before anything is painted.
 */
export function useKeptLook(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme && root.dataset.shell) return;
    applyAppearance(readAppearance());
    applyTheme(readThemeChoice());
    applyLook(readLook());
  }, []);
}
