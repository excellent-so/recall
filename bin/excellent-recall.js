#!/usr/bin/env node
import { main } from "../src/cli.js";

const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  process.stderr.write(`excellent-recall needs Node 18 or later; this is ${process.version}.\n`);
  process.exit(1);
}
main().then((code) => process.exit(code));
