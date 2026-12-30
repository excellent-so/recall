// Downloads the engine from Excellent's release folder and checks it the way scripts/install.sh does: the signature on
// SHA256SUMS first, against the key written below (never one from the download), then the engine's hash.

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { dirname, join } from "node:path";
import { ed25519FromAuthorizedKey, verifySshSig } from "./sshsig.js";

// The release signing key, the same line as RELEASE_KEY in scripts/install.sh (its private half never leaves the
// release machine). The download also serves it as release-key.pub, for checking by hand.
export const RELEASE_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIL3NUUJ/CJFiqSHg6e/w0147f6Mch2I8z+CoBm2kmoAm excellent-watch release 2026-11-15";
export const NAMESPACE = "excellent-watch-release";
export const DEFAULT_BASE = "https://www.excellent.so/download";

const MAX_ENGINE_BYTES = 200 * 1024 * 1024;

export function downloadBase(env = process.env) {
  const base = (env.EXCELLENT_DOWNLOAD_BASE || DEFAULT_BASE).replace(/\/+$/, "");
  if (!allowed(new URL(base))) throw new Error("The download address must start with https://.");
  return base;
}

/**
 * The key a release must be signed with: always the one written above, except for a release served from this
 * computer (the tests), which may name its own throwaway key.
 */
export function trustedKeyLine(env = process.env) {
  const u = new URL(downloadBase(env));
  if (env.EXCELLENT_RECALL_RELEASE_KEY && u.protocol === "http:" && isLoopback(u)) return env.EXCELLENT_RECALL_RELEASE_KEY;
  return RELEASE_KEY;
}

/** GET a URL into a Buffer. HTTPS only (plain HTTP only to this computer, for tests); follows up to 5 redirects. */
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
const isLoopback = (u) => LOOPBACK.includes(u.hostname);

/** HTTPS anywhere; plain HTTP only to this computer (tests). Checked for every request, redirects included. */
function allowed(u) {
  return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u));
}

export function get(url, { maxBytes = 4 * 1024 * 1024, timeoutMs = 120_000, redirects = 5, loopbackOnly } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error(`Not a valid address: ${url}`));
    }
    if (!allowed(u)) return reject(new Error(`Won't download from ${u.origin}: only HTTPS.`));
    // a request to this computer (tests) may only ever lead to this computer
    const local = loopbackOnly ?? isLoopback(u);
    if (local && !isLoopback(u)) return reject(new Error(`A download from this computer redirected to ${u.origin}.`));
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.get(u, { headers: { "user-agent": "excellent-recall" }, timeout: timeoutMs }, (res) => {
      const { statusCode = 0, headers } = res;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error(`Too many redirects from ${url}`));
        let next;
        try {
          next = new URL(headers.location, u);
        } catch {
          return reject(new Error(`${url} redirected to an invalid address.`));
        }
        if (u.protocol === "https:" && next.protocol !== "https:") return reject(new Error("A download redirected away from HTTPS."));
        if (!allowed(next)) return reject(new Error(`A download redirected to ${next.origin}: only HTTPS.`));
        return resolve(get(next.toString(), { maxBytes, timeoutMs, redirects: redirects - 1, loopbackOnly: local }));
      }
      if (statusCode !== 200) {
        res.resume();
        const err = new Error(`${url} answered ${statusCode}`);
        err.status = statusCode;
        return reject(err);
      }
      const chunks = [];
      let n = 0;
      res.on("data", (c) => {
        n += c.length;
        if (n > maxBytes) {
          req.destroy(new Error(`${url} is larger than expected`));
          return;
        }
        chunks.push(c);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`${url} took too long`)));
    req.on("error", reject);
  });
}

/** Name to checksum. A name listed twice maps to null: an ambiguous entry authorizes nothing. */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text).split("\n")) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(\S+)$/i);
    if (m) out.set(m[2], out.has(m[2]) ? null : m[1].toLowerCase());
  }
  return out;
}

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** `excellent-engine 1.8.0` on VERSION's first line gives "1.8.0". */
export function parseVersionFile(text) {
  const m = String(text).match(/excellent-engine\s+(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}

/**
 * Fetches and checks the release's signed list. Returns `{ base, sums, version, files }`. Throws with words a person can act
 * on when the signature is missing or wrong.
 */
export async function fetchRelease(env = process.env, { timeoutMs = 120_000 } = {}) {
  const base = downloadBase(env);
  const sumsBuf = await get(`${base}/SHA256SUMS`, { timeoutMs });
  let sigBuf;
  try {
    sigBuf = await get(`${base}/SHA256SUMS.sig`, { timeoutMs });
  } catch (e) {
    throw new Error(`The release's signature is missing (${e.message}). Nothing was installed.`);
  }
  const ok = verifySshSig({
    message: sumsBuf,
    signatureText: sigBuf.toString("utf8"),
    namespace: NAMESPACE,
    trustedKey: ed25519FromAuthorizedKey(trustedKeyLine(env)),
  });
  if (!ok) throw new Error("The release's signature doesn't match Excellent's release key. Nothing was installed.");
  const sums = parseSums(sumsBuf.toString("utf8"));
  if (!sums.get("VERSION")) throw new Error("The release doesn't list its version. Nothing was installed.");
  const v = await get(`${base}/VERSION`, { timeoutMs });
  if (sha256(v) !== sums.get("VERSION")) throw new Error("The release's VERSION file doesn't match its checksum.");
  const version = parseVersionFile(v.toString("utf8"));
  if (!version) throw new Error("The release's VERSION file has no version number. Nothing was installed.");
  // the signed files themselves, so the engine can check them again without fetching (it may have no curl)
  return { base, sums, version, files: { SHA256SUMS: sumsBuf, "SHA256SUMS.sig": sigBuf, VERSION: v } };
}

/** Downloads `asset`, checks it against the signed list and installs it at `dest` in one rename. */
export async function installEngine({ release, asset, dest }) {
  if (release.sums.has(asset) && release.sums.get(asset) === null) {
    throw new Error(`The release lists ${asset} more than once. Nothing was installed.`);
  }
  const want = release.sums.get(asset);
  if (!want) {
    const err = new Error(`This release has no ${asset}.`);
    err.code = "NO_ASSET";
    throw err;
  }
  const buf = await get(`${release.base}/${asset}?via=npm`, { maxBytes: MAX_ENGINE_BYTES, timeoutMs: 600_000 });
  if (sha256(buf) !== want) throw new Error("The download doesn't match its checksum. Nothing was installed.");
  mkdirSync(dirname(dest), { recursive: true, mode: 0o755 });
  const staged = join(dirname(dest), `.excellent-engine.${randomBytes(6).toString("hex")}`);
  try {
    const fd = openSync(staged, "wx", 0o700);
    try {
      writeFileSync(fd, buf); // writes all of it, or throws
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // what is on disk is what was checked, before it replaces anything
    if (sha256(readFileSync(staged)) !== want) throw new Error("The engine wasn't written in full. Nothing was replaced.");
    chmodSync(staged, 0o755);
    renameSync(staged, dest);
  } catch (e) {
    rmSync(staged, { force: true });
    throw e;
  }
  return { bytes: buf.length, sha256: want };
}

/** The SHA-256 of a file on disk, or null. */
export function fileSha256(path) {
  try {
    return sha256(readFileSync(path));
  } catch {
    return null;
  }
}
