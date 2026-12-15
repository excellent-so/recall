// MCP clients that keep their servers in a plain JSON file: Cursor, Gemini CLI and Antigravity. Claude Code and Codex
// are connected by the engine itself (`recall setup`, engine/src/recall/connect.rs); this file handles the rest.
//
// Ownership, as for the engine: the installer changes one key, `mcpServers.excellent_recall`, and remembers the file's
// bytes before and after. Uninstall puts the file back byte for byte when nobody touched it since; when someone did, it
// takes out only its own entry, and only while that entry is still exactly one it wrote. A file it can't read safely
// (a link, a link on the way to it, not JSON, too large) is never written: the person gets the lines to paste instead.
//
// These clients start `recall mcp` without a registration, so the engine lets them search only the project they start
// it in (engine/src/recall/mcp.rs, `access`). That is the same default every agent gets; "all projects" stays off.

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { isExecutable, onPath } from "./platform.js";

export const SERVER = "excellent_recall";
const MAX_BYTES = 4 << 20;

/** Where each client keeps its MCP servers, and how to tell it is installed. Paths match engine/src/agentdefs.rs. */
export const CLIENTS = {
  cursor: {
    label: "Cursor",
    config: (home) => join(home, ".cursor", "mcp.json"),
    dirs: [".cursor"],
    bins: ["cursor-agent", "cursor"],
    apps: ["Cursor.app"],
    reload: "picks Recall up on its own; if it shows as off, turn it on in Cursor Settings, MCP.",
  },
  gemini: {
    label: "Gemini CLI",
    config: (home) => join(home, ".gemini", "settings.json"),
    dirs: [],
    files: [".gemini/settings.json"],
    bins: ["gemini"],
    apps: [],
    reload: "restart it; /mcp lists Recall.",
  },
  antigravity: {
    label: "Antigravity",
    config: (home) => join(home, ".gemini", "config", "mcp_config.json"),
    dirs: [".gemini/antigravity", ".gemini/antigravity-cli"],
    bins: ["agy", "antigravity"],
    apps: ["Antigravity.app"],
    reload: "open Manage MCP Servers and press Refresh, or start a new agy session.",
  },
  // Some agy builds read their own copy instead (google-antigravity/antigravity-cli#60). Only when that file exists.
  antigravity_cli: {
    label: "Antigravity CLI",
    config: (home) => join(home, ".gemini", "antigravity-cli", "mcp_config.json"),
    dirs: [],
    files: [".gemini/antigravity-cli/mcp_config.json"],
    bins: [],
    apps: [],
    reload: "start a new agy session.",
  },
};

export const CLIENT_IDS = Object.keys(CLIENTS);

const sha = (text) => createHash("sha256").update(text).digest("hex");

/** Which of the JSON clients look installed: a folder, a settings file, a command or an app. */
export function detectClients(env, home) {
  const system = !env.EXCELLENT_RECALL_ISOLATED; // tests look only inside the temporary home
  const userBins = [".local/bin", ".npm-global/bin", ".bun/bin", ".cargo/bin"].map((d) => join(home, d));
  const systemBins = system ? ["/opt/homebrew/bin", "/usr/local/bin"] : [];
  const out = {};
  for (const [id, c] of Object.entries(CLIENTS)) {
    out[id] =
      c.dirs.some((d) => existsSync(join(home, d))) ||
      (c.files || []).some((f) => existsSync(join(home, f))) ||
      c.bins.some((b) => onPath(b, env) || [...userBins, ...systemBins].some((d) => isExecutable(join(d, b)))) ||
      c.apps.some((a) => existsSync(join(home, "Applications", a)) || (system && existsSync(join("/Applications", a))));
  }
  return out;
}

/** The server entry the installer writes: the engine itself, so the client needs no Node and starts it instantly. */
export const entryFor = (engine) => ({ command: engine, args: ["recall", "mcp"] });

/** The lines a person pastes when the installer won't write the file itself. */
export const snippet = (engine) => JSON.stringify({ mcpServers: { [SERVER]: entryFor(engine) } }, null, 2);

/** One of ours: exactly `command` and `args`, `args` exactly `recall mcp`, whatever order the client saved keys in. */
function isEntry(v, engine) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const keys = Object.keys(v).sort();
  if (keys.length !== 2 || keys[0] !== "args" || keys[1] !== "command") return false;
  if (typeof v.command !== "string" || v.command !== engine) return false;
  return Array.isArray(v.args) && v.args.length === 2 && v.args[0] === "recall" && v.args[1] === "mcp";
}

/** Two spaces unless the file already uses something else. */
function indentOf(text) {
  const m = /\n([ \t]+)"/.exec(text);
  return m ? m[1] : 2;
}

function lstatOrNull(p) {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

/** A reason not to touch `path` when a folder between `home` and it is a link or not a folder; null when it's fine. */
function linkOnTheWay(home, path) {
  const rel = relative(home, dirname(path));
  if (!rel || rel.startsWith("..")) return null;
  let at = home;
  for (const part of rel.split(sep)) {
    at = join(at, part);
    const st = lstatOrNull(at);
    if (!st) return null; // made later, by us
    if (st.isSymbolicLink()) return `${at} is a link`;
    if (!st.isDirectory()) return `${at} isn't a folder`;
  }
  return null;
}

/** The file as it is, or a reason it can't be used: `{ text|null, mode }` or `{ why }`. */
function readConfig(home, path) {
  let st;
  try {
    const way = linkOnTheWay(home, path);
    if (way) return { why: way };
    st = lstatOrNull(path);
  } catch (e) {
    return { why: `it can't be read (${e.code || e.message})` };
  }
  if (!st) return { text: null, mode: null };
  if (!st.isFile()) return { why: "it is a link or not a file" };
  if (st.size > MAX_BYTES) return { why: "it is larger than 4 MB" };
  try {
    return { text: readFileSync(path, "utf8"), mode: st.mode & 0o777 };
  } catch (e) {
    return { why: `it can't be read (${e.code || e.message})` };
  }
}

/**
 * What adding Recall to this client would do, without doing it: `{ id, path, action, why?, before, after }`.
 * `action`: `create` (no file yet), `add`, `update` (this installer's earlier entry, for an engine that moved),
 * `same` (already there), `other` (an `excellent_recall` entry this installer didn't write: left alone), or
 * `refuse` (can't be written safely). `mine` is the entry this installer wrote last time (from its receipt), if any.
 */
export function plan(id, engine, home, mine = null) {
  const path = CLIENTS[id].config(home);
  const want = entryFor(engine);
  const cur = readConfig(home, path);
  if (cur.why) return { id, path, action: "refuse", why: cur.why };
  const before = cur.text;
  if (before == null) {
    return { id, path, action: "create", before: null, after: `${JSON.stringify({ mcpServers: { [SERVER]: want } }, null, 2)}\n` };
  }
  let doc;
  try {
    doc = before.trim() ? JSON.parse(before) : {};
  } catch {
    return { id, path, action: "refuse", why: "it isn't plain JSON (comments, perhaps)", before };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { id, path, action: "refuse", why: "it isn't a JSON object", before };
  }
  const servers = doc.mcpServers;
  if (servers !== undefined && (typeof servers !== "object" || servers === null || Array.isArray(servers))) {
    return { id, path, action: "refuse", why: "its mcpServers isn't an object", before };
  }
  let action = "add";
  if (servers && Object.prototype.hasOwnProperty.call(servers, SERVER)) {
    if (isEntry(servers[SERVER], engine)) return { id, path, action: "same", before };
    if (!(mine?.command && isEntry(servers[SERVER], mine.command))) return { id, path, action: "other", before };
    action = "update";
  }
  const next = { ...doc, mcpServers: { ...(servers || {}), [SERVER]: want } };
  const eol = before.endsWith("\n") || !before.trim() ? "\n" : "";
  return { id, path, action, before, after: `${JSON.stringify(next, null, indentOf(before))}${eol}` };
}

/** Writes `text` to `path` in one step (a temporary file, then a rename), keeping the old file's mode. */
function writeAtomic(path, text, mode) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(6).toString("hex")}.recall-tmp`;
  try {
    writeFileSync(tmp, text, { mode: mode ?? 0o600, flag: "wx" });
    if (mode != null) chmodSync(tmp, mode);
    renameSync(tmp, path); // replaces a link at `path` itself, never what it points to
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** A backup is used only when it is a plain file directly inside the installer's own backups folder. */
export function backupIsOurs(backup, backupDir) {
  if (!backup || typeof backup !== "string") return false;
  const rel = relative(backupDir, backup);
  if (!rel || rel.startsWith("..") || rel.includes(sep)) return false;
  try {
    return Boolean(lstatOrNull(backup)?.isFile());
  } catch {
    return false;
  }
}

export const dropBackup = (backup, backupDir) => {
  if (backupIsOurs(backup, backupDir)) rmSync(backup, { force: true });
};

/**
 * Carries out a plan from `plan()`, if the file still holds what the plan read. Returns the receipt entry
 * `{ path, created, beforeSha, afterSha, backup, entry }`, or null when nothing was written.
 * `backupDir` keeps a copy of the file as it was (it can hold other servers' keys: mode 600, removed with the entry),
 * so uninstall can put it back byte for byte. `mine` is the earlier receipt entry, kept when an engine move updates a
 * file nobody else touched.
 */
export function apply(p, engine, backupDir, mine = null, home = null) {
  if (!["create", "add", "update"].includes(p.action)) return null;
  const way = home ? linkOnTheWay(home, p.path) : null; // checked again: a folder may have become a link since the plan
  if (way) throw new Error(`${way} now. Nothing was written.`);
  const st = lstatOrNull(p.path);
  if (st && !st.isFile()) throw new Error(`${p.path} changed into a link while Recall was setting up. Nothing was written.`);
  if (st && st.size > MAX_BYTES) throw new Error(`${p.path} grew past 4 MB while Recall was setting up. Nothing was written.`);
  const now = st ? readFileSync(p.path, "utf8") : null;
  if (now !== p.before) throw new Error(`${p.path} changed while Recall was setting up. Run this again.`);
  const mode = st ? st.mode & 0o777 : null;
  const entry = entryFor(engine);

  if (p.action === "update" && mine) {
    // Exactly as this installer left it: keep the original copy, so uninstall still restores it byte for byte.
    const untouched = sha(now) === mine.afterSha;
    writeAtomic(p.path, p.after, mode);
    if (untouched) return { ...mine, afterSha: sha(p.after), entry };
    dropBackup(mine.backup, backupDir);
    return { path: p.path, created: false, beforeSha: null, afterSha: sha(p.after), backup: null, entry };
  }

  let backup = null;
  if (p.before != null) {
    mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    backup = join(backupDir, `${p.id}-${randomBytes(6).toString("hex")}.before`);
    writeFileSync(backup, p.before, { mode: 0o600, flag: "wx" });
  }
  try {
    writeAtomic(p.path, p.after, mode);
  } catch (e) {
    if (backup) rmSync(backup, { force: true });
    throw e;
  }
  return { path: p.path, created: p.before == null, beforeSha: p.before == null ? null : sha(p.before), afterSha: sha(p.after), backup, entry };
}

/**
 * Takes this installer's entry out of a client. `{ action, why? }`:
 * `restored` (the file is byte for byte as before), `removed` (the file had other edits since; only our entry went),
 * `deleted` (the installer made the file and nobody changed it), `gone` (nothing of ours left), or `kept` (left
 * alone; the entry and its backup stay remembered until they can be removed).
 */
export function remove(r, home, backupDir) {
  const cur = readConfig(home, r.path);
  if (cur.why) return { action: "kept", why: cur.why };
  if (cur.text == null) {
    dropBackup(r.backup, backupDir);
    return { action: "gone" };
  }
  const now = cur.text;
  if (sha(now) === r.afterSha) {
    if (r.created) {
      rmSync(r.path, { force: true });
      return { action: "deleted" };
    }
    if (r.beforeSha && backupIsOurs(r.backup, backupDir)) {
      const old = readFileSync(r.backup, "utf8");
      if (sha(old) === r.beforeSha) {
        writeAtomic(r.path, old, cur.mode);
        dropBackup(r.backup, backupDir);
        return { action: "restored" };
      }
    }
  }
  let doc;
  try {
    doc = JSON.parse(now);
  } catch {
    return { action: "kept", why: "it isn't plain JSON any more" };
  }
  const servers = doc?.mcpServers;
  if (!servers || typeof servers !== "object" || !Object.prototype.hasOwnProperty.call(servers, SERVER)) {
    dropBackup(r.backup, backupDir);
    return { action: "gone" };
  }
  if (!isEntry(servers[SERVER], r.entry?.command)) return { action: "kept", why: "its excellent_recall entry was changed by hand" };
  const rest = { ...servers };
  delete rest[SERVER];
  const next = { ...doc };
  if (Object.keys(rest).length || !r.created) next.mcpServers = rest;
  else delete next.mcpServers;
  const eol = now.endsWith("\n") ? "\n" : "";
  writeAtomic(r.path, `${JSON.stringify(next, null, indentOf(now))}${eol}`, cur.mode);
  dropBackup(r.backup, backupDir);
  return { action: "removed" };
}

/** True when the client's file holds an entry for `engine`, or the one this installer wrote (`mine`). */
export function connected(id, engine, home, mine = null) {
  const a = plan(id, engine, home, mine).action;
  return a === "same" || a === "update";
}

/** A receipt entry is believed only for the one path its client uses. */
export const receiptEntryOk = (id, r, home) =>
  Boolean(CLIENTS[id] && r && r.path === CLIENTS[id].config(home) && typeof r.entry?.command === "string");
