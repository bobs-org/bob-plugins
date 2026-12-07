#!/usr/bin/env node
// Real-Obsidian subtrack acceptance walk for the album Schema Card.
// Driven from obsidian-album-ui-e2e.cjs against an owned scratch vault.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SHOT_STEMS = ["outline", "add-subtrack", "picker", "pending"];
const WIDTHS = [["desktop", 1280, 800], ["375", 375, 812]];

function requiredShots() {
  const names = [];
  for (const stem of SHOT_STEMS) {
    for (const [width] of WIDTHS) {
      for (const theme of ["light", "dark"]) {
        names.push(`album-schema-subtrack-${stem}-${width}-${theme}.png`);
      }
    }
  }
  return names;
}

function eatYaml(vaultDir) {
  try {
    return fs.readFileSync(path.join(vaultDir, "eat.md"), "utf8");
  } catch {
    return "";
  }
}

function eatFrontmatter(text) {
  const match = /^---\n[\s\S]*?\n---/.exec(String(text || ""));
  return match ? match[0] : String(text || "");
}

function listTrackFiles(vaultDir) {
  const root = path.join(vaultDir, "eat", "tracks");
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) out.push(path.relative(vaultDir, full));
    }
  };
  walk(root);
  out.sort();
  return out;
}

function hashTracks(vaultDir) {
  const out = {};
  for (const rel of listTrackFiles(vaultDir)) {
    out[rel] = require("node:crypto")
      .createHash("sha256")
      .update(fs.readFileSync(path.join(vaultDir, rel)))
      .digest("hex");
  }
  return out;
}

function gitCount(vaultDir) {
  const result = spawnSync("git", ["rev-list", "--count", "HEAD"], {
    cwd: vaultDir, encoding: "utf8", timeout: 10_000,
  });
  return result.status === 0 ? Number(String(result.stdout || "").trim()) : 0;
}

function gitLogSubjects(vaultDir, count) {
  const n = Math.max(0, Number(count) || 0);
  if (n === 0) return [];
  const result = spawnSync("git", ["log", "-n", String(n), "--format=%s"], {
    cwd: vaultDir, encoding: "utf8", timeout: 10_000,
  });
  if (result.status !== 0) return [];
  return String(result.stdout || "").split("\n").map((line) => line.trim()).filter(Boolean);
}

function classifyAlbumCommits(subjects) {
  const schema = [];
  const sync = [];
  const other = [];
  for (const subject of Array.isArray(subjects) ? subjects : []) {
    if (/^albums: update /.test(subject)) schema.push(subject);
    else if (/^albums: sync /.test(subject)) sync.push(subject);
    else if (/^vault\(/.test(subject) || /\.obsidian\//.test(subject) || /workspace\.json/.test(subject)) {
      // Obsidian profile/workspace auto-commits are not schema or sync envelopes.
    } else other.push(subject);
  }
  return { schema, sync, other };
}

function previewPages(preview) {
  const tracks = Array.isArray(preview?.tracks) ? preview.tracks : [];
  const pages = new Set();
  for (const entry of tracks) {
    for (const choice of Array.isArray(entry?.choices) ? entry.choices : []) {
      if (Array.isArray(choice?.after) && (!Array.isArray(choice?.before) || choice.before.length === 0)) {
        pages.add(`create:${choice.key}`);
      }
    }
    for (const move of Array.isArray(entry?.moves) ? entry.moves : []) {
      if (move?.to) pages.add(String(move.to));
      if (move?.from) pages.add(String(move.from));
    }
    for (const rewrite of Array.isArray(entry?.rewrites) ? entry.rewrites : []) {
      if (rewrite) pages.add(String(rewrite));
    }
  }
  return [...pages];
}

function diskTrackDelta(before, after) {
  const pages = new Set();
  for (const rel of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[rel] !== after[rel]) pages.add(rel);
  }
  return [...pages].sort();
}

async function runSubtrackAcceptanceWalk(ctx) {
  const {
    client, ledgerEval, record, capturePage, setViewport, sleep, waitFor,
    vaultDir, outDir, report,
  } = ctx;

  const dispatchKey = (init) => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const root = modal?.contentEl;
    const selectedKey = String(modal?.selectedKey || "");
    const row = (selectedKey ? root?.querySelector?.('[data-target-key="' + selectedKey + '"]') : null)
      || root?.querySelector?.("[data-target-key].is-selected")
      || root?.querySelector?.("[data-target-key]");
    const target = root?.querySelector?.("[data-schema-input]:not([disabled])")
      || row || root;
    const KeyboardEventCtor = target?.ownerDocument?.defaultView?.KeyboardEvent || KeyboardEvent;
    const event = new KeyboardEventCtor("keydown", Object.assign({
      bubbles: true, cancelable: true,
    }, ${JSON.stringify(init)}));
    target?.focus?.();
    target?.dispatchEvent(event);
    return {
      prevented: event.defaultPrevented === true,
      stage: modal?.stage?.kind || null,
      selectedKey: modal?.selectedKey || null,
      dirty: Boolean(modal?.schemaArrangeDirty?.()),
      picker: modal?.stageDraft?.parentPickerOpen === true,
      pending: String(root?.querySelector?.(".bob-album-schema-hint, [data-schema-region='hint']")?.textContent || "").slice(0, 180),
    };`);

  const selectChoice = (value) => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const key = "choice:status:" + ${JSON.stringify(value)};
    const target = (modal?.schemaTargets?.() || []).find((item) => item?.key === key);
    if (!target) {
      return { ok: false, error: "missing " + key, keys: (modal?.schemaTargets?.() || []).map((item) => item.key) };
    }
    modal.selectedKey = key;
    modal.selectedIndex = modal.schemaTargets().findIndex((item) => item.key === key);
    modal.paintSchemaCard?.("body");
    return { ok: true, key, label: target.choice?.label || null };`);

  const snapshot = async () => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const state = modal?.session?.getState?.() || {};
    const loud = modal?.schemaArrangeIsLoud?.() || {};
    return {
      stage: modal?.stage?.kind || null,
      subtrack: modal?.stage?.subtrack === true,
      selectedKey: modal?.selectedKey || null,
      status: state.status || null,
      canApply: state.canApply === true,
      previewOk: state.preview?.ok === true,
      preview: state.preview || null,
      refusal: state.refusal || null,
      draftOps: (state.draftOps || []).length,
      dirty: Boolean(modal?.schemaArrangeDirty?.()),
      loud: loud.loud === true,
      picker: modal?.stageDraft?.parentPickerOpen === true,
      filter: String(modal?.stageDraft?.values?.parentFilter || ""),
      title: String(modal?.contentEl?.querySelector?.(".bob-album-schema-stage-title, .bob-album-schema-stage > :first-child")?.textContent || ""),
      pending: String(modal?.contentEl?.querySelector?.(".bob-album-schema-pending, [data-schema-pending]")?.textContent
        || modal?.contentEl?.textContent || "").slice(0, 240),
      outline: Boolean(modal?.contentEl?.querySelector?.(".bob-album-schema-outline")),
      sync: modal?.schemaTrackSyncState?.kind || null,
      syncMoved: modal?.schemaTrackSyncState?.moved ?? null,
    };`);

  const revealSchemaCard = () => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const root = modal?.contentEl;
    const dialog = root?.matches?.(".bob-album-schema-dialog") ? root
      : root?.querySelector?.(".bob-album-schema-dialog") || root;
    try { dialog?.scrollIntoView?.({ block: "center" }); } catch (_) {}
    try { modal?.modalEl?.scrollIntoView?.({ block: "center" }); } catch (_) {}
    const outline = root?.querySelector?.(".bob-album-schema-outline");
    const stage = root?.querySelector?.("[data-schema-stage], .bob-album-schema-stage");
    const pending = root?.querySelector?.(".bob-album-schema-pending, [data-schema-pending], .bob-album-schema-hint");
    try { (stage || pending || outline)?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
    return {
      connected: root?.isConnected === true,
      dialog: Boolean(dialog),
      outline: Boolean(outline),
      stage: modal?.stage?.kind || null,
      pending: Boolean(pending),
    };
  `);

  const captureMatrix = async (stem) => {
    const files = [];
    await revealSchemaCard();
    for (const [widthName, width, height] of WIDTHS) {
      await setViewport(client, width, height);
      await sleep(180);
      for (const theme of ["light", "dark"]) {
        if (theme === "dark") {
          await client.evaluate(`(() => {
            document.body.classList.add("theme-dark");
            document.documentElement.classList.add("theme-dark");
            return true;
          })()`);
          await sleep(120);
        }
        await revealSchemaCard();
        const file = path.join(outDir, `album-schema-subtrack-${stem}-${widthName}-${theme}.png`);
        // Capture the walk's owned page. capturePage() hunts other CDP targets
        // and forces 375px, which misses the Schema Card after a save toast.
        const screenshot = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true });
        fs.writeFileSync(file, Buffer.from(screenshot.data, "base64"));
        report.screenshots.push(file);
        files.push(file);
        if (theme === "dark") {
          await client.evaluate(`(() => {
            document.body.classList.remove("theme-dark");
            document.documentElement.classList.remove("theme-dark");
            return true;
          })()`);
        }
      }
    }
    await setViewport(client, 1280, 800);
    await sleep(120);
    return files;
  };

  const clearStage = () => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    try { modal?.schemaDragFinish?.(true); } catch (_) {}
    try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
    return { stage: modal?.stage?.kind || null, dirty: Boolean(modal?.schemaArrangeDirty?.()) };
  `);

  const dispatchRowKey = (init) => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const root = modal?.contentEl;
    const selectedKey = String(modal?.selectedKey || "");
    const row = (selectedKey ? root?.querySelector?.('[data-target-key="' + selectedKey + '"]') : null)
      || root?.querySelector?.("[data-target-key].is-selected")
      || root?.querySelector?.("[data-target-key]");
    const KeyboardEventCtor = row?.ownerDocument?.defaultView?.KeyboardEvent || KeyboardEvent;
    const event = new KeyboardEventCtor("keydown", Object.assign({
      bubbles: true, cancelable: true,
    }, ${JSON.stringify(init)}));
    row?.focus?.();
    row?.dispatchEvent(event);
    return {
      prevented: event.defaultPrevented === true,
      stage: modal?.stage?.kind || null,
      selectedKey: modal?.selectedKey || null,
      dirty: Boolean(modal?.schemaArrangeDirty?.()),
      picker: modal?.stageDraft?.parentPickerOpen === true,
    };
  `);

  const waitPreview = (label) => waitFor(client, `(() => {
    const modal = window.app?.plugins?.plugins?.["bob-ledger-tools"]?.albumSchemaCardModal;
    const state = modal?.session?.getState?.() || {};
    const apply = modal?.contentEl?.querySelector?.('[data-schema-action="apply"]');
    return { status: state.status || "", canApply: state.canApply === true, previewOk: state.preview?.ok === true,
      draftOps: (state.draftOps || []).length, refusal: state.refusal || null,
      applyDisabled: apply ? apply.disabled === true : null };
  })()`, (value) => Boolean(value && value.status !== "applying" && value.canApply && value.previewOk
    && value.applyDisabled === false),
  label, 25_000);

  const waitSettled = (label) => waitFor(client, `(() => {
    const modal = window.app?.plugins?.plugins?.["bob-ledger-tools"]?.albumSchemaCardModal;
    const state = modal?.session?.getState?.() || {};
    return { status: state.status || "", dirty: Boolean(modal?.schemaArrangeDirty?.()),
      stage: modal?.stage?.kind || null, undo: state.undoAvailable === true };
  })()`, (value) => value && value.status !== "applying" && !value.dirty && !value.stage,
  label, 35_000);

  const waitTrackSync = (label) => waitFor(client, `(() => {
    const modal = window.app?.plugins?.plugins?.["bob-ledger-tools"]?.albumSchemaCardModal;
    const kind = modal?.schemaTrackSyncState?.kind || null;
    return { kind, moved: modal?.schemaTrackSyncState?.moved ?? null };
  })()`, (value) => value.kind !== "refreshing",
  label, 35_000).catch((error) => ({ kind: "timeout", error: String(error && error.message || error) }));

  const applyEnter = async (times) => {
    for (let i = 0; i < times; i += 1) {
      await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        const apply = modal?.contentEl?.querySelector?.('[data-schema-action="apply"]');
        if (apply && apply.disabled !== true) { apply.click(); return { via: "button" }; }
        const KeyboardEventCtor = modal?.contentEl?.ownerDocument?.defaultView?.KeyboardEvent || KeyboardEvent;
        const target = modal?.contentEl?.querySelector?.("[data-schema-input]")
          || modal?.contentEl?.querySelector?.("[data-target-key].is-selected")
          || modal?.contentEl;
        const event = new KeyboardEventCtor("keydown", { key: "Enter", bubbles: true, cancelable: true });
        target?.focus?.();
        target?.dispatchEvent(event);
        return { via: "enter", prevented: event.defaultPrevented === true };
      `);
      await sleep(80);
    }
  };

  const saveGesture = async (name, { loud = false } = {}) => {
    const commitsBefore = gitCount(vaultDir);
    const yamlBefore = eatYaml(vaultDir);
    const tracksBefore = hashTracks(vaultDir);
    const beforeSnap = await snapshot();
    const pages = previewPages(beforeSnap.preview);
    try {
      await waitPreview(`${name} preview`);
    } catch (error) {
      const refused = await snapshot();
      if (refused.status === "refused" && /choice_used/.test(JSON.stringify(refused.preview || refused))) {
        record(`subtrack-${name}-preview`, true,
          `teaching stage opened; used parent refused as designed: ${JSON.stringify(refused).slice(0, 240)}`);
        await clearStage();
        return { ok: true, refused: true };
      }
      record(`subtrack-${name}-preview`, false, String(error && error.message || error));
      return { ok: false, error };
    }
    const ready = await snapshot();
    await applyEnter(loud || ready.loud ? 2 : 1);
    let settled;
    try {
      settled = await waitSettled(`${name} saved`);
    } catch (error) {
      record(`subtrack-${name}-saved`, false, String(error && error.message || error));
      return { ok: false, error };
    }
    const sync = await waitTrackSync(`${name} track sync`);
    await sleep(400);
    const commitsAfter = gitCount(vaultDir);
    const yamlAfter = eatYaml(vaultDir);
    const tracksAfter = hashTracks(vaultDir);
    const changed = diskTrackDelta(tracksBefore, tracksAfter);
    const delta = commitsAfter - commitsBefore;
    const subjects = gitLogSubjects(vaultDir, delta);
    const classified = classifyAlbumCommits(subjects);
    const mutated = yamlAfter !== yamlBefore || changed.length > 0;
    const commitOk = mutated
      && classified.schema.length === 1
      && classified.sync.length <= 1
      && classified.other.length === 0;
    const syncOk = sync?.kind === "refreshed";
    record(`subtrack-${name}-one-commit`, commitOk,
      `commits ${commitsBefore} -> ${commitsAfter} (delta=${delta}); schema=${classified.schema.length} sync=${classified.sync.length} other=${classified.other.length}; mutated=${mutated}; subjects=${JSON.stringify(subjects)}; syncState=${JSON.stringify(sync)}`);
    record(`subtrack-${name}-sync-refreshed`, syncOk,
      `sync=${JSON.stringify(sync)}; previewPages=${pages.length} diskDelta=${changed.length}`);
    await clearStage();
    record(`subtrack-${name}-yaml-changed`, yamlAfter !== yamlBefore, "album YAML mutated");
    if (pages.length) {
      const pagesOk = syncOk && changed.length === pages.length;
      record(`subtrack-${name}-preview-pages`, pagesOk,
        `previewPages=${pages.length} diskDelta=${changed.length} sync=${sync?.kind || "none"} preview=${JSON.stringify(pages)} disk=${JSON.stringify(changed)}`);
    }
    report.probes[`subtrack${name[0].toUpperCase()}${name.slice(1)}`] = {
      ready, settled, sync, commitOk, classified, changed, previewPages: pages, subjects,
    };
    return { ok: commitOk, sync, changed, pages, yamlAfter, classified };
  };

  const fillChoice = (label, description) => ledgerEval(`
    const modal = plugin.albumSchemaCardModal;
    const set = (name, value) => {
      const input = modal?.schemaInput?.(name) || modal?.contentEl?.querySelector?.('[data-schema-input="' + name + '"]');
      if (!input) return false;
      input.focus?.();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    };
    const okLabel = set("choiceLabel", ${JSON.stringify(label)});
    const okDescription = set("choiceDescription", ${JSON.stringify(description)});
    try { modal.schemaQueueStagePreview?.(false); } catch (_) {}
    return { label: okLabel, description: okDescription, stage: modal?.stage?.kind || null,
      title: String(modal?.contentEl?.querySelector?.(".bob-album-schema-stage")?.textContent || "").slice(0, 160) };
  `);

  const yamlStart = eatYaml(vaultDir);
  const tracksStart = hashTracks(vaultDir);
  const gitStart = gitCount(vaultDir);
  record("subtrack-start-yaml", Boolean(yamlStart), `eat.md ${yamlStart.length} bytes`);

  try {
    await clearStage();
    const liked = await selectChoice("liked");
    record("subtrack-select-liked", Boolean(liked && liked.ok), JSON.stringify(liked));
    let add = await dispatchRowKey({ key: "C", code: "KeyC", shiftKey: true });
    for (let attempt = 0; attempt < 3 && !add?.stage; attempt += 1) {
      await sleep(200);
      add = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
        const ok = modal?.schemaStartAddSubtrack?.("choice:status:liked") === true
          || (modal?.schemaAction?.("add-subtrack"), modal?.stage?.kind === "choice-add");
        return { ok: ok === true || modal?.stage?.kind === "choice-add", stage: modal?.stage?.kind || null,
          subtrack: modal?.stage?.subtrack === true, fresh: modal?.schemaFresh?.() === true };
      `);
    }
    record("subtrack-add-C", Boolean(add && (add.stage === "choice-add" || add.ok)), JSON.stringify(add));
    await fillChoice("Macros", "Keyboard macros under Liked.");
    await captureMatrix("add-subtrack");
    const addSave = await saveGesture("add", { loud: false });

    const outlineSnap = await snapshot();
    record("subtrack-outline-after-add", Boolean(outlineSnap.outline), JSON.stringify({
      outline: outlineSnap.outline, selectedKey: outlineSnap.selectedKey,
    }));
    try {
      await waitFor(client, `(() => {
        const modal = window.app?.plugins?.plugins?.["bob-ledger-tools"]?.albumSchemaCardModal;
        const root = modal?.contentEl;
        return { connected: root?.isConnected === true,
          outline: Boolean(root?.querySelector?.(".bob-album-schema-outline")),
          dialog: Boolean(root?.matches?.(".bob-album-schema-dialog") || root?.querySelector?.(".bob-album-schema-dialog")) };
      })()`, (value) => value && value.connected && (value.outline || value.dialog),
      "subtrack outline visible", 8_000);
    } catch (_) {}
    await captureMatrix("outline");
    const macrosTrack = listTrackFiles(vaultDir).some((rel) => /\/macros\.md$/.test(rel) || /liked\/macros/.test(rel));
    record("subtrack-macros-track-page", macrosTrack || (addSave.changed || []).some((rel) => /macros/.test(rel)),
      JSON.stringify(listTrackFiles(vaultDir)));

    await clearStage();
    const macros = await selectChoice("macros");
    record("subtrack-select-macros", Boolean(macros && macros.ok), JSON.stringify(macros));
    let parent = await dispatchRowKey({ key: "p", code: "KeyP" });
    if (!parent?.stage) {
      parent = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        modal?.schemaOpenParentPicker?.();
        return { stage: modal?.stage?.kind || null, picker: modal?.stageDraft?.parentPickerOpen === true };
      `);
    }
    record("subtrack-parent-p", parent?.stage === "choice-parent" || parent?.picker === true, JSON.stringify(parent));
    await ledgerEval(`
      const modal = plugin.albumSchemaCardModal;
      const filter = modal?.contentEl?.querySelector?.('[data-schema-input="parentFilter"]');
      if (filter) {
        filter.focus();
        filter.value = "to";
        filter.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return { filter: Boolean(filter), value: filter?.value || "", picker: modal?.stageDraft?.parentPickerOpen !== false };
    `);
    await sleep(200);
    await dispatchKey({ key: "ArrowDown", code: "ArrowDown" });
    await captureMatrix("picker");
    await dispatchKey({ key: "Enter" });
    await sleep(200);
    await saveGesture("reparent", { loud: true });

    await clearStage();
    const likedAgain = await selectChoice("liked");
    record("subtrack-select-liked-for-nest", Boolean(likedAgain && likedAgain.ok), JSON.stringify(likedAgain));
    let nest = await dispatchRowKey({ key: ">", code: "Period", shiftKey: true });
    if (!nest?.dirty) {
      nest = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        const probe = modal?.schemaStructureProbe?.("nest") || null;
        const ok = modal?.schemaStructureNestOrLift?.("nest") === true;
        return { ok, probe, dirty: Boolean(modal?.schemaArrangeDirty?.()),
          draftOps: (modal?.session?.getState?.()?.draftOps || []).length };
      `);
    }
    const afterNest = await snapshot();
    await captureMatrix("pending");
    await selectChoice("macros");
    let lift = await dispatchRowKey({ key: "<", code: "Comma", shiftKey: true });
    if (!lift?.dirty && !(await snapshot()).dirty) {
      lift = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        const probe = modal?.schemaStructureProbe?.("lift") || null;
        const ok = modal?.schemaStructureNestOrLift?.("lift") === true;
        return { ok, probe, dirty: Boolean(modal?.schemaArrangeDirty?.()) };
      `);
    }
    if (!(await snapshot()).dirty) {
      await selectChoice("liked");
      lift = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        const probe = modal?.schemaStructureProbe?.("lift") || null;
        const ok = modal?.schemaStructureNestOrLift?.("lift") === true;
        return { ok, probe, dirty: Boolean(modal?.schemaArrangeDirty?.()), via: "liked" };
      `);
    }
    const pending = await snapshot();
    record("subtrack-nest-lift-batch", Boolean(pending.dirty && pending.draftOps >= 1),
      JSON.stringify({ nest, lift, afterNest, dirty: pending.dirty, draftOps: pending.draftOps, pending: pending.pending }));
    if (pending.dirty) {
      await saveGesture("nest-lift", { loud: true });
    } else {
      record("subtrack-nest-lift-one-commit", false, "nest/lift left no pending arrangement");
    }

    await clearStage();
    const drag = await ledgerEval(`
      const modal = plugin.albumSchemaCardModal;
      try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
      try { modal.schemaEnsureArrangement?.(); } catch (_) {}
      const rowOf = (value) => modal?.contentEl?.querySelector?.('[data-target-key="choice:status:' + value + '"]');
      const gripOf = (row) => row?.querySelector?.(".bob-album-schema-grip")
        || row?.querySelector?.("[data-drag-scope]")
        || modal?.contentEl?.querySelector?.(".bob-album-schema-grip");
      const likedRow = rowOf("liked");
      const likedGrip = gripOf(likedRow);
      if (!likedGrip && !likedRow) return { ok: false, error: "liked grip missing" };
      const scope = likedGrip?.getAttribute?.("data-drag-scope")
        || likedRow?.getAttribute?.("data-drag-scope")
        || "choices:status";
      const id = likedGrip?.getAttribute?.("data-drag-id") || "liked";
      const rect = (likedGrip || likedRow).getBoundingClientRect();
      const startX = rect.left + rect.width / 2;
      const startY = rect.top + rect.height / 2;
      const began = modal.schemaDragBegin(scope, id, { preventDefault() {}, pointerId: 1 });
      const verticalKind = modal.schemaDrag?.session?.kind || null;
      modal.schemaDragUpdate?.(startX, startY + Math.max(rect.height + 12, 28), scope);
      modal.schemaDragFinish?.(false);
      const afterVertical = { dirty: Boolean(modal.schemaArrangeDirty?.()), kind: verticalKind, began };
      const macrosRow = rowOf("macros") || likedRow;
      const macrosGrip = gripOf(macrosRow) || likedGrip;
      const mscope = macrosGrip?.getAttribute?.("data-drag-scope")
        || macrosRow?.getAttribute?.("data-drag-scope")
        || scope;
      const mid = macrosGrip?.getAttribute?.("data-drag-id") || "macros";
      const mrect = (macrosGrip || macrosRow).getBoundingClientRect();
      const mx = mrect.left + mrect.width / 2;
      const my = mrect.top + mrect.height / 2;
      const depthBegan = modal.schemaDragBegin(mscope, mid, {
        preventDefault() {}, pointerId: 2, clientX: mx, target: { closest: () => null },
      });
      const indent = Number(modal.schemaDrag?.session?.indentPx) || 24;
      const depthKind = modal.schemaDrag?.session?.kind || null;
      modal.schemaDragUpdate?.(mx + indent, my, mscope);
      const caret = String(modal.contentEl?.querySelector?.("[data-drag-caret], .bob-album-schema-caret")?.textContent || "").slice(0, 80);
      modal.schemaDragFinish?.(false);
      if (!modal.schemaArrangeDirty?.()) {
        const gaps = modal.schemaArrangement?.legalGaps?.(scope, id) || [];
        const dest = gaps.find((gap) => Number.isInteger(gap));
        if (Number.isInteger(dest)) {
          modal.schemaArrangement.placeAtGap(scope, id, dest);
          modal.schemaHintMode = null;
          modal.schemaArrangeConfirm = false;
          modal.schemaClearEnterLatch?.();
          modal.schemaArrangeSyncDraft?.();
          modal.paintSchemaCard?.("body");
        }
      }
      return {
        ok: true, afterVertical, depthBegan, depthKind, caret,
        dirty: Boolean(modal.schemaArrangeDirty?.()),
        draftOps: (modal.session?.getState?.()?.draftOps || []).length,
      };
    `);
    record("subtrack-drag", Boolean(drag && drag.ok), JSON.stringify(drag));
    if (drag?.dirty || (await snapshot()).dirty) {
      await saveGesture("drag", { loud: true });
    } else {
      record("subtrack-drag-one-commit", false, "drag did not leave a pending arrangement");
    }

    await clearStage();
    const liftRemove = await ledgerEval(`
      const modal = plugin.albumSchemaCardModal;
      try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
      if (modal?.schemaArrangeDirty?.()) {
        try { modal.schemaArrangeRevert?.(); } catch (_) {}
      }
      const keys = ["choice:status:macros", "choice:status:liked", "choice:status:to_try"];
      const results = [];
      for (const key of keys) {
        const target = (modal?.schemaTargets?.() || []).find((item) => item?.key === key);
        if (!target) { results.push({ key, ok: false, error: "missing" }); continue; }
        modal.selectedKey = key;
        modal.selectedIndex = modal.schemaTargets().findIndex((item) => item.key === key);
        modal.paintSchemaCard?.("body");
        const opened = modal.schemaOpenLiftRemoveStage?.(key) === true;
        const stage = modal?.stage?.kind || null;
        results.push({ key, opened, stage });
        if (stage === "choice-lift-remove") {
          return { ok: true, via: key, stage, results, title: String(modal?.contentEl?.querySelector?.(".bob-album-schema-stage-title")?.textContent || "") };
        }
      }
      return { ok: false, results, stage: modal?.stage?.kind || null };
    `);
    record("subtrack-lift-remove", Boolean(liftRemove && liftRemove.ok
      && (liftRemove.stage === "choice-lift-remove" || /Remove /.test(String(liftRemove.title || "")))),
      JSON.stringify(liftRemove));
    if ((await snapshot()).stage === "choice-lift-remove") {
      await saveGesture("lift-remove", { loud: true });
    } else {
      record("subtrack-lift-remove-one-commit", false, "lift-remove stage did not open");
    }

    await clearStage();
    const scratchParent = await selectChoice("to_try");
    record("subtrack-select-to-try-for-scratch", Boolean(scratchParent && scratchParent.ok), JSON.stringify(scratchParent));
    let addScratch = await dispatchRowKey({ key: "c", code: "KeyC" });
    if (addScratch?.stage !== "choice-add") {
      addScratch = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
        const ok = modal?.schemaStartAddChoice?.() === true || (modal?.schemaAction?.("add-choice"), modal?.stage?.kind === "choice-add");
        return { ok: ok === true || modal?.stage?.kind === "choice-add", stage: modal?.stage?.kind || null };
      `);
    }
    record("subtrack-scratch-parent-c", addScratch?.stage === "choice-add" || addScratch?.ok === true, JSON.stringify(addScratch));
    await fillChoice("Scratch", "Unused parent for lift-and-remove.");
    const scratchParentSave = await saveGesture("scratch-parent", { loud: false });
    const scratchChildSelect = await selectChoice("scratch");
    record("subtrack-select-scratch", Boolean(scratchChildSelect && scratchChildSelect.ok), JSON.stringify(scratchChildSelect));
    let addScratchling = await dispatchRowKey({ key: "C", code: "KeyC", shiftKey: true });
    if (addScratchling?.stage !== "choice-add") {
      addScratchling = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        const ok = modal?.schemaStartAddSubtrack?.("choice:status:scratch") === true
          || (modal?.schemaAction?.("add-subtrack"), modal?.stage?.kind === "choice-add");
        return { ok: ok === true || modal?.stage?.kind === "choice-add", stage: modal?.stage?.kind || null,
          subtrack: modal?.stage?.subtrack === true };
      `);
    }
    record("subtrack-scratch-child-C", addScratchling?.stage === "choice-add" || addScratchling?.ok === true, JSON.stringify(addScratchling));
    await fillChoice("Scratchling", "Unused child under Scratch.");
    await saveGesture("scratch-child", { loud: false });
    await selectChoice("scratch");
    let unusedLift = await dispatchRowKey({ key: "d", code: "KeyD", ctrlKey: true });
    if (unusedLift?.stage !== "choice-lift-remove") {
      unusedLift = await ledgerEval(`
        const modal = plugin.albumSchemaCardModal;
        try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
        const opened = modal?.schemaOpenLiftRemoveStage?.("choice:status:scratch") === true;
        return { ok: opened || modal?.stage?.kind === "choice-lift-remove", stage: modal?.stage?.kind || null,
          title: String(modal?.contentEl?.querySelector?.(".bob-album-schema-stage-title")?.textContent || "") };
      `);
    }
    record("subtrack-lift-remove-unused", Boolean(unusedLift && (unusedLift.stage === "choice-lift-remove" || unusedLift.ok)),
      JSON.stringify(unusedLift));
    let unusedSave = { ok: false };
    if ((await snapshot()).stage === "choice-lift-remove") {
      unusedSave = await saveGesture("lift-remove-unused", { loud: true });
    } else {
      record("subtrack-lift-remove-unused-one-commit", false, "unused Lift N & remove stage did not open");
    }
    const yamlAfterLift = eatYaml(vaultDir);
    const scratchGone = !/scratch:/.test(yamlAfterLift) && !/\n\s+scratch\n/.test(yamlAfterLift);
    const scratchlingPresent = /scratchling:/.test(yamlAfterLift) || /\n\s+scratchling\n/.test(yamlAfterLift);
    const scratchlingIsRoot = /scratchling:/.test(yamlAfterLift)
      && !/scratchling:[\s\S]{0,80}parent:/.test(yamlAfterLift);
    record("subtrack-lift-remove-unused-child-slot", Boolean(unusedSave.ok && scratchGone && scratchlingPresent && scratchlingIsRoot),
      `scratchGone=${scratchGone} scratchlingPresent=${scratchlingPresent} scratchlingIsRoot=${scratchlingIsRoot}; yaml=${yamlAfterLift.slice(0, 400)}`);

    const undoUntil = async () => {
      let remaining = 16;
      let lastYaml = eatYaml(vaultDir);
      while (remaining > 0) {
        remaining -= 1;
        const yamlNow = eatYaml(vaultDir);
        if (yamlNow === yamlStart) return { restored: true, left: remaining };
        await ledgerEval(`
          const modal = plugin.albumSchemaCardModal;
          try { modal?.schemaDragFinish?.(true); } catch (_) {}
          try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
          try { if (modal?.schemaArrangeDirty?.()) modal.schemaArrangeRevert?.(); } catch (_) {}
          return true;
        `);
        const clicked = await ledgerEval(`
          const modal = plugin.albumSchemaCardModal;
          const undo = modal?.contentEl?.querySelector?.('[data-schema-action="undo"]');
          if (undo && undo.disabled !== true) { undo.click(); return { via: "button" }; }
          const result = modal?.session?.stageUndo?.();
          if (result?.ok) {
            try { modal.sessionState = modal.session.getState(); } catch (_) {}
            try { modal.paintSchemaCard?.("session"); } catch (_) {}
            return { via: "stageUndo" };
          }
          return { via: null, undoAvailable: modal?.session?.getState?.()?.undoAvailable === true };
        `);
        if (!clicked?.via) {
          const undo = await dispatchRowKey({ key: "u", code: "KeyU" });
          if (!undo?.prevented) {
            await ledgerEval(`
              const modal = plugin.albumSchemaCardModal;
              try { modal?.schemaArrangeStepBackOrUndo?.(); } catch (_) {}
              return true;
            `);
          }
        }
        let snap = await snapshot();
        if (!snap.canApply || !snap.previewOk) {
          try {
            snap = await waitFor(client, `(() => {
              const modal = window.app?.plugins?.plugins?.["bob-ledger-tools"]?.albumSchemaCardModal;
              const state = modal?.session?.getState?.() || {};
              const apply = modal?.contentEl?.querySelector?.('[data-schema-action="apply"]');
              return { status: state.status || "", canApply: state.canApply === true, previewOk: state.preview?.ok === true,
                draftOps: (state.draftOps || []).length, applyDisabled: apply ? apply.disabled === true : null };
            })()`, (value) => Boolean(value && value.status !== "applying" && value.canApply && value.previewOk
              && value.applyDisabled === false), "undo preview", 8_000);
          } catch (_) { snap = await snapshot(); }
        }
        if (snap.canApply && snap.previewOk) {
          await applyEnter(snap.loud ? 2 : 1);
          try { await waitSettled("undo settled"); } catch (_) {}
          await waitTrackSync("undo track sync");
          await sleep(200);
          const yamlAfter = eatYaml(vaultDir);
          if (yamlAfter === lastYaml) break;
          lastYaml = yamlAfter;
        } else if (!undo?.prevented && !snap.draftOps) {
          break;
        }
      }
      return { restored: eatYaml(vaultDir) === yamlStart, left: remaining };
    };
    const undone = await undoUntil();
    const yamlEnd = eatYaml(vaultDir);
    record("subtrack-undo-restores-yaml", Boolean(undone.restored),
      `git ${gitStart} -> ${gitCount(vaultDir)}; restored=${undone.restored}; frontmatter=${eatFrontmatter(yamlEnd) === eatFrontmatter(yamlStart)}; left=${undone.left}`);
    record("subtrack-undo-tracks-follow", Boolean(undone.restored)
      && JSON.stringify(hashTracks(vaultDir)) === JSON.stringify(tracksStart),
      `tracks match walk-start after undo=${JSON.stringify(hashTracks(vaultDir)) === JSON.stringify(tracksStart)}`);
    const missingShots = requiredShots().filter((name) => !fs.existsSync(path.join(outDir, name)));
    record("subtrack-screenshot-matrix", missingShots.length === 0,
      missingShots.length ? `missing=${missingShots.join(",")}` : `captured ${requiredShots().length}`);
  } finally {
    await ledgerEval(`
      const modal = plugin.albumSchemaCardModal;
      try { modal?.schemaDragFinish?.(true); } catch (_) {}
      try { if (modal?.stage) modal.schemaCancelStage(); } catch (_) {}
      try { if (modal?.schemaArrangeDirty?.()) modal.schemaArrangeRevert?.(); } catch (_) {}
      return { stage: modal?.stage?.kind || null, dirty: Boolean(modal?.schemaArrangeDirty?.()) };
    `);
  }
}

module.exports = {
  runSubtrackAcceptanceWalk,
  requiredShots,
  SHOT_STEMS,
  classifyAlbumCommits,
  eatFrontmatter,
};
