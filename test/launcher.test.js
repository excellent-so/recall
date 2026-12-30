// Self-contained tests for the launcher: no network, no real install, no engine. Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { commandOf, main, setupAnswer } from "../src/launcher.js";
import { compareVersions } from "../src/engine.js";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

/** Runs fn with stdout and stderr captured. */
async function capture(fn) {
  const out = [];
  const err = [];
  const o = process.stdout.write;
  const e = process.stderr.write;
  process.stdout.write = (s) => (out.push(String(s)), true);
  process.stderr.write = (s) => (err.push(String(s)), true);
  let result;
  try { result = await fn(); } finally { process.stdout.write = o; process.stderr.write = e; }
  return { result, out: out.join(""), err: err.join("") };
}

test("commandOf: first non-option word, defaults to install", () => {
  assert.equal(commandOf([]), "install");
  assert.equal(commandOf(["--yes"]), "install");
  assert.equal(commandOf(["status"]), "status");
  assert.equal(commandOf(["--json", "search", "x"]), "search");
});

test("commandOf: --agent's value is not the command", () => {
  assert.equal(commandOf(["--agent", "codex", "status"]), "status");
  assert.equal(commandOf(["--agent", "codex"]), "install");
});

test("commandOf: help and version flags", () => {
  assert.equal(commandOf(["--help"]), "help");
  assert.equal(commandOf(["-h"]), "help");
  assert.equal(commandOf(["--version"]), "version");
  assert.equal(commandOf(["-v"]), "version");
});

test("compareVersions orders dotted versions", () => {
  assert.equal(compareVersions("0.3.2", "0.3.10"), -1);
  assert.equal(compareVersions("1.0.0", "0.9.9"), 1);
  assert.equal(compareVersions("0.3", "0.3.0"), 0);
  assert.equal(compareVersions(undefined, "0.0.1"), -1);
});

test("main: version prints package.json's version", async () => {
  const r = await capture(() => main(["version"], {}, tmpdir()));
  assert.equal(r.result, 0);
  assert.equal(r.out, `${PKG.version}\n`);
});

test("main: version --json", async () => {
  const r = await capture(() => main(["--version", "--json"], {}, tmpdir()));
  assert.equal(r.result, 0);
  assert.deepEqual(JSON.parse(r.out), { ok: true, exit: 0, version: PKG.version });
});

test("main: unknown command exits 2", async () => {
  const r = await capture(() => main(["bogus"], {}, tmpdir()));
  assert.equal(r.result, 2);
  assert.match(r.err, /Unknown command bogus/);
});

test("main: unknown command under --json answers in JSON", async () => {
  const r = await capture(() => main(["bogus", "--json"], {}, tmpdir()));
  assert.equal(r.result, 2);
  const obj = JSON.parse(r.out);
  assert.equal(obj.ok, false);
  assert.equal(obj.exit, 2);
});

test("main: --dry-run is refused for commands other than setup", async () => {
  const r = await capture(() => main(["status", "--dry-run"], {}, tmpdir()));
  assert.equal(r.result, 2);
  assert.match(r.err, /--dry-run works with setup only/);
});

test("setupAnswer: stand-in MCP server", () => {
  const init = setupAnswer({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.serverInfo.name, "excellent-recall");
  assert.equal(init.result.serverInfo.version, PKG.version);
  const list = setupAnswer({ id: 2, method: "tools/list" });
  assert.equal(list.result.tools[0].name, "memory_setup");
  const call = setupAnswer({ id: 3, method: "tools/call", params: { name: "memory_setup" } });
  assert.match(call.result.content[0].text, /npx -y excellent-recall/);
  assert.equal(setupAnswer({ id: 4, method: "nope" }).error.code, -32601);
  assert.equal(setupAnswer({ method: "notifications/initialized" }), null);
});

test("package.json: test script is self-contained and test/ is not published", () => {
  assert.doesNotMatch(PKG.scripts.test, /\.\.\//);
  assert.ok(!PKG.files.some((f) => f.replace(/\/$/, "") === "test"));
  assert.ok(PKG.files.includes("src/") && PKG.files.includes("bin/"));
});
