#!/usr/bin/env node
// Live Obsidian proof of prose snapshots: the sheet and its doors, both
// outcomes, a failed render and Retry, a reload mid-render, the cabinet, and
// the version sheet. Everything happens in a scratch vault with a real bob.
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
const NOTE = "post.md";
const TITLE = "Why I Built It";
const LAYOUT_BUDGET_MS = 50;
const NUMBERS_BUDGET_MS = 300;
// About the size of Bryan's library. On a near-empty vault the numbers are fast
// however much of the library bob reads, so the budget would prove nothing.
const LIBRARY_NOTES = 1500;
const PRINT_TIMEOUT_MS = 90_000;
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-prose-snapshots-e2e.cjs [OPTIONS]",
  "",
  "Prove the Snapshot sheet, the Snapshots cabinet and the version sheet in a",
  "scratch Obsidian vault. Prints real PDFs, so it needs pandoc and xelatex.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -o, --out DIRECTORY     Save light and dark PNG screenshots here",
  "  -r, --report PATH       Write the structured JSON report here",
  "  -s, --self-test         Validate the fixtures without launching apps",
  "  -h, --help              Print this help",
  "",
  "Environment: BOB_BIN (required for a live run) is the bob binary to prove.",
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

function fixtureNotes() {
  return {
    "type.md": "# Type\n",
    "body.md": '---\ntype: "[[area]]"\nparent: "[[type]]"\n---\n\n# Body\n\n# Tasks\n',
    "blog.md": '---\ntype: "[[area]]"\nparent: "[[body]]"\n---\n\n# Blog\n\n# Tasks\n',
    "draft.md": '---\ntype: "[[project]]"\nparent: "[[blog]]"\nstatus: wip\n---\n\n# Draft\n\n# Tasks\n',
    [NOTE]: [
      "---",
      'type: "[[prose]]"',
      'parent: "[[blog]]"',
      `title: "${TITLE}"`,
      "summary: The scratch post.",
      "created: 2026-12-01T00:00:00-05:00",
      "---",
      "",
      "It started small, with one script and a folder of notes.",
      "",
      "## 1. Intro",
      "",
      "Opening prose stays where it is. Agents share a folder they can search.",
      "",
      "## 2. Memory",
      "",
      "The last section never changes in this proof.",
      "",
    ].join("\n"),
    ".gitignore": [
      "/.obsidian/", "/.bob/**", "!/.bob/**/", "!/.bob/ref-sources/**/*.json", "!/.bob/ref-sources/**/*.md",
      "!/.bob/prose-snapshots/**/*.json", "!/.bob/prose-snapshots/**/*.md", "",
    ].join("\n"),
    ".gitattributes": ".bob/prose-snapshots/**/original.md -text\n",
  };
}

// Small finished references, none of them about the post.
function libraryNotes() {
  const notes = {};
  for (let index = 1; index <= LIBRARY_NOTES; index += 1) {
    const type = ["blogs", "papers", "chat"][index % 3];
    const stem = `library_${String(index).padStart(4, "0")}`;
    notes[`ref/${type}/${stem}.md`] = [
      "---",
      "status: read",
      'parent: "[[blog]]"',
      'type: "[[ref]]"',
      `ref_type: ${type}`,
      `title: "Library note ${index}"`,
      `id: ${stem}`,
      `source_url: "https://example.com/library/${index}"`,
      `source_pdf: lib/${type}/${stem}.pdf`,
      "captured: 2026-11-02",
      "---",
      "",
      `# Library note ${index}`,
      "",
      "## Highlights",
      "",
      "- A short highlight.",
      "",
    ].join("\n");
  }
  return notes;
}

function selfTest() {
  const notes = fixtureNotes();
  const library = Object.entries(libraryNotes());
  assert.equal(library.length, LIBRARY_NOTES);
  assert.ok(library.every(([name, text]) => name.startsWith("ref/") && text.includes('type: "[[ref]]"') && !text.includes("source_note")));
  assert.ok(notes[NOTE].includes('type: "[[prose]]"'));
  assert.ok(notes[".gitattributes"].includes("original.md -text"));
  for (const id of PLUGINS) assert.ok(fs.existsSync(path.join(repoRoot, "plugins", id, "main.js")), id);
  assert.throws(() => parseArgs(["--out"]), /requires a value/);
  process.stdout.write("PASS prose snapshots e2e fixture\n");
}

// The plugins find `bob` on PATH. This one can break printing on demand, and
// hands stderr straight through, so the early `version_kept` line stays early.
function writeBob(binDir, realBob, flag) {
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, "bob"), [
    "#!/bin/sh",
    `[ -e '${flag}' ] && export BOB_XELATEX_COMMAND=/nonexistent/xelatex`,
    `exec '${realBob}' "$@"`,
    "",
  ].join("\n"), { mode: 0o755 });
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
  "[": { key: "[", code: "BracketLeft", windowsVirtualKeyCode: 219, text: "[" },
  "]": { key: "]", code: "BracketRight", windowsVirtualKeyCode: 221, text: "]" },
};

async function run(args) {
  const realBob = process.env.BOB_BIN || "";
  if (!realBob || !fs.existsSync(realBob)) throw new Error("BOB_BIN must name the bob binary to prove.");
  const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
  if (!fs.existsSync(executable)) throw new Error(`Obsidian binary not found: ${executable}`);
  const scratch = scratchLifecycle.createScratch({ prefix: "prose-snapshots-e2e-" });
  const vaultDir = path.join(scratch.dir, "vault");
  const profileDir = path.join(scratch.dir, "profile");
  const binDir = path.join(scratch.dir, "bin");
  const brokenFlag = path.join(scratch.dir, "printing-is-broken");
  const outDir = path.resolve(args.out || path.join(scratch.dir, "shots"));
  const reportPath = path.resolve(args.report || path.join(scratch.dir, "report.json"));
  fs.mkdirSync(vaultDir, { recursive: true });
  writeVault(vaultDir, profileDir);
  writeBob(binDir, fs.realpathSync(realBob), brokenFlag);

  const report = { startedAt: new Date().toISOString(), assertions: [], screenshots: [], timings: {}, consoleExceptions: [] };
  const check = (name, ok, detail = null) => {
    report.assertions.push({ name, status: ok ? "pass" : "fail", detail });
    if (!ok) throw new Error(`${name}: ${JSON.stringify(detail).slice(0, 1500)}`);
  };
  const noteFile = path.join(vaultDir, NOTE);
  const noteText = () => fs.readFileSync(noteFile, "utf8");
  const versionsDir = path.join(vaultDir, ".bob", "prose-snapshots", "post");
  const keptText = (id) => fs.readFileSync(path.join(versionsDir, id, "original.md"), "utf8");

  let child = null;
  let client = null;
  let successful = false;
  const ledger = "app.plugins.plugins['bob-ledger-tools']";
  const prose = "app.plugins.plugins['bob-articles'].api.prose";

  const attach = async (port) => {
    const target = await shared.selectTarget(port, fs.realpathSync(vaultDir), () => child && child.exitCode == null);
    client = target.client;
    client.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails || {};
      report.consoleExceptions.push(detail.exception?.description || detail.text || "");
    });
    await client.call("Runtime.enable");
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `Boolean(${ledger}?.openProseSnapshotSheet && app.plugins.plugins['bob-articles']?.api?.prose?.snapshotWrite)`,
      Boolean, "Bob plugins");
    await shared.collapseSidebars(client);
    // The vault's vimrc maps gs to this command; the mapping itself lives there.
    await client.evaluate(`(() => {
      const Vim = window.CodeMirrorAdapter?.Vim;
      Vim.defineAction('bobSnapshot', () => app.commands.executeCommandById('bob-ledger-tools:open-prose-snapshot'));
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

  // After a reload Obsidian may not have indexed the vault yet, and a reading
  // copy opened a moment ago can still take the leaf back. Wait for the file,
  // then make sure the post is what the active leaf shows.
  const openPost = async () => {
    await shared.waitFor(client, `Boolean(app.vault.getAbstractFileByPath('${NOTE}'))`, Boolean, "post.md indexed", 30_000);
    let opened = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      opened = await shared.openNote(client, NOTE, "live");
      await shared.sleep(250);
      opened.active = await client.evaluate("app.workspace.getActiveFile()?.path || ''");
      if (opened.ok && opened.path === NOTE && opened.active === NOTE) break;
    }
    check("open-post", opened.ok && opened.path === NOTE && opened.active === NOTE, opened);
    await shared.waitFor(client, `${prose}.snapshot('${NOTE}')?.status`, (status) => status === "ready", "Bob Prose plan");
  };
  const caretAt = (needle) => client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf.view.editor;
    const lines = editor.getValue().split('\\n');
    const line = lines.findIndex((text) => text.includes(${JSON.stringify(needle)}));
    editor.setCursor({line, ch: 3}); editor.focus();
    return editor.getCursor();
  })()`);
  const caret = () => client.evaluate(`(() => {
    const view = app.workspace.activeLeaf.view;
    return {...view.editor.getCursor(), focused: view.contentEl.contains(document.activeElement) && view.editor.hasFocus()};
  })()`);
  const edit = async (from, to) => {
    await client.evaluate(`(() => {
      const editor = app.workspace.activeLeaf.view.editor;
      const at = editor.getValue().indexOf(${JSON.stringify(from)});
      if (at < 0) throw new Error('no text to edit');
      editor.replaceRange(${JSON.stringify(to)}, editor.offsetToPos(at), editor.offsetToPos(at + ${from.length}));
    })()`);
  };
  const sheet = () => client.evaluate(`(() => {
    const modal = ${ledger}.proseSnapshotSheetModal;
    if (!modal?.snapshotOpen) return null;
    const e = modal.snapshotEls, text = (node) => node.textContent.trim();
    return {
      state: e.shell.dataset.state, title: text(e.shell.querySelector('h2')), label: e.label.value,
      labelLocked: e.label.disabled, version: [text(e.versionKey), text(e.version)],
      third: [text(e.thirdKey), text(e.thirdLead), text(e.thirdName)].filter(Boolean).join(' '),
      primary: [text(e.primary.text), e.primary.button.disabled], secondary: [text(e.secondary.text), e.secondary.button.disabled, text(e.secondary.dek)],
      notes: text(e.notes), status: text(e.status),
      focus: document.activeElement === e.label ? 'label' : document.activeElement === e.primary.button ? 'primary' : document.activeElement?.className || '',
    };
  })()`);
  const sheetReady = (label) => shared.waitFor(client, `${ledger}.proseSnapshotSheetModal?.snapshotEls?.shell?.dataset?.state || ''`,
    (state) => state && state !== "loading", label);
  const sheetClosed = (label, timeout) => shared.waitFor(client, `!${ledger}.proseSnapshotSheetModal && !document.querySelector('.bob-prose-snapshot-create')`, Boolean, label, timeout);
  const toasts = () => client.evaluate("Array.from(document.querySelectorAll('.notice')).map((node) => node.innerText.replace(/\\s+/g, ' ').trim())");
  const toast = (pattern, label, timeout) => shared.waitFor(client,
    "Array.from(document.querySelectorAll('.notice')).map((node) => node.innerText.replace(/\\s+/g, ' ').trim()).join('\\n')",
    (text) => pattern.test(text || ""), label, timeout);
  const clickText = (selector, text) => client.evaluate(`(() => {
    const node = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((item) => item.textContent.trim() === ${JSON.stringify(text)} && item.getClientRects().length);
    node?.click(); return Boolean(node);
  })()`);
  const history = () => client.evaluate(`(${prose}.snapshot('${NOTE}')?.snapshots?.versions || []).map((version) => ({...version}))`);
  const cabinetRows = () => client.evaluate(`Array.from(document.querySelectorAll('.workspace-leaf.mod-active [data-snapshot-row]')).map((row) => ({
    id: row.dataset.snapshotRow, chip: row.querySelector('[data-snapshot-chip]').textContent.trim(),
    text: row.querySelector('.bob-prose-snapshot-row-main').innerText.replace(/\\s+/g, ' ').trim(),
    action: row.querySelector('[data-snapshot-action]')?.textContent.trim() || '',
  }))`);
  const chipIs = (ordinal, pattern, label, timeout) => shared.waitFor(client,
    `Array.from(document.querySelectorAll('.workspace-leaf.mod-active [data-snapshot-row]')).map((row) => row.querySelector('.bob-prose-snapshot-row-version').textContent + '=' + row.querySelector('[data-snapshot-chip]').textContent.trim()).join('|')`,
    (text) => new RegExp(`(^|\\|)v${ordinal}=${pattern}(\\||$)`).test(text || ""), label, timeout);
  const openCabinet = async () => {
    await shared.waitFor(client, `(() => {
      const root = document.querySelector('.workspace-leaf.mod-active');
      if (root.querySelector('.bob-prose-snapshots-body')?.getClientRects().length) return true;
      const header = Array.from(root.querySelectorAll('button, [role="button"], summary')).find((node) => /Snapshots/.test(node.textContent) && node.getClientRects().length);
      header?.click();
      return false;
    })()`, Boolean, "open Snapshots cabinet", 15_000);
  };
  const shots = async (name) => {
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      report.screenshots.push(await shared.capture(client, outDir, `${name}-${theme}`, 1280, theme, name));
    }
    await shared.setTheme(client, "light");
  };
  // Nothing but Bryan's own typing may change the note. `typed` is what he left.
  const noteIs = async (typed, name) => {
    const buffer = await client.evaluate("app.workspace.activeLeaf.view.editor.getValue()");
    check(name, buffer === typed && noteText() === typed, { buffer: buffer === typed, disk: noteText() === typed });
  };

  try {
    const port = await shared.freePort();
    child = spawn(executable, [
      "--no-sandbox", `--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`,
      "--remote-allow-origins=http://127.0.0.1/*", fs.realpathSync(vaultDir),
    ], {
      cwd: os.tmpdir(),
      env: {
        ...process.env, HOME: profileDir, XDG_STATE_HOME: path.join(profileDir, "state"), XDG_CACHE_HOME: path.join(profileDir, "cache"),
        BOB_DIR: fs.realpathSync(vaultDir), BOB_CONFIG_FILE: path.join(profileDir, "no-config.yml"),
        BOB_VAULT_SYNC_LOCK_FILE: path.join(profileDir, "sync.lock"), BOB_VAULT_SYNC_NOTIFY: "0", BOB_REF_JOBS_KICK: "off",
        PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`, NO_COLOR: "1",
        // Electron's socket path has a length limit the scratch root can exceed.
        TMPDIR: "/tmp",
      },
      stdio: ["ignore", "ignore", "ignore"],
    });
    await attach(port);
    await shared.setViewport(client, 1280, 900);
    await shared.setTheme(client, "light");
    await openPost();
    const original = noteText();
    check("no-cabinet-before-the-first-version", !(await client.evaluate("/Snapshots/.test(document.querySelector('.workspace-leaf.mod-active')?.innerText || '')")));

    // 1. `gs` from Vim: the sheet paints at once and no key leaks into it.
    const home = await caretAt("Opening prose stays");
    await press("g");
    await press("s");
    await sheetReady("the sheet from gs");
    let view = await sheet();
    check("gs-opens-a-focused-empty-sheet", view.focus === "label" && view.label === "" && view.title === `📸 Snapshot · ${TITLE}`, view);
    check("first-version-is-named", view.version[0] === "v1" && /^\d+ words$/.test(view.version[1]) && view.third === "Task goes to blog", view);
    await shots("sheet-first");
    await client.call("Input.insertText", { text: "before the " });
    for (const letter of "quick") await press(letter);
    view = await sheet();
    check("q-types-in-the-label", view?.label === "before the quick", view);

    // `change` chooses a home for this snapshot and moves nothing.
    await clickText(".bob-prose-snapshot-create-change", "change");
    await shared.waitFor(client, "Array.from(document.querySelectorAll('.bob-ref-reparent-row')).map((row) => row.textContent).join('|')", (text) => /draft/i.test(text || ""), "home picker rows");
    await shots("sheet-home-picker");
    await client.call("Input.insertText", { text: "draft" });
    await shared.sleep(150);
    await press("Enter");
    await shared.waitFor(client, `${ledger}.proseSnapshotSheetModal?.snapshotEls?.thirdName?.textContent`, (text) => text === "draft", "the chosen home");
    view = await sheet();
    check("the-label-survives-the-picker", view.label === "before the quick", view);
    await client.evaluate(`${ledger}.proseSnapshotSheetModal.snapshotEls.label.focus()`);

    // 2. Enter keeps, then prints. Typing during the render changes neither.
    const asked = Date.now();
    await press("Enter");
    await sheetClosed("the sheet closes once the text is kept");
    report.timings.sheetClosedMs = Date.now() - asked;
    check("kept-toast", (await toasts()).some((text) => text === "v1 kept"), await toasts());
    check("printing-is-still-running", (await client.evaluate(`${prose}.snapshotPrinting('${NOTE}').length`)) === 1);
    const back = await caret();
    check("focus-returns-to-the-same-caret", back.focused && back.line === home.line && back.ch === home.ch, { home, back });
    await openCabinet();
    await chipIs(1, "printing…", "the printing chip");
    await shots("cabinet-printing");
    await edit("a folder they can search", "a glossary they can query");
    await toast(/v1 ready to read/, "the reading copy", PRINT_TIMEOUT_MS);
    await shots("toast-ready");
    const [first] = await history();
    check("the-kept-text-is-the-text-at-the-gesture", keptText(first.id) === original, first);
    const firstRef = "ref/notes/" + fs.readdirSync(path.join(vaultDir, "ref/notes"))[0];
    const sourceOf = (ref) => fs.readFileSync(path.join(vaultDir, /^source_markdown: (.+)$/m.exec(fs.readFileSync(path.join(vaultDir, ref), "utf8"))[1]), "utf8");
    check("the-pdf-prints-the-kept-text", sourceOf(firstRef).includes("a folder they can search") && !sourceOf(firstRef).includes("glossary"));
    check("the-task-went-to-the-chosen-home", /post_\d+/.test(fs.readFileSync(path.join(vaultDir, "draft.md"), "utf8")));
    check("open-button", await clickText(".notice button", "Open"));
    await shared.waitFor(client, "app.workspace.getActiveFile()?.path", (active) => active === firstRef, "Open shows the reading copy");
    await openPost();
    let typed = original.replace("a folder they can search", "a glossary they can query");
    await openCabinet();
    await chipIs(1, "○ to read", "the live reading chip");

    // 3. The command, then Markdown only from the label field.
    await client.evaluate("app.commands.executeCommandById('bob-ledger-tools:open-prose-snapshot')");
    await sheetReady("the sheet from the palette command");
    view = await sheet();
    check("the-difference-is-named", view.version[0] === "v2" && /than v1|edited since v1/.test(view.version[1]), view);
    check("an-unread-copy-gets-one-line", view.notes === "v1's reading copy is still unread.", view);
    await shots("sheet-changed");
    await press("Enter", SHIFT);
    await toast(/v2 kept/, "Markdown only");
    await sheetClosed("the sheet after Markdown only");
    await chipIs(2, "md only", "the md only chip");
    await noteIs(typed, "note-bytes-after-markdown-only");

    // 4. Unchanged text, from the cabinet's own button.
    check("cabinet-button", await clickText(".bob-prose-snapshot-add", "＋ Snapshot"));
    await sheetReady("the sheet from the cabinet");
    view = await sheet();
    check("unchanged-text-offers-the-kept-version", view.state === "unchanged" && /^Unchanged since v2, /.test(view.version[1])
      && view.primary[0] === "Create reading task for v2" && view.secondary[1] === true && view.secondary[2] === "Nothing new to keep"
      && view.labelLocked && view.focus === "primary", view);
    await shots("sheet-unchanged");
    await press("Enter", SHIFT);
    check("nothing-new-to-keep", (await history()).length === 2 && Boolean(await sheet()));
    await press("q");
    await sheetClosed("q closes the sheet");

    // 5. A failed render keeps the text. Retry prints it, not the newer words.
    fs.writeFileSync(brokenFlag, "");
    await edit("with one script", "with two scripts");
    typed = typed.replace("with one script", "with two scripts");
    const third = typed;
    await client.evaluate("app.commands.executeCommandById('bob-ledger-tools:edit-note-properties')");
    await shared.waitFor(client, "Array.from(document.querySelectorAll('[data-entry-id], .modal button, .modal [role=\"option\"], .modal [role=\"row\"]')).some((node) => /Snapshot/.test(node.textContent))", Boolean, "the = editor's Snapshot row");
    await shots("editor-row");
    await client.evaluate(`(() => {
      const modal = document.querySelector('.modal-container:last-of-type .modal') || document.querySelector('.modal');
      const row = Array.from(modal.querySelectorAll('*')).filter((node) => /^Snapshot/.test(node.textContent.trim()) && node.getClientRects().length).pop();
      (row.closest('button, [role="option"], [role="row"], [tabindex], li') || row).click();
    })()`);
    await shared.sleep(150);
    if (!(await sheet())) await press("Enter");
    await sheetReady("the sheet from the = row");
    await client.evaluate(`${ledger}.proseSnapshotSheetModal.snapshotEls.label.focus()`);
    await press("Enter");
    await toast(/v3 kept · reading copy failed/, "the failure toast");
    await shots("toast-failed");
    await chipIs(3, "no reading copy", "the no-reading-copy chip");
    await noteIs(typed, "note-bytes-after-a-failed-render");
    fs.rmSync(brokenFlag);
    await edit("with two scripts", "with three scripts");
    typed = typed.replace("with two scripts", "with three scripts");
    check("retry-button", await clickText(".notice button", "Retry"));
    await chipIs(3, "printing…", "Retry is printing");
    await toast(/v3 ready to read/, "Retry prints the kept text", PRINT_TIMEOUT_MS);
    await chipIs(3, "○ to read", "v3's live chip");
    const thirdRow = (await history()).find((version) => version.ordinal === 3);
    const thirdRef = thirdRow.readings[0].path;
    check("retry-printed-the-kept-text", keptText(thirdRow.id) === third && sourceOf(thirdRef).includes("with two scripts"), thirdRow);
    await client.evaluate("app.workspace.activeLeaf.view.save()");
    await noteIs(typed, "note-bytes-after-retry");
    await shots("cabinet-history");

    // 6. Obsidian reloads mid-render. The history tells the truth afterwards.
    await caretAt("Opening prose stays");
    await press("g");
    await press("s");
    await sheetReady("the sheet before the reload");
    await press("Enter");
    await sheetClosed("v4 kept before the reload");
    await client.call("Page.reload").catch(() => {});
    client.close();
    await shared.sleep(1500);
    await attach(port);
    await openPost();
    await openCabinet();
    await chipIs(4, "○ to read", "v4 finishes without the app that asked", PRINT_TIMEOUT_MS);
    await noteIs(typed, "note-bytes-after-the-reload");

    // 7. The reroute from the old command.
    await client.evaluate("app.commands.executeCommandById('bob-project-tasks:snapshot-note-to-highlights')");
    await sheetReady("the sheet from the old snapshot command");
    view = await sheet();
    check("a-copied-version-offers-another-print", view.primary[0] === "Print v4 again" && /^Copy already made/.test(view.third), view);
    await press("Escape");
    await sheetClosed("Esc closes the sheet");

    // 8. The version sheet, by keyboard.
    await edit("The last section never changes in this proof.", "The last section never changes in this proof, except now.\n\n## 3. After\n\nA whole new part arrived.");
    await client.evaluate("document.querySelector('.workspace-leaf.mod-active [data-snapshot-row]:last-child .bob-prose-snapshot-row-main').click()");
    const body = () => client.evaluate("document.querySelector('.bob-prose-snapshot-sheet-body')?.innerText || ''");
    const bodyHas = (pattern, label) => shared.waitFor(client, "document.querySelector('.bob-prose-snapshot-sheet-body')?.innerText || ''", (text) => pattern.test(text || ""), label);
    await bodyHas(/a folder they can search/, "v1's full text");
    const sheetFocus = await client.evaluate("document.activeElement?.className || ''");
    check("the-version-sheet-takes-focus", sheetFocus.includes("bob-prose-snapshot-sheet-content"), sheetFocus);
    check("no-raw-frontmatter", !/type:|parent:/.test(await body()), await body());
    await shots("version-full");
    await press("Tab");
    await bodyHas(/A whole new part arrived/, "Changes since v1, unsaved words included");
    const since = await body();
    check("changes-since-groups-by-section", /^Opening[\s\S]*three[\s\S]*## 1\. Intro[\s\S]*glossary[\s\S]*## 3\. After[\s\S]*added/.test(since) && /\+\d+\s+−\d+/.test(since), since);
    await shots("version-since");
    await press("Tab");
    await shared.waitFor(client, "document.querySelector('.bob-prose-snapshot-sheet')?.innerText || ''", (text) => /This is the first version\./.test(text || ""), "v1 has nothing before it");
    await press("]");
    await bodyHas(/glossary/, "Changes in v2 after one step");
    await shots("version-in");
    await press("[");
    await press("q");
    await shared.waitFor(client, "!document.querySelector('.bob-prose-snapshot-sheet')", Boolean, "q closes the version sheet");
    await shared.setTheme(client, "light");

    // 9. Opening speed, from the command to a painted sheet and to its numbers.
    const opens = await client.evaluate(`(async () => {
      const plugin = ${ledger}, frame = () => new Promise((resolve) => requestAnimationFrame(resolve)), rows = [];
      for (let i = 0; i < 12; i += 1) {
        const start = performance.now();
        await plugin.openProseSnapshotSheet({path: '${NOTE}'});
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

    check("no-console-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    successful = true;
  } catch (error) {
    report.error = error?.stack || String(error);
    if (client && !client.closed) {
      try { report.screenshots.push(await shared.capture(client, outDir, "failure", 1280, "light", "failure")); } catch (_) {}
      try { report.failureState = { sheet: await sheet(), toasts: await toasts(), rows: await cabinetRows(), history: await history() }; } catch (_) {}
      try {
        report.failureState.open = await client.evaluate(`({
          versionSheet: document.querySelector('.bob-prose-snapshot-sheet')?.innerText ?? null,
          modals: Array.from(document.querySelectorAll('.modal')).map((node) => node.innerText.slice(0, 400)),
          rowsInDocument: document.querySelectorAll('[data-snapshot-row]').length, focus: document.activeElement?.className || '',
        })`);
      } catch (_) {}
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
  process.stdout.write(`${successful ? "PASS" : "FAIL"} prose snapshots live e2e: ${passed}/${report.assertions.length} checks ${JSON.stringify(report.timings)}\n`);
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
