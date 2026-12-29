"use strict";
// Computed-style + screenshot acceptance for task-anatomy marks. The parent
// runner owns a disposable vault; all note writes below stay in that fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CASES = ["light", "dark"].flatMap((theme) => ["live", "reading"].map((mode) => ({
  name: "task anatomy " + theme + " " + mode, theme, mode,
})));

const SCREENSHOT_CASES = ["light", "dark"].flatMap((theme) => ["live", "reading"].map((mode) => ({
  name: "task anatomy screenshot task " + theme + " " + mode, theme, mode,
})));

const SOURCE = [
  "# Task anatomy marks",
  "",
  "- [ ] #task Open owner ^anatomy",
  "\t```sase",
  "\t#plan",
  "\t- **WORK LOG**",
  "\t```",
  "  - 🅰️ **ANSWER:** *2026-11-29 10:11* — Use the lifecycle engine",
  "  - ⚠️ AGENT: the task is blocked (dep) · unblock it, or remove the tag",
  "  - Ordinary note stays dotted",
  "  - [ ] Requirement",
  "    ```sase",
  "    #nested",
  "    ```",
  "    - Requirement note stays dotted",
  "  - **Notes**",
  "    - Drawer note stays dotted",
  "    - ⚠️ AGENT: filed copy stays dotted · until Bob removes it",
  "    - *2026-11-29 10:11* — Stamped drawer note stays dotted",
  "    - [ ] Checklist stays native",
  "  - ⛓️ **DEPENDS ON:** [[#^dependency]]",
  "  - 🪢 **LINKS:** [[#^relation]]",
  "  - 🧱 **BLOCKS:** [[#^blocked]]",
  "  - 🪢 **LINKED FROM:** [[#^backlink]]",
  "  - 🧱 **MOVED:** [[#^moved]]",
  "  - 🧩 **Sub-projects:** [[#^subproject]]",
  "  - [[mail/thread|✉️ Mail thread]]",
  "  - 🗓️ **SCHEDULE LOG**",
  "    - 2026-11-29 10:11 — schedule one",
  "    - 2026-11-28 09:10 — schedule two",
  "  - 🛠️ **WORK LOG**",
  "    - 2026-11-29 10:11 — work entry",
  "  - 🥀 **ROTTEN LOG**",
  "    - 2026-11-29 10:11 — rotten entry",
  "  - 📬 **REOPEN LOG**",
  "    - 2026-11-29 10:11 — reopen entry",
  "- [x] #task Done owner ^done",
  "  - ~~~sase",
  "    #research_swarm",
  "    ~~~",
  "  - 🗓️ **SCHEDULE LOG**",
  "    - 2026-11-29 10:11 — done entry",
  "- [-] #task Cancelled owner ^cancelled",
  "  - ❌ **CANCEL LOG**",
  "    - 2026-11-29 10:11 — cancelled entry",
  "",
  "End of anatomy sheet.",
].join("\n");

// The reference screenshot's task (~/tmp/screenshots/20261201_101300.png),
// byte for byte from the vault, with its LINKED FROM targets seeded below.
const SCREENSHOT_TASK = [
  "- [ ] #task Rank each task link with a number starting at 1! [fresh:: 2026-11-29] [keeps:: 1] [created::2026-11-20] [priority:: high] ^ranked-task-links",
  "\t- 🪢 **LINKED FROM:** [[done/bob_done#^current-intentions]] (superseded by) • [[done/bob_done#^forever-checklist]] (superseded by)",
  "\t- [ ] Every next task should be required to have a rank too?!",
  "\t\t- WIP task ranks should be optional (only when rolled) and removed when refreshed!",
  "\t- **Notes**",
  "\t\t- This should work well with [[bob#^numbered-capture-refs]]!",
  "\t- 🗓️ **SCHEDULE LOG**",
  "\t\t- _2026-11-26 → 2026-11-21_ — 🍅 pulled into today's Pomodoro",
  "\t\t- *2026-11-26* — 🎲 P0 → P1 · in **6** (3–8) days",
  "\t- 🥀 **ROTTEN LOG**",
  "\t\t- *2026-11-29 10:11* — 🤷 no reason given · kept 1× at P1",
  "\t\t- *2026-11-26* — 🍂 Next → Ready · after 2 keeps",
  "\t\t- *2026-11-25* — 🤷 no reason given · kept 2× in Next",
  "\t\t- *2026-11-23* — 🤷 no reason given · kept 1× in Next",
];
const SCREENSHOT_SOURCE = ["# Screenshot task", "", ...SCREENSHOT_TASK, ""].join("\n");
const SCREENSHOT_TARGETS_PATH = "done/bob_done.md";
const SCREENSHOT_TARGETS = [
  "# bob done",
  "",
  "- [-] #task Add support for \"current intentions\"! [fresh:: 2026-11-20] [created::2026-11-19] [priority:: high] [cancelled:: 2026-11-20] ^current-intentions",
  "\t- 🪢 **LINKS:** superseded by [[task-reqs-fixture#^ranked-task-links]]",
  "- [-] #task Add \"forever checklist” to bob-capture-app to replace need for notebook?! [fresh:: 2026-11-18] [created::2026-11-17] [priority:: high] [scheduled:: 2026-11-21] [cancelled:: 2026-11-21] ^forever-checklist",
  "\t- 🪢 **LINKS:** superseded by [[task-reqs-fixture#^ranked-task-links]]",
  "",
].join("\n");

// Notes the screenshot task must keep dotted, and the rows that must not.
const SCREENSHOT_DOTTED = [
  "WIP task ranks should be optional",
  "This should work well with",
];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evaluate = (client, fn, arg) => client.evaluate(
  "(" + fn.toString() + ")(" + JSON.stringify(arg === undefined ? null : arg) + ")",
);

// In-page: every list row of the active view with its native-dot state,
// anatomy attributes, slot glyph geometry, and computed ink contrast.
function pageRows() {
  const view = window.app.workspace.activeLeaf.view;
  const root = view.contentEl;
  const activeMode = typeof view.getMode === "function" ? view.getMode() : "";
  const isLive = activeMode ? activeMode === "source" : Boolean(root.querySelector(".cm-line"));
  const transparent = (color) => !color || color === "transparent" || /rgba\([^)]*,\s*0\)$/.test(color);
  // Obsidian draws the list dot as `.list-bullet::after`; Reading view may
  // also expose `li::marker`.
  const dotVisible = (bullet, li) => {
    if (bullet) {
      const style = getComputedStyle(bullet);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
      const after = getComputedStyle(bullet, "::after");
      if (after.display !== "none" && !transparent(after.backgroundColor) && parseFloat(after.width) > 0) return true;
      return !transparent(style.color) && (bullet.textContent || "").trim() !== "";
    }
    if (li && getComputedStyle(li).listStyleType !== "none") {
      return !transparent(getComputedStyle(li, "::marker").color);
    }
    return false;
  };
  const parseRgb = (color) => {
    const match = String(color || "").match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(",").map((part) => parseFloat(part));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const background = (() => {
    let node = isLive ? root.querySelector(".cm-content") : root.querySelector(".markdown-preview-view");
    while (node && node.nodeType === 1) {
      const color = getComputedStyle(node).backgroundColor;
      if (!transparent(color)) return parseRgb(color);
      node = node.parentElement;
    }
    return document.body.classList.contains("theme-dark") ? { r: 30, g: 30, b: 30, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  })();
  const luminance = ({ r, g, b }) => {
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (ink, opacity) => {
    const color = parseRgb(ink);
    if (!color || !background) return 0;
    const alpha = Math.max(0, Math.min(1, (color.a == null ? 1 : color.a) * (Number.isFinite(opacity) ? opacity : 1)));
    const mixed = {
      r: color.r * alpha + background.r * (1 - alpha),
      g: color.g * alpha + background.g * (1 - alpha),
      b: color.b * alpha + background.b * (1 - alpha),
    };
    const a = luminance(mixed);
    const b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const parseGeometry = (image, width, height, em, maskSize) => {
    if (!image || image === "none" || !width || !height || !em) return null;
    const match = String(image).match(/url\(["']?(.*?)["']?\)/);
    if (!match) return null;
    let svgText = match[1];
    try {
      if (svgText.includes("%3C")) svgText = decodeURIComponent(svgText);
    } catch (_) { return null; }
    const start = svgText.indexOf("<svg");
    if (start < 0) return null;
    const doc = new DOMParser().parseFromString(svgText.slice(start), "image/svg+xml");
    if (doc.querySelector("parsererror")) return null;
    const svg = doc.querySelector("svg");
    if (!svg) return null;
    const viewBox = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    const stroke = parseFloat(svg.getAttribute("stroke-width"));
    if (viewBox.length !== 4 || !(viewBox[2] > 0) || !(viewBox[3] > 0) || !(stroke > 0)) return null;
    const dimensions = String(maskSize || "contain").match(/([\d.]+)px(?:\s+([\d.]+)px)?/);
    const glyphWidth = dimensions ? Number(dimensions[1]) : width;
    const glyphHeight = dimensions ? Number(dimensions[2] || dimensions[1]) : height;
    const scale = Math.min(glyphWidth / viewBox[2], glyphHeight / viewBox[3]);
    return { viewBox: viewBox.join(" "), stroke, glyphWidth, glyphHeight, renderedStrokeEm: stroke * scale / em };
  };
  const rect = (el) => {
    if (!el) return null;
    const box = el.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height, width: box.width };
  };
  const all = [...root.querySelectorAll(isLive ? ".cm-line.HyperMD-list-line, .cm-line[data-bob-anatomy-role]" : ".markdown-preview-view li")]
    .filter((el) => el.getBoundingClientRect().height);
  const lists = all.map((row) => {
    const marker = isLive ? row.querySelector(".cm-formatting-list, .bob-anatomy-sase-marker") : null;
    const bullet = isLive
      ? row.querySelector(".cm-formatting-list .list-bullet")
      : row.querySelector(":scope > .list-bullet");
    const pseudo = marker ? getComputedStyle(marker, "::before") : getComputedStyle(row, "::before");
    const role = row.getAttribute("data-bob-anatomy-role") || "";
    const kind = row.getAttribute("data-bob-anatomy-kind") || "";
    const header = row.querySelector(".cm-strong, :scope > strong, :scope > p > strong");
    const headerStyle = header ? getComputedStyle(header) : null;
    const textStyle = getComputedStyle(row);
    const boxW = parseFloat(pseudo.width) || 0;
    const boxH = parseFloat(pseudo.height) || 0;
    const fontSize = parseFloat(getComputedStyle(marker || row).fontSize) || 16;
    const mask = pseudo.webkitMaskImage || pseudo.maskImage || pseudo.mask;
    const maskSize = pseudo.webkitMaskSize || pseudo.maskSize;
    const label = row.querySelector(":scope .bob-dep-label");
    const labelEmoji = label ? label.querySelector(".bob-link-label-emoji") : null;
    const sourceEmoji = row.querySelector('span[data-bob-anatomy-source-emoji="true"]');
    const flair = role === "sase-block" && row.querySelector(".code-block-flair");
    // Own visible text: nested lists excluded, display:none spans skipped.
    let visible = "";
    if (isLive) visible = row.innerText || "";
    else {
      for (const child of row.childNodes) {
        if (child.nodeType === 3) visible += child.nodeValue;
        else if (child.nodeType === 1 && !/^(UL|OL)$/.test(child.tagName)
          && getComputedStyle(child).display !== "none") visible += child.innerText || "";
      }
    }
    const opacity = parseFloat(pseudo.opacity);
    let ownText = "";
    if (isLive) ownText = row.textContent || "";
    else {
      for (const child of row.childNodes) {
        if (child.nodeType === 3) ownText += child.nodeValue;
        else if (child.nodeType === 1 && !/^(UL|OL)$/.test(child.tagName)) ownText += child.textContent || "";
      }
    }
    return {
      role,
      kind,
      origin: row.getAttribute("data-bob-anatomy-origin") || "",
      state: row.getAttribute("data-bob-anatomy-owner-state") || "",
      count: row.getAttribute("data-bob-anatomy-count") || "",
      text: ownText.slice(0, 120),
      visible: visible.slice(0, 200),
      flairVisible: Boolean(flair && getComputedStyle(flair).opacity !== "0" && !transparent(getComputedStyle(flair).color)),
      code: role === "sase-block" ? row.querySelector(":scope > pre > code")?.textContent : undefined,
      containsSourceEmoji: /[🅰❌🗓🛠🥀📬⛓🪢🔗🧱🚧🧩✉]/u.test(visible),
      emojiDisplay: sourceEmoji ? getComputedStyle(sourceEmoji).display : "",
      labelEmojiDisplay: labelEmoji ? getComputedStyle(labelEmoji).display : "",
      dot: dotVisible(bullet, isLive ? null : row),
      mask: mask && mask !== "none" ? mask : "",
      boxW,
      boxH,
      fontSize,
      geometry: parseGeometry(mask, boxW, boxH, fontSize, maskSize),
      ink: pseudo.backgroundColor,
      opacity,
      contrast: mask && mask !== "none" ? contrast(pseudo.backgroundColor, opacity) : 0,
      textColor: textStyle.color,
      textContrast: contrast(textStyle.color),
      headerWeight: headerStyle ? headerStyle.fontWeight : "",
      headerSize: headerStyle ? parseFloat(headerStyle.fontSize) : 0,
      headerColor: headerStyle ? headerStyle.color : "",
      headerContrast: headerStyle ? contrast(headerStyle.color) : 0,
      folded: row.classList.contains("is-collapsed")
        || Boolean(row.querySelector(".cm-fold-indicator.is-collapsed")),
      after: getComputedStyle(row, "::after").content,
      marker: rect(marker || bullet),
      height: row.getBoundingClientRect().height,
      label: rect(label),
      widget: rect(row.querySelector(".bob-dep-row")),
      chipped: Boolean(row.querySelector(".bob-dep-row") || row.classList.contains("bob-dep-row")),
    };
  });
  const rows = lists.filter((row) => row.role);
  const findTextRow = (needle) => lists.find((row) => row.text.includes(needle)) || null;
  const note = findTextRow("Ordinary note stays dotted");
  const req = root.querySelector('[data-bob-req="true"]');
  const drawer = root.querySelector('[data-bob-drawer="true"]');
  let diamond = null;
  if (req) {
    const target = req.querySelector("input.task-list-item-checkbox")
      || req.querySelector(".bob-req-mark")
      || req;
    const style = getComputedStyle(target, "::before");
    const width = parseFloat(style.width) || 0;
    const height = parseFloat(style.height) || 0;
    const size = parseFloat(getComputedStyle(target).fontSize) || 16;
    const image = style.webkitMaskImage || style.maskImage || style.mask;
    diamond = parseGeometry(image, width, height, size);
  }
  return {
    rows,
    lists: lists.map((row) => ({
      text: row.text.slice(0, 100), role: row.role, dot: row.dot, height: row.height,
      textColor: row.textColor, textContrast: row.textContrast,
      headerSize: row.headerSize, headerWeight: row.headerWeight, headerContrast: row.headerContrast,
    })),
    live: isLive,
    activeMode,
    noteVisible: Boolean(note && note.dot),
    req: Boolean(req),
    drawer: Boolean(drawer),
    diamond,
    bodyGate: document.body.classList.contains("bob-task-anatomy-marks"),
  };
}

async function toggleReadingFold(client, kind) {
  const target = await evaluate(client, (wantedKind) => {
    const row = [...window.app.workspace.activeLeaf.view.contentEl.querySelectorAll(
      'li[data-bob-anatomy-role="log-header"]',
    )].find((candidate) =>
      candidate.getAttribute("data-bob-anatomy-kind") === wantedKind
      && candidate.getAttribute("data-bob-anatomy-owner-state") === "open",
    );
    const control = row && row.querySelector(".collapse-indicator, .collapse-icon");
    if (!control) return null;
    const rect = control.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
  }, kind);
  assert.ok(target && target.width > 0 && target.height > 0, "Reading view exposes a native log fold control");
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x, y: target.y, button: "left", clickCount: 1 });
  await pause(450);
}

async function captureShot(client, args, name, clipToView) {
  if (!args || !args.report) return null;
  const filename = path.join(path.dirname(path.resolve(args.report)), name + ".png");
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const params = { format: "png" };
  if (clipToView) {
    const clip = await evaluate(client, () => {
      const el = window.app.workspace.activeLeaf.view.containerEl;
      const box = el.getBoundingClientRect();
      return { x: box.left, y: box.top, width: box.width, height: box.height };
    });
    if (clip && clip.width > 0 && clip.height > 0) params.clip = { ...clip, scale: 1 };
  }
  const shot = await client.call("Page.captureScreenshot", params);
  const bytes = Buffer.from(shot.data, "base64");
  fs.writeFileSync(filename, bytes);
  assert.ok(bytes.length > 800, "screenshot is empty");
  assert.equal(bytes[0], 0x89, "screenshot is not a PNG");
  return filename;
}

async function prepare(client, entry, { setDoc, setMode }, source, gate, caret) {
  await evaluate(client, async ({ theme, gate: wantGate }) => {
    const file = window.app.vault.getAbstractFileByPath("task-reqs-fixture.md");
    const leaf = window.app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    document.body.classList.toggle("theme-dark", theme === "dark");
    document.body.classList.toggle("theme-light", theme === "light");
    const view = leaf.view;
    await view.setState({ ...view.getState(), mode: "source", source: false }, { history: false });
    const plugin = window.app.plugins.plugins["bob-ledger-tools"];
    if (!plugin || typeof plugin.toggleTaskAnatomyMarks !== "function") {
      throw new Error("bob-ledger-tools anatomy marks did not load");
    }
    if ((plugin.taskAnatomyMarksEnabled !== false) !== wantGate) await plugin.toggleTaskAnatomyMarks();
    if (plugin.taskReqMarksEnabled === false) plugin.toggleTaskReqMarks();
    if (plugin.taskDrawerMarksEnabled === false) plugin.toggleTaskDrawerMarks();
    if (view.editor && view.editor.focus) view.editor.focus();
  }, { theme: entry.theme, gate });
  await setMode(client, false, true);
  await pause(300);
  await setDoc(client, source, caret || [0, 0]);
  if (entry.mode === "reading") {
    await evaluate(client, async () => {
      const view = window.app.workspace.activeLeaf.view;
      await view.save();
      await view.setState({ ...view.getState(), mode: "preview" }, { history: false });
    });
  }
}

const KIND_ORIGIN = {
  "depends-on": "authored",
  links: "authored",
  blocks: "generated",
  "linked-from": "generated",
  moved: "frozen",
  subprojects: "legacy",
};

function assertSlotGlyph(row, diamond, label, glyphScale = 1) {
  assert.equal(row.dot, false, label + " native dot is hidden");
  assert.ok(row.geometry && row.geometry.viewBox === "0 0 16 16", label + " SVG uses the 16×16 family");
  assert.equal(row.geometry.stroke, 1.75, label + " SVG stroke width");
  assert.ok(Math.abs(row.boxW - row.fontSize * 0.95) < 0.6, label + " glyph sits in the 0.95em slot");
  if (glyphScale !== 1) {
    assert.ok(Math.abs(row.geometry.glyphWidth - row.fontSize * glyphScale) < 0.6, label + " glyph uses the reduced mask size");
  }
  const expectedStroke = diamond.renderedStrokeEm * glyphScale / 0.95;
  const strokeDelta = Math.abs(row.geometry.renderedStrokeEm - expectedStroke) / expectedStroke;
  assert.ok(strokeDelta <= 0.05, label + " glyph stroke is within 5% of the scaled diamond");
}

// The letter A in the marker slot, with its emoji hidden at rest.
function assertAnswerMark(row, diamond, ownerState) {
  const label = ownerState + " answer";
  assert.ok(row, "missing the " + label + " row");
  assertSlotGlyph(row, diamond, label);
  assert.ok(row.mask.includes("M3.5 13 8 3l4.5 10 M5.1 9.5h5.8"), label + " wears the letter A");
  assert.equal(row.containsSourceEmoji, false, label + " emoji is hidden at rest: " + row.visible);
  assert.match(row.visible, /ANSWER:/, label + " keeps its label");
  const fade = ownerState === "open" ? 1 : 0.58;
  assert.ok(Math.abs(row.opacity - fade) < 0.001, label + " fades with its task: " + row.opacity);
}

async function run(client, entry, { setDoc, setMode, waitFor, args }) {
  await client.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 1350, deviceScaleFactor: 1, mobile: false,
  });
  await prepare(client, entry, { setDoc, setMode }, SOURCE, true);
  const scheduleLine = SOURCE.split("\n").findIndex((line) => line.includes("SCHEDULE LOG"));
  const movedLine = SOURCE.split("\n").findIndex((line) => line.includes("MOVED:"));
  const saseLine = SOURCE.split("\n").findIndex((line) => line.includes("```sase"));
  await waitFor(client, "(" + pageRows.toString() + ")()", (state) =>
    state && state.rows && state.rows.filter((row) => row.role === "log-header").length === 6
      && state.rows.filter((row) => row.role === "log-entry").length === 7
      && state.rows.filter((row) => row.role === "link").length === 6
      && state.rows.filter((row) => row.role === "answer").length === 1
      && state.rows.filter((row) => row.role === "warning").length === 1
      && state.rows.filter((row) => row.role === "wire").length === 1
      && state.rows.filter((row) => row.role === "sase-block").length === 2,
  "all managed rows annotated", 12000);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await pause(400);
  const state = await evaluate(client, pageRows);
  const evidence = {
    theme: entry.theme,
    mode: entry.mode,
    live: state.live,
    activeMode: state.activeMode,
    bodyGate: state.bodyGate,
    rows: state.rows.map((row) => ({
      role: row.role, kind: row.kind, origin: row.origin, state: row.state, count: row.count,
      dot: row.dot, visible: row.visible, height: row.height, containsSourceEmoji: row.containsSourceEmoji,
      emojiDisplay: row.emojiDisplay, labelEmojiDisplay: row.labelEmojiDisplay,
      boxW: row.boxW, fontSize: row.fontSize, geometry: row.geometry, ink: row.ink,
      opacity: row.opacity, contrast: row.contrast, textContrast: row.textContrast,
      headerWeight: row.headerWeight, headerSize: row.headerSize, headerContrast: row.headerContrast,
      folded: row.folded, after: row.after, chipped: row.chipped,
    })),
    lists: state.lists,
    noteVisible: state.noteVisible,
    req: state.req,
    drawer: state.drawer,
    diamond: state.diamond,
  };
  try {
    await captureShot(client, args, "anatomy-" + entry.theme + "-" + entry.mode, false);
    assert.equal(state.bodyGate, true);
    assert.equal(state.live, entry.mode === "live");
    assert.equal(state.noteVisible, true, "authored note bullets keep their native dot");
    assert.equal(state.req, true, "the existing requirement mark remains present");
    assert.equal(state.drawer, true, "the existing drawer tray remains present");
    assert.ok(state.diamond && state.diamond.renderedStrokeEm > 0, "diamond stroke is available");
    const dotted = state.lists.filter((row) => row.dot).map((row) => row.text);
    assert.ok(dotted.some((text) => text.includes("Ordinary note stays dotted")), "loose note keeps its dot");
    assert.ok(dotted.some((text) => text.includes("Requirement note stays dotted")), "req note keeps its dot");
    assert.ok(dotted.some((text) => text.includes("Drawer note stays dotted")), "drawer note keeps its dot");
    assert.ok(dotted.some((text) => text.includes("Stamped drawer note stays dotted")), "stamped drawer note keeps its dot");
    assert.ok(state.lists.filter((row) => row.role).every((row) => !row.dot), "no managed row wears the default dot");

    const byKey = new Map(state.rows.map((row) => [row.role + "/" + row.kind + "/" + row.state, row]));
    const recipes = state.rows.filter((row) => row.role === "sase-block");
    assert.equal(recipes.length, 2, "only direct openers have a mark");
    for (const [owner, payload] of [["open", "#plan\n- **WORK LOG**"], ["done", "#research_swarm"]]) {
      const row = byKey.get("sase-block//" + owner);
      assert.ok(row, owner + " owner has a recipe");
      assertSlotGlyph(row, state.diamond, owner + " recipe");
      assert.ok(row.mask.includes("M6 3.5 1.5 8l4.5 4.5 M10 3.5l4.5 4.5L10 12.5"), "code brackets mask");
      const expectedOpacity = 0.95 * (owner === "open" ? 1 : 0.58);
      assert.ok(Math.abs(row.opacity - expectedOpacity) < 0.001, "recipe inherits closed-owner fade");
      if (state.live) {
        assert.doesNotMatch(row.visible, /`{3,}|~{3,}/, "opener hidden at rest");
        assert.equal(row.flairVisible, false, "no duplicate language label");
      } else {
        assert.equal(row.code?.trim(), payload, "Reading view preserves the code in its slot");
      }
    }
    const expectedHeaders = [
      ["schedule", "open", "2"],
      ["work", "open", "1"],
      ["rotten", "open", "1"],
      ["reopen", "open", "1"],
      ["schedule", "done", "1"],
      ["cancel", "cancelled", "1"],
    ];
    for (const [kind, ownerState, count] of expectedHeaders) {
      const row = byKey.get("log-header/" + kind + "/" + ownerState);
      assert.ok(row, "missing " + kind + " log header for " + ownerState);
      assert.equal(row.count, count, kind + " direct folded-entry count");
      assertSlotGlyph(row, state.diamond, kind + " header", 0.8);
      if (ownerState === "open") {
        assert.ok(row.headerSize > 0 && row.headerSize < 16, kind + " label is smaller than body text");
        assert.equal(row.headerWeight, "500", kind + " label uses medium weight");
        assert.ok(row.headerContrast >= 4.5, kind + " header label remains readable");
        assert.equal(row.containsSourceEmoji, false, kind + " leading emoji is hidden at rest");
        if (entry.mode === "reading") assert.equal(row.emojiDisplay, "none", kind + " Reading-view emoji wrapper is hidden");
      } else {
        assert.ok(row.opacity <= 0.6, kind + " closed-owner glyph is faded");
      }
    }
    const entries = state.rows.filter((row) => row.role === "log-entry");
    assert.equal(entries.length, 7);
    assert.ok(entries.every((row) => !row.dot), "every log entry hides the native dot");
    assert.ok(entries.every((row) => row.geometry && row.geometry.stroke === 1.75), "every log entry uses the shared tick family");
    const drawerLabel = state.lists.find((row) => row.text.includes("Notes") && row.headerSize > 0);
    const drawerNote = state.lists.find((row) => row.text.includes("Drawer note stays dotted"));
    assert.ok(drawerLabel && drawerNote, "drawer title and note are measurable");
    assert.ok(entries.every((row) => row.textContrast < drawerNote.textContrast && row.textContrast >= 4.5), "log row text is quieter than drawer notes and remains readable");
    const openHeader = state.rows.find((row) => row.role === "log-header" && row.state === "open");
    assert.ok(openHeader.headerSize < drawerLabel.headerSize, "log label is smaller than drawer label");
    assert.ok(Number(openHeader.headerWeight) < Number(drawerLabel.headerWeight), "log label is lighter than drawer label");
    assert.ok(openHeader.headerContrast < drawerLabel.headerContrast, "log label has lower ink contrast than drawer label");
    if (entry.mode === "live") {
      const drawerHeader = state.lists.find((row) => row.text.includes("Notes") && row.headerSize > 0);
      assert.equal(openHeader.height, drawerHeader.height, "log and drawer headers keep the same row height");
    }

    for (const [kind, origin] of Object.entries(KIND_ORIGIN)) {
      const row = byKey.get("link/" + kind + "/open");
      assert.ok(row, "missing " + kind + " link row");
      assert.equal(row.origin, origin, kind + " origin");
      assertSlotGlyph(row, state.diamond, kind + " link");
      assert.equal(row.containsSourceEmoji, false, kind + " link emoji is hidden at rest: " + row.visible);
      if (row.labelEmojiDisplay) assert.equal(row.labelEmojiDisplay, "none", kind + " chip label emoji is hidden");
    }
    assertAnswerMark(byKey.get("answer//open"), state.diamond, "open");
    const warning = byKey.get("warning/agent/open");
    assertSlotGlyph(warning, state.diamond, "warning");
    assert.ok(warning.mask.includes("M8 2.6 14.2 13.2H1.8Z M8 6.6v3 M8 11.4v.1"), "warning wears the triangle");
    assert.doesNotMatch(warning.visible, /⚠/u, "warning emoji is hidden at rest");
    assert.match(warning.visible, /AGENT: the task is blocked/, "warning keeps its label and text");
    assert.equal(warning.ink, byKey.get("answer//open").ink, "a warning asks to be read as an answer does");
    assert.equal(warning.contrast, byKey.get("answer//open").contrast, "a warning is as strong as an answer");
    assert.ok(dotted.some((text) => text.includes("filed copy stays dotted")), "the same text in a drawer is a note");
    const wire = state.rows.find((row) => row.role === "wire");
    assertSlotGlyph(wire, state.diamond, "wire");
    assert.equal(wire.containsSourceEmoji, false, "wire alias envelope emoji is hidden at rest");
    assert.match(wire.visible, /Mail thread/, "wire alias text stays readable");

    // Hierarchy = actionability, by computed ink contrast against the pane.
    const tier = (predicate, label) => {
      const row = state.rows.find((candidate) => candidate.state === "open" && predicate(candidate));
      assert.ok(row && row.contrast > 1, label + " tier ink is measurable");
      return row.contrast;
    };
    const ladder = [
      ["answer", tier((row) => row.role === "answer", "answer")],
      ["link-authored", tier((row) => row.role === "link" && row.origin === "authored", "link-authored")],
      ["sase-block", tier((row) => row.role === "sase-block", "sase-block")],
      ["log-header", tier((row) => row.role === "log-header", "log-header")],
      ["link-generated", tier((row) => row.role === "link" && row.origin === "generated", "link-generated")],
      ["link-frozen", tier((row) => row.role === "link" && row.origin === "frozen", "link-frozen")],
      ["log-entry", tier((row) => row.role === "log-entry", "log-entry")],
    ];
    evidence.ladder = ladder;
    for (let index = 1; index < ladder.length; index += 1) {
      assert.ok(ladder[index - 1][1] > ladder[index][1], ladder[index - 1][0] + " outranks " + ladder[index][0] + " by ink contrast");
    }

    if (entry.mode === "live") {
      await evaluate(client, (line) => {
        const editor = window.app.workspace.activeLeaf.view.editor;
        editor.setCursor({ line, ch: 4 });
        editor.focus();
      }, saseLine);
      await waitFor(client, "(" + pageRows.toString() + ")()", (next) => next.rows.some((row) =>
        row.role === "sase-block" && row.state === "open" && row.visible.includes("```sase") && !row.mask),
      "caret reveals the original bare opener", 4000);
      const sourceLine = SOURCE.split("\n")[scheduleLine];
      assert.match(sourceLine, /🗓️ \*\*SCHEDULE LOG\*\*/, "source keeps the log emoji and bold delimiters");
      for (const [line, role, kind] of [[scheduleLine, "log-header", "schedule"], [movedLine, "link", "moved"]]) {
        await evaluate(client, (target) => {
          const view = window.app.workspace.activeLeaf.view;
          view.editor.setCursor({ line: target, ch: 8 });
          view.editor.focus();
        }, line);
        await pause(400);
        const caret = await evaluate(client, pageRows);
        const row = caret.rows.find((candidate) => candidate.role === role && candidate.kind === kind && candidate.state === "open");
        assert.ok(row && row.containsSourceEmoji, kind + " caret line restores its leading emoji");
        assert.equal(row.dot, true, kind + " caret line restores the native marker");
        if (kind === "schedule") assert.ok(row.headerSize < 16, "caret line keeps the archive label small");
      }
      await evaluate(client, (line) => {
        const view = window.app.workspace.activeLeaf.view;
        view.editor.setCursor({ line, ch: 8 });
      }, scheduleLine);
      await client.evaluate('window.app.commands.executeCommandById("editor:toggle-fold")');
    } else {
      await toggleReadingFold(client, "schedule");
    }
    await waitFor(client, "(" + pageRows.toString() + ")()", (next) => {
      const folded = next && next.rows && next.rows.find((row) =>
        row.role === "log-header" && row.kind === "schedule" && row.state === "open",
      );
      return folded && folded.folded && folded.after.includes("2");
    }, "folded log header shows its direct-entry count", 8000);
    if (entry.mode === "live") {
      await evaluate(client, (line) => {
        const view = window.app.workspace.activeLeaf.view;
        view.editor.setCursor({ line, ch: 0 });
        view.editor.focus();
      }, SOURCE.split("\n").length - 1);
      await pause(250);
    }
    await captureShot(client, args, "anatomy-" + entry.theme + "-" + entry.mode + "-folded", false);
    if (entry.mode === "live") {
      await evaluate(client, (line) => {
        const view = window.app.workspace.activeLeaf.view;
        view.editor.setCursor({ line, ch: 8 });
        view.editor.focus();
      }, scheduleLine);
      await client.evaluate('window.app.commands.executeCommandById("editor:toggle-fold")');
    } else {
      await toggleReadingFold(client, "schedule");
    }
    await pause(250);

    const beforeOff = await evaluate(client, async () => {
      const view = window.app.workspace.activeLeaf.view;
      if (view.getMode && view.getMode() === "source") await view.save();
      return window.app.vault.read(view.file);
    });
    assert.equal(beforeOff, SOURCE, "task anatomy rendering does not change saved Markdown");
    await evaluate(client, async () => {
      await window.app.plugins.plugins["bob-ledger-tools"].toggleTaskAnatomyMarks();
    });
    await pause(600);
    const off = await evaluate(client, pageRows);
    assert.equal(off.bodyGate, false, "toggle-off removes the body gate");
    assert.equal(off.rows.length, 0, "toggle-off removes every anatomy row attribute");
    assert.equal(await evaluate(client, () => Boolean(window.app.workspace.activeLeaf.view.contentEl
      .querySelector(".bob-anatomy-sase-marker"))), false, "toggle-off removes opener widgets");
    const nativeHeader = off.lists.find((row) => row.text.includes("SCHEDULE LOG"));
    const nativeEntry = off.lists.find((row) => row.text.includes("schedule one"));
    const nativeDrawerLabel = off.lists.find((row) => row.text.includes("Notes") && row.headerSize > 0);
    const nativeDrawerNote = off.lists.find((row) => row.text.includes("Drawer note stays dotted"));
    assert.ok(nativeHeader && nativeDrawerLabel && nativeEntry && nativeDrawerNote, "toggle-off exposes native log and drawer styles");
    assert.equal(nativeHeader.headerSize, nativeDrawerLabel.headerSize, "toggle-off restores native header size");
    assert.equal(nativeHeader.headerWeight, nativeDrawerLabel.headerWeight, "toggle-off restores native header weight");
    assert.equal(nativeEntry.textColor, nativeDrawerNote.textColor, "toggle-off restores native log row ink");
    const managed = ["SCHEDULE LOG", "MOVED:", "Sub-projects:", "Mail thread"];
    for (const needle of managed) {
      const row = off.lists.find((candidate) => candidate.text.includes(needle));
      assert.ok(row && row.dot, needle + " row wears the native dot with the toggle off");
    }
    const restored = await evaluate(client, () => {
      const root = window.app.workspace.activeLeaf.view.contentEl;
      const rows = [...root.querySelectorAll(".cm-line, .markdown-preview-view li")];
      const own = (needle) => {
        const row = rows.find((candidate) => (candidate.textContent || "").includes(needle));
        return row ? row.innerText || "" : "";
      };
      const label = root.querySelector(".bob-link-label-emoji");
      return {
        schedule: own("SCHEDULE LOG").includes("🗓"),
        moved: own("MOVED:").includes("🧱"),
        wire: own("Mail thread").includes("✉"),
        label: label ? getComputedStyle(label).display !== "none" : null,
      };
    });
    assert.equal(restored.schedule, true, "toggle-off restores raw header emoji");
    assert.equal(restored.moved, true, "toggle-off restores raw link-line emoji");
    assert.equal(restored.wire, true, "toggle-off restores the wire envelope emoji");
    if (restored.label !== null) assert.equal(restored.label, true, "toggle-off restores the chip label emoji");
    const afterOff = await evaluate(client, async () => {
      const view = window.app.workspace.activeLeaf.view;
      return window.app.vault.read(view.file);
    });
    assert.equal(afterOff, beforeOff, "toggle-off leaves Markdown unchanged");
    await evaluate(client, async () => {
      await window.app.plugins.plugins["bob-ledger-tools"].toggleTaskAnatomyMarks();
    });
    await waitFor(client, "(" + pageRows.toString() + ")().rows", (rows) =>
      rows.length === state.rows.length && rows.filter((r) => r.role === "sase-block").length === 2,
    "toggle-on restores both recipes and all managed rows", 8000);
    return JSON.stringify(evidence);
  } catch (error) {
    error.message = (error.message || String(error)) + "\nTask anatomy diagnostics: " + JSON.stringify(evidence);
    throw error;
  }
}

async function seedScreenshotTargets(client) {
  await evaluate(client, async ({ targetPath, text }) => {
    const vault = window.app.vault;
    if (!vault.getAbstractFileByPath("done")) await vault.createFolder("done");
    const existing = vault.getAbstractFileByPath(targetPath);
    if (existing) await vault.modify(existing, text);
    else await vault.create(targetPath, text);
  }, { targetPath: SCREENSHOT_TARGETS_PATH, text: SCREENSHOT_TARGETS });
  await pause(600);
}

// The screenshot task, gate off (before) and on (after). Returns the
// evidence for one gate state and captures its screenshot.
async function screenshotState(client, entry, deps, gate) {
  const { waitFor, args } = deps;
  // The caret rests on the trailing blank line so no row reveals source.
  await prepare(client, entry, deps, SCREENSHOT_SOURCE, gate, [SCREENSHOT_SOURCE.split("\n").length - 1, 0]);
  await waitFor(client, "(" + pageRows.toString() + ")()", (state) => {
    if (!state || !state.lists) return false;
    if (gate) {
      return state.rows.filter((row) => row.role === "log-entry").length === 6
        && state.rows.some((row) => row.role === "link" && row.kind === "linked-from");
    }
    return state.lists.filter((row) => row.text.includes("SCHEDULE LOG")).length === 1;
  }, "screenshot task rendered (gate " + (gate ? "on" : "off") + ")", 12000);
  if (entry.mode === "live") {
    await waitFor(client, "Boolean(window.app.workspace.activeLeaf.view.contentEl.querySelector('.bob-relation-row'))",
      Boolean, "LINKED FROM relation chips", 12000);
  }
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await pause(500);
  const state = await evaluate(client, pageRows);
  const geometry = entry.mode === "live" ? await evaluate(client, relationLineGeometry) : null;
  const shot = await captureShot(
    client, args,
    "anatomy-screenshot-task-" + entry.theme + "-" + entry.mode + "-" + (gate ? "after" : "before"),
    true,
  );
  return { state, shot, geometry };
}

// In-page: the relation line's list marker and chip label boxes.
function relationLineGeometry() {
  const line = [...window.app.workspace.activeLeaf.view.contentEl.querySelectorAll(".cm-line")]
    .find((row) => row.querySelector(".bob-relation-row"));
  if (!line) return null;
  const marker = line.querySelector(".cm-formatting-list");
  const label = line.querySelector(".bob-dep-label");
  if (!marker || !label) return null;
  const m = marker.getBoundingClientRect();
  const l = label.getBoundingClientRect();
  return { markerTop: m.top, markerBottom: m.bottom, labelTop: l.top, labelBottom: l.bottom };
}

async function runScreenshot(client, entry, deps) {
  await client.call("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 900, deviceScaleFactor: 2, mobile: false,
  });
  await seedScreenshotTargets(client);
  const evidence = { theme: entry.theme, mode: entry.mode };
  try {
    const before = await screenshotState(client, entry, deps, false);
    const after = await screenshotState(client, entry, deps, true);
    evidence.before = { lists: before.state.lists, shot: before.shot };
    evidence.after = {
      lists: after.state.lists,
      rows: after.state.rows.map((row) => ({
        role: row.role, kind: row.kind, dot: row.dot, visible: row.visible,
        marker: row.marker, label: row.label, labelEmojiDisplay: row.labelEmojiDisplay,
        emojiDisplay: row.emojiDisplay, chipped: row.chipped,
      })),
      shot: after.shot,
    };
    const findRow = (state, needle) => state.lists.find((row) => row.text.includes(needle));

    // Gate on: only the two notes wear the default dot.
    const dotted = after.state.lists.filter((row) => row.dot).map((row) => row.text);
    assert.equal(dotted.length, SCREENSHOT_DOTTED.length, "exactly the notes are dotted: " + JSON.stringify(dotted));
    for (const needle of SCREENSHOT_DOTTED) {
      assert.ok(dotted.some((text) => text.includes(needle)), needle + " keeps its dot");
    }
    assert.equal(after.state.req, true, "the requirement diamond is unchanged");
    assert.equal(after.state.drawer, true, "the Notes tray is unchanged");
    assert.ok(after.state.diamond && after.state.diamond.renderedStrokeEm > 0, "diamond geometry is intact");
    const linked = after.state.rows.find((row) => row.role === "link" && row.kind === "linked-from");
    assert.ok(linked, "LINKED FROM is a link row");
    assert.equal(linked.dot, false, "no default dot on LINKED FROM");
    assert.ok(linked.mask.includes("M12 4 4 12"), "LINKED FROM wears the incoming ↙ arrow");
    assert.equal(linked.containsSourceEmoji, false, "no duplicate 🪢 on LINKED FROM: " + linked.visible);
    for (const kind of ["schedule", "rotten"]) {
      const header = after.state.rows.find((row) => row.role === "log-header" && row.kind === kind);
      assert.ok(header && !header.dot, kind + " header has no default dot");
      assert.equal(header.containsSourceEmoji, false, kind + " header shows its glyph, not its emoji");
    }
    assert.equal(after.state.rows.filter((row) => row.role === "log-entry" && !row.dot).length, 6, "no log row is dotted");
    if (entry.mode === "live") {
      assert.ok(linked.chipped, "LINKED FROM renders its relation chips");
      assert.match(linked.visible, /linked from/, "the quiet label reads `linked from`");
      assert.equal(linked.labelEmojiDisplay, "none", "the chip label emoji yields to the glyph");
      const markerMid = (linked.marker.top + linked.marker.bottom) / 2;
      assert.ok(
        linked.label && linked.label.top <= markerMid && linked.label.bottom >= markerMid,
        "the ↙ glyph and the `linked from` label share one line",
      );
    } else if (linked.chipped) {
      assert.equal(linked.labelEmojiDisplay, "none", "Reading chip label emoji yields to the glyph");
    }

    // Gate off: native dots and emoji return, and the orphan dot stays gone.
    const offLinked = findRow(before.state, "inked from") || findRow(before.state, "LINKED FROM");
    assert.ok(offLinked && offLinked.dot, "gate off: LINKED FROM wears its native dot");
    assert.equal(before.state.rows.length, 0, "gate off: no anatomy attributes");
    if (entry.mode === "live") {
      const geometry = before.geometry;
      evidence.gateOffGeometry = geometry;
      assert.ok(geometry, "gate off: the relation widget renders");
      const mid = (geometry.markerTop + geometry.markerBottom) / 2;
      assert.ok(geometry.labelTop <= mid && geometry.labelBottom >= mid, "gate off: the label shares the marker's line (no orphan dot)");
    }
    return JSON.stringify(evidence);
  } catch (error) {
    error.message = (error.message || String(error)) + "\nScreenshot task diagnostics: " + JSON.stringify(evidence);
    throw error;
  } finally {
    await client.call("Emulation.setDeviceMetricsOverride", {
      width: 1280, height: 1050, deviceScaleFactor: 1, mobile: false,
    }).catch(() => null);
  }
}

const AGENT_SOURCE = [
  "# Agent dispatch",
  "",
  "- [?] #task Blocked #agent",
  "- [/] #task In progress #agent",
  "- [*] #task Next #agent",
  "- [x] #task Closed #agent",
  "- [ ] #task Legacy #agent_plan #agent_research",
  "- [ ] #task Examples (#agent) foo#agent `#agent`",
  "",
  "Plain text #agent",
].join("\n");

// In-page. The disposable vault has no personal lane snippet. Exercise the
// stronger 14% wash from the type-ink tests using Obsidian's own theme colors.
// Canvas resolves CSS color-mix values and composites the translucent fill.
function agentCapsules(mode) {
  const view = window.app.workspace.activeLeaf.view;
  const root = view.contentEl.querySelector(mode === "live" ? ".cm-content" : ".markdown-preview-view");
  const tints = { "?": "red", "/": "yellow", "*": "green" };
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const luminance = (...layers) => {
    ctx.clearRect(0, 0, 1, 1);
    for (const layer of layers) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    const linear = (v) => v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4;
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };
  return [...root.querySelectorAll(".bob-agent-tag-mark")].map((mark) => {
    const row = mark.closest(".HyperMD-task-line, li.task-list-item");
    const status = row.dataset.task;
    const tint = tints[status];
    if (tint) row.style.setProperty("background", "color-mix(in srgb, var(--color-" + tint +
      ") 14%, var(--background-primary))", "important");
    const style = getComputedStyle(mark);
    const label = getComputedStyle(mark, "::after");
    const robot = getComputedStyle(mark, "::before");
    const bg = luminance(style.getPropertyValue("--background-primary"),
      getComputedStyle(row).backgroundColor, style.backgroundColor);
    const ink = luminance(label.color);
    return {
      status, text: mark.textContent, href: mark.getAttribute("href"), title: mark.title,
      radius: style.borderRadius, border: style.borderTopWidth, opacity: style.opacity,
      em: parseFloat(style.fontSize) / parseFloat(getComputedStyle(mark.parentElement).fontSize),
      label: label.content, ink: label.color, fill: style.backgroundColor,
      robot: robot.maskImage.includes("M4.8 5.4") && robot.backgroundColor === label.color,
      width: mark.getBoundingClientRect().width, height: mark.getBoundingClientRect().height,
      contrast: tint ? (Math.max(bg, ink) + 0.05) / (Math.min(bg, ink) + 0.05) : null,
    };
  });
}

async function runAgent(client, entry, deps) {
  await prepare(client, entry, deps, AGENT_SOURCE, true);
  const selector = (entry.mode === "live" ? ".cm-content span" : ".markdown-preview-view a.tag") + ".bob-agent-tag-mark";
  const count = 'window.app.workspace.activeLeaf.view.contentEl.querySelectorAll("' + selector + '").length';
  await deps.waitFor(client, count, (n) => n >= 4, "agent capsules", 8000);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await pause(300);
  const rows = await evaluate(client, agentCapsules, entry.mode);
  const shot = await captureShot(client, deps.args, "agent-" + entry.theme + "-" + entry.mode, true);
  const evidence = JSON.stringify({ rows, shot });
  assert.deepEqual(rows.map((r) => r.status), ["?", "/", "*", "x"], evidence);
  for (const row of rows) {
    assert.equal(row.title, "#agent · armed for SASE dispatch\nSpace g to toggle");
    assert.equal(row.label, '"agent"');
    assert.ok(row.robot && row.width > 2 * row.height && row.height > 0, evidence);
    assert.ok(Math.abs(row.em - 0.8) < 0.01, evidence);
    assert.equal(row.radius, "999px");
    assert.equal(row.border, "1px");
    if (entry.mode === "reading") {
      assert.equal(row.text, "#agent");
      assert.equal(row.href, "#agent");
    }
    if (row.status === "x") {
      assert.equal(row.opacity, "0.75");
      assert.notEqual(row.ink, rows[0].ink);
    } else {
      assert.equal(row.opacity, "1");
      assert.ok(row.contrast >= 4.5, evidence);
    }
  }
  if (entry.mode === "live") {
    const from = AGENT_SOURCE.split("\n")[2].indexOf("#agent");
    for (const ch of [from, from + 6, 0]) {
      await evaluate(client, (ch) => window.app.workspace.activeLeaf.view.editor.setCursor({ line: 2, ch }), ch);
      await deps.waitFor(client, count, (n) => n === (ch ? 3 : 4), "inclusive reveal and restore", 3000);
    }
    assert.equal(await evaluate(client, () => window.app.workspace.activeLeaf.view.editor.getValue()), AGENT_SOURCE);
  } else {
    const toggled = await evaluate(client, () => {
      const plugin = window.app.plugins.plugins["bob-ledger-tools"];
      const link = window.app.workspace.activeLeaf.view.contentEl.querySelector("a.bob-agent-tag-mark");
      plugin.toggleTaskTagMarks();
      const native = !link.classList.contains("bob-agent-tag-mark") && link.textContent === "#agent";
      plugin.toggleTaskTagMarks();
      return native && link.isConnected && link.classList.contains("bob-agent-tag-mark");
    });
    assert.ok(toggled, "toggle preserves the same native tag link");
  }
  return evidence;
}

// Bob's own config for the question group.
const QUESTION_CONFIG = ["", "questions:", "  type: QUESTION"];
const QUESTION_ANSWER = "  - 🅰️ **ANSWER:** *2026-12-21 10:02 · 🤖 cfg-2* — ";
const QUESTION_SOURCE = [
  "# Questions",
  "",
  "- [ ] #task Which engine closes a question? [type:: QUESTION] ^engine",
  QUESTION_ANSWER + "Use the lifecycle engine · [[question/engine|❓ record]]",
  "  - Ordinary note stays dotted",
  "- [ ] #task Not answered yet [type:: QUESTION] ^unanswered",
  "  - [ ] A requirement",
  "- [ ] #task Answered, but no question [type:: SASE] ^ordinary",
  QUESTION_ANSWER + "An ordinary task may hold one too",
  "- [x] #task Closed question [type:: QUESTION] ^closed",
  QUESTION_ANSWER + "Closed with its answer",
  "- [-] #task Cancelled question [type:: QUESTION] ^cancelled",
  QUESTION_ANSWER + "Cancelled with its answer",
  "",
  "End of questions sheet.",
].join("\n");

// In-page: every ANSWERED pill of the active view, with the text before it on
// its row and its contrast once the translucent tint is painted.
function answeredPills(mode) {
  const root = window.app.workspace.activeLeaf.view.contentEl
    .querySelector(mode === "live" ? ".cm-content" : ".markdown-preview-view");
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const luminance = (...layers) => {
    ctx.clearRect(0, 0, 1, 1);
    for (const layer of layers) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, 1, 1);
    }
    const linear = (v) => v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4;
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const rowOf = (needle) => [...root.querySelectorAll(".cm-line, li")].find((row) => row.textContent.includes(needle));
  return {
    pills: [...root.querySelectorAll(".bob-answered-pill")].map((pill) => {
      const row = pill.closest(".cm-line, li");
      const style = getComputedStyle(pill);
      const before = document.createRange();
      before.setStart(row, 0);
      before.setEndBefore(pill);
      const page = style.getPropertyValue("--background-primary").trim();
      const ground = luminance(page, style.backgroundColor);
      const ink = luminance(style.color);
      return {
        text: pill.textContent, label: pill.getAttribute("aria-label"),
        before: before.toString().trim(), shown: pill.getClientRects().length > 0,
        color: style.color, fill: style.backgroundColor, tinted: ground !== luminance(page),
        outline: style.outlineStyle, em: parseFloat(style.fontSize) / parseFloat(getComputedStyle(row).fontSize),
        contrast: (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05),
      };
    }),
    // One line of text each, with and without a pill.
    answeredHeight: mode === "live" ? rowOf("Which engine").getBoundingClientRect().height : 0,
    unansweredHeight: mode === "live" ? rowOf("Not answered yet").getBoundingClientRect().height : 0,
    canvasText: (() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "CanvasText";
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    })(),
  };
}

// The letter A on open and closed tasks, and the ANSWERED pill that only an
// open, answered question gets.
async function runQuestion(client, entry, deps) {
  const lines = QUESTION_SOURCE.split("\n");
  await prepare(client, entry, deps, QUESTION_SOURCE, true, [lines.length - 1, 0]);
  const evidence = { theme: entry.theme, mode: entry.mode };
  try {
    await deps.waitFor(client, "[(" + pageRows.toString() + ")().rows.filter((row) => row.role === \"answer\").length, ("
      + answeredPills.toString() + ")(" + JSON.stringify(entry.mode) + ").pills.length].join()",
    (counts) => counts === "4,1", "four answers and one pill", 12000);
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await pause(400);
    const { rows, diamond } = await evaluate(client, pageRows);
    const look = evidence.look = await evaluate(client, answeredPills, entry.mode);
    evidence.shot = await captureShot(client, deps.args, "question-" + entry.theme + "-" + entry.mode, true);
    const answers = rows.filter((row) => row.role === "answer");
    assert.deepEqual(answers.map((row) => row.state), ["open", "open", "done", "cancelled"]);
    for (const row of answers) assertAnswerMark(row, diamond, row.state);
    assert.ok(answers[0].contrast >= 4.5, "the open mark stands out");

    const [pill] = look.pills;
    assert.equal(pill.text, "ANSWERED");
    assert.equal(pill.label, "Answered. Ready to close.\nUse the lifecycle engine · ❓ record");
    assert.match(pill.before, /Which engine closes a question\?$/, "the pill ends the title");
    assert.ok(pill.shown && pill.tinted && pill.contrast >= 4.5, "the pill is readable on its tint");
    assert.ok(Math.abs(pill.em - 0.7) < 0.01, "the pill is small");
    assert.equal(look.answeredHeight, look.unansweredHeight, "the pill keeps its row's height");

    await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
    await pause(200);
    const forcedPill = await evaluate(client, answeredPills, entry.mode);
    const forcedRows = (await evaluate(client, pageRows)).rows.filter((row) => row.role === "answer");
    evidence.forced = { look: forcedPill, inks: forcedRows.map((row) => [row.ink, row.opacity]) };
    evidence.forcedShot = await captureShot(client, deps.args, "question-" + entry.theme + "-" + entry.mode + "-forced", true);
    assert.equal(forcedPill.pills[0].color, forcedPill.canvasText);
    assert.equal(forcedPill.pills[0].outline, "solid", "an outline replaces the tint");
    assert.ok(forcedPill.pills[0].contrast >= 4.5, "the pill is readable in forced colors");
    assert.ok(forcedRows.every((row) => row.mask && row.ink === forcedPill.canvasText), "forced colors paint every mark in CanvasText");
    assert.deepEqual(forcedRows.map((row) => row.opacity), [1, 1, 0.58, 0.58], "a closed task still fades its mark");
    await client.call("Emulation.setEmulatedMedia", { features: [] });

    if (entry.mode === "live") {
      const setCursor = (line) => evaluate(client, (at) => {
        const { editor } = window.app.workspace.activeLeaf.view;
        editor.setCursor({ line: at, ch: 8 });
        editor.focus();
      }, line);
      await setCursor(3);
      await deps.waitFor(client, "(" + pageRows.toString() + ")().rows.find((row) => row.role === \"answer\")",
        (row) => row && row.containsSourceEmoji && row.dot, "the caret shows the answer's source", 4000);
      await setCursor(lines.length - 1);
      await deps.waitFor(client, "(" + pageRows.toString() + ")().rows.find((row) => row.role === \"answer\")",
        (row) => row && !row.containsSourceEmoji && !row.dot, "the mark returns", 4000);
      // The pill follows the answer, not the save.
      const edit = (name) => evaluate(client, (command) => window.app.workspace.activeLeaf.view.editor[command](), name);
      await evaluate(client, () => {
        const { editor } = window.app.workspace.activeLeaf.view;
        editor.replaceRange("", { line: 3, ch: 0 }, { line: 4, ch: 0 });
      });
      const count = "(" + answeredPills.toString() + ")(\"live\").pills.length";
      await deps.waitFor(client, count, (n) => n === 0, "no answer, no pill", 4000);
      await edit("undo");
      await deps.waitFor(client, count, (n) => n === 1, "the pill is back", 4000);
    }

    const toggle = () => evaluate(client, () => window.app.plugins.plugins["bob-ledger-tools"].toggleTaskAnatomyMarks());
    const shown = "(" + answeredPills.toString() + ")(" + JSON.stringify(entry.mode) + ").pills.filter((pill) => pill.shown).length";
    await toggle();
    await deps.waitFor(client, shown, (n) => n === 0, "the marks toggle hides the pill", 4000);
    await toggle();
    await deps.waitFor(client, shown, (n) => n === 1, "the marks toggle shows the pill", 4000);
    const saved = await evaluate(client, async () => {
      const { view } = window.app.workspace.activeLeaf;
      if (view.getMode() === "source") await view.save();
      return window.app.vault.read(view.file);
    });
    assert.equal(saved, QUESTION_SOURCE, "marks and pills change no Markdown");
    return JSON.stringify(evidence);
  } catch (error) {
    error.message = (error.message || String(error)) + "\nQuestion diagnostics: " + JSON.stringify(evidence);
    throw error;
  } finally {
    await client.call("Emulation.setEmulatedMedia", { features: [] }).catch(() => null);
  }
}

module.exports = {
  runAgent,
  runQuestion,
  QUESTION_CONFIG,
  QUESTION_SOURCE,
  AGENT_SOURCE,
  CASES,
  SCREENSHOT_CASES,
  SCREENSHOT_SOURCE,
  SCREENSHOT_TASK,
  SOURCE,
  pageRows,
  run,
  runScreenshot,
  captureShot,
  evaluate,
  pause,
  prepare,
};
