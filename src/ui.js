// Terminal output and questions. Questions are asked only at a terminal; elsewhere the default answer is used.

import { createInterface } from "node:readline";

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;
const wrap = (code) => (s) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const bold = wrap("1");
export const dim = wrap("2");
export const green = wrap("32");

// `excellent join --json` (join/events.js) takes the words and the questions: stdout then carries only its events
let sink = null;
export function useSink(s) {
  sink = s;
  return () => {
    if (sink === s) sink = null;
  };
}

export const say = (s = "") => (sink ? sink.log("info", s) : process.stdout.write(`${s}\n`));
export const warn = (s) => (sink ? sink.log("warn", s) : process.stderr.write(`${s}\n`));
export const done = (s) => say(`${green("✓")} ${s}`);
export const note = (s) => say(`  ${s}`);

/** Yes/no question. `def` is the answer for Return, and for every run without a terminal. */
export async function ask(question, def, { tty = process.stdin.isTTY && process.stdout.isTTY } = {}) {
  if (sink) return sink.ask(question, def);
  if (!tty) return def;
  const hint = def ? "[Y/n]" : "[y/N]";
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => rl.question(`${question} ${hint} `, resolve));
    const a = String(answer).trim().toLowerCase();
    if (!a) return def;
    return a === "y" || a === "yes";
  } finally {
    rl.close();
  }
}

/** One line that rewrites itself at a terminal, and prints only when it changes elsewhere. */
export function progress() {
  let last = "";
  const tty = process.stdout.isTTY;
  return {
    update(text) {
      if (text === last) return;
      last = text;
      if (tty) process.stdout.write(`\r\x1b[2K  ${text}`);
      else say(`  ${text}`);
    },
    end() {
      if (tty && last) process.stdout.write("\n");
    },
  };
}
