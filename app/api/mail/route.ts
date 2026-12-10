import { actorOf } from "@/lib/people";
import { addAppPasswordAccount, decidePending, putBack, trustAccount, finishMicrosoft, mailHome, mailView, removeAccount, runMail, saveSettings, setAccountEnabled, setFollowUp, startMicrosoft } from "@/lib/mailAgent";

export const dynamic = "force-dynamic";

/** The home on older code answers 404 with a whole HTML page: say what it means instead. */
const said = (e: unknown, home: { label: string }) => {
  const m = (e as Error).message ?? String(e);
  return /^404/.test(m) ? `${home.label} doesn't have the email agent yet (it runs an older version of Daedalus): update it in Fleet → Versions.` : m.slice(0, 400);
};

/**
 * The email agent (rule 141). It runs on the agents' home (the Work home), which alone holds the mailbox sign-ins.
 * GET → { home, settings, accounts (no secrets), pending, followups, activity, reports, signIn }
 * POST { action: "add-app-password", provider: "gmail"|"icloud", address, secret, label? }   (at a machine only: never
 *        through the web front; another machine passes it to the home over the LAN only)
 * POST { action: "ms-start", label } → { userCode, url } · { action: "ms-poll" } → { done, account? }
 * POST { action: "settings", clientId?, policy?: { file, trashJunk, unsubscribe: "auto"|"ask"|"off", minSure }, folders?,
 *        protectedSenders?, reportHour?, everyMinutes?, enabled? }
 * POST { action: "decide", id, yes } · { action: "followup", id, status: "done"|"dismissed"|"open" }
 * POST { action: "put-back", id, keepSender? } a filed / trashed message back to the inbox, never moved again (rule 151)
 * POST { action: "trust", id }   end a new mailbox's trial: it acts by the policy from now on (rule 151)
 * POST { action: "run", backlogDays? } · { action: "remove-account", id } · { action: "account-on", id, on }
 * Everything is the owner's alone.
 */
export async function GET(req: Request) {
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "Email is the owner's alone." }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const home = await mailHome();
  try {
    if (!q.get("local") && !home.isThis) {
      const { peerFetch } = await import("@/lib/peer");
      const r = (await peerFetch(home.host, `/peer/talos-get?path=${encodeURIComponent("/api/mail?local=1")}`, { timeoutMs: 20_000, force: true, lanOnly: true })) as Record<string, unknown>;
      if (typeof r?.error === "string") return Response.json({ error: said(new Error(r.error), home), home }, { status: 502 });
      return Response.json({ ...r, home });
    }
    return Response.json({ home, ...(await mailView()) });
  } catch (e) {
    return Response.json({ error: said(e, home), home }, { status: 502 });
  }
}

export async function POST(req: Request) {
  const me = await actorOf(req);
  if (me.role !== "owner") return Response.json({ error: "Email is the owner's alone." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const q = new URL(req.url).searchParams;
  // a mailbox password never travels through the web front (rule 55's keys): type it at one of your machines
  if (b.action === "add-app-password" && req.headers.get("x-mc-web-front") === "1")
    return Response.json({ error: "For your safety an app password can't be sent through the web front. Add it on one of your machines' own screens." }, { status: 403 });
  const home = await mailHome();
  try {
    if (!q.get("local") && !home.isThis) {
      const [{ peerFetch }, crypto] = await Promise.all([import("@/lib/peer"), import("crypto")]);
      const id = crypto.randomBytes(6).toString("hex");
      // LAN only: a password must not go through the web front's relay
      return Response.json(await peerFetch(home.host, "/peer/talos-call", { body: { id, method: "POST", path: "/api/mail?local=1", body: b, summary: `Email: ${String(b.action ?? "?")}` }, timeoutMs: 120_000, force: true, lanOnly: true }));
    }
    switch (b.action) {
      case "add-app-password":
        return Response.json({ account: await addAppPasswordAccount({ provider: b.provider === "icloud" ? "icloud" : "gmail", address: String(b.address ?? ""), secret: String(b.secret ?? ""), label: typeof b.label === "string" ? b.label : undefined }) });
      case "ms-start":
        return Response.json(await startMicrosoft(String(b.label ?? "")));
      case "ms-poll":
        return Response.json(await finishMicrosoft());
      case "settings": {
        const patch: Record<string, unknown> = {};
        for (const k of ["clientId", "policy", "folders", "protectedSenders", "reportHour", "everyMinutes", "enabled"]) if (k in b) patch[k] = b[k];
        return Response.json({ settings: await saveSettings(patch) });
      }
      case "decide":
        return Response.json({ said: await decidePending(String(b.id ?? ""), b.yes === true) });
      case "put-back":
        return Response.json({ said: await putBack(String(b.id ?? ""), b.keepSender === true) });
      case "trust":
        return Response.json({ said: await trustAccount(String(b.id ?? "")) });
      case "followup":
        await setFollowUp(String(b.id ?? ""), b.status === "done" ? "done" : b.status === "dismissed" ? "dismissed" : "open");
        return Response.json({ ok: true });
      case "run":
        return Response.json(await runMail({ force: true, backlogDays: typeof b.backlogDays === "number" ? Math.max(1, Math.min(90, b.backlogDays)) : undefined }));
      case "remove-account":
        await removeAccount(String(b.id ?? ""));
        return Response.json({ ok: true });
      case "account-on":
        await setAccountEnabled(String(b.id ?? ""), b.on === true);
        return Response.json({ ok: true });
      default:
        return Response.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: said(e, home) }, { status: (e as { status?: number }).status ?? 500 });
  }
}
