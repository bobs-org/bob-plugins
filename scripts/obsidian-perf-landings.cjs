// The `--landings N` mode of `obsidian-perf.cjs`: with five tabs open, answer N
// review rows whose next row is in another note, and time each landing.
//
// The profiler owns the vault copy, the sandbox, and the Obsidian process. This
// file adds the rows, drives the answers, and reports counts and milliseconds.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const support = require("./obsidian-perf-support.cjs");

const LANDING_MARKER = "Bob profiler landing";
const MAX_LANDINGS = 40;
// The tab that walks, plus four that stay hidden. The last hidden one is in
// Reading view.
const HIDDEN_TABS = 4;
const OPEN_TABS = HIDDEN_TABS + 1;
// Reports are read again one second after a write. Wait that out, so each
// landing is charged for the work it starts.
const SETTLE_MS = 3_000;
const LANDING_TIMEOUT_MS = 20_000;
// The priority levels Alt+P rolls through. The user's own config is never copied.
const LANDING_BOB_CONFIG = [
  "properties:",
  "  - name: scheduled",
  "    values: date",
  "  - name: priority",
  "    values: priority",
  "    schedules: scheduled",
  "    decay:",
  "      rolls: 1",
  "    levels:",
  "      - {label: P1, value: high, min_days: 3, max_days: 8}",
  "      - {label: P2, value: medium, min_days: 9, max_days: 31}",
  "      - {label: P3, value: low, min_days: 32, max_days: 100}",
  "      - {label: P4, value: lowest, min_days: 101, max_days: 365}",
  "",
].join("\n");

// One scheduled row that came due: Alt+P rolls it with no question asked. Each
// row's date is a day later than the one before it and older than any real
// row, so the walk takes them in this order.
function landingRow(index) {
  const day = new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
  return `- [ ] #task ${LANDING_MARKER} ${String(index).padStart(2, "0")} [priority:: medium] [created:: 2019-12-01] [fresh:: 2019-12-01] [scheduled:: ${day}]`;
}

// Area notes and active project notes with no due scheduled row of their own: a
// second one would keep the walk in that note.
function landingNoteIsEligible(text, day) {
  const frontmatter = /^---\n([\s\S]*?)\n---/u.exec(text)?.[1] || "";
  const type = /^type:.*\[\[(area|project)\]\]/mu.exec(frontmatter)?.[1];
  if (!type || /^parent:.*\[\[inbox\]\]/mu.test(frontmatter) || (type === "project" && !/^status:\s*["']?wip\b/mu.test(frontmatter))) return false;
  return !text.split("\n").some((line) => /^\s*- \[ \] #task/u.test(line) && (/\[scheduled:: (\d{4}-\d\d-\d\d)/u.exec(line)?.[1] || "9999") <= day);
}

// Spread over the whole sorted list, so both builds and every area get the
// same mix of small and large notes.
function spread(items, count) {
  return Array.from({ length: count }, (_unused, index) => items[Math.floor((index * items.length) / count)]);
}

// Adds the rows to a private copy: one to walk from, one per answer, and one for
// the last answer to land on.
function addLandingRows(vault, landings, day) {
  const eligible = support.walkRegularFiles(vault)
    // Bob walks no rows in `_conflicts` and its like, and Alt+P on an inbox row
    // asks where to file it first.
    .filter((file) => /\.md$/iu.test(file.relative) && !/(?:^|\/)[._]|inbox\.md$/u.test(file.relative))
    .filter((file) => landingNoteIsEligible(fs.readFileSync(file.path, "utf8"), day))
    .map((file) => file.relative.split(path.sep).join("/"))
    .sort();
  const needed = landings + 2 + HIDDEN_TABS;
  if (eligible.length < needed) throw new Error(`--landings ${landings} needs ${needed} area or active project notes without a due scheduled row; the vault has ${eligible.length}`);
  const chosen = spread(eligible, needed);
  const hidden = spread(chosen, HIDDEN_TABS);
  const rows = chosen.filter((note) => !hidden.includes(note));
  rows.forEach((note, index) => {
    fs.appendFileSync(path.join(vault, note), `\n\n## ${LANDING_MARKER}\n\n${landingRow(index)}\n`);
  });
  return { rows, hidden };
}

// Runs inside Obsidian. Every number comes from the page's own clock.
function installLandingProbe(marker) {
  const { workspace, vault } = window.app;
  const now = () => performance.now();
  const probe = { answer: null, counts: null };
  const count = (name, by = 1) => { if (probe.counts) probe.counts[name] += by; };

  const { ChildProcess } = window.require("child_process");
  const spawn = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function countedSpawn(options) {
    if (/(?:^|\/)bob$/u.test(String(options && options.file))) count("bobProcesses");
    return spawn.apply(this, arguments);
  };

  let editorView = workspace.activeEditor.editor.cm;
  while (!Object.prototype.hasOwnProperty.call(editorView, "update")) editorView = Object.getPrototypeOf(editorView);
  const update = editorView.update;
  editorView.update = function countedUpdate() {
    // Obsidian hides a background tab with an inline style.
    const leaf = this.dom.closest(".workspace-leaf");
    count(leaf && leaf.style.display === "none" ? "hiddenEditorUpdates" : "shownEditorUpdates");
    return update.apply(this, arguments);
  };

  for (const leaf of workspace.getLeavesOfType("markdown")) {
    if (leaf.view.getMode() !== "preview") continue;
    new MutationObserver(() => count("readingViewRepaints")).observe(leaf.view.contentEl, { childList: true, characterData: true, subtree: true });
  }

  try {
    new PerformanceObserver((list) => {
      for (const task of list.getEntries()) if (probe.answer && task.startTime + task.duration > probe.answer.armed) count("longTaskMs", task.duration);
    }).observe({ entryTypes: ["longtask"] });
  } catch { /* the count stays zero */ }

  // The first notice after the key: what the answer did. The landing shows its
  // own later. Obsidian adds its container along with the notice.
  const seeNotice = (node) => {
    if (probe.answer && probe.answer.notice === null && node.classList && (node.classList.contains("notice") || node.querySelector(".notice"))) probe.answer.notice = now();
  };
  const watched = new WeakSet();
  const watchNotices = (node) => {
    if (!node.classList || !node.classList.contains("notice-container") || watched.has(node)) return;
    watched.add(node);
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(seeNotice))).observe(node, { childList: true });
  };
  document.querySelectorAll(".notice-container").forEach(watchNotices);
  new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => {
    watchNotices(node);
    seeNotice(node);
  }))).observe(document.body, { childList: true });

  vault.on("modify", (file) => {
    if (probe.answer && probe.answer.write === null && file.path === probe.answer.from) probe.answer.write = now();
  });

  window.addEventListener("keydown", (event) => {
    if (probe.answer && event.code === "KeyP" && event.altKey) probe.answer.key = event.timeStamp;
  }, true);

  // `shown` is the frame after the one that drew the next row, so that row is
  // on screen by then.
  const eachFrame = () => {
    requestAnimationFrame(eachFrame);
    const { answer } = probe;
    if (!answer || answer.shown !== null) return;
    if (answer.drawn !== null) {
      answer.shown = now();
      return;
    }
    const view = workspace.activeLeaf && workspace.activeLeaf.view;
    if (!view || !view.file || view.file.path === answer.from) return;
    if (answer.opened === null) answer.opened = now();
    const text = view.contentEl.querySelector(".cm-content");
    if (text && text.textContent.includes(marker)) answer.drawn = now();
  };
  requestAnimationFrame(eachFrame);

  window.__bobLandings = {
    // Call this before the key: Obsidian answers it, notice included, before
    // the listener above hears of it.
    arm() {
      probe.counts = { bobProcesses: 0, shownEditorUpdates: 0, hiddenEditorUpdates: 0, readingViewRepaints: 0, longTaskMs: 0 };
      probe.answer = { armed: now(), from: workspace.getActiveFile().path, key: null, write: null, notice: null, opened: null, drawn: null, shown: null };
    },
    shown: () => Boolean(probe.answer && probe.answer.shown !== null),
    // How far an answer got, for a failure message.
    reached: () => (probe.answer ? ["key", "write", "notice", "opened", "drawn"].filter((step) => probe.answer[step] !== null).join(",") || "nothing" : "nothing")
      + (document.querySelector(".modal-container") ? ",card-open" : ""),
    // Milliseconds from the key. No note name or text leaves the page.
    take() {
      const { answer, counts } = probe;
      probe.answer = null;
      probe.counts = null;
      const since = (at) => (at === null ? null : at - answer.key);
      return { writeMs: since(answer.write), noticeMs: since(answer.notice), openedMs: since(answer.opened), shownMs: since(answer.shown), ...counts };
    },
  };
  return true;
}

function openTabsExpression(notes) {
  return `(async () => {
    const { vault, workspace } = window.app;
    const opened = new Set();
    const open = async (path, mode) => {
      const leaf = workspace.getLeaf("tab");
      opened.add(leaf);
      await leaf.setViewState({ type: "markdown", state: { file: path, mode, source: false }, active: true });
      workspace.setActiveLeaf(leaf, { focus: true });
      await new Promise((resolve) => setTimeout(resolve, 1000));
    };
    const before = [];
    workspace.iterateRootLeaves((leaf) => { before.push(leaf); });
    const hidden = ${JSON.stringify(notes.hidden)};
    for (const [index, path] of hidden.entries()) await open(path, index === hidden.length - 1 ? "preview" : "source");
    await open(${JSON.stringify(notes.rows[0])}, "source");
    // Closing the last tab would take its group along, so these go last.
    before.filter((leaf) => !opened.has(leaf)).forEach((leaf) => leaf.detach());
    return workspace.getLeavesOfType("markdown").length;
  })()`;
}

// Starts the walk from the first row, so it lands on the second one.
function startWalkExpression() {
  return `(async () => {
    const { workspace, plugins } = window.app;
    const { editor } = workspace.activeEditor;
    const line = editor.getValue().split("\\n").findIndex((text) => text.includes("#task ${LANDING_MARKER}"));
    editor.setCursor({ line, ch: 0 });
    editor.focus();
    return plugins.plugins["bob-navigation-hotkeys"].jumpToDueTask(1);
  })()`;
}

// Whether the walk has landed on an added row and would take an answer now.
function landedExpression() {
  return `(() => {
    const { workspace, plugins } = window.app;
    const walk = plugins.plugins["bob-navigation-hotkeys"];
    const editor = workspace.activeEditor && workspace.activeEditor.editor;
    if (!editor || walk.reviewWalkBusy()) return "busy";
    const landing = walk.reviewLanding;
    const text = editor.getLine(editor.getCursor().line);
    if (!text.includes(${JSON.stringify(LANDING_MARKER)})) return "on-another-row";
    return landing && landing.text === text && landing.path === workspace.getActiveFile().path ? "landed" : "not-landed";
  })()`;
}

async function measureLandings(client, { notes, landings, evaluate, waitFor, sendKey, modifiers, prepare }) {
  await prepare(client);
  const openTabs = await evaluate(client, openTabsExpression(notes), 60_000);
  if (openTabs !== OPEN_TABS) throw new Error(`expected ${OPEN_TABS} open tabs, found ${openTabs}`);
  const landed = async (index) => {
    try { await waitFor(client, `${landedExpression()} === "landed"`, "landed-row"); } catch (error) {
      throw new Error(`answer ${index + 1}: ${error.message} ${await evaluate(client, landedExpression())}`);
    }
  };
  if (await evaluate(client, startWalkExpression(), LANDING_TIMEOUT_MS) !== true) throw new Error("the review walk did not start");
  await landed(0);
  await evaluate(client, `(${installLandingProbe.toString()})(${JSON.stringify(LANDING_MARKER)})`);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const samples = [];
  const startedAt = Date.now();
  for (let index = 0; index < landings; index += 1) {
    await landed(index);
    await evaluate(client, "window.__bobLandings.arm()");
    await sendKey(client, "p", "KeyP", modifiers({ alt: true }), undefined, LANDING_TIMEOUT_MS);
    try { await waitFor(client, "window.__bobLandings.shown()", "next-note", LANDING_TIMEOUT_MS); } catch (error) {
      throw new Error(`answer ${index + 1}: ${error.message}; reached ${await evaluate(client, "window.__bobLandings.reached()")}, ${await evaluate(client, landedExpression())}`);
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    samples.push(await evaluate(client, "window.__bobLandings.take()"));
  }
  const timer = await evaluate(client, `(() => {
    const walk = window.app.plugins.plugins["bob-navigation-hotkeys"].api.reviewWalk;
    return typeof walk.timings === "function" ? walk.timings() : null;
  })()`);
  return { openTabs, drivenMs: Date.now() - startedAt, samples, timer, summary: landingSummary(samples) };
}

function middleAndWorst(values) {
  const known = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!known.length) return { median: null, worst: null };
  const half = Math.floor(known.length / 2);
  const median = known.length % 2 ? known[half] : (known[half - 1] + known[half]) / 2;
  return { median: Math.round(median), worst: Math.round(known.at(-1)) };
}

const between = (from, to) => (Number.isFinite(from) && Number.isFinite(to) ? to - from : null);

const SUMMARY_ROWS = Object.freeze([
  ["noticeToShownMs", "Notice to next note (ms)", (sample) => between(sample.noticeMs, sample.shownMs)],
  ["writeToShownMs", "Write to next note (ms)", (sample) => between(sample.writeMs, sample.shownMs)],
  ["keyToShownMs", "Key to next note (ms)", (sample) => sample.shownMs],
  ["keyToWriteMs", "Key to write (ms)", (sample) => sample.writeMs],
  ["longTaskMs", "Long tasks (ms)", (sample) => sample.longTaskMs],
  ["bobProcesses", "`bob` processes", (sample) => sample.bobProcesses],
  ["shownEditorUpdates", "Updates to the shown editor", (sample) => sample.shownEditorUpdates],
  ["hiddenEditorUpdates", "Updates to hidden editors", (sample) => sample.hiddenEditorUpdates],
  ["readingViewRepaints", "Repaints of the hidden Reading view", (sample) => sample.readingViewRepaints],
]);

function landingSummary(samples) {
  return Object.fromEntries(SUMMARY_ROWS.map(([name, _label, read]) => [name, middleAndWorst(samples.map(read))]));
}

function landingsMarkdown(report) {
  const { landings, startup } = report.scenarios[0];
  const lines = [
    "# Review-walk landings",
    "",
    `Host ${report.provenance.host}, Obsidian ${startup.obsidianVersion}, plugins ${report.provenance.pluginSourceSha}${report.provenance.pluginSourceDirty ? " with local changes" : ""}.`,
    `${landings.samples.length} landings with ${landings.openTabs} open tabs in ${report.input.markdownFiles} notes; driven in ${Math.round(landings.drivenMs / 1000)} s.`,
    "",
    "| Per landing | Median | Worst |",
    "| --- | ---: | ---: |",
    ...SUMMARY_ROWS.map(([name, label]) => `| ${label} | ${landings.summary[name].median ?? "n/a"} | ${landings.summary[name].worst ?? "n/a"} |`),
    "",
  ];
  return lines.join("\n");
}

module.exports = {
  HIDDEN_TABS,
  LANDING_BOB_CONFIG,
  LANDING_MARKER,
  MAX_LANDINGS,
  OPEN_TABS,
  addLandingRows,
  installLandingProbe,
  landingNoteIsEligible,
  landingRow,
  landingSummary,
  landingsMarkdown,
  measureLandings,
};
