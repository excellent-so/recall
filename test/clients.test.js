// Cursor, Gemini CLI and Antigravity: each config format, written and taken back out, in a temporary home.
// Claude Code's and Codex's files are written by the engine (engine/src/recall/connect.rs has their tests); here they
// are checked through the stand-in engine. Nothing touches the real home.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CLIENTS, SERVER, apply, connected, detectClients, entryFor, plan, remove } from "../src/clients.js";
import { mcpCall, sessionsOf } from "../src/proof.js";
import { FAKE_MCP_JS, cleanup, fakeEngine, makeKey, serveRelease, tmp } from "./helpers.js";

after(cleanup);

const ENGINE = "/home/me/.local/bin/excellent-engine";
const BIN = fileURLToPath(new URL("../bin/excellent-recall.js", import.meta.url));

/** Each client's file as people really have it: other servers, other settings, their own indentation. */
const REAL = {
  cursor: `{\n  "mcpServers": {\n    "github": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-github"],\n      "env": { "GITHUB_TOKEN": "\${env:GITHUB_TOKEN}" }\n    }\n  }\n}\n`,
  gemini: `{\n    "theme": "GitHub",\n    "selectedAuthType": "oauth-personal",\n    "mcpServers": {\n        "launch-room": { "command": "/usr/bin/python3", "args": ["/x/lr-mcp"] }\n    }\n}`,
  antigravity: `{"mcpServers":{"launch-room":{"command":"/usr/bin/python3","args":["/x/lr-mcp"],"disabled":false}}}\n`,
  antigravity_cli: `{\n  "mcpServers": {}\n}\n`,
};

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

function put(home, id, text) {
  const p = CLIENTS[id].config(home);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text, { mode: 0o644 });
  return p;
}

for (const id of Object.keys(CLIENTS)) {
  test(`${id}: no file yet: created with only Recall, deleted again on uninstall`, () => {
    const h = tmp(`${id}-new-`);
    const p = plan(id, ENGINE, h);
    assert.equal(p.action, "create");
    const r = apply(p, ENGINE, join(h, "backups"));
    const doc = JSON.parse(readFileSync(r.path, "utf8"));
    assert.deepEqual(doc, { mcpServers: { [SERVER]: { command: ENGINE, args: ["recall", "mcp"] } } });
    assert.ok(connected(id, ENGINE, h));
    assert.equal(remove(r, h, join(h, "backups")).action, "deleted");
    assert.ok(!existsSync(r.path));
  });

  test(`${id}: a real file: other settings kept, indentation kept, restored byte for byte`, () => {
    const h = tmp(`${id}-real-`);
    const path = put(h, id, REAL[id]);
    const before = sha(path);
    const p = plan(id, ENGINE, h);
    assert.equal(p.action, "add");
    const r = apply(p, ENGINE, join(h, "backups"));
    const text = readFileSync(path, "utf8");
    const doc = JSON.parse(text);
    const old = JSON.parse(REAL[id]);
    for (const [k, v] of Object.entries(old)) if (k !== "mcpServers") assert.deepEqual(doc[k], v, `${k} kept`);
    for (const [k, v] of Object.entries(old.mcpServers)) assert.deepEqual(doc.mcpServers[k], v, `server ${k} kept`);
    assert.deepEqual(doc.mcpServers[SERVER], entryFor(ENGINE));
    if (id === "gemini") assert.match(text, /\n {4}"theme"/, "four-space indentation kept");
    assert.equal(statSync(path).mode & 0o777, 0o644, "the file's mode is kept");
    assert.equal(plan(id, ENGINE, h).action, "same", "a second run changes nothing");
    assert.equal(remove(r, h, join(h, "backups")).action, "restored");
    assert.equal(sha(path), before, "byte for byte as it was");
  });

  test(`${id}: edited by hand after setup: only Recall's entry comes out`, () => {
    const h = tmp(`${id}-edit-`);
    const path = put(h, id, REAL[id]);
    const r = apply(plan(id, ENGINE, h), ENGINE, join(h, "backups"));
    const doc = JSON.parse(readFileSync(path, "utf8"));
    doc.mcpServers.later = { command: "later-server" };
    writeFileSync(path, JSON.stringify(doc, null, 2));
    assert.equal(remove(r, h, join(h, "backups")).action, "removed");
    const now = JSON.parse(readFileSync(path, "utf8"));
    assert.ok(!(SERVER in now.mcpServers));
    assert.deepEqual(now.mcpServers.later, { command: "later-server" }, "the person's later server stays");
  });

  test(`${id}: Recall's entry changed by hand: left alone on uninstall`, () => {
    const h = tmp(`${id}-mine-`);
    const path = put(h, id, REAL[id]);
    const r = apply(plan(id, ENGINE, h), ENGINE, join(h, "backups"));
    const doc = JSON.parse(readFileSync(path, "utf8"));
    doc.mcpServers[SERVER].env = { X: "1" };
    writeFileSync(path, JSON.stringify(doc));
    const before = sha(path);
    assert.equal(remove(r, h, join(h, "backups")).action, "kept");
    assert.equal(sha(path), before);
  });

  test(`${id}: someone else's excellent_recall entry, comments, links and odd shapes are never written`, () => {
    const h = tmp(`${id}-odd-`);
    const path = put(h, id, JSON.stringify({ mcpServers: { [SERVER]: { command: "npx", args: ["-y", "excellent-recall", "mcp"] } } }));
    assert.equal(plan(id, ENGINE, h).action, "other");
    assert.equal(apply(plan(id, ENGINE, h), ENGINE, join(h, "b")), null);

    writeFileSync(path, '{\n  // my servers\n  "mcpServers": {}\n}\n');
    const c = plan(id, ENGINE, h);
    assert.equal(c.action, "refuse");
    assert.match(c.why, /plain JSON/);

    writeFileSync(path, '{"mcpServers": []}');
    assert.equal(plan(id, ENGINE, h).action, "refuse");
    writeFileSync(path, "[]");
    assert.equal(plan(id, ENGINE, h).action, "refuse");

    const real = join(h, "dotfiles.json");
    writeFileSync(real, "{}");
    const linked = tmp(`${id}-link-`);
    const lp = CLIENTS[id].config(linked);
    mkdirSync(join(lp, ".."), { recursive: true });
    symlinkSync(real, lp);
    assert.equal(plan(id, ENGINE, linked).action, "refuse", "a link is never written through");
    assert.equal(readFileSync(real, "utf8"), "{}");
  });

  test(`${id}: a link on the way to the file, an empty file, a file without mcpServers, keys saved in another order`, () => {
    const h = tmp(`${id}-way-`);
    const real = tmp(`${id}-elsewhere-`);
    const first = CLIENTS[id].config("/").split("/").filter(Boolean)[0]; // .cursor or .gemini
    symlinkSync(real, join(h, first));
    const p = plan(id, ENGINE, h);
    assert.equal(p.action, "refuse");
    assert.match(p.why, /is a link/);

    const h2 = tmp(`${id}-empty-`);
    const path = put(h2, id, "");
    const e = plan(id, ENGINE, h2);
    assert.equal(e.action, "add");
    const r = apply(e, ENGINE, join(h2, "backups"));
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { mcpServers: { [SERVER]: entryFor(ENGINE) } });
    writeFileSync(path, JSON.stringify({ mcpServers: { [SERVER]: { args: ["recall", "mcp"], command: ENGINE } } }));
    assert.equal(plan(id, ENGINE, h2).action, "same", "the client re-saved our keys in another order: still ours");
    assert.equal(remove(r, h2, join(h2, "backups")).action, "removed");

    const h3 = tmp(`${id}-nomcp-`);
    const p3 = put(h3, id, '{\n\t"theme": "dark"\n}\n');
    const r3 = apply(plan(id, ENGINE, h3), ENGINE, join(h3, "backups"));
    assert.match(readFileSync(p3, "utf8"), /\n\t"theme"/, "tab indentation kept");
    assert.equal(remove(r3, h3, join(h3, "backups")).action, "restored");
    assert.equal(readFileSync(p3, "utf8"), '{\n\t"theme": "dark"\n}\n');
  });

  test(`${id}: a receipt's backup outside the backups folder is never read or removed`, () => {
    const h = tmp(`${id}-bk-`);
    const path = put(h, id, REAL[id]);
    const r = apply(plan(id, ENGINE, h), ENGINE, join(h, "backups"));
    const elsewhere = join(h, "precious.txt");
    writeFileSync(elsewhere, "keep me");
    const res = remove({ ...r, backup: elsewhere }, h, join(h, "backups"));
    assert.equal(res.action, "removed", "without a trusted backup it takes out only its entry");
    assert.equal(readFileSync(elsewhere, "utf8"), "keep me");
    assert.ok(!(SERVER in JSON.parse(readFileSync(path, "utf8")).mcpServers));
  });

  test(`${id}: a file that changes between the plan and the write is not overwritten`, () => {
    const h = tmp(`${id}-race-`);
    const path = put(h, id, REAL[id]);
    const p = plan(id, ENGINE, h);
    writeFileSync(path, "{}");
    assert.throws(() => apply(p, ENGINE, join(h, "b")), /changed while Recall was setting up/);
    assert.equal(readFileSync(path, "utf8"), "{}");
  });
}

test("detection: folders, settings files and commands, only inside the given home", () => {
  const h = tmp("detect-");
  const env = { PATH: "/usr/bin:/bin", EXCELLENT_RECALL_ISOLATED: "1" };
  assert.deepEqual(detectClients(env, h), { cursor: false, gemini: false, antigravity: false, antigravity_cli: false });
  mkdirSync(join(h, ".cursor"));
  mkdirSync(join(h, ".gemini", "antigravity"), { recursive: true });
  assert.deepEqual(detectClients(env, h), { cursor: true, gemini: false, antigravity: true, antigravity_cli: false }, "Antigravity's folder isn't Gemini CLI, and the CLI copy needs its own file");
  mkdirSync(join(h, ".local", "bin"), { recursive: true });
  writeFileSync(join(h, ".local", "bin", "gemini"), "#!/bin/sh\n");
  chmodSync(join(h, ".local", "bin", "gemini"), 0o755);
  assert.equal(detectClients(env, h).gemini, true);
});

test("proof: reads sessions from the label-then-JSON answer and from structured content", () => {
  const t = { content: [{ type: "text", text: 'Recall: past session data\n{"sessions":[{"session_id":"codex:b","title":"T","agent":"codex","started":"2026-11-03T09:00:00Z"}]}' }] };
  assert.deepEqual(sessionsOf(t), [{ title: "T", agent: "codex", started: "2026-11-03", id: "codex:b" }]);
  assert.equal(sessionsOf({ structuredContent: { sessions: [{ title: "S" }] } })[0].title, "S");
  assert.deepEqual(sessionsOf({ content: [{ type: "text", text: "nothing" }] }), []);
});

test("proof: run from a folder with no sessions: checks the server answers and says that is all it checked", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  try {
    const r = await run(["--yes"], { ...env, FAKE_CWD: h });
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Recall's MCP server answers \(2 tools, [\d.]+ m?s\)\. ~ has no indexed sessions, so an agent working there finds nothing yet/);
    assert.match(r.out, /Why the import moved to a queue/, "the newest sessions, from the engine's own list");
    assert.doesNotMatch(r.out, /First recall works/);
  } finally {
    await srv.close();
  }
});

test("proof: a server that never answers times out, one that isn't there fails", async () => {
  const h = tmp("proof-");
  const silent = join(h, "silent");
  writeFileSync(silent, "#!/bin/sh\nsleep 30\n");
  chmodSync(silent, 0o755);
  const r = await mcpCall(silent, { cwd: h, timeoutMs: 500, request: { method: "tools/list" } });
  assert.equal(r.ok, false);
  assert.match(r.error, /no answer/);
  const gone = await mcpCall(join(h, "missing"), { cwd: h, timeoutMs: 2_000, request: { method: "tools/list" } });
  assert.equal(gone.ok, false);
  const quits = join(h, "quits");
  writeFileSync(quits, "#!/bin/sh\nexit 3\n");
  chmodSync(quits, 0o755);
  const q = await mcpCall(quits, { cwd: h, timeoutMs: 5_000, request: { method: "tools/list" } });
  assert.equal(q.ok, false, "a server that exits at once is a failure, not a crash");
});

// --- the whole installer, five agents --------------------------------------------------------------------------

function run(args, env) {
  return new Promise((resolve) => {
    // a person runs it from their project folder: FAKE_PROJECT stands for that folder when it exists
    const cwd = env.FAKE_CWD || (env.FAKE_PROJECT && existsSync(env.FAKE_PROJECT) ? env.FAKE_PROJECT : undefined);
    const c = spawn(process.execPath, [BIN, ...args], { env, cwd, stdio: ["ignore", "pipe", "pipe"] });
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

function fiveAgentHome() {
  const h = tmp("five-");
  mkdirSync(join(h, ".claude", "projects", "p1"), { recursive: true });
  writeFileSync(join(h, ".claude", "projects", "p1", "s1.jsonl"), "{}\n");
  mkdirSync(join(h, ".codex", "sessions", "2026", "11"), { recursive: true });
  writeFileSync(join(h, ".codex", "sessions", "2026", "11", "rollout-a.jsonl"), "{}\n");
  put(h, "cursor", REAL.cursor);
  put(h, "gemini", REAL.gemini);
  put(h, "antigravity", REAL.antigravity);
  put(h, "antigravity_cli", REAL.antigravity_cli);
  mkdirSync(join(h, ".gemini", "antigravity"), { recursive: true });
  mkdirSync(join(h, "work", "app"), { recursive: true });
  return h;
}

/** Every file under the home and its hash, to prove a dry run writes nothing. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else out[relative(dir, p)] = st.isFile() ? sha(p) : "link";
    }
  };
  walk(dir);
  return out;
}

async function fiveAgentEnv(h) {
  const key = makeKey();
  const srv = await serveRelease({ files: { "excellent-engine-linux-x86_64": fakeEngine({ stateDir: join(h, "state"), codex: true }) }, key });
  const env = {
    PATH: "/usr/bin:/bin",
    HOME: h,
    NO_COLOR: "1",
    FAKE_LOG: join(h, "..", `${h.split("/").pop()}.engine.log`),
    FAKE_MCP_NODE: process.execPath,
    FAKE_MCP_JS,
    FAKE_PROJECT: join(h, "work", "app"),
    EXCELLENT_RECALL_DIR: join(h, ".local", "bin"),
    EXCELLENT_RECALL_APP_ENGINE: "",
    EXCELLENT_RECALL_ISOLATED: "1",
    EXCELLENT_HOME_OVERRIDE: h,
    EXCELLENT_STATE_DIR: join(h, "..", `${h.split("/").pop()}.state`),
    EXCELLENT_RECALL_PLATFORM: "linux",
    EXCELLENT_RECALL_ARCH: "x64",
    EXCELLENT_DOWNLOAD_BASE: srv.base,
    EXCELLENT_RECALL_RELEASE_KEY: key.pubLine,
  };
  return { srv, env };
}

test("--dry-run: shows every file it would change, downloads nothing, writes nothing", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  try {
    const before = snapshot(h);
    const r = await run(["--dry-run"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /What this changes:/);
    assert.match(r.out, /Claude Code: add the excellent_recall MCP server to ~\/\.claude\.json/);
    assert.match(r.out, /Codex: add the excellent_recall MCP server to ~\/\.codex\/config\.toml/);
    assert.match(r.out, /Cursor: add the excellent_recall MCP server to ~\/\.cursor\/mcp\.json/);
    assert.match(r.out, /Gemini CLI: add the excellent_recall MCP server to ~\/\.gemini\/settings\.json/);
    assert.match(r.out, /Antigravity: add the excellent_recall MCP server to ~\/\.gemini\/config\/mcp_config\.json/);
    assert.match(r.out, /Dry run: nothing was downloaded or changed/);
    assert.deepEqual(srv.hits, [], "no request at all");
    assert.deepEqual(snapshot(h), before, "every file as it was");
  } finally {
    await srv.close();
  }
});

test("one command: five agents connected, first recall over MCP, then uninstall puts every file back", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const files = ["cursor", "gemini", "antigravity", "antigravity_cli"].map((id) => CLIENTS[id].config(h));
  const before = files.map(sha);
  try {
    const r = await run(["--yes"], env);
    if (process.env.SHOW_OUTPUT) process.stderr.write(`\n----- install output -----\n${r.out}${r.err}----- end -----\n`);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Found Claude Code \(1 session\), Codex \(1 session\), Cursor, Gemini CLI, Antigravity and Antigravity CLI/);
    assert.match(r.out, /Added Recall to Claude Code, Codex, Cursor, Gemini CLI, Antigravity and Antigravity CLI\./);
    assert.match(r.out, /First recall works: from ~\/work\/app, as an agent working there would ask, an MCP search answered in [\d.]+ m?s with 2 recent sessions\./);
    assert.match(r.out, /Why the import moved to a queue/);
    assert.match(r.out, /Ready in \d+ s\./);
    for (const f of files) assert.deepEqual(JSON.parse(readFileSync(f, "utf8")).mcpServers[SERVER], entryFor(join(h, ".local", "bin", "excellent-engine")));
    const log = readFileSync(env.FAKE_LOG, "utf8");
    assert.match(log, /recall setup --json --agent all/);
    assert.ok(log.includes(`mcp cwd ${realpathSync(join(h, "work", "app"))}\n`), "the proof starts the server in the folder setup ran from, as an agent there would");

    const st = await run(["status"], env);
    assert.match(st.out, /Cursor: searches Recall/);
    assert.match(st.out, /Antigravity: searches Recall/);

    const off = await run(["agents", "off", "gemini"], env);
    assert.equal(off.code, 0, off.err + off.out);
    assert.equal(sha(files[1]), before[1], "Gemini's settings back as they were");
    const on = await run(["agents", "on", "gemini"], env);
    assert.equal(on.code, 0, on.err + on.out);
    assert.match(on.out, /Gemini CLI searches Recall/);

    const again = await run(["--yes"], env);
    assert.equal(again.code, 0, again.err + again.out);
    assert.match(again.out, /Cursor, Gemini CLI and Antigravity already search Recall|already search Recall/);

    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, u.err + u.out);
    assert.match(u.out, /Cursor: put back as it was/);
    assert.match(u.out, /Antigravity: put back as it was/);
    files.forEach((f, i) => assert.equal(sha(f), before[i], `${f} byte for byte as before`));
    assert.ok(!existsSync(join(h, ".local", "share", "excellent-recall", "backups")), "backups (which can hold other servers' keys) are gone");
    assert.ok(!existsSync(join(h, ".local", "share", "excellent-recall", "receipt.json")));
  } finally {
    await srv.close();
  }
});

test("only the agents asked for: --agent claude,cursor leaves the rest alone", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const others = ["gemini", "antigravity"].map((id) => [CLIENTS[id].config(h), sha(CLIENTS[id].config(h))]);
  try {
    const r = await run(["--yes", "--agent", "claude,cursor"], env);
    assert.equal(r.code, 0, r.err + r.out);
    assert.match(r.out, /Added Recall to Claude Code and Cursor\./);
    for (const [f, before] of others) assert.equal(sha(f), before);
    assert.match(readFileSync(env.FAKE_LOG, "utf8"), /recall setup --json --agent claude/);
  } finally {
    await srv.close();
  }
});

test("Cursor alone while Recall is off: refused before any file changes, with the command that works", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const before = sha(CLIENTS.cursor.config(h));
  try {
    const r = await run(["--yes", "--agent", "cursor"], env);
    assert.equal(r.code, 1);
    assert.match(r.err, /Recall isn't on yet\. Run npx excellent-recall --agent claude,codex,cursor/);
    assert.equal(sha(CLIENTS.cursor.config(h)), before);
    assert.ok(!existsSync(join(h, ".local", "bin", "excellent-engine")), "nothing downloaded");
    assert.deepEqual(srv.hits, []);
    const dry = await run(["--dry-run", "--agent", "cursor"], env);
    assert.equal(dry.code, 1, "the dry run says the same");
  } finally {
    await srv.close();
  }
});

test("only Cursor on the computer: nothing to index, nothing changed", async () => {
  const h = tmp("cursor-only-");
  mkdirSync(join(h, ".cursor"));
  const { srv, env } = await fiveAgentEnv(h);
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1);
    assert.match(r.err, /Recall indexes Claude Code and Codex sessions, and neither is on this computer/);
    assert.ok(!existsSync(CLIENTS.cursor.config(h)));
    assert.deepEqual(srv.hits, []);
  } finally {
    await srv.close();
  }
});

test("--dry-run is refused on every command but setup", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  try {
    for (const cmd of [["uninstall", "--yes"], ["update"], ["agents", "off", "cursor"], ["index"], ["status"]]) {
      const r = await run([...cmd, "--dry-run"], env);
      assert.equal(r.code, 2, `${cmd[0]}: ${r.err}`);
      assert.match(r.err, /--dry-run works with setup only/);
    }
    assert.deepEqual(srv.hits, []);
  } finally {
    await srv.close();
  }
});

test("the app installed later: entries move to the app's engine, status sees them, uninstall still restores bytes", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const cursor = CLIENTS.cursor.config(h);
  const before = sha(cursor);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const appEngine = join(h, "Applications", "Excellent.app", "Contents", "MacOS", "excellent-engine");
    mkdirSync(join(appEngine, ".."), { recursive: true });
    writeFileSync(appEngine, fakeEngine({ stateDir: join(h, "state"), codex: true }), { mode: 0o755 });
    const withApp = { ...env, EXCELLENT_RECALL_APP_ENGINE: appEngine, EXCELLENT_RECALL_PLATFORM: "darwin", EXCELLENT_RECALL_DARWIN: "25.0.0" };
    const st = await run(["status"], withApp);
    assert.match(st.out, /Cursor: searches Recall/, "its own entry still counts after the engine moved");
    const again = await run(["--yes"], withApp);
    assert.equal(again.code, 0, again.err + again.out);
    assert.match(again.out, /Cursor: point the excellent_recall MCP server at the current engine/);
    assert.equal(JSON.parse(readFileSync(cursor, "utf8")).mcpServers[SERVER].command, appEngine);
    const held = await run(["uninstall", "--yes"], withApp);
    assert.equal(held.code, 1, "agents still on this installer's engine: the documented hand-over comes first");
    assert.equal(JSON.parse(readFileSync(cursor, "utf8")).mcpServers[SERVER].command, appEngine, "nothing changed yet");
    await run(["agents", "off", "claude"], withApp); // the hand-over: search off for the engine's agents
    const u = await run(["uninstall", "--yes"], withApp);
    assert.equal(u.code, 0, u.err + u.out);
    assert.equal(sha(cursor), before, "byte for byte, through the move");
  } finally {
    await srv.close();
  }
});

test("an entry changed by hand: uninstall leaves it, keeps the engine it starts, and remembers it", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const cursor = CLIENTS.cursor.config(h);
  try {
    assert.equal((await run(["--yes"], env)).code, 0);
    const doc = JSON.parse(readFileSync(cursor, "utf8"));
    doc.mcpServers[SERVER].env = { MINE: "1" };
    writeFileSync(cursor, JSON.stringify(doc));
    const off = await run(["agents", "off", "cursor"], env);
    assert.equal(off.code, 1, "a client that couldn't be turned off is a failure");
    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 1, u.err + u.out);
    assert.match(u.out, /Cursor: left ~\/\.cursor\/mcp\.json as it is \(its excellent_recall entry was changed by hand\)/);
    assert.match(u.out, /Kept .*excellent-engine: an agent's settings still start it/);
    assert.ok(existsSync(join(h, ".local", "bin", "excellent-engine")));
    const receipt = JSON.parse(readFileSync(join(h, ".local", "share", "excellent-recall", "receipt.json"), "utf8"));
    assert.deepEqual(Object.keys(receipt.clients), ["cursor"], "only the entry it couldn't take out is remembered");
    assert.ok(receipt.sha256 && receipt.engineWasHere === false, "and the engine stays this installer's to remove");
    const fixed = JSON.parse(readFileSync(cursor, "utf8"));
    delete fixed.mcpServers[SERVER].env;
    writeFileSync(cursor, JSON.stringify(fixed));
    const again = await run(["uninstall", "--yes"], env);
    assert.equal(again.code, 0, again.err + again.out);
    assert.ok(!existsSync(join(h, ".local", "bin", "excellent-engine")), "the second uninstall finishes the job");
    assert.ok(!existsSync(join(h, ".local", "share", "excellent-recall", "receipt.json")));
  } finally {
    await srv.close();
  }
});

test("agents on without a setup receipt starts one, so agents off can undo it", async () => {
  const h = fiveAgentHome();
  const { srv, env } = await fiveAgentEnv(h);
  const gem = CLIENTS.gemini.config(h);
  const before = sha(gem);
  try {
    assert.equal((await run(["--yes", "--agent", "claude"], env)).code, 0);
    rmSync(join(h, ".local", "share", "excellent-recall", "receipt.json"));
    const on = await run(["agents", "on", "gemini"], env);
    assert.equal(on.code, 0, on.err + on.out);
    const off = await run(["agents", "off", "gemini"], env);
    assert.equal(off.code, 0, off.err + off.out);
    assert.equal(sha(gem), before);
    const none = await run(["agents", "off", "gemini"], env);
    assert.match(none.out, /Gemini CLI doesn't search Recall\. Nothing was changed\./);
  } finally {
    await srv.close();
  }
});

test("a file it won't write gets the lines to paste, and setup still finishes for the rest", async () => {
  const h = fiveAgentHome();
  writeFileSync(CLIENTS.cursor.config(h), '{\n  // mine\n  "mcpServers": {}\n}\n');
  const { srv, env } = await fiveAgentEnv(h);
  try {
    const r = await run(["--yes"], env);
    assert.equal(r.code, 1, "not every agent was connected");
    assert.match(r.out, /Cursor: ~\/\.cursor\/mcp\.json wasn't changed because it isn't plain JSON/);
    assert.match(r.out, /"excellent_recall": \{/);
    assert.match(r.out, /Added Recall to Claude Code, Codex, Gemini CLI, Antigravity and Antigravity CLI\./);
    assert.match(readFileSync(CLIENTS.cursor.config(h), "utf8"), /\/\/ mine/);
  } finally {
    await srv.close();
  }
});
