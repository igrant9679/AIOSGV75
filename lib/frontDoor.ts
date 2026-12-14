import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { cleanDoorSetting, pickFrontDoor, type DoorMachine, type DoorSetting, type FrontDoor } from "./frontDoorRules";

/**
 * The front door (rule 165): the ONE Hermes Bot that answers the Hub, for the whole network. The choice is a vault
 * file (Agentic OS/Cluster/front-door.json: a machine's name and a Bot's name, nothing else) so every machine and
 * the web front agree. Unset = picked by itself: the machine that hands out shared keys (the Work home, else the
 * master: always on) and its Bot that has Daedalus's door connected. The rules are pure: lib/frontDoorRules.ts.
 */
const file = () => path.join(vaultInfo().base, "Cluster", "front-door.json");

export function readDoorSetting(): DoorSetting {
  try {
    return cleanDoorSetting(JSON.parse(fs.readFileSync(file(), "utf8")));
  } catch {
    return {};
  }
}

/** Save the owner's choice ({} = pick by itself again). */
export async function writeDoorSetting(v: unknown, by: string): Promise<DoorSetting> {
  const s = cleanDoorSetting(v);
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await fsp.writeFile(f, JSON.stringify({ ...s, at: Date.now(), by: by.replace(/[^\w .-]/g, "").slice(0, 60) }, null, 2));
  return s;
}

/** This network's machines as the rules need them: this one from its own Hermes, the others from their summaries. */
async function doorMachines(): Promise<DoorMachine[]> {
  const [{ hermesBots }, { mergeRemoteSessions }, { readConfig }] = await Promise.all([import("./hermesBots"), import("./sessionShare"), import("./cluster")]);
  const cfg = await readConfig().catch(() => null);
  const { remote } = await mergeRemoteSessions([]);
  const mine = (() => {
    try {
      return hermesBots();
    } catch {
      return [];
    }
  })();
  return [
    { host: os.hostname(), label: cfg?.label || os.hostname(), online: true, bots: mine },
    ...remote.map((m) => ({ host: m.host, label: m.label, online: !m.stale && m.acceptsReplies !== "off", bots: m.hermesBots })),
  ];
}

export async function frontDoor(): Promise<FrontDoor> {
  const { keyHome } = await import("./keyHome");
  const [home, machines] = await Promise.all([keyHome().catch(() => null), doorMachines()]);
  return pickFrontDoor({ setting: readDoorSetting(), home: home?.host ?? null, machines });
}
