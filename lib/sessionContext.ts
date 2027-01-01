import os from "os";
import { buildContext, projectRows, tooGeneral, type CtxRow } from "./sessionContextRules";
import type { StartProgram } from "./startMemoryRules";

/**
 * Rule 139: the memory a new Claude Code session on this machine is given at its start (the SessionStart hook,
 * scripts/mc-hook.mjs "context"). Read from the fleet's session record and project pages in the vault; nothing
 * is written, no model is asked. Off with Fleet → Session notes → "Tell new sessions" (`startContext`). `program`: it was started in
 * Codex, Gemini CLI or ZCode, which has a switch of its own there (rule 362).
 */
export async function sessionContext(cwd: string, sessionId?: string, program?: StartProgram): Promise<{ text: string | null; project: string | null; sessions: number; why?: string }> {
  const { readNotesSettings, readAllIndexes } = await import("./sessionIndex");
  const told = readNotesSettings();
  if (program ? !told.startContextOthers : !told.startContext) return { text: null, project: null, sessions: 0, why: "switched off (Fleet → Session notes)" };
  if (!cwd || tooGeneral(cwd, os.homedir())) return { text: null, project: null, sessions: 0, why: "the folder is too general to stand for one project" };
  const rows: CtxRow[] = [];
  for (const idx of await readAllIndexes()) {
    for (const r of Object.values(idx.rows)) {
      if (r.goneAt && !r.note) continue;
      rows.push({ key: r.key, id: r.id, title: r.title, project: r.project, folder: r.folder, updatedAt: r.updatedAt, userTurns: r.userTurns, origin: r.origin, viaJob: r.viaJob, note: r.note, machine: idx.label || idx.host });
    }
  }
  const { project, rows: mine } = projectRows(rows, cwd, sessionId);
  const page = project ? await (await import("./projectPages")).readProjectPage(project).catch(() => null) : null;
  return { text: buildContext({ cwd, project, rows: mine, page, ask: !program }), project, sessions: mine.length };
}
