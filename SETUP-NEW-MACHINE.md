# Mission Control — Complete Setup Guide

From bare Windows machine to a running Mission Control instance: machine prep,
every tool the OS uses, Obsidian/vault configuration (including multi-machine
sync), the app itself, and verification.

---

## Quick install (recommended)

One installer does everything - install, update / repair, modify, reinstall,
uninstall - on Windows and Mac. Run it again any time; on a machine that already
has Mission Control it asks which of those you want. The in-app **Guide ->
"Install, update & uninstall"** has the full walkthrough and troubleshooting.

**Windows** - double-click **`MissionControlSetup.exe`** (built by
`installer\build-installer.cmd`; "Windows protected your PC" -> More info -> Run
anyway, because it isn't code-signed). Or in PowerShell (the repo is public):

```powershell
irm https://raw.githubusercontent.com/igrant9679/AIOSGV75/main/install.ps1 -OutFile "$env:TEMP\mc-install.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\mc-install.ps1"
```

**Mac** - in Terminal (or double-click `installer/MissionControlSetup.command`,
right-click -> Open the first time):

```bash
curl -fsSL https://raw.githubusercontent.com/igrant9679/AIOSGV75/main/install.sh -o /tmp/mc-install.sh && bash /tmp/mc-install.sh
```

It installs the tools (winget/Homebrew, Git, Node.js 22.15+), Ollama + local
models, the app (or repairs an existing clone), Claude Code + Codex, finds and
pins the OneDrive vault, writes `.env.local`, joins the machine group (name +
role), offers the official Hermes / OpenClaw installers, opens the Claude /
Codex browser sign-ins, sets everything to start at login (Windows: Startup +
watchdog; Mac: LaunchAgent), then starts it and runs the health check.
On Windows one administrator approval covers the firewall rule for the LAN link
and "Set time automatically" (scripts\admin-fixes.ps1). After the install and
after every update, each machine installs the Daedalus panel in the Claude app by
itself (unless it was taken off there in Fleet -> Setup). If the administrator
step was skipped, Health shows **Fix with administrator approval** on that PC.
Add `-DryRun` / `--dry-run` to see what it would do without changing anything.

The parts that stay manual: Studio/WordPress keys in Settings, OpenClaw's own
onboarding wizard (Telegram bot pairing), and Finder's "Always Keep on This
Device" for the vault on a Mac. The manual walkthrough below covers each in
depth.

---

## 0. Understand the topology first

Mission Control is **local-first**: the web app, the agent CLIs, and the vault
all live on the same machine. Multi-machine = multiple full installs sharing
one brain (the synced Obsidian vault).

| | Shared across machines | Per-machine |
| --- | --- | --- |
| **Mechanism** | The synced Obsidian vault | `data/*.json` + `.env.local` (both git-ignored) |
| **What** | Shared memory, RAG (BM25 + semantic), goals, **task board**, journal, chat logs, mission archives, knowledge graph, Guide | API keys, command agents, workspaces list, schedules, watchers, arena standings, usage ledger, CLI logins |

Pick roles before you start:

- **PRIMARY** (exactly one machine): runs schedules, watchers, and the
  Telegram/approvals gateway (OpenClaw/Talos).
- **WORKSTATION** (everything else): same brain, all agents chattable, no
  scheduled jobs, no Telegram gateway.

> **Why one gateway:** the OpenClaw gateway long-polls the Telegram bot; two
> gateways on one bot steal each other's updates and approvals land on the
> wrong machine.
> **Why no schedules on workstations:** a schedule that exists on two machines
> fires twice.

---

## 1. Machine prep

**Hardware guidance**

- Any modern x64 machine runs the app itself (it's a Node server).
- Local chat model via Ollama: the installer offers `gpt-oss:20b` (14 GB), which
  wants an NVIDIA GPU with 16 GB+ of memory or an Apple Silicon Mac with 24 GB+.
  The installer checks and leaves it unticked on anything smaller. A small model
  such as `llama3.2` (3B, 2 GB) runs on 8–16 GB RAM without a GPU but fails
  ordinary tasks often; it is not installed by default any more.
- Routine-work model (both installers): `inkling-2-mini` (18 GB). Pre-ticked only with
  a 24 GB+ NVIDIA GPU and 96 GB+ RAM on Windows, or Apple Silicon with 64 GB+ on a Mac:
  loading it takes about 1.4x its size in memory even on the GPU, and Mission Control only
  loads it while memory stays under 93%. On a 64 GB PC (or a 36-48 GB Mac) it runs only
  when the machine is mostly idle. The installer adds it as its own agent and sets
  `"local": "inkling-2-mini"` in data/worker-models.json, so routine run tasks (this
  machine's and the other machines') use it.
- ~10 GB free disk covers Node, the app and the search model; add 14 GB for the
  local chat model and 18 GB for the routine-work model.

**Base tools** (PowerShell, run as your normal user):

```powershell
winget install OpenJS.NodeJS.LTS       # Node 20+ and npm
winget install Git.Git
winget install Obsidian.Obsidian
winget install GitHub.cli              # optional — only for gh/PR workflows
```

**The PATH ritual (learned the hard way):** a terminal only reads PATH when it
opens, so after **every** winget install, close the window and open a fresh
one before the new command works. Verify with `node --version` and
`git --version` in a *new* window. If a tool is installed but still "not
recognized", either reboot (logon refreshes PATH for everything) or patch the
current session and keep moving:

```powershell
$env:Path += ";C:\Program Files\Git\cmd"      # git for this session
$env:Path += ";C:\Program Files\nodejs"       # node/npm for this session
```

**PowerShell "running scripts is disabled" (fresh Windows blocks `npm.ps1`):**
either use `npm.cmd` everywhere you'd type `npm`, or fix it once for your
user account (Microsoft's recommended dev setting, no admin needed):

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

**Optional but recommended: Tailscale** — lets your phone/laptop open this
machine's dashboard over a private network without exposing anything to the
internet (`winget install Tailscale.Tailscale`, sign in with the same account
on every device). The server binds 127.0.0.1 by design; if you later want
Tailscale access, that's a deliberate follow-up change — ask before widening
the bind address.

**Git identity** (first time on the machine):

```powershell
git config --global user.name  "Your Name"
git config --global user.email "you@example.com"
```

---

## 2. Obsidian & the vault (the brain)

The app reads/writes markdown under `<vault>/Agentic OS/` — shared memory,
goals, journal, chat logs, mission archives, the knowledge graph, and the
exported Guide. Sync the vault and every machine shares one mind.

### 2a. First machine (no vault yet)

1. Open Obsidian → **Create new vault**. Name it, put it somewhere stable
   (e.g. `C:\Users\<you>\Documents\<VaultName>`). Avoid deeply nested or
   OneDrive-managed paths unless that IS your sync method (see below).
2. The app scaffolds `Agentic OS/` (Home.md, Memory.md, Goals.md, folders) on
   first boot — you don't create it by hand.

### 2b. Additional machines (vault exists)

Sync the existing vault down first, then install the app. Confirm
`Agentic OS/` arrived before first boot.

### 2c. Sync options, in order of preference

**Obsidian Sync (paid — easiest, end-to-end encrypted, per-file merge)**
1. On the existing machine: Settings → Sync → set up remote vault, choose
   what to sync (turn **everything on** for content; see 2d for `.obsidian`).
2. On the new machine: create an empty vault → Settings → Sync → connect to
   the same remote vault → let it fully download before first app boot.

**Syncthing (free, peer-to-peer, no cloud)**
1. Install on both machines (`winget install Syncthing.Syncthing`), share the
   vault folder.
2. Add ignore patterns (Folder → Ignore Patterns) so machine-local UI state
   doesn't ping-pong:
   ```
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   .trash
   ```

**OneDrive / Dropbox (works, with caveats)**
> **This deployment's choice (2026-07-12):** the vault lives in the OneDrive
> (LSI Media LLC) library at
> `...\Working Files Idris - Documents\AI Mission Control\IdrisGV75`.
> On each new machine: sign into the same OneDrive account, sync that
> library, and point `VAULT_DIR` at it. **OneDrive is the one and only sync
> engine** — leave Obsidian's built-in Sync core plugin OFF (see FAQ).
- Put the vault inside the synced folder — BUT right-click the vault folder →
  **"Always keep on this device."** Files-on-demand placeholders make the
  app's vault scans slow and flaky.
- Cloud-drive sync is file-level: if two machines write the *same* file in the
  same window you get `...-conflict` copies. In practice the app mostly
  appends to date-stamped files (Chats/2026-07-11.md, Journal/...), so
  conflicts are rare unless you actively use two machines simultaneously.
  If you will routinely run both at once, prefer Obsidian Sync or Syncthing.

**Git (obsidian-git plugin)** — fine for a solo, mostly-one-machine-at-a-time
workflow; commit/pull cadence is yours to manage. Not recommended as the
primary mechanism here because the app writes constantly.

### 2d. What to do about `.obsidian/` (Obsidian's own config)

- **Sync**: themes, snippets, community plugins, settings — nice to have
  identical everywhere (Obsidian Sync has toggles for each; Syncthing syncs
  them by default).
- **Never sync**: `workspace.json` (open-tabs layout — machine-local; the
  Syncthing ignore above handles it, Obsidian Sync excludes it automatically).
- The app itself needs **none** of `.obsidian/` — it reads plain markdown.
  Obsidian doesn't even need to be running for Mission Control to work; it's
  your window into the brain, not a dependency.

### 2e. Multi-machine vault rules

- Every machine points `VAULT_DIR` (step 4b) at its **local** copy — the path
  can differ per machine; the *contents* are what sync.
- Let sync finish before booting the app on a new machine (a half-synced
  vault means a half-indexed RAG for a couple of minutes; harmless but
  confusing).
- The semantic-embeddings cache (`data/embeddings-cache.json`) is per-machine
  and rebuilds automatically from vault content — never sync it.

---

## 3. Agent CLIs — the tools the OS drives

Install per machine, only what that machine should have. **Only Claude Code is
required.**

### 3a. Claude Code (required)

Powers the Claude agent, missions, schedules, the evals judge, and Auto's
failover.

```powershell
winget install Anthropic.ClaudeCode    # or: npm install -g @anthropic-ai/claude-code
claude                                  # starts interactive session
# inside it: /login  → browser sign-in → close the session
claude -p "say ok"                      # MUST answer headlessly with no prompt
```

Gotcha: do the `/login` from a **fresh PowerShell window**, never from a
terminal inside another Claude Code session — inherited `CLAUDE_*`/
`ANTHROPIC_*` env vars poison the handshake. (The app's bridge strips these
for the same reason.)

### 3b. Ollama (recommended — free local Llama + the embeddings behind semantic RAG)

```powershell
winget install Ollama.Ollama
# reopen terminal, then:
ollama pull nomic-embed-text   # ~274 MB — embeddings for semantic RAG (every machine)
ollama pull gpt-oss:20b        # ~14 GB — local chat model; only with a 16 GB+ GPU
curl http://localhost:11434/api/tags   # both models listed = ready
```

The installer adds Ollama to Startup, so the endpoint is always available.
Alternative models: `qwen2.5`, `mistral`, `deepseek-r1` (chat);
LM Studio works too (Custom LLM at `http://localhost:1234/v1`).

### 3c. Codex CLI (optional — OpenAI's coding agent)

```powershell
npm install -g @openai/codex
codex login        # one-time browser sign-in (ChatGPT/OpenAI account)
codex exec --skip-git-repo-check "say ok"   # verify headless
```

### 3d. Hermes (optional — Nous Research agent)

Install per Nous Research's instructions. What Mission Control needs at the
end: a working `hermes.exe` invocable as `hermes -z "<message>"`. Note the
absolute path (typically
`%LOCALAPPDATA%\hermes\hermes-agent\venv\Scripts\hermes.exe`) for `.env.local`
— the venv's Scripts dir isn't reliably on PATH in non-interactive shells.

### 3e. OpenClaw / Talos + Telegram (PRIMARY machine only)

The Telegram gateway, approval protocol, and the Talos persona live in
`~/.openclaw/`. **Do not set this up on workstations** (see §0).

If you're building a *new* primary (or moving the role):

1. Install OpenClaw per its docs; make sure `openclaw` is on PATH.
2. Copy the old primary's `~/.openclaw/workspace/` — it contains:
   - `TOOLS.md` — the Mission Control approval protocol (the curl commands
     Talos uses to answer approvals from Telegram). **If the dashboard's
     port/paths ever change, update this file.**
   - `IDENTITY.md` — Talos's name/persona. `SOUL.md`, `USER.md` — personality
     and owner context.
3. Re-register the gateway to run at login (on the old primary it's a Windows
   Scheduled Task) and disable it on the old machine — one gateway, ever.
4. Telegram pairing (bot + owner id) rides along in OpenClaw's config;
   verify with a test message before trusting approvals to it.

---

## 4. The Mission Control app

### 4a. Install

```powershell
cd $env:USERPROFILE\Documents
git clone https://github.com/igrant9679/AIOSGV75 mission-control
cd mission-control
npm install
```

- No GitHub sign-in is needed while the repo is public. If it's made private,
  the clone/pull pops up a browser sign-in on its own (Git Credential
  Manager ships with Git for Windows) — the `gh` CLI is never required.
- npm commands must run **inside the `mission-control` folder** — from
  anywhere else you'll get `ENOENT: could not read package.json`.

### 4b. Configure `.env.local` (git-ignored — create on every machine)

Full reference (every variable the app reads):

```ini
# ── Vault ────────────────────────────────────────────────────────────
# REQUIRED on every new machine. Without it the app falls back to a path
# that only ever existed on the first desktop — and the whole brain shows
# offline: "Vault offline" on Memory, empty task board, red Goals/Journal/
# Library orbs. Point at the folder that DIRECTLY CONTAINS "Agentic OS".
VAULT_DIR=C:\Users\<you>\LSI Media LLC\Working Files Idris - Documents\AI Mission Control\IdrisGV75

# ── Semantic RAG (recommended; keyless via local Ollama) ─────────────
EMBED_BASE_URL=http://localhost:11434/v1
EMBED_MODEL=nomic-embed-text
# Cloud alternative (then EMBED_API_KEY is required):
#   EMBED_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
#   EMBED_API_KEY=<free key from aistudio.google.com>
#   EMBED_MODEL=text-embedding-004

# ── Command-agent bridges (only where installed) ─────────────────────
# OPENCLAW_CMD=openclaw agent --agent main --message {input}    # PRIMARY only
# OPENCLAW_BIN=openclaw                                          # probe binary override
# HERMES_BIN=C:\Users\<you>\AppData\Local\hermes\hermes-agent\venv\Scripts\hermes.exe
# HERMES_CMD=C:\Users\<you>\AppData\Local\hermes\hermes-agent\venv\Scripts\hermes.exe -z {input}
#   ^ <you> = THIS machine's Windows username (echo $env:USERNAME) — don't
#     copy another machine's path. Hermes FIRST RUN on a fresh install: the
#     supervisor launches the dashboard with --skip-build, which serves a
#     pre-built UI that doesn't exist yet. Build it once by hand in a terminal
#     (takes a few minutes, looks hung):
#       & $env:LOCALAPPDATA\hermes\hermes-agent\venv\Scripts\hermes.exe dashboard --no-open
#     Once it says it's listening on 9119, Ctrl+C it — from then on the app
#     starts it automatically at every boot.

# ── Telegram delivery (PRIMARY only; defaults to the owner id baked
#    into lib/telegram.ts if unset) ──────────────────────────────────
# TELEGRAM_TARGET=<your telegram user id>

# ── Subscription only is the default: agent CLIs (Claude Code, Codex,
#    command agents) never see provider API keys and run on their own
#    sign-in. Only a machine that must run a CLI on an API key needs these:
# MC_ALLOW_API_KEYS=1
# ANTHROPIC_API_KEY=sk-ant-...   # ignored unless MC_ALLOW_API_KEYS=1
```

Two traps:
- **Notepad silently saves `.env.local.txt`** — save with type "All files",
  then confirm with
  `Get-ChildItem $env:USERPROFILE\Documents\mission-control -Force -Filter ".env*"`.
- **Env is read only at boot** — after any `.env.local` change, Ctrl+C the
  server and start it again.

### 4c. Build and first boot

```powershell
npm run build
npm start -- -H 127.0.0.1
```

Open http://127.0.0.1:3000. On first boot the app scaffolds
`Agentic OS/` in the vault (or adopts the synced one).

### 4d. In-app configuration (Settings)

1. **LLM Connections** — add per machine (keys live only in this machine's
   `data/registry.json`):
   - DeepSeek / OpenRouter / Kimi / GLM / Grok / Gemini presets: pick, paste
     key. Rotate later with the pencil icon on the row.
   - Local model: the installer adds it for you when it pulls `gpt-oss:20b`.
     By hand: provider **Custom**, name `Local`, Base URL
     `http://localhost:11434/v1`, model `gpt-oss:20b` (or whatever you pulled),
     **API key blank**. A local model can read shared memory but not write to it.
     Project runs also hand it the smallest text-only tasks first.
2. **Command Agents** — `Codex` with template `codex exec --skip-git-repo-check {input}` (if
   installed + logged in). OpenClaw and Hermes are built-ins driven by
   `.env.local`, not added here.
3. **Workspaces** — recreate the names you use (e.g. `Work`,
   `CommunityForce`). Vault folders already exist via sync; this just
   registers them locally.
4. **MCP Servers** — optional extra tools for the Claude bridge (filesystem,
   browsers…); they ride along on every Claude run.
5. **Schedules & Watchers — PRIMARY only.** Leave empty on workstations.

### 4e. Auto-start at login + watchdog

**Easiest: run the installer** (it does this for you), or double-click
**`install-service.cmd`** in the repo. Either one registers a Scheduled Task,
**"Mission Control Watchdog"**, for *this user* that:

- starts the server hidden at every login (20 seconds after sign-in), and
- checks every 5 minutes and relaunches `server.cmd` if nothing is listening on
  port 3000, then waits until `/api/system` answers rather than launching blind
  (2026-08-08 a master's server died silently and the fleet had no master for
  two days).

The task runs `conhost.exe --headless powershell.exe ... watchdog.ps1`, so no
window flashes and **no .vbs file is involved**. Older installs used a
`Mission Control Server.vbs` in the Startup folder plus `watchdog.vbs`; Smart App
Control blocks .vbs files ("An Application Control policy has blocked this
file"), and Windows is retiring VBScript. Re-registering the task deletes the
old Startup launcher.

This is also the fix if the server "doesn't auto-start" or "dies when I close
the PowerShell window" (it was only ever started by hand in a terminal).

**Repo in a different folder on this machine?** Pass the folder:

```
install-service.cmd "D:\code\my-mission-control"
```

If that folder has no `server.cmd`, it asks you to type the path instead.
Pasted quotes and a trailing backslash are fine.

- Pause it during a dev cycle: `New-Item data\watchdog.pause` (auto-expires
  after 2 hours; `Remove-Item` it to resume sooner). It also stands down by
  itself while a `next build` / `next dev` process is running.
- It never kills anything. A server that is listening but not answering is
  only logged as a warning; in-flight runs die with the process.
- Log: `data\watchdog.log` (actions and warnings only, self-truncating).
- `install-watchdog.cmd status` shows the task, last result, and log tail;
  `install-watchdog.cmd uninstall` removes it. `watchdog.ps1` and the .cmd
  files resolve their own folder, so nothing needs editing.
- Laptops: the task is registered with "start/continue on battery" so a
  backup node keeps its watchdog exactly when it is likeliest to be the only
  master.

**What auto-starts what**: only the server needs this task. The installer adds
Ollama to Startup, OneDrive starts at sign-in by default, and the agent CLIs
(Claude/Codex) aren't services; the server spawns them on demand with your
persisted logins.

Optional desktop shortcut → `launch.cmd` (opens browser; starts a dev server
only if the port is free). `stop.cmd` kills the server (it ends with a
`pause` — expects a keypress when run by hand).

---

## 5. Verify (in order)

```powershell
curl http://127.0.0.1:3000/api/vault/status   # 1. THE definitive vault check — ok:true + your OneDrive path
curl http://127.0.0.1:3000/api/system     # 2. server up
curl http://127.0.0.1:3000/api/agents     # 3. CLI agents green (cold-boot probe can take ~45s)
curl http://127.0.0.1:3000/api/registry   # 4. LLMs show hasKey:true
curl "http://127.0.0.1:3000/api/vault/search?q=test"   # 5. RAG answering
dir data\embeddings-cache.json            # 6. exists after step 5 = semantic RAG active
```

7. **Task-board test (fastest brain proof)**: open `/tasks` — the shared
   board from the other machines should be sitting there.
8. **Chat test**: ask Claude something; confirm a streamed reply.
9. **Memory round trip**: on this machine tell Claude
   *"Save to shared memory: setup test from \<machine-name\>"*; wait for the
   vault to sync; on another machine ask any agent *"what was recently saved
   to shared memory?"* If it answers with your phrase, sync + shared memory +
   RAG are all working end-to-end.
10. **PRIMARY only**: toggle a schedule to run-now and confirm the Telegram
    message arrives.

**What a healthy WORKSTATION looks like** (don't chase these "problems"):
- **OpenClaw/Talos red — forever, by design.** It lives on the PRIMARY only
  (one Telegram gateway). Hermes red too unless you chose to install it here.
- **DeepSeek / Llama / Codex missing from the sidebar** until you add them in
  Settings — the registry is per-machine.
- Schedules and Watchers pages empty — correct; they run on the PRIMARY.

---

## 6. Day-to-day operations

- **Code updates**: `git pull && npm run build`, then restart (`stop.cmd`,
  then the VBS or reboot). The running server serves old code until restarted.
- **Dev work**: `stop.cmd` **before** `npm run dev` (port conflict). Stale
  CSS/JS after big edits → `rm -rf .next/dev`, restart dev.
- **Don't sync `data/`** — it holds plaintext keys and per-machine state, and
  concurrent writes would conflict-storm. Arena standings and the usage
  ledger feeding Auto's routing are deliberately per-machine.
- **Adding a feature?** Update `lib/guideContent.ts` (in-app manual + daily
  vault export that agents use to answer questions about the OS).

## 7. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Claude/Hermes offline right after boot | Cold-boot probes are slow; failures cached only 60s. Wait ~1 min. |
| Claude bridge errors about auth | Redo `/login` from a clean PowerShell (not inside a Claude Code session). |
| LLM answers 401 / 402 / 429 | Bad key / no credit (DeepSeek is prepaid) / rate limit. Pencil icon to fix the key. |
| Semantic search not improving results | `ollama ps` — is it running? `nomic-embed-text` pulled? Any embed failure disables the layer for 10 min, then it retries. |
| "vault not found" / empty RAG | `VAULT_DIR` must point at the folder **containing** `Agentic OS/`. Check for OneDrive placeholder files ("Always keep on this device"). |
| `...-conflict` files appearing in vault | Two machines wrote the same file simultaneously via cloud-drive sync. Merge by hand; consider Obsidian Sync/Syncthing. |
| Two Telegram replies per approval/schedule | PRIMARY rule broken — disable the gateway/schedules on one machine. |
| Port 3000 already in use when starting dev | The boot server is running — `stop.cmd` first. |
| `git`/`node` "not recognized" right after install | Terminal predates the install — open a fresh window, or patch the session: `$env:Path += ";C:\Program Files\Git\cmd"`. Reboot fixes it everywhere. |
| `npm … running scripts is disabled` | PowerShell execution policy — use `npm.cmd`, or once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| npm error `ENOENT … package.json` | You're not in the project folder — `cd $env:USERPROFILE\Documents\mission-control` first. |
| "Vault offline" on Memory / empty task board / red Goals-Journal-Library | New-machine classic: `.env.local` missing or `VAULT_DIR` wrong (check for the Notepad `.env.local.txt` trap), or OneDrive hasn't finished syncing the library. Fix, then **restart the server**. `curl /api/vault/status` tells the truth. |

## 8. FAQ

**Do the machines need to be on the same network?**
No. Nothing is LAN-dependent: GitHub distributes the code over the internet,
and the vault syncs through OneDrive's cloud (machines don't even need to be
on at the same time). The machines never talk to each other directly — each
runs its **own** server at its own `127.0.0.1:3000`; only files sync.

**How do updates reach another machine?**
You don't push to it — it pulls: `git pull && npm run build`, then restart
the server. The vault needs nothing; OneDrive syncs it continuously.

**Why only ONE sync engine for the vault?**
Two sync engines on the same folder (e.g. OneDrive **plus** Obsidian Sync)
both rewrite the same files and fight each other — conflict churn, especially
with the app writing constantly. This deployment uses **OneDrive only**; keep
Obsidian's Sync core plugin off on every machine.

**Are chats and sessions shared across machines?**
Three layers:
1. **Live chat threads & CLI sessions — per-machine.** The open thread lives
   in that browser's memory, and Claude's `--resume` session files live in
   that machine's `~/.claude`. You can't reopen machine A's live thread on
   machine B.
2. **Chat records — shared.** Every finished exchange is appended to
   `Agentic OS/Chats/<date>.md` in the vault (mission results to
   `Missions/`), readable everywhere (Library page, Obsidian) and indexed by
   RAG.
3. **The useful contents — shared, and this is the real continuity.** Facts
   saved to shared memory, goals, and journal entries are injected into every
   agent on every machine. Habit worth keeping: end a session with
   *"Remember: … Add a goal: … Journal: …"* (Playbook #8 in the Guide) and
   any machine's agents can pick up where you left off.

Per-machine on purpose: schedules/watchers (would double-fire), API keys,
arena standings and the usage ledger (each machine's Auto router learns its
own history).

**Why not host the app on Railway / a cloud server?**
The Next.js server is also the engine room — it spawns the local CLIs
(`claude -p`, Talos, Hermes, `codex exec`), reads the vault from disk, and
talks to `localhost` Ollama. In a cloud container none of those exist, and
the app has no auth layer (it binds 127.0.0.1 by design because it can run
commands). Cloud hosting would reduce it to API-key LLMs only. For access
from other devices without a full install, the plan is **Tailscale** (private
mesh), not public hosting.
