"use client";

import { useEffect } from "react";
import { resumeNotes } from "@/lib/keptNotes";
import "@/lib/noteKinds";
import { pageNet } from "@/lib/pageNet";

/** Rules 319 and 320: which network this page belongs to, and the words an earlier page couldn't save any more. Draws nothing. */
export default function KeptNotes() {
  useEffect(() => {
    let timer = 0;
    let gone = false;
    void pageNet().then(() => {
      if (gone) return;
      resumeNotes();
      timer = window.setInterval(resumeNotes, 100_000);
    });
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
