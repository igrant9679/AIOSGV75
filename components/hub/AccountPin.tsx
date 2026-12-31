"use client";

import { useEffect, useState } from "react";
import { toolShort } from "@/lib/sessionTools";

interface Acct { key: string; tool: string; account: string; name: string; machines: string[] }

/**
 * Keep a tool on one login (rule 51): a select per tool that has more than one account in the fleet
 * (or already has a choice). The value is { tool: fingerprint }; no entry = any account.
 */
export default function AccountPin({ value, onChange, label = "Accounts" }: { value?: Record<string, string>; onChange: (v: Record<string, string>) => void; label?: string }) {
  const [accounts, setAccounts] = useState<Acct[] | null>(null);
  useEffect(() => {
    let off = false;
    fetch("/api/connections")
      .then((r) => r.json())
      .then((j) => !off && setAccounts(Array.isArray(j.accounts) ? j.accounts : []))
      .catch(() => !off && setAccounts([]));
    return () => {
      off = true;
    };
  }, []);
  if (!accounts) return null;
  const tools = [...new Set(accounts.map((a) => a.tool))].filter((t) => accounts.filter((a) => a.tool === t).length > 1 || value?.[t]);
  if (!tools.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-2" title="Several logins of the same tool are in your fleet. Choose one to keep this work on machines signed in to it; 'any' lets Daedalus pick.">
      <span>{label}:</span>
      {tools.map((t) => (
        <label key={t} className="flex min-w-0 max-w-full items-center gap-1">
          {toolShort(t)}
          <select
            className="min-w-0 max-w-full rounded border border-line bg-transparent px-1 py-0.5 text-[10px] text-ink"
            value={value?.[t] ?? ""}
            onChange={(e) => {
              const next = { ...(value ?? {}) };
              if (e.target.value) next[t] = e.target.value;
              else delete next[t];
              onChange(next);
            }}
          >
            <option value="">any</option>
            {accounts
              .filter((a) => a.tool === t)
              .map((a) => (
                <option key={a.key} value={a.account}>
                  {a.name} ({a.machines.join(", ")})
                </option>
              ))}
            {value?.[t] && !accounts.some((a) => a.tool === t && a.account === value[t]) && <option value={value[t]}>an account no machine is signed in to now</option>}
          </select>
        </label>
      ))}
    </span>
  );
}
