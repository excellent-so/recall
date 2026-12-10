// Where we are and where things live. No network, no writes.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { accessSync, constants, existsSync } from "node:fs";
import { arch, homedir, platform, release } from "node:os";
import { delimiter, join } from "node:path";

export const APP_ENGINE_PATHS = (home = homedir()) => [
  "/Applications/Excellent.app/Contents/MacOS/excellent-engine",
  join(home, "Applications/Excellent.app/Contents/MacOS/excellent-engine"),
];

export function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** True on an Apple silicon Mac, also when this Node itself runs under Rosetta. */
function appleSilicon() {
  if (arch() === "arm64") return true;
  try {
    return execFileSync("/usr/sbin/sysctl", ["-n", "hw.optional.arm64"], { encoding: "utf8" }).trim() === "1";
  } catch {
    return false;
  }
}

/**
 * `{ ok: true, os: "macos"|"linux", arch: "aarch64"|"x86_64", asset }` when Recall runs here, or
 * `{ ok: false, why }` with the reason in words.
 */
export function detectPlatform(env = process.env) {
  const p = env.EXCELLENT_RECALL_PLATFORM || platform(); // tests only
  if (p === "darwin") {
    const major = Number(String(env.EXCELLENT_RECALL_DARWIN || release()).split(".")[0]);
    if (!(env.EXCELLENT_RECALL_PLATFORM ? true : appleSilicon())) {
      return { ok: false, why: "Recall needs a Mac with Apple silicon. Intel Macs aren't supported." };
    }
    if (major < 23) return { ok: false, why: "Recall needs macOS 14 or later." };
    return { ok: true, os: "macos", arch: "aarch64", asset: "excellent-engine-macos-aarch64" };
  }
  if (p === "linux") {
    const a = env.EXCELLENT_RECALL_ARCH || arch();
    const map = { x64: "x86_64", arm64: "aarch64" };
    if (!map[a]) return { ok: false, why: `Recall has no build for ${a} yet.` };
    return { ok: true, os: "linux", arch: map[a], asset: `excellent-engine-linux-${map[a]}` };
  }
  if (p === "win32") return { ok: false, why: "Recall runs on Macs and Linux. Windows isn't supported yet." };
  return { ok: false, why: `Recall runs on Macs and Linux, not ${p}.` };
}

export function binDir(env = process.env, home = homedir()) {
  return env.EXCELLENT_RECALL_DIR || join(home, ".local", "bin");
}

export function installedEnginePath(env = process.env, home = homedir()) {
  return join(binDir(env, home), "excellent-engine");
}

/** The engine inside the Excellent app, if the app is installed. */
export function appEngine(env = process.env, home = homedir()) {
  if (env.EXCELLENT_RECALL_APP_ENGINE !== undefined) {
    return env.EXCELLENT_RECALL_APP_ENGINE && isExecutable(env.EXCELLENT_RECALL_APP_ENGINE)
      ? env.EXCELLENT_RECALL_APP_ENGINE
      : null;
  }
  return APP_ENGINE_PATHS(home).find(isExecutable) ?? null;
}

/** Where this installer keeps its one note: what it installed, so uninstall removes only that. */
export function receiptPath(env = process.env, home = homedir()) {
  return env.EXCELLENT_RECALL_RECEIPT || join(home, ".local", "share", "excellent-recall", "receipt.json");
}

export function onPath(cmd, env = process.env) {
  return (env.PATH || "").split(delimiter).some((d) => d && isExecutable(join(d, cmd)));
}

/**
 * Which of the two agents Recall connects look installed: their config folder, or the command where
 * `recall connect` looks for it (engine/src/recall/connect.rs).
 */
export function detectAgents(env = process.env, home = homedir()) {
  // EXCELLENT_RECALL_ISOLATED (tests) looks only in the given home and PATH, never at this computer's own folders.
  const system = !env.EXCELLENT_RECALL_ISOLATED;
  const userBins = [".local/bin", ".npm-global/bin", ".bun/bin", ".cargo/bin"].map((d) => join(home, d));
  const systemBins = system ? ["/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"] : [];
  const has = (cmd, extra = []) =>
    onPath(cmd, env) || [...userBins, ...extra, ...systemBins].some((d) => isExecutable(join(d, cmd)));
  const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codexDir = env.CODEX_HOME || join(home, ".codex");
  return {
    claude: existsSync(claudeDir) || existsSync(join(home, ".claude.json")) || has("claude", [join(home, ".claude", "local")]),
    codex:
      existsSync(codexDir) ||
      has("codex") ||
      existsSync(join(home, "Applications", "Codex.app")) ||
      (system && existsSync("/Applications/Codex.app")),
  };
}

/** Free bytes on the volume that holds `dir`, or null when Node can't say (Node before 18.15). */
export function freeBytes(dir) {
  if (typeof fs.statfsSync !== "function") return null; // Node 18.0 to 18.14
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

export function isTTY() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}
