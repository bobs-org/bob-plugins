#!/usr/bin/env node
// Live Obsidian proof of the species-aware Snapshot sheet: `gs` through the
// real command id on a cardless ordinary note and on a generated track page,
// keyboard only; a refused kind's one sentence; Bob Project Tasks' closed-tasks
// door; light, dark, forced colors, and a 320 px window. Everything happens in
// a scratch vault that is its own Git root, with a real bob.
"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");
const repoRoot = path.resolve(__dirname, "..");
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const PLUGINS = ["bob-ledger-tools", "bob-articles", "bob-project-tasks"];
const COMMAND = "bob-ledger-tools:open-prose-snapshot";
const NOTE = "notes/host.md";
const TRACK = "eat/tracks/section/what.md";
const DAILY = "2026/20261215.md";
const PROJECT = "notes/plan.md";
const LAYOUT_BUDGET_MS = 50;
const NUMBERS_BUDGET_MS = 300;
// About the size of Bryan's library, so bob's history read is honest.
const LIBRARY_NOTES = 1500;
const PRINT_TIMEOUT_MS = 90_000;
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-note-snapshots-e2e.cjs [OPTIONS]",
  "",
  "Prove the Snapshot sheet on every note kind in a scratch Obsidian vault:",
  "an ordinary note, a generated album track page, a refused daily note, and",
  "a project through Bob Project Tasks. Prints real PDFs, so it needs pandoc",
  "and xelatex.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -o, --out DIRECTORY     Save screenshots here",
  "  -r, --report PATH       Write the structured JSON report here",
  "  -s, --self-test         Validate the fixtures without launching apps",
  "  -h, --help              Print this help",
  "",
  "Environment: BOB_BIN (required for a live run) is a bob with `bob snapshots`.",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (["-e", "--executable", "-o", "--out", "-r", "--report"].includes(value)) {
      const next = argv[++i];
      if (!next || next.startsWith("-")) throw new Error(`${value} requires a value`);
      if (value === "-e" || value === "--executable") args.executable = next;
      else if (value === "-o" || value === "--out") args.out = next;
      else args.report = next;
    } else if (value === "-s" || value === "--self-test") args.selfTest = true;
    else if (value === "-h" || value === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

function record(title, section, body) {
  return ["---", 'type: "[[record]]"', `title: "${title}"`, 'parent: "[[eat]]"', `section: ${section}`, "status: seed", "---", "", body, ""].join("\n");
}

function fixtureNotes() {
  return {
    "Area.md": '---\ntype: "[[area]]"\n---\n\n# Food\n\n# Tasks\n',
    [NOTE]: [
      "---", 'parent: "[[Area]]"', "created: 2026-12-01T09:00", "---", "",
      "# Host", "", "A plain note with no card, written to be kept exactly as it reads now.", "",
    ].join("\n"),
    [PROJECT]: [
      "---", 'type: "[[project]]"', 'parent: "[[Area]]"', "status: wip", "---", "",
      "# Plan", "", "# Tasks", "", "- [ ] Write the outline", "- [x] Pick the venue", "",
    ].join("\n"),
    [DAILY]: "# Tuesday\n",
    "eat.md": [
      "---", 'type: "[[album]]"', 'parent: "[[Area]]"', "title: Eat", "summary: Places and ways to eat.",
      "index_group_by: section", "record:", "  noun: zettel", "  label: Zettel", "  plural: zettels", "  fields:",
      "    section:", "      required: true", "      values:", '        what: {label: "🧱 What"}', '        how: {label: "🔧 How"}',
      "    status:", "      values:", '        seed: {label: "🌱 Seed"}', "---", "", "The album intro.", "",
    ].join("\n"),
    "eat/r1.md": record("What Full", "what", "The first record says what this album is about."),
    "eat/r2.md": record("What Row", "what", "A second record under What."),
    "eat/r3.md": record("How Card", "how", "How it works, in one card."),
    ".gitignore": [
      "/.obsidian/", "/.bob/**", "!/.bob/**/", "!/.bob/ref-sources/**/*.json", "!/.bob/ref-sources/**/*.md",
      "!/.bob/prose-snapshots/**/*.json", "!/.bob/prose-snapshots/**/*.md",
      "!/.bob/snapshots/**/*.json", "!/.bob/snapshots/**/*.md", "",
    ].join("\n"),
    ".gitattributes": ".bob/prose-snapshots/**/original.md -text\n.bob/snapshots/**/*.md -text\n",
  };
}

// Small finished references, none of them about these notes.
function libraryNotes() {
  const notes = {};
  for (let index = 1; index <= LIBRARY_NOTES; index += 1) {
    const type = ["blogs", "papers", "chat"][index % 3];
    const stem = `library_${String(index).padStart(4, "0")}`;
    notes[`ref/${type}/${stem}.md`] = [
      "---", "status: read", 'parent: "[[Area]]"', 'type: "[[ref]]"', `ref_type: ${type}`, `title: "Library note ${index}"`,
      `id: ${stem}`, `source_url: "https://example.com/library/${index}"`, `source_pdf: lib/${type}/${stem}.pdf`, "captured: 2026-11-02",
      "---", "", `# Library note ${index}`, "", "## Highlights", "", "- A short highlight.", "",
    ].join("\n");
  }
  return notes;
}

function selfTest() {
  const notes = fixtureNotes();
  assert.equal(Object.keys(libraryNotes()).length, LIBRARY_NOTES);
  assert.ok(!/^type:/m.test(notes[NOTE]), "the ordinary note has no type, so no card");
  assert.ok(notes["eat.md"].includes('type: "[[album]]"'));
  assert.ok(notes[".gitignore"].includes("!/.bob/snapshots/**/*.json"));
  assert.ok(notes[".gitattributes"].includes(".bob/snapshots/**/*.md -text"));
  for (const id of PLUGINS) assert.ok(fs.existsSync(path.join(repoRoot, "plugins", id, "main.js")), id);
  assert.throws(() => parseArgs(["--out"]), /requires a value/);
  process.stdout.write("PASS note snapshots e2e fixture\n");
}

function writeVault(vaultDir, profileDir) {
  for (const [name, text] of Object.entries({ ...libraryNotes(), ...fixtureNotes() })) shared.writeNote(vaultDir, name, text);
  const config = path.join(vaultDir, ".obsidian");
  for (const id of PLUGINS) {
    const target = path.join(config, "plugins", id);
    fs.mkdirSync(target, { recursive: true });
    for (const name of ["manifest.json", "main.js", "styles.css"]) {
      const source = path.join(repoRoot, "plugins", id, name);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, name));
    }
  }
  const json = (name, value) => fs.writeFileSync(path.join(config, name), JSON.stringify(value, null, 2));
  json("community-plugins.json", PLUGINS);
  json("app.json", { livePreview: true, showInlineTitle: false, vimMode: true, promptDelete: false });
  json("appearance.json", { cssTheme: "", theme: "moonstone" });
  shared.initScratchGit(vaultDir);
  shared.seedProfile(profileDir, fs.realpathSync(vaultDir));
}

const KEYS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  " ": { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
};

async function run(args) {
  const realBob = process.env.BOB_BIN || "";
  if (!realBob || !fs.existsSync(realBob)) throw new Error("BOB_BIN must name the bob binary to prove.");
  const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
  if (!fs.existsSync(executable)) throw new Error(`Obsidian binary not found: ${executable}`);
  const scratch = scratchLifecycle.createScratch({ prefix: "note-snapshots-e2e-" });
  const vaultDir = path.join(scratch.dir, "vault");
  const profileDir = path.join(scratch.dir, "profile");
  const binDir = path.join(scratch.dir, "bin");
  const outDir = path.resolve(args.out || path.join(scratch.dir, "shots"));
  const reportPath = path.resolve(args.report || path.join(scratch.dir, "report.json"));
  fs.mkdirSync(vaultDir, { recursive: true });
  writeVault(vaultDir, profileDir);
  fs.mkdirSync(binDir, { recursive: true });
  fs.symlinkSync(fs.realpathSync(realBob), path.join(binDir, "bob"));
  const env = {
    ...process.env, HOME: profileDir, XDG_STATE_HOME: path.join(profileDir, "state"), XDG_CACHE_HOME: path.join(profileDir, "cache"),
    BOB_DIR: fs.realpathSync(vaultDir), BOB_CONFIG_FILE: path.join(profileDir, "no-config.yml"),
    BOB_VAULT_SYNC_LOCK_FILE: path.join(profileDir, "sync.lock"), BOB_VAULT_SYNC_NOTIFY: "0", BOB_REF_JOBS_KICK: "off",
    PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`, NO_COLOR: "1", TMPDIR: "/tmp",
  };
  // `bob albums sync` writes the track pages, exactly as on Bryan's vault.
  const synced = spawnSync(realBob, ["albums", "sync"], { cwd: vaultDir, env, encoding: "utf8", timeout: 60_000 });
  if (synced.status !== 0 || !fs.existsSync(path.join(vaultDir, TRACK))) {
    throw new Error(`bob albums sync failed: ${synced.stderr || synced.stdout}`);
  }

  const report = { startedAt: new Date().toISOString(), assertions: [], screenshots: [], timings: {}, consoleExceptions: [] };
  const check = (name, ok, detail = null) => {
    report.assertions.push({ name, status: ok ? "pass" : "fail", detail });
    if (!ok) throw new Error(`${name}: ${JSON.stringify(detail).slice(0, 1500)}`);
  };
  const read = (relative) => fs.readFileSync(path.join(vaultDir, relative), "utf8");
  const keptDir = (subject) => path.join(vaultDir, ".bob", "snapshots", `${subject.replace(/\.md$/, "")}.snap`);
  const keptIds = (subject) => (fs.existsSync(keptDir(subject)) ? fs.readdirSync(keptDir(subject)).filter((name) => /^\d{4}-\d{2}-\d{2}_\d{4}--[0-9a-f]{12}$/.test(name)).sort() : []);

  let child = null;
  let client = null;
  let successful = false;
  const ledger = "app.plugins.plugins['bob-ledger-tools']";

  const attach = async (port) => {
    const target = await shared.selectTarget(port, fs.realpathSync(vaultDir), () => child && child.exitCode == null);
    client = target.client;
    client.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails || {};
      report.consoleExceptions.push(detail.exception?.description || detail.text || "");
    });
    await client.call("Runtime.enable");
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `Boolean(${ledger}?.openNoteSnapshotSheet && ${ledger}?.snapshotServiceAvailable?.() === true)`,
      Boolean, "Bob Ledger Tools with bob snapshots", 40_000);
    await shared.collapseSidebars(client);
    // The vault's vimrc maps gs to this command; the mapping itself lives there.
    await client.evaluate(`(() => {
      const Vim = window.CodeMirrorAdapter?.Vim;
      Vim.defineAction('bobSnapshot', () => app.commands.executeCommandById('${COMMAND}'));
      Vim.mapCommand('gs', 'action', 'bobSnapshot', {}, {context: 'normal'});
    })()`);
  };

  const press = async (name, modifiers = 0) => {
    const known = KEYS[name] || { key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: name };
    const { text, ...rest } = known;
    await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", modifiers, ...(text ? { text } : {}), ...rest });
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", modifiers, ...rest });
  };
  const SHIFT = 8;
  const open = async (note) => {
    await shared.waitFor(client, `Boolean(app.vault.getAbstractFileByPath(${JSON.stringify(note)}))`, Boolean, `index ${note}`);
    const opened = await shared.openNote(client, note, "live");
    check(`open-${note}`, opened.ok, opened);
  };
  const caretAt = (needle) => client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf.view.editor;
    const lines = editor.getValue().split('\\n');
    const line = Math.max(0, lines.findIndex((text) => text.includes(${JSON.stringify(needle)})));
    editor.setCursor({line, ch: 2}); editor.focus();
    return editor.getCursor();
  })()`);
  const caret = () => client.evaluate(`(() => {
    const view = app.workspace.activeLeaf.view;
    return {...view.editor.getCursor(), focused: view.contentEl.contains(document.activeElement) && view.editor.hasFocus()};
  })()`);
  const sheet = () => client.evaluate(`(() => {
    const modal = ${ledger}.proseSnapshotSheetModal;
    if (!modal?.snapshotOpen) return null;
    const e = modal.snapshotEls, text = (node) => node ? node.textContent.trim() : '';
    const row = (key, value) => key && !key.hidden ? [text(key), text(value)] : null;
    return {
      state: e.shell.dataset.state, species: e.shell.dataset.species, kicker: text(e.kicker), title: text(e.shell.querySelector('h2')),
      label: e.label.value, keeps: row(e.keepsKey, e.keeps), version: [text(e.versionKey), text(e.version)], prints: row(e.printsKey, e.prints),
      third: [text(e.thirdKey), text(e.thirdLead), text(e.thirdName)].filter(Boolean).join(' '),
      options: e.options && !e.options.hidden ? Array.from(e.options.querySelectorAll('input')).map((input) => input.dataset.snapshotOption + '=' + input.checked) : [],
      primary: text(e.primary.text), secondary: [text(e.secondary.text), e.secondary.button.disabled], notes: text(e.notes), status: text(e.status),
      focus: document.activeElement === e.label ? 'label' : document.activeElement?.dataset?.snapshotOption || document.activeElement?.className || '',
      overflow: e.shell.scrollWidth - e.shell.clientWidth,
    };
  })()`);
  const sheetReady = (label) => shared.waitFor(client, `${ledger}.proseSnapshotSheetModal?.snapshotEls?.shell?.dataset?.state || ''`,
    (state) => state && state !== "loading", label);
  const sheetClosed = (label, timeout) => shared.waitFor(client, `!${ledger}.proseSnapshotSheetModal && !document.querySelector('.bob-prose-snapshot-create')`, Boolean, label, timeout);
  const toasts = () => client.evaluate("Array.from(document.querySelectorAll('.notice')).map((node) => node.innerText.replace(/\\s+/g, ' ').trim())");
  const toast = (pattern, label, timeout) => shared.waitFor(client,
    "Array.from(document.querySelectorAll('.notice')).map((node) => node.innerText.replace(/\\s+/g, ' ').trim()).join('\\n')",
    (text) => pattern.test(text || ""), label, timeout);
  const clearToasts = () => client.evaluate("document.querySelectorAll('.notice').forEach((node) => node.remove())");
  const shots = async (name, themes = ["light", "dark"], width = 1280) => {
    for (const theme of themes) {
      await shared.setTheme(client, theme);
      report.screenshots.push(await shared.capture(client, outDir, `${name}-${theme}`, width, theme, name));
    }
    await shared.setTheme(client, "light");
  };
  const gs = async (needle) => {
    const at = await caretAt(needle);
    await press("g");
    await press("s");
    return at;
  };
  const serviceSubject = (note) => client.evaluate(`(() => { const s = ${ledger}.snapshotServiceSubject(${JSON.stringify(note)}); return s ? {versions: s.versions.length, targets: Object.keys(s.live?.targets || {})} : null; })()`);

  try {
    const port = await shared.freePort();
    child = spawn(executable, [
      "--no-sandbox", `--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*", fs.realpathSync(vaultDir),
    ], { cwd: os.tmpdir(), env, stdio: ["ignore", "ignore", "ignore"] });
    await attach(port);
    await shared.setViewport(client, 1280, 900);
    await shared.setTheme(client, "light");

    // The real command id under its new name.
    const name = await client.evaluate(`app.commands.commands['${COMMAND}']?.name || ''`);
    check("command-is-snapshot-this-note", /Snapshot this note$/.test(name), name);

    // 1. A cardless ordinary note: gs, type a label, Enter. Keyboard only.
    await open(NOTE);
    const original = read(NOTE);
    check("ordinary-note-has-no-card", !(await client.evaluate("Boolean(document.querySelector('.workspace-leaf.mod-active .bob-property-card'))")));
    const home = await gs("A plain note");
    await sheetReady("the sheet from gs on an ordinary note");
    let view = await sheet();
    check("gs-opens-the-note-sheet", view.species === "note" && /^Note/.test(view.kicker) && view.title === "📸 Snapshot · host"
      && view.focus === "label" && view.label === "", view);
    check("ordinary-rows", view.keeps?.[1] === "this note" && view.version[0] === "v1" && /^\d+ words$/.test(view.version[1])
      && view.third === "Task goes to Area" && view.prints === null && view.options.length === 0
      && /Keeps the exact text/.test(view.notes), view);
    await shots("note-first");
    await client.call("Input.insertText", { text: "first " });
    for (const letter of "quick") await press(letter);
    view = await sheet();
    check("q-types-in-the-label", view?.label === "first quick", view);
    await clearToasts();
    const asked = Date.now();
    await press("Enter");
    await sheetClosed("the sheet closes once the note is kept");
    report.timings.noteSheetClosedMs = Date.now() - asked;
    check("kept-toast", (await toasts()).some((text) => text === "v1 kept"), await toasts());
    const back = await caret();
    check("focus-returns-to-the-same-caret", back.focused && back.line === home.line && back.ch === home.ch, { home, back });
    await toast(/v1 ready to read/, "the note's reading copy", PRINT_TIMEOUT_MS);
    const [noteId] = keptIds(NOTE);
    check("the-note-is-kept-write-once", Boolean(noteId) && fs.readFileSync(path.join(keptDir(NOTE), noteId, "files", NOTE), "utf8") === original, keptIds(NOTE));
    check("the-label-is-kept", JSON.parse(fs.readFileSync(path.join(keptDir(NOTE), noteId, "snapshot.json"), "utf8")).label === "first quick");

    // 2. A generated track page keeps the whole album. Tab to an option,
    //    Space toggles it, and Shift+Enter keeps Markdown only.
    await open(TRACK);
    await gs("Every zettel");
    await sheetReady("the sheet from gs on a track page");
    view = await sheet();
    check("track-sheet", view.species === "track" && /^Track/.test(view.kicker) && /Eat$/.test(view.kicker)
      && view.keeps?.[1] === "the whole album · 3 records" && view.prints?.[1] === "🧱 What"
      && view.options.join() === "showHidden=false" && view.version[0] === "v1", view);
    await shots("track-first");
    await press("Tab");
    view = await sheet();
    check("tab-reaches-the-option", view.focus === "showHidden", view);
    await press(" ");
    await sheetReady("the preview after an option");
    view = await sheet();
    check("space-toggles-the-option", view.options.join() === "showHidden=true", view);
    await clearToasts();
    await press("Enter", SHIFT);
    await toast(/v1 kept/, "the album is kept");
    await sheetClosed("the sheet after Markdown only");
    check("the-album-is-the-subject", keptIds("eat.md").length === 1 && keptIds(TRACK).length === 0, { album: keptIds("eat.md"), track: keptIds(TRACK) });
    const albumFiles = path.join(keptDir("eat.md"), keptIds("eat.md")[0], "files");
    check("every-record-is-kept", ["eat.md", "eat/r1.md", "eat/r2.md", "eat/r3.md"].every((file) => fs.existsSync(path.join(albumFiles, file)))
      && !fs.existsSync(path.join(albumFiles, TRACK)), fs.readdirSync(albumFiles));

    // 3. Unchanged: print the kept version for this page.
    await gs("Every zettel");
    await sheetReady("the unchanged track sheet");
    view = await sheet();
    check("unchanged-offers-the-page-print", view.state === "unchanged" && view.primary === "Create reading task for v1 · 🧱 What"
      && view.secondary[1] === true, view);
    await clearToasts();
    await press("Enter");
    await sheetClosed("printing the kept page");
    await toast(/v1 ready to read/, "the track's reading copy", PRINT_TIMEOUT_MS);
    await shared.waitFor(client, `(${ledger}.snapshotServiceSubject('${TRACK}')?.live?.targets || {})['eat/tracks/section/what']?.unchangedSince || ''`,
      Boolean, "the list knows What was printed", 20_000);

    // 4. An unrelated record changes: a new album version, but What is unchanged.
    fs.writeFileSync(path.join(vaultDir, "eat/r3.md"), record("How Card", "how", "How it works, in one card, edited."));
    await shared.waitFor(client, "app.vault.adapter.read('eat/r3.md').then((text) => text.includes('edited'))", Boolean, "the record edit lands");
    await gs("Every zettel");
    await sheetReady("the sheet after a sibling edit");
    view = await sheet();
    check("a-sibling-edit-keeps-what-unchanged", view.version[0] === "v2" && /^1 edited since v1/.test(view.version[1])
      && /^🧱 What · (unchanged since v1|already printed from v1)$/.test(view.prints?.[1] || "")
      && view.primary === "Keep v2 · 🧱 What is already printed from v1", view);
    await shots("track-sibling-edit");

    // 5. Light, dark, forced colors, and 320 px, on the same sheet.
    await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [{ name: "forced-colors", value: "active" }] });
    report.screenshots.push(await shared.capture(client, outDir, "track-forced-colors", 1280, "light", "forced-colors"));
    check("forced-colors-active", await client.evaluate("matchMedia('(forced-colors: active)').matches"));
    await client.call("Emulation.setEmulatedMedia", { media: "screen", features: [] });
    await shared.setViewport(client, 320, 720);
    await shared.sleep(200);
    view = await sheet();
    check("fits-320-px", view && view.overflow <= 1, view);
    await shots("track-320", ["light", "dark"], 320);
    await shared.setViewport(client, 1280, 900);
    await press("Escape");
    await sheetClosed("Esc closes the sheet");

    // 6. A refused kind: bob's one sentence, never a modal.
    await open(DAILY);
    await clearToasts();
    await gs("Tuesday");
    await toast(/is a daily note\. Daily and period notes are already dated records; vault Git keeps their history\./, "bob's teaching sentence");
    check("no-sheet-for-a-refused-kind", !(await client.evaluate(`Boolean(${ledger}.proseSnapshotSheetModal || document.querySelector('.bob-prose-snapshot-create'))`)));

    // 7. Bob Project Tasks' closed-tasks command opens the sheet with -C set.
    await open(PROJECT);
    await client.evaluate("app.commands.executeCommandById('bob-project-tasks:snapshot-note-to-highlights-with-closed-tasks')");
    await sheetReady("the sheet from the closed-tasks command");
    view = await sheet();
    check("closed-tasks-preset", view.species === "project" && view.options.join() === "closed=true"
      && / open tasks?$/.test(view.version[1]), view);
    await shots("project-closed", ["light"]);
    await press("Escape");
    await sheetClosed("Esc closes the project sheet");

    // 8. Opening speed on the ordinary note, from the call to a painted sheet
    //    and to its numbers.
    await open(NOTE);
    const opens = await client.evaluate(`(async () => {
      const plugin = ${ledger}, frame = () => new Promise((resolve) => requestAnimationFrame(resolve)), rows = [];
      for (let i = 0; i < 12; i += 1) {
        const start = performance.now();
        await plugin.openNoteSnapshotSheet({path: '${NOTE}'});
        const modal = plugin.proseSnapshotSheetModal;
        await frame();
        const layout = performance.now() - start;
        while (modal.snapshotEls.shell.dataset.state === 'loading') await frame();
        rows.push({layout, numbers: performance.now() - start});
        modal.close();
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      return rows;
    })()`, 60_000);
    const worst = (key) => Math.round(Math.max(...opens.slice(1).map((row) => row[key])));
    report.timings.sheetLayoutMs = worst("layout");
    report.timings.sheetNumbersMs = worst("numbers");
    check("layout-in-the-next-frame", report.timings.sheetLayoutMs <= LAYOUT_BUDGET_MS, opens);
    check("numbers-within-budget", report.timings.sheetNumbersMs <= NUMBERS_BUDGET_MS, opens);
    report.service = { note: await serviceSubject(NOTE), album: await serviceSubject(TRACK) };

    check("note-bytes-untouched", read(NOTE) === original);
    check("no-console-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    successful = true;
  } catch (error) {
    report.error = error?.stack || String(error);
    if (client && !client.closed) {
      try { report.screenshots.push(await shared.capture(client, outDir, "failure", 1280, "light", "failure")); } catch (_) {}
      try { report.failureState = { sheet: await sheet(), toasts: await toasts() }; } catch (_) {}
    }
  } finally {
    if (client) client.close();
    if (child && child.exitCode == null) {
      child.kill("SIGTERM");
      await shared.sleep(250);
      if (child.exitCode == null) child.kill("SIGKILL");
    }
    report.finishedAt = new Date().toISOString();
    report.pass = successful;
    report.bob = spawnSync(realBob, ["--version"], { encoding: "utf8" }).stdout.trim();
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    scratchLifecycle.finishScratch(scratch, { success: successful });
  }
  const passed = report.assertions.filter((row) => row.status === "pass").length;
  process.stdout.write(`${successful ? "PASS" : "FAIL"} note snapshots live e2e: ${passed}/${report.assertions.length} checks ${JSON.stringify(report.timings)}\n`);
  if (!successful) {
    process.stderr.write(`${report.error}\n`);
    process.exitCode = 1;
  }
}

async function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (error) {
    process.stderr.write(`${error.message}\n${HELP}\n`);
    process.exitCode = 2;
    return;
  }
  if (args.help) process.stdout.write(`${HELP}\n`);
  else if (args.selfTest) selfTest();
  else await run(args);
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = { fixtureNotes, parseArgs, selfTest };
