// The installer against a real engine binary, end to end, in a temporary home. Opt-in:
//   EXCELLENT_RECALL_REAL_ENGINE=/path/to/excellent-engine node --test test/real-engine.test.js
// The engine runs with EXCELLENT_HOME_OVERRIDE and EXCELLENT_STATE_DIR set, so it treats the run as isolated: it never
// calls launchd or systemd and installs no login item. Agents, logs and settings are all made up, inside the temp home.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanup, makeKey, serveRelease, tmp } from "./helpers.js";

after(cleanup);

const ENGINE = process.env.EXCELLENT_RECALL_REAL_ENGINE;
const BIN = fileURLToPath(new URL("../bin/excellent-recall.js", import.meta.url));
const ASSET = process.platform === "darwin" ? "excellent-engine-macos-aarch64" : `excellent-engine-linux-${process.arch === "arm64" ? "aarch64" : "x86_64"}`;

function run(args, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [BIN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    c.on("close", (code) => resolve({ code, out, err }));
  });
}

const line = (o) => JSON.stringify(o);

function syntheticHome() {
  const h = tmp("real-home-");
  const project = join(h, ".claude", "projects", "-work-app");
  mkdirSync(project, { recursive: true });
  const fakeToken = `ghp_${"A1b2C3d4".repeat(4)}Zz9Y`; // made up, in the shape the scrubber recognizes
  writeFileSync(
    join(project, "s1.jsonl"),
    [
      line({ sessionId: "s1", cwd: "/work/app", type: "user", timestamp: "2026-11-02T10:00:00Z", uuid: "u1", message: { role: "user", content: "What retry limit should the uploader use?" } }),
      line({ sessionId: "s1", cwd: "/work/app", type: "assistant", timestamp: "2026-11-02T10:00:05Z", uuid: "u2", parentUuid: "u1", message: { role: "assistant", content: [{ type: "text", text: "We set the retry limit to three, because the backup service rate-limits after four attempts." }] } }),
      line({ sessionId: "s1", cwd: "/work/app", type: "user", timestamp: "2026-11-02T10:01:00Z", uuid: "u3", parentUuid: "u2", message: { role: "user", content: `Use the token ${fakeToken} for the deploy.` } }),
    ].join("\n") + "\n",
  );
  const bin = join(h, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho 2.0.0\n");
  chmodSync(join(bin, "claude"), 0o755);
  return h;
}

test("real engine: install, search, status, uninstall", { skip: !ENGINE && "set EXCELLENT_RECALL_REAL_ENGINE" }, async () => {
  const key = makeKey();
  const h = syntheticHome();
  const srv = await serveRelease({ files: { [ASSET]: readFileSync(ENGINE) }, key, version: "1.9.0" });
  try {
    const env = {
      PATH: `${join(h, "bin")}:/usr/bin:/bin`,
      HOME: h,
      NO_COLOR: "1",
      TMPDIR: join(h, "tmp"),
      EXCELLENT_HOME_OVERRIDE: h,
      EXCELLENT_STATE_DIR: join(h, "state"),
      EXCELLENT_RECALL_ISOLATED: "1",
      EXCELLENT_RECALL_APP_ENGINE: "",
      EXCELLENT_DOWNLOAD_BASE: srv.base,
      EXCELLENT_RECALL_RELEASE_KEY: key.pubLine,
    };
    mkdirSync(env.TMPDIR);
    const r = await run(["--yes"], env);
    assert.equal(r.code, 0, `${r.out}\n${r.err}`);
    assert.match(r.out, /Downloaded the Recall engine 1\.9\.0, signature checked/);
    assert.match(r.out, /Added Recall to Claude Code/);
    assert.match(r.out, /sessions searchable|All \d+ sessions are searchable/);
    // the first recall over MCP, against the real server: a project search or, from a folder without sessions, the
    // honest fallback; never a failure (REVIEW-GEMINI-2 finding 1)
    assert.doesNotMatch(r.err, /didn't answer a test search/);
    assert.match(r.out, /First recall works|Recall's MCP server answers|nothing to search until/);
    const config = readFileSync(join(h, ".claude.json"), "utf8");
    assert.match(config, /excellent_recall/, "Claude Code's config in the temp home names Recall's MCP server");
    assert.match(config, new RegExp(join(h, ".local", "bin", "excellent-engine").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")));

    const q = await run(["search", "retry", "limit"], env);
    assert.equal(q.code, 0, q.err);
    assert.match(q.out, /retry limit/i);
    assert.match(q.out, /claude-code:s1#\d+/, "a real citation");

    const s = await run(["status"], env);
    assert.equal(s.code, 0, s.err);
    assert.match(s.out, /Claude Code: searches Recall/);

    const raw = JSON.parse(
      await new Promise((resolve) => {
        const c = spawn(join(h, ".local", "bin", "excellent-engine"), ["recall", "status", "--json"], { env });
        let o = "";
        c.stdout.on("data", (d) => (o += d));
        c.on("close", () => resolve(o));
      }),
    );
    assert.equal(raw.ok, true);
    assert.ok(raw.secretsRemoved >= 1, `secretsRemoved: ${raw.secretsRemoved}`);
    assert.ok(typeof raw.schedule === "string", `schedule: ${raw.schedule}`);
    assert.ok(!JSON.stringify(raw).includes("A1b2C3d4"), "the made-up token is nowhere in status");

    const u = await run(["uninstall", "--yes"], env);
    assert.equal(u.code, 0, `${u.out}\n${u.err}`);
    assert.match(u.out, /Recall is off/);
    assert.ok(!existsSync(join(h, ".local", "bin", "excellent-engine")));
    // there was no config before install, so restoring it byte for byte means it is gone again
    const cfg = join(h, ".claude.json");
    assert.ok(!existsSync(cfg) || !/excellent_recall/.test(readFileSync(cfg, "utf8")), "Recall is out of Claude Code's config");
  } finally {
    await srv.close();
  }
});
