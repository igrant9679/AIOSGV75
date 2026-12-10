import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { cleanEnv } from "./runners";
import { voiceExt, VOICE_MAX_BYTES } from "./voiceRules";

/**
 * Voice input (rule 135): a recording from the browser (a phone through the web front, or a PC) turned into text on
 * one of the owner's OWN machines with faster-whisper, never a speech service. A machine can transcribe when its
 * Python has faster_whisper and a model is ALREADY in its Hugging Face cache (nothing is downloaded); it says so in
 * its shared summary (`voice: 1`), and a machine that can't hands the recording to one that can (POST /peer/voice,
 * over the LAN or the web front's link). Light mode (rule 130) never transcribes here.
 *
 * One small Python process holds the model between recordings and is stopped after 10 minutes unused, so a phrase
 * takes a second or two once it is warm; it runs on the CPU (int8), which needs no GPU libraries.
 */

const IDLE_MS = 10 * 60_000;
const CHECK_TTL = 60 * 60_000;
/** smallest first among the English-only ones, then the multilingual ones */
const PREFERRED = ["small.en", "base.en", "medium.en", "small", "base", "medium", "distil-large-v3", "large-v3-turbo", "large-v3"];

interface VoiceCap {
  ok: boolean;
  python?: string;
  model?: string;
  why?: string;
}

const G = globalThis as unknown as { __mcVoiceCap?: { at: number; cap: VoiceCap }; __mcVoiceProc?: Worker | null };

const PROBE = [
  "import json, os, glob",
  "try:",
  "    import faster_whisper",
  "except Exception as e:",
  "    print(json.dumps({'ok': False, 'why': 'faster_whisper is not installed'})); raise SystemExit",
  "hub = os.environ.get('HF_HUB_CACHE') or os.path.join(os.environ.get('HF_HOME') or os.path.join(os.path.expanduser('~'), '.cache', 'huggingface'), 'hub')",
  "names = []",
  "for d in glob.glob(os.path.join(hub, 'models--*faster-whisper-*')):",
  "    if glob.glob(os.path.join(d, 'snapshots', '*', 'model.bin')): names.append(d.split('faster-whisper-', 1)[1])",
  "print(json.dumps({'ok': True, 'models': names}))",
].join("\n");

function pythons(): string[] {
  return process.platform === "win32" ? ["py", "python"] : ["python3", "python"];
}

function runPy(py: string, code: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    let c: ReturnType<typeof spawn>;
    try {
      c = spawn(py, ["-c", code], { windowsHide: true, env: cleanEnv() });
    } catch {
      return resolve("");
    }
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out += d));
    c.on("close", () => (clearTimeout(t), resolve(out)));
    c.on("error", () => (clearTimeout(t), resolve("")));
  });
}

/** Can this machine transcribe, and with what? Checked once an hour; light mode always says no. */
export async function voiceCapability(fresh = false): Promise<VoiceCap> {
  if (await import("./lightMode").then((m) => m.lightMode()).catch(() => false)) return { ok: false, why: "this machine is in light mode" };
  const c = G.__mcVoiceCap;
  if (!fresh && c && Date.now() - c.at < CHECK_TTL) return c.cap;
  let cap: VoiceCap = { ok: false, why: "no Python with faster_whisper here" };
  for (const py of pythons()) {
    const out = (await runPy(py, PROBE, 30_000)).trim().split(/\r?\n/).pop() ?? "";
    let j: { ok?: boolean; models?: string[]; why?: string } = {};
    try {
      j = JSON.parse(out);
    } catch {
      continue;
    }
    if (!j.ok) {
      cap = { ok: false, why: j.why };
      continue;
    }
    const model = PREFERRED.find((m) => j.models?.includes(m)) ?? j.models?.[0];
    cap = model ? { ok: true, python: py, model } : { ok: false, why: "faster_whisper is installed but no model is downloaded" };
    break;
  }
  G.__mcVoiceCap = { at: Date.now(), cap };
  return cap;
}

const WORKER = [
  "import sys, json",
  "from faster_whisper import WhisperModel",
  "m = WhisperModel(sys.argv[1], device='cpu', compute_type='int8')",
  "print(json.dumps({'ready': True}), flush=True)",
  "for line in sys.stdin:",
  "    r = None",
  "    try:",
  "        r = json.loads(line)",
  "        segs, info = m.transcribe(r['path'], beam_size=1, vad_filter=True, condition_on_previous_text=False)",
  "        text = ' '.join(s.text.strip() for s in segs).strip()",
  "        print(json.dumps({'id': r['id'], 'text': text, 'lang': info.language}), flush=True)",
  "    except Exception as e:",
  "        print(json.dumps({'id': r.get('id') if isinstance(r, dict) else None, 'error': str(e)[:300]}), flush=True)",
].join("\n");

interface Worker {
  proc: ChildProcessWithoutNullStreams;
  model: string;
  ready: Promise<void>;
  waits: Map<string, { resolve: (t: { text: string; lang?: string }) => void; reject: (e: Error) => void }>;
  idle?: ReturnType<typeof setTimeout>;
}

function startWorker(cap: VoiceCap): Worker {
  const proc = spawn(cap.python!, ["-c", WORKER, cap.model!], { windowsHide: true, env: { ...cleanEnv(), PYTHONIOENCODING: "utf-8" } }) as ChildProcessWithoutNullStreams;
  const w: Worker = { proc, model: cap.model!, waits: new Map(), ready: Promise.resolve() };
  let buf = "";
  let readyResolve: () => void = () => {};
  let readyReject: (e: Error) => void = () => {};
  w.ready = new Promise<void>((res, rej) => ((readyResolve = res), (readyReject = rej)));
  let err = "";
  proc.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  proc.stdout.on("data", (d) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const j = JSON.parse(line) as { ready?: boolean; id?: string; text?: string; lang?: string; error?: string };
        if (j.ready) readyResolve();
        else if (j.id && w.waits.has(j.id)) {
          const wt = w.waits.get(j.id)!;
          w.waits.delete(j.id);
          if (j.error) wt.reject(new Error(`Couldn't make out the recording: ${j.error}`));
          else wt.resolve({ text: j.text ?? "", lang: j.lang });
        }
      } catch {
        /* not ours */
      }
    }
  });
  const gone = () => {
    const e = new Error(`The speech model stopped${err ? `: ${err.trim().split(/\r?\n/).pop()?.slice(0, 200)}` : ""}.`);
    readyReject(e);
    for (const wt of w.waits.values()) wt.reject(e);
    w.waits.clear();
    if (G.__mcVoiceProc === w) G.__mcVoiceProc = null;
  };
  proc.on("close", gone);
  proc.on("error", gone);
  return w;
}

function touch(w: Worker) {
  if (w.idle) clearTimeout(w.idle);
  w.idle = setTimeout(() => {
    if (!w.waits.size) {
      w.proc.kill();
      if (G.__mcVoiceProc === w) G.__mcVoiceProc = null;
    } else touch(w);
  }, IDLE_MS);
}

/** Text from a recording, on THIS machine. Throws when it can't transcribe here. */
export async function transcribeHere(audio: Buffer, mime: string): Promise<{ text: string; lang?: string; ms: number; model: string }> {
  const cap = await voiceCapability();
  if (!cap.ok) throw Object.assign(new Error(`This machine can't turn speech into text (${cap.why}).`), { status: 503 });
  if (audio.length > VOICE_MAX_BYTES) throw Object.assign(new Error("That recording is too long. Keep it under a couple of minutes."), { status: 413 });
  const t0 = Date.now();
  const file = path.join(os.tmpdir(), `mc-voice-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${voiceExt(mime)}`);
  await fsp.writeFile(file, audio);
  try {
    let w = G.__mcVoiceProc;
    if (!w || w.model !== cap.model) {
      w?.proc.kill();
      w = G.__mcVoiceProc = startWorker(cap);
    }
    touch(w);
    await Promise.race([w.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("The speech model took too long to start.")), 120_000))]);
    const id = Math.random().toString(36).slice(2, 10);
    const worker = w;
    const r = await new Promise<{ text: string; lang?: string }>((resolve, reject) => {
      worker.waits.set(id, { resolve, reject });
      worker.proc.stdin.write(`${JSON.stringify({ id, path: file })}\n`);
      setTimeout(() => {
        if (worker.waits.delete(id)) reject(new Error("The speech model took too long with that recording."));
      }, 180_000);
    });
    touch(w);
    return { ...r, ms: Date.now() - t0, model: cap.model! };
  } finally {
    await fsp.rm(file, { force: true }).catch(() => {});
  }
}

/** Text from a recording: here when this machine can, else on a machine of the fleet that says it can. */
export async function transcribe(audio: Buffer, mime: string): Promise<{ text: string; lang?: string; ms: number; model: string; where: string }> {
  const cap = await voiceCapability();
  if (cap.ok) return { ...(await transcribeHere(audio, mime)), where: os.hostname() };
  const [{ readRemoteSessions }, { peerFetch }] = await Promise.all([import("./sessionShare"), import("./peer")]);
  const now = Date.now();
  const able = (await readRemoteSessions()).filter((f) => f.voice === 1 && now - (f.publishedAt ?? 0) < 10 * 60_000).slice(0, 3);
  if (!able.length) throw Object.assign(new Error("None of your machines can turn speech into text yet. It needs Python with faster-whisper and a downloaded model on one of them (pip install faster-whisper, then use it once)."), { status: 503 });
  let last: Error | null = null;
  for (const f of able) {
    try {
      const r = await peerFetch<{ text: string; lang?: string; ms: number; model: string }>(f.host, "/peer/voice", { body: { audio: audio.toString("base64"), mime }, timeoutMs: 200_000, force: true });
      return { ...r, where: f.host };
    } catch (e) {
      last = e as Error;
    }
  }
  throw Object.assign(new Error(`Couldn't reach a machine that turns speech into text: ${last?.message ?? "no answer"}`), { status: 503 });
}

function runCmd(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let c: ReturnType<typeof spawn>;
    try {
      c = spawn(cmd, args, { windowsHide: true, env: { ...cleanEnv(), PYTHONIOENCODING: "utf-8", PIP_DISABLE_PIP_VERSION_CHECK: "1" } });
    } catch (e) {
      return resolve({ code: null, out: (e as Error).message });
    }
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out = (out + d).slice(-4000)));
    c.stderr?.on("data", (d) => (out = (out + d).slice(-4000)));
    c.on("close", (code) => (clearTimeout(t), resolve({ code, out })));
    c.on("error", (e) => (clearTimeout(t), resolve({ code: null, out: e.message })));
  });
}

/**
 * Fleet → Setup "Set up voice" (rule 135), on THIS machine: Python's own installer adds faster-whisper for this user
 * (pip install --user; the Daedalus server's own Python, so a package installed from inside the Claude app, whose
 * AppData is its own, doesn't count), then the small English model is fetched once into the Hugging Face cache.
 * Only when the owner presses the button.
 */
export async function setupVoice(label: string): Promise<string> {
  let cap = await voiceCapability(true);
  if (cap.ok) return `Voice input is ready on ${label} already (model ${cap.model}).`;
  let py = "";
  for (const p of pythons()) if ((await runCmd(p, ["--version"], 20_000)).code === 0) (py ||= p);
  if (!py) throw new Error(`${label} has no Python. Install Python 3 from python.org first, then press Set up voice again.`);
  if ((await runCmd(py, ["-c", "import faster_whisper"], 60_000)).code !== 0) {
    const pip = await runCmd(py, ["-m", "pip", "install", "--user", "--upgrade", "faster-whisper"], 20 * 60_000);
    if (pip.code !== 0) throw new Error(`Installing faster-whisper on ${label} didn't work: ${pip.out.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 300)}`);
  }
  cap = await voiceCapability(true);
  if (!cap.ok) {
    const get = await runCmd(py, ["-c", "from faster_whisper import WhisperModel; WhisperModel('small.en', device='cpu', compute_type='int8'); print('ok')"], 30 * 60_000);
    if (get.code !== 0) throw new Error(`faster-whisper is installed on ${label}, but the speech model didn't download: ${get.out.trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 300)}`);
    cap = await voiceCapability(true);
  }
  if (!cap.ok) throw new Error(`Voice input still isn't ready on ${label}: ${cap.why}.`);
  void import("./sessionShare").then((m) => (m.summaryChanged(), m.shareNow())).catch(() => {});
  return `Voice input is ready on ${label} (faster-whisper, model ${cap.model}, on this machine's processor). Press the microphone on any page; your other machines send it their recordings.`;
}
