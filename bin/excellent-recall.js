#!/usr/bin/env node
const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  process.stderr.write(`excellent-recall needs Node 18 or later; this is ${process.version}.\n`);
  process.exit(1);
}
import("../src/launcher.js").then(({ main }) => main()).then((code) => process.stdout.write("", () => process.exit(code)));
