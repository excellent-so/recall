// excellent join [pack|plan|prove|status|uninstall|keys|team|messages|nearby|help]   (docs/features/F-join.md)
//
// A launcher: join itself lives in the Excellent engine (`excellent-engine recall join`, engine/src/recall/join), the one
// implementation the Mac app drives too (T-1086). This finds the engine, runs it, and at a terminal shows its event
// stream (v1: one JSON object per line) as words and asks its questions; without a terminal it only shows the words and
// every question takes its default, as before. `--json` (the app's stream) passes straight through.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { appEngine, installedEnginePath, isExecutable } from "../platform.js";

/**
 * Variables the coding agents set in the shells they run commands in. The engine refuses changes from such a shell
 * (it plans with --dry-run and reports); the tests clear them to play the person.
 */
export const AGENT_MARKERS = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "AI_AGENT", "CODEX_SANDBOX", "CODEX_THREAD_ID", "CODEX_CI",
  "ANTIGRAVITY_AGENT", "ANTIGRAVITY_CONVERSATION_ID", "GEMINI_CLI", "GROK_AGENT", "GROK_AGENT_ID", "GROK_SESSION_ID", "GROK_HOOK_EVENT",
  "CURSOR_AGENT", "DEVIN_PROJECT_DIR"]; // the engine's list (engine/src/recall/msg.rs)

const NO_ENGINE = "No Excellent engine on this Mac. Install the Excellent app first (or npx -y excellent-recall, which installs the engine), then run excellent join again.";

/** The engine that runs join: EXCELLENT_TEST_BIN (tests), else --engine, else the app's, else ~/.local/bin. */
export function findEngine(argv, env, home) {
  if (env.EXCELLENT_TEST_BIN && isExecutable(env.EXCELLENT_TEST_BIN)) return env.EXCELLENT_TEST_BIN;
  const i = argv.indexOf("--engine");
  if (i >= 0 && argv[i + 1] && isExecutable(argv[i + 1])) return argv[i + 1];
  const installed = installedEnginePath(env, home);
  return appEngine(env, home) || (isExecutable(installed) ? installed : null);
}

/** A hidden line from the terminal (a recovery key, an invite). Never echoed, not even on a redraw; never stored. */
function readHidden(question) {
  process.stdout.write(question);
  return prompt("", { hidden: true });
}

/** One question at the terminal. `withdraw()` ends it early (the other Mac went away): its answer is then null. */
function prompt(question, { hidden = false } = {}) {
  let rl;
  let settle;
  const answer = new Promise((resolve) => {
    settle = resolve;
    rl = createInterface({ input: process.stdin, output: process.stdout, terminal: hidden || undefined });
    if (hidden) rl._writeToOutput = () => {};
    // ^C in a prompt reaches readline, not the process group: raise it, and joinMain passes it to the engine
    rl.on("SIGINT", () => process.kill(process.pid, "SIGINT"));
    rl.once("close", () => resolve(undefined));
    rl.question(question, (a) => {
      if (hidden) process.stdout.write("\n");
      resolve(a);
    });
  });
  return {
    answer: answer.finally(() => rl.close()),
    withdraw() {
      process.stdout.write("\n");
      settle(null);
    },
  };
}

const yesNo = (a, def) => {
  if (a === undefined) return false; // end of input: no
  const s = String(a).trim().toLowerCase();
  return s ? s === "y" || s === "yes" : def;
};

/** An engine answer that isn't an event: a usage error, or an engine from before join. */
const notEvent = (e) => e && typeof e === "object" && !e.event && e.ok === false;

/** Shows the engine's events at a terminal and answers its questions on its stdin. Resolves with a usage error, if any. */
function renderTerminal(child, { out = process.stdout, err = process.stderr } = {}) {
  const open = new Map(); // ask id -> prompt
  const gone = new Set(); // ask ids withdrawn before their prompt opened
  const answer = (id, value) => {
    if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify({ answer: id, value })}\n`);
  };
  let queue = Promise.resolve(); // one question at a time, in order
  let usage = null;
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    if (notEvent(e)) usage = e;
    if (!e || typeof e !== "object" || !e.event) return;
    if (e.event === "log") return (e.level === "warn" ? err : out).write(`${e.text ?? ""}\n`);
    if (e.event === "withdrawn") {
      const q = open.get(e.ask);
      if (!q) gone.add(e.ask);
      else {
        open.delete(e.ask);
        q.withdraw();
        out.write("  The other Mac stopped pairing: question withdrawn.\n");
      }
      return;
    }
    if (!e.ask) return;
    queue = queue.then(async () => {
      if (child.exitCode !== null || child.signalCode !== null || gone.has(e.ask)) return;
      const secret = e.event === "secret";
      const pick = e.event === "pick";
      const def = e.default === true;
      const q = secret
        ? readHidden(e.text || `${e.label || "Secret"}: `)
        : prompt(pick ? e.text || "Which one? " : `${e.text || "Continue?"} ${def ? "[Y/n]" : "[y/N]"} `);
      open.set(e.ask, q);
      const a = await q.answer;
      open.delete(e.ask);
      if (a === null) return; // withdrawn
      answer(e.ask, secret ? (a ?? "") : pick ? String(a ?? "") : yesNo(a, def));
    });
  });
  child.on("close", () => {
    for (const q of open.values()) q.withdraw();
    open.clear();
  });
  return new Promise((resolve) => rl.on("close", () => resolve(usage)));
}

/** Shows only the words (no terminal: nobody answers; the engine takes every default). */
function renderPlain(child, { out = process.stdout, err = process.stderr } = {}) {
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let usage = null;
  rl.on("line", (line) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    if (notEvent(e)) usage = e;
    else if (e?.event === "log") (e.level === "warn" ? err : out).write(`${e.text ?? ""}\n`);
  });
  return new Promise((resolve) => rl.on("close", () => resolve(usage)));
}

/** `excellent join …`: runs the engine's join. `env`, `home` and `tty` for tests. Returns the exit code. */
export async function joinMain(argv, { env = process.env, home = env.HOME || homedir(), tty = !!(process.stdin.isTTY && process.stdout.isTTY) } = {}) {
  const engine = findEngine(argv, env, home);
  const json = argv.includes("--json");
  if (!engine) {
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: NO_ENGINE })}\n`);
    else process.stderr.write(`${NO_ENGINE}\n`);
    return 1;
  }
  const terminal = !json && tty;
  const args = ["recall", "join", ...argv, ...(terminal ? ["--json", "--terminal"] : [])];
  // the app's stream (--json) is the app's: stdin and stdout pass straight through. Without a terminal, `join team`
  // reads the invite piped in; nothing else reads stdin.
  const stdin = json ? "inherit" : terminal ? "pipe" : argv.includes("team") ? "inherit" : "ignore";
  const child = spawn(engine, args, { env: { ...env, HOME: home }, stdio: [stdin, json ? "inherit" : "pipe", "inherit"] });
  // a signal to this launcher (Ctrl-C in a prompt, kill, the app) goes on to the engine, which stops its children and
  // exits 130/143/129; this waits for it. (Ctrl-C at a plain terminal reaches both: the engine cancels once.)
  const ignore = (sig) => {
    try {
      child.kill(sig);
    } catch {}
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, ignore);
  try {
    const rendered = json ? Promise.resolve(null) : terminal ? renderTerminal(child) : renderPlain(child);
    const code = await new Promise((resolve) => {
      child.on("error", () => resolve(-1));
      child.on("close", (c, sig) => resolve(c ?? (sig === "SIGTERM" ? 143 : sig === "SIGHUP" ? 129 : 130)));
    });
    const usage = await rendered;
    if (code === -1) {
      if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: NO_ENGINE })}\n`);
      else process.stderr.write(`${NO_ENGINE}\n`);
      return 1;
    }
    if (usage) {
      process.stderr.write(`${usage.error}\n`);
      if (usage.usage) process.stdout.write(`${usage.usage}\n`);
      // an engine from before join answers with its recall usage line
      if (/^usage: excellent-engine recall/.test(String(usage.error || ""))) {
        process.stderr.write("This Excellent engine has no join yet: update the app (or npx -y excellent-recall update).\n");
        return 1;
      }
    }
    return code;
  } finally {
    for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(s, ignore);
  }
}
