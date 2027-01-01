"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { findFolders, folderChoices, folderNamed, folderNote, type FolderBox, type FolderPlace } from "@/lib/mailFolderRules";

/**
 * Rule 253: a mail folder, picked from all there are. The field used to be a text box with the browser's own suggestions:
 * no arrow, and with a name typed it hid every folder that didn't match, so it looked as if there were none. Opened, this
 * shows the whole list; typing narrows it; a name that isn't in it is said to be a new folder.
 */

type Post = (body: unknown) => Promise<Record<string, unknown>>;
export type FolderLists = { boxes: FolderBox[]; extra: string[]; loading: boolean; error: string | null; again: () => void };

const boxOf = (x: unknown): FolderBox[] => (Array.isArray(x) ? (x as FolderBox[]).filter((b) => b && typeof b.id === "string" && Array.isArray(b.folders)) : []);

/** Every mailbox's folders, read when something on the page first needs them. */
export function useMailFolders(post: Post, wanted: boolean): FolderLists {
  const [got, setGot] = useState<{ boxes: FolderBox[]; extra: string[] } | null>(null);
  // wanted from the start: on its way already, not "no folders"
  const [loading, setLoading] = useState(wanted);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  const read = useCallback(
    async (fresh: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const j = await post({ action: "folders", ...(fresh ? { fresh: true } : {}) });
        const all = Array.isArray(j.folders) ? (j.folders as string[]) : [];
        // the machine that reads the mail may still run the version before this: one list, whoever's they are
        const boxes = Array.isArray(j.boxes) ? boxOf(j.boxes) : all.length ? [{ id: "", label: "", folders: all }] : [];
        setGot({ boxes, extra: Array.isArray(j.extra) ? (j.extra as string[]) : [] });
        const errors = Array.isArray(j.errors) ? (j.errors as string[]) : [];
        if (errors.length) setError(`Not every mailbox's folders could be read. ${errors.join("; ")}`);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [post],
  );
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    void read(false);
  }, [wanted, read]);
  return { boxes: got?.boxes ?? [], extra: got?.extra ?? [], loading, error, again: () => void read(true) };
}

export default function FolderPicker(p: {
  value: string;
  onChange: (v: string) => void;
  /** a folder was picked, or the field was left */
  onDone?: (v: string) => void;
  place: FolderPlace;
  /** the mailboxes it is for (none = all) */
  accounts?: string[];
  lists: FolderLists;
  placeholder?: string;
  /** the list is why it was opened: shown at once */
  startOpen?: boolean;
  /** no word about folders that are still to be made: the page says so already */
  quiet?: boolean;
  /** offered when the typed name is a folder on the other side of the inbox */
  onSwitch?: () => void;
}) {
  const { value, place, lists } = p;
  const [open, setOpen] = useState(!!p.startOpen);
  /** what narrows the list: only what was typed since it was opened, never the name that stood there already */
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  // an older machine gives one list without mailbox ids: then there is nothing to choose by
  const accounts = useMemo(() => (lists.boxes.some((b) => p.accounts?.includes(b.id)) ? p.accounts : undefined), [lists.boxes, p.accounts]);
  const all = useMemo(() => folderChoices(lists.boxes, lists.extra, { place, accounts }), [lists.boxes, lists.extra, place, accounts]);
  const shown = useMemo(() => findFolders(all, typed), [all, typed]);
  const covered = lists.boxes.filter((b) => !accounts?.length || accounts.includes(b.id));
  const odd = covered.flatMap((b) => b.odd ?? []).filter((n) => place === "any" || n.startsWith("Inbox/") === (place === "in"));
  const ready = lists.boxes.length > 0;
  const across = ready && place !== "any" && !!value.trim() && !folderNamed(all, value, place) && !!folderNamed(folderChoices(lists.boxes, [], { place: place === "in" ? "out" : "in", accounts }), value, place === "in" ? "out" : "in");
  const note = ready && !open && !p.quiet ? folderNote(all, value, { place, asked: covered.map((b) => b.label) }) : "";

  const show = () => {
    setTyped("");
    setOpen(true);
    const now = folderNamed(all, value, place);
    setAt(now ? all.indexOf(now) : -1);
  };
  const close = () => (setOpen(false), setTyped(""), setAt(-1));
  const take = (path: string) => {
    p.onChange(path);
    p.onDone?.(path);
    close();
  };
  // what is chosen (by the keys, or because it stands in the field) is scrolled into the list's own view
  useEffect(() => {
    if (!open || at < 0) return;
    const li = list.current?.children[at] as HTMLElement | undefined;
    if (li && list.current) list.current.scrollTop = Math.max(0, li.offsetTop - list.current.clientHeight / 2);
  }, [open, at]);

  return (
    <div
      ref={box}
      className="flex w-full min-w-0 max-w-md flex-col gap-1"
      onBlur={(e) => {
        if (box.current?.contains(e.relatedTarget as Node | null)) return;
        if (open) close();
        p.onDone?.(value);
      }}
    >
      <div className="flex rounded-md border border-line">
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined}
          aria-label="Folder"
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-[13px] text-ink outline-none"
          placeholder={p.placeholder}
          value={value}
          onClick={() => !open && show()}
          onChange={(e) => {
            p.onChange(e.target.value);
            setTyped(e.target.value);
            setOpen(true);
            setAt(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) return show();
              if (shown.length) setAt((n) => (e.key === "ArrowDown" ? (n + 1) % shown.length : n <= 0 ? shown.length - 1 : n - 1));
            } else if (e.key === "Enter" && open) {
              e.preventDefault();
              if (shown[at]) take(shown[at].path);
              else take(value);
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              close();
            }
          }}
        />
        <button type="button" aria-label={open ? "Close the list of folders" : "Show all folders"} title={open ? "Close the list" : "Show all folders"} className="cursor-pointer px-3 text-[12px] text-ink-dim hover:text-ink" onClick={() => (open ? close() : show())}>
          {open ? "▴" : "▾"}
        </button>
      </div>

      {open && (
        <div className="flex flex-col rounded-md border border-line" onMouseDown={(e) => e.preventDefault()}>
          {!ready && lists.loading ? (
            <p className="px-3 py-2 text-[12px] text-ink-dim">Reading your folders…</p>
          ) : (
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Your folders" className="relative max-h-72 overflow-y-auto overscroll-contain py-1">
              {shown.map((f, i) => (
                <li
                  key={f.path}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === at}
                  onClick={() => take(f.path)}
                  className="flex cursor-pointer items-baseline gap-3 px-3 py-1.5 text-[13px] text-ink hover:bg-[color-mix(in_srgb,var(--color-ink)_8%,transparent)]"
                  style={{ paddingLeft: typed.trim() || place === "any" ? undefined : `${0.75 + f.depth * 1.1}rem`, background: i === at ? "color-mix(in srgb, var(--page-accent) 18%, transparent)" : undefined }}
                >
                  <span className="min-w-0 flex-1 break-words">{typed.trim() || place === "any" ? f.path : f.name}</span>
                  {f.only && <span className="max-w-[45%] shrink-0 text-right text-[11px] text-ink-faint" title={f.only.length ? "Only these mailboxes have it" : "Made the first time an email goes there"}>{f.only.length ? f.only.join(", ") : "not made yet"}</span>}
                </li>
              ))}
              {!shown.length && <li className="px-3 py-1.5 text-[12px] text-ink-dim">{typed.trim() ? `No folder has “${typed.trim()}” in its name.` : place === "in" ? "No folders inside the Inbox yet." : "No folders yet."}</li>}
              {!!typed.trim() && !folderNamed(all, typed, place) && (
                <li role="option" aria-selected={false} onClick={() => take(typed.trim())} className="cursor-pointer border-t border-line px-3 py-1.5 text-[13px] text-ink hover:bg-[color-mix(in_srgb,var(--color-ink)_8%,transparent)]">
                  {`+ New folder “${typed.trim()}”`}
                </li>
              )}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-3 py-1.5 text-[11px] text-ink-faint">
            {ready && <span>{typed.trim() ? `${shown.length} of ${all.length} folders` : `${all.length} folder${all.length === 1 ? "" : "s"}`}</span>}
            <button type="button" disabled={lists.loading} className="cursor-pointer underline hover:text-ink disabled:cursor-default disabled:no-underline" onClick={lists.again}>
              {lists.loading ? "Reading…" : "Read them again"}
            </button>
          </div>
          {odd.length > 0 && <p className="border-t border-line px-3 py-1.5 text-[11px] text-ink-faint">{`${odd.length} more can't be used, because of a sign in the name (such as / * % "): ${odd.slice(0, 3).join(", ")}${odd.length > 3 ? "…" : ""}. Rename ${odd.length === 1 ? "it" : "them"} in your mailbox to pick ${odd.length === 1 ? "it" : "them"} here.`}</p>}
        </div>
      )}
      {lists.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{lists.error}</p>}
      {across ? (
        <p className="text-[12px] text-ink-dim">
          {`You have “${value.trim()}” ${place === "in" ? "beside" : "inside"} the Inbox.`}{" "}
          {p.onSwitch && (
            <button type="button" className="cursor-pointer underline hover:text-ink" onClick={p.onSwitch}>
              Use that one
            </button>
          )}
        </p>
      ) : (
        note && <p className="text-[12px] text-ink-dim">{note}</p>
      )}
    </div>
  );
}
