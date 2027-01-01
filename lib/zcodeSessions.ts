import fs from "fs";
import os from "os";
import path from "path";
import type { DirectSession } from "./directRules";
import { zcodeSession, type ZMessage, type ZPart, type ZRow } from "./zcodeRules";

/**
 * ZCode's own conversations on this machine (rule 361). ZCode is Z.ai's app for GLM; it keeps everything in one database
 * (~/.zcode/cli/db/db.sqlite), which is asked, read-only, like Hermes's (lib/hermesSessions.ts). Its other tables (accounts,
 * sign-ins, settings) are never read.
 */
type Row = Record<string, unknown>;
interface Db {
  prepare(sql: string): { all(...params: unknown[]): Row[] };
  close(): void;
}
export const zcodeFile = (): string => path.join(os.homedir(), ".zcode", "cli", "db", "db.sqlite");

function openDb(): Db | null {
  const file = zcodeFile();
  if (!fs.existsSync(file)) return null;
  try {
    const get = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
    const mod = get?.("node:sqlite") as { DatabaseSync: new (file: string, opts: { readOnly: boolean }) => Db } | undefined;
    return mod ? new mod.DatabaseSync(file, { readOnly: true }) : null;
  } catch {
    return null; // being changed by an update of the app, or not a database we understand
  }
}
const ask = <T>(fn: (db: Db) => T, none: T): T => {
  const db = openDb();
  if (!db) return none;
  try {
    return fn(db);
  } catch {
    return none; // another version's tables
  } finally {
    db.close();
  }
};
/** tables differ between versions: a sign that a message or a part comes after another */
const order = (db: Db, table: string): string => {
  const has = new Set(db.prepare(`pragma table_info(${table})`).all().map((r) => String(r.name)));
  return ["sequence", "time_created", "id"].filter((c) => has.has(c)).join(", ") || "rowid";
};

function one(db: Db, row: ZRow, clean: (text: string) => string): DirectSession | null {
  const messages = db.prepare(`select id, time_created, time_updated, data from message where session_id = ? order by ${order(db, "message")}`).all(row.id) as unknown as ZMessage[];
  const parts = db.prepare(`select message_id, data from part where session_id = ? order by ${order(db, "part")}`).all(row.id) as unknown as ZPart[];
  return zcodeSession(row, messages, parts, clean);
}

const kept = new Map<string, { sig: string; session: DirectSession | null }>();
let last: { sig: string; all: DirectSession[] } | undefined;
const sigOf = (f: string): string => {
  try {
    const s = fs.statSync(f);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return "";
  }
};

/** Every conversation the owner began, without its words (`entries` is empty): those are read by `readZcode`. */
export function zcodeSessions(clean: (text: string) => string): DirectSession[] {
  const file = zcodeFile();
  const sig = `${sigOf(file)}|${sigOf(`${file}-wal`)}`;
  if (sig === "|") return [];
  if (last?.sig === sig) return last.all;
  const all = ask((db) => {
    const count = new Map(db.prepare("select session_id as id, count(*) as n, max(time_updated) as at from message group by session_id").all().map((r) => [String(r.id), `${r.n}:${r.at}`]));
    const steps = new Map(db.prepare("select session_id as id, count(*) as n, max(time_updated) as at from part group by session_id").all().map((r) => [String(r.id), `${r.n}:${r.at}`]));
    const rows = db.prepare("select id, directory, title, time_created, time_updated from session where parent_id is null or parent_id = '' order by time_updated desc limit 2000").all() as unknown as ZRow[];
    const out: DirectSession[] = [];
    for (const row of rows) {
      if (!count.has(row.id)) continue;
      const is = `${row.title}|${row.directory}|${count.get(row.id)}|${steps.get(row.id)}`;
      let k = kept.get(row.id);
      if (k?.sig !== is) {
        const s = one(db, row, clean);
        k = { sig: is, session: s && { ...s, entries: [] } };
        kept.set(row.id, k);
      }
      if (k.session) out.push(k.session);
    }
    return out;
  }, null as DirectSession[] | null);
  if (!all) return last?.all ?? [];
  last = { sig, all };
  return all;
}

/** One conversation with its words. */
export function readZcode(id: string, clean: (text: string) => string): DirectSession | null {
  return ask((db) => {
    const row = db.prepare("select id, directory, title, time_created, time_updated from session where id = ?").all(id)[0] as unknown as ZRow | undefined;
    return row ? one(db, row, clean) : null;
  }, null);
}
