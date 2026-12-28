#!/usr/bin/env node
// Render the production walker footer (s/t/w/n, bank `b`, and agents `a`), the
// production Gmail task and Keep items, and the production bracket-mode
// selector in Chromium. The page
// paints every panel state from the walker_footers, today_walk, and
// bank_walk_family_b plans plus an integrated bar that repaints
// s → t → w → n → b in one host to prove the selector rect never moves
// (invariant 7) and the panel swaps synchronously with the five-letter
// selector and the s/t/b attention marks, with Today calm and over its limit.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const repoRoot = path.resolve(__dirname, "..");
const ledgerRoot = path.join(repoRoot, "plugins/bob-ledger-tools");
const navRoot = path.join(repoRoot, "plugins/bob-navigation-hotkeys");

function parseArgs(argv) {
  const args = { out: path.join("/tmp", "bob-walker-footer-preview") };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--out" && argv[index + 1]) args.out = path.resolve(argv[++index]);
    else if (argv[index] === "--help" || argv[index] === "-h") {
      console.log("Usage: node scripts/preview-walker-footer.cjs [--out DIRECTORY]");
      process.exit(0);
    } else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return args;
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  if (fs.existsSync(cache)) {
    const candidates = [];
    for (const browserDir of fs.readdirSync(cache)) {
      if (!browserDir.startsWith("chromium-")) continue;
      for (const platformDir of ["chrome-linux64", "chrome-linux", "chrome-headless-shell-linux64", "chrome-mac/Chromium.app/Contents/MacOS"]) {
        for (const name of ["chrome", "chrome-headless-shell", "Chromium"]) {
          const executable = path.join(cache, browserDir, platformDir, name);
          if (fs.existsSync(executable)) candidates.push(executable);
        }
      }
    }
    if (candidates.length) return candidates.sort().at(-1);
  }
  throw new Error("Could not find headless Chromium. Set CHROMIUM_PATH to an installed browser executable.");
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function makeHtml({ ledgerSource, navSource, css, navCss }) {
  return fs.readFileSync(path.join(__dirname, "preview-walker-footer.template.html"), "utf8")
    .replace("__PRODUCTION_CSS__", () => css)
    .replace("__NAV_CSS__", () => navCss)
    .replace("__LEDGER_SOURCE__", () => safeJson(ledgerSource))
    .replace("__NAV_SOURCE__", () => safeJson(navSource));
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message || JSON.stringify(message.error)}`));
      else pending.resolve(message.result || {});
    });
  }

  static async connect(endpoint) {
    let WebSocketClient = typeof globalThis.WebSocket === "function" ? globalThis.WebSocket : null;
    if (!WebSocketClient) {
      try { WebSocketClient = require("undici").WebSocket || null; }
      catch (error) { WebSocketClient = null; }
    }
    if (!WebSocketClient) throw new Error("The preview needs Node 22+ WebSocket or the undici WebSocket client.");
    const socket = new WebSocketClient(endpoint);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    return new CdpClient(socket);
  }

  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.call("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception && response.exceptionDetails.exception.description || response.exceptionDetails.text);
    }
    return response.result && response.result.value;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForFile(file, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(file)) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${file}`);
}

async function waitForPreview(client) {
  const start = Date.now();
  let lastState = null;
  while (Date.now() - start < 15000) {
    lastState = await client.evaluate("({ ready: Boolean(window.__previewReady), error: window.__previewError || '' })");
    if (lastState.error) throw new Error(`Preview page error: ${lastState.error}`);
    if (lastState.ready) return;
    await sleep(50);
  }
  throw new Error(`Walker footer preview did not become ready: ${JSON.stringify(lastState)}`);
}

// The elements matching `selector` as one 3x shot, close enough to judge an
// icon at 12px. They must sit together on the page.
async function captureCloseUp(client, selector, output) {
  const clip = await client.evaluate(`(() => {
    const rects = Array.from(document.querySelectorAll(${JSON.stringify(selector)}), (node) => node.getBoundingClientRect());
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    return {
      x: left + scrollX, y: top + scrollY,
      width: Math.max(...rects.map((rect) => rect.right)) - left,
      height: Math.max(...rects.map((rect) => rect.bottom)) - top,
      scale: 3,
    };
  })()`);
  const response = await client.call("Page.captureScreenshot", {
    format: "png", fromSurface: true, captureBeyondViewport: true, clip,
  });
  fs.writeFileSync(output, Buffer.from(response.data, "base64"));
}

async function capturePage(client, output) {
  await client.evaluate("document.fonts && document.fonts.ready");
  await client.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  const metrics = await client.call("Page.getLayoutMetrics");
  const width = Math.ceil(metrics.cssContentSize.width);
  const height = Math.ceil(metrics.cssContentSize.height);
  const response = await client.call("Page.captureScreenshot", {
    format: "png", fromSurface: true, captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
  fs.writeFileSync(output, Buffer.from(response.data, "base64"));
}

function contrastFailures(fixture) {
  const failures = [];
  const check = (label, value) => {
    if (value !== null && value !== undefined && value < 4.5) {
      failures.push(`${fixture.id} ${label} contrast is ${value}:1`);
    }
  };
  check("due", fixture.dueContrast);
  check("context", fixture.contextContrast);
  check("detail", fixture.detailContrast);
  check("hint", fixture.hintContrast);
  check("meter", fixture.meterContrast);
  for (const group of fixture.groups) check(`${group.key} group`, group.contrast);
  for (const group of fixture.allGroupColors || []) {
    check(`${group.hue || "neutral"} group token`, group.contrast);
  }
  if (fixture.linkPrev) check("prev arm", fixture.linkPrev.contrast);
  if (fixture.linkNext) check("next arm", fixture.linkNext.contrast);
  return failures;
}

// Red Today data marks `t` with a dot off-family and with ink when selected;
// at-cap data leaves no mark, title, or label behind.
function todayMarkFailures(mode) {
  const failures = [];
  const { today } = mode;
  const red = mode.tone === "red";
  const selected = mode.mode === "t";
  if (mode.tAttentionDot !== (red && !selected)) failures.push(`t dot is ${mode.tAttentionDot}`);
  if (mode.tAttentionInk !== (red && selected)) failures.push(`t ink is ${mode.tAttentionInk}`);
  if (today.tier !== (red ? "over" : null)) failures.push(`t tier is ${today.tier}`);
  const label = "Today: 12/10 links · 2 over limit";
  const title = red ? (selected ? label : `${label} — click to show`) : null;
  if (today.title !== title) failures.push(`t title is ${JSON.stringify(today.title)}`);
  if (red ? !String(today.ariaLabel).includes(title) : /over limit/.test(String(today.ariaLabel))) {
    failures.push(`t aria-label is ${JSON.stringify(today.ariaLabel)}`);
  }
  if (red && !selected) {
    if (!today.dotInside || !today.dotOnTop) failures.push(`t dot is clipped or covered: ${JSON.stringify(today)}`);
    if (!(today.dotContrast >= 3)) failures.push(`t dot contrast is ${today.dotContrast}:1`);
  }
  return failures;
}

// The Gmail pill beside the footer and Keep: same height and type as Keep's
// pill, readable ink, the right segments, and no trace of it at zero.
function gmailPillFailures(gmail) {
  const failures = [];
  const near = (a, b, slack = 0.5) => Math.abs(a - b) <= slack;
  const expected = {
    absent: [],
    "news only": ["news 2 lucide-mail solid", "2 new or replied email tasks"],
    "due only": ["due 1 lucide-mail-open dashed", "1 email task due again"],
    both: [
      "news 12 lucide-mail solid", "12 new or replied email tasks",
      "due 3 lucide-mail-open dashed", "3 email tasks due again",
    ],
    zero: [],
  };
  for (const [name, want] of Object.entries(expected)) {
    const state = gmail[name];
    const painted = state.pills.flatMap((pill) => [
      `${pill.kind} ${pill.count} ${pill.iconName.replace("svg-icon ", "")} ${pill.borderStyle}`, pill.name,
    ]);
    if (painted.join("|") !== want.join("|")) failures.push(`${name} paints ${JSON.stringify(painted)}`);
    for (const pill of state.pills) {
      const at = `${name} ${pill.kind}`;
      if (!near(pill.box.height, state.keepPill.height) || !near(pill.box.top, state.keepPill.top)) {
        failures.push(`${at} is ${pill.box.height}px at ${pill.box.top}, Keep ${state.keepPill.height}px at ${state.keepPill.top}`);
      }
      if (!(pill.contrast >= 4.5)) failures.push(`${at} contrast is ${pill.contrast}:1`);
      if (pill.fontSize !== state.keepFont || pill.fontWeight !== "600") failures.push(`${at} type is ${pill.fontSize} ${pill.fontWeight}`);
      if (pill.shadow !== "none") failures.push(`${at} keeps a button shadow`);
    }
    if (state.pills.length && !near(state.keep.left - state.gmail.right, 8)) {
      failures.push(`${name} sits ${state.keep.left - state.gmail.right}px from Keep`);
    }
  }
  if (!near(gmail.both.pillGap, gmail.both.keepGap, 1)) {
    failures.push(`the chevron gap is ${gmail.both.pillGap}px, Keep's is ${gmail.both.keepGap}px`);
  }
  for (const part of ["footer", "keep", "selector"]) {
    if (!near(gmail.zero[part].left, gmail.absent[part].left) || !near(gmail.zero[part].width, gmail.absent[part].width)) {
      failures.push(`zero moves the ${part}: ${JSON.stringify([gmail.zero[part], gmail.absent[part]])}`);
    }
  }
  return failures;
}

// Across widths: the pill keeps its natural size and only the footer gives.
function gmailShrinkFailures(matrix) {
  const failures = [];
  for (const theme of ["light", "dark"]) {
    const entries = matrix.filter((entry) => entry.theme === theme);
    const width = (entry, part) => entry.gmail.both[part].width;
    for (const part of ["gmail", "keep"]) {
      const widths = entries.map((entry) => width(entry, part));
      if (Math.max(...widths) - Math.min(...widths) > 0.5) failures.push(`${theme}: the ${part} item flexes: ${widths}`);
    }
    const footers = entries.map((entry) => width(entry, "footer"));
    if (!(footers.at(-1) < footers[0])) failures.push(`${theme}: the footer does not shrink: ${footers}`);
  }
  return failures;
}

// The glyphs of the groups that share a hue, GMAIL's envelope, REVIEW's eye and
// REF's book: painted before the label in the group list and in the current group, and
// on no other group.
function groupGlyphFailures(byId, width) {
  const failures = [];
  const check = (id, tier, part) => {
    const at = `${id} ${part} ${tier} glyph`;
    const glyph = byId[id].glyphs[tier][part];
    if (!glyph) return failures.push(`${at} is not shown`);
    const { content, masked, inFlow, sameInk, lead } = glyph;
    if (content !== '""' || !masked || !inFlow || !sameInk) failures.push(`${at} is painted wrong: ${JSON.stringify(glyph)}`);
    if (glyph.width < 11 || Math.abs(glyph.width - glyph.height) > 0.5) failures.push(`${at} is ${glyph.width}x${glyph.height}px`);
    if (!(lead >= glyph.width + 2 && lead <= glyph.width + 8)) failures.push(`${at} label starts ${lead}px in`);
    if (!(glyph.contrast >= 4.5)) failures.push(`${at} contrast is ${glyph.contrast}:1`);
  };
  for (const [id, tier, context, detail] of [
    ["s-gmail-reply", "gmail", "GMAIL 1/3", "↩ Ada · 9d"],
    ["s-gmail-lane", "gmail", "GMAIL 1/3", "↩ Ada Lovelace-Byron of the Analytical Engine · 9d · in NEXT"],
    ["s-gmail-nudge", "gmail", "GMAIL 1/3", "Follow-up due · Ada"],
    ["s-review-failed", "in_review", "REVIEW 1/41", "bob-cli-16i · failed · 2h"],
    ["s-review-asks", "in_review", "REVIEW 2/41", `${"research-".repeat(6)}lead… · needs you · 42m`],
    ["s-ref-new", "ref", "REF 1/21", "new"],
    ["s-ref-wip", "ref", "REF 17/21", "in WIP · confirmed yesterday"],
    ["s-ref-rotten", "ref", "REF 21/21", "rotten 2d · every 7d"],
  ]) {
    const item = byId[id];
    if (!item || item.contextText !== context || item.detailText !== detail) failures.push(`${id} mismatch: ${JSON.stringify(item)}`);
    else check(id, tier, "context");
  }
  // The narrowest bar has no room for the group list.
  for (const [id, due, context, tiers, groups] of [
    ["s-gmail-off", "Review 17 due", "12 commitments", ["gmail"], "gmail new tickler rotten"],
    ["s-review-off", "Review 119 due", "74 commitments", ["gmail", "in_review"], "gmail in_review pending next tickler rotten"],
    ["s-review-beside", "Review 44/119", "WIP 1/8", ["gmail", "in_review"], "gmail in_review next tickler rotten"],
    ["s-ref-off", "Review 100 due", "90 commitments", ["in_review", "ref"], "pre new in_review ref pending next rotten post"],
    ["s-ref-beside", "Review 14/100", "REVIEW 1/31", ["ref"], "pre new ref pending next rotten post"],
  ]) {
    const item = byId[id];
    if (!item || item.dueText !== due || item.contextText !== context) {
      failures.push(`${id} mismatch: ${JSON.stringify(item)}`);
      continue;
    }
    if (item.glyphs.others) failures.push(`${id} has a glyph on another group`);
    const shown = item.groups.map((group) => group.key);
    for (const tier of tiers) if (shown.includes(tier)) check(id, tier, "group");
    if (width >= (id === "s-gmail-off" ? 700 : 1100) && shown.join(" ") !== groups) failures.push(`${id} shows ${shown}`);
    if (!groups.startsWith(shown.join(" "))) failures.push(`${id} drops a group before a later one: ${shown}`);
  }
  for (const { id, glyphs } of Object.values(byId)) {
    for (const tier of ["gmail", "in_review", "ref"]) {
      const { groupShift, context } = glyphs[tier];
      if (Math.abs(groupShift) > 0.5) failures.push(`${id}: the glyph moves ${tier} ${groupShift}px off its group line`);
      if (context && Math.abs(glyphs.contextShift) > 0.5) failures.push(`${id}: the glyph moves the current group ${glyphs.contextShift}px off the line`);
    }
  }
  if (width >= 1100 && byId["s-gmail-nudge"]?.answerTier !== "tickler") {
    failures.push(`s-gmail-nudge chip is ${byId["s-gmail-nudge"]?.answerTier}, not tickler`);
  }
  return failures;
}

function validateMatrix(entry) {
  const failures = gmailPillFailures(entry.gmail).map((failure) => `gmail pill: ${failure}`);
  if (entry.cabinetOverlay420?.width < 400 || entry.cabinetOverlay420?.cancelHidden !== true
    || entry.cabinetOverlay420?.labelVisible !== true || entry.cabinetOverlay420?.keysVisible !== true
    || entry.cabinetOverlay420?.nounEllipsisReady !== true) {
    failures.push(`420px cabinet overlay does not preserve its label/keys, shed esc, and ellipsize nouns: ${JSON.stringify(entry.cabinetOverlay420)}`);
  }
  const states = entry.cabinetStates || {};
  if (states.openLead?.verb !== "open" || states.openLead?.noun !== "Albums" || states.openLead?.target !== "open") {
    failures.push(`open-lead overlay is ${JSON.stringify(states.openLead)}`);
  }
  if (states.closeLead?.verb !== "close" || states.closeLead?.noun !== "Projects" || states.closeLead?.target !== "close") {
    failures.push(`close-lead overlay is ${JSON.stringify(states.closeLead)}`);
  }
  if (states.propertiesTarget?.verb !== "close" || states.propertiesTarget?.noun !== "Properties" || states.propertiesTarget?.target !== "close") {
    failures.push(`properties-target overlay is ${JSON.stringify(states.propertiesTarget)}`);
  }
  if (states.noopLead?.verb !== "no other cabinets" || states.noopLead?.muted !== true) {
    failures.push(`no-op lead overlay is ${JSON.stringify(states.noopLead)}`);
  }
  if (states.narrow?.leadVisible !== true || states.narrow?.verb !== "open") {
    failures.push(`narrow overlay dropped its lead: ${JSON.stringify(states.narrow)}`);
  }
  const tiers = ["pre", "gmail", "new", "projects", "in_review", "ref", "pending", "next", "recurring", "tickler", "rotten", "post"];
  const colors = tiers.map((tier) => entry.allTierColors[tier]);
  if (colors.some((color) => !color)) failures.push("the all-tier fixture is missing an ink");
  if (new Set(colors).size !== tiers.length - 4) failures.push("the eight walk hues are not distinct with PRE/POST bookends, REF in PRE's cyan, GMAIL in NEW's red, and REVIEW in TICKS' blue");
  if (entry.allTierColors.ref !== entry.allTierColors.pre) failures.push("REF does not share PRE's cyan ink");
  if (entry.allTierColors.gmail !== entry.allTierColors.new) failures.push("GMAIL does not share NEW's red ink");
  if (entry.allTierColors.in_review !== entry.allTierColors.tickler) failures.push("REVIEW does not share TICKS' blue ink");
  if (entry.allTierColors.pre !== entry.allTierColors.post) failures.push("POST does not share PRE's cyan ink");
  const byId = Object.fromEntries(entry.fixtures.map((item) => [item.id, item]));
  failures.push(...groupGlyphFailures(byId, entry.width));
  for (const fixture of entry.fixtures) {
    const wantPanel = fixture.id.startsWith("s-")
      ? "s"
      : fixture.id.startsWith("t-")
        ? "t"
        : fixture.id.startsWith("w-")
          ? "w"
          : fixture.id.startsWith("n-")
            ? "n"
            : fixture.id.startsWith("b-")
              ? "b"
              : fixture.id.startsWith("a-")
                ? "a"
                : "n";
    if (fixture.panel !== wantPanel) failures.push(`${fixture.id} paints panel ${fixture.panel}, not ${wantPanel}`);
    if (fixture.overflow > 1) failures.push(`${fixture.id} overflows its host by ${fixture.overflow}px`);
    failures.push(...contrastFailures(fixture).map((failure) => `${entry.theme} ${entry.width}px: ${failure}`));
  }
  // State-table spot checks: the panel must say what its state row says.
  const linksMatch = (id) => byId[id] && byId[id].linksMatch !== false;
  for (const id of ["n-both", "n-arrows", "n-unicode", "n-dupe"]) {
    if (!linksMatch(id)) failures.push(`${id} painted arms differ from the view arms`);
  }
  if (!byId["n-create"] || !byId["n-create"].linkNext || byId["n-create"].linkNext.dashed !== true) {
    failures.push("n-create next arm is not a dashed creation target");
  }
  if (byId["n-prev-only"] && byId["n-prev-only"].linkNext !== null) {
    failures.push("n-prev-only shows a next arm");
  }
  if (byId["n-none"] && byId["n-none"].linkStatus !== "no ‹ / › links in this note") {
    failures.push(`n-none status is ${JSON.stringify(byId["n-none"] && byId["n-none"].linkStatus)}`);
  }
  if (!byId["w-landed"] || byId["w-landed"].dueText !== "Lanes 3/5") {
    failures.push(`w-landed due is ${JSON.stringify(byId["w-landed"] && byId["w-landed"].dueText)}, not Lanes 3/5`);
  }
  if (!byId["w-landed"] || byId["w-landed"].contextText !== "NEXT 2/7") {
    failures.push(`w-landed context is ${JSON.stringify(byId["w-landed"] && byId["w-landed"].contextText)}, not NEXT 2/7`);
  }
  if (!byId["w-landed"] || byId["w-landed"].hintText !== "Alt+N release") {
    failures.push(`w-landed hint is ${JSON.stringify(byId["w-landed"] && byId["w-landed"].hintText)}, not Alt+N release`);
  }
  if (!byId["s-clear"] || byId["s-clear"].dueText !== "Review clear") {
    failures.push(`s-clear due is ${JSON.stringify(byId["s-clear"] && byId["s-clear"].dueText)}, not Review clear`);
  }
  if (!byId["t-running"] || byId["t-running"].dueText !== "Today 1/4" || byId["t-running"].contextText !== "▶ BUILD #1 1/1" || byId["t-running"].contextHue !== "blue") {
    failures.push(`t-running mismatch: ${JSON.stringify(byId["t-running"])}`);
  }
  if (!byId["t-queued-snoozed"] || byId["t-queued-snoozed"].meterText !== "⏰ 2 snoozed" || byId["t-queued-snoozed"].hintText !== "Ctrl+Enter done") {
    failures.push(`t-queued-snoozed mismatch: ${JSON.stringify(byId["t-queued-snoozed"])}`);
  }
  if (!byId["t-overcap"] || byId["t-overcap"].meterText !== "12/10 links" || byId["t-overcap"].meterWarn !== true || byId["t-overcap"].meterOver !== true) {
    failures.push(`t-overcap mismatch: ${JSON.stringify(byId["t-overcap"])}`);
  }
  if (!byId["t-daily-link"] || byId["t-daily-link"].dueText !== "Today 4" || byId["t-daily-link"].contextText !== "READ 1/1" || byId["t-daily-link"].hintText !== "]] open task") {
    failures.push(`t-daily-link mismatch: ${JSON.stringify(byId["t-daily-link"])}`);
  }
  if (!byId["t-offtask"] || byId["t-offtask"].contextText !== "]] next" || byId["t-offtask"].hintText !== "Alt+P · 25m") {
    failures.push(`t-offtask mismatch: ${JSON.stringify(byId["t-offtask"])}`);
  }
  if (!byId["t-clear"] || byId["t-clear"].dueText !== "Today clear" || byId["t-clear"].meterText !== "" || byId["t-clear"].hintText !== "]w pulls from lanes") {
    failures.push(`t-clear mismatch: ${JSON.stringify(byId["t-clear"])}`);
  }
  if (!byId["t-clear-snoozed"] || byId["t-clear-snoozed"].dueText !== "Today clear" || byId["t-clear-snoozed"].contextText !== "⏰ 3 snoozed" || byId["t-clear-snoozed"].hintText !== "next 15:10" || byId["t-clear-snoozed"].meterText !== "") {
    failures.push(`t-clear-snoozed mismatch: ${JSON.stringify(byId["t-clear-snoozed"])}`);
  }
  if (!byId["t-red-empty"] || byId["t-red-empty"].dueText !== "No walkable tasks" || byId["t-red-empty"].meterText !== "12/10 links" || byId["t-red-empty"].meterOver !== true || byId["t-red-empty"].hintText !== "11 links unresolved") {
    failures.push(`t-red-empty mismatch: ${JSON.stringify(byId["t-red-empty"])}`);
  }
  if (!byId["t-no-plan"] || byId["t-no-plan"].dueText !== "No plan yet") {
    failures.push(`t-no-plan mismatch: ${JSON.stringify(byId["t-no-plan"])}`);
  }
  const seenTodayHues = new Set(
    entry.fixtures
      .filter((item) => item.id.startsWith("t-"))
      .flatMap((item) => [item.contextHue, ...(item.allGroupColors || []).map((group) => group.hue)])
      .filter(Boolean),
  );
  for (const hue of ["aqua", "blue", "green", "magenta", "orange", "red", "violet", "yellow"]) {
    if (!seenTodayHues.has(hue)) {
      failures.push(`t panel preview is missing hue ${hue}`);
    }
  }
  if (!byId["b-waiting-row"] || !String(byId["b-waiting-row"].dueText).startsWith("WAITING ")) {
    failures.push(`b-waiting-row due is ${JSON.stringify(byId["b-waiting-row"] && byId["b-waiting-row"].dueText)}, not WAITING`);
  }
  if (!byId["b-all-row"] || !String(byId["b-all-row"].dueText).startsWith("ALL ")) {
    failures.push(`b-all-row due is ${JSON.stringify(byId["b-all-row"] && byId["b-all-row"].dueText)}, not ALL`);
  }
  if (!byId["b-empty"] || byId["b-empty"].dueText !== "No bank rows") {
    failures.push(`b-empty due is ${JSON.stringify(byId["b-empty"] && byId["b-empty"].dueText)}, not No bank rows`);
  }
  if (!byId["b-wrap"] || !byId["b-wrap"].linkNext || !String(byId["b-wrap"].linkNext.text).includes("↻")) {
    failures.push("b-wrap next arm does not show the wrapping ↻ mark");
  }
  for (const id of ["b-waiting-row", "b-waiting-inbank", "b-all-row", "b-wrap"]) {
    if (linksMatch(id) === false) failures.push(`${id} painted arms differ from the view arms`);
  }
  for (const [id, group, due, context, detail] of [
    ["a-needs-you", "needs_you", "Agents 1/5", "NEEDS YOU 1/1", /^ask · athena · 3h — Which paint/],
    ["a-failed", "failed", "Agents 2/5", "FAILED 1/1", /^bob-cli-11z · athena · 3h — finalizer failed$/],
    ["a-review", "review", "Agents 3/5", "REVIEW 1/3", /^k1 · athena · 3h — Images load/],
    ["a-hostile", "review", "Agents 5/5", "REVIEW 3/3", /<img src=x onerror=alert\(1\)>.*…$/],
    ["a-offtask", "needs_you", "Agents 5", "", /^$/],
    ["a-clear", "", "Agents clear", "", /^$/],
    ["a-indexing", "", "Agents indexing…", "", /^$/],
    ["a-loading", "", "Agents indexing…", "", /^$/],
    ["a-config", "", "Agents unavailable", "", /^check bob\/config\.yml$/],
  ]) {
    const item = byId[id];
    if (!item || item.dueText !== due || item.contextText !== context || !detail.test(item.detailText) || item.icon.group !== group) {
      failures.push(`${id} mismatch: ${JSON.stringify(item)}`);
    } else if (!item.icon.masked || !item.icon.square || item.icon.contrast < 4.5 || item.elements !== 0) {
      failures.push(`${id} robot or text is painted wrong: ${JSON.stringify([item.icon, item.elements])}`);
    }
  }
  if (byId["a-offtask"] && byId["a-offtask"].meterText !== "]a start") {
    failures.push(`a-offtask start hint is ${JSON.stringify(byId["a-offtask"].meterText)}`);
  }
  // Fixed item height: every fixture host must agree within 2px.
  const heights = entry.fixtures.map((item) => item.hostHeight).filter(Number.isFinite);
  if (heights.length && Math.max(...heights) - Math.min(...heights) > 2) {
    failures.push(`fixture host heights vary ${Math.min(...heights)}–${Math.max(...heights)}px`);
  }
  // Invariant 7: the integrated selector rect is identical across s → t → w → a → n → b
  // and across calm → red → calm Today data, immediately and after two frames,
  // while footer widths change.
  const modes = entry.integrated;
  const expectedPanel = { s: "s", t: "t", w: "w", a: "a", n: "n", b: "b" };
  for (const mode of modes) {
    if (mode.panel !== expectedPanel[mode.mode] || mode.settledPanel !== expectedPanel[mode.mode]) {
      failures.push(`integrated ${mode.mode} paints panel ${mode.panel}/${mode.settledPanel}`);
    }
    failures.push(...todayMarkFailures(mode).map((failure) => `integrated ${mode.tone} ${mode.mode}: ${failure}`));
    if (mode.sTier !== "post") failures.push(`integrated ${mode.mode} s tier is ${mode.sTier}, not post`);
    if (mode.mode === "s" && !mode.sAttentionInk) failures.push("integrated selected s has no attention ink");
    if (mode.mode !== "s" && !mode.sAttentionDot) failures.push(`integrated off-s has no attention dot in mode ${mode.mode}`);
    if (mode.mode !== "s" && mode.sDotColor === "rgba(0, 0, 0, 0)") failures.push(`integrated off-s dot is transparent in mode ${mode.mode}`);
  }
  const rects = modes.map((mode) => mode.selectorRect);
  const settled = modes.map((mode) => mode.settledSelectorRect);
  const same = (a, b) => ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) <= 0.5);
  const segments = modes.map((mode) => mode.today.rect);
  if (segments.some((rect) => ["width", "height", "left"].some((key) => Math.abs(rect[key] - segments[0][key]) > 0.5))) {
    failures.push(`the t segment moved: ${JSON.stringify(segments)}`);
  }
  for (let index = 1; index < rects.length; index += 1) {
    if (!same(rects[0], rects[index])) {
      failures.push(`selector rect moved across modes: ${JSON.stringify(rects[0])} vs ${JSON.stringify(rects[index])}`);
    }
    if (!same(rects[index], settled[index])) {
      failures.push(`selector rect drifted after frames in mode ${modes[index].mode}`);
    }
  }
  // The flexed host never changes size (margin-right:auto absorbs panel
  // width changes and pins the selector right); the panel *content* button
  // must differ per panel or the rect check proves nothing.
  const widths = modes.map((mode) => mode.contentWidth);
  if (new Set(widths.map((value) => Math.round(value))).size < 2) {
    failures.push("integrated panel content width never changes across modes; the rect check proves nothing");
  }
  for (const mode of modes) {
    if (mode.mode === "b" && mode.bAttention === true) {
      failures.push("integrated b still shows the waiting attention dot");
    }
    if (mode.aCount !== "a12" || mode.aAttentionDot) {
      failures.push(`integrated ${mode.mode} paints a as ${mode.aCount}, not a12 without a dot`);
    }
    if (mode.mode !== "b" && mode.bAttention !== true) {
      failures.push(`integrated ${mode.mode} is missing the b waiting attention dot`);
    }
  }
  return failures;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.out, { recursive: true });
  const ledgerSource = fs.readFileSync(path.join(ledgerRoot, "main.js"), "utf8");
  const navSource = fs.readFileSync(path.join(navRoot, "main.js"), "utf8");
  const css = fs.readFileSync(path.join(ledgerRoot, "styles.css"), "utf8");
  const navCss = fs.readFileSync(path.join(navRoot, "styles.css"), "utf8");
  const htmlFile = path.join(args.out, "index.html");
  fs.writeFileSync(htmlFile, makeHtml({ ledgerSource, navSource, css, navCss }));
  const chromium = findChromium();
  const profile = fs.mkdtempSync(path.join("/tmp", "bob-walker-footer-chromium-"));
  const child = spawn(chromium, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  let client = null;
  try {
    const activePortFile = path.join(profile, "DevToolsActivePort");
    await waitForFile(activePortFile);
    const port = fs.readFileSync(activePortFile, "utf8").split(/\s+/)[0];
    let pageInfo = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      pageInfo = pages.find((page) => page.type === "page");
      if (pageInfo) break;
      await sleep(100);
    }
    if (!pageInfo) throw new Error("Chromium did not publish a DevTools page.");
    client = await CdpClient.connect(pageInfo.webSocketDebuggerUrl);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await client.call("Page.navigate", { url: pathToFileURL(htmlFile).href });
    await waitForPreview(client);
    const browser = await client.call("Browser.getVersion");
    const matrix = [];
    const failures = [];
    for (const width of [1100, 700, 460]) {
      for (const theme of ["light", "dark"]) {
        await client.call("Emulation.setDeviceMetricsOverride", {
          width: width + 32, height: 1600, deviceScaleFactor: 1, mobile: false,
        });
        const entry = await client.evaluate(
          `window.walkerFooterPreview.render(${width}, ${JSON.stringify(theme)})`,
        );
        const screenshot = path.join(args.out, `${theme}-${width}.png`);
        await capturePage(client, screenshot);
        await captureCloseUp(client, "#gmail-states", path.join(args.out, `gmail-${theme}-${width}.png`));
        await captureCloseUp(client, '[data-fixture^="s-gmail"]', path.join(args.out, `gmail-review-${theme}-${width}.png`));
        await captureCloseUp(client, '[data-fixture^="s-ref"]', path.join(args.out, `ref-${theme}-${width}.png`));
        await captureCloseUp(client, '[data-fixture^="s-review"]', path.join(args.out, `in-review-${theme}-${width}.png`));
        entry.screenshot = path.basename(screenshot);
        entry.failures = validateMatrix(entry);
        failures.push(...entry.failures.map((failure) => `${theme} ${width}px: ${failure}`));
        matrix.push(entry);
      }
    }
    failures.push(...gmailShrinkFailures(matrix));
    const summary = {
      browser: browser.product || "Chromium",
      rendererRevision: spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).stdout.trim(),
      matrix,
      failures,
    };
    fs.writeFileSync(path.join(args.out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    const lines = [
      "# Walker footer Chromium preview",
      "",
      `- Browser: ${summary.browser}.`,
      `- Renderer checkout revision: ${summary.rendererRevision}.`,
      "- Fixtures: every walker panel state (including GMAIL beside NEW, REVIEW beside GMAIL, WIP and TICKS, REF beside PRE, REVIEW and WIP, ROTTEN-first and POST-first s review + clear, t Today walk across all 8 hues + clear/snoozed/over-cap, w lane states + stress, n compass states + Unicode/dupe, b bank WAITING/ALL/empty/wrap, a agent groups + off-task/clear/indexing/config/hostile text), plus an integrated s/t/w/a/n/b bar with a POST-first s ink and off-s dot, repainted with calm, red, and calm Today data, and the Gmail task pill beside the footer and Keep for news only, due only, both, and zero (`gmail-<theme>-<width>.png`, 3x; the GMAIL, REVIEW, and REF rows are `gmail-review-…`, `in-review-…`, and `ref-<theme>-<width>.png`).",
      "- Matrix: 1100, 700, and 460 px in light and dark default-theme colors.",
      "- Checks: AA contrast for every panel ink; no host overflow; panel attribute per fixture id; links arms match the view; dashed create target; selector rect identical across s/t/w/a/n/b immediately and after frames while footer widths change; GMAIL envelope, REVIEW eye, and REF book painted in flow in their group's ink at 4.5:1 or better, and no glyph on any other group; b attention dot off-b; a count in place of its dot; t dot/ink, title, and aria-label only while Today is red; fixed host height; Gmail pill height, type and chevron gap equal to Keep's, ink at 4.5:1 or better on its own wash, no shift at zero, and only the footer shrinking.",
      "",
      "| Width | Theme | Fixtures | Worst contrast | Overflow | Selector stable | Result | Screenshot |",
      "| ---: | --- | --- | ---: | ---: | --- | --- | --- |",
      ...matrix.map((entry) => {
        const worst = Math.min(...entry.fixtures.flatMap((item) => [
          item.dueContrast, item.contextContrast, item.detailContrast,
          item.hintContrast, item.meterContrast,
          ...item.groups.map((group) => group.contrast),
          item.linkPrev ? item.linkPrev.contrast : null,
          item.linkNext ? item.linkNext.contrast : null,
        ].filter((value) => value !== null && value !== undefined)));
        const overflow = Math.max(...entry.fixtures.map((item) => item.overflow));
        const rects = entry.integrated.map((mode) => mode.selectorRect);
        const stable = rects.every((rect) => ["x", "y", "width", "height"].every((key) => Math.abs(rect[key] - rects[0][key]) <= 0.5));
        return `| ${entry.width}px | ${entry.theme} | ${entry.fixtures.length} | ${worst}:1 | ${overflow}px | ${stable ? "yes" : "NO"} | ${entry.failures.length ? "FAIL" : "pass"} | ${entry.screenshot} |`;
      }),
      "",
      failures.length ? "Failures:" : "All preview checks passed.",
      ...failures.map((failure) => `- ${failure}`),
      "",
    ];
    fs.writeFileSync(path.join(args.out, "summary.md"), `${lines.join("\n")}\n`);
    console.log(`Walker footer preview written to ${args.out}`);
    console.log(`${matrix.length} theme/width renders; ${failures.length} failed checks.`);
    if (failures.length) process.exitCode = 1;
  } finally {
    if (client) {
      try { client.socket.close(); } catch (error) { /* best-effort */ }
    }
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
      });
    }
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
