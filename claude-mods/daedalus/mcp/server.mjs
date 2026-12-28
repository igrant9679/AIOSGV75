#!/usr/bin/env node
// Daedalus for Claude: a small MCP server (stdio, no dependencies) so a Claude session on this machine can
// ask Daedalus things in plain words. It talks only to this machine's own Daedalus at 127.0.0.1:3000.
//
// There is deliberately NO tool that approves a change: `ask` may come back with a proposed change (a card),
// and only the owner can run it, with the Yes button in the Daedalus panel or in Daedalus itself.
import { createInterface } from "node:readline";

const BASE = process.env.DAEDALUS_URL || "http://127.0.0.1:3000";
const TOOLS = [
  {
    name: "ask",
    description:
      "Ask Daedalus, the owner's own control centre for their fleet of AI machines, in plain words: what is running, which sessions are open, what waits on the owner, which machines are up, plan usage, Work tasks; or ask it to do something (start a task, pause the fleet, send work to a machine). It answers, or proposes ONE change that does nothing until the owner approves it. You cannot approve it: tell the owner what was proposed and that the Yes / No buttons are in the Daedalus panel (or on Daedalus's Board).",
    inputSchema: { type: "object", properties: { text: { type: "string", description: "The question or request, in plain words" } }, required: ["text"] },
  },
  {
    name: "status",
    description: "A quick look at the Daedalus fleet without asking a question: how many things are running, waiting on the owner, pending and failed, which machines are up, and the first few items waiting and running.",
    inputSchema: { type: "object", properties: {} },
  },
];

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
async function call(path, body) {
  const r = await fetch(`${BASE}${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) } : { signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(clip(j.error || `Daedalus answered ${r.status}`, 300));
  return j;
}
async function run(name, args) {
  if (name === "ask") {
    const text = clip(args?.text, 2000);
    if (!text) throw new Error("Say what to ask Daedalus.");
    const j = await call("/api/talos", { op: "command", text });
    return j.card ? `${j.say ?? ""}\n\nProposed change (nothing has run). The owner approves or cancels it with the Yes / No buttons in the Daedalus panel within 10 minutes, or later in Daedalus's Inbox:\n${j.card.text ?? ""}` : String(j.say ?? "");
  }
  if (name === "status") {
    const b = await call("/api/board");
    const c = b.counts ?? {};
    const line = (i) => `- ${clip(i.title, 100)} (${[i.kindLabel, i.machine, i.engine].filter(Boolean).join(", ")})`;
    const pick = (s) => (b.items ?? []).filter((i) => i.state === s).slice(0, 6).map(line);
    const ms = b.machines ?? [];
    return [`${c.running ?? 0} running, ${c.waiting ?? 0} waiting on the owner, ${c.pending ?? 0} pending, ${c.failed ?? 0} failed.`, `Machines up: ${ms.filter((m) => m.online).map((m) => m.label).join(", ") || "none"}${ms.some((m) => !m.online) ? `. Off: ${ms.filter((m) => !m.online).map((m) => m.label).join(", ")}` : ""}.`, pick("waiting").length ? `Waiting on the owner:\n${pick("waiting").join("\n")}` : "", pick("running").length ? `Running:\n${pick("running").join("\n")}` : ""].filter(Boolean).join("\n\n");
  }
  throw new Error(`No tool called ${name}.`);
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
createInterface({ input: process.stdin }).on("line", async (raw) => {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m.id === undefined) return; // a notification: nothing to answer
  try {
    if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "daedalus", version: "0.3.0" } } });
    if (m.method === "ping") return send({ jsonrpc: "2.0", id: m.id, result: {} });
    if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
    if (m.method === "tools/call") {
      try {
        const text = await run(m.params?.name, m.params?.arguments ?? {});
        return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
      } catch (e) {
        return send({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: `Daedalus: ${clip(e.message, 300)}. Is Daedalus running on this machine?` }] } });
      }
    }
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } });
  } catch (e) {
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: String(e?.message ?? e) } });
  }
});
