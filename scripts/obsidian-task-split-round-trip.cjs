// Real clipboard, link clicks and Ctrl+Shift+T in the split runner's private
// display and vault. The only edit we make is the initial paste in each case.
"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { CTRL, SHIFT, closeStrayModals, key, waitFor } = require("./obsidian-task-reqs-e2e.cjs");
const { capture, collapseSidebars, openNote, setTheme, setViewport } = require("./obsidian-record-card-e2e.cjs");

const LOCAL = "dev.md";
const DAILY = "2026/20261223.md";
const WORK = "work.md";
const LINKS = "links.md";
const cases = [
  { name: "requirement and note links stay put in one note", home: LOCAL, destination: LOCAL, links: LOCAL },
  { name: "both links follow a split past two collisions and back", home: DAILY, destination: WORK, links: LINKS },
];

const branch = "\t- [ ] Accept an empty file ^empty-input\n\t\t- Example from support ^sample\n";
const area = (title) => `---\ntype: "[[area]]"\nparent: "[[root]]"\n---\n# ${title}\n\n`;
const notes = {
  "root.md": "# Root\n",
  [LOCAL]: area("Dev") + "Follow up\n\n## Tasks\n\n- [ ] #task Ship import ^ship\n" + branch,
  [DAILY]: '---\ntype: "[[day]]"\n---\n## Tasks\n\n- [ ] #task Ship import [root:: work] ^ship\n' + branch,
  [WORK]: area("Work") + "## Tasks\n\n- [ ] #task Old import ^empty-input\n\t- Original file ^sample\n",
  [LINKS]: '# Import checklist\n\nFollow up\n',
};

function fixture() {
  const bob = fs.realpathSync(process.env.BOB_BIN || execFileSync("which", ["bob"], { encoding: "utf8" }).trim());
  return { notes, configLines: ["stats:", `  bob_path: ${JSON.stringify(bob)}`] };
}

const CURSOR = `(() => {
  const { file, editor } = app.workspace.activeLeaf.view;
  const line = editor?.getCursor().line;
  return { path: file?.path, line, row: editor?.getLine(line),
    notices: Array.from(document.querySelectorAll(".notice"), (el) => el.textContent) };
})()`;

async function focus(client, name, needle) {
  assert.equal((await openNote(client, name)).path, name);
  await client.evaluate(`(() => {
    const { editor } = app.workspace.activeLeaf.view;
    const line = editor.getValue().split("\\n").findIndex((s) => s.includes(${JSON.stringify(needle)}));
    if (line < 0) throw new Error("missing row: " + editor.getValue());
    editor.setCursor({ line, ch: editor.getLine(line).length });
    editor.focus();
  })()`);
}

function references(file, suffix) {
  return ` · [[${file}#^empty-input${suffix}|Empty input]] and [[${file}#^sample${suffix}|Support sample]]`;
}

async function paste(client, name, text) {
  await focus(client, name, "Follow up");
  await client.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
  await client.call("Input.dispatchKeyEvent", {
    type: "rawKeyDown", key: "v", code: "KeyV", modifiers: CTRL, windowsVirtualKeyCode: 86, commands: ["Paste"],
  });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", modifiers: CTRL, windowsVirtualKeyCode: 86 });
  await waitFor(client, CURSOR, (at) => at.row === "Follow up" + text, "pasted links");
  await client.evaluate("app.workspace.activeLeaf.view.save()");
}

async function shoot(client, args, label) {
  if (!args.report) return;
  for (const theme of ["dark", "light"]) {
    await setTheme(client, theme);
    await capture(client, path.dirname(path.resolve(args.report)), `split-${label}-${theme}`, 1000, theme, label);
  }
}

// Observe the visible aliases and the marks on their line in Live Preview.
// Neither the click coordinates nor the destination come from a link resolver.
const LINE = `(() => {
  const row = [...app.workspace.activeLeaf.view.contentEl.querySelectorAll(".cm-line")]
    .find((el) => el.textContent.startsWith("Follow up"));
  if (!row) return null;
  const marks = [...row.querySelectorAll(".bob-task-link-mark")].filter((el) => el.getClientRects().length);
  const links = [...row.querySelectorAll(".cm-hmd-internal-link")].filter((el) => el.getBoundingClientRect().width);
  const marked = links.find((link) => marks[0]?.getBoundingClientRect().left <= link.getBoundingClientRect().left);
  return { marks: marks.map((el) => el.dataset.state), marked: marked?.textContent, links: links.map((el) => {
    const rect = el.getBoundingClientRect();
    return { label: el.textContent, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }) };
})()`;

function targetLine(note, id, title) {
  const rows = note.split("\n");
  const matches = rows.flatMap((row, line) => row.toLowerCase().endsWith(" ^" + id) ? [line] : []);
  assert.equal(matches.length, 1, `^${id} must identify exactly one row\n${note}`);
  assert.ok(rows[matches[0]].includes(title), rows[matches[0]]);
  return matches[0];
}

async function checkNotices(client) {
  const { notices } = await client.evaluate(CURSOR);
  assert.doesNotMatch(notices.join("\n"), /LINKED FROM is generated|rolled back/);
}

async function follow(client, args, entry, files, stage) {
  const { home, destination, links } = entry;
  const promoted = stage === "promoted";
  const target = promoted ? destination : home;
  const suffix = home !== destination && stage !== "before" ? "-1" : "";
  const ref = references(target === links ? "" : target.slice(0, -3), suffix);
  assert.ok(files[links].includes("Follow up" + ref), files[links]);
  const wanted = [
    ["Empty input", "empty-input" + suffix, promoted ? "#task Accept an empty file" : "[ ] Accept an empty file"],
    ["Support sample", "sample" + suffix, "- Example from support"],
  ];
  for (const [label, id, title] of wanted) {
    const line = targetLine(files[target], id, title);
    await focus(client, links, "# ");
    const row = await waitFor(client, LINE, (r) => r?.links.length === 2 &&
      r.marks.join() === (promoted ? "ready" : "pending"), `${stage} links and marks`);
    assert.equal(row.marked, "Empty input", "the nested note must stay unmarked");
    const point = row.links.find((link) => link.label === label);
    assert.ok(point, JSON.stringify(row));
    if (label === "Empty input") await shoot(client, args, `${home === LOCAL ? "local" : "cross"}-${stage}`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
    }
    await waitFor(client, CURSOR, (at) => at.path === target && at.line === line &&
      at.row === files[target].split("\n")[line], `${label} click → ${target}#^${id} on line ${line + 1}`);
  }
  await checkNotices(client);
  console.log(`PASS ${stage}${ref}`);
}

async function run(client, entry, { vault, args }) {
  const { home, destination, links } = entry;
  const cross = home !== destination;
  const files = () => Object.fromEntries(fs.readdirSync(vault, { recursive: true })
    .filter((name) => name.endsWith(".md")).map((name) => [name, fs.readFileSync(path.join(vault, name), "utf8")]));
  const split = () => key(client, { key: "T", modifiers: CTRL | SHIFT });
  const promote = async () => {
    await focus(client, home, "[ ] Accept an empty file");
    await split();
    await waitFor(client, CURSOR, (at) => at.path === destination && at.row?.includes("#task Accept an empty file"), "promoted task");
    await client.evaluate("app.workspace.activeLeaf.view.save()");
  };
  const undo = async (label, before) => {
    await waitFor(client, `(() => {
      const button = Array.from(document.querySelectorAll(".notice button")).find((el) => el.textContent === ${JSON.stringify(label)});
      if (button) button.click();
      return !!button;
    })()`, Boolean, label);
    await waitFor(client, CURSOR, () => isDeepStrictEqual(files(), before), `${label} restores all Markdown files`);
    assert.deepEqual(files(), before);
  };

  await closeStrayModals(client);
  await collapseSidebars(client);
  await setViewport(client, 1000, 760);
  const pasted = references(cross ? home.slice(0, -3) : "", "");
  await paste(client, links, pasted);
  const before = files();
  assert.equal(before[links], notes[links].replace("Follow up", "Follow up" + pasted));
  await follow(client, args, entry, before, "before");
  await promote();
  if (cross) {
    await undo("Undo split", before);
    await promote();
  }
  const promoted = files();
  const task = cross ? "work#^empty-input-1" : "#^empty-input";
  assert.ok(promoted[home].includes(`[>] [[${task}|Accept an empty file]]`), promoted[home]);
  if (cross) {
    assert.ok(promoted[WORK].includes("Old import ^empty-input\n\t- Original file ^sample\n"));
    assert.doesNotMatch(promoted[home], / \^(empty-input|sample)$/m);
  }
  await follow(client, args, entry, promoted, "promoted");

  if (!cross) {
    // Give the split notice time to leave the top of the Send card.
    await waitFor(client, '!document.querySelector(".notice")', Boolean, "split notice dismissed");
    await focus(client, destination, "#task Accept an empty file");
    await key(client, { key: "M", modifiers: CTRL | SHIFT });
    await waitFor(client, '!!document.querySelector(".bob-cnp-input")', Boolean, "Send card");
    await client.call("Input.insertText", { text: "dev+ship" });
    await waitFor(client, 'document.querySelector(".bob-cnp-send-preview")?.innerText',
      (text) => text?.includes("make it a requirement") && text.includes("^empty-input"), "Send demotion preview");
    await shoot(client, args, "send");
    await closeStrayModals(client);
  }

  await focus(client, home, "[>] [[");
  await split();
  const card = await waitFor(client, 'document.querySelector(".bob-bring-back")?.innerText', Boolean, "Bring back card");
  assert.match(card, /Accept an empty file/);
  assert.match(card, /Ship import/);
  await shoot(client, args, cross ? "bring-cross" : "bring-local");
  await key(client, "Enter");
  await waitFor(client, CURSOR, (at) => at.path === home && at.row?.includes("[ ] Accept an empty file"), "returned requirement");
  const returned = files();
  const expected = cross ? {
    ...before,
    [DAILY]: before[DAILY].replace("^empty-input", "^empty-input-1").replace("^sample", "^sample-1"),
    [LINKS]: before[LINKS].replace(pasted, references("2026/20261223", "-1")),
  } : before;
  assert.deepEqual(returned, expected);
  await follow(client, args, entry, returned, "returned");
  await undo("Undo", promoted);
  await focus(client, home, "#task Ship");
  await waitFor(client, '!app.plugins.plugins["bob-navigation-hotkeys"].pendingDependencyMirrorSnapshot',
    Boolean, "hand-edit mirror after Undo");
  await checkNotices(client);
  return "Both links opened the unique expected rows at all three stages. Undo restored every note.";
}

function selfTest() {
  for (const file of [LOCAL, DAILY]) {
    targetLine(notes[file], "empty-input", "[ ] Accept an empty file");
    targetLine(notes[file], "sample", "- Example from support");
  }
  targetLine(notes[WORK], "empty-input", "Old import");
  targetLine(notes[WORK], "sample", "Original file");
  assert.throws(() => targetLine(branch + "- Another ^SAMPLE\n", "sample", "Example"), /exactly one/);
  assert.throws(() => targetLine(notes[WORK], "sample", "Example"), /Original file/);
}

module.exports = { cases, fixture, run, selfTest };
