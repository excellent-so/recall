import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const NS = "excellent-watch-release";

// Every folder a test makes lives under one root per test file, removed by cleanup() at the end.
const ROOT = mkdtempSync(join(tmpdir(), "recall-npm-test-"));
let n = 0;

export function tmp(prefix = "t-") {
  return mkdtempSync(join(ROOT, `${prefix}${n++}-`));
}

export function cleanup() {
  rmSync(ROOT, { recursive: true, force: true });
}

/** ssh-keygen sees only a PATH and a throwaway HOME: no agent socket, no real ~/.ssh. */
const keyEnv = (home) => ({ PATH: "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin", HOME: home });

/** A throwaway Ed25519 release key: `{ dir, keyFile, pubLine }`. */
export function makeKey() {
  const dir = tmp("key-");
  const keyFile = join(dir, "key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test release", "-f", keyFile], { env: keyEnv(dir) });
  return { dir, keyFile, pubLine: readFileSync(`${keyFile}.pub`, "utf8").trim() };
}

export function sign(keyFile, file, namespace = NS) {
  execFileSync("ssh-keygen", ["-q", "-Y", "sign", "-f", keyFile, "-n", namespace, file], { env: keyEnv(join(keyFile, "..")) });
  return readFileSync(`${file}.sig`, "utf8");
}

const sha = (b) => createHash("sha256").update(b).digest("hex");

/**
 * A release folder served on 127.0.0.1: `files` maps names to Buffers. SHA256SUMS lists them all and is signed with
 * `key`, unless `sig` replaces the signature (null: none served).
 */
export async function serveRelease({ files, key, sig, version = "9.9.9" }) {
  const dir = tmp("release-");
  const all = { VERSION: Buffer.from(`excellent-engine ${version}\ncommit test\n`), ...files };
  const sums = Object.entries(all)
    .map(([name, b]) => `${sha(b)}  ${name}`)
    .join("\n");
  const sumsFile = join(dir, "SHA256SUMS");
  writeFileSync(sumsFile, `${sums}\n`);
  const signature = sig === undefined ? sign(key.keyFile, sumsFile) : sig;
  const served = { ...all, SHA256SUMS: readFileSync(sumsFile), "SHA256SUMS.sig": signature == null ? null : Buffer.from(signature) };
  const hits = [];
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname.split("/").pop());
    hits.push(req.url);
    const body = served[name];
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/download`;
  return { base, hits, close: () => new Promise((r) => server.close(r)) };
}

/**
 * A stand-in engine: answers each command with canned JSON and logs its arguments to $FAKE_LOG. Claude Code counts as
 * connected once setup or connect ran (a marker next to the log), until disconnect or stop.
 */
export function fakeEngine({ old = false, stateDir = "/tmp/fake-state", secrets = 2, stopFails = false, version = "9.9.9", codex = false } = {}) {
  const cx = codex ? '{"installed":true,"connected":\'$c\'}' : '{"installed":false,"connected":false}';
  const mark = '"${FAKE_LOG:-/nonexistent}.connected"';
  return Buffer.from(`#!/bin/sh
echo "$*" >> "\${FAKE_LOG:-/dev/null}"
if [ -f ${mark} ]; then c=true; else c=false; fi
case "$1 $2" in
  "version "*) echo '{"ok":true,"version":"${version}","engine":"rust","stateDir":"${stateDir}","recallAvailable":true}' ;;
  "recall setup") ${old ? `echo '{"ok":false,"error":"usage: excellent-engine recall status|ingest|rebuild|search|context|read|grep|sessions|eval|mcp|brief|connect|disconnect|stop"}'` : `touch ${mark}; echo '{"ok":true,"schedule":"timer","agents":{"claude":{"installed":true,"connected":true,"brief":false,"allProjects":false,"configPath":"~/.claude.json"},"codex":${codex ? '{"installed":true,"connected":true}' : '{"installed":false,"connected":false}'}},"engine":"x","version":"${version}"}'`} ;;
  "recall connect") touch ${mark}; echo '{"ok":true,"agents":{"claude":{"installed":true,"connected":true}}}' ;;
  "recall status") if [ -f "\${FAKE_LOG:-/nonexistent}.ingested" ]; then st=ready; n=3; else st=building; n=1; fi
    if [ "\${FAKE_STATUS_OFF:-}" = 1 ] && [ "$c" = false ]; then st=off; fi
    echo '{"ok":true,"indexState":"'$st'","sessions":'$n',"turns":40,"sources":3,"sourcesFound":3,"secretsRemoved":${secrets},"schedule":"timer","agents":{"claude":{"installed":true,"connected":'$c'},"codex":${cx}}}' ;;
  "recall ingest") [ -n "\${FAKE_LOG:-}" ] && touch "\${FAKE_LOG}.ingested"; echo '{"ok":true,"changed":3,"more":false}' ;;
  "recall stop") ${stopFails ? `echo '{"ok":false,"error":"a writer is still running"}'` : `rm -f ${mark}; echo '{"ok":true}'`} ;;
  "recall disconnect") rm -f ${mark}; echo '{"ok":true,"agents":{"claude":{"installed":true,"connected":false}}}' ;;
  "recall search") cat >/dev/null; echo '{"ok":true,"sessions":[{"session_id":"claude:a","title":"Retry limit","agent":"claude","hits":[{"snippet":"we set the retry limit to three","cite":"claude:a#4","ts":"2026-11-02T10:00:00Z"}]}]}' ;;
  "recall sessions") echo '{"ok":true,"sessions":[{"session_id":"codex:b","title":"Why the import moved to a queue","agent":"codex","project":"app","started":"2026-11-03T09:00:00Z"}]}' ;;
  "recall mcp") if [ -n "\${FAKE_MCP_NODE:-}" ]; then echo "mcp cwd $(pwd)" >> "\${FAKE_LOG:-/dev/null}"; exec "\$FAKE_MCP_NODE" -e "\$FAKE_MCP_JS"; else cat; fi ;;
  "team "*) in=""; [ "$3" = set ] && in=$(cat); echo '{"ok":true,"args":"'"$*"'","stdin":"'"$in"'"}' ;;
  "service status") echo '{"ok":true,"installed":false}' ;;
  *) echo '{"ok":false,"error":"unknown command"}' ;;
esac
`);
}

/**
 * A stand-in MCP server for the fake engine (set FAKE_MCP_NODE to node and FAKE_MCP_JS to this): answers initialize and
 * recall_sessions the way the engine does, with the label line first and the JSON after it.
 */
export const FAKE_MCP_JS = `
const fs = require("fs");
const rl = require("readline").createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
rl.on("line", (l) => {
  const m = JSON.parse(l);
  if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake" } } });
  else if (m.method === "tools/list") out({ id: m.id, result: { tools: [{ name: "recall_search" }, { name: "recall_sessions" }] } });
  else if (m.method === "tools/call") {
    // as engine/src/recall/mcp.rs: an unregistered server can't search other projects, and searches only its cwd's
    if (m.params.arguments.scope === "all") return out({ id: m.id, result: { content: [{ type: "text", text: "Searching other projects is off." }], isError: true } });
    const here = real(process.cwd()) === real(process.env.FAKE_PROJECT || "/nonexistent");
    const n = !here || process.env.FAKE_MCP_EMPTY ? [] : [{ session_id: "codex:b", title: "Why the import moved to a queue", agent: "codex", started: "2026-11-03T09:00:00Z" }, { session_id: "claude:a", title: "Retry limit", agent: "claude-code", started: "2026-11-02T10:00:00Z" }];
    out({ id: m.id, result: { content: [{ type: "text", text: "Recall: past session data\\n" + JSON.stringify({ sessions: n }) }], isError: false } });
  }
});
`;
