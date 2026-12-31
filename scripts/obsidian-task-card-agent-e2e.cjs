#!/usr/bin/env node
// Real Obsidian, isolated scratch vault/profile. Never opens the live vault.
// `sase` is a stand-in on PATH that answers `sase bob preview` from the saved
// note, so the stage still saves, starts a process and reads its reply.
// So is `bob agents today`, unless BOB_AGENT_TODAY_BOB=PATH names a real one, which
// then runs with the scratch vault, config and state. `bob agents capacity` is
// always a stand-in, so no machine is asked.
// node scripts/obsidian-task-card-agent-e2e.cjs [-e PATH] [-r REPORT] [--only agent|key|today|todos|runs|linked|capacity|speed]
// BOB_TODO_CARD_SHOTS=DIR also saves the TODO card in light, dark and forced colors.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { captureShot } = require("./obsidian-task-anatomy-look-e2e.cjs");
const { BLOCKED, capacityReport, machine } = require("./machine-capacity-fixture.cjs");
const { CONFIG, MACHINES, agentNote, fence, previewReport, refuse, row } = require("./task-card-agent-harness.cjs");
const { gateBody } = require("./agent-plan-harness.cjs");
const { key, waitFor, readEditor } = base;
const task = "- [ ] #task Compare parsers ^parser";
const armed = task.replace(" ^", " #agent ^");
const pad = (value) => String(value).padStart(2, "0");
const now = new Date();
const TODAY = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
const DAILY = `${now.getFullYear()}/${TODAY.replaceAll("-", "")}.md`;
// A Ready task that was just launched: it is Next now, and confirmed for today.
const pulled = (line) => line.replace("- [ ]", "- [*]").replace(/ (?=(?:#agent )?\^)/, ` [fresh:: ${TODAY}] `);
const launched = pulled(armed);
const link = "\n\t- 🪢 **LINKS:** [[#^b]]";
const req = "\n\t- [ ] Keep comments\n- [ ] #task Sibling ^b";
// With its mirror in place, Bob has nothing of its own to add to the note.
const linked = req + "\n\t- 🪢 **LINKED FROM:** [[#^parser]]";
const plan = "+dev %m:fast #plan\nKeep the prose";
const research = plan.replace("#plan", "#research_swarm(plan=true)");
const todo = "\n\t- TODO: pick a host";
const todoCard = ".bob-agent-todo-modal";
const at = { key: "@", modifiers: base.SHIFT };
const retired = refuse("retired_agent_tag", "#agent_research is retired · use #agent");
// The preview on a desktop that doesn't dispatch for @apollo. `arming` is the
// answer without that reason. Versions of sase-bob before it have none.
const elsewhere = (arming) => {
  const mode = row({ allowed: false, refusal: { code: "wrong_machine", message: "this host does not dispatch for apollo" }, arming });
  return { machine: { name: "apollo", source: "block", known: true, owner: "apollo", owned: false },
    modes: { direct: mode, plan: mode, research: mode } };
};
const apollo = task + fence("#plan", "apollo") + req;
const refusal = "\n\t- ⚠️ AGENT: unknown machine apolo · use one of: athena, apollo";
// `check` is how the check ends, and `shows` is text on the stage before the
// last key. `stays` means that key does nothing. `disarm` also takes the tag off with Tags.
const cases = [
  { name: "An empty task launches with an extra, a model and a machine", input: task + link + linked,
    keys: ["b", "m", at, at, "Enter"], shows: ["%m:opus #beau #plan"],
    output: launched + link + fence("%m:opus #beau #plan", "apollo") + linked,
    notice: "Armed for @apollo · Plan · Beautiful · opus · 🍅 links in once today's note is ready" },
  { name: "Enter during the check launches once when it passes", input: task + req, delay: 1500,
    keys: ["3", "Enter"], queued: true, output: launched + fence("#research_swarm(plan=true)") + req },
  { name: "Edit inserts a Zone 3 skeleton and focuses it", input: task + link + linked, keys: ["1", "e"],
    output: task + link + fence("") + linked, cursor: [3, 1] },
  { name: "Edit focuses the existing payload", input: task + fence(plan), keys: ["e"],
    output: task + fence(plan), cursor: [2, 1] },
  { name: "Edit takes off a retired tag that dispatch refuses",
    input: task.replace(" ^", " #agent_research ^") + fence("#plan") + req,
    preview: { route: null, modes: { direct: retired, plan: retired, research: retired } }, check: "Blocked",
    shows: ["Press e to remove the old tag, then launch"], keys: ["e"], output: task + fence("#plan") + req, cursor: [2, 1] },
  { name: "A changed recipe launches as one undo, and Tags g disarms without touching it",
    input: task + fence(plan) + req, keys: ["3", "Enter"], output: launched + fence(research) + req, disarm: pulled(task) + fence(research) + req },
  { name: "A framed research recipe launches as Plan without its ::",
    input: task + fence("#research_swarm(plan=true):: Keep the prose") + req, keys: ["2", "Enter"],
    output: launched + fence("#plan Keep the prose") + req },
  { name: "Take back removes the request and keeps the recipe", input: armed + fence("#plan", "apollo") + req,
    check: "Checked", shows: ["Waiting for @apollo"], keys: ["x"], output: task + fence("#plan", "apollo") + req },
  { name: "Update sends a changed request", input: armed + fence("#plan") + req, check: "Checked",
    keys: ["g", "Enter"], output: armed + fence("#grill #plan") + req },
  { name: "A desktop that doesn't dispatch launches for the machine that does", input: apollo,
    preview: elsewhere({ allowed: true, refusal: null }), keys: ["Enter"],
    output: launched + fence("#plan", "apollo") + req, notice: "Armed for @apollo · Plan · 🍅 links in once today's note is ready" },
  { name: "There, the refusal behind the wrong machine still blocks", input: apollo, check: "Blocked",
    preview: elsewhere({ allowed: false, refusal: { code: "blocked", message: "Task is blocked · finish its prerequisites" } }),
    shows: ["Task is blocked · finish its prerequisites"], keys: ["Enter"], stays: true, output: apollo },
  { name: "There, an older sase-bob blocks and says what to update", input: apollo, check: "Blocked", preview: elsewhere(),
    shows: ["This task runs on apollo. Update sase-bob to launch it from here"], keys: ["Enter"], stays: true, output: apollo },
  { name: "A refused request shows why, and a new machine repairs it", input: armed + fence("#plan", "apolo") + refusal + req,
    check: "Blocked", shows: ["Refused · unknown machine apolo", "use one of: athena, apollo"], keys: [at, at, "Enter"],
    output: armed + fence("#plan", "athena") + refusal + req },
];

// `title` is the card's question. `keep` declines it first, then the same
// draft is approved with `y`.
const todoCases = [
  { name: "Agent asks before arming a task with a TODO, and Enter keeps it untagged",
    input: task + todo + req, stage: "a", keys: ["1"], commit: "Enter", keep: "Enter",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], output: launched + todo + req },
  { name: "Agent asks about a changed recipe once",
    input: task + fence(plan) + todo + req, stage: "a", keys: ["3"], commit: "Enter", keep: "Escape",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], shots: "agent",
    output: launched + fence(research) + todo + req },
  { name: "Agent counts a TODO inside the recipe",
    input: task + fence("#plan\nTODO: name the repo") + req, stage: "a", keys: [], commit: "Enter", keep: "q",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: name the repo"],
    output: launched + fence("#plan\nTODO: name the repo") + req },
  { name: "Tags asks before arming, a click outside keeps the draft, and y arms",
    input: task + todo + "\n\t- TODO(bryan): choose the timeout" + req, stage: "g", keys: ["g"], commit: "Enter",
    keep: "outside", title: "Arm #agent with 2 TODOs?", shots: "tags",
    rows: ["TODO: pick a host", "TODO(bryan): choose the timeout"],
    output: launched + todo + "\n\t- TODO(bryan): choose the timeout" + req },
  { name: "Tags stays quiet for a task without a TODO",
    input: task + req, stage: "g", keys: ["g"], commit: "Enter", output: launched + req },
  { name: "Tags removes the tag from a task with a TODO without asking",
    input: armed + todo + req, stage: "g", keys: ["g"], commit: "Enter", output: task + todo + req },
  { name: "Agent skips a task whose TODO changed while the card was open",
    input: task + todo + req, stage: "a", keys: ["1"], commit: "Enter", title: "Arm #agent with 1 TODO?",
    rows: ["TODO: pick a host"], edit: ["pick a host", "pick two hosts"], output: task + todo.replace("a host", "two hosts") + req },
];

// A task that already has an agent. `state` is its note's state, `note` more of
// it, and `then` a later state and `thenNote` that arrive while the stage is
// open. `line` is the Agent row on the card's first screen.
const bound = task.replace(" ^", " [[agents/2026/abc-12|🤖 abc-12]] ^");
const boundArmed = bound.replace(" ^", " #agent ^");
const agentCard = ".bob-agent-card-modal";
const runCases = [
  { name: "The Agent Card opens over the run face and comes back to it", state: "review", input: bound + fence("#plan") + req,
    shows: [/Review *abc-12/, /@apollo/], card: true, keys: [], output: bound + fence("#plan") + req },
  { name: "The run face follows the agent, then Run again keeps the link", state: "running", then: "failed",
    input: bound + fence("#plan") + req, shows: [/Running *abc-12/, /After this run ends/], thenShows: /Failed/,
    keys: ["n"], launch: true, output: pulled(boundArmed) + fence("#plan") + req },
  { name: "A running epic counts its phases, and Run again waits", state: "running", note: { mode: "plan", size: "large", progress: "Epic · 4/6" },
    then: "running", thenNote: { mode: "plan", size: "large", progress: "Epic · 5/6" }, line: "● Running · Epic · 4/6 · @apollo",
    input: bound + req, shows: [/Running *abc-12/, /Epic *4 of 6/, /After this run ends/], thenShows: /Epic *5 of 6/, keys: ["n"], output: bound + req },
  { name: "A research swarm shows its epic once it has one", state: "running", note: { mode: "research", size: "large" },
    then: "running", thenNote: { mode: "research", size: "large", progress: "Epic · 1/3" }, line: "● Running · Research · @apollo",
    input: bound + req, shows: [/Running *abc-12/, /Research *large/], thenShows: /Epic *1 of 3 *Research · large/, keys: [], output: bound + req },
  { name: "Take back leaves the last run on the task", state: "failed", input: boundArmed + fence("#plan") + req,
    shows: [/Armed again/, /Already armed/], keys: ["x"], output: bound + fence("#plan") + req },
  { name: "A closed task shows its agent and writes nothing", state: "accepted",
    input: bound.replace("[ ]", "[x]") + fence("#plan") + req, shows: [/Accepted *abc-12/], keys: ["n", "e", "x"],
    output: bound.replace("[ ]", "[x]") + fence("#plan") + req },
];

async function openCard(client, stage, line = "") {
  await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent',
    (title) => title?.includes("Compare "), "Task Card");
  if (line) {
    await waitFor(client, `[...document.querySelectorAll(".bob-task-card-row-detail")].map((el) => el.textContent)`,
      (details) => details.includes(line), `Agent row "${line}"`);
  }
  await key(client, stage);
}

// The stand-in for `sase`. It reads the note on disk, as the real one does,
// so an unsaved note shows up as a stale read.
function installSase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-agent-sase-"));
  fs.writeFileSync(path.join(dir, "sase"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (!["bob preview --task", "bob preview --note"].includes(args.slice(0, 3).join(" "))) process.exit(2);
const { previewReport } = require(${JSON.stringify(path.join(__dirname, "task-card-agent-harness.cjs"))});
const { delay = 0, preview = {} } = JSON.parse(fs.readFileSync(path.join(__dirname, "reply.json"), "utf8"));
fs.appendFileSync(path.join(__dirname, "started"), Math.round(Date.now() - process.uptime() * 1000) + "\\n");
// A task without a block ID is named by its line: --note <path> --line <n>.
const [note, id] = args[3].split("#^");
const contents = fs.readFileSync(path.join(process.env.BOB_DIR, note), "utf8");
const line = id ? contents.split("\\n").findIndex((text) => text.endsWith(" ^" + id)) : Number(args[5]) - 1;
setTimeout(() => console.log(JSON.stringify(previewReport(contents, line, preview))), delay);
`, { mode: 0o755 });
  process.env.PATH = dir + path.delimiter + process.env.PATH;
  return dir;
}
let saseDir = null;

// The stand-in for `bob agents today -w`. It links the task under the first
// Pomodoro that has not started, and says what bob says.
function installBob(dir) {
  const file = path.join(dir, "bob-today");
  fs.writeFileSync(file, `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.slice(0, 4).join(" ") !== "agents today -w -t") process.exit(2);
const daily = path.join(process.env.BOB_DIR, ${JSON.stringify(DAILY)});
const say = (outcome, pomodoro, text) => {
  console.log(JSON.stringify({ schema_version: 1, tasks: [{ outcome, pomodoro, text }] }));
  process.exit(0);
};
if (!fs.existsSync(daily)) say("deferred", null, "🍅 links in once today's note is ready");
const lines = fs.readFileSync(daily, "utf8").split("\\n");
const at = lines.findIndex((line) => line.startsWith("- [ ] () — "));
const name = lines[at].slice("- [ ] () — ".length);
if (lines.some((line) => line.includes(args[4]))) say("present", name, "🍅 already under " + name);
lines.splice(at + 1, 0, "\\t- " + args[4]);
fs.writeFileSync(daily, lines.join("\\n"));
say("linked", name, "🍅 linked under " + name);
`, { mode: 0o755 });
  return process.env.BOB_AGENT_TODAY_BOB || file;
}

// The stand-in for `bob agents capacity`. It writes down each call and prints
// the answer beside it. Without one it is a bob that is too old to know.
function installCapacityBob(dir) {
  const file = path.join(dir, "bob-capacity");
  fs.writeFileSync(file, `#!/bin/sh
[ "$1 $2" = "agents capacity" ] || exec bob "$@"
echo "$@" >> "${dir}/capacity-calls"
[ -f "${dir}/capacity.json" ] && exec cat "${dir}/capacity.json"
echo "error: unrecognized subcommand 'capacity'" >&2
exit 2
`, { mode: 0o755 });
  return file;
}

// Bob Ledger Tools looks for bob in the home folder first, so name the one to
// run. A real bob gets state and a lock of its own.
const useBob = (client) => client.evaluate(`(() => {
  const { execFile } = require("child_process");
  const env = ${JSON.stringify({ XDG_STATE_HOME: path.join(saseDir, "state"), BOB_VAULT_SYNC_LOCK_FILE: path.join(saseDir, "lock") })};
  const plugin = window.app.plugins.plugins["bob-ledger-tools"];
  plugin.apiStatsBobPath = () => ({ path: ${JSON.stringify(installCapacityBob(saseDir))}, source: "test" });
  plugin.agentTodayExecFile = (_file, args, options, done) =>
    execFile(${JSON.stringify(installBob(saseDir))}, args, { ...options, env: { ...options.env, ...env } }, done);
  return true;
})()`);

const showsNotice = (client, notice) => waitFor(client,
  'Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent)', (texts) => texts.includes(notice), notice);

const readStage = (client) => client.evaluate('document.querySelector(".bob-task-card-agent")?.textContent || ""');

async function openAgent(client, { check = "Ready" } = {}) {
  await openCard(client, "a");
  // bob-sase's server is off here, so an open check ends as "unchecked".
  const wanted = check === "Ready" ? /Ready|Macros unchecked/ : check === "Checked" ? /Checked|Macros unchecked/ : new RegExp(check);
  return waitFor(client, 'document.querySelector(".bob-task-card-agent-state")?.textContent || ""',
    (text) => wanted.test(text), "Agent check");
}

async function start(client, entry) {
  await base.closeStrayModals(client);
  await useBob(client);
  await base.setMode(client, false, true);
  await base.setDoc(client, entry.input, [0, 12]);
  fs.writeFileSync(path.join(saseDir, "reply.json"), JSON.stringify({ delay: entry.delay, preview: entry.preview }));
}

async function run(client, entry) {
  await start(client, entry);
  if (entry.queued) await openCard(client, "a");
  else await openAgent(client, entry);
  const keys = [...entry.keys];
  const last = keys.pop();
  for (const pressed of keys) await key(client, pressed);
  const stage = await readStage(client);
  for (const text of entry.shows || []) assert.ok(stage.includes(text), `the stage says "${text}": ${stage}`);
  assert.equal((await readEditor(client)).doc, entry.input, "Choices write nothing");
  await key(client, last);
  if (entry.queued) {
    assert.match(await readStage(client), /Launches when the check passes · Esc cancels/);
    assert.equal((await readEditor(client)).doc, entry.input, "The launch waits for the check");
  }
  if (entry.stays) {
    assert.ok(await readStage(client), "The stage stays open");
    assert.equal((await readEditor(client)).doc, entry.input, "Nothing was written");
    await base.closeStrayModals(client);
    return;
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Agent");
  const result = await readEditor(client);
  assert.equal(result.doc, entry.output, "Agent output " + JSON.stringify(result));
  if (entry.notice) await showsNotice(client, entry.notice);
  if (entry.cursor) {
    assert.deepEqual(result.caret, entry.cursor);
    assert.ok(await client.evaluate('document.activeElement?.classList.contains("cm-content")'));
  }
  if (entry.disarm) {
    await openCard(client, "g");
    await key(client, "g");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "Tags");
    assert.equal((await readEditor(client)).doc, entry.disarm);
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, entry.output, "Undo Tags only");
  }
  if (entry.output !== entry.input) {
    await key(client, { key: "z", modifiers: base.CTRL });
    const undone = (await readEditor(client)).doc;
    assert.equal(undone, entry.input, "One undo restores the task, not " + JSON.stringify(undone));
  }
}

// Today's note has an open FIX Pomodoro, and the task has no block ID yet.
const BARE = "- [ ] #task Compare parsers";
const DAY = "## Pomodoros\n\n- [ ] () — FIX\n";
// Each case has a task of its own, because Bob links a task once a day.
const todayCases = [
  { name: "Agent gives the task an ID and a lane, and bob links it under FIX", stage: "a", keys: [], shows: "🍅 FIX · todayReady → Next^compare-parsers",
    line: `- [*] #task Compare parsers [fresh:: ${TODAY}] #agent ^compare-parsers`, rest: fence("#plan"), notice: "Armed for @athena · Plan · 🍅 FIX" },
  { name: "Tags does the same", task: "Compare lexers", stage: "g", keys: ["g"], shows: "🍅 FIX · today · Ready → Next · adds ^compare-lexers",
    line: `- [*] #task Compare lexers [fresh:: ${TODAY}] #agent ^compare-lexers`, rest: "", notice: "🏷 #agent added · 🍅 FIX" },
];

const readDaily = (client) => client.evaluate(`(async () => {
  const file = window.app.vault.getAbstractFileByPath(${JSON.stringify(DAILY)});
  return file ? window.app.vault.read(file) : null;
})()`);

// Source mode or Live Preview, with the caret on the last line.
const setSource = (client, source) => client.evaluate(`(async () => {
  const { view } = window.app.workspace.activeLeaf;
  await view.setState({ ...view.getState(), source: ${source} }, { history: false });
  view.editor.setCursor(view.editor.lastLine(), 0);
  view.editor.focus();
})()`);

async function runToday(client, entry) {
  const task = entry.task ? BARE.replace("Compare parsers", entry.task) : BARE;
  const note = (await client.evaluate("window.app.workspace.activeLeaf.view.file.path")).replace(/\.md$/, "");
  await client.evaluate(`(async () => {
    const { vault } = window.app;
    if (!vault.getAbstractFileByPath("${DAILY.slice(0, 4)}")) await vault.createFolder("${DAILY.slice(0, 4)}");
    await vault.create(${JSON.stringify(DAILY)}, ${JSON.stringify(DAY)});
  })()`);
  try {
    // The caret is on the task, and the tag's capsule shows from the line below.
    await start(client, { input: `${task}\nBelow` });
    await waitFor(client, `window.app.plugins.plugins["bob-ledger-tools"].api.agentToday.forTask({ path: ${JSON.stringify(`${note}.md`)}, line: 1, text: ${JSON.stringify(task)} })?.pomodoro`,
      (name) => name === "FIX", "today's note in memory");
    if (entry.stage === "a") await openAgent(client, entry);
    else await openCard(client, entry.stage);
    for (const pressed of entry.keys) await key(client, pressed);
    const text = await client.evaluate('document.querySelector(".bob-task-card-root").textContent');
    assert.ok(text.includes(entry.shows), text);
    assert.equal(await readDaily(client), DAY, "Looking writes nothing");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "Task Card");
    assert.equal((await readEditor(client)).doc, `${entry.line}${entry.rest}\nBelow`);
    await showsNotice(client, entry.notice);
    const linked = DAY.replace("— FIX\n", `— FIX\n\t- [[${note}#^${entry.line.split(" ^")[1]}]]\n`);
    await waitFor(client, `(async () => window.app.vault.read(window.app.vault.getAbstractFileByPath(${JSON.stringify(DAILY)})))()`,
      (daily) => daily === linked, "bob's link in today's note");
    // Live Preview draws the capsule, once the caret has left the tag.
    await setSource(client, false);
    await waitFor(client, 'document.querySelector(".cm-content .bob-agent-tag-mark")?.getAttribute("aria-label") || ""',
      (label) => label.includes("Linked under FIX today"), "the capsule's tooltip");
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, `${task}\nBelow`, "One undo restores the task");
    assert.equal(await readDaily(client), linked, "and leaves today's link");
  } finally {
    await setSource(client, true);
    await client.evaluate(`window.app.vault.delete(window.app.vault.getAbstractFileByPath(${JSON.stringify(DAILY)}))`);
  }
}

const READ_TODO_CARD = `(() => {
  const card = document.querySelector("${todoCard}");
  if (!card) return null;
  const texts = (selector) => Array.from(card.querySelectorAll(selector), (el) => el.textContent.trim());
  const box = card.getBoundingClientRect();
  return {
    title: card.querySelector(".bob-agent-todo-title").textContent,
    rows: texts(".bob-agent-todo-row"),
    buttons: [".bob-agent-todo-keep", ".bob-agent-todo-confirm"].flatMap(texts),
    focused: document.activeElement === card.querySelector(".bob-agent-todo-keep"),
    fits: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      card.scrollWidth <= card.clientWidth,
  };
})()`;

async function shoot(client, name) {
  const dir = process.env.BOB_TODO_CARD_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const look of ["light", "dark", "forced"]) {
    await client.evaluate(`(() => {
      document.body.classList.toggle("theme-dark", ${look === "dark"});
      document.body.classList.toggle("theme-light", ${look !== "dark"});
      return true;
    })()`);
    await client.call("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: look === "forced" ? "active" : "none" }],
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const { data } = await client.call("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(dir, `${name}-${look}.png`), Buffer.from(data, "base64"));
  }
  await client.call("Emulation.setEmulatedMedia", { features: [] });
}

async function runTodos(client, entry) {
  await start(client, entry);
  const agent = entry.stage === "a";
  if (agent) await openAgent(client, entry);
  else {
    await openCard(client, entry.stage);
  }
  for (const pressed of entry.keys) await key(client, pressed);
  if (agent) {
    const stage = await readStage(client);
    assert.ok(stage.includes("⚠ 1 TODO in this task"), "the stage counts the TODO: " + stage);
    await key(client, entry.commit);
  } else {
    const footer = await client.evaluate(
      'document.querySelector(".bob-task-card-tags-consequence.is-todo")?.textContent || ""');
    assert.equal(footer, entry.title ? `⚠ ${entry.rows.length} TODOs in this task · Bob asks before arming` : "");
    await key(client, entry.commit);
  }
  if (entry.title) {
    const card = await waitFor(client, READ_TODO_CARD, (found) => found?.focused,
      "TODO card with the safe button focused");
    assert.equal(card.title, entry.title);
    assert.deepEqual(card.rows, entry.rows);
    // The key hint sits inside the button.
    assert.deepEqual(card.buttons, ["Keep untagged", "Arm anywayy"]);
    assert.ok(card.fits, "the card fits the window");
    if (entry.shots) await shoot(client, entry.shots);
    if (entry.keep) {
      if (entry.keep === "outside") {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await client.call("Input.dispatchMouseEvent", { type, x: 5, y: 300, button: "left", clickCount: 1 });
        }
      } else await key(client, entry.keep);
      await base.waitForGone(client, todoCard, "TODO card");
      assert.equal((await readEditor(client)).doc, entry.input, "Keeping writes nothing");
      assert.ok(await client.evaluate('Boolean(document.querySelector(".bob-cnp-modal"))'), "The draft is still open");
      await key(client, entry.commit);
      await waitFor(client, `Boolean(document.querySelector("${todoCard}"))`, Boolean, "TODO card again");
    }
    if (entry.edit) {
      await client.evaluate(`(() => {
        const editor = window.app.workspace.activeEditor.editor;
        editor.setValue(editor.getValue().replace(${JSON.stringify(entry.edit[0])}, ${JSON.stringify(entry.edit[1])}));
        return true;
      })()`);
    }
    await key(client, "y");
    await base.waitForGone(client, todoCard, "TODO card");
  }
  if (entry.edit) {
    await waitFor(client, 'document.querySelector(".bob-task-card-agent")?.textContent || ""',
      (text) => text.includes("This note changed. Check and press Enter again."), "changed note");
    assert.equal((await readEditor(client)).doc, entry.output, "Nothing was armed");
    return;
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Task Card");
  assert.equal((await readEditor(client)).doc, entry.output);
  await key(client, { key: "z", modifiers: base.CTRL });
  assert.equal((await readEditor(client)).doc, entry.input, "One undo restores the task");
}

// Write the agent's note through Obsidian and wait until it is indexed.
async function setAgent(client, state, note = {}, body = "") {
  const lines = Object.entries(agentNote(state, note)).map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
  const contents = ["---", ...lines, "---", body].join("\n");
  await client.evaluate(`(async () => {
    const { vault } = window.app;
    const file = vault.getAbstractFileByPath("agents/2026/abc-12.md");
    if (file) return void await vault.modify(file, ${JSON.stringify(contents)});
    if (!vault.getAbstractFileByPath("agents/2026")) await vault.createFolder("agents/2026");
    await vault.create("agents/2026/abc-12.md", ${JSON.stringify(contents)});
  })()`);
  await waitFor(client, `(() => {
    const file = window.app.vault.getAbstractFileByPath("agents/2026/abc-12.md");
    const read = file && window.app.metadataCache.getFileCache(file)?.frontmatter;
    return read ? [read.state, read.progress ?? null] : null;
  })()`, (found) => found?.[0] === state && found[1] === (note.progress ?? null), "agent note");
}

const showsRun = (client, pattern) => waitFor(client,
  'document.querySelector(".bob-task-card-agent")?.textContent || ""', (text) => pattern.test(text), String(pattern));

async function runRuns(client, entry) {
  await setAgent(client, entry.state, entry.note);
  await start(client, entry);
  await openCard(client, "a", entry.line);
  for (const pattern of entry.shows) await showsRun(client, pattern);
  if (entry.card) {
    await key(client, "Enter");
    await waitFor(client, `Boolean(document.querySelector("${agentCard}"))`, Boolean, "Agent Card");
    await key(client, "Escape");
    await base.waitForGone(client, agentCard, "Agent Card");
    assert.ok(await client.evaluate('Boolean(document.querySelector(".bob-task-card-agent")?.contains(document.activeElement))'),
      "The keys are back on the run face");
    await showsRun(client, entry.shows[0]);
  }
  if (entry.then) {
    await setAgent(client, entry.then, entry.thenNote);
    await showsRun(client, entry.thenShows);
  }
  for (const pressed of entry.keys) await key(client, pressed);
  if (entry.launch) {
    await showsRun(client, /Runs? again.*(Ready|Macros unchecked)|(Ready|Macros unchecked).*Runs? again/);
    assert.equal((await readEditor(client)).doc, entry.input, "Run again writes nothing until Enter");
    await key(client, "Enter");
  }
  if (entry.output === entry.input) {
    assert.equal((await readEditor(client)).doc, entry.input, "Nothing was written");
    await base.closeStrayModals(client);
    return;
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Agent");
  assert.equal((await readEditor(client)).doc, entry.output);
  await key(client, { key: "z", modifiers: base.CTRL });
  assert.equal((await readEditor(client)).doc, entry.input, "One undo restores the task");
}

// A Task Link to a task in another note. The note is long, so a caret that is
// not scrolled into view shows up. `open` gives it a tab of its own first.
const TARGET = "linked/target.md";
const LINK_LINE = "- [ ] 🍅 Morning\n\t- [[linked/target#^parser|Compare parsers]]";
// Ctrl+Shift+A, the real chord, from a line under the task. `vim` is the mode the
// editor is in, and `view` what opens. Escape gives the keys and the cursor back.
const CHORD = { key: "A", modifiers: base.CTRL + base.SHIFT };
const COMMIT = "https://github.com/bobs-org/bob-cli/commit/0123456789abcdef0123456789abcdef01234567";
const EVIDENCE = [
  "<!-- bob:agent:begin v1 -->", "> [!success] ✓ Review", "", "**Evidence (2)**", "",
  `- 0123456 · [open ↗](${COMMIT})`, "- All 24 tests pass", "", "<!-- bob:agent:end -->", "",
].join("\n");
const child = "\n\t- Weigh speed\n\t- Weigh size";
const keyCases = [
  { name: "The key opens the stage from a child line in Vim normal mode", vim: "normal", input: task + child + req, view: "stage" },
  { name: "The key opens the stage from a child line in Vim insert mode", vim: "insert", input: task + child + req, view: "stage" },
  { name: "The key opens the stage without Vim", input: task + child + req, view: "stage" },
  { name: "The key opens a waiting gate, with its answers on top", vim: "normal", input: bound + child + req, view: "gate" },
  { name: "The key opens a finished run, and its evidence opens and copies", vim: "insert", input: bound + child + req, view: "evidence" },
];

// The gateway's answer, and every address or text that leaves the card.
const stubCard = (client) => client.evaluate(`(() => {
  const plugin = window.app.plugins.plugins["bob-ledger-tools"];
  if (!window.cardStub) {
    window.cardStub = { config: plugin.agentGatewayConfig, fetch: plugin.agentGatewayFetchDetail, open: window.open, copy: navigator.clipboard.writeText };
    document.addEventListener("click", (event) => {
      const link = event.target.closest?.("a.bob-agent-evidence-row");
      if (!link) return;
      event.preventDefault();
      window.cardOut.push(["open", link.href]);
    });
  }
  window.cardOut = [];
  navigator.clipboard.writeText = async (text) => { window.cardOut.push(["copy", text]); };
  plugin.agentGatewayConfig = (...args) => ({ ...window.cardStub.config.apply(plugin, args), answers: true });
  plugin.agentGatewayFetchDetail = async () => ({ status: 200, body: ${JSON.stringify(gateBody({
    notes: ["Which parser first?"], attachments: [], notification: { id: "gate-parser" }, identity: { notification_id: "gate-parser" },
  }))} });
})()`);
const unstubCard = (client) => client.evaluate(`(() => {
  const plugin = window.app.plugins.plugins["bob-ledger-tools"];
  delete plugin.agentGatewayConfig;
  delete plugin.agentGatewayFetchDetail;
  navigator.clipboard.writeText = window.cardStub.copy;
})()`);
// Where the keys go: the editor's caret, its Vim mode, and what has the focus.
const readKeys = (client) => client.evaluate(`(() => {
  const { editor } = window.app.workspace.activeLeaf.view;
  const { line, ch } = editor.getCursor();
  return { at: [line, ch], insert: Boolean(editor.cm.cm?.state?.vim?.insertMode), editing: Boolean(document.activeElement?.closest(".cm-editor")) };
})()`);

async function runKey(client, entry) {
  if (entry.view === "gate") await setAgent(client, "needs_you", { gate_id: "gate-parser", reason: "plan review" });
  if (entry.view === "evidence") await setAgent(client, "review", { evidence: 2 }, EVIDENCE);
  await start(client, entry);
  await stubCard(client);
  try {
    if (entry.vim) await base.setMode(client, true, true);
    await client.evaluate(`(() => {
      const { editor } = window.app.workspace.activeLeaf.view;
      editor.focus();
      editor.setCursor({ line: 2, ch: 5 });
    })()`);
    if (entry.vim === "insert") await key(client, "i");
    const was = await readKeys(client);
    assert.deepEqual(was, { at: [2, 5], insert: entry.vim === "insert", editing: true });
    await key(client, CHORD);

    if (entry.view === "stage") {
      await waitFor(client, 'document.querySelector(".bob-task-card-agent-state")?.textContent || ""',
        (text) => /Ready|Macros unchecked/.test(text), "Agent stage");
      await key(client, CHORD);
      assert.equal(await client.evaluate('document.querySelectorAll(".modal").length'), 1, "a second press opens nothing more");
      await key(client, "Escape");
    } else {
      await waitFor(client, `Boolean(document.querySelector("${agentCard}"))`, Boolean, "Agent Card");
      assert.equal(await client.evaluate('document.querySelectorAll(".bob-task-card-agent").length'), 0, "no stage under the card");
    }
    if (entry.view === "gate") {
      const seen = await waitFor(client, `(() => {
        const card = document.querySelector("${agentCard}");
        return { order: [...card.querySelectorAll(".bob-agent-gateway, .bob-agent-card-outcome, .bob-agent-evidence, .bob-agent-card-facts")]
          .map((el) => el.className.split(" ")[0]), buttons: card.querySelectorAll(".bob-agent-gateway-button").length };
      })()`, (found) => found?.buttons > 0, "the gate's answers");
      assert.equal(seen.order[0], "bob-agent-gateway");
    }
    if (entry.view === "evidence") {
      await waitFor(client, `document.querySelectorAll("${agentCard} .bob-agent-evidence-row").length`, (count) => count === 2, "two rows of evidence");
      const spot = await client.evaluate(`(() => {
        const box = document.querySelector("${agentCard} .bob-agent-evidence-row").getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      })()`);
      for (const type of ["mousePressed", "mouseReleased"]) {
        await client.call("Input.dispatchMouseEvent", { type, ...spot, button: "left", clickCount: 1 });
      }
      await key(client, "1");
      await key(client, "2");
      const out = await waitFor(client, "window.cardOut", (found) => found?.length === 3, "one click and two digits");
      assert.deepEqual(out, [["open", COMMIT], ["open", COMMIT], ["copy", "All 24 tests pass"]]);
    }
    for (let i = 0; i < 3 && await client.evaluate('Boolean(document.querySelector(".modal"))'); i += 1) await key(client, "Escape");
    await base.waitForGone(client, ".modal", "the view");
    assert.deepEqual(await readKeys(client), was, "Escape gives back the cursor, the mode and the keys");
    assert.equal((await readEditor(client)).doc, entry.input, "Nothing was written");
  } finally {
    await unstubCard(client);
    await base.setMode(client, false, true);
  }
}

const before = Array.from({ length: 150 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n") + "\n\n";
const linkedCases = [
  { name: "A linked task launches in its own note, which has no tab", input: task + req, keys: ["b", "Enter"],
    output: launched + fence("#beau #plan") + req, notice: "Armed for @athena · Plan · Beautiful · 🍅 links in once today's note is ready" },
  { name: "A linked task launches in its own tab as one undo", open: true, input: task + req, keys: ["Enter"],
    output: launched + fence("#plan") + req },
  { name: "Take back works through the link", input: armed + fence("#plan", "apollo") + req, check: "Checked",
    shows: ["Waiting for @apollo"], keys: ["x"], output: task + fence("#plan", "apollo") + req },
  { name: "Edit opens the linked note on the recipe", input: task + fence("#plan") + req, keys: ["e"],
    output: task + fence("#plan") + req, cursor: [2, 1] },
  { name: "Edit writes the recipe first, then opens the note's tab", open: true, input: task + req, keys: ["3", "e"],
    output: task + fence("#research_swarm(plan=true)") + req, cursor: [2, 1] },
  { name: "A linked note that changes on disk is shown before it is written", input: task + req, keys: [],
    change: task.replace("Compare", "Weigh") + fence("#epic") + req, thenShows: /#epic/,
    output: launched.replace("Compare", "Weigh") + fence("#epic") + req },
  { name: "A deleted linked note stops the launch", input: task + req, keys: [], change: null,
    thenShows: /This task moved or changed\. Reopen the card/, output: null },
  { name: "A link in the task's own note writes that note", same: true, input: task + req, keys: ["Enter"],
    output: launched + fence("#plan") + req },
];

const readTarget = (client) => client.evaluate(`(async () => {
  const { vault, workspace } = window.app;
  const leaf = workspace.getLeavesOfType("markdown").find(({ view }) => view.file?.path === ${JSON.stringify(TARGET)});
  const file = vault.getAbstractFileByPath(${JSON.stringify(TARGET)});
  return { editor: leaf ? leaf.view.editor.getValue() : null, disk: file ? await vault.read(file) : null };
})()`);

async function setTarget(client, contents, open) {
  const ready = await client.evaluate(`(async () => {
    const { vault, workspace } = window.app;
    const path = ${JSON.stringify(TARGET)};
    const home = workspace.activeLeaf;
    for (const leaf of workspace.getLeavesOfType("markdown")) if (leaf.view.file?.path === path) leaf.detach();
    if (!vault.getAbstractFileByPath("linked")) await vault.createFolder("linked");
    const old = vault.getAbstractFileByPath(path);
    if (old) await vault.modify(old, ${JSON.stringify(contents)});
    else await vault.create(path, ${JSON.stringify(contents)});
    if (${open === true}) await workspace.getLeaf("tab").openFile(vault.getAbstractFileByPath(path));
    workspace.setActiveLeaf(home, { focus: true });
    return home.view.file?.path;
  })()`);
  assert.notEqual(ready, TARGET, "the note with the link stays in front");
}

const goHome = (client, home) => client.evaluate(`(async () => {
  const { vault, workspace } = window.app;
  for (const leaf of workspace.getLeavesOfType("markdown").slice(1)) leaf.detach();
  const [leaf] = workspace.getLeavesOfType("markdown");
  if (leaf.view.file?.path !== ${JSON.stringify(home)}) await leaf.openFile(vault.getAbstractFileByPath(${JSON.stringify(home)}));
  workspace.setActiveLeaf(leaf, { focus: true });
})()`);

async function runLinked(client, entry) {
  const home = await client.evaluate("window.app.workspace.activeLeaf.view.file.path");
  const source = entry.same ? `${entry.input}\n- [[#^parser]]` : LINK_LINE;
  try {
    await start(client, { ...entry, input: source });
    if (!entry.same) await setTarget(client, before + entry.input, entry.open);
    const row = entry.same ? source.split("\n").length - 1 : 1;
    await client.evaluate(`window.app.workspace.activeLeaf.view.editor.setCursor({ line: ${row}, ch: 5 })`);
    await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
    await waitFor(client, `[...document.querySelectorAll(".bob-task-card-root *")].some((el) => el.textContent === "Agent…") &&
      !/Resolving Task Link/.test(document.querySelector(".bob-task-card-root").textContent)`, Boolean, "Task Card on a link");
    await key(client, "a");
    const wanted = entry.check === "Checked" ? /Checked|Macros unchecked/ : /Ready|Macros unchecked/;
    await waitFor(client, 'document.querySelector(".bob-task-card-agent-state")?.textContent || ""',
      (text) => wanted.test(text), "Agent check");
    const place = await client.evaluate('document.querySelector(".bob-task-card-agent-place")?.textContent');
    if (!entry.same) assert.equal(place, "In target");
    for (const text of entry.shows || []) assert.ok((await readStage(client)).includes(text), text);

    if (entry.change !== undefined) {
      await client.evaluate(`(async () => {
        const { vault } = window.app;
        const file = vault.getAbstractFileByPath(${JSON.stringify(TARGET)});
        ${entry.change === null ? "await vault.delete(file)" : `await vault.modify(file, ${JSON.stringify(before + entry.change)})`};
      })()`);
      await showsRun(client, entry.thenShows);
      if (entry.change === null) {
        await key(client, "Enter");
        assert.deepEqual(await readTarget(client), { editor: null, disk: null });
        assert.equal((await readEditor(client)).doc, source);
        await base.closeStrayModals(client);
        return;
      }
      await waitFor(client, 'document.querySelector(".bob-task-card-agent-state")?.textContent || ""',
        (text) => wanted.test(text), "second check");
      await key(client, "Enter");
    }
    for (const pressed of entry.keys) await key(client, pressed);
    await base.waitForGone(client, ".bob-cnp-modal", "Agent");

    if (entry.same) {
      assert.equal((await readEditor(client)).doc, `${entry.output}\n- [[#^parser]]`);
      await key(client, { key: "z", modifiers: base.CTRL });
      assert.equal((await readEditor(client)).doc, source, "One undo restores the note");
      return;
    }
    if (entry.cursor) {
      const caret = await waitFor(client, `(() => {
        const { view } = window.app.workspace.activeLeaf;
        if (view.file?.path !== ${JSON.stringify(TARGET)} || !document.activeElement?.classList.contains("cm-content")) return null;
        const { line, ch } = view.editor.getCursor();
        const at = view.editor.cm.coordsAtPos(view.editor.posToOffset({ line, ch }));
        const box = view.editor.cm.scrollDOM.getBoundingClientRect();
        return { at: [line, ch], seen: Boolean(at) && at.top >= box.top && at.bottom <= box.bottom };
      })()`, (found) => found?.seen, "caret in the linked note");
      assert.deepEqual(caret.at, [before.split("\n").length - 1 + entry.cursor[0], entry.cursor[1]]);
    }
    const target = await waitFor(client, `(async () => {
      const file = window.app.vault.getAbstractFileByPath(${JSON.stringify(TARGET)});
      return window.app.vault.read(file);
    })()`, (text) => text === before + entry.output, "the linked note on disk");
    assert.equal(target, before + entry.output);
    if (entry.notice) await showsNotice(client, entry.notice);
    const text = await client.evaluate(`(async () => window.app.vault.read(window.app.vault.getAbstractFileByPath(${JSON.stringify(home)})))()`);
    assert.equal(text, source, "The note with the link is as it was");
    if (entry.open && !entry.cursor) {
      await client.evaluate(`(() => {
        const { workspace } = window.app;
        const leaf = workspace.getLeavesOfType("markdown").find(({ view }) => view.file?.path === ${JSON.stringify(TARGET)});
        workspace.setActiveLeaf(leaf, { focus: true });
        leaf.view.editor.focus();
      })()`);
      await key(client, { key: "z", modifiers: base.CTRL });
      assert.equal((await readTarget(client)).editor, before + entry.input, "One undo in its own tab");
    }
  } finally {
    await goHome(client, home);
  }
}

// The free room beside the machine. Obsidian asks for it only while a stage that
// shows it is open, and nothing in the status bar does.
const capacityCases = [{ name: "The stage asks for free agent room while it is open, and nothing else does" }];

const answerCapacity = (machines) =>
  fs.writeFileSync(path.join(saseDir, "capacity.json"), JSON.stringify(capacityReport(Date.now(), machines)));

function capacityCalls() {
  const file = path.join(saseDir, "capacity-calls");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
}

// A minute passes for everything on the shared minute tick. Then wait long
// enough for a call to show up.
async function passMinute(client) {
  await client.evaluate('window.app.plugins.plugins["bob-ledger-tools"].minuteTickerTick(new Date(), "test")');
  await new Promise((resolve) => setTimeout(resolve, 500));
}

const showsCapacity = (client, text) => waitFor(client, `({
  machine: document.querySelector(".bob-task-card-agent-machine")?.textContent,
  room: document.querySelector(".bob-task-card-agent-capacity")?.textContent,
  row: document.querySelector(".bob-task-card-agent-list .is-selected")?.textContent,
  focused: Boolean(document.querySelector(".bob-task-card-agent")?.contains(document.activeElement)),
})`, (seen) => `${seen?.machine} ${seen?.room}` === text && seen.focused && seen.row?.includes("Plan"), text);

async function runCapacity(client, _entry, { args }) {
  answerCapacity();
  await start(client, { input: task + req });
  fs.rmSync(path.join(saseDir, "capacity-calls"), { force: true });
  await passMinute(client);
  assert.equal(await client.evaluate('document.querySelectorAll("[class*=bob-capacity]").length'), 0, "no item in the status bar");
  await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent', (title) => title?.includes("Compare "), "Task Card");
  await passMinute(client);
  assert.deepEqual(capacityCalls(), [], "bob is not asked before the stage opens");

  await key(client, "a");
  await showsCapacity(client, "@athena ·1 free");
  assert.deepEqual(capacityCalls(), ["agents capacity -f json"]);
  await captureShot(client, args, "task-card-capacity");
  // The next minute's answer changes the words where they stand.
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const now = Date.now();
  answerCapacity([machine("athena", "live", now, BLOCKED), machine("apollo", "live", now)]);
  await passMinute(client);
  await showsCapacity(client, "@athena ·blocked");
  assert.equal(capacityCalls().length, 2);
  await key(client, at);
  await key(client, at);
  await showsCapacity(client, "@apollo ·0 free");

  await base.closeStrayModals(client);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  await passMinute(client);
  assert.equal(capacityCalls().length, 2, "a closed card asks nothing");
  assert.equal((await readEditor(client)).doc, task + req, "Nothing was written");
}

// As large as the biggest task notes in use: about 1,650 tasks, 4,000 lines
// and 350 kB. The task is in the middle.
function largeNote() {
  const lines = Array.from({ length: 1650 }, (_, i) =>
    `- [${i % 3 ? " " : "x"}] #task Tidy area ${i + 1} and write down what changed, so the next pass can start there [created:: 2026-11-${String(1 + (i % 28)).padStart(2, "0")}] ^t${i + 1}` +
    `\n\t- Notes for area ${i + 1}: keep the old names until the last link to them is gone.${i % 5 < 2 ? "\n" : ""}`);
  lines.splice(825, 0, task);
  return lines.join("\n");
}
const speedCases = [{ name: "`a` paints in under 50 ms on a large note, before any process starts", opens: 32 }];

// From the key event to the end of the frame that shows the stage.
async function runSpeed(client, entry) {
  const input = largeNote();
  const started = path.join(saseDir, "started");
  await start(client, { input });
  await client.evaluate(`window.app.workspace.activeLeaf.view.editor.setCursor({ line: ${input.split("\n").indexOf(task)}, ch: 12 })`);
  await client.evaluate(`(() => {
    window.agentPaints = [];
    window.capacityAsks = [];
    const plugin = window.app.plugins.plugins["bob-ledger-tools"];
    const read = plugin.machineCapacityRead;
    plugin.machineCapacityRead = function () {
      window.capacityAsks.push(performance.timeOrigin + performance.now());
      return read.call(this);
    };
    window.addEventListener("keydown", (event) => {
      if (event.key !== "a") return;
      requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => window.agentPaints.push({
          ms: performance.now() - event.timeStamp, at: performance.timeOrigin + performance.now(),
          shown: document.querySelector(".bob-task-card-agent-list .is-selected")?.textContent || "",
        });
        port2.postMessage(null);
      });
    }, true);
  })()`);
  fs.rmSync(started, { force: true });
  const checks = [];
  for (let i = 0; i < entry.opens; i += 1) {
    await openAgent(client);
    checks.push(Number(fs.readFileSync(started, "utf8").trim().split("\n").at(-1)));
    await key(client, "Escape");
    await key(client, "Escape");
    await base.waitForGone(client, ".bob-cnp-modal", "Task Card");
  }
  const paints = await client.evaluate("window.agentPaints");
  assert.equal(paints.length, entry.opens);
  assert.ok(paints.every(({ shown }) => shown.includes("Plan")), "The first frame shows the composer");
  const lead = Math.min(...paints.map(({ at }, i) => checks[i] - at));
  // Each request for free agent room belongs to the last key before it.
  const asks = await client.evaluate("window.capacityAsks");
  assert.ok(asks.length > 1, "The stage asks for free agent room");
  const room = Math.min(...asks.map((ask) => ask - paints.findLast(({ at, ms }) => at - ms <= ask).at));
  const times = paints.map(({ ms }) => ms).sort((a, b) => a - b);
  const rank = (share) => times[Math.ceil(share * times.length) - 1].toFixed(1);
  const detail = `${entry.opens} opens, ${input.split("\n").length} lines, ${Math.round(input.length / 1000)} kB: median ${rank(0.5)} ms, ` +
    `p95 ${rank(0.95)} ms, max ${rank(1)} ms. The check starts ${Math.round(lead)} ms ` +
    `after the paint or later, and ${asks.length} requests for free agent room ${room.toFixed(1)} ms after it or later`;
  console.log(detail);
  assert.ok(Number(rank(0.5)) < 50 && lead > 0 && room >= 0, detail);
  return detail;
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log("Usage: node scripts/obsidian-task-card-agent-e2e.cjs [-e PATH] [-r REPORT] [--only agent|key|today|todos|runs|linked|capacity|speed]");
  if (args.selfTest) return base.selfTest();
  saseDir = installSase();
  try {
    await base.runE2e(args, {
      defaultGroups: ["agent", "key", "today", "todos", "runs", "linked", "capacity", "speed"],
      groups: { agent: { cases, run }, key: { cases: keyCases, run: runKey }, today: { cases: todayCases, run: runToday }, todos: { cases: todoCases, run: runTodos }, runs: { cases: runCases, run: runRuns },
        linked: { cases: linkedCases, run: runLinked }, capacity: { cases: capacityCases, run: runCapacity }, speed: { cases: speedCases, run: runSpeed } },
      // JSON is YAML too, and one line each keeps the fixture's list form.
      configLines: [`agent_card: ${JSON.stringify(CONFIG)}`, `agents: ${JSON.stringify(MACHINES.agents)}`],
    });
  } finally {
    fs.rmSync(saseDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = error.exitCode || 1;
});
