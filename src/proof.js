// The first recall, through the same door the agents use. The engine lets an agent search the project it is started
// in (engine/src/recall/mcp.rs: no cross-project search without consent), so the proof does what an agent opened in
// the folder you ran the installer from would do: start `recall mcp` there, speak MCP over stdio, and list that
// project's sessions. When that folder has none, it checks the server answers, shows your newest sessions from the
// engine itself, and says which of the two it checked. Nothing is written.

import { spawn } from "node:child_process";
import * as E from "./engine.js";

const PROTOCOL = "2025-06-18";

/** Stops the server and anything it started: its whole process group, then SIGKILL if it lingers. */
function stop(child) {
  if (!child?.pid) return;
  const exited = child.exitCode !== null || child.signalCode !== null;
  try {
    child.stdin?.destroy();
    child.stdout?.destroy();
  } catch {
    /* gone */
  }
  const kill = (sig) => {
    try {
      process.kill(-child.pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        /* gone */
      }
    }
  };
  kill("SIGTERM"); // the group: anything the server started
  if (exited) return;
  const t = setTimeout(() => kill("SIGKILL"), 500);
  t.unref();
  child.once("exit", () => clearTimeout(t));
}

/**
 * One MCP conversation: initialize, then `request` (method and params). `{ ok, result, ms }` or `{ ok: false, error }`.
 */
export function mcpCall(engine, { env = process.env, cwd, request, timeoutMs = 20_000 } = {}) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    let buf = "";
    let child;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop(child);
      resolve({ ...r, ms: Date.now() - t0 });
    };
    const timer = setTimeout(() => finish({ ok: false, error: `no answer in ${Math.round(timeoutMs / 1000)} s` }), timeoutMs);
    try {
      child = spawn(engine, ["recall", "mcp"], { env, cwd, stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32" });
    } catch (e) {
      finish({ ok: false, error: e.message });
      return;
    }
    const send = (msg) => {
      if (!settled && child.stdin.writable) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
    };
    child.stdin.on("error", () => {}); // a server that exits early: the exit handler reports it
    child.on("error", (e) => finish({ ok: false, error: e.message }));
    child.on("exit", () => finish({ ok: false, error: "the MCP server stopped before it answered" }));
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          return finish({ ok: false, error: "the MCP server printed something that isn't JSON" });
        }
        if (m.id === 1) {
          if (!m.result) return finish({ ok: false, error: m.error?.message || "initialize failed" });
          send({ method: "notifications/initialized" });
          send({ id: 2, ...request });
        } else if (m.id === 2) {
          if (m.error) return finish({ ok: false, error: m.error.message || "the request failed" });
          if (m.result?.isError) return finish({ ok: false, error: textOf(m.result).slice(0, 200) || "the search failed" });
          return finish({ ok: true, result: m.result });
        }
      }
    });
    send({
      id: 1,
      method: "initialize",
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "excellent-recall-installer", version: "1" } },
    });
  });
}

/** True when the engine says there is no index yet: nothing to search, not a failure. */
const noIndexYet = (r) => /index unavailable|run recall ingest/i.test(String(r?.error || ""));

/**
 * `{ ok: true, how: "project", project, sessions, ms }` (an MCP search from `cwd` found that project's sessions),
 * `{ ok: true, how: "tools", project, tools, sessions, ms }` (the server answers; `cwd` has no indexed sessions, so
 * `sessions` are the newest anywhere, from the engine's own list), `{ ok: true, how: "empty" }` (nothing indexed yet),
 * or `{ ok: false, error }`.
 */
export async function firstRecall(engine, { env = process.env, cwd, home, timeoutMs = 20_000, limit = 3 } = {}) {
  const where = cwd || home;
  const r = await mcpCall(engine, {
    env,
    cwd: where,
    timeoutMs,
    request: { method: "tools/call", params: { name: "recall_sessions", arguments: { limit } } },
  });
  if (r.ok) {
    const here = sessionsOf(r.result).slice(0, limit);
    if (here.length) return { ok: true, how: "project", project: where, sessions: here, ms: r.ms };
  } else if (!noIndexYet(r)) return r;
  const t = await mcpCall(engine, { env, cwd: where, timeoutMs, request: { method: "tools/list", params: {} } });
  if (!t.ok) return t;
  const list = await E.run(engine, ["recall", "sessions", "--json", "--limit", String(limit)], { env, timeoutMs, input: "" });
  if (list?.ok !== true && !noIndexYet(list)) return { ok: false, error: String(list?.error || "the session list failed") };
  const newest = list?.ok === true ? sessionsOf(list).slice(0, limit) : [];
  if (!newest.length) return { ok: true, how: "empty", ms: t.ms };
  const tools = (t.result?.tools || []).map((x) => String(x?.name || "")).filter(Boolean);
  return { ok: true, how: "tools", project: where, tools, sessions: newest, ms: t.ms };
}

const textOf = (result) => (result?.content || []).map((c) => (c?.type === "text" ? String(c.text) : "")).join("\n");

/** Sessions from the CLI's JSON or an MCP answer (structured content, or the JSON after the label line). */
export function sessionsOf(result) {
  let v = result?.sessions ? result : result?.structuredContent;
  if (!v) {
    const text = String(result?.content?.[0]?.text ?? "");
    const start = text.search(/[[{]/);
    if (start >= 0) {
      try {
        v = JSON.parse(text.slice(start));
      } catch {
        v = null;
      }
    }
  }
  const list = Array.isArray(v) ? v : v?.sessions || v?.results || [];
  return list
    .filter((s) => s && typeof s === "object")
    .map((s) => ({
      title: String(s.title || s.summary || s.first_prompt || s.session_id || s.id || "").slice(0, 200),
      agent: String(s.agent || "").slice(0, 40),
      started: String(s.started || s.start || s.ts || s.date || "").slice(0, 10),
      id: String(s.session_id || s.cite || s.id || "").slice(0, 120),
    }));
}
