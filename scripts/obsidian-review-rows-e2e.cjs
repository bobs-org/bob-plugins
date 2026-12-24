#!/usr/bin/env node
// REVIEW rows and the daily badge row in a real Obsidian, over a scratch vault
// (docs/agent-walk.md, "The REVIEW lane"). It needs the Tasks plugin and the
// `task-statuses.css` snippet, and copies both from a vault.
//
//   xvfb-run -a node --experimental-websocket scripts/obsidian-review-rows-e2e.cjs \
//     [--out DIRECTORY] [--vault ~/bob]
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const { values: options } = parseArgs({
  options: { out: { type: "string" }, vault: { type: "string", default: path.join(os.homedir(), "bob") } },
});
const PLUGIN = 'app.plugins.plugins["bob-ledger-tools"]';
const pad = (value) => String(value).padStart(2, "0");
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const DAILY = `${now.getFullYear()}/${TODAY.replaceAll("-", "")}.md`;
// From a screenshot of his daily note: 2880 pixels across at zoom level -1.5,
// with 967 pixels for the badge row. macOS draws these small caps about a
// quarter wider than Linux does, which the letter spacing makes up for.
const MAC = { scale: 2 * 1.2 ** -1.5, row: 967 / (2 * 1.2 ** -1.5), spacing: "0.17em" };
const BLUE = { light: "#086ddd", dark: "#027aff" };

const link = (name) => `[[agents/2026/${name}|🤖 ${name}]]`;
const agent = (name, state) =>
  `---\nagent: ${name}\nrun: run-${name}\nstate: ${state}\nstate_since: "${TODAY}T09:00:00Z"\nevidence: 2\n---\n`;
// Each row's title says how it must look: a row is blue only if it starts with "Review".
const WORK = `# Work

- [/] #task Review publishes the report ${link("done")} ^publish
- [/] #task Pending migrates the index ${link("busy")} ^migrate
- [/] #task Review explains the failure ${link("failed")} ^failure
- [/] #task Pending has no agent ^plain
- [/] #task Pending parent of a returned child ${link("busy")}
	- [/] #task Review child of a moving parent ${link("done")}
	- a note about ${link("done")}
- [/] #task Review parent with subtasks ${link("asking")}
	- [/] #task Pending child of a waiting parent ${link("busy")}
	- [ ] #task Ready child of a waiting parent
	- [*] #task Next child of a waiting parent ${link("done")}
	- a note about ${link("done")}
- [*] #task Next has a returned agent ${link("done")}
- [x] #task Closed has a returned agent ${link("done")}

\`\`\`text
- [/] #task Pending inside a code block ${link("done")}
\`\`\`
`;
const TITLES = [...WORK.matchAll(/#task ((?:Review|Pending|Next|Ready|Closed)[a-z ]+)/g)].map(([, title]) => title.trim());
const many = (count, line) => `${Array.from({ length: count }, (_, index) => line(index)).join("\n")}\n`;
const NOTES = {
  "root.md": '---\ntype: "[[root]]"\n---\n',
  "work.md": WORK,
  "dash.md": "# Dash\n\n```tasks\nstatus.type is IN_PROGRESS\npath includes work\n```\n",
  "today.md": many(4, (index) => `- [ ] #task Today ${index} [fresh:: ${TODAY}] ^today-${index}`),
  "lanes.md": [
    many(35, (index) => `- [/] #task Returned ${index} ${link("done")}`),
    many(6, (index) => `- [/] #task Moving ${index} ${link("busy")}`),
    many(13, (index) => `- [*] #task Next ${index}`),
    many(22, (index) => `- [ ] #task Ready ${index} [fresh:: ${TODAY}]`),
  ].join(""),
  [DAILY]: `# Day\n\n\`\`\`bob-plan\n\n\`\`\`\n\n## Pomodoros\n\n- [ ] () — FOCUS\n${many(4, (index) => `\t- [[today#^today-${index}]]`)}`,
  "agents/2026/done.md": agent("done", "review"),
  "agents/2026/failed.md": agent("failed", "failed"),
  "agents/2026/asking.md": agent("asking", "needs_you"),
  "agents/2026/busy.md": agent("busy", "running"),
};
const CONFIG = "plan:\n  max_links: 13\n  max_pending: 13\n  max_next: 21\n  max_ready: 34\n  max_review: 8\n";

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  const home = path.join(dir, "home");
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  const copy = (from, to) => {
    fs.mkdirSync(path.join(vault, ".obsidian", to), { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      if (fs.existsSync(path.join(from, file))) fs.copyFileSync(path.join(from, file), path.join(vault, ".obsidian", to, file));
    }
  };
  for (const [name, text] of Object.entries(NOTES)) shared.writeNote(vault, name, text);
  shared.writeNote(home, ".config/bob/config.yml", CONFIG);
  const plugins = ["bob-ledger-tools", "obsidian-tasks-plugin"];
  copy(path.join(__dirname, "../plugins/bob-ledger-tools"), "plugins/bob-ledger-tools");
  copy(path.join(options.vault, ".obsidian/plugins/obsidian-tasks-plugin"), "plugins/obsidian-tasks-plugin");
  json("plugins/obsidian-tasks-plugin/data.json", {
    globalFilter: "#task", taskFormat: "dataview",
    statusSettings: {
      coreStatuses: [{ symbol: " ", name: "Ready", type: "TODO" }, { symbol: "x", name: "Done", type: "DONE" }],
      customStatuses: [
        { symbol: "*", name: "Next", type: "ON_HOLD" }, { symbol: "/", name: "In Progress", type: "IN_PROGRESS" },
        { symbol: "?", name: "Blocked", type: "TODO" }, { symbol: "-", name: "Canceled", type: "CANCELLED" },
      ],
    },
  });
  shared.writeNote(vault, ".obsidian/snippets/task-statuses.css",
    fs.readFileSync(path.join(options.vault, ".obsidian/snippets/task-statuses.css"), "utf8"));
  json("app.json", { livePreview: true, showInlineTitle: false, showLineNumber: true });
  json("appearance.json", { enabledCssSnippets: ["task-statuses"], interfaceFontFamily: "Inter", textFontFamily: "Inter" });
  json("community-plugins.json", plugins);
  shared.seedProfile(profile, fs.realpathSync(vault));
  return { vault, profile, home };
}

// The task rows a person can see: their own title, tag, checkbox, and tint.
const ROWS = `(() => {
  const root = document.querySelector(".workspace-leaf.mod-active");
  const own = (row) => {
    const copy = row.cloneNode(true);
    if (row.tagName === "LI") for (const list of copy.querySelectorAll("ul, ol")) list.remove();
    return copy.textContent;
  };
  return Array.from(root.querySelectorAll(".cm-line, li")).filter((row) => row.getClientRects().length).map((row) => {
    const box = row.tagName === "LI"
      ? row.querySelector(":scope > .task-list-item-checkbox, :scope > p > .task-list-item-checkbox")
      : row.querySelector(".task-list-item-checkbox");
    const mark = box && getComputedStyle(box, "::after");
    const style = getComputedStyle(row);
    return {
      title: ${JSON.stringify(TITLES)}.find((title) => own(row).includes(title)) || null,
      tag: row.getAttribute("data-bob-review"),
      box: box && getComputedStyle(box).backgroundColor,
      eye: Boolean(mark && mark.content === '""' && mark.maskImage.includes("%3Ccircle cx='8'")),
      symbol: mark && mark.content,
      tint: row.tagName === "LI" ? style.borderInlineStartColor : style.backgroundImage,
    };
  }).filter((row) => row.title || row.tag);
})()`;
const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

async function scenarios(client, vault) {
  const pass = (text) => console.log(`PASS ${text}`);
  const wait = (source, test, label) => shared.waitFor(client, source, test, label, 15000);
  const shoot = async (name, clip) => {
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      if (!options.out) continue;
      const box = await client.evaluate(`(() => {
        const box = ${clip}.getBoundingClientRect();
        return { x: box.x - 12, y: box.y - 8, width: box.width + 24, height: Math.min(box.height, 620) + 16 };
      })()`);
      const shot = await client.call("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 2 } });
      fs.mkdirSync(options.out, { recursive: true });
      fs.writeFileSync(path.join(options.out, `${name}-${theme}.png`), Buffer.from(shot.data, "base64"));
    }
    await shared.setTheme(client, "light");
  };
  const reviewed = (rows) => rows.filter((row) => row.tag === "true").map((row) => row.title);
  const settled = (label, expected) => wait(ROWS, (rows) =>
    Array.isArray(rows) && rows.length > 0 && JSON.stringify(reviewed(rows)) === JSON.stringify(expected), label);
  const REVIEW = TITLES.filter((title) => title.startsWith("Review"));
  const AFTER_RETURN = TITLES.filter((title) => /^Review|^Pending(?! has no agent| inside)/.test(title));
  const checkLook = async (label) => {
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      await shared.sleep(200);
      for (const row of await client.evaluate(ROWS)) {
        const where = `${label}, ${theme}: ${row.title}`;
        const blue = rgb(BLUE[theme]);
        assert.equal(row.box === blue, row.tag === "true", `${where}: checkbox ${row.box}`);
        assert.equal(row.eye, row.tag === "true", `${where}: eye, symbol ${row.symbol}`);
        assert.equal(row.tint.includes(blue), row.tag === "true", `${where}: tint ${row.tint}`);
        if (row.title && row.title.startsWith("Pending") && row.box) assert.equal(row.symbol, '"/"', where);
      }
    }
    await shared.setTheme(client, "light");
  };
  const setAgent = (name, state) => client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath("agents/2026/${name}.md");
    await app.vault.modify(file, ${JSON.stringify(agent(name, state))});
    return true;
  })()`);

  const views = [
    ["live", "work.md", ".workspace-leaf.mod-active .cm-content"],
    ["reading", "work.md", ".workspace-leaf.mod-active .markdown-preview-section"],
    ["live", "dash.md", ".workspace-leaf.mod-active .cm-content"],
    ["reading", "dash.md", ".workspace-leaf.mod-active .markdown-preview-section"],
  ];
  for (const [mode, note, clip] of views) {
    const label = `${note} ${mode}`;
    await shared.openNote(client, note, mode);
    // Tasks may put a list in its own order.
    const rows = note === "dash.md"
      ? await wait(ROWS, (found) => Array.isArray(found) && reviewed(found).length === REVIEW.length, label)
      : await settled(label, REVIEW);
    assert.deepEqual(reviewed(rows).sort(), [...REVIEW].sort(), label);
    assert.ok(rows.some((row) => row.title.startsWith("Pending")), `${label}: a PENDING row is on screen`);
    await checkLook(label);
    await shoot(`${note.slice(0, -3)}-${mode}`, `document.querySelector(${JSON.stringify(clip)})`);
    pass(`${label}: only REVIEW rows are blue with an eye`);

    // An agent returns, then goes back to work. The task's note never changes.
    const bytes = fs.readFileSync(path.join(vault, "work.md"), "utf8");
    const want = note === "dash.md" ? AFTER_RETURN.length : AFTER_RETURN;
    const count = (found) => Array.isArray(found) && reviewed(found).length;
    await setAgent("busy", "review");
    if (typeof want === "number") await wait(ROWS, (found) => count(found) === want, `${label}: a return`);
    else await settled(`${label}: a return`, want);
    await setAgent("busy", "running");
    if (typeof want === "number") await wait(ROWS, (found) => count(found) === REVIEW.length, `${label}: a redo`);
    else await settled(`${label}: a redo`, REVIEW);
    assert.equal(fs.readFileSync(path.join(vault, "work.md"), "utf8"), bytes);
    pass(`${label}: a return and a redo repaint the rows`);
  }

  // The caret on a row, and an edit that is not saved yet.
  await shared.openNote(client, "work.md", "live");
  const editor = "app.workspace.activeEditor.editor";
  await client.evaluate(`${editor}.focus(), ${editor}.setCursor({ line: 2, ch: 30 })`);
  await settled("the caret on a REVIEW row", REVIEW);
  await checkLook("the active line");
  await shoot("work-active-line", 'document.querySelector(".workspace-leaf.mod-active .cm-content")');
  const typed = await client.evaluate(`(() => {
    ${editor}.replaceRange("x", { line: 2, ch: 3 }, { line: 2, ch: 4 });
    const at = () => Array.from(document.querySelectorAll(".cm-line")).find((line) => line.textContent.includes("publishes")).getAttribute("data-bob-review");
    const closed = at();
    ${editor}.replaceRange("/", { line: 2, ch: 3 }, { line: 2, ch: 4 });
    return [closed, at()];
  })()`);
  assert.deepEqual(typed, [null, "true"], "the row follows the text before it is saved");
  pass("the active line keeps its look, and an edit shows at once");

  // Agent chips have their own switch.
  await client.evaluate('app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips")');
  await wait('document.querySelectorAll(".workspace-leaf.mod-active .bob-agent-chip").length', (count) => count === 0, "no chips");
  await settled("chips off", REVIEW);
  await setAgent("busy", "failed");
  await settled("a return with chips off", AFTER_RETURN);
  await setAgent("busy", "running");
  await settled("a redo with chips off", REVIEW);
  await client.evaluate('app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips")');
  pass("the look works with agent chips off");

  // The badge row as wide as on Bryan's Mac.
  await client.call("Emulation.setDeviceMetricsOverride", {
    width: Math.round(2880 / MAC.scale), height: Math.round(1740 / MAC.scale), deviceScaleFactor: MAC.scale, mobile: false,
  });
  await client.evaluate(`document.head.appendChild(Object.assign(document.createElement("style"), { textContent:
    ".bob-plan { max-width: ${MAC.row}px } .bob-plan-chip { letter-spacing: ${MAC.spacing} !important }" })) && true`);
  await shared.openNote(client, DAILY, "live");
  const badges = await wait(`(() => {
    const row = Array.from(document.querySelectorAll(".workspace-leaf.mod-active .bob-plan")).find((el) => el.getClientRects().length);
    if (!row) return null;
    return { width: row.getBoundingClientRect().width, chips: Array.from(row.querySelectorAll(".bob-plan-chip"), (chip) => {
      const box = chip.getBoundingClientRect();
      return { text: chip.textContent.replace(/\\s+/g, " "), top: Math.round(box.top), width: box.width };
    }) };
  })()`, (value) => value && value.chips.some((chip) => /REVIEW\D*39/.test(chip.text)) && value.chips.some((chip) => /READY\D*22/.test(chip.text)), "the badge row");
  const used = badges.chips.reduce((sum, chip) => sum + chip.width, 0);
  console.log(`badges: ${badges.chips.map((chip) => `${chip.text} ${chip.width.toFixed(1)}`).join(" | ")} | ${used.toFixed(1)} of ${badges.width.toFixed(1)}`);
  await shoot("badges", 'document.querySelector(".workspace-leaf.mod-active .bob-plan")');
  const line = badges.chips.filter((chip) => /^(TODAY|REVIEW|PENDING|NEXT|READY)/.test(chip.text));
  assert.equal(line.length, 5);
  assert.equal(new Set(line.map((chip) => chip.top)).size, 1, "the five badges share one line");
  pass("the five badges share one line");

  // Unload takes every tag along.
  await shared.setViewport(client, 1120);
  await shared.openNote(client, "work.md", "reading");
  await settled("before the unload", REVIEW);
  await client.evaluate('app.plugins.disablePlugin("bob-ledger-tools")');
  assert.equal(await client.evaluate('document.querySelectorAll("[data-bob-review]").length'), 0);
  await shared.openNote(client, "work.md", "live");
  assert.equal(await client.evaluate('document.querySelectorAll("[data-bob-review]").length'), 0);
  pass("unloading the plugin removes every tag");
}

async function main() {
  const scratch = createScratch({ prefix: "bob-review-rows-e2e-" });
  const { vault, profile, home } = fixture(scratch.dir);
  const deadline = setTimeout(() => { throw new Error("the run took longer than three minutes"); }, 180000);
  let child, client, success = false;
  try {
    const port = await shared.freePort();
    child = spawn(process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian", [
      "--no-sandbox", "--password-store=basic", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*", vault,
    ], {
      cwd: vault, detached: true, stdio: "ignore",
      env: {
        ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), TMPDIR: "/tmp",
        BOB_DIR: vault, DBUS_SESSION_BUS_ADDRESS: "disabled:",
      },
    });
    client = (await shared.selectTarget(port, vault, () => child.exitCode === null)).client;
    const errors = [];
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) =>
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text));
    for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `Boolean(${PLUGIN}?.api && app.workspace.layoutReady)`, Boolean, "Bob Ledger Tools");
    await shared.setViewport(client, 1120);
    await shared.collapseSidebars(client);
    await scenarios(client, vault);
    assert.deepEqual(errors, []);
    success = true;
  } finally {
    clearTimeout(deadline);
    if (client) client.close();
    await stopGroup(child, { marker: profile });
    finishScratch(scratch, { success });
  }
}

main().catch((error) => {
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
