// Small JSON files this installer keeps (its receipt, its settings, the last version check), written so a crash or a
// link left in the way can't leave half a file or write somewhere else.

import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function readJson(path) {
  try {
    if (!lstatSync(path).isFile()) return null; // never through a link
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(tmp, path); // replaces a link at `path` itself, never what it points to
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
