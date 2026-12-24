#!/usr/bin/env node
// An album filed by root in a real Obsidian, over a scratch vault and a real bob
// (docs/record-card.md, "Areas and roots"). It moves a record to another root
// with real keys in the Record Card, undoes it, and compares every note byte for
// byte. `BOB_BIN` names a bob that has `album_root_field_v1`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-record-root-e2e.cjs --out /tmp/record-root-look
"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { hands, main, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { snapshotMarkdown } = require("./obsidian-record-card-workflow-lib.cjs");

const RECORD = "topics/bob_one.md";
const area = (color) => `---\ntype: "[[area]]"\nparent: "[[root]]"\ncolor: ${color}\n---\n`;
const project = (parent, more = "") => `---\ntype: "[[project]]"\nparent: "[[${parent}]]"\n${more}---\n`;
const topic = (title, root) =>
  `---\nparent: "[[topics]]"\ntype: "[[record]]"\ntitle: ${title}\nroot: "[[${root}]]"\ncreated: 2026-12-05\n---\n\n## Notes\n\nSome text.\n`;
const NOTES = {
  "root.md": "---\ntitle: Root\n---\n\n# Root\n",
  "home.md": `${area("orange")}\n# Home\n`,
  "gtd.md": `${area("green")}\n# GTD\n`,
  "bob.md": `${project("dev")}\n# Bob\n`,
  "bob_goals.md": `${project("bob")}\n# Goals\n`,
  "attic.md": `${project("dev", "status: done\n")}\n# Attic\n`,
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`plan_${i}.md`, `${project("home")}\n# Plan ${i}\n`])),
  "topics.md": `---
parent: "[[root]]"
type: "[[album]]"
title: Topics
emoji: 🧭
summary: Things to look into.
created: 2026-12-01
record:
  noun: topic
  label: Topic
  fields:
    root:
      label: Root
      description: The area or root project this topic belongs to.
      values: root
      required: true
    note:
      label: Note
      description: A short note.
---

# Topics
`,
  "topics/dev_one.md": topic("Dev one", "dev"),
  "topics/bob_one.md": topic("Bob one", "bob"),
  "topics/bob_two.md": topic("Bob two", "bob"),
  "topics/moved_one.md": topic("Moved one", "bob_goals"),
  "topics/attic_one.md": topic("Attic one", "attic"),
};

const PLUGIN = 'app.plugins.plugins["bob-ledger-tools"]';
const texts = (host, selector) => `Array.from(${host}?.querySelectorAll(${JSON.stringify(selector)}) || [], (el) => el.textContent)`;
const RAIL = `(() => {
  const rail = Array.from(document.querySelectorAll(".workspace-leaf.mod-active .bob-record-walk-rail")).find((el) => el.getClientRects().length);
  const group = rail?.querySelector(".bob-record-walk-group-row");
  return group ? { hue: group.getAttribute("data-root-hue"), text: rail.textContent, color: getComputedStyle(group).color } : null;
})()`;
const CARD = `(() => {
  const m = ${PLUGIN}.recordCardModal;
  if (!m || m.closed) return null;
  const row = m.contentEl.querySelector('[data-target-key="root"]');
  return { ready: Boolean(m.session) && !m.pendingApply, stage: m.stage?.kind || null, status: m.statusKind, row: row?.textContent,
    chosen: m.selectedChoice, refusal: m.refusalMessage,
    codes: ${texts("m.contentEl", ".bob-record-card-choice-badge")}, rows: ${texts("m.contentEl", ".bob-record-card-choice")},
    hues: Array.from(m.contentEl.querySelectorAll(".bob-record-card-choice-hue"), (el) => el.className.replace(/.* is-/, "")) };
})()`;
const SCHEMA = `(() => {
  const m = ${PLUGIN}.albumSchemaCardModal;
  const row = m && !m.closed && m.contentEl.querySelector('[data-target-key="field:root"]');
  return row ? { pills: ${texts("row", ".bob-album-schema-pill")}, text: row.textContent, hints: m.contentEl.querySelector('[data-schema-region="hints"]').textContent,
    status: m.contentEl.querySelector('[data-schema-region="status"]').textContent } : null;
})()`;

async function scenarios(client, { vault, env, read }) {
  const { press, type } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const wait = (source, test, label, ms = 20000) => shared.waitFor(client, source, test, label, ms);
  const shoot = async (name) => {
    if (!options.out) return;
    for (const scheme of ["dark", "light"]) {
      await shared.setTheme(client, scheme);
      await shared.capture(client, options.out, `${name}-${scheme}`, 900, scheme, name);
    }
  };
  const open = async (note) => {
    await client.evaluate(`app.workspace.openLinkText(${JSON.stringify(note)}, "")`);
    await wait("app.workspace.getActiveFile()?.path", (path) => path === note, note);
  };
  const card = (label, test = () => true) => wait(CARD, (value) => Boolean(value && value.ready && test(value)), label);
  const command = (id) => client.evaluate(`app.commands.executeCommandById("bob-ledger-tools:${id}")`);
  const rootOf = (note) => read(note).match(/^root: (.*)$/m)[1];

  // bob writes albums only in a Git worktree, and syncs it around each write.
  shared.initScratchGit(vault);
  execFileSync(process.env.BOB_BIN, ["albums", "sync"], { env, stdio: ["ignore", "ignore", "inherit"] });
  await wait(`${PLUGIN}.albumRevalidateAfterSync().then(() => ${PLUGIN}.albumReportState().report)`,
    (report) => report?.capabilities.includes("album_root_field_v1") && report.roots?.length === 12
      && report.albums.find((album) => album.path === "topics.md")?.walk?.state === "current", "bob's roots");
  const before = snapshotMarkdown(vault);

  // The walk footer.
  await open(RECORD);
  let rail = await wait(RAIL, (value) => value?.hue === "blue", "the Bob group");
  assert.match(rail.text, /Attic/, "the arms name the neighbouring root groups");
  await shoot("walk");
  await open("topics/moved_one.md");
  await wait(RAIL, (value) => value?.hue === "blue" && /3.*of.*3/.test(value.text), "a moved project's record in the Bob group");
  pass("the walk footer names and tints root groups");

  // The Record Card.
  await open(RECORD);
  await command("edit-record");
  await card("the Record Card");
  await press("Enter");
  let state = await card("the root picker", (value) => value.stage === "choices");
  assert.deepEqual(state.codes.slice(0, 3), ["01", "02", "03"]);
  assert.equal(state.rows.length, 12);
  assert.equal(state.chosen, "[[bob]]");
  assert.ok(state.rows.some((row) => /Dev.*Bob/.test(row)), "a project shows its area");
  assert.equal(state.rows.some((row) => /Goals|Attic/.test(row)), false, "moved and closed projects are not on offer");
  await shoot("picker");
  await type("GTD");
  state = await card("the filtered roots", (value) => value.rows.length === 1);
  const code = state.codes[0];
  assert.match(code, /^\d\d$/);
  await press("Backspace");
  await press("Backspace");
  await press("Backspace");
  await card("every root again", (value) => value.rows.length === 12);
  await press(code[0]);
  await card("the first digit", (value) => value.rows.length < 12);
  assert.equal(rootOf(RECORD), '"[[bob]]"', "one digit saves nothing");
  await press(code[1]);
  await card("the saved root", (value) => !value.stage && /GTD|gtd/.test(value.row));
  assert.equal(rootOf(RECORD), '"[[gtd]]"');
  await shoot("moved");
  rail = await wait(RAIL, (value) => value?.hue === "green", "the GTD tint behind the card");
  pass("typing a code moves the record to another root");

  await press("u");
  await card("the undone root", (value) => /Bob|bob/.test(value.row));
  assert.equal(rootOf(RECORD), '"[[bob]]"');
  await wait(RAIL, (value) => value?.hue === "blue", "the Bob tint again");
  await press("Escape");
  await wait(CARD, (value) => value === null, "the card closed");
  for (let i = 0; i < 100 && JSON.stringify(snapshotMarkdown(vault)) !== JSON.stringify(before); i++) await shared.sleep(200);
  assert.deepEqual(snapshotMarkdown(vault), before);
  await open("topics/attic_one.md");
  await command("edit-record");
  await card("the closed root's card");
  await press("Enter");
  state = await card("its picker", (value) => value.stage === "choices");
  assert.equal(state.chosen, "", "a closed root starts on no row");
  await press("Escape");
  await press("Escape");
  await wait(CARD, (value) => value === null, "the card closed");
  pass("Undo restores every note, byte for byte");

  // The Schema Card.
  await open("topics.md");
  await command("edit-album-schema");
  let schema = await wait(SCHEMA, Boolean, "the root field");
  assert.ok(schema.pills.includes("root") && schema.pills.includes("🔒 root identity"), JSON.stringify(schema.pills));
  assert.match(schema.text, /Walk by: Root \(root default\)/);
  await client.evaluate(`${PLUGIN}.albumSchemaCardModal.schemaSelect("field:root")`);
  await press("w");
  schema = await wait(SCHEMA, (value) => value && /walk/i.test(value.status), "the walk change's preview");
  await shoot("schema");
  await press("Escape");
  await press("Escape");
  assert.deepEqual(snapshotMarkdown(vault), before, "a preview writes nothing");
  pass("the Schema Card shows the root field's kind, lock, and walk");
}

main({
  prefix: "bob-record-root-e2e-", note: `${area("blue")}\n# Dev\n`, notes: NOTES,
  plugins: ["bob-ledger-tools", "bob-navigation-hotkeys"],
  ready: `${PLUGIN}?.albumReportState?.()`, scenarios,
});
