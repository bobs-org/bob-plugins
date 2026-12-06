"use strict";

const crypto = require("node:crypto");

const TARGET_NOTE_PATH = "viewport-target.md";
const FILLER_LINES = 2100;

function normalizeIsoDate(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new TypeError("fixture date must be YYYY-MM-DD");
  const date = new Date(text + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new TypeError("fixture date is not a real calendar date");
  }
  return text;
}

function localDateParts(iso) {
  const [year, month, day] = normalizeIsoDate(iso).split("-").map(Number);
  return { year, month, day };
}

function bankNotePath(iso) {
  const { year, month } = localDateParts(iso);
  return `bank/${year}-${String(month).padStart(2, "0")}.md`;
}

function dailyNotePath(iso) {
  const { year, month, day } = localDateParts(iso);
  return `${year}/${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}.md`;
}

function bankDayHeading(iso) {
  const { day } = localDateParts(iso);
  const date = new Date(`${normalizeIsoDate(iso)}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    timeZone: "UTC",
  }).formatToParts(date);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  return `## ${weekday} ${month} ${day}`;
}

function targetNote() {
  return [
    "---",
    "probe_state: before",
    "---",
    "",
    "# Synthetic cross-note target",
    "",
    "- [ ] #task Cross-note target [id:: viewport-target] ^viewport-target",
    "",
  ].join("\n");
}

function bankNote(isoDate) {
  return [
    `# Synthetic bank ${bankNotePath(isoDate).split("/").pop().replace(/\.md$/i, "")}`,
    "",
    bankDayHeading(isoDate),
    "",
    "- [ ] $12.00 Synthetic bank row [cat:: groceries] ^bank-viewport-row",
    "",
  ].join("\n");
}

function bankHubNote(isoDate) {
  return [
    "---",
    'parent: "[[cash]]"',
    "bank:",
    "  accounts:",
    "    checking:",
    "      label: Synthetic Checking",
    "      kind: checking",
    "      start: " + normalizeIsoDate(isoDate),
    "---",
    "",
    "# Synthetic Bank",
    "",
  ].join("\n");
}

function mainNote(isoDate) {
  const iso = normalizeIsoDate(isoDate);
  const { year, month } = localDateParts(iso);
  const bankHeading = bankDayHeading(iso);
  const lines = [
    `# Synthetic editor viewport ${year}-${String(month).padStart(2, "0")}`,
    "",
    "## Work",
    "",
    "- [ ] #task Priority and date probe [priority:: high] [scheduled:: " + iso + "] [theme:: WRITE] ^viewport-priority-date",
    "- [ ] #task Freshness and task tag probe #off [type:: WRITE] [scheduled:: " + iso + "] ^viewport-freshness",
    "- [ ] #task Dependency source [dependsOn:: viewport-target] ^viewport-source",
    "  - ⛓️ **DEPENDS ON:** [[viewport-target#^viewport-target]]",
    "  - 🧱 **BLOCKS:** [[viewport-target#^viewport-target]]",
    "  - 🪢 **LINKS:** [[viewport-target#^viewport-target]]",
    "  - 🪢 **LINKED FROM:** [[viewport-target#^viewport-target]]",
    "- [ ] #task Requirement owner [type:: BUILD] ^viewport-requirement-owner",
    "  - [ ] Required child task",
    "  - **NOTES**",
    "    - Drawer note",
    "  - 🛠️ **WORK LOG**",
    "    - *2026-12-02 09:00* — 25m",
    "- [ ] #task Task link mark [[viewport-target#^viewport-target|target task]] ^viewport-task-link",
    "",
    "Copy chip: `copy: viewport synthetic payload`",
    "Command chip: `run: bob version`",
    "",
    "## Events",
    "",
    "- [ ] #task **1400-1430** Synthetic event [type:: MEET] ^viewport-event",
    "",
    "## Gaps",
    "",
    "- **0900** Synthetic gap anchor",
    "",
    "## Pomodoros",
    "",
    "- [ ] (**1410-1420** [t:: 10m]) — SYNTHETIC",
    "  - [[#^viewport-event]]",
    "",
    "## Long editor body",
    "",
  ];
  for (let index = 0; index < FILLER_LINES; index += 1) {
    if (index % 140 === 0) {
      lines.push(`- [ ] #task Viewport checkpoint ${String(index + 1).padStart(4, "0")} [priority:: medium] [theme:: READ] ^viewport-checkpoint-${index + 1}`);
    } else {
      lines.push(`Synthetic filler line ${String(index + 1).padStart(4, "0")} for the incremental editor viewport probe.`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function buildFixture(isoDate = new Date().toISOString().slice(0, 10)) {
  const iso = normalizeIsoDate(isoDate);
  return {
    isoDate: iso,
    mainPath: dailyNotePath(iso),
    bankPath: bankNotePath(iso),
    bankHubPath: "bank.md",
    targetPath: TARGET_NOTE_PATH,
    main: mainNote(iso),
    bank: bankNote(iso),
    bankHub: bankHubNote(iso),
    target: targetNote(),
  };
}

function labelDigest(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text ? crypto.createHash("sha256").update(text).digest("hex") : "";
}

// A row's label is the text its owner renders. Editor containers (the
// .cm-editor root, which carries Bob's editor attributes, and anything that
// holds .cm-content) would instead label the whole rendered document: lines in
// CodeMirror's off-screen render margin, plus Obsidian and Dataview rendering.
// Such rows still compare tag, classes, and data; every Bob element inside them
// is its own row with its own label.
function snapshotRowLabel(text, editorContainer) {
  if (editorContainer) return "";
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, 240);
}

function canonicalSnapshot(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    tag: String(row && row.tag || "").toLowerCase(),
    classes: [...new Set((Array.isArray(row && row.classes) ? row.classes : []).map(String).filter(Boolean))].sort(),
    data: Object.fromEntries(Object.entries(row && row.data || {}).map(([key, value]) => [String(key), String(value)])
      .sort(([a], [b]) => a.localeCompare(b))),
    label: labelDigest(row && row.label),
  }));
}

function snapshotEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function snapshotSummary(snapshot) {
  const counts = new Map();
  let labels = 0;
  for (const row of Array.isArray(snapshot) ? snapshot : []) {
    for (const name of row.classes || []) counts.set(name, (counts.get(name) || 0) + 1);
    if (row.label) labels += 1;
  }
  return {
    entries: Array.isArray(snapshot) ? snapshot.length : 0,
    labelEntries: labels,
    classes: Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b))),
    digest: crypto.createHash("sha256").update(JSON.stringify(snapshot || [])).digest("hex"),
  };
}

function safeSnapshotMismatch(left, right) {
  const first = Array.isArray(left) ? left : [];
  const second = Array.isArray(right) ? right : [];
  let firstDifferent = -1;
  const rowLimit = Math.max(first.length, second.length);
  const cap = 12;
  const differences = [];
  let differenceCount = 0;
  const digest = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
  for (let index = 0; index < rowLimit; index += 1) {
    const leftRow = first[index] || null;
    const rightRow = second[index] || null;
    if (snapshotEqual([leftRow], [rightRow])) continue;
    differenceCount += 1;
    if (firstDifferent < 0) firstDifferent = index;
    if (differences.length >= cap) continue;

    const leftClasses = new Set(leftRow?.classes || []);
    const rightClasses = new Set(rightRow?.classes || []);
    const leftData = leftRow?.data || {};
    const rightData = rightRow?.data || {};
    const dataChanges = [...new Set([...Object.keys(leftData), ...Object.keys(rightData)])]
      .filter((key) => leftData[key] !== rightData[key])
      .sort()
      .map((key) => ({
        key,
        leftSha256: Object.prototype.hasOwnProperty.call(leftData, key) ? digest(leftData[key]) : null,
        rightSha256: Object.prototype.hasOwnProperty.call(rightData, key) ? digest(rightData[key]) : null,
      }));
    differences.push({
      index,
      leftTag: leftRow?.tag || null,
      rightTag: rightRow?.tag || null,
      addedClasses: [...rightClasses].filter((name) => !leftClasses.has(name)).sort(),
      removedClasses: [...leftClasses].filter((name) => !rightClasses.has(name)).sort(),
      changedData: dataChanges,
      labelDigestChanged: (leftRow?.label || "") !== (rightRow?.label || ""),
    });
  }
  const classesAt = (rows, index) => rows[index] ? rows[index].classes : [];
  return {
    leftEntries: first.length,
    rightEntries: second.length,
    firstDifferentIndex: firstDifferent,
    leftClasses: classesAt(first, firstDifferent),
    rightClasses: classesAt(second, firstDifferent),
    differenceCount,
    differences,
    truncated: differenceCount > cap,
  };
}

module.exports = {
  FILLER_LINES,
  TARGET_NOTE_PATH,
  dailyNotePath,
  bankDayHeading,
  bankHubNote,
  bankNote,
  bankNotePath,
  buildFixture,
  canonicalSnapshot,
  labelDigest,
  mainNote,
  normalizeIsoDate,
  safeSnapshotMismatch,
  snapshotEqual,
  snapshotRowLabel,
  snapshotSummary,
  targetNote,
};
