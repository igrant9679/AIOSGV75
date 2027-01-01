"use client";

import { createContext, useContext, useMemo } from "react";
import type { HubSnapshot } from "@/lib/activity";
import { namesPicture, rawHref } from "@/lib/clipRules";
import { fileAt, fileHref, lineWords, type FileAt } from "@/lib/fileLinkRules";
import { ofNet } from "@/lib/pageNet";

/**
 * Rule 364: whose words these are, for the files they name. Around a session's conversation (or a run's result) it says which folder on which
 * machine is meant; components/Markdown.tsx asks it about every link that is no web address. Without it such a link stays plain text.
 */
export interface FileLink {
  href: string;
  /** what pointing at it says */
  title: string;
  /** a picture: where the browser gets it from (rule 366) */
  picture?: string;
  /** in the Workbench itself it opens beside the conversation */
  open?: () => void;
}
export type FileLinks = (href: string) => FileLink | null;

const Here = createContext<FileLinks | null>(null);
export const FilesOf = Here.Provider;
export const useFileLinks = (): FileLinks | null => useContext(Here);

/** `onFile`: the page shows the file itself (the Workbench). Null where that machine lets no other one in. */
export function useFilesOf(hub: HubSnapshot | null, s: { host: string; cwd: string; folder?: string; key?: string }, onFile?: (a: FileAt) => void): FileLinks | null {
  const { host, cwd, folder, key } = s;
  const m = hub && host !== hub.host ? hub.machines.find((x) => x.host === host) : undefined;
  const closed = Boolean(m && (m.acceptsReplies ?? "off") === "off");
  const label = m?.label;
  // the other folders sessions of that machine work in: the same text while nothing changed, so the rows aren't drawn again at every look
  const folders = useMemo(() => [...new Set((hub?.sessions ?? []).filter((x) => x.host === host).flatMap((x) => [x.cwd, x.folder ?? ""]))].filter(Boolean).sort().join("\n"), [hub, host]);
  return useMemo(() => {
    if (closed) return null;
    const places = folders.split("\n");
    return (href) => {
      const a = fileAt(href, { host, cwd, folder, places });
      if (!a) return null;
      return { href: fileHref(a, key ? { key, cwd } : undefined), title: `Open ${a.file}${a.line ? `, line ${lineWords(a)},` : ""} in the Workbench${label ? ` (${label})` : ""}`, ...(namesPicture(a.file) ? { picture: ofNet(rawHref({ host, folder: a.folder, path: a.file })) } : {}), ...(onFile ? { open: () => onFile(a) } : {}) };
    };
  }, [closed, folders, host, cwd, folder, key, label, onFile]);
}
