#!/usr/bin/env node
// `excellent join …` (docs/features/F-join.md). Other Excellent commands live in the app and its engine.
// Each command loads only its own modules: `threads hook` runs at every agent session start.

const major = Number(process.versions.node.split(".")[0]);
if (major < 18) {
  process.stderr.write(`excellent needs Node 18 or later; this is ${process.version}.\n`);
  process.exit(1);
}
const USAGE =
  "usage: excellent setup|install|status|agents|search|index|update|uninstall|doctor|mcp|feed|hooks|version|help\n       excellent team [create|invite|join|status|memory|billing|...]\n       excellent join [pack|plan|prove|status|uninstall|help]\n       excellent threads [hook|sync-hq|send|inbox|claim|find|thread|log|clear]";
const RECALL = new Set(["install", "setup", "status", "agents", "search", "index", "update", "uninstall", "doctor", "mcp", "feed", "hooks", "version", "help", "--help", "-h", "--version", "-v"]);
const argv = process.argv.slice(2);
const [cmd, ...rest] = argv;
const first = argv.find((a, i) => !a.startsWith("-") && argv[i - 1] !== "--agent");
if (cmd === "team") {
  import("../src/team.js").then(({ teamMain }) => teamMain(rest)).then((code) => process.stdout.write("", () => process.exit(code)));
} else if (cmd === "threads") {
  import("../src/threads.js").then(({ threadsMain }) => threadsMain(rest)).then((code) => process.exit(code));
} else if (cmd === "join") {
  // exit once stdout has drained: with --json the app reads the last event off a pipe, written asynchronously on macOS
  import("../src/join/cli.js").then(({ joinMain }) => joinMain(rest)).then((code) => process.stdout.write("", () => process.exit(code)));
} else if (RECALL.has(cmd) || RECALL.has(first)) {
  import("../src/launcher.js").then(({ main }) => main(argv)).then((code) => process.stdout.write("", () => process.exit(code)));
} else {
  if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify({ ok: false, error: USAGE })}\n`);
  else process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}
