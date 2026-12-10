// npx excellent-recall [install|status|agents|search|index|update|uninstall|doctor|help]
// A thin installer: the engine does the work (recall setup, status, ingest, stop) and is tested in Rust; this file
// decides which engine to use, downloads and checks it when needed, and says what happened in plain words.
//
// Ownership: the installer undoes only what its receipt proves it did. It removes the engine only at the one path it
// installs to, only with the hash it installed, and only when it wasn't there before. It disconnects only the agents
// it connected when Recall was already in use, and it never turns off Recall that belongs to the Excellent app.
// An engine already in ~/.local/bin may be asked its version (as `status` does); it is never claimed, overwritten with
// an older release, or removed unless this installer put it there.

import { execFile, spawn } from "node:child_process";
import { chmodSync, lstatSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fetchRelease, fileSha256, installEngine } from "./download.js";
import * as E from "./engine.js";
import { readJson, writeJson } from "./files.js";
import { INDEX_RATIO, formatBytes, formatCount, surveyHistory } from "./history.js";
import {
  appEngine,
  detectAgents,
  detectPlatform,
  freeBytes,
  installedEnginePath,
  isExecutable,
  isTTY,
  receiptPath,
} from "./platform.js";
import { ask, bold, dim, done, note, progress, say, warn } from "./ui.js";
import { APP_URL, DOCS_URL, listNames, nameOf, w } from "./words.js";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const AGENTS = ["claude", "codex"];
/** The first release whose engine has `recall setup`. Older signed releases are refused for a standalone install. */
export const MIN_STANDALONE_VERSION = "1.9.0";
const FIRST_INDEX_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STATUS_CHECK_MS = 5_000;
/** `recall status` gives its counts at the top level (`sessions`, `turns`, `sources`). */
const sessionsOf = (st) => st?.sessions ?? 0;
const ok = (r) => r?.ok === true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const union = (a = [], b = []) => [...new Set([...a, ...b])];

class UsageError extends Error {}

export function parseArgs(argv) {
  const out = { command: "install", yes: false, agent: "all", rest: [] };
  let commandSeen = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes" || a === "-y") out.yes = true;
    else if (a === "--agent") out.agent = argv[++i];
    else if (a.startsWith("--agent=")) out.agent = a.slice(8);
    else if (a === "--help" || a === "-h") out.command = "help";
    else if (a === "--version" || a === "-v") out.command = "version";
    else if (a.startsWith("-")) throw new UsageError(`Unknown option ${a}`);
    else if (!commandSeen) {
      out.command = a;
      commandSeen = true;
    } else out.rest.push(a);
  }
  if (!["all", ...AGENTS].includes(out.agent)) throw new UsageError("--agent must be claude, codex or all");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// What this installer keeps: its receipt (what it did), its settings, and the last version check.

const ownDir = (env, home) => dirname(receiptPath(env, home));
const settingsPath = (env, home) => join(ownDir(env, home), "settings.json");
const checkPath = (env, home) => join(ownDir(env, home), "version-check.json");

/** The receipt is believed only when it names the one path the installer uses. */
function readReceipt(env, home) {
  const r = readJson(receiptPath(env, home));
  return r?.receipt === 1 && r.engine === installedEnginePath(env, home) ? r : null;
}

const writeReceipt = (env, home, data) => writeJson(receiptPath(env, home), { ...data, receipt: 1 });

function forgetAll(env, home) {
  for (const p of [receiptPath(env, home), checkPath(env, home)]) rmSync(p, { force: true });
}

/** True when the engine on disk is the very file this installer put there. */
function ownsEngine(receipt) {
  return Boolean(receipt && !receipt.engineWasHere && receipt.sha256 && fileSha256(receipt.engine) === receipt.sha256);
}

function lstatOrNull(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------

function openUrl(url) {
  const cmd = process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  execFile(cmd, [url], () => {});
}

// Control and direction characters a session's text could carry, by code point (no such character in this source).
const CONTROL = [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069]];
const isControl = (ch) => {
  const n = ch.codePointAt(0);
  return CONTROL.some(([a, b]) => n >= a && n <= b);
};
/** Only for words read on a terminal: control characters become spaces. */
const clean = (s) =>
  Array.from(String(s ?? ""), (ch) => (isControl(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** The app's engine, when the app is installed and its engine knows Recall: `{ engine, version }` or null. */
async function recallApp(env, home, plat) {
  const app = plat.ok && plat.os === "macos" ? appEngine(env, home) : null;
  if (!app) return null;
  const v = await E.version(app, { env });
  return ok(v) && v.recallAvailable !== false ? { engine: app, version: v.version } : null;
}

/** The engine for status, search and the rest: the newer of the app's and the installed one. */
async function currentEngine(env, home, plat = detectPlatform(env)) {
  const found = [];
  const app = await recallApp(env, home, plat);
  if (app) found.push({ engine: app.engine, mode: "app", version: app.version });
  const local = installedEnginePath(env, home);
  if (isExecutable(local)) {
    const v = await E.version(local, { env });
    if (ok(v) && v.recallAvailable !== false) found.push({ engine: local, mode: "installed", version: v.version });
  }
  found.sort((a, b) => E.compareVersions(b.version, a.version) || (a.mode === "app" ? -1 : 1));
  return found[0] || null;
}

function ensureCliLink(dest) {
  const link = join(dirname(dest), "excellent");
  if (lstatOrNull(link)) return false; // something is there already: not ours
  try {
    symlinkSync("excellent-engine", link);
    return true;
  } catch {
    return false;
  }
}

function removeOwnLink(dest, receipt) {
  if (!receipt?.linkCreated) return;
  const link = join(dirname(dest), "excellent");
  try {
    if (readlinkSync(link) === "excellent-engine") unlinkSync(link);
  } catch {
    /* gone already, or not a link: leave it */
  }
}

const connectedIn = (st) => AGENTS.filter((a) => st?.agents?.[a]?.connected);

const scheduleWords = { login: "login item", timer: "systemd timer", watch: "Excellent's watch", app: "the Excellent app", none: "none" };

/** Says what the background does next, only from what the engine confirmed. */
function sayBackground(schedule, note, history) {
  if (schedule === "none") say(w.noSchedule(clean(note)));
  else if (scheduleWords[schedule]) say(w.background(history ? history.minutes : 0));
  else say("npx excellent-recall status shows how far indexing has got.");
}

async function firstIndex(engine, history, setupResult, env) {
  const deadline = Date.now() + FIRST_INDEX_MS;
  const left = (cap) => Math.max(1_000, Math.min(cap, deadline - Date.now()));
  const bar = progress();
  const show = (s) => {
    if (ok(s)) bar.update(w.indexing(sessionsOf(s), s.sourcesPending));
  };
  show(await E.status(engine, { env, timeoutMs: left(10_000) }));
  // one ingest, polled one status at a time, inside one wall-clock deadline
  let finished = null;
  E.ingest(engine, FIRST_INDEX_MS - 10_000, { env, timeoutMs: FIRST_INDEX_MS }).then((r) => (finished = r));
  while (!finished && Date.now() < deadline) {
    await sleep(2_000);
    if (!finished) show(await E.status(engine, { env, timeoutMs: left(5_000) }));
  }
  const r = finished || { ok: true, more: true, stopped: "deadline" };
  const st = await E.status(engine, { env, timeoutMs: 5_000 });
  show(st);
  bar.end();

  if (!ok(r)) {
    warn(`Indexing stopped: ${clean(r.error) || "the engine didn't say why"}`);
    return false;
  }
  if (r.skipped === "disabled" || r.stopped === "disabled") {
    note("Recall is turned off in Excellent. Turn it on in Excellent: Settings, Recall.");
    return false;
  }
  if (!ok(st)) {
    warn(`Recall's status couldn't be read: ${clean(st.error)}`);
    return false;
  }
  if (r.stopped === "disk") {
    say(w.lowDisk);
    return true;
  }
  if (r.stopped && !["budget", "deadline"].includes(r.stopped)) say(`Indexing paused: ${clean(r.stopped)}.`);
  const complete = st.indexState === "ready" && !r.more && !st.sourcesPending;
  if (complete) {
    done(w.allSearchable(sessionsOf(st)));
    if (setupResult.schedule === "none") say(w.noSchedule(clean(setupResult.scheduleNote)));
  } else sayBackground(setupResult.schedule, setupResult.scheduleNote, history);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * Puts the release's engine at `dest`, or keeps what is there when that is right. Never overwrites a file that isn't
 * an Excellent engine, or a newer engine. Returns `{ engine, version, engineWasHere, sha256, unchanged }`, or
 * `{ fail: code }`. `sha256` is set only for a file this installer wrote (or one byte-identical to the release).
 */
async function placeEngine({ release, asset, dest, receipt, env }) {
  const want = release.sums.get(asset);
  const st = lstatOrNull(dest);
  if (st && !st.isFile()) {
    warn(w.notAnEngine(dest));
    return { fail: 1 };
  }
  const ours = ownsEngine(receipt);
  if (st && fileSha256(dest) === want) {
    if (!isExecutable(dest)) chmodSync(dest, 0o755);
    done(`Using the Recall engine ${release.version} already in ${dirname(dest)}, checksum checked`);
    return { engine: dest, version: release.version, sha256: want, engineWasHere: receipt ? Boolean(receipt.engineWasHere) : true };
  }
  if (st) {
    // ours by receipt, an engine installed another way, or something else entirely
    const have = ours ? { ok: true, engine: "rust", version: receipt.version } : await E.version(dest, { env });
    if (!ok(have) || have.engine !== "rust") {
      warn(w.notAnEngine(dest));
      return { fail: 1 };
    }
    if (E.compareVersions(have.version, release.version) > 0) {
      say(w.newerHere(have.version, release.version));
      // keep it exactly as it is, and keep who it belongs to: never claim an engine installed another way
      return {
        engine: dest,
        version: have.version,
        sha256: ours ? receipt.sha256 : null,
        engineWasHere: !ours,
        unchanged: true,
      };
    }
  }
  await installEngine({ release, asset, dest });
  done(w.downloaded(release.version));
  note(w.installedAt(dest));
  // replacing an engine installed another way doesn't make it ours to remove later
  const wasHere = st ? !ours : receipt ? Boolean(receipt.engineWasHere) : false;
  return { engine: dest, version: release.version, sha256: want, engineWasHere: wasHere };
}

/** The version of the engine already at `dest`: from a receipt whose hash matches, or by asking it. Null if none. */
async function standaloneVersion(dest, receipt, env) {
  if (receipt?.sha256 && fileSha256(dest) === receipt.sha256 && receipt.version) return receipt.version;
  if (!isExecutable(dest)) return null;
  const v = await E.version(dest, { env });
  return ok(v) && v.engine === "rust" && v.recallAvailable !== false ? v.version : null;
}

async function install(opts, env, home) {
  say(bold(w.title));
  say(w.lede);
  const plat = detectPlatform(env);
  if (!plat.ok) {
    warn(w.unsupported(plat.why));
    return 1;
  }
  say(w.noModel(plat.os));
  say();

  const present = detectAgents(env, home);
  const wanted = opts.agent === "all" ? AGENTS : [opts.agent];
  const agents = wanted.filter((a) => present[a]);
  if (!agents.length) {
    warn(opts.agent === "all" ? w.noAgents : `${nameOf(opts.agent)} isn't on this computer. Nothing was changed.`);
    return 1;
  }
  const history = surveyHistory(home, env);
  const indexBytes = Math.round(agents.reduce((n, a) => n + history[a].bytes, 0) * INDEX_RATIO);
  say(w.found(history, agents));
  const free = freeBytes(home);
  say(w.disk(indexBytes, free));
  if (free != null && free - indexBytes < 10e9) say(w.lowDisk);

  // The app's engine, when the app is installed and knows Recall: running the app's own signed engine is how the app
  // works anyway. An engine of unknown origin in ~/.local/bin is never run before its bytes are checked.
  const dest = installedEnginePath(env, home);
  let receipt = readReceipt(env, home);
  const app = await recallApp(env, home, plat);
  if (app) {
    const here = await standaloneVersion(dest, receipt, env);
    if (here && E.compareVersions(here, app.version) > 0) {
      warn(w.appOlder(app.version, here));
      return 1;
    }
    say(w.usingApp);
  }
  say();

  const tty = isTTY() && !opts.yes;
  if (!opts.yes) {
    if (!isTTY()) {
      warn(w.notTTY);
      return 1;
    }
    if (!(await ask(w.confirm(agents), true))) {
      say(w.declined);
      return 0;
    }
    say();
  }

  let engine;
  let mode;
  let placed = { engine: null, version: null, sha256: null, engineWasHere: true };
  let latest = null;
  if (app) {
    engine = app.engine;
    mode = "app";
  } else {
    const release = await fetchRelease(env);
    latest = release.version;
    if (E.compareVersions(release.version, MIN_STANDALONE_VERSION) < 0) {
      warn(w.releaseTooOld(release.version, MIN_STANDALONE_VERSION));
      return 1;
    }
    if (release.sums.has(plat.asset) && release.sums.get(plat.asset) === null) {
      warn(`The release lists ${plat.asset} more than once. Nothing was installed.`);
      return 1;
    }
    if (!release.sums.get(plat.asset)) {
      if (plat.os === "macos") {
        say(w.noMacEngine);
        if (tty && (await ask(w.openApp, false))) openUrl(APP_URL);
        else say(`  ${APP_URL}`);
        return 1;
      }
      warn(`This release has no engine for ${plat.os} on ${plat.arch}. Nothing was installed.`);
      return 1;
    }
    placed = await placeEngine({ release, asset: plat.asset, dest, receipt, env });
    if (placed.fail) return placed.fail;
    engine = dest;
    mode = "installed";
  }

  // who had Recall before this run: their connections stay theirs
  const before = await E.status(engine, { env });
  if (!receipt && !ok(before)) {
    warn(`Recall's status couldn't be read, so nothing was set up: ${clean(before.error) || "the engine didn't say why"}`);
    return 1;
  }
  const connectedBefore = receipt ? receipt.connectedBefore || [] : connectedIn(before);
  const linkCreated = mode === "installed" && plat.os === "linux" ? ensureCliLink(dest) : false;
  // with the app, what this installer owns in ~/.local/bin (if anything) stays recorded as it was
  const standalone =
    mode === "app"
      ? { sha256: receipt?.sha256 ?? null, version: receipt?.version ?? null, engineWasHere: receipt ? Boolean(receipt.engineWasHere) : true }
      : placed;
  receipt = {
    engine: dest,
    mode: mode === "app" && receipt?.sha256 ? "installed" : mode,
    sha256: standalone.sha256,
    version: standalone.version,
    engineWasHere: standalone.engineWasHere,
    linkCreated: Boolean(receipt?.linkCreated || linkCreated),
    offeredApp: Boolean(receipt?.offeredApp),
    connectedBefore,
    connectedBy: receipt?.connectedBy || [],
    at: new Date().toISOString(),
  };
  writeReceipt(env, home, receipt);
  if (latest) writeJson(checkPath(env, home), { at: new Date().toISOString(), version: latest });

  const s = await E.setup(engine, agents, { env, appOwnsSchedule: mode === "app" });
  const connected = agents.filter((a) => s.agents?.[a]?.connected);
  receipt.connectedBy = union(receipt.connectedBy, connected.filter((a) => !connectedBefore.includes(a)));
  writeReceipt(env, home, receipt);
  const added = connected.filter((a) => !connectedIn(before).includes(a));
  const already = connected.filter((a) => connectedIn(before).includes(a));
  if (added.length) done(w.connected(added));
  if (already.length) note(`${listNames(already)} already ${already.length === 1 ? "searches" : "search"} Recall.`);
  for (const a of agents) {
    const st = s.agents?.[a];
    if (st?.problem) note(w.connectProblem(a, clean(st.problem)));
    else if (!connected.includes(a)) note(w.connectProblem(a, "not connected"));
  }
  if (!ok(s)) warn(clean(s.error) || "Recall couldn't finish setting up.");
  if (!connected.length) return 1;

  const indexed = await firstIndex(engine, history, s, env);
  if (!indexed) return 1;
  say();
  say(w.restart(connected));
  say(w.example);
  say();

  if (plat.os === "macos" && mode !== "app" && !receipt.offeredApp) {
    const st = await E.status(engine, { env });
    say(ok(st) && st.secretsRemoved > 0 ? w.keys(st.secretsRemoved) : w.app);
    if (tty) {
      if (await ask(w.openApp, false)) openUrl(APP_URL);
    } else say(`  ${APP_URL}`);
    writeReceipt(env, home, { ...receipt, offeredApp: true });
  } else if (plat.os === "linux") {
    say(dim(w.linuxMachines));
  }
  return ok(s) && connected.length === agents.length ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------------------------

/** At most one request a day for the latest version number (failures count too), unless checks are off. */
async function latestVersion(env, home) {
  if (readJson(settingsPath(env, home))?.versionCheck === false) return null;
  const c = readJson(checkPath(env, home));
  if (c?.at && Date.now() - Date.parse(c.at) < DAY_MS) return c.version ?? null;
  let version = null;
  try {
    version = (await fetchRelease(env, { timeoutMs: STATUS_CHECK_MS })).version;
  } catch {
    /* offline: say nothing, and don't ask again today */
  }
  try {
    writeJson(checkPath(env, home), { at: new Date().toISOString(), version });
  } catch {
    /* can't remember the check: fine */
  }
  return version;
}

async function status(opts, env, home) {
  const cur = await currentEngine(env, home);
  if (!cur) {
    say(w.notInstalled);
    return 1;
  }
  const st = await E.status(cur.engine, { env });
  if (!ok(st)) {
    warn(clean(st.error) || "Recall's status couldn't be read.");
    return 1;
  }
  const n = sessionsOf(st);
  if (st.indexState === "ready") say(w.statusReady(n));
  else if (st.indexState === "off") say(w.statusOff);
  else if (st.indexState === "paused") say(w.statusPaused);
  else say(w.statusBuilding(n, st.sourcesPending));
  for (const a of AGENTS) {
    const r = st.agents?.[a];
    if (!r?.installed) continue;
    note(`${nameOf(a)}: ${r.connected ? "searches Recall" : "not connected"}${r.problem ? ` (${clean(r.problem)})` : ""}`);
  }
  if (st.lastRun?.stopped && st.lastRun.stopped !== "budget") note(`Last run stopped: ${clean(st.lastRun.stopped)}`);
  if (st.schedule) note(`Background indexing: ${scheduleWords[st.schedule] || clean(st.schedule)}`);
  note(dim(`Engine ${cur.version} at ${cur.engine}`));
  if (cur.mode === "installed") {
    const latest = await latestVersion(env, home);
    if (latest && E.compareVersions(latest, cur.version) > 0) say(w.newer(latest));
  }
  return 0;
}

async function agentsCmd(opts, env, home) {
  const [action, which] = opts.rest;
  if (action && (!["on", "off"].includes(action) || !AGENTS.includes(which))) {
    throw new UsageError("Usage: npx excellent-recall agents [on|off claude|codex]");
  }
  const cur = await currentEngine(env, home);
  if (!cur) {
    say(w.notInstalled);
    return 1;
  }
  if (!action) {
    const st = await E.status(cur.engine, { env });
    if (!ok(st)) {
      warn(clean(st.error) || "Recall's status couldn't be read.");
      return 1;
    }
    for (const a of AGENTS) {
      const r = st.agents?.[a];
      const state = !r?.installed ? "not on this computer" : r.connected ? "searches Recall" : "not connected";
      say(`${nameOf(a)}: ${state}${r?.problem ? ` (${clean(r.problem)})` : ""}`);
    }
    say(dim("Turn one on or off: npx excellent-recall agents on codex, npx excellent-recall agents off codex"));
    return 0;
  }
  const receipt = readReceipt(env, home);
  if (action === "off") {
    const r = await E.disconnect(cur.engine, which, { env });
    if (!ok(r)) {
      warn(clean(r.error) || `${nameOf(which)} couldn't be disconnected.`);
      return 1;
    }
    done(`${nameOf(which)} no longer searches Recall.`);
    if (r.note) note(clean(r.note));
    if (receipt) writeReceipt(env, home, { ...receipt, connectedBy: (receipt.connectedBy || []).filter((a) => a !== which) });
    return 0;
  }
  const r = await E.setup(cur.engine, [which], { env, appOwnsSchedule: cur.mode === "app" });
  if (!ok(r) || !r.agents?.[which]?.connected) {
    warn(clean(r.error) || `${nameOf(which)} isn't connected.`);
    return 1;
  }
  done(`${nameOf(which)} searches Recall. Restart it to pick this up.`);
  if (receipt && !(receipt.connectedBefore || []).includes(which)) {
    writeReceipt(env, home, { ...receipt, connectedBy: union(receipt.connectedBy, [which]) });
  }
  return 0;
}

async function update(opts, env, home) {
  const [setting] = opts.rest;
  if (setting === "off" || setting === "on") {
    writeJson(settingsPath(env, home), { ...(readJson(settingsPath(env, home)) || {}), versionCheck: setting === "on" });
    say(setting === "on" ? w.checksOn : w.checksOff);
    return 0;
  }
  if (setting) throw new UsageError("Usage: npx excellent-recall update [off|on]");
  const plat = detectPlatform(env);
  if (!plat.ok) {
    warn(w.unsupported(plat.why));
    return 1;
  }
  if (await recallApp(env, home, plat)) {
    say("Excellent is installed and keeps Recall up to date.");
    return 0;
  }
  const dest = installedEnginePath(env, home);
  const receipt = readReceipt(env, home);
  if (!isExecutable(dest)) {
    say(w.notInstalled);
    return 1;
  }
  const release = await fetchRelease(env);
  writeJson(checkPath(env, home), { at: new Date().toISOString(), version: release.version });
  const want = release.sums.get(plat.asset);
  if (want && fileSha256(dest) === want) {
    say(`Recall is up to date (${release.version}).`);
    return 0;
  }
  if (E.compareVersions(release.version, MIN_STANDALONE_VERSION) < 0) {
    warn(w.releaseTooOld(release.version, MIN_STANDALONE_VERSION));
    return 1;
  }
  const before = await E.status(dest, { env });
  if (!ok(before)) {
    warn(`Recall's status couldn't be read, so nothing was changed: ${clean(before.error)}`);
    return 1;
  }
  const placed = await placeEngine({ release, asset: plat.asset, dest, receipt, env });
  if (placed.fail) return placed.fail;
  if (placed.unchanged) return 0;
  writeReceipt(env, home, {
    ...(receipt || { connectedBefore: connectedIn(before), connectedBy: [] }),
    engine: dest,
    mode: "installed",
    sha256: placed.sha256,
    version: placed.version,
    engineWasHere: placed.engineWasHere,
    at: new Date().toISOString(),
  });
  const agents = connectedIn(before);
  if (agents.length && placed.version === release.version) {
    const s = await E.setup(dest, agents, { env });
    if (!ok(s)) {
      warn(clean(s.error) || "Recall couldn't finish setting up.");
      return 1;
    }
  }
  return 0;
}

async function uninstall(opts, env, home) {
  const plat = detectPlatform(env);
  const receipt = readReceipt(env, home);
  const dest = installedEnginePath(env, home);

  if (!opts.yes) {
    if (!isTTY()) {
      warn("This isn't a terminal, so nothing was changed. To go ahead without questions, run: npx excellent-recall uninstall --yes");
      return 1;
    }
    if (!(await ask("Turn Recall off and remove what this installer added?", true))) {
      say(w.declined);
      return 0;
    }
  }

  // With the app installed, Recall is the app's: never turn it off from here.
  const app = await recallApp(env, home, plat);
  if (app) {
    if (!ownsEngine(receipt)) {
      forgetAll(env, home);
      say(w.uninstallApp);
      return 0;
    }
    // agents connected through this installer may still run its engine: remove it only when none is connected
    const st = await E.status(app.engine, { env });
    if (!ok(st) || connectedIn(st).length) {
      say(w.uninstallAppKept(dest));
      return 1;
    }
    rmSync(dest, { force: true });
    removeOwnLink(dest, receipt);
    forgetAll(env, home);
    say(w.uninstallAppRemoved(dest));
    return 0;
  }

  if (!receipt) {
    say(w.notOurs);
    return 0;
  }
  if (!isExecutable(dest)) {
    if (!receipt.sha256) {
      // set up through the app, which is gone now: removing the app took Recall out of the agents
      forgetAll(env, home);
      say(w.notInstalled);
      return 0;
    }
    warn(w.missingEngine(dest));
    return 1;
  }
  const v = await E.version(dest, { env });
  const others = (receipt.connectedBefore || []).length > 0 || receipt.engineWasHere;

  if (others) {
    // Recall was in use before this installer: take out only the agents it connected
    const mine = receipt.connectedBy || [];
    for (const a of mine) {
      const r = await E.disconnect(dest, a, { env });
      if (!ok(r)) {
        warn(`${nameOf(a)} couldn't be disconnected: ${clean(r.error)}. Nothing else was changed.`);
        return 1;
      }
      if (r.note) note(clean(r.note));
    }
    say(mine.length ? w.keptOthers(mine) : w.keptOthersNone);
    if (ownsEngine(receipt)) note(w.keptEngine(dest, "Recall was already in use here"));
    forgetAll(env, home);
    return 0;
  }

  const r = await E.stop(dest, { env });
  if (!ok(r)) {
    warn(`Recall couldn't be turned off: ${clean(r.error) || "the engine didn't say why"}`);
    warn("Nothing was removed. Run npx excellent-recall uninstall again, or npx excellent-recall doctor.");
    return 1;
  }
  done(w.stopped);
  if (r.note) note(clean(r.note));

  if (ownsEngine(receipt)) {
    let keep = null;
    if (plat.ok && plat.os === "linux") {
      const svc = await E.run(dest, ["service", "status"], { env, timeoutMs: 30_000 });
      if (!ok(svc) || svc.installed !== false) keep = "Excellent's watch service may use it";
    }
    if (keep) note(w.keptEngine(dest, keep));
    else {
      rmSync(dest, { force: true });
      removeOwnLink(dest, receipt);
      done(w.removedEngine(dest));
    }
  } else {
    note(w.keptEngine(dest, "it isn't the file this installer put there"));
  }
  forgetAll(env, home);
  if (v.stateDir) say(w.indexKept(v.stateDir));
  return 0;
}

async function index(opts, env, home) {
  const cur = await currentEngine(env, home);
  if (!cur) {
    say(w.notInstalled);
    return 1;
  }
  const bar = progress();
  const deadline = Date.now() + 30 * 60_000;
  let r;
  let s;
  for (;;) {
    r = await E.ingest(cur.engine, 75_000, { env });
    s = await E.status(cur.engine, { env });
    if (ok(s)) bar.update(w.indexing(sessionsOf(s), s.sourcesPending));
    // keep going only while another pass can make progress: a time budget ran out, nothing else
    const blocked = !ok(r) || r.skipped || (r.stopped && r.stopped !== "budget");
    if (blocked || !r.more || Date.now() > deadline) break;
  }
  bar.end();
  if (!ok(r)) warn(clean(r.error) || "Indexing failed.");
  else if (r.skipped === "busy") say("Another indexer is running; it will finish the job.");
  else if (r.skipped === "disabled") say(w.statusOff);
  else if (r.stopped === "disk") say(w.lowDisk);
  else if (r.stopped && r.stopped !== "budget") say(`Indexing stopped: ${clean(r.stopped)}`);
  else if (!r.more) done("Index up to date.");
  else sayBackground(ok(s) ? s.schedule : undefined, null, null);
  return ok(r) ? 0 : 1;
}

async function search(opts, env, home) {
  const query = opts.rest.join(" ").trim();
  if (!query) throw new UsageError("Usage: npx excellent-recall search <words>");
  const cur = await currentEngine(env, home);
  if (!cur) {
    say(w.notInstalled);
    return 1;
  }
  const r = await E.search(cur.engine, query, { env });
  if (!ok(r)) {
    warn(clean(r.error) || "Search failed.");
    return 1;
  }
  const items = r.sessions || [];
  if (!items.length) {
    say("No sessions match.");
    return 0;
  }
  for (const it of items) {
    const when = clean(it.started || it.hits?.[0]?.ts || "").slice(0, 10);
    const meta = [when, clean(it.agent), clean(it.project)].filter(Boolean).join(" · ");
    say(`${bold(clean(it.title) || clean(it.session_id) || "Session")}  ${dim(meta)}`);
    for (const h of (it.hits || []).slice(0, 2)) note(`${clean(h.snippet).slice(0, 160)}  ${dim(clean(h.cite))}`);
  }
  return 0;
}

async function doctor(opts, env, home) {
  const plat = detectPlatform(env);
  say(`Platform: ${plat.ok ? `${plat.os} ${plat.arch}` : plat.why}`);
  say(`Node: ${process.version}`);
  const agents = detectAgents(env, home);
  say(`Agents found: ${AGENTS.filter((a) => agents[a]).map(nameOf).join(", ") || "none"}`);
  const receipt = readReceipt(env, home);
  const cur = await currentEngine(env, home, plat);
  const whose = !cur ? "" : cur.mode === "app" ? "the Excellent app's" : ownsEngine(receipt) ? "installed by this installer" : "installed another way";
  say(`Engine: ${cur ? `${cur.version} at ${cur.engine} (${whose})` : "none"}`);
  const dir = dirname(installedEnginePath(env, home));
  if (cur?.mode === "installed" && !(env.PATH || "").split(":").includes(dir)) {
    say(`Note: ${dir} isn't on your PATH (only needed to run excellent-engine yourself).`);
  }
  say(`Free disk: ${formatBytes(freeBytes(home))}`);
  if (cur) {
    const st = await E.status(cur.engine, { env });
    if (!ok(st)) say(`Recall: status failed: ${clean(st.error)}`);
    else {
      say(`Recall: ${st.indexState}, ${formatCount(sessionsOf(st))} sessions`);
      const conn = connectedIn(st);
      say(`Searching: ${conn.length ? listNames(conn) : "no agent"}`);
    }
  }
  const checks = readJson(settingsPath(env, home))?.versionCheck === false ? "off" : "on";
  say(`Version checks: ${checks}`);
  say(`Help: ${DOCS_URL}`);
  return 0;
}

/**
 * `npx excellent-recall mcp`: Recall's MCP server over stdio, from the newer of the app's engine and the installed one.
 * Nothing of its own goes to stdout: that is the MCP channel. Without an engine it says so on stderr and exits 1.
 */
async function mcp(opts, env, home) {
  const cur = await currentEngine(env, home);
  if (!cur) {
    warn(w.notInstalled);
    return 1;
  }
  return new Promise((resolve) => {
    const child = spawn(cur.engine, ["recall", "mcp"], { stdio: "inherit", env });
    child.on("error", (e) => {
      warn(`Recall's MCP server didn't start: ${e.message}`);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

function help() {
  say(`${bold("npx excellent-recall")}            set up Recall for Claude Code and Codex`);
  say("npx excellent-recall status     what is indexed and which agents search it");
  say("npx excellent-recall agents     which agents search Recall; agents on|off claude|codex");
  say("npx excellent-recall search …   search your past sessions from the terminal");
  say("npx excellent-recall index      index new sessions now");
  say("npx excellent-recall update     get the newest engine (signature checked); update off|on for version checks");
  say("npx excellent-recall uninstall  turn Recall off and remove what this installer added");
  say("npx excellent-recall doctor     what this installer sees on this computer");
  say("npx excellent-recall mcp        Recall's MCP server, for a client's config (after setup)");
  say("");
  say("Options: --yes (no questions), --agent claude|codex|all");
  say(`More: ${DOCS_URL}`);
  return 0;
}

export async function main(argv = process.argv.slice(2), env = process.env, home = env.HOME || homedir()) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    warn(e.message);
    help();
    return 2;
  }
  const commands = { install, status, agents: agentsCmd, update, uninstall, index, search, doctor, mcp };
  try {
    if (opts.command === "help") return help();
    if (opts.command === "version") {
      say(PKG.version);
      return 0;
    }
    const fn = commands[opts.command];
    if (!fn) throw new UsageError(`Unknown command ${opts.command}`);
    return await fn(opts, env, home);
  } catch (e) {
    if (e instanceof UsageError) {
      warn(e.message);
      return 2;
    }
    warn(e.message || String(e));
    return 1;
  }
}
