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
export const search = (engine, query, opts) =>
  run(engine, ["recall", "search", "--json", "--limit", "5"], { input: query, ...opts });

export function compareVersions(a, b) {
  const pa = String(a || "0").split(".").map(Number);
  const pb = String(b || "0").split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
