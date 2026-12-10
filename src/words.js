// Every sentence a person reads, in one place (RECALL-PACKAGE-STRATEGY.md section 5). Plain words; the app is "the free
// Mac app", never a "menu bar app"; nothing promises that nothing leaves the computer (a connected agent sends what it
// finds to its own model).

import { formatBytes, formatCount } from "./history.js";

export const APP_URL = "https://excellent.so/download?via=recall-cli";
export const DOCS_URL = "https://excellent.so/docs/recall";

const agentName = { claude: "Claude Code", codex: "Codex" };
export const nameOf = (a) => agentName[a] || a;
export const listNames = (agents) => agents.map(nameOf).join(" and ");

export const w = {
  title: "Excellent Recall",
  lede: "Claude Code and Codex can search what your agents did before, with the session they found it in.",
  noModel: (os) =>
    `No account and no AI model: the index and the search run on this ${os === "macos" ? "Mac" : "computer"}.`,

  unsupported: (why) => `${why} Nothing was installed.`,
  noAgents:
    "Recall works with Claude Code and Codex, and neither is on this computer. Install one, then run this again.",

  found: (h, agents) => {
    const parts = agents.map((a) => `${nameOf(a)} (${formatCount(h[a].sessions)} sessions)`);
    const bytes = agents.reduce((n, a) => n + h[a].bytes, 0);
    return `Found ${parts.join(" and ")}: ${formatBytes(bytes)} of logs.`;
  },
  disk: (indexBytes, free) =>
    free == null
      ? `The index will take about ${formatBytes(indexBytes)}.`
      : `The index will take about ${formatBytes(indexBytes)}. You have ${formatBytes(free)} free.`,
  lowDisk: "Recall stops adding sessions when less than 10 GB of disk is free, and starts again when there is room.",

  usingApp: "Excellent is installed: Recall uses the app's engine and its index.",
  confirm: (agents) => `Turn on search for ${listNames(agents)}? Agents search the project they're in.`,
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
  stopped: "Recall is off: Claude Code and Codex no longer search it, and nothing indexes in the background.",
  removedEngine: (p) => `Removed ${p}`,
  keptEngine: (p, why) => `Kept ${p}: ${why}`,
  indexKept: (dir) => `Your Recall index is still in ${dir}/recall. Delete that folder to remove it.`,
};
