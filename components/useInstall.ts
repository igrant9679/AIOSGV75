"use client";

import { useSyncExternalStore } from "react";

/**
 * "Install app" (rule 137), where the browser offers it. The browser says so once, soon after the page loads, so whoever
 * asks first keeps the offer for everyone: the button is at the foot of the menu (rule 260), and a phone's menu is drawn
 * only when it is opened. It used to float over the page, on top of whatever stood in the corner.
 */
interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

let offer: InstallEvent | null = null;
let listening = false;
const told = new Set<() => void>();
const say = (e: InstallEvent | null) => {
  offer = e;
  for (const f of told) f();
};

function subscribe(f: () => void) {
  if (!listening) {
    listening = true;
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      say(e as InstallEvent);
    });
    window.addEventListener("appinstalled", () => say(null));
  }
  told.add(f);
  return () => {
    told.delete(f);
  };
}

async function install() {
  const ev = offer;
  if (!ev) return;
  await ev.prompt();
  await ev.userChoice.catch(() => null);
  say(null);
}

export function useInstall(): (() => Promise<void>) | null {
  return useSyncExternalStore(subscribe, () => (offer ? install : null), () => null);
}
