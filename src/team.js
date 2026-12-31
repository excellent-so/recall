// `excellent team …`: passes every argument straight through to `excellent-engine team …` and prints its JSON
// stdout and exit code unchanged (docs/features/F-teams-engine-json.md). Stdin is inherited so `team join` /
// `team recover` can read piped secrets without blocking when stdin is closed.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { appEngine, installedEnginePath, isExecutable } from "./platform.js";

const NO_ENGINE = "No Excellent engine found. Run npx -y excellent-recall --yes first, or install the Excellent app.";

/** Extracts optional `--engine <path>` from argv without mutating the rest. */
function splitEngineFlag(argv) {
  let explicit = null;
  const pass = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { pass.push(...argv.slice(i)); break; }
    if (a === "--engine") explicit = argv[++i] ?? "";
    else if (a.startsWith("--engine=")) explicit = a.slice("--engine=".length);
    else pass.push(a);
  }
  return { explicit, pass };
}

/** Finds the engine binary: EXCELLENT_TEST_BIN, explicit --engine, app engine, support engine, or ~/.local/bin. */
export function findTeamEngine(explicit, env = process.env, home = env.HOME || homedir()) {
  if (explicit !== null) return isExecutable(explicit) ? explicit : null;
  if (env.EXCELLENT_TEST_BIN && isExecutable(env.EXCELLENT_TEST_BIN)) return env.EXCELLENT_TEST_BIN;
  const app = appEngine(env, home);
  if (app) return app;
  if (env.EXCELLENT_RECALL_APP_ENGINE === undefined) {
    const support = join(home, "Library/Application Support/so.excellent.watch/bin/excellent-engine");
    if (isExecutable(support)) return support;
  }
  const installed = installedEnginePath(env, home);
  return isExecutable(installed) ? installed : null;
}

export async function teamMain(argv, { env = process.env, home = env.HOME || homedir() } = {}) {
  const { explicit, pass } = splitEngineFlag(argv);
  const engine = findTeamEngine(explicit, env, home);
  if (!engine) {
    const error = explicit !== null ? `No Excellent engine at ${explicit}.` : NO_ENGINE;
    process.stdout.write(`${JSON.stringify({ ok: false, error })}\n`);
    return 1;
  }
  const child = spawn(engine, ["team", ...pass], { env: { ...env, HOME: home }, stdio: ["inherit", "inherit", "inherit"] });
  const forward = (sig) => {
    try {
      child.kill(sig);
    } catch {}
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, forward);
  try {
    return await new Promise((resolve) => {
      child.on("error", (e) => {
        process.stdout.write(`${JSON.stringify({ ok: false, error: `The engine didn't start: ${e.message}` })}\n`);
        resolve(1);
      });
      child.on("close", (code, sig) => resolve(code ?? (sig === "SIGTERM" ? 143 : sig === "SIGHUP" ? 129 : 130)));
    });
  } finally {
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(s, forward);
  }
}
