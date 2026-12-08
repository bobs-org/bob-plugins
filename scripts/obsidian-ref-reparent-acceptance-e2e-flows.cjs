// Real-Obsidian acceptance flows for reference reparent gestures. Every
// mutation is driven through the rendered editor, keymaps, or picker; Bob
// is real behind a logging/delay/capability shim and all final bytes are
// checked on disk in the disposable scratch Git vault.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const FLOW_NAMES = Object.freeze([
  "lives-under-picker-layout-and-consequence",
  "managed-embed-keeps-pane-and-cursor",
  "yaml-offer-enter-moves-each-dismissal-restores",
  "old-binary-and-missing-ledger-never-write",
  "delayed-apply-dismissal-and-save-conflicts",
  "hotkey-moves-reference-task-embed-parent-together",
]);

const KEY_TABLE = Object.freeze({
  Enter: ["Enter", 13, "\r"],
  Escape: ["Escape", 27],
  Tab: ["Tab", 9],
  ArrowUp: ["ArrowUp", 38],
  ArrowDown: ["ArrowDown", 40],
  "[": ["BracketLeft", 219, "["],
  "-": ["Minus", 189, "-"],
  "=": ["Equal", 187, "="],
});

function flowNames() { return [...FLOW_NAMES]; }

async function sendKey(client, key, options = {}) {
  const entry = KEY_TABLE[key] || ["Key" + String(key).toUpperCase(), String(key).toUpperCase().charCodeAt(0), key.length === 1 ? key : undefined];
  const modifiers = (options.ctrl ? 2 : 0) | (options.alt ? 1 : 0) | (options.shift ? 8 : 0);
  const printable = entry[2] && !options.ctrl && !options.alt;
  await client.call("Input.dispatchKeyEvent", {
    type: printable ? "keyDown" : "rawKeyDown", key, code: entry[0],
    windowsVirtualKeyCode: entry[1], nativeVirtualKeyCode: entry[1], modifiers,
    ...(printable ? { text: entry[2], unmodifiedText: entry[2] } : {}),
  });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp", key, code: entry[0], windowsVirtualKeyCode: entry[1],
    nativeVirtualKeyCode: entry[1], modifiers,
  });
}

function disk(ctx, notePath) { return fs.readFileSync(path.join(ctx.vaultReal, notePath), "utf8"); }

function logRows(ctx) {
  try {
    return fs.readFileSync(ctx.bobLog, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  } catch (_) { return []; }
}

function startedCalls(ctx) { return logRows(ctx).filter((row) => row.event === "start"); }

function reparentCalls(ctx, rows = startedCalls(ctx)) {
  return rows.filter((row) => row.args?.[0] === "ref" && row.args?.[1] === "reparent");
}

function liveReparentCalls(ctx, rows = startedCalls(ctx)) {
  return reparentCalls(ctx, rows).filter((row) => !row.args.includes("-d"));
}

function completedReparentReports(ctx) {
  return logRows(ctx).filter((row) => row.event === "finish"
    && row.args?.[0] === "ref" && row.args?.[1] === "reparent")
    .map((row) => {
      let report = null;
      try { report = JSON.parse(row.stdout || ""); } catch (_) {}
      return { ...row, report };
    });
}

function commandCalls(ctx, rows = startedCalls(ctx), command) {
  return rows.filter((row) => row.args?.[0] === command);
}

function git(ctx, args) {
  const result = spawnSync("git", ["-C", ctx.vaultReal, ...args], { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return String(result.stdout || "").trim();
}

async function until(predicate, label, timeoutMs = 20_000, pollMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let value;
  while (Date.now() < deadline) {
    value = await predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function waitForDisk(ctx, notePath, predicate, label, timeoutMs = 25_000) {
  return until(() => {
    try {
      const value = disk(ctx, notePath);
      return predicate(value) ? value : null;
    } catch (_) { return null; }
  }, label, timeoutMs);
}

async function activePath(client) {
  return client.evaluate("app.workspace.activeLeaf?.view?.file?.path || ''");
}

async function focusEditor(client) {
  return client.evaluate(`(() => {
    const editor = app.workspace.activeLeaf?.view?.editor;
    try { editor?.focus?.(); } catch (_) {}
    return Boolean(editor);
  })()`);
}

async function closePropertyEditor(client, label) {
  const isOpen = () => client.evaluate(`Boolean(app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal?.isOpen)`);
  if (!(await isOpen())) return false;
  await sendKey(client, "Escape");
  await until(async () => !(await isOpen()), label, 15000, 100);
  return true;
}

async function waitForPropertyEditor(client, notePath, label) {
  return until(async () => {
    const state = await client.evaluate(`(() => {
      const modal = app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal;
      return modal?.isOpen ? { path: modal.filePath || "", rendered: Boolean(document.querySelector(".bob-property-editor")) } : null;
    })()`);
    return state?.path === notePath && state.rendered ? state : null;
  }, label, 20000, 100);
}

async function landOnReviewTask(client, taskMarker, maxSteps = 80) {
  const state = () => client.evaluate(`(() => {
    const nav = app.plugins.plugins["bob-navigation-hotkeys"];
    return {
      current: nav?.reviewWalkCurrent || null,
      landing: nav?.reviewLanding || null,
      epoch: Number(nav?.reviewLandingEpoch) || 0,
      busy: Boolean(nav?.reviewWalkBusy?.()),
    };
  })()`);
  for (let step = 0; step < maxSteps; step += 1) {
    const before = await state();
    await sendKey(client, "J", { ctrl: true, alt: true });
    const landed = await until(async () => {
      const current = await state();
      return current.epoch > before.epoch && !current.busy ? current : null;
    }, "freshness review landing", 5000, 100);
    if (String(landed.current?.text || "").includes(taskMarker)) return landed;
  }
  throw new Error(`The real freshness walk did not land on ${taskMarker} after ${maxSteps} steps`);
}

async function openSplitNote(client, notePath) {
  return client.evaluate(`(async () => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(notePath)});
    if (!file) return { ok: false, reason: "missing", path: ${JSON.stringify(notePath)} };
    const leaf = app.workspace.getLeaf("split");
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    return { ok: true, id: leaf.id, path: leaf.view?.file?.path || "" };
  })()`);
}

async function waitForPicker(client, expectedPath = "") {
  const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
  return wait(client, `(() => {
    const plugin = app.plugins.plugins["bob-ledger-tools"];
    const modal = plugin?.refReparentPickerActive;
    return modal?.pickerOpen ? { open: true, notePath: modal.session?.notePath || "", route: modal.session?.selectedRoute || "", preview: modal.session?.previewState?.status || "" } : null;
  })()`, (value) => value?.open === true && (!expectedPath || value.notePath === expectedPath), "reference picker", 25000);
}

async function searchPicker(client, query, expectedRoute, options = {}) {
  await client.evaluate(`(() => {
    const modal = app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive;
    const input = modal?.inputEl;
    if (!input) return false;
    input.focus(); input.value = ${JSON.stringify(query)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
  return wait(client, `(() => {
    const modal = app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive;
    const session = modal?.session;
    return session ? {
      route: session.selectedRoute || "", status: session.previewState?.status || "",
      previewRoute: session.previewState?.route || "", text: modal.statusEl?.textContent || "",
      rows: (session.ranked?.rows || []).map((row) => ({ route: row.route, current: row.current === true, disabled: row.disabled === true, child: row.child === true })),
    } : null;
  })()`, (value) => value?.route === expectedRoute && (value.status === "ok" || (options.allowFailure === true && value.status === "failed"))
    && (value.status === "failed" || value.previewRoute === expectedRoute),
  `preview for ${expectedRoute}`, 30000);
}

async function openRefPropertyEditor(client, shared, notePath) {
  await shared.openNote(client, notePath, "live");
  await focusEditor(client);
  await sendKey(client, "=");
  const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
  await wait(client, `Boolean(app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal?.isOpen)`, Boolean, `Ref Card editor for ${notePath}`, 20000);
  await wait(client, `Boolean(document.querySelector(".bob-property-editor"))`, Boolean, `rendered properties for ${notePath}`, 20000);
  await wait(client, `(() => {
    const report = app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal?.report;
    return report?.note_kind === "reference"
      && Array.isArray(report.contract?.settings)
      && report.contract.settings.some((row) => row?.id === "parent");
  })()`, Boolean, `loaded reference settings for ${notePath}`, 30000);
  return client.evaluate(`(() => {
    const modal = app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal;
    return { path: modal?.filePath || "", focusSettings: modal?.focusSettings === true, report: modal?.report || null };
  })()`);
}

async function clickPropertyRow(client, settingId) {
  const clicked = await client.evaluate(`(() => {
    const row = document.querySelector('[data-property-row="setting::${settingId}"]');
    if (!row) return false;
    row.focus();
    row.click();
    return true;
  })()`);
  if (clicked) await sendKey(client, "Enter");
  return clicked;
}

async function beginYamlExcursion(client, shared, notePath) {
  // A completed YAML offer deliberately returns to the Ref Card. Close that
  // card before starting another excursion so the test's '=' and 'y' reach a
  // fresh editor gesture instead of an already-open modal.
  await closePropertyEditor(client, `previous Ref Card closes before ${notePath} Source`);
  await shared.openNote(client, notePath, "live");
  await until(() => activePath(client).then((active) => active === notePath), `active reference note ${notePath}`, 15000, 100);
  const initial = await client.evaluate(`(() => {
    const plugin = app.plugins.plugins["bob-ledger-tools"];
    return { sequence: plugin?.refYamlOfferSeq ?? null, active: Boolean(plugin?.refYamlOfferActive) };
  })()`);
  await focusEditor(client);
  await sendKey(client, "=");
  await waitForPropertyEditor(client, notePath, "reference properties before Source");
  await sendKey(client, "y");
  const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
  await wait(client, `(() => {
    const view = app.workspace.activeLeaf?.view;
    return view?.getMode?.() === "source" && Boolean(document.querySelector("[data-album-yaml-done]"));
  })()`, Boolean, "first Props Source excursion", 20000);
  return initial;
}

async function editYamlParent(client, route, marker) {
  return client.evaluate(`(() => {
    const view = app.workspace.activeLeaf?.view;
    const editor = view?.editor;
    if (!editor || typeof editor.lineCount !== "function" || typeof editor.setLine !== "function") return { ok: false, reason: "editor-missing" };
    let parentLine = -1;
    let bodyLine = -1;
    for (let line = 0; line < editor.lineCount(); line += 1) {
      const text = editor.getLine(line);
      if (/^parent\\s*:/.test(text)) parentLine = line;
      if (bodyLine < 0 && text.includes("No reading task owns this residence.")) bodyLine = line;
    }
    if (parentLine < 0) return { ok: false, reason: "parent-missing" };
    if (bodyLine < 0) {
      for (let line = 0; line < editor.lineCount(); line += 1) {
        if (editor.getLine(line).includes("Some notes.")) { bodyLine = line + 1; break; }
      }
    }
    const beforeParent = editor.getLine(parentLine);
    editor.setLine(parentLine, 'parent: "[[' + ${JSON.stringify(route)} + ']]" # edited by acceptance');
    if (bodyLine >= 0 && bodyLine < editor.lineCount()) editor.setLine(bodyLine, "Unrelated acceptance edit " + ${JSON.stringify(marker)} + ".");
    else editor.replaceRange("\\nUnrelated acceptance edit " + ${JSON.stringify(marker)} + ".\\n", { line: editor.lineCount() - 1, ch: editor.getLine(editor.lineCount() - 1).length });
    return { ok: true, beforeParent, changedParent: editor.getLine(parentLine), bodyLine };
  })()`);
}

async function clickDone(client, shared, label) {
  const clicked = await client.evaluate(`(() => {
    const button = document.querySelector("[data-album-yaml-done]");
    if (!button) return false;
    button.click(); return true;
  })()`);
  if (!clicked) throw new Error(`Source Done button missing after ${label}`);
  const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
  await wait(client, `Boolean(app.plugins.plugins["bob-ledger-tools"]?.refYamlOfferActive?.offerOpen)`, Boolean, `YAML reparent offer after ${label}`, 25000);
  return client.evaluate(`(() => ({
    text: document.querySelector(".bob-ref-yaml-offer-title")?.textContent || "",
    hint: document.querySelector(".bob-ref-yaml-offer-hint")?.textContent || "",
  }))()`);
}

async function startYamlChange(ctx, notePath, route, marker) {
  const { client, shared } = ctx;
  const before = disk(ctx, notePath);
  const initial = await beginYamlExcursion(client, shared, notePath);
  const edit = await editYamlParent(client, route, marker);
  if (!edit.ok) throw new Error("could not edit parent in real Props Source: " + JSON.stringify(edit));
  const offer = await clickDone(client, shared, marker);
  return { before, initial, edit, offer };
}

async function runFlows(ctx) {
  const { check, attempt } = ctx;
  for (const name of FLOW_NAMES) {
    try {
      const result = await flows[name](ctx);
      check(name, result?.ok === true, result);
    } catch (error) {
      let cleanup = null;
      try {
        cleanup = await ctx.client.evaluate(`(() => {
          const picker = app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive;
          if (picker?.pickerOpen && typeof picker.close === "function") picker.close();
          return { pickerOpen: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen) };
        })()`);
      } catch (cleanupError) {
        cleanup = { error: String(cleanupError?.message || cleanupError) };
      }
      check(name, false, { error: String(error?.stack || error), cleanup });
    }
  }
  check("reparent-flows-registered", true, { flows: FLOW_NAMES.length, runnerAttemptAdapter: typeof attempt === "function" });
}

const flows = {
  "hotkey-moves-reference-task-embed-parent-together": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    const source = "sase.md";
    const dest = "bob.md";
    await shared.setViewport(client, 1400, 1000);
    await shared.openNote(client, source, "live");
    const sourceLeaf = await client.evaluate("app.workspace.activeLeaf?.id || ''");
    await openSplitNote(client, dest);
    const destLeaf = await client.evaluate("app.workspace.activeLeaf?.id || ''");
    await openSplitNote(client, ref);
    const refLeaf = await client.evaluate("app.workspace.activeLeaf?.id || ''");
    const readPanes = () => client.evaluate(`(() => {
      const read = (id) => {
        let leaf = null;
        app.workspace.iterateAllLeaves((candidate) => {
          if (candidate?.id === id) leaf = candidate;
        });
        return { path: leaf?.view?.file?.path || "", text: leaf?.view?.editor?.getValue?.() || "" };
      };
      return {
        source: read(${JSON.stringify(sourceLeaf)}),
        destination: read(${JSON.stringify(destLeaf)}),
        ref: read(${JSON.stringify(refLeaf)}),
      };
    })()`);
    const panesBefore = await readPanes();
    if (panesBefore.source.path !== source || panesBefore.destination.path !== dest || panesBefore.ref.path !== ref) {
      throw new Error("split-pane setup did not retain the three expected notes: " + JSON.stringify(panesBefore));
    }
    const beforeRef = disk(ctx, ref);
    const beforeSource = disk(ctx, source);
    const blockId = "ref-live-sase";
    const annotation = "- [h:: existing annotation] [page:: 2]";
    const refViewBefore = await client.evaluate(`(() => {
      let leaf = null;
      app.workspace.iterateAllLeaves((candidate) => {
        if (candidate?.id === ${JSON.stringify(refLeaf)}) leaf = candidate;
      });
      return leaf?.view?.editor?.getValue?.() || "";
    })()`);
    await client.evaluate(`(() => {
      let leaf = null;
      app.workspace.iterateAllLeaves((candidate) => {
        if (candidate?.id === ${JSON.stringify(refLeaf)}) leaf = candidate;
      });
      const editor = leaf?.view?.editor;
      if (!editor) return false;
      editor.setValue(editor.getValue() + "\\nUnsaved acceptance edit that must survive the CLI move.\\n");
      editor.focus(); return true;
    })()`);
    await sendKey(client, "-", { ctrl: true, shift: true });
    await waitForPicker(client, ref);
    const preview = await searchPicker(client, "bob", "bob");
    if (!preview.text || !/will live under bob/i.test(preview.text)) throw new Error("real preview consequence omitted the destination: " + JSON.stringify(preview));
    const callsBefore = reparentCalls(ctx).length;
    await sendKey(client, "Enter");
    await waitForDisk(ctx, ref, (text) => /parent:\s*"\[\[bob\]\]"/.test(text), "reference parent applied under Bob");
    const afterRef = disk(ctx, ref);
    const afterSource = await waitForDisk(ctx, source, (text) => !text.includes(`^${blockId}`), "reading task removed from source");
    const afterDest = await waitForDisk(ctx, dest, (text) => text.includes(`^${blockId}`), "reading task arrives in destination");
    if (!afterRef.includes("id: live_sase")) throw new Error("reference id changed");
    if (!afterRef.includes("Unsaved acceptance edit that must survive the CLI move.")) throw new Error("unrelated unsaved editor text was lost");
    if (!afterRef.includes(annotation)) throw new Error("annotation bytes changed");
    if (!afterRef.includes(`![[bob#^${blockId}]]`)) throw new Error("managed embed did not move with its reading task");
    if (!afterDest.includes(`[fresh:: 2026-11-20]`)) throw new Error("Bob's freshness stamp was not kept on the moved task");
    if (!afterDest.includes(`[[${ref.replace(/^ref\//, "").replace(/\.md$/, "")}]]`) && !afterDest.includes("live_sase")) {
      throw new Error("moved task no longer links to the same reference path");
    }
    if (beforeRef === afterRef || beforeSource === afterSource) throw new Error("the real CLI did not change the expected files");
    const calls = reparentCalls(ctx);
    if (calls.length !== callsBefore + 1) throw new Error(`expected one ref reparent call, saw ${calls.length - callsBefore}`);
    const args = calls[calls.length - 1].args;
    if (args[0] !== "ref" || args[1] !== "reparent" || !args.includes("-f") || !args.includes("json") || args.includes("-o")) {
      throw new Error("reparent used a non-online or malformed CLI argv: " + JSON.stringify(args));
    }
    const remote = git(ctx, ["rev-parse", "origin/master"]);
    const commitReport = await until(() => completedReparentReports(ctx).filter((row) => row.exitCode === 0
      && row.args?.[2] === ref && !row.args?.includes("-d"))
      .at(-1)?.report || null, "completed online reparent report", 25_000, 50);
    if (!commitReport?.applied || !commitReport?.committed || commitReport.sync?.pushed !== true) {
      throw new Error("Bob did not report the scoped reparent commit as pushed: " + JSON.stringify(commitReport));
    }
    const commitSha = commitReport.commit?.sha;
    if (!commitSha) throw new Error("Bob omitted the scoped reparent commit SHA");
    git(ctx, ["merge-base", "--is-ancestor", commitSha, "origin/master"]);
    const subject = git(ctx, ["show", "-s", "--format=%s", commitSha]);
    if (subject !== commitReport.commit.subject || !/bob ref reparent live_sase -> bob/.test(subject)) {
      throw new Error("pushed reparent commit subject does not record the move: " + subject);
    }
    const commitPaths = git(ctx, ["show", "--format=", "--name-only", commitSha]).split(/\r?\n/).filter(Boolean).sort();
    if (JSON.stringify(commitPaths) !== JSON.stringify(["bob.md", "ref/papers/live_sase.md", "sase.md"].sort())) {
      throw new Error("pushed reparent commit touched an unexpected scope: " + JSON.stringify(commitPaths));
    }
    await until(async () => {
      const panes = await readPanes();
      return !panes.source.text.includes(`^${blockId}`) && panes.destination.text.includes(`^${blockId}`) ? panes : null;
    }, "open task panes refresh after the reparent apply", 30000, 100);
    const paneState = await readPanes();
    if (paneState.source.path !== source || !paneState.source.text || paneState.source.text.includes(`^${blockId}`)) {
      throw new Error("open source pane did not show the removed task: " + JSON.stringify(paneState));
    }
    if (paneState.destination.path !== dest || !paneState.destination.text.includes(`^${blockId}`)) {
      throw new Error("open destination pane did not show the moved task: " + JSON.stringify(paneState));
    }
    const notices = await client.evaluate(`Array.from(document.querySelectorAll(".notice")).map((node) => node.textContent || "")`);
    if (!notices.some((text) => /now lives under bob/i.test(text))) throw new Error("user toast omitted the real move consequence: " + JSON.stringify(notices));
    return { ok: true, cliArgs: args, commit: { sha: commitSha, remote, subject, paths: commitPaths }, paneState, consequence: preview.text, toast: notices, invariants: { blockId, id: "live_sase", annotation, unsavedEdit: true } };
  },

  "managed-embed-keeps-pane-and-cursor": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_bob.md";
    await shared.openNote(client, ref, "live");
    await client.evaluate(`(() => {
      const editor = app.workspace.activeLeaf?.view?.editor;
      if (!editor) return false;
      for (let line = 0; line < editor.lineCount(); line += 1) if (editor.getLine(line).trim() === "![[bob#^ref-live-bob]]") { editor.setCursor({ line, ch: 0 }); return true; }
      return false;
    })()`);
    const beforeCursor = await client.evaluate("app.workspace.activeLeaf?.view?.editor?.getCursor?.() || null");
    await sendKey(client, "M", { ctrl: true, shift: true });
    await waitForPicker(client, ref);
    const managed = await client.evaluate(`(() => ({
      path: app.workspace.activeLeaf?.view?.file?.path || "",
      cursor: app.workspace.activeLeaf?.view?.editor?.getCursor?.() || null,
      notePath: app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.session?.notePath || "",
    }))()`);
    if (managed.path !== ref || managed.notePath !== ref || managed.cursor?.line !== beforeCursor?.line) throw new Error("managed embed did not retain reference pane/cursor: " + JSON.stringify({ beforeCursor, managed }));
    const beforeLog = startedCalls(ctx).length;
    await sendKey(client, "Escape");
    await shared.sleep(250);
    await client.evaluate(`(() => {
      const editor = app.workspace.activeLeaf?.view?.editor;
      if (!editor) return false;
      for (let line = 0; line < editor.lineCount(); line += 1) if (editor.getLine(line).trim() === "![[sase#^orphan-bare]]") { editor.setCursor({ line, ch: 0 }); return true; }
      return false;
    })()`);
    await sendKey(client, "M", { ctrl: true, shift: true });
    await shared.sleep(600);
    const arbitrary = await client.evaluate(`Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen)`);
    if (arbitrary) throw new Error("Ctrl+Shift+M on an arbitrary body embed opened the ref picker");
    const afterArbitrary = startedCalls(ctx).slice(beforeLog);
    if (reparentCalls(ctx, afterArbitrary).length !== 0) throw new Error("arbitrary body embed spawned ref reparent");
    await shared.openNote(client, "sase.md", "live");
    const taskLine = await client.evaluate(`(() => {
      const editor = app.workspace.activeLeaf?.view?.editor;
      if (!editor) return -1;
      for (let line = 0; line < editor.lineCount(); line += 1) if (editor.getLine(line).includes("^reparent-ordinary")) { editor.setCursor({ line, ch: 0 }); return line; }
      return -1;
    })()`);
    if (taskLine < 0) throw new Error("seeded ordinary task is missing from Sase");
    const landed = await landOnReviewTask(client, "^reparent-ordinary");
    const beforeOrdinary = startedCalls(ctx).length;
    await sendKey(client, "M", { ctrl: true, shift: true });
    const wait = require("./obsidian-record-card-e2e.cjs").waitFor;
    const ordinary = await wait(client, `(() => {
      const nav = app.plugins.plugins["bob-navigation-hotkeys"];
      const picker = nav?.activeTaskMoveDestinationPicker;
      const ranges = Array.isArray(picker?.session?.ranges) ? picker.session.ranges : [];
      return picker ? {
        open: true,
        containsTask: ranges.some((range) => Array.isArray(range?.lines)
          && range.lines.some((line) => String(line).includes("^reparent-ordinary"))),
        reviewOrigin: picker.session?.reviewOrigin || null,
        query: picker.inputEl?.value || "",
      } : null;
    })()`, (value) => value?.open === true, "ordinary task JS mover", 20000);
    if (!ordinary.containsTask) throw new Error("ordinary task did not use its real JS task-move picker: " + JSON.stringify(ordinary));
    if (!ordinary.reviewOrigin || !landed.landing) throw new Error("ordinary task mover did not capture the active review-walk landing: " + JSON.stringify({ ordinary, landed }));
    const ordinaryCalls = startedCalls(ctx).slice(beforeOrdinary);
    if (reparentCalls(ctx, ordinaryCalls).length !== 0) throw new Error("ordinary task Ctrl+Shift+M invoked ref reparent");
    await client.evaluate(`(() => {
      const picker = app.plugins.plugins["bob-navigation-hotkeys"]?.activeTaskMoveDestinationPicker;
      if (!picker?.inputEl) return false;
      picker.inputEl.focus(); picker.inputEl.value = "bob";
      picker.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
    await until(async () => client.evaluate(`(() => {
      const picker = app.plugins.plugins["bob-navigation-hotkeys"]?.activeTaskMoveDestinationPicker;
      return picker?.visibleItems?.some((item) => item.file?.path === "bob.md") === true;
    })()`), "Bob destination in the ordinary task picker", 15000);
    await sendKey(client, "Enter");
    await waitForDisk(ctx, "sase.md", (text) => !text.includes("^reparent-ordinary"), "ordinary task removed by the JS mover");
    const moved = await waitForDisk(ctx, "bob.md", (text) => text.includes("^reparent-ordinary"), "ordinary task arrives in Bob");
    await until(async () => (await activePath(client)) === "bob.md", "ordinary task move focuses its destination", 15000);
    const parked = await client.evaluate(`(() => {
      const nav = app.plugins.plugins["bob-navigation-hotkeys"];
      return {
        current: nav?.reviewWalkCurrent || null,
        landing: nav?.reviewLanding || null,
        anchor: nav?.reviewAnchor || null,
        busy: Boolean(nav?.reviewWalkBusy?.()),
      };
    })()`);
    if (parked.current || parked.landing || !parked.anchor || parked.busy) throw new Error("ordinary task move did not park the active review walk: " + JSON.stringify(parked));
    const afterOrdinary = startedCalls(ctx).slice(beforeOrdinary);
    if (reparentCalls(ctx, afterOrdinary).length !== 0) throw new Error("ordinary task JS move spawned ref reparent");
    return { ok: true, managed, arbitrary: { opened: arbitrary, spawned: reparentCalls(ctx, afterArbitrary).length }, ordinary: { containsTask: ordinary.containsTask, reviewOrigin: ordinary.reviewOrigin, parked, destination: "bob.md", movedTask: moved.includes("^reparent-ordinary"), spawned: reparentCalls(ctx, afterOrdinary).length } };
  },

  "lives-under-picker-layout-and-consequence": async (ctx) => {
    const { client, shared, report, outDir } = ctx;
    await shared.setTheme(client, "light");
    await shared.setViewport(client, 1400, 1000);
    const cases = [
      { path: "ref/papers/live_sase.md", target: "bob", label: "task-owned" },
      { path: "ref/papers/frontmatter_owned.md", target: "bob", label: "frontmatter-owned" },
    ];
    const rows = [];
    for (const item of cases) {
      const editor = await openRefPropertyEditor(client, shared, item.path);
      if (editor.path !== item.path) throw new Error(`Ref Card route opened the wrong note: ${JSON.stringify(editor)}`);
      const parent = (editor.report?.contract?.settings || []).find((row) => row.id === "parent");
      if (!parent || parent.route !== "reading_task") throw new Error(`${item.label} residence row lost the reading_task route: ${JSON.stringify(parent)}`);
      if (item.label === "task-owned" && parent.action !== "ref_reparent") throw new Error("task-owned Lives under row dropped action=ref_reparent");
      if (item.label === "frontmatter-owned" && parent.action != null) throw new Error("frontmatter-owned residence should use the parent-row route without a task action");
      const clicked = await clickPropertyRow(client, "parent");
      if (!clicked) throw new Error("rendered Lives under row was missing");
      await waitForPicker(client, item.path);
      const preview = await searchPicker(client, item.target, item.target);
      const current = preview.rows.find((row) => row.current && row.disabled);
      if (!current) throw new Error(`${item.label} picker did not show a disabled current residence: ${JSON.stringify(preview.rows)}`);
      if (!preview.rows.some((row) => row.route === item.target && !row.disabled)) throw new Error(`${item.label} picker omitted eligible ${item.target}`);
      if (!/will live under/i.test(preview.text)) throw new Error(`${item.label} preview did not explain the consequence: ${preview.text}`);
      const shot = await shared.capture(client, outDir, `ref-reparent-lives-under-${item.label}-light`, 1400, "light", "picker");
      report.screenshots.push({ ...shot, name: `ref-reparent-lives-under-${item.label}-light`, reference: item.path, preview: preview.text, visualVerdict: "pending inspection" });
      rows.push({ label: item.label, reference: item.path, action: parent.action || null, route: parent.route, current, target: item.target, preview: preview.text, eligible: preview.rows.filter((row) => !row.disabled).map((row) => row.route) });
      await sendKey(client, "Escape");
      if (item.label === "task-owned") {
        await openRefPropertyEditor(client, shared, item.path);
        const readingClicked = await clickPropertyRow(client, "reading");
        if (!readingClicked) throw new Error("Reading row is missing");
        await until(async () => (await activePath(client)) !== item.path, "Reading row keeps opening the reading task", 15000);
        if (await client.evaluate(`Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen)`)) throw new Error("Reading row opened the residence picker");
        await shared.openNote(client, item.path, "live");
        await openRefPropertyEditor(client, shared, item.path);
        await client.evaluate(`navigator.clipboard.writeText("")`);
        const filenameClicked = await clickPropertyRow(client, "file_name");
        if (!filenameClicked) throw new Error("File name row is missing");
        const renameCommand = "bob ref rename live_sase <NEW>";
        await until(async () => await client.evaluate(`navigator.clipboard.readText().catch(() => "")`) === renameCommand, "File name route copies the existing rename command");
        const routes = await client.evaluate(`(async () => ({ picker: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen), editor: Boolean(app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal?.isOpen), clipboard: await navigator.clipboard.readText() }))()`);
        if (routes.picker || !routes.editor || routes.clipboard !== renameCommand) throw new Error("File name route did not hand off to the existing rename route: " + JSON.stringify(routes));
        await sendKey(client, "Escape");
        await until(async () => !(await client.evaluate(`Boolean(app.plugins.plugins["bob-ledger-tools"]?.propertyEditorModal?.isOpen)`)), "File name route editor closes after dismissal");
      }
    }
    return { ok: true, rows, screenshots: report.screenshots.map((shot) => shot.path), fileNameRoute: "copied the existing rename command while the editor stayed open until dismissal", readingRoute: "opened the reading task" };
  },

  "yaml-offer-enter-moves-each-dismissal-restores": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_bob.md";
    const initialCalls = reparentCalls(ctx).length;
    const first = await startYamlChange(ctx, ref, "sase", "accepted");
    if (first.initial.active || first.initial.sequence !== 0) throw new Error("first Source excursion started with hand-seeded YAML offer controller state: " + JSON.stringify(first.initial));
    if (!/Move the reading task to/i.test(first.offer.text)) throw new Error("YAML Done did not render the explicit move offer: " + JSON.stringify(first.offer));
    await sendKey(client, "Enter");
    await waitForDisk(ctx, "sase.md", (text) => text.includes("^ref-live-bob"), "YAML Enter moves reading task to Sase");
    await waitForDisk(ctx, "bob.md", (text) => !text.includes("^ref-live-bob"), "YAML Enter removes reading task from Bob");
    await waitForDisk(ctx, ref, (text) => /parent:\s*"\[\[sase\]\]"/.test(text), "YAML Enter persists new reference parent");
    await until(async () => {
      const state = await client.evaluate(`(() => {
        const plugin = app.plugins.plugins["bob-ledger-tools"];
        const modal = plugin?.propertyEditorModal;
        return {
          offerOpen: Boolean(plugin?.refYamlOfferActive?.offerOpen),
          modalOpen: modal?.isOpen === true,
          modalPath: modal?.filePath || "",
        };
      })()`);
      return !state.offerOpen && state.modalOpen && state.modalPath === ref ? state : null;
    }, "Ref Card reopens after accepted YAML move", 20000, 100);
    const acceptedCalls = reparentCalls(ctx).slice(initialCalls);
    if (acceptedCalls.length !== 1) throw new Error(`YAML Enter must invoke exactly one ref reparent, saw ${acceptedCalls.length}`);
    const appliedText = disk(ctx, ref);
    if (!appliedText.includes("id: live_bob") || !appliedText.includes("![[sase#^ref-live-bob]]")) throw new Error("YAML reparent changed reference identity or failed to move its managed embed");
    if (!disk(ctx, "sase.md").includes("[fresh:: 2026-11-20]")) throw new Error("YAML reading-task move lost Bob's freshness stamp");
    if (!appliedText.includes("Unrelated acceptance edit accepted.")) throw new Error("accepted YAML edit lost its unrelated body change");
    await closePropertyEditor(client, "Ref Card closes after accepted YAML move");
    const dismissals = [];
    for (const [index, gesture] of ["Escape", "q", "Ctrl+["].entries()) {
      const marker = `dismiss-${gesture.replace(/[^a-z]/gi, "-").toLowerCase()}`;
      const beforeLine = disk(ctx, ref).split(/\r?\n/).find((line) => /^parent\s*:/.test(line));
      const current = await startYamlChange(ctx, ref, "bob", marker);
      const changed = current.edit.changedParent;
      if (!changed.includes("bob")) throw new Error(`${gesture} scenario did not edit parent to Bob`);
      if (!/Unrelated acceptance edit/.test(disk(ctx, ref))) throw new Error(`${gesture} source excursion did not persist its unrelated edit before offer`);
      if (index === 0) {
        await client.evaluate(`(() => { document.querySelector(".bob-ref-yaml-offer-actions button:last-child")?.focus(); return true; })()`);
      } else {
        await client.evaluate(`(() => { app.workspace.activeLeaf?.view?.editor?.focus?.(); return true; })()`);
      }
      await sendKey(client, gesture === "Ctrl+[" ? "[" : gesture, gesture === "Ctrl+[" ? { ctrl: true } : {});
      await until(async () => !(await client.evaluate(`Boolean(app.plugins.plugins["bob-ledger-tools"]?.refYamlOfferActive?.offerOpen)`)), `${gesture} dismisses the YAML offer`, 15000);
      const restoredText = await waitForDisk(ctx, ref, (text) => text.includes(beforeLine), `${gesture} restores exact original parent span`);
      if (!restoredText.includes(`Unrelated acceptance edit ${marker}.`)) throw new Error(`${gesture} put-back lost the unrelated body edit`);
      if (restoredText.includes(changed)) throw new Error(`${gesture} left the changed parent span behind`);
      await waitForPropertyEditor(client, ref, `Ref Card reopens after ${gesture} put-back`);
      await closePropertyEditor(client, `Ref Card closes after ${gesture} put-back`);
      dismissals.push({ gesture, originalParent: beforeLine, changedParent: changed, unrelatedEdit: marker, restored: true, focus: index === 0 ? "inside-modal" : "outside-modal" });
    }
    const calls = reparentCalls(ctx).slice(initialCalls);
    if (calls.length !== 1) throw new Error(`dismissal keys unexpectedly applied a move (${calls.length} CLI calls)`);
    return { ok: true, accepted: { route: "sase", taskMoved: true, applied: acceptedCalls[0].args }, dismissals, invocationCount: calls.length };
  },

  "old-binary-and-missing-ledger-never-write": async (ctx) => {
    const { client, shared, flagDir } = ctx;
    const ref = "ref/papers/frontmatter_owned.md";
    await shared.openNote(client, ref, "live");
    const flags = require("node:path");
    const hiddenFlag = flags.join(flagDir, "catalog-no-ref-reparent");
    await until(async () => client.evaluate(`(() => {
      const nav = app.plugins.plugins["bob-navigation-hotkeys"];
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(ref)});
      return Boolean(file && nav?.isRefLibraryNoteFile?.(file));
    })()`), "reference frontmatter in the metadata cache", 15000, 100);
    try {
      fs.writeFileSync(hiddenFlag, "1");
      const availability = await client.evaluate(`(async () => {
        const plugin = app.plugins.plugins["bob-ledger-tools"];
        const entry = plugin?.propertyCapabilityEntry?.();
        if (entry?.entry) { entry.entry.refReparent = "unknown"; entry.entry.refReparentAttempts = 0; }
        return await plugin?.refReparentProbeCapability?.();
      })()`);
      if (availability?.status !== "absent" || availability.available) throw new Error("real catalog shim did not hide props_ref_reparent_v1: " + JSON.stringify(availability));
      const beforeBytes = disk(ctx, ref);
      const beforeCalls = startedCalls(ctx);
      await focusEditor(client);
      await sendKey(client, "-", { ctrl: true, shift: true });
      const oldBinaryState = await until(async () => {
        const state = await client.evaluate(`({ picker: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen), text: Array.from(document.querySelectorAll(".notice")).map((node) => node.textContent || "") })`);
        return state.picker || state.text.some((text) => /would be reverted|Ctrl\+Shift\+M/i.test(text)) ? state : null;
      }, "old-binary fallback guidance", 8000, 100);
      if (oldBinaryState.picker || !oldBinaryState.text.some((text) => /would be reverted|Ctrl\+Shift\+M/i.test(text))) throw new Error("old-binary guidance did not consume the real hotkey: " + JSON.stringify(oldBinaryState));
      const afterOldBinary = startedCalls(ctx).slice(beforeCalls.length);
      if (reparentCalls(ctx, afterOldBinary).length !== 0 || commandCalls(ctx, afterOldBinary, "props").length !== 0) throw new Error("old-binary exact ref reached a generic parent writer or reparent command");
      if (disk(ctx, ref) !== beforeBytes) throw new Error("old-binary fallback changed reference bytes");
      fs.unlinkSync(hiddenFlag);
      await client.evaluate(`(async () => {
        const plugin = app.plugins.plugins["bob-ledger-tools"];
        const slot = plugin?.propertyCapabilityEntry?.()?.entry;
        if (slot) { slot.refReparent = "unknown"; slot.refReparentAttempts = 0; }
        return await plugin?.refReparentProbeCapability?.();
      })()`);
      const apiState = await client.evaluate(`(() => {
        const api = app.plugins.plugins["bob-ledger-tools"]?.api;
        const fn = api?.openRefReparent;
        if (typeof fn !== "function") return { ok: false, reason: "missing-opener" };
        fn.version = 999;
        return { ok: true, version: fn.version };
      })()`);
      if (!apiState.ok) throw new Error("could not prepare real navigation version-skew fallback: " + JSON.stringify(apiState));
      const beforeSkew = startedCalls(ctx);
      await sendKey(client, "-", { ctrl: true, shift: true });
      const skewState = await until(async () => {
        const state = await client.evaluate(`({ picker: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen), text: Array.from(document.querySelectorAll(".notice")).map((node) => node.textContent || "") })`);
        return state.picker || state.text.some((text) => /would be reverted|Ctrl\+Shift\+M/i.test(text)) ? state : null;
      }, "version-skew fallback guidance", 8000, 100);
      if (skewState.picker || !skewState.text.some((text) => /would be reverted|Ctrl\+Shift\+M/i.test(text))) throw new Error("version-skew fallback did not consume the real hotkey: " + JSON.stringify(skewState));
      const afterSkew = startedCalls(ctx).slice(beforeSkew.length);
      if (reparentCalls(ctx, afterSkew).length !== 0 || commandCalls(ctx, afterSkew, "props").length !== 0) throw new Error("version-skew exact ref reached a generic parent writer or reparent command");
      if (disk(ctx, ref) !== beforeBytes) throw new Error("version-skew fallback changed reference bytes");
      await client.evaluate(`(() => { const fn = app.plugins.plugins["bob-ledger-tools"]?.api?.openRefReparent; if (fn) fn.version = 1; return true; })()`);
      return { ok: true, oldBinary: { availability, guidance: oldBinaryState.text, spawnedCalls: afterOldBinary.map((row) => row.args) }, versionSkew: { version: apiState.version, guidance: skewState.text, spawnedCalls: afterSkew.map((row) => row.args) }, writes: false };
    } finally {
      try { if (fs.existsSync(hiddenFlag)) fs.unlinkSync(hiddenFlag); } catch (_) {}
      try { await client.evaluate(`(async () => {
        const plugin = app.plugins.plugins["bob-ledger-tools"];
        const slot = plugin?.propertyCapabilityEntry?.()?.entry;
        if (slot) { slot.refReparent = "unknown"; slot.refReparentAttempts = 0; }
        try { await plugin?.refReparentProbeCapability?.(); } catch (_) {}
        const fn = plugin?.api?.openRefReparent;
        if (fn) fn.version = 1;
        try { plugin?.refReparentPickerActive?.close?.(); } catch (_) {}
        return true;
      })()`); } catch (_) {}
    }
  },

  "delayed-apply-dismissal-and-save-conflicts": async (ctx) => {
    const { client, shared, flagDir } = ctx;
    const ref = "ref/papers/frontmatter_owned.md";
    const delayFlag = path.join(flagDir, "ref-reparent-delay-ms");
    await shared.openNote(client, ref, "live");
    fs.writeFileSync(delayFlag, "2500");
    const beforeCalls = liveReparentCalls(ctx).length;
    await focusEditor(client);
    await sendKey(client, "-", { ctrl: true, shift: true });
    await waitForPicker(client, ref);
    await searchPicker(client, "bob", "bob");
    const refreshProbe = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      window.__refReparentRefreshProbe = { plan: 0, taskEvent: 0 };
      const original = plugin.schedulePlanBlockRerender;
      plugin.schedulePlanBlockRerender = function(...args) { window.__refReparentRefreshProbe.plan += 1; return original.apply(this, args); };
      const workspace = app.workspace;
      const trigger = workspace.trigger;
      plugin.__refReparentRefreshOriginal = original;
      workspace.__refReparentTriggerOriginal = trigger;
      workspace.trigger = function(name, ...args) { if (name === "obsidian-tasks-plugin:reload-open-search-results") window.__refReparentRefreshProbe.taskEvent += 1; return trigger.call(this, name, ...args); };
      return true;
    })()`);
    if (!refreshProbe) throw new Error("could not observe the existing refresh lane");
    await sendKey(client, "Enter");
    await until(async () => liveReparentCalls(ctx).length > beforeCalls, "delayed real reparent spawn", 12000, 50);
    await sendKey(client, "Escape");
    await waitForDisk(ctx, ref, (text) => /parent:\s*"\[\[bob\]\]"/.test(text), "delayed applied parent reaches disk", 30000);
    await until(async () => {
      const state = await client.evaluate(`({ open: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen), refresh: window.__refReparentRefreshProbe || null })`);
      return !state.open && state.refresh?.plan > 0 && state.refresh?.taskEvent > 0 ? state : null;
    }, "delayed apply refresh and no stale picker", 20000);
    const delayed = liveReparentCalls(ctx).slice(beforeCalls);
    if (delayed.length !== 1) throw new Error(`delayed apply should spawn once, got ${delayed.length}`);
    const focus = await activePath(client);
    if (focus !== ref) throw new Error(`closing during apply stole focus from the reference pane (${focus})`);
    fs.unlinkSync(delayFlag);
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      const workspace = app.workspace;
      if (plugin.__refReparentRefreshOriginal) plugin.schedulePlanBlockRerender = plugin.__refReparentRefreshOriginal;
      if (workspace.__refReparentTriggerOriginal) workspace.trigger = workspace.__refReparentTriggerOriginal;
      return true;
    })()`);
    const afterDelay = disk(ctx, ref);
    await shared.openNote(client, ref, "live");
    const second = await openSplitNote(client, ref);
    if (!second.ok) throw new Error("could not create second copy for conflict test");
    const conflictSetup = await client.evaluate(`(() => {
      const leaves = [];
      app.workspace.iterateAllLeaves((leaf) => { if (leaf.view?.file?.path === ${JSON.stringify(ref)} && leaf.view?.editor) leaves.push(leaf.view); });
      if (leaves.length < 2) return { count: leaves.length, texts: leaves.map((view) => view.editor.getValue()) };
      leaves[0].editor.setValue(leaves[0].editor.getValue() + "\\nConflicting pane one.\\n");
      leaves[1].editor.setValue(leaves[1].editor.getValue() + "\\nConflicting pane two.\\n");
      return { count: leaves.length, texts: leaves.map((view) => view.editor.getValue()) };
    })()`);
    if (conflictSetup.count < 2 || new Set(conflictSetup.texts).size < 2) {
      throw new Error("acceptance setup did not create two divergent open copies: " + JSON.stringify(conflictSetup));
    }
    const beforeConflictCalls = reparentCalls(ctx).length;
    await sendKey(client, "-", { ctrl: true, shift: true });
    await waitForPicker(client, ref);
    // Opening an Obsidian modal can flush/reload same-path Markdown leaves.
    // Reapply the two unsaved pane values after that transition so the next
    // preview is tested against a real, currently divergent pair.
    const conflictOpenState = await client.evaluate(`(() => {
      const leaves = [];
      app.workspace.iterateAllLeaves((leaf) => { if (leaf.view?.file?.path === ${JSON.stringify(ref)} && leaf.view?.editor) leaves.push(leaf.view); });
      if (leaves.length < 2) return { count: leaves.length, repairedTexts: leaves.map((view) => view.editor.getValue()), views: [] };
      leaves[0].editor.setValue(${JSON.stringify(conflictSetup.texts[0])});
      leaves[1].editor.setValue(${JSON.stringify(conflictSetup.texts[1])});
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      const session = plugin?.refReparentPickerActive?.session;
      const views = [];
      app.workspace.iterateAllLeaves((leaf) => {
        const view = leaf?.view;
        if (view?.file?.path === ${JSON.stringify(ref)} && view.editor?.getValue) {
          views.push(view.editor.getValue());
        }
      });
      return { count: leaves.length, repairedTexts: leaves.map((view) => view.editor.getValue()), openViewConflict: session?.openViewConflict || null, notePath: session?.notePath || "", views };
    })()`);
    const paneMarkersPreserved = conflictOpenState.views.filter((text) => text.includes("Conflicting pane one.")).length === 1
      && conflictOpenState.views.filter((text) => text.includes("Conflicting pane two.")).length === 1;
    if (conflictOpenState.count < 2 || new Set(conflictOpenState.repairedTexts).size < 2
      || conflictOpenState.views.length < 2 || new Set(conflictOpenState.views).size < 2 || !paneMarkersPreserved) {
      throw new Error("acceptance setup did not keep two divergent open copies after picker creation and before preview: " + JSON.stringify({ conflictSetup, conflictOpenState }));
    }
    const refusal = await searchPicker(client, "sase", "sase", { allowFailure: true });
    if (refusal.status !== "failed" && !/Two open panes|conflict|save/i.test(refusal.text)) {
      await sendKey(client, "Enter");
      await shared.sleep(800);
    }
    const afterConflictCalls = reparentCalls(ctx).slice(beforeConflictCalls);
    if (afterConflictCalls.length !== 0) {
      throw new Error("two divergent open copies spawned Bob before save conflict refusal: " + JSON.stringify({
        calls: afterConflictCalls.map((row) => row.args), conflictSetup, conflictOpenState,
      }));
    }
    const conflictState = await client.evaluate(`({ open: Boolean(app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.pickerOpen), text: app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.session?.announced || "" })`);
    if (!/two open panes|conflict|save/i.test(`${conflictState.text} ${refusal.text}`)) throw new Error("save conflict was not surfaced in the shared picker: " + JSON.stringify({ conflictState, refusal }));
    await sendKey(client, "Escape");
    return { ok: true, delayedApply: { invocations: delayed.length, diskChanged: afterDelay !== "", refresh: "schedulePlanBlockRerender + open Tasks query reload", focus }, saveConflict: { divergentViews: 2, spawnedCalls: afterConflictCalls.length, notice: `${conflictState.text} ${refusal.text}` } };
  },
};

module.exports = { FLOW_NAMES, flowNames, flows, runFlows, sendKey };
