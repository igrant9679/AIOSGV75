"use client";

import { useCallback, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { looker, withHave } from "@/lib/answerPartsRules";

/**
 * Rule 286: look at `api` again and get the whole answer, though only the parts that changed were sent. The same object when
 * nothing did. An error comes back as it is ({ error }) and what the page has stays good for the next look.
 * `more`: what this one look asks besides; "?fresh=1" waits for a list made after the call, so it counts whenever it comes
 * (rule 386). The answer is of the same kind.
 */
export function useParts<V extends object>(api: string, what: string): (more?: string) => Promise<V> {
  const [look] = useState(() => looker<V>());
  return useCallback((more = "") => look((have) => readAnswer(fetch(withHave(`${api}${more}`, have)), what), more !== ""), [look, api, what]);
}
