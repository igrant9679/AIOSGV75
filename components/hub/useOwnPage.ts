"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { sessionHref } from "@/lib/sessionAddress";

/** a phone, also held sideways: no room for a conversation inside a list */
const SMALL = "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";

/** Rule 343: on a phone a session of a list opens on its own page. True when it goes there; where there is room it opens in its place. */
export function useOwnPage(): (key: string, prompt?: string) => boolean {
  const router = useRouter();
  return useCallback(
    (key, prompt) => {
      if (!window.matchMedia(SMALL).matches) return false;
      router.push(sessionHref(key, prompt));
      return true;
    },
    [router],
  );
}
