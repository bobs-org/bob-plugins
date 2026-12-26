#!/usr/bin/env node
// Real Obsidian, isolated scratch vault/profile. Never opens the live vault.
// `sase` is a stand-in on PATH that answers `sase bob preview` from the saved
// note, so the stage still saves, starts a process and reads its reply.
// node scripts/obsidian-task-card-agent-e2e.cjs [-e PATH] [-r REPORT] [--only agent|todos|runs|linked]
// BOB_TODO_CARD_SHOTS=DIR also saves the TODO card in light, dark and forced colors.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { CONFIG, MACHINES, agentNote, fence, previewReport, refuse } = require("./task-card-agent-harness.cjs");
const { key, waitFor, readEditor } = base;
const task = "- [ ] #task Compare parsers ^parser";
const armed = task.replace(" ^", " #agent ^");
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
// `check` is how the check ends, and `shows` is text on the stage before the
// last key. `disarm` also takes the tag off with Tags.
const cases = [
  { name: "An empty task launches with an extra, a model and a machine", input: task + link + linked,
    keys: ["b", "m", at, at, "Enter"], shows: ["%m:opus #beau #plan"],
    output: armed + link + fence("%m:opus #beau #plan", "apollo") + linked, notice: "Armed for @apollo · Plan · Beautiful · opus" },
  { name: "Enter during the check launches once when it passes", input: task + req, delay: 1500,
    keys: ["3", "Enter"], queued: true, output: armed + fence("#research_swarm(plan=true)") + req },
  { name: "Edit inserts a Zone 3 skeleton and focuses it", input: task + link + linked, keys: ["1", "e"],
    output: task + link + fence("") + linked, cursor: [3, 1] },
  { name: "Edit focuses the existing payload", input: task + fence(plan), keys: ["e"],
    output: task + fence(plan), cursor: [2, 1] },
  { name: "Edit takes off a retired tag that dispatch refuses",
    input: task.replace(" ^", " #agent_research ^") + fence("#plan") + req,
    preview: { route: null, modes: { direct: retired, plan: retired, research: retired } }, check: "Blocked",
    shows: ["Press e to remove the old tag, then launch"], keys: ["e"], output: task + fence("#plan") + req, cursor: [2, 1] },
  { name: "A changed recipe launches as one undo, and Tags g disarms without touching it",
    input: task + fence(plan) + req, keys: ["3", "Enter"], output: armed + fence(research) + req, disarm: task + fence(research) + req },
  { name: "Take back removes the request and keeps the recipe", input: armed + fence("#plan", "apollo") + req,
    check: "Checked", shows: ["Waiting for @apollo"], keys: ["x"], output: task + fence("#plan", "apollo") + req },
  { name: "Update sends a changed request", input: armed + fence("#plan") + req, check: "Checked",
    keys: ["g", "Enter"], output: armed + fence("#grill #plan") + req },
];

// `title` is the card's question. `keep` declines it first, then the same
// draft is approved with `y`.
const todoCases = [
  { name: "Agent asks before arming a task with a TODO, and Enter keeps it untagged",
    input: task + todo + req, stage: "a", keys: ["1"], commit: "Enter", keep: "Enter",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], output: armed + todo + req },
  { name: "Agent asks about a changed recipe once",
    input: task + fence(plan) + todo + req, stage: "a", keys: ["3"], commit: "Enter", keep: "Escape",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], shots: "agent",
    output: armed + fence(research) + todo + req },
  { name: "Agent counts a TODO inside the recipe",
    input: task + fence("#plan\nTODO: name the repo") + req, stage: "a", keys: [], commit: "Enter", keep: "q",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: name the repo"],
    output: armed + fence("#plan\nTODO: name the repo") + req },
  { name: "Tags asks before arming, a click outside keeps the draft, and y arms",
    input: task + todo + "\n\t- TODO(bryan): choose the timeout" + req, stage: "g", keys: ["g"], commit: "Enter",
    keep: "outside", title: "Arm #agent with 2 TODOs?", shots: "tags",
    rows: ["TODO: pick a host", "TODO(bryan): choose the timeout"],
    output: armed + todo + "\n\t- TODO(bryan): choose the timeout" + req },
  { name: "Tags stays quiet for a task without a TODO",
    input: task + req, stage: "g", keys: ["g"], commit: "Enter", output: armed + req },
  { name: "Tags removes the tag from a task with a TODO without asking",
    input: armed + todo + req, stage: "g", keys: ["g"], commit: "Enter", output: task + todo + req },
  { name: "Agent skips a task whose TODO changed while the card was open",
    input: task + todo + req, stage: "a", keys: ["1"], commit: "Enter", title: "Arm #agent with 1 TODO?",
    rows: ["TODO: pick a host"], edit: ["pick a host", "pick two hosts"], output: task + todo.replace("a host", "two hosts") + req },
];

// A task that already has an agent. `state` is its note, and `then` a later one
// that arrives while the stage is open.
const bound = task.replace(" ^", " [[agents/2026/abc-12|🤖 abc-12]] ^");
const boundArmed = bound.replace(" ^", " #agent ^");
const agentCard = ".bob-agent-card-modal";
const runCases = [
  { name: "The Agent Card opens over the run face and comes back to it", state: "review", input: bound + fence("#plan") + req,
    shows: [/Review *abc-12/, /@apollo/], card: true, keys: [], output: bound + fence("#plan") + req },
  { name: "The run face follows the agent, then Run again keeps the link", state: "running", then: "failed",
    input: bound + fence("#plan") + req, shows: [/Running *abc-12/, /After this run ends/], thenShows: /Failed/,
    keys: ["n"], launch: true, output: boundArmed + fence("#plan") + req },
  { name: "Take back leaves the last run on the task", state: "failed", input: boundArmed + fence("#plan") + req,
    shows: [/Armed again/, /Already armed/], keys: ["x"], output: bound + fence("#plan") + req },
  { name: "A closed task shows its agent and writes nothing", state: "accepted",
    input: bound.replace("[ ]", "[x]") + fence("#plan") + req, shows: [/Accepted *abc-12/], keys: ["n", "e", "x"],
    output: bound.replace("[ ]", "[x]") + fence("#plan") + req },
];

async function openCard(client, stage) {
  await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent',
    (title) => title?.includes("Compare parsers"), "Task Card");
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
if (args.slice(0, 3).join(" ") !== "bob preview --task") process.exit(2);
const { previewReport } = require(${JSON.stringify(path.join(__dirname, "task-card-agent-harness.cjs"))});
const { delay = 0, preview = {} } = JSON.parse(fs.readFileSync(path.join(__dirname, "reply.json"), "utf8"));
const [note, id] = args[3].split("#^");
const contents = fs.readFileSync(path.join(process.env.BOB_DIR, note), "utf8");
const line = contents.split("\\n").findIndex((text) => text.endsWith(" ^" + id));
setTimeout(() => console.log(JSON.stringify(previewReport(contents, line, preview))), delay);
`, { mode: 0o755 });
  process.env.PATH = dir + path.delimiter + process.env.PATH;
  return dir;
}
let saseDir = null;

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
  await base.waitForGone(client, ".bob-cnp-modal", "Agent");
  const result = await readEditor(client);
  assert.equal(result.doc, entry.output, "Agent output " + JSON.stringify(result));
  if (entry.notice) assert.ok(result.notices.includes(entry.notice), JSON.stringify(result.notices));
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
async function setAgent(client, state) {
  const lines = Object.entries(agentNote(state)).map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
  const contents = ["---", ...lines, "---", ""].join("\n");
  await client.evaluate(`(async () => {
    const { vault } = window.app;
    const file = vault.getAbstractFileByPath("agents/2026/abc-12.md");
    if (file) return void await vault.modify(file, ${JSON.stringify(contents)});
    if (!vault.getAbstractFileByPath("agents/2026")) await vault.createFolder("agents/2026");
    await vault.create("agents/2026/abc-12.md", ${JSON.stringify(contents)});
  })()`);
  await waitFor(client, `(() => {
    const file = window.app.vault.getAbstractFileByPath("agents/2026/abc-12.md");
    return file && window.app.metadataCache.getFileCache(file)?.frontmatter?.state;
  })()`, (found) => found === state, "agent note");
}

const showsRun = (client, pattern) => waitFor(client,
  'document.querySelector(".bob-task-card-agent")?.textContent || ""', (text) => pattern.test(text), String(pattern));

async function runRuns(client, entry) {
  await setAgent(client, entry.state);
  await start(client, entry);
  await openCard(client, "a");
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
    await setAgent(client, entry.then);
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
const before = Array.from({ length: 150 }, (_, i) => `Paragraph ${i + 1}.`).join("\n\n") + "\n\n";
const linkedCases = [
  { name: "A linked task launches in its own note, which has no tab", input: task + req, keys: ["b", "Enter"],
    output: armed + fence("#beau #plan") + req, notice: "Armed for @athena · Plan · Beautiful" },
  { name: "A linked task launches in its own tab as one undo", open: true, input: task + req, keys: ["Enter"],
    output: armed + fence("#plan") + req },
  { name: "Take back works through the link", input: armed + fence("#plan", "apollo") + req, check: "Checked",
    shows: ["Waiting for @apollo"], keys: ["x"], output: task + fence("#plan", "apollo") + req },
  { name: "Edit opens the linked note on the recipe", input: task + fence("#plan") + req, keys: ["e"],
    output: task + fence("#plan") + req, cursor: [2, 1] },
  { name: "Edit writes the recipe first, then opens the note's tab", open: true, input: task + req, keys: ["3", "e"],
    output: task + fence("#research_swarm(plan=true)") + req, cursor: [2, 1] },
  { name: "A linked note that changes on disk is shown before it is written", input: task + req, keys: [],
    change: task.replace("Compare", "Weigh") + fence("#epic") + req, thenShows: /#epic/,
    output: armed.replace("Compare", "Weigh") + fence("#epic") + req },
  { name: "A deleted linked note stops the launch", input: task + req, keys: [], change: null,
    thenShows: /This task moved or changed\. Reopen the card/, output: null },
  { name: "A link in the task's own note writes that note", same: true, input: task + req, keys: ["Enter"],
    output: armed + fence("#plan") + req },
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
    if (entry.notice) assert.ok((await readEditor(client)).notices.includes(entry.notice));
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

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log("Usage: node scripts/obsidian-task-card-agent-e2e.cjs [-e PATH] [-r REPORT] [--only agent|todos|runs|linked]");
  if (args.selfTest) return base.selfTest();
  saseDir = installSase();
  try {
    await base.runE2e(args, {
      defaultGroups: ["agent", "todos", "runs", "linked"],
      groups: { agent: { cases, run }, todos: { cases: todoCases, run: runTodos }, runs: { cases: runCases, run: runRuns },
        linked: { cases: linkedCases, run: runLinked } },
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
