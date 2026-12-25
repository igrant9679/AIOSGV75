import { spawn } from "child_process";
import os from "os";
import { chatName, datedName } from "./chatNameRules";
import { ALERT_TITLE_MAX } from "./inboxRules";
import { cleanEnv } from "./runners";

/**
 * Rule 212: name a Hermes conversation Daedalus started without the open line (a `hermes chat -q` run, an alert to the
 * phone app), with Hermes's own command. In the background, one at a time (each starts Hermes), and never part of the
 * work itself: a chat that can't be named stays as it is.
 */
let line: Promise<unknown> = Promise.resolve();

function rename(profile: string | undefined, id: string, name: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.env.HERMES_BIN || "hermes", [...(profile && profile !== "default" ? ["-p", profile] : []), "sessions", "rename", id, name], { shell: false, cwd: os.homedir(), env: cleanEnv(), windowsHide: true, stdio: "ignore" });
    } catch {
      return resolve(false);
    }
    const timer = setTimeout(() => child.kill(), 120_000); // took 28 s on Legion7 with other work going on
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

/** `dated` = an alert's title: whole (it ends with the machine, rule 213), and with the day and time at once, since the same words come back often. */
export function nameHermesChat(o: { id: string; profile?: string; words: string; at: number; dated?: boolean }): Promise<boolean> {
  const name = chatName(o.words, o.dated ? ALERT_TITLE_MAX : undefined);
  if (!name || !/^[\w.-]{1,120}$/.test(o.id) || o.id.startsWith("-")) return Promise.resolve(false);
  const run = async () => (!o.dated && (await rename(o.profile, o.id, name))) || rename(o.profile, o.id, datedName(name, o.at));
  const p = line.then(run, run);
  line = p.catch(() => {});
  return p.catch(() => false);
}
