#!/usr/bin/env node
// Live Obsidian proof of the prose-album Beats sheet arrangement controls.
// Every write goes through the scratch vault and the supplied current bob binary.
"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");
const repoRoot = path.resolve(__dirname, "..");
const FIXTURE_TODAY = "2026-12-14";
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-beats-e2e.cjs [OPTIONS]",
  "",
  "Run guarded arrangement, placement, cut, undo, and cue workflows in a scratch Obsidian vault.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -o, --out DIRECTORY    Save light and dark PNG screenshots here",
  "  -r, --report PATH      Write the structured JSON report here",
  "  -s, --self-test        Validate fixture definitions without launching apps",
  "  -h, --help             Print this help",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (["-e", "--executable", "-o", "--out", "-r", "--report"].includes(value)) {
      const next = argv[++i];
      if (!next || next.startsWith("-")) throw new Error(value + " requires a value");
      if (value === "-e" || value === "--executable") args.executable = next;
      else if (value === "-o" || value === "--out") args.out = next;
      else args.report = next;
    } else if (value === "-s" || value === "--self-test") args.selfTest = true;
    else if (value === "-h" || value === "--help") args.help = true;
    else throw new Error("Unknown argument: " + value);
  }
  return args;
}

function fail(message) { throw new Error(message); }

function fixtureNotes() {
  const album = [
    "---",
    'type: "[[album]]"',
    'parent: "[[blog]]"',
    "title: Beats",
    "summary: Scratch prose beats.",
    "tracks: false",
    "prose:",
    '  note: "[[post]]"',
    "record:",
    "  noun: zettel",
    "  fields:",
    "    status:",
    "      required: true",
    "      values: {seed: Seed, to_write: To write, placed: Placed, later: Later, cut: Cut}",
    "    claim: {required: true}",
    "    section:",
    // Block style, as live albums write it: Align's Undo restores these bytes
    // exactly. An inline map is reshaped by choice.add and not restored by its
    // inverse (bob-cli-y0).
    "      values:",
    "        intro: Intro",
    "        memory: Memory",
    "        runs: Runs",
    "    role: {values: {anchor: Anchor, fold: Fold}}",
    "    host: {values: link}",
    "    placement: {}",
    "    order: {values: number}",
    "---",
    "",
    "# Beats",
    "",
  ].join("\n");
  const post = [
    '---\ntype: "[[prose]]"\nparent: "[[blog]]"\ntitle: "Why I Built It"\nsummary: The scratch post.\n---',
    "",
    "It started small.",
    "",
    "## 1. Intro",
    "",
    "Opening prose stays byte-for-byte fixed.",
    "",
    "## 2. Memory",
    "",
    "The prose bytes are the authority for this proof.",
    "",
    "## 3. Runs",
    "",
    "The final section hosts a second anchor.",
    "",
    // Post-only: the album has no section for it until Align adds one.
    "## 4. Gates",
    "",
    "Who gets in.",
    "",
  ].join("\n");
  const notes = {
    "type.md": "# Type\n",
    "body.md": '---\ntype: "[[area]]"\nparent: "[[type]]"\n---\n\n# Body\n',
    "blog.md": '---\ntype: "[[area]]"\nparent: "[[body]]"\n---\n\n# Blog\n',
    "z.md": album,
    "post.md": post,
  };
  const rows = [
    ["webs", "Webs", "to_write", "memory", "anchor", "", 10],
    ["rename", "Rename", "to_write", "memory", "anchor", "", 20],
    ["recall", "Recall", "to_write", "memory", "anchor", "", 30],
    ["outline", "Outline", "seed", "memory", "", "", ""],
    ["idea", "Idea", "seed", "memory", "", "", ""],
    ["loops", "Loops", "to_write", "runs", "anchor", "", 10],
    ["audits", "Audits", "to_write", "memory", "fold", "webs", 10],
    ["refs", "References", "to_write", "memory", "fold", "webs", 20],
  ];
  for (const [stem, title, status, section, role, host, order] of rows) {
    const fields = [
      "---",
      'parent: "[[z]]"',
      'type: "[[record]]"',
      "title: " + JSON.stringify(title),
      "status: " + status,
      "claim: " + JSON.stringify("A claim about " + title + "."),
      "section: " + section,
    ];
    if (role) fields.push("role: " + role);
    if (host) fields.push('host: "[[z/' + host + ']]"');
    if (order !== "") fields.push("order: " + order);
    fields.push("created: 2026-12-10", "---", "");
    notes["z/" + stem + ".md"] = fields.join("\n");
  }
  return notes;
}

function selfTest() {
  const notes = fixtureNotes();
  assert.ok(notes["z.md"].includes("section_field") === false, "section_field should use its schema default");
  assert.ok(notes["z/webs.md"].includes("role: anchor"));
  assert.ok(notes["z/audits.md"].includes('host: "[[z/webs]]"'));
  assert.ok(notes["z/idea.md"].includes("status: seed"));
  assert.ok(notes["post.md"].includes("## 2. Memory"));
  assert.ok(notes["post.md"].includes("## 4. Gates") && !notes["z.md"].includes("gates"), "Gates is a post-only heading");
  process.stdout.write("PASS beats e2e fixture\n");
}

function writeNote(root, relative, content) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function initScratchGit(vaultDir) {
  const run = (args, cwd = vaultDir) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 20_000 });
    if (result.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + (result.stderr || result.stdout));
  };
  const origin = vaultDir + ".origin.git";
  run(["init", "-q", "--bare", origin], os.tmpdir());
  run(["--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/master"], os.tmpdir());
  run(["init", "-q"]);
  run(["symbolic-ref", "HEAD", "refs/heads/master"]);
  run(["config", "user.email", "beats-e2e@example.com"]);
  run(["config", "user.name", "Beats E2E"]);
  run(["remote", "add", "origin", origin]);
  run(["add", "."]);
  run(["commit", "-q", "-m", "beats fixtures"]);
  run(["push", "-q", "-u", "origin", "master"]);
}

function writePlugin(vaultDir) {
  const source = path.join(repoRoot, "plugins", "bob-ledger-tools");
  const target = path.join(vaultDir, ".obsidian", "plugins", "bob-ledger-tools");
  fs.mkdirSync(target, { recursive: true });
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    fs.copyFileSync(path.join(source, name), path.join(target, name));
  }
  fs.writeFileSync(path.join(target, "data.json"), JSON.stringify({ albumChips: true }, null, 2));
  fs.writeFileSync(path.join(vaultDir, ".obsidian", "community-plugins.json"), JSON.stringify(["bob-ledger-tools"], null, 2));
  fs.writeFileSync(path.join(vaultDir, ".obsidian", "app.json"), JSON.stringify({
    livePreview: true, showLineNumber: false, showInlineTitle: true, propertiesInDocument: "visible", vimMode: false,
  }, null, 2));
  fs.writeFileSync(path.join(vaultDir, ".obsidian", "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2));
}

function bobEnv(bob, vaultDir, profileDir) {
  const shimDir = path.join(profileDir, "shim");
  return {
    ...process.env,
    HOME: profileDir,
    BOB_DIR: vaultDir,
    BOB_NOW: FIXTURE_TODAY + " 12:00:00",
    BOB_CONFIG_FILE: path.join(profileDir, "missing-test-config.yml"),
    BOB_RECORD_CARD_E2E_LOG: path.join(profileDir, "bob-invocations.jsonl"),
    BOB_RECORD_CARD_E2E_REAL: bob.path,
    PATH: shimDir + path.delimiter + (process.env.PATH || ""),
    NO_COLOR: "1",
  };
}

function runBob(bob, args, vaultDir, profileDir) {
  const result = spawnSync(bob.path, args, {
    cwd: vaultDir,
    encoding: "utf8",
    timeout: 90_000,
    maxBuffer: 32 * 1024 * 1024,
    env: bobEnv(bob, vaultDir, profileDir),
  });
  if (result.error) throw result.error;
  let report = null;
  try { report = JSON.parse(String(result.stdout || "")); } catch (_) {}
  return { args, exitCode: result.status, signal: result.signal || null,
    stderr: String(result.stderr || "").slice(0, 1200), report };
}

function readField(vaultDir, stem, field) {
  const text = fs.readFileSync(path.join(vaultDir, "z", stem + ".md"), "utf8");
  const line = text.split(/\r?\n/).find((item) => item.startsWith(field + ":"));
  if (!line) return null;
  let value = line.slice(field.length + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  return value;
}

async function waitForNode(predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try { last = predicate(); if (last) return last; } catch (error) { last = error.message; }
    await shared.sleep(120);
  }
  throw new Error("Timed out waiting for " + label + ": " + String(last));
}

async function waitForNodeAsync(predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try { last = await predicate(); if (last) return last; } catch (error) { last = error.message; }
    await shared.sleep(120);
  }
  throw new Error("Timed out waiting for " + label + ": " + String(last));
}

async function waitForFields(vaultDir, expected, label) {
  return waitForNode(() => Object.entries(expected).every(([stem, fields]) =>
    Object.entries(fields).every(([field, value]) => readField(vaultDir, stem, field) === value)), label);
}

async function waitForModal(client) {
  await shared.waitFor(client, `(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const root = modal?.contentEl?.querySelector?.('.bob-beats-sheet') || null;
    return {
      modal: Boolean(modal),
      closed: modal?.closed === true,
      root: Boolean(root),
      connected: root?.isConnected === true,
      containers: document.querySelectorAll('.modal-container').length,
    };
  })()`, (state) => state?.modal && !state.closed && state.root && state.connected,
  "Beats sheet mounted in Obsidian");
}

async function waitForQueue(client) {
  await shared.waitFor(client, `(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const queue = modal?.beatsQueue?.();
    return queue ? !queue.pumping && queue.pending.length === 0 : false;
  })()`, Boolean, "Beats write queue to settle", 30_000);
}

async function waitForPlan(client, stem, fields) {
  const expression = `(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const plan = modal?.beatsFreshPlan?.();
    const beat = plan?.byStem?.get(${JSON.stringify(stem)});
    return beat ? ${JSON.stringify(fields)}.every(([key, value]) => beat[key] === value) : false;
  })()`;
  await shared.waitFor(client, expression, Boolean, "refreshed plan for " + stem, 30_000);
}

async function focusStem(client, stem) {
  const result = await client.evaluate(`(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    modal?.beatsFocus?.(${JSON.stringify(stem)}, {scroll:true});
    return modal?.focused === ${JSON.stringify(stem)};
  })()`);
  assert.equal(result, true, "focused beat " + stem);
}

const keyInfo = {
  Enter: [13, "Enter", "\r"], Escape: [27, "Escape", ""],
  ArrowDown: [40, "ArrowDown", ""], ArrowUp: [38, "ArrowUp", ""],
};
// A trusted key press, sent the way a keyboard sends it, to whatever has focus.
async function key(client, value) {
  const known = keyInfo[value];
  const shift = value.length === 1 && value !== value.toLowerCase();
  const vk = known?.[0] || value.toUpperCase().charCodeAt(0);
  const text = known ? known[2] : value;
  const payload = {
    key: value, code: known?.[1] || (/^[a-z]$/i.test(value) ? "Key" + value.toUpperCase() : value),
    windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: shift ? 8 : 0,
    ...(text ? { text, unmodifiedText: text } : {}),
  };
  await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...payload });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...payload });
}

async function typeText(client, text) {
  for (const letter of text) {
    if (letter === " ") await client.call("Input.insertText", { text: " " });
    else await key(client, letter);
  }
}

const sheetState = (client) => client.evaluate(`(() => {
  const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
  const queue = modal?.beatsQueue?.();
  const text = (selector) => modal?.contentEl?.querySelector(selector)?.textContent?.replace(/\\s+/g, ' ').trim() || '';
  return {
    open: Boolean(modal) && modal.closed !== true, layer: modal?.layer || null, focused: modal?.focused || null, filter: modal?.filter || '',
    cue: modal?.contentEl?.querySelector('[data-beats-input=cue]')?.value ?? null,
    typing: modal?.contentEl?.ownerDocument?.activeElement?.getAttribute?.('data-beats-input') || null,
    notice: text('.bob-beats-notice-text'), refusal: queue?.refusal || null,
    panel: text('.bob-beats-sheet-arrange-panel'), confirm: text('.bob-beats-sheet-confirm'),
    here: text('.bob-beats-section-here'),
    memory: Array.from(modal?.contentEl?.querySelectorAll('[data-beats-section="memory"] [data-beat]') || []).map((row) => row.dataset.beat),
  };
})()`);

async function beatsModalDiagnostics(client) {
  return client.evaluate(`(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const doc = modal?.contentEl?.ownerDocument || null;
    const root = modal?.contentEl?.querySelector?.('.bob-beats-sheet') || null;
    const rect = modal?.modalEl?.getBoundingClientRect?.() || null;
    const style = modal?.modalEl && doc?.defaultView ? doc.defaultView.getComputedStyle(modal.modalEl) : null;
    return {
      exists: Boolean(modal), closed: modal?.closed === true, layer: modal?.layer || null,
      root: Boolean(root), rootConnected: root?.isConnected === true,
      contentConnected: modal?.contentEl?.isConnected === true, modalConnected: modal?.modalEl?.isConnected === true,
      ownerDocumentMatches: doc === document, ownerDocumentUrl: doc?.URL || null,
      ownerWindowMatches: doc?.defaultView === window,
      ownerFrame: doc?.defaultView?.frameElement?.tagName || null,
      modalRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      modalDisplay: style?.display || null, modalVisibility: style?.visibility || null,
      modalKeys: Array.from(modal?.contentEl?.querySelectorAll?.('[data-beats-key]') || []).map((item) => item.dataset.beatsKey),
      documentKeys: Array.from(document.querySelectorAll('[data-beats-key]')).map((item) => item.dataset.beatsKey),
      contentTail: modal?.contentEl?.outerHTML?.slice(-2400) || '',
    };
  })()`);
}

async function setBeatsTheme(client, theme) {
  const className = theme === "dark" ? "theme-dark" : "theme-light";
  const changed = await client.evaluate(`(() => {
    const doc = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal?.contentEl?.ownerDocument || document;
    for (const target of new Set([doc, document])) {
      target.body?.classList?.remove('theme-light', 'theme-dark');
      target.body?.classList?.add(${JSON.stringify(className)});
    }
    return doc.body?.classList?.contains(${JSON.stringify(className)}) === true;
  })()`);
  if (changed !== true) throw new Error("Could not apply Beats sheet theme " + theme);
  await shared.sleep(100);
}

async function captureBeats(client, outDir, name, width, theme, mode) {
  // The sheet can mount in another window; then its DOM is mirrored here.
  const pluginCss = fs.readFileSync(path.join(repoRoot, "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  const clone = await client.evaluate(`(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const doc = modal?.contentEl?.ownerDocument || document;
    if (doc === document) return false;
    document.querySelector('[data-beats-e2e-modal-capture]')?.remove();
    document.querySelector('[data-beats-e2e-modal-capture-style]')?.remove();
    const source = modal?.contentEl?.querySelector?.('.bob-beats-sheet');
    if (!source) return false;
    const style = document.createElement('style');
    style.setAttribute('data-beats-e2e-modal-capture-style', 'true');
    style.textContent = ${JSON.stringify(pluginCss)};
    document.head.appendChild(style);
    const overlay = document.createElement('div');
    overlay.setAttribute('data-beats-e2e-modal-capture', 'true');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '2147483647', display: 'grid',
      placeItems: 'center', padding: '2rem', background: 'rgba(0, 0, 0, 0.38)',
    });
    const shell = document.createElement('div');
    shell.className = 'modal bob-beats-sheet-modal bob-beats-sheet-host';
    Object.assign(shell.style, {
      width: 'min(44rem, 90vw)', maxHeight: '85vh', overflow: 'auto',
      background: 'var(--background-primary)', color: 'var(--text-normal)',
      border: '1px solid var(--background-modifier-border)',
      borderRadius: 'var(--radius-m)', boxShadow: 'var(--shadow-l)',
    });
    const sheet = source.cloneNode(true);
    Object.assign(sheet.style, { width: '100%', maxWidth: 'none', maxHeight: 'none', overflow: 'visible' });
    shell.appendChild(sheet);
    overlay.appendChild(shell);
    document.body.appendChild(overlay);
    return true;
  })()`);
  try {
    const shot = await shared.capture(client, outDir, name, width, theme, mode);
    return { ...shot, captureContext: clone ? "modal DOM mirrored into inspected page" : "live Obsidian page" };
  } finally {
    if (clone) await client.evaluate("document.querySelector('[data-beats-e2e-modal-capture]')?.remove(); document.querySelector('[data-beats-e2e-modal-capture-style]')?.remove()");
  }
}

// One album link as Jump to link (Ctrl+L) sees it: found under the root it
// scans in this mode (the editor in Live Preview, the preview in Reading
// view), and still visible with a badge placed inside it from its top left.
function albumLinkProbe(selector) {
  return `(() => {
    const view = app.workspace.activeLeaf.view;
    const mode = view.getMode?.();
    const root = mode === 'preview'
      ? view.previewMode?.containerEl?.querySelector('div.markdown-preview-view')
      : view.currentMode?.editor?.containerEl;
    if (!root) return { found: false, reason: 'no scan root', mode };
    const link = Array.from(root.querySelectorAll('a, .metadata-link-inner'))
      .find((node) => node.matches(${JSON.stringify(selector)}));
    if (!link) return { found: false, mode };
    link.scrollIntoView({ block: 'center' });
    const hitAt = (rect, node) => {
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return Boolean(hit && (hit === node || node.contains(hit)));
    };
    const linkRect = link.getBoundingClientRect();
    const linkVisible = linkRect.width > 0 && linkRect.height > 0 && hitAt(linkRect, link);
    const position = link.style.position;
    link.style.position = 'relative';
    const badge = document.createElement('span');
    badge.textContent = 'ab';
    badge.style.cssText = 'position:absolute;top:0;left:0;z-index:10000;display:block;font:700 12px/12px monospace;padding:1px 3px;background:#fb4;color:#000';
    link.appendChild(badge);
    const badgeRect = badge.getBoundingClientRect();
    const badgeVisible = badgeRect.width > 0 && hitAt(badgeRect, badge);
    badge.remove();
    link.style.position = position;
    const head = link.closest('.bob-cabinet-head');
    const strip = link.closest('[data-album-prose-strip]');
    const schema = link.closest('.bob-property-card')?.querySelector("[data-card-fold='album']") || null;
    return {
      found: true, mode,
      internal: link.classList.contains('internal-link'),
      href: link.getAttribute('data-href'),
      label: link.querySelector('.bob-album-link-label')?.textContent || '',
      inTrail: Boolean(link.parentElement?.classList.contains('bob-cabinet-trail')),
      inButton: Boolean(link.closest('button')),
      outlineOpen: head?.querySelector('.bob-cabinet-toggle')?.getAttribute('aria-expanded') || null,
      linkOverflow: getComputedStyle(link).overflow,
      stripText: strip?.textContent || '',
      stripBeforeSchema: Boolean(strip && schema && (strip.compareDocumentPosition(schema) & Node.DOCUMENT_POSITION_FOLLOWING)),
      linkVisible, badgeVisible,
      rect: { x: linkRect.x, y: linkRect.y, width: linkRect.width, height: linkRect.height },
    };
  })()`;
}

// The shown copy of a link. A Markdown view keeps its editor and its preview,
// so the copy in the hidden mode is skipped.
function shownLink(selector) {
  return `Array.from(app.workspace.activeLeaf.view.containerEl.querySelectorAll(${JSON.stringify(selector)}))
    .find((node) => node.offsetParent !== null)`;
}

const linkFollowState = `({
  outlineBefore: app.plugins.plugins['bob-ledger-tools'].proseNoteCardIsExpanded('post.md'),
  leavesBefore: app.workspace.getLeavesOfType('markdown').length,
})`;

async function linkFollowed(client, selector, expected, before) {
  await waitForNodeAsync(async () => client.evaluate("app.workspace.activeLeaf.view.file?.path === " + JSON.stringify(expected)),
    selector + " opens " + expected);
  const after = await client.evaluate(`({
    active: app.workspace.activeLeaf.view.file?.path || null,
    outlineAfter: app.plugins.plugins['bob-ledger-tools'].proseNoteCardIsExpanded('post.md'),
    leavesAfter: app.workspace.getLeavesOfType('markdown').length,
  })`);
  return { ...before, ...after, sameLeaf: before.leavesBefore === after.leavesAfter };
}

// Follow a link the way Jump to link does: a plain, bubbling click event.
async function hintFollow(client, selector, expected) {
  const before = await client.evaluate(`(() => {
    const link = ${shownLink(selector)};
    if (!link) return { clicked: false };
    const state = { clicked: true, ...${linkFollowState} };
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, metaKey: false }));
    return state;
  })()`);
  return before.clicked ? linkFollowed(client, selector, expected, before) : before;
}

// Follow a link with a real pointer press, which passes through the editor's
// own mouse handling in Live Preview.
async function pointerFollow(client, selector, expected) {
  const before = await waitForNodeAsync(async () => client.evaluate(`(() => {
    const link = ${shownLink(selector)};
    if (!link) return null;
    link.scrollIntoView({ block: 'center' });
    const rect = link.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === link || link.contains(hit))) return null;
    return { clicked: true, x, y, ...${linkFollowState} };
  })()`), selector + " under the pointer");
  for (const [type, buttons] of [["mouseMoved", 0], ["mousePressed", 1], ["mouseReleased", 0]]) {
    await client.call("Input.dispatchMouseEvent", {
      type, x: before.x, y: before.y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1,
    });
  }
  return linkFollowed(client, selector, expected, before);
}

async function click(client, selector) {
  const result = await client.evaluate(`(() => {
    const plugin = app.plugins.plugins['bob-ledger-tools'];
    const roots = [plugin?.strandedFoldsModal?.contentEl, plugin?.beatsSheetModal?.contentEl, document]
      .filter((root, index, all) => root && all.indexOf(root) === index);
    const matches = roots.flatMap((root) => Array.from(root.querySelectorAll(${JSON.stringify(selector)})))
      .filter((item, index, all) => all.indexOf(item) === index);
    const node = matches.find((item) => {
      const rect = item.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && !item.disabled;
    });
    const describe = (item) => {
      const rect = item.getBoundingClientRect();
      const style = item.ownerDocument?.defaultView?.getComputedStyle(item) || getComputedStyle(item);
      return {
        disabled: Boolean(item.disabled),
        connected: item.isConnected,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
        html: item.outerHTML,
      };
    };
    if (!node) {
      const modal = plugin?.beatsSheetModal;
      const stranded = plugin?.strandedFoldsModal;
      const modalRoot = modal?.contentEl?.querySelector?.('.bob-beats-sheet') || null;
      const modalDoc = modal?.contentEl?.ownerDocument || null;
      const modalRect = modal?.modalEl?.getBoundingClientRect?.() || null;
      const modalStyle = modal?.modalEl && modalDoc?.defaultView
        ? modalDoc.defaultView.getComputedStyle(modal.modalEl) : null;
      return {
        clicked: false,
        matches: matches.map(describe),
        documentUrl: document.URL,
        modal: modal ? {
          focused: modal.focused,
          layer: modal.layer,
          closed: modal.closed === true,
          root: Boolean(modalRoot),
          connected: modalRoot?.isConnected === true,
          modalConnected: modal.modalEl?.isConnected === true,
          ownerDocumentMatches: modalDoc === document,
          ownerDocumentUrl: modalDoc?.URL || null,
          ownerWindowMatches: modalDoc?.defaultView === window,
          ownerFrame: modalDoc?.defaultView?.frameElement?.tagName || null,
          modalRect: modalRect ? { x: modalRect.x, y: modalRect.y, width: modalRect.width, height: modalRect.height } : null,
          modalDisplay: modalStyle?.display || null,
          modalVisibility: modalStyle?.visibility || null,
          contentConnected: modal.contentEl?.isConnected === true,
          modalKeys: Array.from(modal.contentEl?.querySelectorAll?.('[data-beats-key]') || [])
            .map((item) => item.getAttribute('data-beats-key')),
          modalDocumentKeys: Array.from(modalDoc?.querySelectorAll?.('[data-beats-key]') || [])
            .map((item) => item.getAttribute('data-beats-key')),
          documentKeys: Array.from(document.querySelectorAll('[data-beats-key]'))
            .map((item) => item.getAttribute('data-beats-key')),
          footer: modal.contentEl?.querySelector?.('.bob-beats-sheet-footer')?.outerHTML || null,
          contentLength: modal.contentEl?.outerHTML?.length || 0,
          contentTail: modal.contentEl?.outerHTML?.slice(-2400) || '',
        } : null,
        stranded: stranded ? {
          closed: stranded.closed === true,
          connected: stranded.contentEl?.isConnected === true,
          ownerDocumentMatches: stranded.contentEl?.ownerDocument === document,
          ownerDocumentUrl: stranded.contentEl?.ownerDocument?.URL || null,
          selects: Array.from(stranded.contentEl?.querySelectorAll?.('[data-stranded-select]') || []).map((item) => item.dataset.strandedSelect),
          tail: stranded.contentEl?.outerHTML?.slice(-1600) || '',
        } : null,
      };
    }
    node.click();
    return { clicked: true, node: describe(node), rootKind: node.closest?.('.bob-stranded-folds-modal') ? 'stranded' : 'beats-or-page' };
  })()`);
  assert.equal(result?.clicked, true, "click " + selector + ": " + JSON.stringify(result));
}

async function confirm(client, expectedText) {
  const detail = await client.evaluate(`(() => {
    const modal = app.plugins.plugins['bob-ledger-tools']?.beatsSheetModal;
    const text = modal?.contentEl?.querySelector('.bob-beats-sheet-confirm')?.textContent?.replace(/\\s+/g, ' ').trim() || '';
    const doc = modal?.contentEl?.ownerDocument || null;
    const rect = modal?.modalEl?.getBoundingClientRect?.() || null;
    const style = modal?.modalEl && doc?.defaultView ? doc.defaultView.getComputedStyle(modal.modalEl) : null;
    return { text, layer: modal?.layer || null, closed: modal?.closed === true,
      rootConnected: modal?.contentEl?.querySelector?.('.bob-beats-sheet')?.isConnected === true,
      modalConnected: modal?.modalEl?.isConnected === true, ownerDocumentMatches: doc === document,
      ownerDocumentUrl: doc?.URL || null, ownerWindowMatches: doc?.defaultView === window,
      modalRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      modalDisplay: style?.display || null, modalVisibility: style?.visibility || null,
      modalKeys: Array.from(modal?.contentEl?.querySelectorAll?.('[data-beats-key]') || []).map((item) => item.dataset.beatsKey),
      documentKeys: Array.from(document.querySelectorAll('[data-beats-key]')).map((item) => item.dataset.beatsKey),
      contentTail: modal?.contentEl?.outerHTML?.slice(-2400) || '' };
  })()`);
  assert.ok(detail.text.includes(expectedText), "confirmation names " + expectedText + ": " + JSON.stringify(detail));
  await key(client, "Enter");
  await waitForQueue(client);
}

function frontmatterHash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

async function run(args) {
  const scratchRun = scratchLifecycle.createScratch({ prefix: "bob-beats-e2e-" });
  const scratch = scratchRun.dir;
  const outDir = path.resolve(args.out || path.join(scratch, "screenshots"));
  const reportPath = path.resolve(args.report || path.join(outDir, "beats-e2e-report.json"));
  const report = {
    startedAt: new Date().toISOString(),
    assertions: [], screenshots: [], bobRuns: [],
    screenshotDirectory: outDir, reportPath,
  };
  const check = (name, pass, detail = null) => {
    report.assertions.push({ name, status: pass ? "pass" : "fail", detail });
    assert.ok(pass, name + (detail ? ": " + JSON.stringify(detail) : ""));
  };
  const vaultDir = path.join(scratch, "vault");
  const profileDir = path.join(scratch, "profile");
  const shimDir = path.join(profileDir, "shim");
  const postFile = path.join(vaultDir, "post.md");
  let child = null;
  let client = null;
  let successful = false;
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const bob = shared.findBobProvenance();
    const cliBranch = spawnSync("git", ["-C", bob.checkout, "branch", "--show-current"], { encoding: "utf8" });
    const cliHead = spawnSync("git", ["-C", bob.checkout, "rev-parse", "HEAD"], { encoding: "utf8" });
    const cliOrigin = spawnSync("git", ["-C", bob.checkout, "rev-parse", "origin/master"], { encoding: "utf8" });
    check("bob-built-from-clean-master", cliBranch.status === 0 && cliBranch.stdout.trim() === "master"
      && cliHead.status === 0 && cliOrigin.status === 0 && cliHead.stdout.trim() === cliOrigin.stdout.trim(),
    { sourceSha: bob.sourceSha, branch: String(cliBranch.stdout || "").trim(), originMaster: String(cliOrigin.stdout || "").trim() });
    report.bob = bob;
    const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
    fs.accessSync(executable, fs.constants.X_OK);
    const electronCheck = spawnSync(executable, ["--help"], { encoding: "utf8", timeout: 20_000 });
    if (/unable to find Obsidian/i.test(String(electronCheck.stdout || "") + String(electronCheck.stderr || ""))) {
      fail("The selected executable is the Obsidian CLI shim, not Electron.");
    }
    report.executable = executable;
    fs.mkdirSync(vaultDir, { recursive: true });
    const notes = fixtureNotes();
    for (const [name, content] of Object.entries(notes)) writeNote(vaultDir, name, content);
    writePlugin(vaultDir);
    shared.writeBobShim(shimDir);
    initScratchGit(vaultDir);
    fs.mkdirSync(profileDir, { recursive: true });
    shared.seedProfile(profileDir, fs.realpathSync(vaultDir));
    report.scratch = { root: scratch, vault: fs.realpathSync(vaultDir), profile: profileDir, fixturePaths: Object.keys(notes).sort() };

    const sync = runBob(bob, ["albums", "sync", "-f", "json"], vaultDir, profileDir);
    report.bobRuns.push(sync);
    check("bob-album-sync", sync.exitCode === 0 && sync.report?.ok === true, sync);
    const listed = runBob(bob, ["albums", "list", "-f", "json"], vaultDir, profileDir);
    report.bobRuns.push(listed);
    const album = listed.report?.albums?.find((row) => row.stem === "z");
    check("bob-prose-plan-ready", listed.exitCode === 0 && album?.prose?.state === "ready"
      && listed.report?.capabilities?.includes("record_batch_v1"), album?.prose || listed.report?.capabilities);
    report.initialPlan = album.prose;
    report.noteSafety = { postSha256Before: frontmatterHash(postFile) };

    const port = await shared.freePort();
    child = spawn(executable, [
      "--no-sandbox", "--user-data-dir=" + profileDir,
      "--remote-debugging-port=" + port,
      "--remote-allow-origins=http://127.0.0.1/*",
      fs.realpathSync(vaultDir),
    ], {
      cwd: os.tmpdir(),
      env: { ...bobEnv(bob, vaultDir, profileDir), TMPDIR: "/tmp" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const childErrors = [];
    child.stderr.on("data", (chunk) => childErrors.push(String(chunk).slice(0, 500)));
    const target = await shared.selectTarget(port, fs.realpathSync(vaultDir), () => child && child.exitCode == null);
    client = target.client;
    report.obsidianProcess = { pid: child.pid, executable };
    report.consoleExceptions = [];
    client.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails || {};
      report.consoleExceptions.push({ text: detail.text || "", description: detail.exception?.description || "", url: detail.url || "" });
    });
    await client.call("Runtime.enable");
    await client.call("Log.enable");
    client.on("Log.entryAdded", (params) => {
      if (params.entry?.level === "error") report.consoleExceptions.push({ text: params.entry.text || "", source: "console" });
    });
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, "Boolean(app.plugins.plugins['bob-ledger-tools']?.albumReport)", Boolean, "Bob album report");
    // Trusting the plugins can leave Obsidian's settings window active. A sheet
    // opens in the active window, and keys go to the main one.
    await client.evaluate("app.setting?.close?.(); if (activeWindow !== window) activeWindow.close(); window.focus(); true");
    await shared.waitFor(client, "activeWindow === window", Boolean, "the main window is active");
    await shared.setViewport(client, 1440, 1000);
    await shared.setTheme(client, "light");
    const openedNote = await shared.openNote(client, "post.md", "live");
    check("open-prose-in-live-preview", openedNote.ok && openedNote.mode === "source", openedNote);
    const caret = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf.view;
      const lines = view.editor.getValue().split("\\n");
      const line = lines.findIndex((value) => value.includes("## 2. Memory"));
      if (line < 0) return {ok:false,line};
      view.editor.setCursor({line,ch:0});
      view.editor.focus();
      return {ok:true,line};
    })()`);
    check("caret-is-in-memory-section", caret.ok, caret);
    const openState = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins['bob-ledger-tools'];
      const result = plugin.openBeatsSheet({path:'post.md'});
      const modal = plugin.beatsSheetModal;
      const root = modal?.contentEl?.querySelector?.('.bob-beats-sheet') || null;
      return {ok:result?.ok===true,reason:result?.reason,detail:result?.detail,kind:result?.kind,
        focus:modal?.focused,expanded:[...(modal?.expanded||[])],constructor:modal?.constructor?.name,
        root:Boolean(root),connected:root?.isConnected===true,modalConnected:modal?.modalEl?.isConnected===true};
    })()`);
    check("bound-post-opens-at-caret-section", openState.ok && openState.kind === "note"
      && openState.focus === "webs" && openState.expanded.length === 1
      && openState.expanded[0] === "memory", openState);
    await waitForModal(client);
    const mounted = await beatsModalDiagnostics(client);
    check("beats-modal-mounted-and-visible", mounted.root && mounted.rootConnected
      && mounted.contentConnected && mounted.modalConnected
      && mounted.modalRect?.width > 0 && mounted.modalRect?.height > 0
      && mounted.modalDisplay !== "none" && mounted.modalVisibility !== "hidden", mounted);

    await click(client, '[data-beats-key="footer:arrange"]');
    await setBeatsTheme(client, "light");
    report.screenshots.push(await captureBeats(client, outDir, "beats-arrange-light", 1440, "light", "live Obsidian sheet with Arrange menu"));
    await click(client, '[data-beats-key="arrange:host"]');
    await setBeatsTheme(client, "dark");
    report.screenshots.push(await captureBeats(client, outDir, "beats-host-picker-dark", 1440, "dark", "live Obsidian same-section host picker"));
    await key(client, "Escape");
    check("host-picker-cancels-without-writing", readField(vaultDir, "webs", "status") === "to_write"
      && readField(vaultDir, "audits", "host") === "[[z/webs]]", null);

    const recordBytes = (stems) => Object.fromEntries(stems.map((stem) =>
      [stem, fs.readFileSync(path.join(vaultDir, "z", stem + ".md"), "utf8")]));
    const bytesAreBack = (name, before) => check(name, Object.entries(before)
      .every(([stem, text]) => fs.readFileSync(path.join(vaultDir, "z", stem + ".md"), "utf8") === text), Object.keys(before));
    const quiet = async (name) => {
      const state = await sheetState(client);
      check(name, state.open && state.refusal === null, state);
      return state;
    };

    // Place all to-write folds, then undo and pin the exact fixture bytes.
    check("sheet-says-where-the-caret-is", (await sheetState(client)).here === "you're here", null);
    const beforePlace = recordBytes(["webs", "audits", "refs"]);
    await focusStem(client, "webs");
    await key(client, "P");
    await confirm(client, "2 to-write folds");
    await waitForFields(vaultDir, { webs: { status: "placed" }, audits: { status: "placed" }, refs: { status: "placed" } }, "anchor and folds placed");
    await waitForPlan(client, "webs", [["status", "placed"]]);
    check("place-anchor-with-two-folds", true, Object.keys(beforePlace));
    await key(client, "u");
    await waitForQueue(client);
    bytesAreBack("place-undo-restores-record-bytes", beforePlace);

    // Place, undo, and place again without waiting for anything in between.
    await key(client, "p");
    await key(client, "u");
    await key(client, "p");
    await waitForQueue(client);
    await waitForFields(vaultDir, { webs: { status: "placed" } }, "place, undo, place");
    await quiet("fast-place-undo-place-has-no-refusal");
    await key(client, "u");
    await waitForQueue(client);
    bytesAreBack("second-undo-restores-record-bytes", beforePlace);

    // J moves down, twice in one breath; K moves up.
    const beforeMoves = recordBytes(["webs", "rename", "recall"]);
    await focusStem(client, "webs");
    await key(client, "J");
    await key(client, "J");
    const preview = await sheetState(client);
    check("both-moves-show-before-bob-answers", preview.memory.join(" ") === "rename recall webs audits refs", preview.memory);
    await waitForQueue(client);
    const orders = () => ["webs", "rename", "recall"].map((stem) => Number(readField(vaultDir, stem, "order")));
    check("chained-reorder-lands-two-places-down", orders()[0] > orders()[2] && orders()[2] > orders()[1], orders());
    await quiet("chained-reorder-has-no-refusal");
    await key(client, "K");
    await key(client, "K");
    await waitForQueue(client);
    bytesAreBack("k-twice-restores-the-order", beforeMoves);

    // One changed record is written without a question.
    await focusStem(client, "audits");
    await key(client, "h");
    const rehost = await sheetState(client);
    check("rehost-picker-names-the-section-anchors", rehost.panel === "Choose its new host.⚓ Webs⚓ Rename⚓ Recall", rehost.panel);
    await click(client, '[data-beats-key="arrange:host:rename"]');
    check("a-single-record-is-not-confirmed", (await sheetState(client)).layer === null, null);
    await waitForFields(vaultDir, { audits: { host: "[[z/rename]]" } }, "fold re-host");
    await waitForQueue(client);

    // An anchor that carries a fold becomes a fold, and its fold goes along.
    const beforeFold = recordBytes(["rename", "audits"]);
    await focusStem(client, "rename");
    await key(client, "h");
    await key(client, "Enter");
    const foldQuestion = (await sheetState(client)).confirm;
    check("anchor-to-fold-names-its-folds", foldQuestion.includes("Make ⚓ “Rename” a fold under ⚓ “Webs”?") && foldQuestion.includes("Audits"), foldQuestion);
    report.screenshots.push(await captureBeats(client, outDir, "beats-confirm-dark", 1440, "dark", "anchor to fold confirm"));
    await key(client, "Enter");
    await waitForFields(vaultDir, { rename: { role: "fold", host: "[[z/webs]]" }, audits: { host: "[[z/webs]]" } }, "anchor made a fold");
    await waitForQueue(client);
    await quiet("anchor-made-a-fold-brings-its-folds");
    await key(client, "u");
    await waitForQueue(client);
    bytesAreBack("anchor-to-fold-undo-restores-record-bytes", beforeFold);

    // Both seed paths end in the cue box. The letters q, p, and J are text there.
    await focusStem(client, "outline");
    await key(client, "a");
    const skipped = await sheetState(client);
    check("triage-opens-the-cue-box", skipped.layer === "cue" && skipped.typing === "cue" && skipped.cue === "", skipped);
    await setBeatsTheme(client, "light");
    report.screenshots.push(await captureBeats(client, outDir, "beats-cue-light", 1440, "light", "cue box after a triage"));
    await key(client, "Escape");
    const afterSkip = await sheetState(client);
    check("esc-skips-the-cue-and-keeps-the-sheet", afterSkip.open && afterSkip.layer === null, afterSkip);
    await waitForFields(vaultDir, { outline: { role: "anchor", status: "to_write", placement: null } }, "seed to anchor triage");

    await focusStem(client, "idea");
    await key(client, "h");
    const triagePicker = (await sheetState(client)).panel;
    check("seed-host-picker-names-explicit-anchor", /Webs/.test(triagePicker) && /Rename/.test(triagePicker), triagePicker);
    await click(client, '[data-beats-key="arrange:host:webs"]');
    await typeText(client, "a quick Joke about p");
    const typed = await sheetState(client);
    check("letters-stay-text-while-the-triage-is-written", typed.open && typed.layer === "cue" && typed.cue === "a quick Joke about p", typed);
    await waitForFields(vaultDir, { idea: { role: "fold", host: "[[z/webs]]", status: "to_write" } }, "seed to fold triage");
    await waitForQueue(client);
    check("the-cue-survives-the-repaint", (await sheetState(client)).cue === "a quick Joke about p", null);
    await key(client, "Enter");
    await waitForFields(vaultDir, { idea: { placement: "a quick Joke about p" } }, "cue saved with Enter");
    await waitForQueue(client);
    await quiet("seed-triaged-with-its-cue");

    // Enter in the filter goes back to the rows; Esc clears it before it closes.
    await key(client, "/");
    await typeText(client, "Loops");
    await key(client, "Enter");
    const filtered = await sheetState(client);
    check("enter-keeps-the-filter-on", filtered.open && filtered.layer === null && filtered.filter === "Loops" && filtered.focused === "loops", filtered);
    await key(client, "Escape");
    const unfiltered = await sheetState(client);
    check("one-esc-only-clears-the-filter", unfiltered.open && unfiltered.filter === "", unfiltered);

    // Move an anchor and every carried fold as one guarded section gesture.
    await focusStem(client, "webs");
    await click(client, '[data-beats-key="footer:arrange"]');
    await click(client, '[data-beats-key="arrange:move"]');
    const movePicker = (await sheetState(client)).panel;
    check("move-picker-names-section-destination", movePicker.includes("Runs"), movePicker);
    await click(client, '[data-beats-key="arrange:section:runs"]');
    const moveConfirm = (await sheetState(client)).confirm;
    check("section-confirm-names-anchor-and-folds", ["Webs", "References", "Idea", "Runs"].every((name) => moveConfirm.includes(name)), moveConfirm);
    await key(client, "Enter");
    await waitForQueue(client);
    await waitForFields(vaultDir, { webs: { section: "runs" }, refs: { section: "runs" }, idea: { section: "runs" } }, "anchor and folds moved to Runs");
    await waitForPlan(client, "webs", [["section", "runs"]]);
    check("section-move-carries-folds", true, null);
    if ((await sheetState(client)).layer === "arrange") await key(client, "Escape");

    // Cutting the moved anchor asks about each fold. Each can go its own way.
    await focusStem(client, "webs");
    const beforeCut = recordBytes(["webs", "refs", "idea"]);
    const openStranded = async () => {
      await key(client, "x");
      await shared.waitFor(client, "Boolean(app.plugins.plugins['bob-ledger-tools']?.strandedFoldsModal?.contentEl?.querySelector('[data-stranded-apply]'))",
        Boolean, "stranded-fold resolution sheet");
      return client.evaluate(`(() => {
        const root = app.plugins.plugins['bob-ledger-tools']?.strandedFoldsModal?.contentEl;
        return { title: root.querySelector('.bob-stranded-folds-title')?.textContent,
          same: root.querySelector('[data-stranded-same]')?.textContent,
          apply: root.querySelector('[data-stranded-apply]')?.disabled,
          focused: root.ownerDocument.activeElement?.hasAttribute?.('data-stranded-same'),
          rows: Array.from(root.querySelectorAll('[data-stranded-select]')).map((select) => ({
            stem: select.dataset.strandedSelect, value: select.value, options: Array.from(select.options).map((option) => option.value),
          })) };
      })()`);
    };
    const stranded = await openStranded();
    check("cut-asks-about-each-carried-fold", stranded.title === "“Webs” carries 2 folds" && stranded.same === "✂️ Cut these 2 too"
      && stranded.apply === true && stranded.focused === true && stranded.rows.length === 2
      && stranded.rows.every((row) => row.value === "" && ["same", "host:loops", "anchor"].every((value) => row.options.includes(value))), stranded);
    for (const theme of ["light", "dark"]) {
      await setBeatsTheme(client, theme);
      report.screenshots.push(await captureBeats(client, outDir, "beats-stranded-" + theme, 1440, theme, "stranded folds sheet"));
    }
    await client.evaluate(`(() => {
      const root = app.plugins.plugins['bob-ledger-tools']?.strandedFoldsModal?.contentEl;
      const EventCtor = root?.ownerDocument?.defaultView?.Event || Event;
      for (const select of root?.querySelectorAll?.('[data-stranded-select]') || []) {
        select.value = 'host:loops';
        select.dispatchEvent(new EventCtor('change', {bubbles:true}));
      }
    })()`);
    await click(client, "[data-stranded-apply]");
    await waitForQueue(client);
    await waitForFields(vaultDir, {
      webs: { status: "cut" }, refs: { host: "[[z/loops]]" }, idea: { host: "[[z/loops]]" },
    }, "cut resolves all carried folds under Loops");
    check("cut-with-folds-rehosts-in-one-write", true, null);
    await key(client, "u");
    await waitForQueue(client);
    bytesAreBack("cut-undo-restores-record-bytes", beforeCut);

    // Esc on that sheet writes nothing and leaves the Beats sheet open.
    await openStranded();
    await key(client, "Escape");
    await waitForQueue(client);
    await quiet("esc-on-the-stranded-sheet-only-closes-it");
    bytesAreBack("a-canceled-cut-writes-nothing", beforeCut);

    // The whole beat goes in one answer, and comes back in one undo.
    await openStranded();
    await key(client, "Enter");
    await waitForFields(vaultDir, { webs: { status: "cut" }, refs: { status: "cut" }, idea: { status: "cut" } }, "the whole beat cut");
    await waitForQueue(client);
    const whole = await quiet("whole-beat-cut-in-one-answer");
    check("the-notice-counts-the-folds", whole.notice.includes("Cut “Webs” · its 2 folds too"), whole.notice);
    report.screenshots.push(await captureBeats(client, outDir, "beats-cut-dark", 1440, "dark", "a whole beat cut"));
    await key(client, "u");
    await waitForQueue(client);
    bytesAreBack("whole-beat-undo-restores-record-bytes", beforeCut);
    await setBeatsTheme(client, "light");
    report.screenshots.push(await captureBeats(client, outDir, "beats-sheet-light", 1440, "light", "the sheet at rest"));
    await key(client, "Escape");
    check("esc-closes-the-sheet", (await sheetState(client)).open === false, await sheetState(client));

    // The Record Card in the note shows the same tree as chips.
    const chips = () => client.evaluate(`(() => {
      const line = app.workspace.activeLeaf.view.containerEl.querySelector('.bob-record-sheet .bob-record-sheet-beats');
      return line ? { label: line.querySelector('.bob-record-sheet-label')?.textContent || '',
        chips: Array.from(line.querySelectorAll('a')).map((link) => link.textContent),
        hostRows: Array.from(line.closest('.bob-record-sheet').querySelectorAll('dt')).filter((row) => row.textContent === 'Host').length } : null;
    })()`);
    for (const [stem, label, names] of [["webs", "Carries", ["References", "Idea"]], ["idea", "", ["in ⚓ Webs"]]]) {
      const opened = await shared.openNote(client, "z/" + stem + ".md", "live");
      assert.ok(opened.ok, "open " + stem);
      await waitForNodeAsync(async () => (await chips()) !== null, "beat chips on " + stem);
      const line = await chips();
      check("record-card-chips-" + stem, line.label === label && names.every((name) => line.chips.includes(name))
        && line.chips.length === names.length && line.hostRows === 0, line);
      for (const theme of ["light", "dark"]) {
        await shared.setTheme(client, theme);
        report.screenshots.push(await shared.capture(client, outDir, "record-card-" + stem + "-" + theme, 1440, theme, "Record Card with beat chips"));
      }
    }
    await shared.openNote(client, "z/loops.md", "live");
    check("an-anchor-without-folds-has-no-line", (await chips()) === null, null);

    // From a record and from the album, Enter opens the post at the section.
    for (const [from, stem, heading] of [["z/idea.md", "idea", "## 3. Runs"], ["z.md", "rename", "## 2. Memory"]]) {
      await shared.openNote(client, from, "live");
      await client.evaluate("app.plugins.plugins['bob-ledger-tools'].openBeatsSheet({path:" + JSON.stringify(from) + "}).ok");
      await waitForModal(client);
      await focusStem(client, stem);
      await key(client, "Enter");
      await waitForNodeAsync(async () => client.evaluate(`(() => {
        const view = app.workspace.activeLeaf.view;
        return view.file?.path === 'post.md' && view.editor?.getLine(view.editor.getCursor().line) === ${JSON.stringify(heading)};
      })()`), "Enter from " + from + " lands on " + heading);
      const landed = await client.evaluate(`(() => ({ closed: !app.plugins.plugins['bob-ledger-tools'].beatsSheetModal || app.plugins.plugins['bob-ledger-tools'].beatsSheetModal.closed === true,
        editing: app.workspace.activeLeaf.view.editor.hasFocus() }))()`);
      check("enter-opens-the-post-from-" + from, landed.closed && landed.editing, landed);
    }

    // Album links. Jump to link (Ctrl+L) scans the roots below for anchors,
    // badges each one from inside, and follows a hint with a plain click.
    for (const mode of ["live", "reading"]) {
      const opened = await shared.openNote(client, "post.md", mode);
      assert.ok(opened.ok, "open post.md in " + mode);
      const probe = await waitForNodeAsync(async () => {
        const state = await client.evaluate(albumLinkProbe(".bob-cabinet-album-link"));
        return state.found ? state : null;
      }, "the Outline album link in " + mode);
      check("outline-album-link-is-hintable-" + mode, probe.internal && probe.href === "z.md"
        && probe.label === "Beats" && probe.inTrail && !probe.inButton && probe.outlineOpen === "false"
        && probe.linkOverflow === "visible" && probe.linkVisible && probe.badgeVisible, probe);
      if (mode === "live") {
        for (const theme of ["light", "dark"]) {
          await shared.setTheme(client, theme);
          report.screenshots.push(await shared.capture(client, outDir, "outline-album-link-" + theme, 1440, theme, "Outline head with the album link"));
        }
        await shared.setTheme(client, "light");
      }
      const followed = await hintFollow(client, ".bob-cabinet-album-link", "z.md");
      check("outline-album-link-opens-the-album-" + mode, followed.active === "z.md" && followed.sameLeaf
        && followed.outlineBefore === followed.outlineAfter, followed);

      const album = await shared.openNote(client, "z.md", mode);
      assert.ok(album.ok, "open z.md in " + mode);
      const strip = await waitForNodeAsync(async () => {
        const state = await client.evaluate(albumLinkProbe(".bob-album-prose-strip-note"));
        return state.found ? state : null;
      }, "the album's prose strip in " + mode);
      check("album-prose-strip-links-the-post-" + mode, strip.internal && strip.href === "post.md"
        // A bob with prose_align_v1 ends the strip with Align (`⇄ Align N`).
        && /^📝 Feeds .+ · \d+\/\d+ placed( · ⇄ Align( \d+)?)?$/.test(strip.stripText) && strip.stripBeforeSchema
        && strip.linkVisible && strip.badgeVisible, strip);
      if (mode === "live") {
        for (const theme of ["light", "dark"]) {
          await shared.setTheme(client, theme);
          report.screenshots.push(await shared.capture(client, outDir, "album-prose-strip-" + theme, 1440, theme, "Album Card with the prose strip"));
        }
        await shared.setTheme(client, "light");
      }
      const back = await hintFollow(client, ".bob-album-prose-strip-note", "post.md");
      check("album-prose-strip-opens-the-post-" + mode, back.active === "post.md" && back.sameLeaf, back);
      const pointer = await pointerFollow(client, ".bob-cabinet-album-link", "z.md");
      check("outline-album-link-takes-a-pointer-click-" + mode, pointer.active === "z.md" && pointer.sameLeaf
        && pointer.outlineBefore === pointer.outlineAfter, pointer);
    }
    await shared.openNote(client, "post.md", "live");
    await client.evaluate("app.plugins.plugins['bob-ledger-tools'].openBeatsSheet({path:'post.md'}).ok");
    await waitForModal(client);
    const sheetLink = await client.evaluate(`(() => {
      const link = app.plugins.plugins['bob-ledger-tools'].beatsSheetModal.contentEl.querySelector('.bob-beats-sheet-album a.bob-beats-sheet-album-link');
      return link ? { internal: link.classList.contains('internal-link'), href: link.getAttribute('data-href'),
        label: link.querySelector('.bob-album-link-label')?.textContent || '' } : null;
    })()`);
    check("sheet-album-title-is-a-link", sheetLink?.internal && sheetLink.href === "z.md" && sheetLink.label === "Beats", sheetLink);
    await click(client, ".bob-beats-sheet-album-link");
    await waitForNodeAsync(async () => client.evaluate("app.workspace.activeLeaf.view.file?.path === 'z.md'"), "the sheet's album link opens the album");
    check("sheet-album-link-closes-the-sheet", (await sheetState(client)).open === false, await sheetState(client));

    // Merged Outline (bob-cli-y7 merged-outline). A bob with prose_align_v1
    // folds Beats into Outline: one cabinet, beats under their sections.
    if (listed.report?.capabilities?.includes("prose_align_v1")) {
      await shared.openNote(client, "post.md", "live");
      const outlineState = `(() => {
        const card = app.workspace.activeLeaf.view.containerEl.querySelector('.bob-prose-note-card');
        if (!card) return null;
        const head = card.querySelector('.bob-cabinet-head[data-cabinet-head-kind="outline"]');
        return {
          summary: head?.querySelector('.bob-cabinet-summary')?.textContent || '',
          open: head?.querySelector('.bob-cabinet-toggle')?.getAttribute('aria-expanded') || null,
          albumLink: Boolean(head?.querySelector('.bob-cabinet-trail .bob-cabinet-album-link')),
          panels: Array.from(card.querySelectorAll('[data-cabinet-kind]')).map((node) => node.getAttribute('data-cabinet-kind')),
          rows: Array.from(card.querySelectorAll('.bob-outline-entry')).map((row) => row.dataset.outlineRow + ':' + row.dataset.outlineKey),
          beats: Array.from(card.querySelectorAll('.bob-outline-entry .bob-beat')).map((row) => row.dataset.beat + ':' + row.dataset.status),
          memoryCount: card.querySelector('[data-beats-key="outline:s:memory:toggle"]')?.textContent || '',
        };
      })()`;
      const closed = await waitForNodeAsync(async () => {
        const state = await client.evaluate(outlineState);
        return state?.summary ? state : null;
      }, "the merged Outline head");
      check("merged-outline-head-says-sections-and-progress", /^\d+ sections? · \d+ of \d+ placed$/.test(closed.summary)
        && closed.albumLink && closed.open === "false", closed);
      check("merged-outline-retires-the-beats-cabinet", !closed.panels.includes("beats") && closed.panels.includes("outline"), closed);
      await click(client, '.bob-cabinet-head[data-cabinet-head-kind="outline"] .bob-cabinet-toggle');
      const open = await waitForNodeAsync(async () => {
        const state = await client.evaluate(outlineState);
        return state?.rows?.length >= 3 ? state : null;
      }, "the merged Outline rows");
      check("merged-outline-lists-sections-compactly", ["matched:s:intro", "matched:s:memory", "matched:s:runs"]
        .every((row) => open.rows.includes(row)) && open.beats.length === 0 && /^\d+\/\d+ [▸✓]$/.test(open.memoryCount), open);
      await click(client, '[data-beats-key="outline:s:memory:toggle"]');
      const expanded = await waitForNodeAsync(async () => {
        const state = await client.evaluate(outlineState);
        return state?.beats?.length ? state : null;
      }, "Memory's beats under its section");
      for (const theme of ["light", "dark"]) {
        await shared.setTheme(client, theme);
        report.screenshots.push(await shared.capture(client, outDir, "merged-outline-" + theme, 1440, theme, "Merged Outline with Memory's beats"));
      }
      await shared.setTheme(client, "light");
      const target = expanded.beats.map((row) => row.split(":")).find(([, status]) => status === "to_write")?.[0];
      check("merged-outline-has-a-beat-to-place", Boolean(target), expanded);
      await click(client, `[data-beats-key="beat:${target}:placed"]`);
      await waitForFields(vaultDir, { [target]: { status: "placed" } }, "a beat placed from the merged Outline");
      await waitForNodeAsync(async () => client.evaluate(
        `Boolean(app.workspace.activeLeaf.view.containerEl.querySelector('.bob-outline-merged [data-beats-key="notice:undo"]'))`,
      ), "Undo under the merged Outline");
      await click(client, '.bob-outline-merged [data-beats-key="notice:undo"]');
      await waitForFields(vaultDir, { [target]: { status: "to_write" } }, "Undo from the merged Outline");
      check("merged-outline-places-and-undoes-a-beat", readField(vaultDir, target, "status") === "to_write", { target });
      await click(client, '.bob-cabinet-head[data-cabinet-head-kind="outline"] .bob-cabinet-toggle');

      // Align sheet (bob-cli-y7 align-sheet): the post-only "4. Gates" heading
      // becomes an album section on Enter, u puts the album's bytes back, and
      // the post never changes.
      const albumFile = path.join(vaultDir, "z.md");
      const albumBefore = fs.readFileSync(albumFile, "utf8");
      const postBeforeAlign = frontmatterHash(postFile);
      check("align-outline-command-registered", await client.evaluate(
        "Boolean(app.commands.commands['bob-ledger-tools:align-outline'])"), null);
      const chip = await waitForNodeAsync(async () => client.evaluate(`(() => {
        const node = app.workspace.activeLeaf.view.containerEl.querySelector('.bob-cabinet-head[data-cabinet-head-kind="outline"] .bob-cabinet-trail .bob-outline-align-chip');
        const trail = node?.parentNode ? Array.from(node.parentNode.children).map((child) => child.className) : [];
        return node ? { text: node.textContent, trail } : null;
      })()`), "the Outline header's Align chip");
      check("align-chip-follows-the-album-link", chip.text === "⇄ Align 1"
        && chip.trail.findIndex((name) => name.includes("bob-cabinet-album-link")) === chip.trail.findIndex((name) => name.includes("bob-outline-align-chip")) - 1, chip);
      await click(client, '.bob-cabinet-head[data-cabinet-head-kind="outline"] .bob-outline-align-chip');
      const alignState = `(() => {
        const modal = app.plugins.plugins['bob-ledger-tools']?.alignSheetModal;
        const text = (selector) => modal?.contentEl?.querySelector(selector)?.textContent?.replace(/\\s+/g, ' ').trim() || '';
        return {
          open: Boolean(modal) && modal.closed !== true, busy: modal?.busy || '', layer: modal?.layer || null,
          rows: Array.from(modal?.contentEl?.querySelectorAll('[data-align-item]') || []).map((row) => row.dataset.alignItem + ':' + row.dataset.alignKind + ':' + row.dataset.alignAction),
          notice: text('.bob-align-sheet-notice'), refusal: text('.bob-align-sheet-refusal'), empty: text('.bob-align-sheet-empty'),
          status: text('.bob-align-sheet-status'), undo: Boolean(modal?.undo),
        };
      })()`;
      const opened = await waitForNodeAsync(async () => {
        const state = await client.evaluate(alignState);
        return state?.open && state.rows.length ? state : null;
      }, "the Align sheet", 30_000);
      check("align-sheet-offers-the-post-only-heading", opened.rows.length === 1 && /^h\d+:heading:add$/.test(opened.rows[0])
        && /1 change to write/.test(opened.status), opened);
      for (const theme of ["light", "dark"]) {
        await shared.setTheme(client, theme);
        report.screenshots.push(await captureBeats(client, outDir, "align-sheet-" + theme, 1440, theme, "Align sheet with a post-only heading"));
      }
      await shared.setTheme(client, "light");
      await key(client, "Enter");
      const written = await waitForNodeAsync(async () => {
        const state = await client.evaluate(alignState);
        return state?.notice && !state.busy ? state : null;
      }, "the Align write", 60_000);
      const albumAligned = fs.readFileSync(albumFile, "utf8");
      check("align-adds-a-section-for-the-post-only-heading", /Wrote 1 change/.test(written.notice) && written.undo
        && /\n\s+gates:/.test(albumAligned) && /Gates/.test(albumAligned) && !written.refusal, { written, albumAligned });
      check("align-leaves-the-sheet-agreeing", written.rows.length === 0 && /agree/.test(written.empty), written);
      check("align-never-writes-the-post", frontmatterHash(postFile) === postBeforeAlign, { postBeforeAlign });
      await key(client, "u");
      await waitForNode(() => fs.readFileSync(albumFile, "utf8") === albumBefore, "Undo restores the album's bytes", 60_000);
      const undone = await waitForNodeAsync(async () => {
        const state = await client.evaluate(alignState);
        return state && !state.busy && /Undone/.test(state.notice) ? state : null;
      }, "the Align undo notice", 30_000);
      check("align-undo-restores-album-bytes-exactly", fs.readFileSync(albumFile, "utf8") === albumBefore && !undone.undo, undone);
      check("align-undo-never-writes-the-post", frontmatterHash(postFile) === postBeforeAlign, { postBeforeAlign });
      await key(client, "Escape");
      await waitForNodeAsync(async () => !(await client.evaluate(alignState))?.open, "the Align sheet closes on Esc");
    }

    const finalPlanRun = runBob(bob, ["prose", "cues", "post", "-f", "json"], vaultDir, profileDir);
    report.bobRuns.push(finalPlanRun);
    const finalPlan = finalPlanRun.report;
    const decodedIdea = (finalPlan?.sections || []).flatMap((section) => section.anchors || [])
      .flatMap((anchor) => [anchor, ...(anchor.folds || [])])
      .find((beat) => beat.stem === "idea");
    check("bob-prose-cues-decodes-the-saved-plan", finalPlanRun.exitCode === 0
      && finalPlan?.note === "post.md" && decodedIdea?.cue === "a quick Joke about p", finalPlan);
    report.finalPlan = finalPlanRun.report;
    report.noteSafety.postSha256After = frontmatterHash(postFile);
    check("prose-note-bytes-unchanged", report.noteSafety.postSha256Before === report.noteSafety.postSha256After, report.noteSafety);
    const gitDiff = spawnSync("git", ["-C", vaultDir, "diff", "--", "post.md"], { encoding: "utf8" });
    check("prose-note-has-no-git-diff", gitDiff.status === 0 && gitDiff.stdout === "", gitDiff.stdout);
    check("no-console-exceptions", report.consoleExceptions.length === 0, report.consoleExceptions);
    report.childStderr = childErrors.slice(-10);
    successful = true;
  } catch (error) {
    report.error = error?.stack || String(error);
    if (client) {
      try { report.screenshots.push(await captureBeats(client, outDir, "beats-e2e-failure", 1440, "light", "failure state")); }
      catch (shotError) { report.screenshotError = String(shotError?.message || shotError); }
    }
  } finally {
    if (client) client.close();
    if (child && child.exitCode == null) {
      try { child.kill("SIGTERM"); } catch (_) {}
      await shared.sleep(250);
      if (child.exitCode == null) { try { child.kill("SIGKILL"); } catch (_) {} }
    }
    report.finishedAt = new Date().toISOString();
    report.pass = successful;
    report.assertionCounts = report.assertions.reduce((counts, row) => {
      counts[row.status] = (counts[row.status] || 0) + 1;
      return counts;
    }, {});
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    scratchLifecycle.finishScratch(scratchRun, { success: successful });
  }
  process.stdout.write((report.pass ? "PASS" : "FAIL") + " Beats sheet live Obsidian e2e " + JSON.stringify(report.assertionCounts) + "\n");
  process.stdout.write("Report: " + reportPath + "\nScreenshots: " + outDir + "\n");
  if (!report.pass) {
    if (report.error) process.stderr.write(report.error + "\n");
    process.exitCode = 1;
  }
}

async function main(argv) {
  let args;
  try { args = parseArgs(argv); }
  catch (error) { process.stderr.write(String(error.message || error) + "\n" + HELP + "\n"); process.exitCode = 2; return; }
  if (args.help) { process.stdout.write(HELP + "\n"); return; }
  if (args.selfTest) { selfTest(); return; }
  await run(args);
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = { fixtureNotes, parseArgs, readField, selfTest };
