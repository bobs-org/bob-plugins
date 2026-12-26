#!/usr/bin/env node
// REVIEW rows, the daily badge row, and the dash's Work row in a real Obsidian,
// over a scratch vault (docs/agent-walk.md, "The REVIEW lane"). It copies what it
// needs from a vault and never writes there: the Tasks and Dataview plugins, the
// `task-statuses.css` snippet, and the script that draws the badges of `dash.md`.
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
// From screenshots of his daily note and dash, 2880 pixels across at zoom level
// -1.5: the width of each badge row, and of the badges on it, in CSS pixels.
// macOS draws this text wider than Linux does. `extra` letter spacing makes up
// for it, on top of whatever spacing the stylesheet asks for.
const MAC = {
  scale: 2 * 1.2 ** -1.5,
  daily: { width: 636, extra: 0.11, badges: { "REVIEW 3/13": 112, "WIP 5/13": 85, "NEXT 12/21": 103, "READY 12/34": 115 } },
  work: { width: 528, extra: 0.055, badges: { "TODAY 7/13": 103, "WIP 5/13": 81, "NEXT 12/21": 99, "READY 12/34": 108 } },
};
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
  "today.md": many(12, (index) => `- [ ] #task Today ${index} [fresh:: ${TODAY}] ^today-${index}`),
  "lanes.md": [
    many(35, (index) => `- [/] #task Returned ${index} ${link("done")}`),
    many(6, (index) => `- [/] #task Moving ${index} ${link("busy")}`),
    many(13, (index) => `- [*] #task Next ${index}`),
    many(22, (index) => `- [ ] #task Ready ${index} [fresh:: ${TODAY}]`),
  ].join(""),
  [DAILY]: `# Day\n\n\`\`\`bob-plan\n\n\`\`\`\n\n## Pomodoros\n\n- [ ] () — FOCUS\n${many(12, (index) => `\t- [[today#^today-${index}]]`)}`,
  "agents/2026/done.md": agent("done", "review"),
  "agents/2026/failed.md": agent("failed", "failed"),
  "agents/2026/asking.md": agent("asking", "needs_you"),
  "agents/2026/busy.md": agent("busy", "running"),
};
// One Ready task more than a project note may hold turns CROWDED red.
const CROWD = `---\ntype: "[[project]]"\n---\n\n${many(6, (index) => `- [ ] #task Crowd ${index} [fresh:: ${TODAY}]`)}`;
// Its rows are in `PENDING Tasks`, because it has no `REVIEW Tasks`.
const dashNote = (script) =>
  `# Dash\n\n${script}\n\n### PENDING Tasks\n\n\`\`\`tasks\nstatus.type is IN_PROGRESS\npath includes work\n\`\`\`\n`;
const CONFIG = "plan:\n  max_links: 13\n  max_pending: 13\n  max_next: 21\n  max_ready: 34\n  max_review: 13\n";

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
  const [script] = fs.readFileSync(path.join(options.vault, "dash.md"), "utf8").match(/^```dataviewjs\n[\s\S]*?^```$/m);
  shared.writeNote(vault, "dash.md", dashNote(script));
  shared.writeNote(home, ".config/bob/config.yml", CONFIG);
  const plugins = ["bob-ledger-tools", "obsidian-tasks-plugin", "dataview"];
  copy(path.join(__dirname, "../plugins/bob-ledger-tools"), "plugins/bob-ledger-tools");
  for (const name of plugins.slice(1)) copy(path.join(options.vault, ".obsidian/plugins", name), `plugins/${name}`);
  json("plugins/dataview/data.json", { enableDataviewJs: true });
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
// One badge row at a given width, with the Mac's wider text. `words` stands in
// for the badges' own text, one entry per badge, to compare with a screenshot.
const measure = (selector, { width, extra, words = null, only = null }) => `(() => {
  const row = Array.from(document.querySelectorAll('.workspace-leaf.mod-active ${selector}')).find((el) => el.getClientRects().length);
  if (!row) return null;
  const block = row.closest(".bob-plan");
  if (block) block.style.width = "${width}px";
  else row.style.flex = "0 0 ${width}px";
  const parked = [];
  const badges = Array.from(row.children).filter((badge) => {
    if (${JSON.stringify(only)}?.some((name) => badge.textContent.startsWith(name)) === false) {
      parked.push([badge, badge.nextSibling]);
      return false;
    }
    return true;
  });
  for (const [badge] of parked) badge.remove();
  const undo = [];
  const texts = badges.flatMap((badge) => {
    const walker = document.createTreeWalker(badge, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  });
  const words = ${JSON.stringify(words)};
  if (words) badges.forEach((badge, at) => {
    const own = texts.filter((node) => badge.contains(node));
    const next = own.length === 1 ? [words[at]] : words[at].split(" ");
    own.forEach((node, index) => { undo.push([node, node.data]); node.data = next[index] ?? ""; });
  });
  for (const { parentElement: el } of texts) {
    el.style.letterSpacing = "";
    const style = getComputedStyle(el);
    el.style.letterSpacing = (parseFloat(style.letterSpacing) || 0) + ${extra} * parseFloat(style.fontSize) + "px";
  }
  const host = row.getBoundingClientRect();
  const result = {
    width: host.width, font: parseFloat(getComputedStyle(row).fontSize), clipped: row.scrollWidth > row.clientWidth,
    badges: badges.map((badge) => {
      const box = badge.getBoundingClientRect();
      return {
        text: badge.textContent.replace(/\\s+/g, " ").trim(), middle: Math.round(box.top + box.height / 2),
        width: Math.round(10 * box.width) / 10, inside: box.left >= host.left - 1 && box.right <= host.right + 1,
      };
    }),
  };
  for (const [node, data] of undo) node.data = data;
  for (const [badge, next] of parked.reverse()) row.insertBefore(badge, next);
  return result;
})()`;
const LANES = /^(TODAY|REVIEW|WIP|NEXT|READY|CROWDED)/;
const DAILY_ROW = ".bob-plan-badges";
const WORK_ROW = '.dashboard-badges[aria-label="Work badges"]';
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

  // Both badge rows as wide as on Bryan's Mac, every count with two digits.
  await client.call("Emulation.setDeviceMetricsOverride", {
    width: Math.round(2880 / MAC.scale), height: Math.round(1740 / MAC.scale), deviceScaleFactor: MAC.scale, mobile: false,
  });
  const lines = (row) => new Set(row.badges.map((badge) => badge.middle)).size;
  const show = (name, row) => console.log(`${name}: ${row.badges.map((badge) => `${badge.text} ${badge.width}`).join(" | ")} | ${row.width.toFixed(1)}px at ${row.font}px`);
  const checkRow = async (name, selector, geometry, expected) => {
    const row = await wait(measure(selector, geometry), (found) =>
      found && JSON.stringify(found.badges.map((badge) => badge.text.match(LANES)?.[0])) === JSON.stringify(expected)
      && found.badges.every((badge) => /\d/.test(badge.text)), name);
    show(name, row);
    for (const badge of row.badges.filter(({ text }) => !text.startsWith("CROWDED"))) assert.match(badge.text, /\d\d\/\d\d$/, name);
    assert.equal(lines(row), 1, `${name}: one line`);
    pass(`${name}: ${expected.length} badges share one line`);
    const narrow = await client.evaluate(measure(selector, { ...geometry, width: 300 }));
    assert.ok(lines(narrow) > 1 && !narrow.clipped && narrow.badges.every((badge) => badge.inside), `${name}: a narrow pane wraps`);
    await client.evaluate(measure(selector, geometry));
    pass(`${name}: a narrow pane wraps and clips nothing`);
  };
  // The stand-in text must be at least as wide as the Mac's.
  const checkMac = async (name, selector, { badges, ...geometry }) => {
    const words = Object.keys(badges);
    const row = await client.evaluate(measure(selector, { ...geometry, words, only: words.map((word) => word.split(" ")[0]) }));
    show(`${name} as in the screenshot`, row);
    row.badges.forEach((badge, at) => assert.ok(badge.width >= badges[words[at]] - 1, `${name}: ${words[at]} is ${badge.width}, not ${badges[words[at]]}`));
  };
  const FIVE = ["TODAY", "REVIEW", "WIP", "NEXT", "READY"];
  await shared.openNote(client, DAILY, "live");
  await checkRow("the daily note", DAILY_ROW, MAC.daily, FIVE);
  await checkMac("the daily note", DAILY_ROW, MAC.daily);
  await client.evaluate(measure(DAILY_ROW, MAC.daily));
  await shoot("badges", 'document.querySelector(".workspace-leaf.mod-active .bob-plan")');
  await shared.openNote(client, "dash.md", "live");
  await checkRow("the dash", WORK_ROW, MAC.work, FIVE);
  await checkMac("the dash", WORK_ROW, MAC.work);
  await client.evaluate(measure(WORK_ROW, MAC.work));
  await shoot("work-row", 'document.querySelector(".workspace-leaf.mod-active .dashboard-nav")');

  // REVIEW opens the heading that lists its rows, from either note.
  for (const [note, selector] of [["dash.md", WORK_ROW], [DAILY, DAILY_ROW]]) {
    await shared.openNote(client, note, "live");
    const review = `Array.from(document.querySelectorAll('.workspace-leaf.mod-active ${selector} .bob-plan-in-review')).find((el) => el.getClientRects().length)`;
    const link = await wait(`(() => { const el = ${review}; return el && [el.getAttribute("href"), el.getAttribute("aria-label")]; })()`,
      (found) => found && found[0] === "dash#PENDING Tasks", `REVIEW's link in ${note}`);
    assert.match(link[1], /Open PENDING Tasks in dash\.$/);
    await client.evaluate(`${review}.click()`);
    await wait(`(() => {
      const { file, editor } = app.workspace.activeLeaf.view;
      return file.path === "dash.md" && editor.getLine(editor.getCursor().line);
    })()`, (line) => line === "### PENDING Tasks", `REVIEW's click in ${note}`);
  }
  pass("REVIEW opens PENDING Tasks while the dash has no REVIEW Tasks");

  // A sixth badge joins the daily row while a note holds too much.
  await shared.openNote(client, DAILY, "live");
  await client.evaluate(`app.vault.create("crowd.md", ${JSON.stringify(CROWD)}).then(() => true)`);
  await checkRow("a red CROWDED", DAILY_ROW, MAC.daily, [...FIVE, "CROWDED"]);
  await shoot("badges-crowded", 'document.querySelector(".workspace-leaf.mod-active .bob-plan")');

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
