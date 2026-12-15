// Runs the Excellent engine. Every engine command exits 0 and prints JSON ({"ok":false,"error":"…"} on failure).

import { execFile } from "node:child_process";

export function run(engine, args, { env = process.env, timeoutMs = 120_000, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      engine,
      args,
      { env, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        const text = String(stdout || "").trim();
        if (!text) {
          const why = err?.killed ? `it took longer than ${Math.round(timeoutMs / 1000)} s` : err?.message || "no answer";
          return resolve({ ok: false, error: `The engine didn't answer: ${why}` });
        }
        try {
          resolve(JSON.parse(text.split("\n").filter(Boolean).pop()));
        } catch {
          resolve({ ok: false, error: "The engine printed something that isn't JSON." });
        }
      },
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

/** `{ ok, version, stateDir, recallAvailable }` */
export const version = (engine, opts) => run(engine, ["version"], opts);
export const status = (engine, opts) => run(engine, ["recall", "status", "--json"], opts);
export const stop = (engine, opts) => run(engine, ["recall", "stop", "--json"], { timeoutMs: 120_000, ...opts });
export const ingest = (engine, budgetMs, opts) =>
  run(engine, ["recall", "ingest", "--json", "--budget-ms", String(budgetMs)], { timeoutMs: budgetMs + 120_000, ...opts });
export const search = (engine, query, opts) =>
  run(engine, ["recall", "search", "--json", "--limit", "5"], { input: query, ...opts });

/** An engine from before `recall setup` answers with its usage line, which doesn't list `setup`. */
export function setupUnsupported(r) {
  const e = String(r?.error || "");
  return r?.ok === false && e.startsWith("usage: excellent-engine recall") && !/\bsetup\b/.test(e);
}

/**
 * Turns Recall on for the chosen agents. `recall setup` (engine 1.9 and later) also installs the indexing schedule.
 * Only the app's own engine may fall back to `recall connect` when it predates `setup`: the app keeps its own schedule.
 */
export async function setup(engine, agents, { appOwnsSchedule = false, sessionBrief = false, ...opts } = {}) {
  const which = agents.length === 2 ? "all" : agents[0];
  // The SessionStart memory hook is opt-in. Without the flag, setup leaves each agent's brief setting alone.
  const args = ["recall", "setup", "--json", "--agent", which, ...(sessionBrief ? ["--session-brief"] : [])];
  const r = await run(engine, args, { timeoutMs: 180_000, ...opts });
  if (!setupUnsupported(r)) return { ...r, via: "setup" };
  if (!appOwnsSchedule) {
    return { ok: false, via: "setup", unsupported: true, error: "This Recall engine is too old for the installer. Run npx excellent-recall update." };
  }
  const out = { ok: true, via: "connect", schedule: "app", scheduleNote: null, agents: {} };
  for (const a of agents) {
    const c = await run(engine, ["recall", "connect", "--agent", a, "--json"], { timeoutMs: 120_000, ...opts });
    if (c.agents?.[a]) out.agents[a] = c.agents[a];
    if (!c.ok) {
      out.ok = false;
      out.error = c.error || `Recall couldn't connect ${a}.`;
    }
  }
  return out;
}

export const disconnect = (engine, agent, opts) =>
  run(engine, ["recall", "disconnect", "--agent", agent, "--json"], { timeoutMs: 120_000, ...opts });

export function compareVersions(a, b) {
  const pa = String(a || "0").split(".").map(Number);
  const pb = String(b || "0").split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
