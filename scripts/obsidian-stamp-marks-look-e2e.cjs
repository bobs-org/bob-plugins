"use strict";
// Computed-style + interaction acceptance for note stamp shorthands
// (datetime_shorthands). The parent runner owns a disposable vault; all
// note writes below stay in that fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CASES = ["light", "dark"].flatMap((theme) =>
  ["live", "reading"].map((mode) => ({
    name: "stamp marks " + theme + " " + mode, theme, mode,
  })),
);

function pad2(value) {
  return String(value).padStart(2, "0");
}

function fmtDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function addDays(base, days) {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return fmtDate(next);
}

function fixtureDates() {
  const today = new Date();
  return {
    today: fmtDate(today),
    oldStamp: "09:00",
    oldDate: addDays(today, -9),
    futureDate: addDays(today, 3),
  };
}

function sourceFor(d) {
  return [
    "# Stamp marks",
    "",
    "- [ ] #task Stamped task ^stamps",
    "  - *" + d.today + " 16:39* — loose note stamped today",
    "  - *" + d.oldDate + " 08:12* — loose note stamped nine days ago",
    "  - **Notes**",
    "    - *" + d.today + " 15:02 · 🤖 athena.research.grk* — agent-signed drawer note",
    "    - [ ] *" + d.today + " " + d.oldStamp + "* — stamped requirement",
    "  - 🗓️ **SCHEDULE LOG**",
    "    - *" + d.today + " 06:55 · " + d.oldDate + " → " + d.futureDate + "* — 🎲 P1 roll",
    "  - 🛠️ **WORK LOG**",
    "    - *" + d.today + " 10:11* — work entry",
    "  - 🥀 **ROTTEN LOG**",
    "    - *" + d.oldDate + " 20:22* — ship it · kept 1× in Next",
    "  - 📬 **REOPEN LOG**",
    "    - *" + d.today + " 12:00* — reopen entry",
    "  - ❌ **CANCEL LOG**",
    "    - *" + d.oldDate + "* — cancel entry",
    "",
    "End of stamp sheet.",
    "",
  ].join("\n");
}

// In-page: every stamp mark with its label, geometry, ink, and contrast,
// plus the rows that own them.
function pageStamps() {
  const view = window.app.workspace.activeLeaf.view;
  const root = view.contentEl;
  const activeMode = typeof view.getMode === "function" ? view.getMode() : "";
  const isLive = activeMode ? activeMode === "source" : Boolean(root.querySelector(".cm-line"));
  const transparent = (color) => !color || color === "transparent" || /rgba\([^)]*,\s*0\)$/.test(color);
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
  const contrastOf = (ink, opacity) => {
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
  const rowOf = (node) => {
    let current = node;
    while (current && current !== root) {
      const tag = String(current.tagName || "").toUpperCase();
      if (tag === "LI" || (current.classList && current.classList.contains("cm-line"))) return current;
      current = current.parentNode;
    }
    return null;
  };
  const plainRowHeights = [...root.querySelectorAll(isLive ? ".cm-line.HyperMD-list-line" : ".markdown-preview-view li")]
    .filter((el) => el.getBoundingClientRect().height > 0 && !el.querySelector(".bob-date-mark[data-field='stamp']"))
    .map((el) => el.getBoundingClientRect().height);
  // Only visible marks count: the previous mode's editor or preview DOM
  // can linger hidden inside the same content element.
  const marks = [...root.querySelectorAll(".bob-date-mark[data-field='stamp']")].filter((mark) => {
    try {
      return mark.getBoundingClientRect().height > 0;
    } catch (_) {
      return false;
    }
  }).map((mark) => {
    const label = mark.querySelector(".bob-date-mark-label");
    const style = getComputedStyle(mark);
    const row = rowOf(mark);
    const rowBox = row ? row.getBoundingClientRect() : null;
    const box = mark.getBoundingClientRect();
    const source = mark.querySelector(".bob-date-mark-source");
    return {
      date: mark.getAttribute("data-date") || "",
      time: mark.getAttribute("data-time") || "",
      when: mark.getAttribute("data-when") || "",
      rendered: mark.getAttribute("data-rendered") || "",
      aria: mark.getAttribute("aria-label") || "",
      role: mark.getAttribute("role") || "",
      dataLabel: label ? label.getAttribute("data-label") || "" : "",
      sourceText: source ? source.textContent || "" : "",
      labelText: label ? label.textContent || "" : "",
      rowText: row ? (row.textContent || "").slice(0, 160) : "",
      top: box.top, bottom: box.bottom, height: box.height,
      rowTop: rowBox ? rowBox.top : 0,
      rowBottom: rowBox ? rowBox.bottom : 0,
      rowHeight: rowBox ? rowBox.height : 0,
      baselineDelta: rowBox ? Math.abs(box.bottom - rowBox.bottom) : 999,
      ink: style.color,
      opacity: parseFloat(style.opacity),
      contrast: contrastOf(style.color, parseFloat(style.opacity)),
      fontSize: parseFloat(style.fontSize) || 0,
      rowFontSize: row ? parseFloat(getComputedStyle(row).fontSize) || 0 : 0,
    };
  });
  const rows = [...root.querySelectorAll(isLive ? ".cm-line.HyperMD-list-line" : ".markdown-preview-view li")]
    .filter((el) => el.getBoundingClientRect().height > 0)
    .map((el) => ({ text: (el.textContent || "").slice(0, 120), height: el.getBoundingClientRect().height }));
  return {
    live: isLive,
    activeMode,
    bodyGate: document.body.classList.contains("bob-date-marks"),
    marks,
    plainRowHeights,
    rows,
  };
}

const evaluate = (client, fn, arg) =>
  client.call(
    "Runtime.evaluate",
    {
      expression: "(" + fn.toString() + ")(" + JSON.stringify(arg === undefined ? null : arg) + ")",
      awaitPromise: true,
      returnByValue: true,
    },
  ).then((result) => {
    if (result && result.exceptionDetails) {
      throw new Error("page evaluation failed: " + JSON.stringify(result.exceptionDetails).slice(0, 400));
    }
    return result && result.result ? result.result.value : null;
  });

function pause(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function captureShot(client, args, name) {
  if (!args || !args.report) return null;
  const filename = path.join(path.dirname(path.resolve(args.report)), name + ".png");
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const shot = await client.call("Page.captureScreenshot", { format: "png" });
  const bytes = Buffer.from(shot.data, "base64");
  fs.writeFileSync(filename, bytes);
  assert.ok(bytes.length > 800, "screenshot is empty");
  assert.equal(bytes[0], 0x89, "screenshot is not a PNG");
  return filename;
}

async function prepare(client, entry, { setDoc, setMode }, source) {
  await evaluate(client, async ({ theme }) => {
    const file = window.app.vault.getAbstractFileByPath("task-reqs-fixture.md");
    const leaf = window.app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    window.app.workspace.setActiveLeaf(leaf, { focus: true });
    document.body.classList.toggle("theme-dark", theme === "dark");
    document.body.classList.toggle("theme-light", theme === "light");
    const view = leaf.view;
    await view.setState({ ...view.getState(), mode: "source", source: false }, { history: false });
    const plugin = window.app.plugins.plugins["bob-ledger-tools"];
    if (!plugin || typeof plugin.toggleDateMarks !== "function") {
      throw new Error("bob-ledger-tools date marks did not load");
    }
    if (plugin.dateMarksEnabled === false) await plugin.toggleDateMarks();
    if (view.editor && view.editor.focus) view.editor.focus();
  }, { theme: entry.theme });
  await setMode(client, false, true);
  await pause(300);
  await setDoc(client, source, [0, 0]);
  if (entry.mode === "reading") {
    await evaluate(client, async () => {
      const view = window.app.workspace.activeLeaf.view;
      await view.save();
      await view.setState({ ...view.getState(), mode: "preview" }, { history: false });
    });
  }
}

function expectedLabels(d) {
  return {
    todayTime: "16:39",
    oldDay: null, // month/day of d.oldDate; asserted loosely below
    agentTime: "15:02",
  };
}

async function run(client, entry, deps) {
  const { setDoc, setMode, waitFor, args } = deps;
  const d = fixtureDates();
  const source = sourceFor(d);
  const want = expectedLabels(d);
  await prepare(client, entry, { setDoc, setMode }, source);
  await waitFor(client, "(" + pageStamps.toString() + ")()", (state) =>
    state && state.marks && state.marks.length >= 9,
  "stamp marks render", 12000);
  const state = await evaluate(client, pageStamps);
  const evidence = {
    theme: entry.theme,
    mode: entry.mode,
    live: state.live,
    activeMode: state.activeMode,
    bodyGate: state.bodyGate,
    marks: state.marks.map((mark) => ({
      date: mark.date, time: mark.time, when: mark.when, rendered: mark.rendered,
      aria: mark.aria, dataLabel: mark.dataLabel, contrast: mark.contrast,
      height: mark.height, rowHeight: mark.rowHeight, baselineDelta: mark.baselineDelta,
      rowText: mark.rowText.slice(0, 80),
    })),
  };
  try {
    assert.equal(state.bodyGate, true);
    assert.equal(state.live, entry.mode === "live");
    // Labels are right.
    const today = state.marks.find((mark) => mark.rowText.includes("loose note stamped today"));
    assert.ok(today, "today note has a stamp mark");
    assert.equal(today.dataLabel, want.todayTime);
    assert.match(today.aria, /at 16:39 · today$/, "today tooltip has the exact datetime");
    const old = state.marks.find((mark) => mark.rowText.includes("nine days ago"));
    assert.ok(old, "older note has a stamp mark");
    assert.match(old.dataLabel, /^[A-Z][a-z]{2} \d{1,2}$/);
    assert.ok(old.aria.includes("20:22") === false, "a day label never names a time");
    const agent = state.marks.find((mark) => mark.rowText.includes("agent-signed"));
    assert.ok(agent, "agent note has a stamp mark");
    assert.equal(agent.dataLabel, want.agentTime);
    const schedule = state.marks.filter((mark) => mark.rowText.includes("P1 roll"));
    assert.equal(schedule.length, 3, "every schedule date shortens");
    // No icon, no closed-task `when`: position says what the label is.
    for (const mark of state.marks) {
      assert.equal(mark.when, "", "stamp marks leave data-when off");
    }
    // Labels share the note text baseline and never grow a row.
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] || 0;
    };
    for (const mark of state.marks) {
      assert.ok(mark.baselineDelta < 4, "stamp shares the note baseline: " + mark.rowText);
      assert.ok(mark.fontSize <= mark.rowFontSize + 0.5, "the lead steps back: " + mark.rowText);
    }
    const plain = median(state.plainRowHeights);
    for (const mark of state.marks) {
      assert.ok(
        Math.abs(mark.rowHeight - plain) < 2 || plain === 0,
        "no single-line row changes height: " + mark.rowText,
      );
    }
    // The lead recedes but stays readable.
    for (const mark of state.marks) {
      assert.ok(mark.contrast >= 4.5, "lead keeps at least 4.5:1: " + mark.rowText + " @" + mark.contrast);
    }
    await captureShot(client, args, "stamps-" + entry.theme + "-" + entry.mode);
    // Cursor rules: on the stamp shows source, in the body keeps shorthand.
    if (entry.mode === "live") {
      const revealed = await evaluate(client, async ({ stamp }) => {
        const view = window.app.workspace.activeLeaf.view;
        const cm = view.editor && view.editor.cm ? view.editor.cm : view.editor;
        const doc = cm.state.doc.toString();
        const at = doc.indexOf(stamp);
        if (at < 0) return { found: false };
        cm.dispatch({ selection: { anchor: at + 1 } });
        cm.focus();
        await new Promise((resolve) => setTimeout(resolve, 350));
        const line = cm.state.doc.lineAt(at + 1);
        const marks = [];
        cm.state.field ? null : null;
        return { found: true, lineText: line.text, anchor: at + 1 };
      }, { stamp: "*" + d.today + " 16:39*" });
      assert.ok(revealed && revealed.found, "cursor lands on the stamp");
      const afterCursor = await evaluate(client, pageStamps);
      const lineMarks = afterCursor.marks.filter((mark) =>
        mark.rowText.includes("loose note stamped today"));
      assert.equal(lineMarks.length, 0, "SC1: a cursor on the stamp reveals the source");
      await evaluate(client, async () => {
        const view = window.app.workspace.activeLeaf.view;
        const cm = view.editor && view.editor.cm ? view.editor.cm : view.editor;
        cm.dispatch({ selection: { anchor: cm.state.doc.length } });
        cm.focus();
        await new Promise((resolve) => setTimeout(resolve, 350));
      });
      const restored = await evaluate(client, pageStamps);
      assert.ok(
        restored.marks.some((mark) => mark.rowText.includes("loose note stamped today")),
        "SC2: a cursor at the line end keeps the shorthand",
      );
    }
    // Copying a Reading row gives the full datetime on one line.
    if (entry.mode === "reading") {
      const copy = await evaluate(client, () => {
        const root = window.app.workspace.activeLeaf.view.contentEl;
        // The leaf entry row: an outer task row also contains the note text.
        const li = [...root.querySelectorAll(".markdown-preview-view li")].find((candidate) =>
          (candidate.textContent || "").includes("loose note stamped today") &&
          !candidate.querySelector("ul, ol"));
        if (!li) return null;
        const text = li.textContent || "";
        return { text, hasNewline: text.includes("\n"), hasStamp: /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) };
      });
      assert.ok(copy, "reading row found");
      assert.equal(copy.hasNewline, false, "copying gives the full datetime on one line");
      assert.equal(copy.hasStamp, true, "copying gives the exact datetime");
    }
    // Toggling restores the full text, and the bytes never change.
    // Save first: the scratch note only reaches disk on save or autosave.
    await evaluate(client, async () => {
      const view = window.app.workspace.activeLeaf.view;
      if (view.save) await view.save();
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const bytesBefore = await evaluate(client, async () => {
      const file = window.app.vault.getAbstractFileByPath("task-reqs-fixture.md");
      return window.app.vault.read(file);
    });
    await evaluate(client, async () => {
      const plugin = window.app.plugins.plugins["bob-ledger-tools"];
      await plugin.toggleDateMarks();
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const toggled = await evaluate(client, pageStamps);
    assert.equal(toggled.bodyGate, false, "toggle drops the body gate");
    if (entry.mode === "live") {
      assert.equal(toggled.marks.length, 0, "toggle restores the full text");
    } else {
      // Reading marks stay in the DOM but go quiet at once: the gate
      // hides the generated labels and shows the hidden source text.
      const quiet = await evaluate(client, () => {
        const root = window.app.workspace.activeLeaf.view.contentEl;
        const labels = [...root.querySelectorAll(".bob-date-mark-label")];
        const after = labels.map((label) => getComputedStyle(label, "::after").content);
        const sources = [...root.querySelectorAll(".bob-date-mark-source")];
        const sizes = sources.map((node) => parseFloat(getComputedStyle(node).fontSize) || 0);
        return {
          labels: labels.length,
          after,
          sizes,
          rows: [...root.querySelectorAll(".markdown-preview-view li")].map((li) =>
            (li.textContent || "").slice(0, 120)),
        };
      });
      assert.ok(quiet.labels > 0, "stale reading marks stay in place");
      assert.ok(
        quiet.after.every((content) => content === "none"),
        "switching off hides every generated label at once",
      );
      assert.ok(
        quiet.sizes.every((size) => size > 0),
        "switching off shows the hidden source text at once",
      );
      assert.ok(
        quiet.rows.some((row) => row.includes(d.today + " 16:39")),
        "the source datetime reads in full with marks off",
      );
    }
    assert.ok(
      toggled.rows.some((row) => row.text.includes(d.today + " 16:39")),
      "the source datetime reads in full with marks off",
    );
    await evaluate(client, async () => {
      const plugin = window.app.plugins.plugins["bob-ledger-tools"];
      await plugin.toggleDateMarks();
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    const bytesAfter = await evaluate(client, async () => {
      const file = window.app.vault.getAbstractFileByPath("task-reqs-fixture.md");
      return window.app.vault.read(file);
    });
    assert.equal(bytesAfter, bytesBefore, "the note's bytes are unchanged");
    assert.equal(bytesAfter, source, "the note's bytes match the fixture");
  } catch (error) {
    error.evidence = evidence;
    throw error;
  }
}

module.exports = {
  CASES,
  SOURCE: sourceFor(fixtureDates()),
  run,
};
