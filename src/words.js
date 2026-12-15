// Every sentence a person reads, in one place (RECALL-PACKAGE-STRATEGY.md section 5). Plain words; the app is "the free
// Mac app", never a "menu bar app"; nothing promises that nothing leaves the computer (a connected agent sends what it
// finds to its own model).

import { formatBytes, formatCount } from "./history.js";

const took = (ms) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

export const APP_URL = "https://excellent.so/download?via=recall-cli";
export const DOCS_URL = "https://excellent.so/docs/recall";

const agentName = { claude: "Claude Code", "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor", gemini: "Gemini CLI", antigravity: "Antigravity", antigravity_cli: "Antigravity CLI" };
export const nameOf = (a) => agentName[a] || a;
export const listNames = (agents) => {
  const n = agents.map(nameOf);
  return n.length <= 2 ? n.join(" and ") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
};

export const w = {
  title: "Excellent Recall",
  lede: "Your coding agents can search what they did before, with the session they found it in.",
  noModel: (os) =>
    `No account and no AI model: the index and the search run on this ${os === "macos" ? "Mac" : "computer"}.`,

  unsupported: (why) => `${why} Nothing was installed.`,
  noAgents:
    "Recall works with Claude Code, Codex, Cursor, Gemini CLI and Antigravity, and none is on this computer. Install one, then run this again.",

  found: (h, agents) => {
    const parts = agents.map((a) => (h[a] ? `${nameOf(a)} (${formatCount(h[a].sessions)} ${h[a].sessions === 1 ? "session" : "sessions"})` : nameOf(a)));
    const list = parts.length <= 2 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
    return h.bytes > 0 ? `Found ${list}: ${formatBytes(h.bytes)} of Claude Code and Codex logs to index.` : `Found ${list}. No Claude Code or Codex sessions yet: Recall indexes them as they come.`;
  },
  nothingToIndex: (clients) =>
    `Recall indexes Claude Code and Codex sessions, and neither is on this computer, so ${listNames(clients)} would have nothing to search. Nothing was changed.`,
  needsEngineAgent: (clients, have) =>
    `${listNames(clients)} search the history Recall indexes from Claude Code and Codex, and Recall isn't on yet. Run npx excellent-recall --agent ${[...have, ...clients].join(",")} to turn it on with ${listNames(have)}. Nothing was changed.`,
  clientKept: (a, where, why) =>
    `${nameOf(a)}: left ${where} as it is (${why}). Remove the excellent_recall server there yourself; npx excellent-recall uninstall tries again.`,
  notOursClient: (a, where) =>
    `${nameOf(a)}'s excellent_recall entry in ${where} wasn't added by this installer, so it stays. Remove it there yourself.`,
  uninstallAppClients: (agents) =>
    `Took Recall out of ${listNames(agents)}. Excellent is installed, and Recall belongs to it: turn it off in Excellent, Settings, Recall.`,
  disk: (indexBytes, free) =>
    free == null
      ? `The index will take about ${formatBytes(indexBytes)}.`
      : `The index will take about ${formatBytes(indexBytes)}. You have ${formatBytes(free)} free.`,
  lowDisk: "Recall stops adding sessions when less than 10 GB of disk is free, and starts again when there is room.",

  usingApp: "Excellent is installed: Recall uses the app's engine and its index.",
  confirm: (agents) => `Turn on search for ${listNames(agents)}? Agents search the project they're in.`,
  planTitle: "What this changes:",
  planEngine: (where) => `  Engine: ${where}`,
  planFile: (agent, path, what) => `  ${nameOf(agent)}: ${what} ${path}`,
  planIndex: "  Index: your existing sessions, on this computer, then new ones in the background",
  dryRun: "Dry run: nothing was downloaded or changed. Run it without --dry-run to go ahead.",
  paste: (agent, path, why, text) =>
    `${nameOf(agent)}: ${path} wasn't changed because ${why}. To connect it yourself, add this to it:\n${text}`,
  otherEntry: (agent, path) =>
    `${nameOf(agent)}: ${path} already has an excellent_recall server that this installer didn't write. Left as it is.`,
  proofOk: (n, ms, project) =>
    `First recall works: from ${project}, as an agent working there would ask, an MCP search answered in ${took(ms)} with ${formatCount(n)} recent ${n === 1 ? "session" : "sessions"}.`,
  proofTools: (n, ms, project) =>
    `Recall's MCP server answers (${formatCount(n)} tools, ${took(ms)}). ${project} has no indexed sessions, so an agent working there finds nothing yet; in a project you've worked on with Claude Code or Codex it finds sessions like these, your newest:`,
  proofEmpty: "The MCP server answers; no session is indexed yet, so there is nothing to search until your agents add some.",
  proofFail: (why) => `The MCP server didn't answer a test search (${why}). npx excellent-recall doctor shows more.`,
  readyIn: (s) => `Ready in ${s} s.`,
  reload: (agent, how) => `  ${nameOf(agent)}: ${how}`,
  next: "Next, in each agent:",
  restartIt: (agents) => `  ${listNames(agents)}: restart ${agents.length === 1 ? "it" : "each"}.`,
  thenAsk: "Then ask something like:",
  notTTY:
    "This isn't a terminal, so nothing was changed. To go ahead without questions, run: npx excellent-recall --yes",
  declined: "Nothing was changed.",

  downloaded: (v) => `Downloaded the Recall engine${v ? ` ${v}` : ""}, signature checked`,
  installedAt: (p) => `Installed at ${p}`,
  noMacEngine:
    "This release doesn't have a Recall engine for a Mac yet. Excellent, the free Mac app, carries its own: install it, then run this again.",
  connected: (agents) => `Added Recall to ${listNames(agents)}. npx excellent-recall uninstall takes it out again.`,
  connectProblem: (a, why) => `${nameOf(a)}: ${why}`,

  indexing: (n, pending) =>
    `Indexing, newest sessions first...  ${formatCount(n)} sessions searchable${pending ? `, ${formatCount(pending)} logs to go` : ""}`,
  allSearchable: (n) => `All ${formatCount(n)} sessions are searchable.`,
  background: (minutes) =>
    minutes >= 3
      ? `Indexing goes on in the background at low priority. For a history this size it takes about ${minutes} minutes. You can close this window; npx excellent-recall status shows progress.`
      : "Indexing goes on in the background at low priority. You can close this window; npx excellent-recall status shows progress.",
  noSchedule: (why) =>
    `Nothing indexes in the background on this machine${why ? ` (${why})` : ""}. Run npx excellent-recall index to index new sessions.`,

  restart: (agents) => `Restart ${listNames(agents)}, then ask something like:`,
  example: '  "What did we decide about the retry limit last month?"',

  keys: (n) =>
    `Recall left ${formatCount(n)} ${n === 1 ? "key" : "keys"} out of its index. Excellent, the free Mac app, can take them out of the logs too, and lets you search this history yourself.`,
  app: "To search this history yourself, and keep your agents to your rules while they work, get Excellent, the free Mac app. It uses this same index.",
  openApp: "Open the download page?",
  linuxMachines: "See this machine's agents from your Mac: Excellent, Settings, Machines.",

  // status
  statusReady: (n) => `Recall is ready: ${formatCount(n)} sessions searchable.`,
  statusBuilding: (n, pending) =>
    `Recall is indexing: ${formatCount(n)} sessions searchable so far${pending ? `, ${formatCount(pending)} logs to go` : ""}.`,
  statusOff: "Recall is off. Run npx excellent-recall to turn it on.",
  statusPaused: "Recall is paused; its index is kept. Run npx excellent-recall to turn it on again.",
  notInstalled: "Recall isn't installed here. Run npx excellent-recall to set it up.",
  newer: (v) => `Version ${v} is out: npx excellent-recall update`,

  // uninstall
  uninstallApp:
    "Excellent is installed, and Recall belongs to it. Turn Recall off in Excellent: Settings, Recall. Nothing was changed.",
  uninstallAppRemoved: (p) =>
    `Removed ${p}. Excellent is installed, and Recall belongs to it: turn Recall off in Excellent, Settings, Recall.`,
  uninstallAppKept: (p) =>
    `Excellent is installed, and Recall belongs to it, but your agents may still run this installer's engine at ${p}, so it stays. To hand over: in Excellent, Settings, Recall, turn search off for each agent, run npx excellent-recall uninstall, then turn search back on in Excellent.`,
  notOurs:
    "This installer didn't set up Recall here, so nothing was changed. To turn Recall off anyway: excellent-engine recall stop",
  keptOthers: (agents) =>
    `Recall was already in use here before this installer. Took Recall out of ${listNames(agents)} only; the rest stays as it was.`,
  keptOthersNone:
    "Recall was already in use here before this installer, and it connected no agent of its own, so nothing was changed.",
  missingEngine: (p) =>
    `The Recall engine this installer added is gone from ${p}, so Recall couldn't be turned off. Run npx excellent-recall again to put it back, then uninstall.`,
  appOlder: (app, ours) =>
    `Excellent's own engine (${app}) is older than the Recall engine already here (${ours}). Update Excellent (Check for Updates), then run this again. Nothing was changed.`,
  releaseTooOld: (v, min) => `This release (${v}) is older than the installer needs (${min} or later). Nothing was installed.`,
  notAnEngine: (p) => `${p} is there already and isn't an Excellent engine. Move it aside, then run this again. Nothing was installed.`,
  newerHere: (have, rel) => `Recall's engine here (${have}) is newer than the release (${rel}). Keeping it.`,
  checksOff: "Version checks are off: status won't ask excellent.so for the latest version.",
  checksOn: "Version checks are on: status asks excellent.so for the latest version at most once a day.",
  stopped: "Recall is off: your agents no longer search it, and nothing indexes in the background.",
  removedEngine: (p) => `Removed ${p}`,
  keptEngine: (p, why) => `Kept ${p}: ${why}`,
  indexKept: (dir) => `Your Recall index is still in ${dir}/recall. Delete that folder to remove it.`,
};
