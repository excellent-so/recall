// How much agent history is on this computer, from file names and sizes only. No file is opened or read.
// Used for one line before anything is installed: how many sessions, and about how big the index will be.

import { lstatSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Measured on one large history (10.4 GB of logs gave a 6.9 GB index, 1.8.0 engine, Dec 2026). */
export const INDEX_RATIO = 0.67;
/** The same history took 17 to 19 minutes of indexing: about two minutes per GB of logs. */
export const MINUTES_PER_GB = 2;

const MAX_ENTRIES = 250_000;

function walk(dir, visit, depth = 0, seen = { n: 0 }) {
  if (depth > 6 || seen.n > MAX_ENTRIES) return;
  if (depth === 0) {
    try {
      if (!lstatSync(dir).isDirectory()) return; // a link at the root is not followed
    } catch {
      return;
    }
  }
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (++seen.n > MAX_ENTRIES) return;
    const path = join(dir, name);
    let st;
    try {
      st = lstatSync(path); // never follow links
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(path, visit, depth + 1, seen);
    else if (st.isFile()) visit(path, name, st.size, depth);
  }
}

const realDir = (p) => {
  try {
    return lstatSync(p).isDirectory(); // a link in place of the folder is not followed
  } catch {
    return false;
  }
};

export function surveyHistory(home = homedir(), env = process.env) {
  const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codexDir = env.CODEX_HOME || join(home, ".codex");
  const claude = { sessions: 0, bytes: 0 };
  // Claude Code: <config>/projects/<project>/<session>.jsonl (subagents sit one level further down).
  if (realDir(claudeDir)) walk(join(claudeDir, "projects"), (_p, name, size, depth) => {
    if (!name.endsWith(".jsonl")) return;
    claude.bytes += size;
    if (depth === 1) claude.sessions += 1;
  });
  const codex = { sessions: 0, bytes: 0 };
  for (const dir of realDir(codexDir) ? ["sessions", "archived_sessions"] : []) {
    walk(join(codexDir, dir), (_p, name, size) => {
      if (!name.endsWith(".jsonl") && !name.endsWith(".jsonl.zst")) return;
      codex.bytes += size;
      if (name.startsWith("rollout-")) codex.sessions += 1;
    });
  }
  const bytes = claude.bytes + codex.bytes;
  return {
    claude,
    codex,
    sessions: claude.sessions + codex.sessions,
    bytes,
    indexBytes: Math.round(bytes * INDEX_RATIO),
    minutes: Math.max(1, Math.round((bytes / 1e9) * MINUTES_PER_GB)),
  };
}

export function formatBytes(n) {
  if (n == null) return "?";
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  if (n >= 1e6) return `${Math.max(1, Math.round(n / 1e6))} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

export function formatCount(n) {
  return Number(n || 0).toLocaleString("en-US");
}
