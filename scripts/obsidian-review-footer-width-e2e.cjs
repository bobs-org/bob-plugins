#!/usr/bin/env node
// The review footer's width in a real, scratch Obsidian. Obsidian's status bar is
// as wide as its content and hangs from the right edge, so the footer sheds words
// instead of running off the window's left. Never opens the live vault.
"use strict";

const assert = require("node:assert/strict");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { captureShot, evaluate, pause } = require("./obsidian-task-anatomy-look-e2e.cjs");

const HELP = [
  "Usage: node --experimental-websocket scripts/obsidian-review-footer-width-e2e.cjs [OPTIONS]",
  "",
  "Check that the review footer fits narrow and wide windows in an isolated real Obsidian vault.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/obsidian/current/app/obsidian)",
  "  -h, --help              Print help",
  "  -r, --report PATH       Write the JSON report, and a screenshot of each width beside it",
  "  -s, --self-test         Run offline self-tests",
].join("\n");

// One task for each of several review groups, so the full footer is wider than a
// narrow window.
const OLD = "[created:: 2026-10-01] [fresh:: 2026-10-05]";
const DOC = [
  "# Review", "- [ ] #task A new task [created:: 2026-10-20]", "- [ ] #task Another new task [created:: 2026-10-21]",
  `- [/] #task A pending task ${OLD}`, `- [*] #task A next task ${OLD}`, `- [ ] #task An old task ${OLD}`,
  `- [ ] #task A scheduled task [scheduled:: 2026-10-10] ${OLD}`, "",
].join("\n");
// From wide to narrow: the footer sheds words as it shrinks.
const WIDTHS = [1400, 1010, 990, 800, 600, 480];
const CASES = [
  ...WIDTHS.map((width) => ({ name: `the review footer fits a window ${width} pixels wide`, run: fits, width })),
  { name: "without its cap the same footer would run off a narrow window", run: runsOff, width: WIDTHS.at(-1) },
];

function pageFooter() {
  const footer = document.querySelector(".status-bar > .bob-freshness");
  const box = footer.getBoundingClientRect();
  const bar = footer.closest(".status-bar").getBoundingClientRect();
  return {
    text: footer.innerText.replace(/\s+/g, " ").trim(),
    shown: box.width > 0,
    clipped: footer.scrollWidth > footer.clientWidth + 1,
    inside: bar.left >= -0.5 && box.left >= -0.5 && bar.right <= window.innerWidth + 0.5,
  };
}

async function startReview(client) {
  await evaluate(client, () => {
    window.app.workspace.leftSplit?.collapse();
    window.app.workspace.rightSplit?.collapse();
  });
  // Other items take width too. One that cannot wrap keeps the bar from
  // shrinking on its own, which is when the cap matters.
  await evaluate(client, () => {
    const el = document.createElement("div");
    el.className = "status-bar-item";
    el.textContent = "39,389 characters";
    el.style.cssText = "flex: none; white-space: nowrap;";
    document.querySelector(".status-bar").prepend(el);
  });
  await base.setDoc(client, DOC, [1, 10]);
  await evaluate(client, async () => {
    await window.app.workspace.activeLeaf.view.save();
    window.app.plugins.plugins["bob-navigation-hotkeys"].api.walkMode.select("s");
  });
  await base.waitFor(client, 'document.querySelector(".bob-freshness")?.getBoundingClientRect().width || 0',
    (width) => width > 0, "the review footer", 8000);
}

// Wide enough to need the cap, or the cases above prove nothing.
async function runsOff(client, { width }) {
  await evaluate(client, () => {
    document.head.createEl("style", { text: ".status-bar { max-width: none !important; }" });
  });
  // Another task paints every word again.
  await readAt(client, WIDTHS[0]);
  await evaluate(client, () => window.app.workspace.activeLeaf.view.editor.setCursor(2, 10));
  await pause(600);
  const footer = await readAt(client, width);
  assert.equal(footer.inside, false, JSON.stringify(footer));
}

let texts = null;

async function readAt(client, width) {
  await client.call("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 2, mobile: false });
  await pause(600);
  return evaluate(client, pageFooter);
}

async function fits(client, { width }, args) {
  const footer = await readAt(client, width);
  await captureShot(client, args, `review-footer-${width}`);
  const seen = JSON.stringify(footer);
  assert.ok(footer.shown && !footer.clipped && footer.inside, seen);
  assert.match(footer.text, /Review 1\/6/, seen);
  assert.ok(texts.every((text) => text.length >= footer.text.length), `a narrower window never says more: ${seen}`);
  texts.push(footer.text);
  return footer.text;
}

async function run(client, entry, { args }) {
  if (!texts) {
    await startReview(client);
    texts = [];
  }
  return entry.run(client, entry, args);
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log(HELP);
  if (args.selfTest) return base.selfTest();
  await base.runE2e(args, { defaultGroups: ["width"], groups: { width: { cases: CASES, run } } });
}

main().catch((error) => {
  console.error((error && error.stack) || error);
  process.exitCode = error && error.exitCode ? error.exitCode : 1;
});
