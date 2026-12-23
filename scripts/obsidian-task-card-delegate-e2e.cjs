#!/usr/bin/env node
// Real Obsidian, isolated scratch vault/profile. Never opens the live vault.
// Only the opt-in config and the preview subprocess are stubbed.
// node scripts/obsidian-task-card-delegate-e2e.cjs [-e PATH] [-r REPORT] [--only delegate|todos]
// BOB_TODO_CARD_SHOTS=DIR also saves the TODO card in light, dark and forced colors.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { key, waitFor, readEditor } = base;
const task = "- [ ] #task Compare parsers ^parser";
const armed = task.replace(" ^", " #agent ^");
const link = "\n\t- 🪢 **LINKS:** [[#^b]]";
const req = "\n\t- [ ] Keep comments\n- [ ] #task Sibling ^b";
const block = (body) => "\n\t```sase\n\t" + body + "\n\t```";
const plan = "+dev %m:fast #plan\n\tKeep the prose";
const research = plan.replace("#plan", "#research_swarm");
const todo = "\n\t- TODO: pick a host";
const todoCard = ".bob-agent-todo-modal";
const cases = [
  { name: "Edit inserts a Zone 3 skeleton and focuses it", input: task + link + req, action: "e",
    output: task + link + block("") + req, cursor: [3, 1] },
  { name: "Edit focuses the existing payload", input: task + block(plan), mode: "plan", action: "e",
    output: task + block(plan), cursor: [2, 1] },
  { name: "Plan replaces the legacy tag and adds a recipe in one undo",
    input: task.replace(" ^", " #agent_research ^") + link + req, action: "2",
    output: armed + link + block("#plan") + req },
  { name: "Research requires review and Tags g disarms without touching the recipe",
    input: task + block(plan) + req, action: "3", mode: "plan", review: true,
    output: armed + block(research) + req },
];

// `title` is the card's question. `keep` declines it first, then the same
// draft is approved with `y`.
const todoCases = [
  { name: "Delegate asks before arming a task with a TODO, and Enter keeps it untagged",
    input: task + todo + req, stage: "d", keys: ["1"], keep: "Enter",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], output: armed + todo + req },
  { name: "Delegate folds the recipe change into the TODO card",
    input: task + block(plan) + todo + req, mode: "plan", stage: "d", keys: ["3"], keep: "Escape",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: pick a host"], recipe: [plan, research], shots: "recipe",
    output: armed + block(research) + todo + req },
  { name: "Delegate counts a TODO inside the recipe",
    input: task + block("#plan\n\tTODO: name the repo") + req, mode: "plan", stage: "d", keys: ["1"], keep: "q",
    title: "Arm #agent with 1 TODO?", rows: ["TODO: name the repo"],
    output: armed + block("#plan\n\tTODO: name the repo") + req },
  { name: "Tags asks before arming, a click outside keeps the draft, and y arms",
    input: task + todo + "\n\t- TODO(bryan): choose the timeout" + req, stage: "g", keys: ["g"], commit: "Enter",
    keep: "outside", title: "Arm #agent with 2 TODOs?", shots: "tags",
    rows: ["TODO: pick a host", "TODO(bryan): choose the timeout"],
    output: armed + todo + "\n\t- TODO(bryan): choose the timeout" + req },
  { name: "Tags stays quiet for a task without a TODO",
    input: task + req, stage: "g", keys: ["g"], commit: "Enter", output: armed + req },
  { name: "Tags removes the tag from a task with a TODO without asking",
    input: armed + todo + req, stage: "g", keys: ["g"], commit: "Enter", output: task + todo + req },
  { name: "Delegate skips a task whose TODO changed while the card was open",
    input: task + todo + req, stage: "d", keys: ["1"], title: "Arm #agent with 1 TODO?",
    rows: ["TODO: pick a host"], edit: ["pick a host", "pick two hosts"], output: task + todo.replace("a host", "two hosts") + req },
];

async function openCard(client, stage) {
  await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent',
    (title) => title?.includes("Compare parsers"), "Task Card");
  await key(client, stage);
}

async function stubPreview(client, entry) {
  const allowed = { allowed: true, visibility: "private" };
  const preview = {
    schema_version: 1, ok: true, route: { project: "dev" }, visibility: "private",
    modes: { direct: allowed, plan: allowed, research: allowed },
    sase_block: { present: Boolean(entry.mode), mode: entry.mode || "direct" },
  };
  await client.evaluate(`(() => {
    const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
    nav.taskCardDelegateTestOptions = {
      configPath: "/synthetic/delegate.yml",
      fsModule: {
        statSync: () => ({mtimeMs: 1, size: 30}),
        readFileSync: () => "agent_card:\\n  delegate: true\\n"
      },
      saseBin: "fixture-sase",
      execFile: (_cmd, _args, _opts, cb) => cb(null, JSON.stringify(${JSON.stringify(preview)}), "")
    };
    return true;
  })()`);
}

async function openDelegate(client, entry) {
  await openCard(client, "d");
  return waitFor(client, 'document.querySelector(".bob-task-card-delegate-banner")?.textContent',
    (text) => text?.includes("Private stores") && text.includes("Edit sase block") &&
      (!entry.mode || text.includes("Current recipe · " + entry.mode)), "Delegate preview");
}

async function start(client, entry) {
  await base.closeStrayModals(client);
  await base.setMode(client, false, true);
  await base.setDoc(client, entry.input, [0, 12]);
  await stubPreview(client, entry);
}

async function run(client, entry) {
  await start(client, entry);
  await openDelegate(client, entry);
  await key(client, entry.action);
  if (entry.review) {
    await waitFor(client, 'Array.from(document.querySelectorAll(".bob-task-card-delegate-recipe"), el => el.textContent)',
      (bodies) => bodies.length === 2 && bodies[0] === plan.replace("\t", "") &&
        bodies[1] === research.replace("\t", ""), "Before and After");
    assert.equal((await readEditor(client)).doc, entry.input);
    await key(client, "Enter");
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Delegate");
  const result = await readEditor(client);
  assert.equal(result.doc, entry.output, "Delegate output " + JSON.stringify(result));
  if (entry.cursor) {
    assert.deepEqual(result.caret, entry.cursor);
    assert.ok(await client.evaluate('document.activeElement?.classList.contains("cm-content")'));
  }
  if (entry.review) {
    await openCard(client, "g");
    await key(client, "g");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "Tags");
    assert.equal((await readEditor(client)).doc, task + block(research) + req);
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, entry.output, "Undo Tags only");
  }
  if (entry.output !== entry.input) {
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, entry.input);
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
    recipe: texts(".bob-agent-todo-recipe-text"),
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
  if (entry.stage === "d") {
    const banner = await openDelegate(client, entry);
    assert.ok(banner.includes("⚠ 1 TODO in this task"), "banner counts the TODO: " + banner);
  } else {
    await openCard(client, entry.stage);
  }
  for (const pressed of entry.keys) await key(client, pressed);
  if (entry.commit) {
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
    assert.deepEqual(card.recipe, (entry.recipe || []).map((body) => body.replace("\t", "")));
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
      await key(client, entry.commit || entry.keys[0]);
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
    await waitFor(client, 'Array.from(document.querySelectorAll(".notice"), (el) => el.textContent).join("|")',
      (text) => text.includes("Note changed. Reopen the card."), "stale notice");
    assert.equal((await readEditor(client)).doc, entry.output, "Nothing was armed");
    return;
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Task Card");
  assert.equal((await readEditor(client)).doc, entry.output);
  await key(client, { key: "z", modifiers: base.CTRL });
  assert.equal((await readEditor(client)).doc, entry.input, "One undo restores the task");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log("Usage: node scripts/obsidian-task-card-delegate-e2e.cjs [-e PATH] [-r REPORT] [--only delegate|todos]");
  if (args.selfTest) return base.selfTest();
  await base.runE2e(args, {
    defaultGroups: ["delegate", "todos"],
    groups: { delegate: { cases, run }, todos: { cases: todoCases, run: runTodos } },
  });
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = error.exitCode || 1;
});
