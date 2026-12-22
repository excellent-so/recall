// The whole installer against a stand-in engine, in a temporary home, with the release served from this computer.
// Nothing here touches the real home, real agents or the network.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { surveyHistory } from "../src/history.js";
import { FAKE_MCP_JS, cleanup, fakeEngine, makeKey, serveRelease, tmp } from "./helpers.js";

after(cleanup);

const BIN = fileURLToPath(new URL("../bin/excellent-recall.js", import.meta.url));
const LINUX = "excellent-engine-linux-x86_64";
const MAC = "excellent-engine-macos-aarch64";

function home() {
  const h = tmp("home-");
  mkdirSync(join(h, ".claude", "projects", "p1"), { recursive: true });
  writeFileSync(join(h, ".claude", "projects", "p1", "s1.jsonl"), "{}\n".repeat(100));
  writeFileSync(join(h, ".claude", "projects", "p1", "s2.jsonl"), "{}\n");
  return h;
}

function run(args, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    const t = setTimeout(() => c.kill(), 60_000);
    c.on("close", (code) => {
      clearTimeout(t);
      resolve({ code, out, err });
    });
  });
}

function baseEnv(h, extra) {
  return {
    PATH: "/usr/bin:/bin",
    HOME: h,
    NO_COLOR: "1",
    FAKE_LOG: join(h, "engine.log"),
    EXCELLENT_RECALL_DIR: join(h, ".local", "bin"),
    EXCELLENT_RECALL_APP_ENGINE: "",
    EXCELLENT_RECALL_ISOLATED: "1",
    EXCELLENT_HOME_OVERRIDE: h,
    EXCELLENT_STATE_DIR: join(h, "state"),
    FAKE_MCP_NODE: process.execPath,
    FAKE_MCP_JS,
    FAKE_PROJECT: h,
    ...extra,
  };
}

const log = (h) => (existsSync(join(h, "engine.log")) ? readFileSync(join(h, "engine.log"), "utf8") : "");
const enginePath = (h) => join(h, ".local", "bin", "excellent-engine");
const receiptFile = (h) => join(h, ".local", "share", "excellent-recall", "receipt.json");

async function setUp(h, key, { asset = LINUX, engine = {}, version, mac = false } = {}) {
  const srv = await serveRelease({ files: { [asset]: fakeEngine({ stateDir: join(h, "state"), ...engine }) }, key, version });
  const plat = mac
    ? { EXCELLENT_RECALL_PLATFORM: "darwin", EXCELLENT_RECALL_DARWIN: "25.0.0" }
    : { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64" };
  const env = baseEnv(h, { ...plat, EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine });
  return { srv, env };
}

test("Linux: download, check, set up, index, then uninstall", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Found Claude Code \(2 sessions\)/);
    assert.match(r.out, /Downloaded the Recall engine 9\.9\.9, signature checked/);
    assert.match(r.out, /Added Recall to Claude Code\. npx excellent-recall uninstall takes it out again\./);
    assert.match(r.out, /All 3 sessions are searchable\./);
    assert.match(r.out, /Claude Code: restart it\./);
    assert.doesNotMatch(r.out, /free Mac app/, "no app offer on Linux");
    assert.ok(existsSync(enginePath(h)));
    assert.ok(existsSync(join(h, ".local", "bin", "excellent")), "the excellent link, as install.sh makes");
    assert.match(log(h), /recall setup --json --agent claude/);
    assert.doesNotMatch(log(h), /--session-brief/, "the session-start hook is opt-in");
    assert.match(log(h), /recall ingest --json --budget-ms/);

    const s = await run(["status"], env);
    assert.equal(s.code, 0, s.err);
    assert.match(s.out, /Recall is ready: 3 sessions searchable\./);
    assert.match(s.out, /Claude Code: searches Recall/);
    const hits = srv.hits.length;
    await run(["status"], env);
    assert.equal(srv.hits.length, hits, "the version check was made at install: status asks nothing more today");

    const q = await run(["search", "retry", "limit"], env);
    assert.match(q.out, /Retry limit/);
    assert.match(q.out, /claude:a#4/);

    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, u.err);
    assert.match(u.out, /Recall is off/);
    assert.ok(!existsSync(enginePath(h)), "the engine this installer added is removed");
    assert.ok(!existsSync(join(h, ".local", "bin", "excellent")));
    assert.ok(!existsSync(receiptFile(h)));
    assert.match(u.out, /index is still in .*state\/recall/);
    assert.match(log(h), /recall stop --json/);
  } finally {
    await srv.close();
  }
});

test("--session-brief is the only way setup asks for the session-start hook", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    const r = await run(["--yes", "--session-brief"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(log(h), /recall setup --json --agent claude --session-brief/);
  } finally {
    await srv.close();
  }
});

test("an engine that was already here: updated, kept, and only our connection undone", async () => {
  const key = makeKey();
  const h = home();
  mkdirSync(join(h, ".local", "bin"), { recursive: true });
  writeFileSync(enginePath(h), fakeEngine({ version: "1.0.0" }));
  chmodSync(enginePath(h), 0o755);
  const { srv, env } = await setUp(h, key);
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Downloaded the Recall engine 9\.9\.9/);
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, u.err);
    assert.match(u.out, /Took Recall out of Claude Code only/);
    assert.doesNotMatch(log(h), /recall stop/);
    assert.match(log(h), /recall disconnect --agent claude --json/);
    assert.ok(existsSync(enginePath(h)));
  } finally {
    await srv.close();
  }
});

test("a file in the engine's place that isn't an engine is never overwritten", async () => {
  const key = makeKey();
  const h = home();
  mkdirSync(join(h, ".local", "bin"), { recursive: true });
  writeFileSync(enginePath(h), "#!/bin/sh\necho hello\n");
  chmodSync(enginePath(h), 0o755);
  const { srv, env } = await setUp(h, key);
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1);
    assert.match(r.err, /isn't an Excellent engine/);
    assert.equal(readFileSync(enginePath(h), "utf8"), "#!/bin/sh\necho hello\n");
  } finally {
    await srv.close();
  }
});

test("update never downgrades", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
  } finally {
    await srv.close();
  }
  const before = readFileSync(enginePath(h));
  const older = await setUp(h, key, { version: "9.0.0", engine: { stateDir: "/elsewhere" } });
  try {
    const u = await run(["update"], older.env);
    assert.equal(u.code, 0, u.err);
    assert.match(u.out, /newer than the release/);
    assert.deepEqual(readFileSync(enginePath(h)), before);
  } finally {
    await older.srv.close();
  }
});

test("a release older than the installer needs is refused", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { version: "1.8.0" });
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1);
    assert.match(r.err, /older than the installer needs \(1\.9\.0 or later\)/);
    assert.ok(!existsSync(enginePath(h)));
  } finally {
    await srv.close();
  }
});

test("a standalone engine without recall setup is refused, not half set up", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { engine: { old: true } });
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1);
    assert.match(r.err, /too old for the installer/);
    assert.doesNotMatch(log(h), /recall connect/);
  } finally {
    await srv.close();
  }
});

test("a failed stop removes nothing and exits 1", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { engine: { stopFails: true } });
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 1);
    assert.match(u.err, /couldn't be turned off.*writer is still running/);
    assert.ok(existsSync(enginePath(h)));
    assert.ok(existsSync(receiptFile(h)), "the receipt stays for a retry");
  } finally {
    await srv.close();
  }
});

test("a missing engine with a receipt: uninstall says so and exits 1", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    rmSync(enginePath(h));
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 1);
    assert.match(u.err, /is gone from/);
    assert.ok(existsSync(receiptFile(h)));
  } finally {
    await srv.close();
  }
});

test("Mac with the app: uses the app's engine and downloads nothing", async () => {
  const h = home();
  const app = join(h, "app-engine");
  writeFileSync(app, fakeEngine({ old: true }));
  chmodSync(app, 0o755);
  const env = baseEnv(h, {
    EXCELLENT_RECALL_PLATFORM: "darwin",
    EXCELLENT_RECALL_DARWIN: "25.0.0",
    EXCELLENT_RECALL_APP_ENGINE: app,
    EXCELLENT_DOWNLOAD_BASE: "https://invalid.example/should-not-be-used",
  });
  const r = await run(["--yes"], env);
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /Excellent is installed: Recall uses the app's engine/);
  assert.doesNotMatch(r.out, /Downloaded/);
  assert.doesNotMatch(r.out, /free Mac app/, "no app offer when the app is there");
  assert.match(log(h), /recall connect --agent claude --json/, "an app engine without setup is connected agent by agent");
  const u = await run(["uninstall", "--yes"], env);
  assert.match(u.out, /Recall belongs to it/);
  assert.doesNotMatch(log(h), /recall stop/);
  const up = await run(["update"], env);
  assert.match(up.out, /Excellent is installed and keeps Recall up to date/);
});

test("the app installed after npm: uninstall never turns the app's Recall off", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { asset: MAC, mac: true });
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const app = join(h, "app-engine");
    writeFileSync(app, fakeEngine());
    chmodSync(app, 0o755);
    const withApp = { ...env, EXCELLENT_RECALL_APP_ENGINE: app };
    const kept = await run(["uninstall", "--yes"], withApp);
    assert.equal(kept.code, 1);
    assert.match(kept.out, /may still run this installer's engine/);
    assert.ok(existsSync(enginePath(h)), "kept while an agent may still run it");
    rmSync(join(h, "engine.log.connected")); // the person turned search off in the app, as the message says
    const gone = await run(["uninstall", "--yes"], withApp);
    assert.equal(gone.code, 0, gone.err);
    assert.match(gone.out, /Removed .*Recall belongs to it/);
    assert.ok(!existsSync(enginePath(h)));
    assert.doesNotMatch(log(h), /recall stop/);
  } finally {
    await srv.close();
  }
});

test("an app older than the engine already here is not used", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { asset: MAC, mac: true });
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const app = join(h, "app-engine");
    writeFileSync(app, fakeEngine({ version: "1.8.4" }));
    chmodSync(app, 0o755);
    const r = await run(["--yes"], { ...env, EXCELLENT_RECALL_APP_ENGINE: app });
    assert.equal(r.code, 1);
    assert.match(r.err, /Excellent's own engine \(1\.8\.4\) is older than the Recall engine already here \(9\.9\.9\)/);
  } finally {
    await srv.close();
  }
});

test("Mac without the app, release without a Mac engine: says so, installs nothing", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { mac: true });
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1);
    assert.match(r.out, /doesn't have a Recall engine for a Mac yet/);
    assert.ok(!existsSync(enginePath(h)));
  } finally {
    await srv.close();
  }
});

test("Mac without the app: the keys line and the app offer, once", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key, { asset: MAC, mac: true, engine: { secrets: 12 } });
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Recall left 12 keys out of its index\. Excellent, the free Mac app, can take them out of the logs too/);
    assert.doesNotMatch(r.out, /menu bar/);
    const again = await run(["--yes"], env);
    assert.doesNotMatch(again.out, /free Mac app/, "offered once");
  } finally {
    await srv.close();
  }
});

test("a receipt naming another path is not believed", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const other = join(h, "precious-tool");
    writeFileSync(other, "#!/bin/sh\necho '{\"ok\":true}'\n");
    chmodSync(other, 0o755);
    const receipt = JSON.parse(readFileSync(receiptFile(h), "utf8"));
    writeFileSync(receiptFile(h), JSON.stringify({ ...receipt, engine: other }));
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, u.err);
    assert.match(u.out, /didn't set up Recall here/);
    assert.ok(existsSync(other), "never deletes a file the receipt merely names");
    assert.ok(existsSync(enginePath(h)));
    assert.doesNotMatch(log(h), /recall stop/);
  } finally {
    await srv.close();
  }
});

test("agents: list, turn one off, turn it on", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const l = await run(["agents"], env);
    assert.match(l.out, /Claude Code: searches Recall/);
    assert.match(l.out, /Codex: not on this computer/);
    const off = await run(["agents", "off", "claude"], env);
    assert.equal(off.code, 0, off.err);
    assert.match(log(h), /recall disconnect --agent claude --json/);
    assert.match((await run(["agents"], env)).out, /Claude Code: not connected/);
    assert.equal((await run(["agents", "on", "claude"], env)).code, 0);
    assert.equal((await run(["agents", "sideways", "codex"], env)).code, 2);
  } finally {
    await srv.close();
  }
});

test("version checks can be turned off", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    assert.match((await run(["update", "off"], env)).out, /Version checks are off/);
    rmSync(join(h, ".local", "share", "excellent-recall", "version-check.json"));
    const hits = srv.hits.length;
    assert.equal((await run(["status"], env)).code, 0);
    assert.equal(srv.hits.length, hits, "no request with checks off");
  } finally {
    await srv.close();
  }
});

test("search output drops control characters from session text", async () => {
  const key = makeKey();
  const h = home();
  const evil = fakeEngine({ stateDir: join(h, "state") }).toString().replace('"title":"Retry limit"', '"title":"Retry\\u001b[2Jlimit"');
  const srv = await serveRelease({ files: { [LINUX]: Buffer.from(evil) }, key });
  try {
    const env = baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64", EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine });
    assert.equal((await run(["--yes"], env)).code, 0);
    const q = await run(["search", "retry"], env);
    assert.doesNotMatch(q.out, /\u001b/);
    assert.match(q.out, /Retry \[2Jlimit/);
  } finally {
    await srv.close();
  }
});

test("without a terminal and without --yes, nothing changes", async () => {
  const h = home();
  const env = baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64", EXCELLENT_DOWNLOAD_BASE: "https://invalid.example/x" });
  const r = await run([], env);
  assert.equal(r.code, 1);
  assert.match(r.err, /nothing was changed/);
  assert.ok(!existsSync(join(h, ".local", "bin")));
});

test("unsupported systems and no agents stop before anything is installed", async () => {
  const h = tmp("home-");
  const win = await run(["--yes"], baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "win32" }));
  assert.equal(win.code, 1);
  assert.match(win.err, /Windows isn't supported yet\. Nothing was installed\./);
  const oldMac = await run(["--yes"], baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "darwin", EXCELLENT_RECALL_DARWIN: "22.6.0" }));
  assert.match(oldMac.err, /macOS 14 or later/);
  const none = await run(["--yes"], baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64" }));
  assert.match(none.err, /none is on this computer/);
});

test("history survey reads names and sizes only", async () => {
  const h = home();
  mkdirSync(join(h, ".codex", "sessions", "2026", "12"), { recursive: true });
  writeFileSync(join(h, ".codex", "sessions", "2026", "12", "rollout-a.jsonl"), "x".repeat(1000));
  const s = surveyHistory(h, {});
  assert.equal(s.claude.sessions, 2);
  assert.equal(s.codex.sessions, 1);
  assert.equal(s.bytes, 300 + 3 + 1000);
});

test("usage errors exit 2", async () => {
  const h = tmp();
  assert.equal((await run(["--agent", "notepad"], baseEnv(h))).code, 2);
  assert.equal((await run(["--agent", "cursor,"], baseEnv(h))).code, 1, "a trailing comma is fine; Cursor isn't here");
  assert.equal((await run(["frobnicate"], baseEnv(h))).code, 2);
  assert.equal((await run(["update", "sideways"], baseEnv(h))).code, 2);
  assert.equal((await run(["--help"], baseEnv(h))).code, 0);
});

test("a newer engine installed another way is kept and never claimed", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    writeFileSync(enginePath(h), fakeEngine({ version: "99.0.0", stateDir: join(h, "state") })); // another installer put a newer one here
    chmodSync(enginePath(h), 0o755);
    const up = await run(["update"], env);
    assert.equal(up.code, 0, up.err);
    assert.match(up.out, /newer than the release \(9\.9\.9\)\. Keeping it\./);
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, u.err);
    assert.ok(existsSync(enginePath(h)), "never deletes an engine this installer didn't put there");
    assert.match(u.out, /isn't the file this installer put there/);
  } finally {
    await srv.close();
  }
});

test("with the app, a newer engine installed another way blocks the older app", async () => {
  const h = home();
  mkdirSync(join(h, ".local", "bin"), { recursive: true });
  writeFileSync(enginePath(h), fakeEngine({ version: "9.9.9" }));
  chmodSync(enginePath(h), 0o755);
  const app = join(h, "app-engine");
  writeFileSync(app, fakeEngine({ version: "1.8.4" }));
  chmodSync(app, 0o755);
  const env = baseEnv(h, { EXCELLENT_RECALL_PLATFORM: "darwin", EXCELLENT_RECALL_DARWIN: "25.0.0", EXCELLENT_RECALL_APP_ENGINE: app });
  const r = await run(["--yes"], env);
  assert.equal(r.code, 1);
  assert.match(r.err, /Excellent's own engine \(1\.8\.4\) is older than the Recall engine already here \(9\.9\.9\)/);
});

test("set up through the app, app removed later: uninstall has nothing of its own to remove", async () => {
  const h = home();
  const app = join(h, "app-engine");
  writeFileSync(app, fakeEngine());
  chmodSync(app, 0o755);
  const mac = { EXCELLENT_RECALL_PLATFORM: "darwin", EXCELLENT_RECALL_DARWIN: "25.0.0" };
  assert.equal((await run(["--yes"], baseEnv(h, { ...mac, EXCELLENT_RECALL_APP_ENGINE: app }))).code, 0);
  const u = await run(["uninstall", "--yes"], baseEnv(h, mac));
  assert.equal(u.code, 0, u.err);
  assert.match(u.out, /isn't installed here/);
  assert.ok(!existsSync(receiptFile(h)));
});

test("mcp: the engine's MCP server over stdio, nothing else on stdout", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const msg = '{"jsonrpc":"2.0","id":1,"method":"ping"}\n';
    const r = await new Promise((resolve) => {
      const c = spawn(process.execPath, [BIN, "mcp"], { env: { ...env, FAKE_MCP_NODE: "" }, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      c.stdout.on("data", (d) => (out += d));
      c.on("close", (code) => resolve({ code, out }));
      c.stdin.end(msg);
    });
    assert.equal(r.code, 0);
    assert.equal(r.out, msg, "stdin reaches the engine and its answer is all of stdout");
    assert.match(log(h), /recall mcp/);
  } finally {
    await srv.close();
  }
  const none = await run(["mcp"], baseEnv(tmp("home-"), { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64" }));
  assert.equal(none.code, 1);
  assert.equal(none.out, "");
  assert.match(none.err, /isn't installed here/);
});

test("team: every argument, flag and stdin goes to the engine unchanged", async () => {
  const key = makeKey();
  const h = home();
  const { srv, env } = await setUp(h, key);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const c = await run(["team", "create", "--name", "Acme Co", "--preset", "managed", "--repo", "github.com/acme/api"], env);
    assert.equal(c.code, 0, c.err);
    assert.equal(JSON.parse(c.out).ok, true);
    assert.match(log(h), /^team create --name Acme Co --preset managed --repo github\.com\/acme\/api$/m, "flags the installer doesn't know reach the engine");
    for (const sub of [["status"], ["members"], ["invite", "--role", "contributor"], ["join", "ABCD-1234", "--yes"], ["web-login"], ["leave"]]) {
      const r = await run(["team", ...sub, "--team", "acme"], env);
      assert.equal(r.code, 0, r.err);
      assert.equal(JSON.parse(r.out).args, `team ${sub.join(" ")} --team acme`);
    }
    const input = await new Promise((resolve) => {
      const child = spawn(process.execPath, [BIN, "team", "rules", "set", "-"], { env, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.on("close", () => resolve(out));
      child.stdin.end("retention 30");
    });
    assert.equal(JSON.parse(input).stdin, "retention 30", "stdin reaches the engine");
  } finally {
    await srv.close();
  }
});

test("team: help needs no engine, and a missing engine is said plainly", async () => {
  const env = baseEnv(tmp("home-"), { EXCELLENT_RECALL_PLATFORM: "linux", EXCELLENT_RECALL_ARCH: "x64" });
  for (const args of [["team"], ["team", "--help"], ["team", "help"]]) {
    const r = await run(args, env);
    assert.equal(r.code, 0);
    assert.match(r.out, /team create/);
    assert.match(r.out, /team join/);
    assert.match(r.out, /team memory/);
  }
  const none = await run(["team", "status"], env);
  assert.equal(none.code, 1);
  assert.equal(none.out, "");
  assert.match(none.err, /isn't installed here/);
  assert.match((await run(["--help"], env)).out, /team …/);
});

test("the agent skill has valid front matter and names the Recall tools", async () => {
  const { readFile } = await import("node:fs/promises");
  const doc = await readFile(new URL("../skills/excellent-recall/SKILL.md", import.meta.url), "utf8");
  assert.match(doc, /^---\nname: excellent-recall\ndescription: .{80,1024}\n---\n/);
  for (const tool of ["recall_search", "recall_read", "recall_grep", "recall_sessions"]) assert.ok(doc.includes(tool), tool);
  assert.ok(doc.includes("npx excellent-recall team"), "the skill names the team commands");
});
