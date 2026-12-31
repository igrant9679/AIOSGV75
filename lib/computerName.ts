import os from "os";

/**
 * Ask Windows for this computer's name once, not each time (rule 295). `os.hostname()` takes an eighth of a millisecond
 * there, and "is this session on this machine?" asks it for every session in a list: Work spent most of a second on it at
 * every look, with the server standing still. Called once at server start; every part of the app shares Node's own `os`.
 * A PC that is renamed gets its new name with the restart Windows asks for, so the name can't go stale.
 */
export function rememberComputerName(): string {
  const o = os as { hostname: (() => string) & { remembered?: true } };
  const name = o.hostname();
  if (name && !o.hostname.remembered) o.hostname = Object.assign(() => name, { remembered: true as const });
  return name;
}
