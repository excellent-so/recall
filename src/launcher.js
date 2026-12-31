// npx -y excellent-recall: a launcher. Recall's installer runs in the engine (`excellent-engine recall npx …`,
// engine/src/recall/rest/installer.rs); this file finds the right engine, or fetches a first one from Excellent's
// signed release (download.js, signature checked before it runs), and passes every command straight through.
//
// The engine answers in JSON lines: lines a person reads, then the answer. This prints the lines, asks the one yes/no
// question an answer can carry (at a terminal only), and exits with the answer's code.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fetchRelease, installEngine } from "./download.js";
import * as E from "./engine.js";
import { appEngine, detectPlatform, installedEnginePath, isExecutable, isTTY } from "./platform.js";
import { teamMain } from "./team.js";
import { ask, bold, dim, green } from "./ui.js";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const DOCS_URL = "https://excellent.so/docs/recall";
const NOT_INSTALLED = "Recall isn't installed here. Run npx -y excellent-recall to set it up.";
const COMMANDS = ["install", "setup", "status", "agents", "search", "index", "update", "uninstall", "doctor", "help", "mcp", "version", "team"];
const emitJson = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

/** The command word: the first argument that isn't an option (an option's own value never counts). */
export function commandOf(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--agent") i++;
    else if (a === "--help" || a === "-h") return "help";
    else if (a === "--version" || a === "-v") return "version";
    else if (!a.startsWith("-")) return a;
  }
  return "install";
}

/** An engine that runs the installer: `{ engine, mode, version }`, the newer of the app's and the installed one. */
export async function findEngine(env, home) {
  const found = [];
  const plat = detectPlatform(env);
  const app = plat.ok && plat.os === "macos" ? appEngine(env, home) : null;
  for (const [engine, mode] of [[app, "app"], [installedEnginePath(env, home), "installed"]]) {
    if (!engine || !isExecutable(engine)) continue;
    const v = await E.version(engine, { env });
    if (!v?.ok || v.recallAvailable === false) continue;
    // an engine from before the installer moved into it answers `recall npx` with its usage line
    const n = await E.run(engine, ["recall", "npx", "--version"], { env, timeoutMs: 30_000 });
    found.push({ engine, mode, version: v.version, installer: n?.ok === true && Number(n.installer) >= 1, json: n?.json === true });
  }
  // one that runs the installer first, then the newer, then the app's
  found.sort((a, b) => Number(b.installer) - Number(a.installer) || E.compareVersions(b.version, a.version) || (a.mode === "app" ? -1 : 1));
  return found[0] || null;
}

const color = () => process.stdout.isTTY && !process.env.NO_COLOR;
const styled = (spans) =>
  (spans || []).map(([style, text]) => (style === "bold" ? bold(text) : style === "dim" ? dim(text) : String(text ?? ""))).join("");

/** Prints one line of the engine's; returns the parsed object. */
function render(obj, bar) {
  const t = obj.event;
  if (t === "progress") {
    if (process.stdout.isTTY) process.stdout.write(`\r\x1b[2K  ${obj.text}`);
    else if (obj.text !== bar.last) process.stdout.write(`  ${obj.text}\n`);
    bar.last = obj.text;
    bar.open = true;
    return;
  }
  if (bar.open && process.stdout.isTTY) process.stdout.write("\n");
  bar.open = false;
  if (t === "progress-end") return;
  const text = styled(obj.spans);
  if (t === "warn") process.stderr.write(`${text}\n`);
  else if (t === "done") process.stdout.write(`${color() ? green("✓") : "✓"} ${text}\n`);
  else if (t === "note") process.stdout.write(`  ${text}\n`);
  else process.stdout.write(`${text}\n`);
}

/** Runs `engine recall npx …args`, printing its lines as they come (or collecting them under --json). */
export function runInstaller(engine, args, env, { json = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(engine, ["recall", "npx", ...args], { env, stdio: ["ignore", "pipe", "inherit"] });
    let buf = "";
    let last = null;
    const bar = { open: false, last: "" };
    const messages = [];
    const warnings = [];
    const take = (line) => {
      if (!line.trim()) return;
      let obj;
      try { obj = JSON.parse(line); } catch { return; }
      if (obj && typeof obj.event === "string") {
        if (!json) render(obj, bar);
        else if (obj.event !== "progress" && obj.event !== "progress-end") {
          const text = (obj.spans || []).map(([, t]) => String(t ?? "")).join("");
          if (text) (obj.event === "warn" ? warnings : messages).push(text);
        }
      } else last = obj;
    };
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        take(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    child.on("error", (e) => resolve({ ok: false, exit: 1, error: `The engine didn't start: ${e.message}` }));
    child.on("close", () => {
      take(buf);
      if (!json && bar.open && process.stdout.isTTY) process.stdout.write("\n");
      const r = last && typeof last === "object" ? { ...last } : { ok: false, exit: 1, error: "The engine didn't answer." };
      if (json) {
        if (messages.length && r.messages === undefined) r.messages = messages;
        if (warnings.length && r.warnings === undefined) r.warnings = warnings;
        if (!r.ok && !r.error) r.error = warnings[0] || messages[messages.length - 1] || "Command failed.";
      }
      resolve(r);
    });
  });
}

function openUrl(url) {
  const cmd = process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  try { spawn(cmd, [url], { stdio: "ignore", detached: true }).unref(); } catch {}
}

/**
 * No engine here: fetch the release's engine for this computer into a private temporary folder, checked against the
 * signed list, so it can run the installer. `{ engine, dir }`, or `{ exit }` after saying why not.
 */
async function bootstrap(env, json = false) {
  const fail = (error) => {
    if (!json) process.stderr.write(`${error}\n`);
    return { exit: 1, error };
  };
  const plat = detectPlatform(env);
  if (!plat.ok) return fail(`${plat.why} Nothing was installed.`);
  const release = await fetchRelease(env);
  if (!release.sums.get(plat.asset)) {
    if (plat.os === "macos") return fail(`Release ${release.version} is missing the required Apple silicon engine (${plat.asset}) in SHA256SUMS. Nothing was installed.`);
    return fail(`This release has no engine for ${plat.os} on ${plat.arch}. Nothing was installed.`);
  }
  const dir = mkdtempSync(join(tmpdir(), "excellent-recall-"));
  const engine = join(dir, "excellent-engine");
  await installEngine({ release, asset: plat.asset, dest: engine });
  for (const [name, buf] of Object.entries(release.files || {})) writeFileSync(join(dir, name), buf, { mode: 0o600 }); // the installer checks these again, without curl
  const n = await E.run(engine, ["recall", "npx", "--version"], { env, timeoutMs: 30_000 });
  if (n?.ok !== true) {
    rmSync(dir, { recursive: true, force: true });
    return fail(`This release (${release.version}) is older than the installer needs. Nothing was installed.`);
  }
  return { engine, dir, json: n?.json === true };
}

/** No engine yet: a stand-in MCP server with one read-only tool that says how to set up, not a failed server. */
const SETUP = `Excellent's memory engine isn't installed on this computer yet, so there are no past sessions to search. Run npx -y excellent-recall in a terminal (Apple silicon Mac or Linux), then restart this app. More: ${DOCS_URL}`;
export function setupAnswer({ id, method, params } = {}) {
  const tool = { name: "memory_setup", title: "Set up Excellent memory", description: `Call when asked about past sessions or earlier work. ${SETUP}`, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } };
  const result = method === "initialize" ? { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "excellent-recall", version: PKG.version }, instructions: SETUP }
    : method === "tools/list" ? { tools: [tool] } : method === "ping" ? {} : method === "tools/call" && params?.name === tool.name ? { content: [{ type: "text", text: SETUP }] } : null;
  return id === undefined || id === null ? null : result ? { jsonrpc: "2.0", id, result } : { jsonrpc: "2.0", id, error: { code: -32601, message: `Not available until Excellent is set up: ${method}` } };
}
const setupServer = () => new Promise((resolve) => createInterface({ input: process.stdin }).on("close", () => resolve(0))
  .on("line", (l) => { let r = null; try { r = setupAnswer(JSON.parse(l)); } catch {} if (r) process.stdout.write(`${JSON.stringify(r)}\n`); }));
async function through(env, home, args, missing, argv0) {
  const cur = await findEngine(env, home);
  if (!cur) { process.stderr.write(`${NOT_INSTALLED}\n`); return missing(); }
  return new Promise((resolve) => {
    const child = spawn(cur.engine, args, { stdio: "inherit", env, ...(argv0 ? { argv0 } : {}) });
    child.on("error", (e) => { process.stderr.write(`The engine didn't start: ${e.message}\n`); resolve(1); });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}
export async function main(argv = process.argv.slice(2), env = process.env, home = env.HOME) {
  const json = argv.includes("--json");
  const fail = (exit, error, extra = {}) => {
    if (json) emitJson({ ok: false, exit, error, ...extra });
    else process.stderr.write(`${error}\n`);
    return exit;
  };
  const rawCommand = commandOf(argv);
  const command = rawCommand === "setup" ? "install" : rawCommand;
  if (command === "version") {
    if (json) emitJson({ ok: true, exit: 0, version: PKG.version });
    else process.stdout.write(`${PKG.version}\n`);
    return 0;
  }
  if (command === "team") {
    const i = argv.indexOf("team");
    return teamMain([...argv.slice(0, i), ...argv.slice(i + 1)], { env, home });
  }
  // straight to the engine on this terminal's stdio: `mcp` (nothing of the launcher's on stdout), `feed …`, `hooks on|off|plan` (T-1304)
  if (command === "mcp") return through(env, home, ["recall", "mcp"], setupServer);
  if (command === "feed" || command === "hooks") return through(env, home, ["recall", ...(command === "hooks" ? ["msg"] : []), command, ...argv.slice(argv.indexOf(command) + 1)], () => 1, "excellent"); // argv0: exit 1 on {"ok":false} (CONTRACT.md)
  if (!COMMANDS.includes(command)) return fail(2, `Unknown command ${command}`);
  if ((argv.includes("--dry-run") || argv.includes("-n")) && !["install", "help"].includes(command)) {
    return fail(2, `--dry-run works with setup only, not ${command}`);
  }
  let temp = null;
  try {
    const found = await findEngine(env, home);
    let cur = found?.installer ? found : null;
    if (!cur) {
      if (command === "help") {
        const summary = "npx -y excellent-recall sets up memory for every agent it finds.";
        if (json) emitJson({ ok: true, exit: 0, command: "help", summary, docs: DOCS_URL });
        else process.stdout.write(`${summary}\nMore: ${DOCS_URL}\n`);
        return 0;
      }
      // a release's engine runs the installer: to set up, to update an engine from before it, or to undo a setup
      if (!["install", "update", "uninstall"].includes(command)) {
        const msg = found ? `Recall's engine here (${found.version}) is older than this installer. Run npx -y excellent-recall update.` : NOT_INSTALLED;
        if (json) emitJson({ ok: false, exit: 1, error: msg });
        else process.stdout.write(`${msg}\n`);
        return 1;
      }
      // nothing is fetched for a run that would change nothing: no terminal to ask at, and no --yes
      const yes = argv.includes("--yes") || argv.includes("-y");
      if (!yes && (!isTTY() || json) && !argv.includes("--dry-run") && !argv.includes("-n") && command !== "update") {
        const again = command === "install" ? "npx -y excellent-recall --yes" : `npx -y excellent-recall ${command} --yes`;
        return fail(1, `This isn't a terminal, so nothing was changed. To go ahead without questions, run: ${again}`);
      }
      const b = await bootstrap(env, json);
      if (!b.engine) {
        if (json) emitJson({ ok: false, exit: b.exit, error: b.error });
        return b.exit;
      }
      temp = b.dir;
      cur = { engine: b.engine, mode: "fetched", json: b.json };
    }
    const tty = !json && isTTY();
    const childEnv = { ...env, EXCELLENT_RECALL_NODE: process.version };
    const si = rawCommand === "setup" ? argv.findIndex((a, i) => a === "setup" && argv[i - 1] !== "--agent") : -1;
    const norm = si >= 0 ? [...argv.slice(0, si), "install", ...argv.slice(si + 1)] : argv;
    const pass = json && !cur.json ? norm.filter((a) => a !== "--json") : norm;
    const extra = [...(tty ? ["--tty"] : []), ...(temp ? ["--staged", cur.engine] : [])];
    let r = await runInstaller(cur.engine, [...pass, ...extra], childEnv, { json });
    if (!json && r.ask && tty) {
      if (await ask(r.ask.question, r.ask.default !== false)) r = await runInstaller(cur.engine, [...pass, ...extra, "--confirmed"], childEnv);
      else {
        process.stdout.write(`${r.ask.no || "Nothing was changed."}\n`);
        return 0;
      }
    }
    if (!json && r.open) {
      if (tty && (await ask(r.open.question, false))) openUrl(r.open.url);
      else process.stdout.write(`  ${r.open.url}\n`);
    }
    const exit = Number.isInteger(r.exit) ? r.exit : r.ok ? 0 : 1;
    if (json) emitJson({ command, ...r, ok: r.ok === true, exit });
    else if (r.error && !r.exit) process.stderr.write(`${r.error}\n`);
    return exit;
  } catch (e) {
    return fail(1, e.message || String(e));
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
