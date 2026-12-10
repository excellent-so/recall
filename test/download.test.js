import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { downloadBase, fetchRelease, installEngine, parseSums, parseVersionFile, RELEASE_KEY, trustedKeyLine } from "../src/download.js";
import { cleanup, makeKey, serveRelease, tmp } from "./helpers.js";

after(cleanup);

const ASSET = "excellent-engine-linux-x86_64";

test("a signed release installs, executable, in one rename", async () => {
  const key = makeKey();
  const engine = Buffer.from("#!/bin/sh\necho '{}'\n");
  const srv = await serveRelease({ files: { [ASSET]: engine }, key });
  try {
    const env = { EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine };
    const release = await fetchRelease(env);
    assert.equal(release.version, "9.9.9");
    const dest = join(tmp(), "bin", "excellent-engine");
    await installEngine({ release, asset: ASSET, dest });
    assert.deepEqual(readFileSync(dest), engine);
    assert.equal(statSync(dest).mode & 0o777, 0o755);
    assert.ok(srv.hits.some((h) => h.endsWith(`${ASSET}?via=npm`)), "the engine download carries via=npm");
  } finally {
    await srv.close();
  }
});

test("a release signed by another key installs nothing", async () => {
  const key = makeKey();
  const trusted = makeKey();
  const srv = await serveRelease({ files: { [ASSET]: Buffer.from("x") }, key });
  try {
    const env = { EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: trusted.pubLine };
    await assert.rejects(fetchRelease(env), /doesn't match Excellent's release key/);
  } finally {
    await srv.close();
  }
});

test("a missing signature installs nothing", async () => {
  const key = makeKey();
  const srv = await serveRelease({ files: { [ASSET]: Buffer.from("x") }, key, sig: null });
  try {
    await assert.rejects(fetchRelease({ EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine }), /signature is missing/);
  } finally {
    await srv.close();
  }
});

test("an engine that doesn't match the signed list is refused", async () => {
  const key = makeKey();
  const srv = await serveRelease({ files: { [ASSET]: Buffer.from("good") }, key });
  try {
    const release = await fetchRelease({ EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine });
    release.sums.set(ASSET, "0".repeat(64));
    const dest = join(tmp(), "excellent-engine");
    await assert.rejects(installEngine({ release, asset: ASSET, dest }), /doesn't match its checksum/);
    assert.throws(() => statSync(dest));
  } finally {
    await srv.close();
  }
});

test("a release without this machine's engine says so", async () => {
  const key = makeKey();
  const srv = await serveRelease({ files: { [ASSET]: Buffer.from("x") }, key });
  try {
    const release = await fetchRelease({ EXCELLENT_DOWNLOAD_BASE: srv.base, EXCELLENT_RECALL_RELEASE_KEY: key.pubLine });
    await assert.rejects(installEngine({ release, asset: "excellent-engine-macos-aarch64", dest: join(tmp(), "e") }), (e) => e.code === "NO_ASSET");
  } finally {
    await srv.close();
  }
});

test("plain http only to this computer; parsing", () => {
  assert.throws(() => downloadBase({ EXCELLENT_DOWNLOAD_BASE: "http://example.com/download" }), /https/);
  assert.equal(downloadBase({}), "https://www.excellent.so/download");
  assert.equal(parseVersionFile("excellent-engine 1.8.0\ncommit x"), "1.8.0");
  const sums = parseSums(`${"a".repeat(64)}  one\n${"B".repeat(64)} *two\nnoise\n`);
  assert.equal(sums.get("one"), "a".repeat(64));
  assert.equal(sums.get("two"), "b".repeat(64));
});

test("the release key can't be swapped for a real download", () => {
  assert.equal(trustedKeyLine({ EXCELLENT_RECALL_RELEASE_KEY: "ssh-ed25519 AAAA other" }), RELEASE_KEY);
  assert.equal(
    trustedKeyLine({ EXCELLENT_RECALL_RELEASE_KEY: "ssh-ed25519 AAAA other", EXCELLENT_DOWNLOAD_BASE: "https://mirror.example/download" }),
    RELEASE_KEY,
  );
  assert.equal(trustedKeyLine({ EXCELLENT_RECALL_RELEASE_KEY: "k", EXCELLENT_DOWNLOAD_BASE: "http://127.0.0.1:9/d" }), "k");
});

test("a name listed twice in the signed list authorizes nothing", async () => {
  const sums = parseSums(`${"a".repeat(64)}  ${ASSET}\n${"b".repeat(64)}  ${ASSET}\n`);
  assert.equal(sums.get(ASSET), null);
  await assert.rejects(installEngine({ release: { base: "http://127.0.0.1:9", sums }, asset: ASSET, dest: join(tmp(), "e") }), /more than once/);
});

test("a request to this computer can't be redirected away from it, and https loopback can't name a key", async () => {
  const http = await import("node:http");
  const server = http.createServer((req, res) => res.writeHead(302, { location: "https://example.com/x" }).end());
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { get } = await import("../src/download.js");
    await assert.rejects(get(`http://127.0.0.1:${server.address().port}/a`), /redirected/);
  } finally {
    await new Promise((r) => server.close(r));
  }
  assert.equal(trustedKeyLine({ EXCELLENT_RECALL_RELEASE_KEY: "k", EXCELLENT_DOWNLOAD_BASE: "https://127.0.0.1/d" }), RELEASE_KEY);
});
