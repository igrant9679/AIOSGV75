export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // rule 295: this computer's name is asked for once; first, because everything below asks for it
    (await import("./lib/computerName")).rememberComputerName();
    // rule 389: nothing goes to another program of this computer in a piece that Windows may lose
    (await import("./lib/smallPieces")).startSmallPieces();
    // Hermes 0.23+ has its own launcher (hermes/bin/hermes.exe); prefer it over the old venv one (rule 72)
    const { preferHermesLauncher } = await import("./lib/hermesBin");
    const l = preferHermesLauncher();
    if (l) console.log(`[mission-control] Hermes: using its own launcher ${l}`);
    // rule 177: Hermes switched off here: stop the dashboard an earlier start left running (only Hermes's own dashboard)
    const { hermesSwitchedOff } = await import("./lib/hermesBin");
    if (hermesSwitchedOff() && process.env.MC_NO_BACKGROUND !== "1")
      void import("./lib/daemons").then((m) => m.stopHermesDashboard()).then((s) => s && console.log("[mission-control] Hermes is switched off here: stopped its dashboard")).catch(() => {});
  }
  // MC_NO_BACKGROUND=1 → a UI-only preview server (e.g. `next dev -p 3100`
  // beside the boot server). Without it, a second server would fire every
  // schedule and Telegram nudge twice.
  if (process.env.MC_NO_BACKGROUND === "1") {
    console.log("[mission-control] MC_NO_BACKGROUND=1 — scheduler and daemons NOT started (preview mode)");
    return;
  }
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // data\server-events.log: start, exit, signals, uncaught errors, memory - why it stopped
    const { startServerLog } = await import("./lib/serverLog");
    startServerLog();
    const { startScheduler } = await import("./lib/scheduler");
    startScheduler();
    // Bring up companion daemons (Hermes dashboard, Ollama) this app depends on.
    // The app server itself auto-starts at login, so this also covers reboots.
    const { ensureDaemons } = await import("./lib/daemons");
    void ensureDaemons();
  }
}
