// `excellent threads …` (F-join P1, T-1051, T-1071): a launcher. Every command is the engine's: `recall hook` (delivery),
// `recall msg …` (messages for people, sync-hq to HQ, hooks), `recall issues sync`. Nothing here reads, frames or
// acts on a message.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as E from "./engine.js";

function flags(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (["json", "yes", "peek", "dry-run", "release", "no-brief", "no-pull"].includes(k)) o[k] = true;
      else o[k] = args[++i];
    } else o._.push(a);
  }
  return o;
}

/** The engine: --engine, else the app's, else ~/.local/bin. */
export function engineFor(o, home = homedir()) {
  // an engine that was named is the only one used: never the installed app's (and its live messages) instead
  if (o.engine) return existsSync(o.engine) ? o.engine : null;
  const candidates = [join(home, "Library/Application Support/so.excellent.watch/bin/excellent-engine"), join(home, ".local/bin/excellent-engine")];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let s = "";
    const t = setTimeout(() => resolve(s), 1500);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => { s += d; if (s.length > 1_000_000) { clearTimeout(t); resolve(s); } });
    process.stdin.on("end", () => { clearTimeout(t); resolve(s); });
  });
}

/**
 * `excellent threads hook --agent <name> [--event E] [--format F] [--no-brief] [--no-pull] [--engine <path>]`: the
 * engine's own delivery hook (`recall hook`, T-1071), given the agent's event on stdin. One implementation: the engine
 * frames, caps, formats and pulls. Anything that goes wrong (no engine, an engine too old for `recall hook`, a timeout,
 * odd output) answers {} so the agent's session never fails on it.
 */
export async function hook(o, { env = process.env, stdin } = {}) {
  const engine = engineFor(o);
  if (!engine || !o.agent) return {};
  const input = stdin ?? (await readStdin());
  const args = ["recall", "hook", "--agent", String(o.agent)];
  if (o.event) args.push("--event", String(o.event));
  if (o.format) args.push("--format", String(o.format));
  if (o["no-brief"]) args.push("--no-brief");
  if (o["no-pull"]) args.push("--no-pull");
  return new Promise((resolve) => {
    let child;
    try {
      child = execFile(engine, args, { env, timeout: 9000, maxBuffer: 1 << 20 }, (err, out) => {
        try {
          const v = JSON.parse(String(out ?? "").trim().split("\n").pop() || "{}");
          resolve(v && typeof v === "object" && !Array.isArray(v) && !("ok" in v) && !err ? v : {});
        } catch {
          resolve({});
        }
      });
    } catch {
      return resolve({});
    }
    child.on("error", () => resolve({}));
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });
}

/** `excellent threads sync-hq [--lr <path>] [--dry-run]`: the engine's `recall msg sync-hq` (T-1071). */
export async function syncHq(o, { env = process.env, home = homedir() } = {}) {
  const engine = engineFor(o, home);
  if (!engine) return { ok: false, error: "No Excellent engine found." };
  const args = ["recall", "msg", "sync-hq", "--json"];
  if (o.lr) args.push("--lr", String(o.lr));
  if (o["dry-run"]) args.push("--dry-run");
  return E.run(engine, args, { env, timeoutMs: 600_000 });
}

/**
 * `excellent threads issues [--repo-dir D] [--linear-ok KEY]`: the engine's `recall issues sync` (the repo's open
 * issues from GitHub or Linear with the person's own token, for the repo brief).
 */
export async function syncIssues(o, { env = process.env } = {}) {
  const engine = engineFor(o);
  if (!engine) return { ok: false, error: "No Excellent engine found." };
  const args = ["recall", "issues", "sync", "--repo-dir", o["repo-dir"] || process.cwd()];
  if (o["linear-ok"]) args.push("--linear-ok", String(o["linear-ok"]));
  // a local stand-in for GitHub or Linear (the P3 sim, tests): the engine refuses any base that isn't loopback
  for (const k of ["github-base", "linear-base"]) if (o[k]) args.push(`--${k}`, String(o[k]));
  const r = await E.run(engine, args, { env });
  // a Linear team named in a repo can't be checked against anything: at a terminal the person says yes to it
  const key = !o["linear-ok"] && !o.json && !o.yes && process.stdin.isTTY && JSON.stringify(r?.errors ?? []).match(/--linear-ok ([A-Za-z0-9_-]+)/)?.[1];
  if (!key) return r;
  const { ask } = await import("./ui.js");
  if (!(await ask(`Fetch open issues of Linear team ${key} with your LINEAR_API_KEY?`, false))) return r;
  return E.run(engine, [...args, "--linear-ok", key], { env });
}

/** The engine's `recall msg <sub>`, with the person's terminal as its stdin (`clear` asks the engine for a terminal). */
function passthrough(engine, args) {
  return new Promise((resolve) => {
    const child = spawn(engine, args, { stdio: ["inherit", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.on("error", (e) => resolve({ ok: false, error: `The engine didn't answer: ${e.message}` }));
    child.on("close", () => {
      try { resolve(JSON.parse(out.trim().split("\n").filter(Boolean).pop())); } catch { resolve({ ok: false, error: "The engine printed something that isn't JSON." }); }
    });
  });
}

const USAGE = `usage: excellent threads hook --agent <name> [--event SessionStart|PostToolUse|PreInvocation] [--format claude|antigravity] [--no-brief] [--no-pull] [--engine <path>]
       excellent threads issues [--repo-dir D] [--linear-ok KEY]   (open issues for the repo brief, from .excellent/repo.toml)
       excellent threads sync-hq [--lr <path>] [--dry-run]
       excellent threads send|inbox|sync|hooks|claim|find|thread|log|clear …   (the engine's recall msg, for people)`;

export async function threadsMain(args, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  const [sub, ...rest] = args;
  const o = flags(rest);
  if (sub === "hook") {
    // A hook never fails its agent: any problem prints {} and exits 0.
    try { io.out(`${JSON.stringify(await hook(o))}\n`); } catch { io.out("{}\n"); }
    return 0;
  }
  if (sub === "issues") {
    const r = await syncIssues(o);
    io.out(`${JSON.stringify(r, null, 1)}\n`);
    return r.ok ? 0 : 1;
  }
  if (sub === "sync-hq") {
    const r = await syncHq(o);
    io.out(`${JSON.stringify(r, null, 1)}\n`);
    return r.ok ? 0 : 1;
  }
  if (["send", "inbox", "sync", "hooks", "claim", "find", "thread", "log", "clear"].includes(sub)) {
    const engine = engineFor(o);
    if (!engine) {
      const msg = "No Excellent engine found. Install the app, or pass --engine.";
      if (o.json) io.out(`${JSON.stringify({ ok: false, error: msg })}\n`);
      else io.err(`${msg}\n`);
      return 1;
    }
    const pass = rest.filter((a, i) => !(a === "--engine" || rest[i - 1] === "--engine" || a === "--json" || a === "--yes"));
    const r = await passthrough(engine, ["recall", "msg", sub, ...pass, "--json"]);
    io.out(`${JSON.stringify(r, null, 1)}\n`);
    return r.ok ? 0 : 1;
  }
  if (o.json || args.includes("--json")) io.out(`${JSON.stringify({ ok: false, error: USAGE })}\n`);
  else io.err(`${USAGE}\n`);
  return 2;
}
