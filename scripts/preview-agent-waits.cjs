#!/usr/bin/env node
// Capture the marks of agents that wait for another task in Chromium: the
// waiting chip, the count on the other task, the agent capsule and the robots
// on the rows of the links, painted by the built plugin's own Reading view code on invented notes, on every open
// lane, in light, dark and forced colors. Fails when a mark is hard to read,
// animates, makes its line taller, isn't level with its capsule or outlives
// the agent chip setting. The contract is in agent-waits.md.
//   node scripts/preview-agent-waits.cjs [--out DIR]
"use strict";

require("./hermetic-bob-env.cjs");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { mock } = require("node:test");
const { agentNote, makeWaitsEnv } = require("./agent-waits-harness.cjs");
const { findChromium } = require("./preview-task-link-agent-marks.cjs");
const { CdpClient, cdpTarget, escapeHtml, freePort, sleep } = require("./preview-property-cards.cjs");
const { css } = require("./preview-obsidian-baseline.cjs");

const MIN_CONTRAST = 4.5;
const LANES = [" ", "/", "*", "?"];
const AGENTS = {
  running: agentNote("running"),
  failed: agentNote("failed"),
};
// What each task waits for, by the chip it gets. The tasks they name are the
// second list.
const WAITING = [
  ["plan#^running"],
  ["plan#^plain"],
  ["plan#^failed"],
  ["plan#^canceled"],
  ["plan#^running", "plan#^failed", "plan#^plain"],
  ["plan#^long"],
];
const TITLES = ["Write the docs", "Tidy the tests", "Ship the release", "Announce it", "Update the site", "Check the numbers"];

function parseArgs(argv) {
  const args = { out: path.join(os.tmpdir(), "bob-agent-waits-preview") };
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--out" && argv[at + 1]) args.out = path.resolve(argv[++at]);
    else if (argv[at] === "--help" || argv[at] === "-h") {
      console.log("Usage: node scripts/preview-agent-waits.cjs [--out DIRECTORY]");
      process.exit(0);
    } else throw new Error(`Unknown argument: ${argv[at]}`);
  }
  return args;
}

const waiting = (lane) => WAITING.map((targets, at) => [
  `- [${lane}] #task ${TITLES[at]} #agent ^w${at}`,
  `\t- 🪢 **LINKS:** ${targets.map((target) => `starts after [[${target}]]`).join(" • ")}`,
].join("\n")).join("\n");
const targets = (lane) => [
  `- [${lane}] #task Fix the parser [[agents/2026/running|🤖 running]] ^running`,
  `- [${lane}] #task Draft the outline ^plain`,
  `- [${lane}] #task Fix the lexer [[agents/2026/failed|🤖 failed]] ^failed`,
  "- [-] #task Drop the old site ^canceled",
  `- [${lane}] #task Move every report of the last year ^long`,
].join("\n");

const STATES = ["running", "queued", "needs_you", "review", "review_thin", "failed"];
const id = (state) => state.replace("_", "-");
const chain = (state) => [
  `- [/] #task Parse ${state} [[agents/2026/${state}|🤖 ${state}]] ^${id(state)}`,
  `\t- 🪢 **LINKED FROM:** [[work#^${id(state)}]] (starts after) • [[work#^notes]] (see)`,
].join("\n");
const follower = (state) => [
  `- [ ] #task Document ${state} [[agents/2026/${state}|🤖 ${state}]] ^${id(state)}`,
  `\t- 🪢 **LINKS:** starts after [[plan#^${id(state)}]]`,
].join("\n");
const ROWS = {
  "work.md": `${STATES.map(follower).join("\n")}\n- [ ] #task Read the notes ^notes`, "plan.md": STATES.map(chain).join("\n"),
  ...Object.fromEntries(STATES.map((state) => [`agents/2026/${state}.md`, agentNote(state, { host: "athena" })])),
};

const html = (node) => {
  if (node.nodeType === 3) return escapeHtml(node.nodeValue);
  const tag = node.tagName.toLowerCase();
  const attributes = Object.entries(node.attributes).map(([name, value]) => ` ${name}="${escapeHtml(value)}"`).join("");
  return tag === "input" ? '<input type="checkbox">' : `<${tag}${attributes}>${node.childNodes.map(html).join("")}</${tag}>`;
};

// One rendered list per lane and end of the link, from the production painter.
async function sections() {
  const drawn = [];
  for (const lane of LANES) {
    const env = await makeWaitsEnv({
      "work.md": waiting(lane), "plan.md": targets(lane),
      ...Object.fromEntries(Object.entries(AGENTS).map(([name, text]) => [`agents/2026/${name}.md`, text])),
    });
    for (const [note, title] of [["work.md", "waits"], ["plan.md", "is waited for"]]) {
      const page = env.page(note).render();
      await env.settle();
      drawn.push(`<section><h2>[${lane}] ${title}</h2><ul>${html(page.root).replace(/^<div>|<\/div>$/g, "")}</ul></section>`);
      if (!page.marks().length) throw new Error(`[${lane}] ${title}: nothing was painted`);
    }
  }
  // The rows of the links, with the other task's robot in every state.
  const env = await makeWaitsEnv(ROWS, { links: true });
  for (const [note, title] of [["work.md", "LINKS"], ["plan.md", "LINKED FROM"]]) {
    const page = await env.page(note, { links: true }).renderLinks();
    drawn.push(`<section><h2>${title}</h2><ul>${html(page.root).replace(/^<div>|<\/div>$/g, "")}</ul></section>`);
    if (page.robots().length !== STATES.length) throw new Error(`${title}: ${page.robots().length} robots, not ${STATES.length}`);
  }
  mock.timers.reset();
  return drawn;
}

const PAGE_CSS = `
  body { margin: 0; padding: 12px 24px; font: 16px/1.5 var(--font-text); background: var(--background-primary); color: var(--text-normal); }
  body { --text-warning: var(--color-orange); }
  main { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 20px; }
  h2 { margin: 6px 0 2px; font-size: 12px; font-weight: 500; color: var(--text-muted); }
  ul { margin: 0; padding: 0; list-style: none; }
  li { padding: 2px 8px; white-space: nowrap; }
  li a { color: var(--text-accent); }
  /* The vault's lane tints. */
  li[data-task="/"] { background: color-mix(in srgb, var(--color-yellow) 14%, transparent); }
  li[data-task="*"] { background: color-mix(in srgb, var(--color-green) 14%, transparent); }
  li[data-task="?"] { background: color-mix(in srgb, var(--color-red) 13%, transparent); }
`;

// Runs in the page. How each mark reads and what it does to its line.
function measure() {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const luminance = (colors) => {
    canvas.clearRect(0, 0, 1, 1);
    for (const color of colors) {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((byte) => {
      const value = byte / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const marks = [...document.querySelectorAll(".bob-agent-wait, .bob-agent-next")];
  const read = marks.map((mark) => {
    const behind = [];
    for (let node = mark; node; node = node.parentElement) behind.unshift(getComputedStyle(node).backgroundColor);
    const [back, ink] = [luminance(behind), luminance([...behind, getComputedStyle(mark).color])];
    return {
      ratio: Math.round(100 * (Math.max(back, ink) + 0.05) / (Math.min(back, ink) + 0.05)) / 100,
      mark: `${mark.dataset.bobAgentWaitTone} on [${mark.closest("li").dataset.task}]: ${mark.textContent}`,
    };
  }).sort((a, b) => a.ratio - b.ratio);
  const robots = [...document.querySelectorAll(".bob-relation-entry .bob-task-link-agent")];
  const heights = () => [...document.querySelectorAll("li")].map((li) => li.getBoundingClientRect().height);
  const shown = heights();
  for (const mark of [...marks, ...robots]) mark.style.display = "none";
  const bare = heights();
  for (const mark of [...marks, ...robots]) mark.style.removeProperty("display");
  const middle = (el) => { const { top, height } = el.getBoundingClientRect(); return top + height / 2; };
  const level = [...marks.filter((mark) => mark.matches(".bob-agent-wait")), ...robots]
    .map((mark) => Math.abs(middle(mark) - middle(mark.previousElementSibling)));
  document.body.classList.remove("bob-agent-chips");
  const off = [...marks, ...robots].filter((mark) => mark.getBoundingClientRect().width).length;
  document.body.classList.add("bob-agent-chips");
  return {
    marks: marks.length, robots: robots.length, lowest: read[0], weak: read,
    taller: shown.filter((height, at) => Math.abs(height - bare[at]) > 0.5).length,
    unlevel: level.filter((gap) => gap > 1).length,
    moving: [...marks, ...robots].flatMap((mark) => mark.getAnimations({ subtree: true })).length,
    stillShownWhenOff: off,
  };
}

async function evaluate(client, expression) {
  const { result, exceptionDetails } = await client.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  const drawn = await sections();
  fs.mkdirSync(out, { recursive: true });
  const styles = fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8");
  const body = `<main>${drawn.join("")}</main>`;
  const profile = fs.mkdtempSync(path.join("/tmp", "bob-agent-waits-"));
  const port = await freePort();
  const child = spawn(findChromium(), [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", `--remote-debugging-port=${port}`,
    "--remote-allow-origins=*", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  let client = null;
  const report = [];
  try {
    client = new CdpClient(await cdpTarget(port, child), globalThis.WebSocket);
    await client.call("Emulation.setDeviceMetricsOverride", { width: 1240, height: 900, deviceScaleFactor: 2, mobile: false });
    for (const [name, theme, forced] of [["light", "light"], ["dark", "dark"], ["forced", "dark", true]]) {
      await client.call("Emulation.setEmulatedMedia", { features: [
        { name: "forced-colors", value: forced ? "active" : "none" }, { name: "prefers-color-scheme", value: theme },
      ] });
      const found = await evaluate(client, `(async () => {
        document.head.innerHTML = "<style>" + ${JSON.stringify(css())} + "</style><style>" + ${JSON.stringify(styles)} + "</style><style>" + ${JSON.stringify(PAGE_CSS)} + "</style>";
        document.body.innerHTML = ${JSON.stringify(body)};
        document.body.dataset.theme = "${theme}";
        document.body.className = "theme-${theme} bob-agent-chips bob-task-tag-marks";
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { ...(${measure})(), height: document.documentElement.scrollHeight };
      })()`);
      const { data } = await client.call("Page.captureScreenshot", {
        format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1240, height: found.height, scale: 1 },
      });
      fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, "base64"));
      report.push({ name, ...found, weak: found.weak.filter(({ ratio }) => ratio < MIN_CONTRAST) });
    }
  } finally {
    if (client) client.close();
    child.kill("SIGTERM");
    await sleep(300);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  fs.writeFileSync(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  for (const { name, marks, robots, lowest } of report) console.log(`${name}: ${marks} marks and ${robots} robots, lowest contrast ${lowest.ratio}:1 (${lowest.mark})`);
  console.log(`Images in ${out}`);
  const wrong = report.filter((entry) => entry.weak.length || entry.taller || entry.unlevel || entry.moving || entry.stillShownWhenOff);
  if (wrong.length) throw new Error(`Hard to read, taller, not level, moving or not hidden: ${JSON.stringify(wrong)}`);
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
