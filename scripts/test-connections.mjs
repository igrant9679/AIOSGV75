/** Rules 51 and 346: what Connections says of a sign-in, a shared key, a lent model and a plan. node --experimental-transform-types scripts/test-connections.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { byRenewal, byState, cardOf, cellSay, keySay, lentSay, listed, loginName, nextRenewal, planSay, renewalsOf, shortModel, withRenewals } = await import("../lib/connectionRules.ts");
const { cardId, cardText, cardEnds } = await import("../lib/signInRules.ts");
const { codexCard } = await import("../lib/codexSignInRules.ts");

const now = new Date(2027, 0, 1, 9, 0).getTime();
const h = 3600e3, d = 24 * h;
const machine = (host, more = {}) => ({ host, label: `The ${host}`, online: true, problem: "soon", checkedAt: now, endsAt: now + 3 * d, latest: true, ...more });
const card = (m, more = {}) => ({ id: cardId(m, null), kind: "fleet", kindLabel: "Sign in again", title: cardText(m, null, now).title, state: "waiting", ...cardEnds(m), ...more });

{
  // the ids are the real cards' own: a change of their shape must not quietly empty the table
  const soon = machine("PC2"), out = machine("PC-3", { problem: "out", since: now - h, endsAt: undefined, latest: undefined });
  assert.deepEqual(cardOf(card(soon).id), { tool: "claude", host: "pc2", soon: true });
  assert.deepEqual(cardOf(card(out).id), { tool: "claude", host: "pc-3" });
  assert.deepEqual(cardOf(codexCard({ ...out, state: "out" }, null, now).id), { tool: "codex", host: "pc-3" });
  assert.equal(cardOf(cardId(soon, "garden")), null, "another network's machine isn't on this table");
  assert.equal(cardOf(codexCard({ ...out, state: "out" }, { id: "garden", name: "Garden" }, now).id), null);
  assert.ok(fs.readFileSync(new URL("../lib/board.ts", import.meta.url), "utf8").includes("id: `fleet:ultra:${p.host}:${b.name}:${b.signIn?.state}:${b.signIn?.since ?? 0}`"), "a Hermes Bot's card still has this id (lib/board.ts): cardOf reads it");
  assert.deepEqual(cardOf("fleet:ultra:PC1:neon:expired:17"), { tool: "hermes", host: "pc1", bot: "neon" });
  assert.equal(cardOf("fleet:ultra:PC1:neon:soon:17").soon, true);
  console.log("ok - a card is put on the machine it is about, by the ids the Board really gives");

  const list = renewalsOf([
    { id: "job:1", kind: "job", kindLabel: "Reply", title: "Not one", state: "waiting" },
    card(soon, { state: "snoozed", snooze: { until: now + 2 * d } }),
    card(machine("PC5"), { state: "snoozed", snooze: { until: now + d } }),
    card(machine("PC6"), { state: "done" }),
    card(out),
  ]);
  assert.deepEqual(list.map((r) => [r.id.split(":")[2], Boolean(r.until), Boolean(r.ends)]), [["PC-3", false, false], ["PC5", true, true], ["PC2", true, true]], "what waits first, then what was put off, the next one back first");
  console.log("ok - the Inbox's sign-in cards, and only those");

  const cell = (host, more = {}) => ({ machine: `The ${host}`, host, online: true, status: "ok", plan: "Max", usedPercent: 40, ...more });
  const [claude, hermes] = withRenewals([{ tool: "claude", machines: [cell("pc2"), cell("PC-3"), cell("PC4")] }, { tool: "hermes", machines: [cell("PC1", { plan: "google-ai-ultra" })] }], [...list, { id: "fleet:ultra:PC1:neon:expired:17" }]);
  assert.deepEqual(claude.machines.map((m) => cellSay(m, now)), [{ mark: "wait", say: "ends by 4 Jan" }, { mark: "wait", say: "needs a sign-in" }, { mark: "ok", say: "signed in" }], "a sign-in that ends this week isn't called ready");
  assert.deepEqual(cellSay(hermes.machines[0], now), { mark: "wait", say: "neon needs a sign-in" });
  assert.equal(cellSay(claude.machines[0], now + 4 * d).say, "ends any day now", "it works until its machine says it doesn't");
  const range = withRenewals([{ tool: "claude", machines: [cell("PC2")] }], renewalsOf([card(machine("PC2", { endsFrom: now + d, latest: undefined }))]));
  assert.equal(cellSay(range[0].machines[0], now).say, "ends from 2 Jan on", "the first day it may end isn't the last one it works");
  assert.deepEqual(renewalsOf([{ ...card(out), href: "/command" }, { ...card(out), href: "/x?signin=1", hrefLabel: "Sign in again" }]).map((r) => r.label), ["Open", "Sign in again"], "the button says what it does in the Inbox");
  const two = withRenewals([{ tool: "hermes", machines: [cell("PC1")] }], [{ id: "fleet:ultra:PC1:one:expired:1" }, { id: "fleet:ultra:PC1:two:soon:1", ends: now + d }]);
  assert.equal(cellSay(two[0].machines[0], now).say, "one needs a sign-in", "the more pressing of two");
  console.log("ok - a machine's sign-in says what its card says");
}

{
  const c = (machine, status, more = {}) => ({ machine, host: machine, online: true, status, ...more });
  assert.deepEqual(cellSay(c("A", "not_set_up", { usedPercent: 0, plan: "Pro" }), now), { mark: "none", say: "not signed in" });
  assert.equal(planSay("codex", c("A", "not_set_up", { plan: "Pro" })), undefined, "no plan where it isn't signed in");
  assert.equal(planSay("hermes", c("A", "unknown", { plan: "google-ai-ultra" })), "Google AI Ultra");
  assert.equal(planSay("claude", c("A", "ok", { plan: "Max 20x" })), "Max 20x");
  assert.equal(cellSay(c("A", "unknown"), now).mark, "ok", "signed in is green, whether or not a plan is known");
  assert.equal(cellSay(c("A", "ok", { signedOut: true }), now).say, "signed out");
  assert.deepEqual(byState([c("A", "not_set_up"), c("B", "ok"), c("C", "limited"), c("D", "ok", { online: false }), c("E", "unknown")], now), [
    { mark: "wait", say: "at its limit", machines: ["C"] },
    { mark: "ok", say: "signed in", machines: ["B", "D (off)", "E"] },
    { mark: "none", say: "not signed in", machines: ["A"] },
  ], "every machine once, what needs somebody first");
  console.log("ok - a tool's machines by how they stand");
}

{
  const ms = [{ host: "1", label: "One", primary: true, lan: true }, { host: "2", label: "Two", lan: true }, { host: "3", label: "Three", lan: false }, { host: "4", label: "Four", lan: true }];
  const row = (a, b, c, e) => ({ id: "k", name: "Key", cells: { 1: a, 2: b, 3: c, 4: e } });
  assert.deepEqual(keySay(row("same", "same", "same", "same"), ms), { mark: "ok", say: "the same on all 4 machines", rest: [] });
  assert.deepEqual(keySay(row("same", "same", "missing", "same"), ms), { mark: "ok", say: "the same on 3 of 4 machines", rest: ["none yet on Three (away)"] });
  assert.deepEqual(keySay(row("same", "different", "different", "opted-out"), ms), { mark: "wait", say: "the same on 1 of 4 machines", rest: ["a different one on Two and Three", "disconnected on purpose on Four"] });
  assert.deepEqual(keySay({ id: "k", name: "Key", cells: { 1: "same", 2: "unknown" } }, ms).rest, ["not reported by Two, Three and Four"], "a machine nothing is known of is said, never counted as the same");
  assert.equal(keySay({ id: "k", name: "Key", cells: { 1: "same" } }, ms.slice(0, 1)).say, "the same on its one machine");
  console.log("ok - a key in a line: only the machines where it isn't the same are named");
}

{
  assert.equal(listed([]), ""); assert.equal(listed(["A"]), "A"); assert.equal(listed(["A", "B", "C"]), "A, B and C");
  assert.equal(shortModel("maker/Big-35B-GGUF:Q4"), "Big-35B-GGUF:Q4"); assert.equal(shortModel("gpt-oss:20b"), "gpt-oss:20b");
  assert.deepEqual(lentSay([{ label: "A", localModel: "gpt:1" }, { label: "B", localModel: "maker/Big" }, { label: "C" }, { label: "D", localModel: "maker/Big" }]), [{ model: "Big", machines: ["B", "D"] }, { model: "gpt:1", machines: ["A"] }]);
  assert.equal(loginName("codex", "Team", []), "ChatGPT Team");
  assert.equal(loginName("codex", "Pro", ["ChatGPT Team"]), "ChatGPT Pro", "a number only where two read the same");
  assert.equal(loginName("codex", "Team", ["ChatGPT Team", "ChatGPT Team (2)"]), "ChatGPT Team (3)");
  assert.equal(loginName("gemini", undefined, []), "Gemini"); assert.equal(loginName("glm", "Z.ai", []), "Z.ai"); assert.equal(loginName("x", undefined, []), "Account");
  console.log("ok - a model once with its machines, and a login by its tool and plan");
}

{
  const on = (y, m, day) => new Date(y, m, day).getTime();
  assert.deepEqual(nextRenewal(1, now), { at: on(2027, 0, 1), days: 0 });
  assert.deepEqual(nextRenewal(31, on(2027, 1, 10)), { at: on(2027, 1, 28), days: 18 }, "the last day of a shorter month");
  assert.equal(nextRenewal(5, on(2026, 11, 20)).at, on(2027, 0, 5), "over the year's end");
  assert.equal(nextRenewal(20, on(2027, 2, 1)).days, 19, "the clocks change in between");
  assert.deepEqual(byRenewal([{ id: "a", name: "B none", monthly: 1 }, { id: "b", name: "A late", monthly: 1, renewDay: 30 }, { id: "c", name: "C soon", monthly: 1, renewDay: 2 }], now).map((p) => p.id), ["c", "b", "a"]);
  console.log("ok - the next plan to renew first");
}
