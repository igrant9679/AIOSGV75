import { notifyView } from "@/lib/notifyLog";
import { alertsTold, cleanSpan, foldPassedOn } from "@/lib/notifyLogRules";
import { actorOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Notifications sent (rule 113): every phone notification and Telegram message any machine of this network sent, and
 * whether it got through. Use it to answer "did the alert reach my phone / Telegram?", "what did Daedalus tell me
 * last night?", "why didn't I get a notification?".
 * GET [?span=7d|24h|3] [&channel=phone|telegram] [&failed=1] [&q=words] [&local=1]
 *   → { entries[] {at, channel, what, tag, ok, detail, host, label}, counts {phone, telegram, failed: records}, told {alerts, failed: an alert sent both ways is one}, machines[] {host, label, publishedAt, self} }
 *   span: how far back (1 hour to 30 days, 7 days by default). This machine's sends are live; another machine's appear once it
 *   has shared them (within about 2 minutes; `machines` says how old each machine's copy is). `ok` for a phone notification
 *   means at least one device's push service accepted it; for Telegram, that Telegram accepted it. `passed` ("home" | "own"), on a
 *   managed network: it went to the owner through their own network, or that network sends its own; not a failure. The owner's only.
 */
export async function GET(req: Request) {
  try {
    const me = await actorOf(req);
    if (me.role !== "owner") return Response.json({ error: "The notifications log is the owner's." }, { status: 403 });
    const u = new URL(req.url).searchParams;
    const view = await notifyView(cleanSpan(u.get("span")), { localOnly: u.get("local") === "1" });
    // rule 225: a network whose alerts the owner's own one passes on says that, instead of three failures per alert
    if ((await import("@/lib/netAlerts").then((m) => m.homeAskedAt()).catch(() => null)) !== null) {
      const { alertsOf } = await import("@/lib/netAlertRules");
      view.entries = foldPassedOn(view.entries, (e) => alertsOf(e).length > 0);
    }
    const missed = (e: { ok: boolean; passed?: string }) => !e.ok && !e.passed;
    view.counts = { phone: view.entries.filter((e) => e.channel === "phone").length, telegram: view.entries.filter((e) => e.channel === "telegram").length, failed: view.entries.filter(missed).length };
    view.told = alertsTold(view.entries);
    const channel = u.get("channel");
    const q = (u.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    view.entries = view.entries.filter(
      (e) =>
        (channel !== "phone" && channel !== "telegram" ? true : e.channel === channel) &&
        (u.get("failed") === "1" ? missed(e) : true) &&
        q.every((w) => `${e.what} ${e.detail} ${e.tag ?? ""} ${e.label ?? ""}`.toLowerCase().includes(w)),
    );
    return Response.json(view);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
