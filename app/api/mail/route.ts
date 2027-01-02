import { answerParts } from "@/lib/answerParts";
import { actorOf } from "@/lib/people";
import { homeError } from "@/lib/agentHome";
import { keepsDownDone, stopTelling, moveOught, notOver, addAppPasswordAccount, answerInvite, mailFolders, moveRule, putRule, removeRule, runRule, saveRule, sendToLevelup, setRuleOn, tryRule, cleanoutApply, cleanoutPutBack, cleanoutScan, decideMany, decidePending, lookDone, tellNextTime, setImportant, putBack, trustAccount, finishMicrosoft, mailHome, mailView, removeAccount, runMail, saveSettings, renameAccount, setAccountEnabled, setFollowUp, startMicrosoft } from "@/lib/mailAgent";

export const dynamic = "force-dynamic";

const habits = () => import("@/lib/mailHabits");
const idsOf = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").slice(0, 100);

/** The home on older code answers 404 with a whole HTML page: say what it means instead (homeError). */
const said = (e: unknown, home: { label: string } | null) => homeError(e, home ?? { label: "The agents' home" }, "the email agent");

/**
 * The email agent (rule 141). It runs on the agents' home (the Work home), which alone holds the mailbox sign-ins.
 * GET → { home, settings, accounts (no secrets), pending, followups, activity, reports, signIn }
 * POST { action: "add-app-password", provider: "gmail"|"icloud", address, secret, label? }   (at a machine only: never
 *        through the web front; another machine passes it to the home over the LAN only)
 *        Any number of mailboxes, also several of one kind; an address that is connected already keeps its name, rules and
 *        settings and only gets the new sign-in
 * POST { action: "ms-start", label, id? } → { userCode, url } · { action: "ms-poll" } → { done, account?, said? }   id = sign in
 *        to that mailbox again
 * POST { action: "settings", clientId?, policy?: { file, trashJunk, unsubscribe: "auto"|"ask"|"off", minSure }, folders?,
 *        protectedSenders?, reportHour?, everyMinutes?, enabled?, vips?, tellFailed?: [senders whose failure notices are told at once], alerts?, money?: { levelup }, suggest? }
 * POST { action: "decide", id, yes, remember?: "always"|"never", folder?: file it here instead of where it was suggested }   a waiting email: yes does it; remember "always" also
 *        saves a rule so that sender's mail is handled that way from now on without asking, "never" leaves it and never
 *        asks about that sender again
 * POST { action: "decide-many", ids: [waiting emails], yes, folder? }   one answer for up to 100 of them → { said, done, gone, failed, left: senders unsubscribed from, links: senders that only let you leave on their own page }
 * POST { action: "look-done", ids: [...] }   mail that may need a look (a failure notice, an important one from a stranger,
 *        one that couldn't be sorted) leaves the list; the email stays in the inbox
 * POST { action: "look-tell", id }   tell the owner at once when that sender reports a failure again
 * POST { action: "rule-save", rule: { id?, name?, on?, accounts?: [mailbox ids], from?, to?, subject?, words?, not?, action: "file"|"trash"|"leave",
 *        folder?, read?, tell?, security? } }   the owner's rules for mail (rule 243): a new one goes to the top of the list, one
 *        with an id is changed where it stands. from / to: addresses, @domains or words of a name; subject / words (anywhere in
 *        the email) / not (none of these): words or phrases, "in quotes" for the exact word; each a list, or text with
 *        commas; folder "Inbox/Clients" is a folder inside the inbox. Every condition that is given must fit, any word inside one will do; the first rule that fits counts
 * POST { action: "rule-try", rule, days? }   which mail in the inbox a rule would take; changes nothing
 * POST { action: "rule-ideas", from? }   what suggestions for a rule are counted from (rule 328): that sender's and their
 *        company's mail of the last half year in every folder, the inbox lately, your own addresses; headers only, kept nowhere.
 *        lib/mailIdeaRules.ts turns it into folders, fields and whole rules
 * POST { action: "rule-words", asked?, from?, subject? }   a rule written by Claude from the owner's own words, or ideas for one
 *        email; an answer to look at ({ ideas: [{ title, why, rule, isNew? }], say }), nothing is saved
 * POST { action: "rule-run", id, days? }   use a saved rule on the mail already in the inbox (runs on; GET shows `ruleRun`)
 * POST { action: "rule-on", id, on } · { action: "rule-move", id, dir: "up"|"down"|"top" } · { action: "rule-remove", id }
 * POST { action: "rule-add", sender: address|"@domain", rule: "file"|"trash"|"leave", folder? }   the short form for one sender
 * POST { action: "suggest-use", id }   take one of the rules suggested from how the owner sorts their mail (GET shows them as
 *        `suggest.items`: { id, kind: "file"|"trash"|"always"|"keep"|"narrow"|"drop"|"off", rule, why, count }): it becomes the last
 *        rule, or changes the rule it is about · { action: "suggest-use-many", ids } several of kind "trash" or "file" at
 *        once: one rule per place for all those senders · { action: "suggest-no", id } never suggest it again ("suggest-back": offer the
 *        ones turned down again) · { action: "suggest-look" }
 *        look through the mailboxes' folders now (headers only; by itself once a week, off with settings suggest: false)
 * POST { action: "folders", fresh? }   the folders mail can go to: { boxes: [{ id, label, folders, odd? }] per mailbox,
 *        extra: the ones Daedalus files into }; "Inbox/…" is inside the inbox. fresh: read them now, not from memory
 * POST { action: "invite", id, answer: "accept"|"decline"|"dismiss"|"levelup", levelup? }   a meeting invite: accept or
 *        decline sends the answer to the organizer (the owner's tap only); accept also puts it on the LevelUp calendar
 *        unless levelup is false; "levelup" only adds it to LevelUp's calendar
 * POST { action: "to-levelup", what: "important"|"followup"|"invite", id }   one email item as a LevelUp task (an
 *        invite as a calendar event)
 * · { action: "followup", id, status: "done"|"dismissed"|"open" }
 * POST { action: "put-back", id, keepSender? } a filed / trashed message back to the inbox, never moved again (rule 151)
 * POST { action: "move-ought", ids }   emails moved while their sender couldn't be read, on to where the owner's rule puts them (rule 330)
 * POST { action: "trust", id }   end a new mailbox's trial: it acts by the policy from now on (rule 151)
 * POST { action: "important", id, ids?, status: "done"|"dismissed"|"open" }   an important email the agent told you about
 *        (ids: every email its line stands for, rule 334) · { action: "not-over", id } one a later email had settled is open again
 *        · { action: "rule-quiet", id } an important email that only a rule of the owner's has told (rule 363): the rule stops telling about this sender
 *        · { action: "keeps-down-done", host } a website that keeps going down (rule 358): off the lists until it has happened three more times
 * POST { action: "cleanout-scan", account, days? }   the marketing clear-out: list a mailbox's bulk senders (headers only;
 *        runs in the background, GET shows `cleanout`) · { action: "cleanout-apply", account, keys: [sender addresses],
 *        unsubscribe } unsubscribe from and file every inbox message of the ticked senders into Promotions (never deleted)
 *      · { action: "cleanout-put-back", id } one sender's cleared mail back to the inbox
 * POST { action: "run", backlogDays? } · { action: "remove-account", id } · { action: "account-on", id, on }
 * POST { action: "account-label", id, label }   what the owner calls a mailbox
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
      return answerParts(req, { ...r, home });
    }
    return answerParts(req, { home, ...(await mailView()) });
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
      // over the LAN only: a password must not go through the web front's relay. Written down on this end too (rule 35)
      const { homePost } = await import("@/lib/agentHome");
      return Response.json(await homePost(home, "/api/mail?local=1", b, `Email: ${String(b.action ?? "?")}`));
    }
    switch (b.action) {
      case "add-app-password":
        return Response.json(await addAppPasswordAccount({ provider: b.provider === "icloud" ? "icloud" : "gmail", address: String(b.address ?? ""), secret: String(b.secret ?? ""), label: typeof b.label === "string" ? b.label : undefined }));
      case "ms-start":
        return Response.json(await startMicrosoft(String(b.label ?? ""), typeof b.id === "string" ? b.id : undefined));
      case "ms-poll":
        return Response.json(await finishMicrosoft());
      case "settings": {
        const patch: Record<string, unknown> = {};
        for (const k of ["clientId", "policy", "folders", "protectedSenders", "reportHour", "everyMinutes", "enabled", "vips", "tellFailed", "alerts", "money", "suggest", "sender"]) if (k in b) patch[k] = b[k];
        return Response.json({ settings: await saveSettings(patch) });
      }
      case "decide":
        return Response.json({ said: await decidePending(String(b.id ?? ""), b.yes === true, b.remember === "always" || b.remember === "never" ? b.remember : undefined, typeof b.folder === "string" ? b.folder : undefined) });
      case "decide-many":
        return Response.json(await decideMany(idsOf(b.ids), b.yes === true, typeof b.folder === "string" ? b.folder : undefined));
      case "look-done":
        return Response.json({ said: await lookDone(idsOf(b.ids)) });
      case "look-tell":
        return Response.json({ said: await tellNextTime(String(b.id ?? "")) });
      case "rule-add": {
        const rule = b.rule === "file" || b.rule === "trash" || b.rule === "leave" ? b.rule : null;
        if (!rule) return Response.json({ error: "rule is file, trash or leave." }, { status: 400 });
        return Response.json({ rules: await saveRule({ sender: String(b.sender ?? ""), action: rule, ...(typeof b.folder === "string" && b.folder ? { folder: b.folder } : {}), at: Date.now() }) });
      }
      case "rule-remove":
        return Response.json({ rules: await removeRule({ id: typeof b.id === "string" ? b.id : undefined, sender: typeof b.sender === "string" ? b.sender : undefined }) });
      case "rule-save":
        return Response.json(await putRule(b.rule));
      case "rule-try":
        return Response.json({ tried: await tryRule(b.rule, typeof b.days === "number" ? b.days : undefined) });
      case "rule-ideas":
        return Response.json({ ideas: await (await import("@/lib/mailIdeas")).ruleIdeas(b.from) });
      case "rule-words":
        return Response.json(await (await import("@/lib/mailIdeas")).ruleWords({ asked: b.asked, from: b.from, subject: b.subject }));
      case "rule-run":
        return Response.json({ said: await runRule(String(b.id ?? ""), typeof b.days === "number" ? b.days : undefined) });
      case "rule-on":
        return Response.json({ rules: await setRuleOn(String(b.id ?? ""), b.on === true) });
      case "rule-quiet":
        return Response.json({ said: await stopTelling(String(b.id ?? "")) });
      case "rule-move": {
        const dir = b.dir === "up" || b.dir === "down" || b.dir === "top" ? b.dir : null;
        if (!dir) return Response.json({ error: "dir is up, down or top." }, { status: 400 });
        return Response.json({ rules: await moveRule(String(b.id ?? ""), dir) });
      }
      case "suggest-use":
        return Response.json(await (await habits()).takeSuggestion(String(b.id ?? "")));
      case "suggest-use-many":
        return Response.json(await (await habits()).takeMany(idsOf(b.ids)));
      case "suggest-no":
        return Response.json({ said: await (await habits()).dismissSuggestion(String(b.id ?? "")) });
      case "suggest-back":
        return Response.json({ said: await (await habits()).bringBack() });
      case "suggest-look":
        return Response.json({ said: await (await habits()).lookNow() });
      case "folders":
        return Response.json(await mailFolders(b.fresh === true));
      case "invite": {
        const answer = b.answer === "accept" || b.answer === "decline" || b.answer === "dismiss" || b.answer === "levelup" ? b.answer : null;
        if (!answer) return Response.json({ error: "answer is accept, decline, dismiss or levelup." }, { status: 400 });
        return Response.json({ said: await answerInvite(String(b.id ?? ""), answer, b.levelup !== false) });
      }
      case "to-levelup": {
        const what = b.what === "important" || b.what === "followup" || b.what === "invite" ? b.what : null;
        if (!what) return Response.json({ error: "what is important, followup or invite." }, { status: 400 });
        return Response.json({ said: await sendToLevelup(what, String(b.id ?? "")) });
      }
      case "move-ought":
        return Response.json(await moveOught(idsOf(b.ids)));
      case "put-back":
        return Response.json({ said: await putBack(String(b.id ?? ""), b.keepSender === true) });
      case "trust":
        return Response.json({ said: await trustAccount(String(b.id ?? "")) });
      case "followup":
        await setFollowUp(String(b.id ?? ""), b.status === "done" ? "done" : b.status === "dismissed" ? "dismissed" : "open");
        return Response.json({ ok: true });
      case "important":
        await setImportant([String(b.id ?? ""), ...idsOf(b.ids)], b.status === "done" ? "done" : b.status === "dismissed" ? "dismissed" : "open");
        return Response.json({ ok: true });
      case "not-over":
        return Response.json({ said: await notOver(String(b.id ?? "")) });
      case "keeps-down-done":
        return Response.json({ said: await keepsDownDone(String(b.host ?? "")) });
      case "cleanout-scan":
        return Response.json({ said: await cleanoutScan(String(b.account ?? ""), typeof b.days === "number" ? b.days : 180) });
      case "cleanout-apply":
        return Response.json({ said: await cleanoutApply(String(b.account ?? ""), Array.isArray(b.keys) ? b.keys.map((x) => String(x).toLowerCase()).slice(0, 500) : [], b.unsubscribe === true) });
      case "cleanout-put-back":
        return Response.json({ said: await cleanoutPutBack(String(b.id ?? "")) });
      case "run":
        return Response.json(await runMail({ force: true, backlogDays: typeof b.backlogDays === "number" ? Math.max(1, Math.min(90, b.backlogDays)) : undefined }));
      case "remove-account":
        await removeAccount(String(b.id ?? ""));
        return Response.json({ ok: true });
      case "account-label":
        return Response.json({ said: await renameAccount(String(b.id ?? ""), b.label) });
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
