#!/usr/bin/env node
// Ownership suite for the track UI real-Obsidian e2e (bob-cli-uc header
// ownership). The runner owns the scratch vault, Obsidian process, and CDP
// client; this module prepares the post-sync byte variants and drives the
// ownership contract through real views, real Vim keys, and real unload.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const lib = require("./obsidian-track-ui-e2e-lib.cjs");

const LIKED = "eat/tracks/status/liked.md";
const ARCHIVED = "eat/tracks/status/archived.md";
const TO_TRY = "eat/tracks/status/to_try.md";
const RAMEN = "eat/tracks/category/ramen.md";
const PIZZA = "eat/tracks/category/pizza.md";
const TURN = "play/tracks/turn/first.md";
const SOLO = "play/tracks/mode/solo.md";
const ALBUM = "eat.md";
const EMBED_HOST = "embed-host.md";

// Variants are written after `bob albums sync` and keep the writer trailer, so
// bob classifies them as edited and never regenerates them during the run.
// - ramen carries the other stored header shape (a valid header);
// - pizza carries an authored fourth quote line (an edited header);
// - to_try carries an authored body paragraph (an edited body).
function prepareOwnershipFixture(vaultDir) {
  const read = (rel) => fs.readFileSync(path.join(vaultDir, rel), "utf8");
  const write = (rel, body) => fs.writeFileSync(path.join(vaultDir, rel), body);
  const liked = read(LIKED);
  const generatedShape = lib.trackHeaderShapeOf(liked);
  if (!generatedShape) throw new Error("generated liked track has no recognizable [!track] header shape");
  const variantShape = lib.otherTrackHeaderShape(generatedShape);
  const ramen = read(RAMEN);
  if (lib.trackHeaderShapeOf(ramen) !== generatedShape) throw new Error("generated tracks disagree on the header shape");
  const converted = lib.convertTrackHeaderShape(ramen, variantShape);
  if (!converted || converted === ramen || lib.trackHeaderShapeOf(converted) !== variantShape || !lib.hasTrackTrailer(converted)) {
    throw new Error(`could not derive the ${variantShape} header shape from synced bytes`);
  }
  write(RAMEN, converted);
  const pizza = read(PIZZA);
  const editedHeader = lib.editedHeaderVariant(pizza);
  if (editedHeader === pizza || !lib.hasTrackTrailer(editedHeader)) throw new Error("edited-header variant must differ and keep the trailer");
  write(PIZZA, editedHeader);
  const toTry = read(TO_TRY);
  const editedBody = lib.editedBodyVariant(toTry);
  if (editedBody === toTry || !lib.hasTrackTrailer(editedBody)) throw new Error("edited-body variant must differ and keep the trailer");
  write(TO_TRY, editedBody);
  write(EMBED_HOST, lib.embedHostNote(LIKED.replace(/\.md$/, "")));
  return {
    generatedShape,
    variantShape,
    pages: {
      [LIKED]: `${generatedShape} (generated)`,
      [ARCHIVED]: `${generatedShape} (generated, empty)`,
      [TURN]: `${generatedShape} (generated)`,
      [SOLO]: `${generatedShape} (generated, single-choice)`,
      [RAMEN]: `${variantShape} (converted from synced bytes)`,
      [PIZZA]: "edited header (authored fourth quote line)",
      [TO_TRY]: `${generatedShape} with an edited body`,
      [EMBED_HOST]: "plain note embedding the liked track",
    },
  };
}

const KEYS = {
  "]": { key: "]", code: "BracketRight", windowsVirtualKeyCode: 221, nativeVirtualKeyCode: 221, text: "]", unmodifiedText: "]" },
  n: { key: "n", code: "KeyN", windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78, text: "n", unmodifiedText: "n" },
  N: { key: "N", code: "KeyN", windowsVirtualKeyCode: 78, nativeVirtualKeyCode: 78, text: "N", unmodifiedText: "n", modifiers: 8 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
};

async function pressKey(client, name) {
  const parts = KEYS[name];
  await client.call("Input.dispatchKeyEvent", { type: "keyDown", ...parts });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: parts.key,
    code: parts.code,
    windowsVirtualKeyCode: parts.windowsVirtualKeyCode,
    nativeVirtualKeyCode: parts.nativeVirtualKeyCode,
    modifiers: parts.modifiers || 0,
  });
}

function modeMatches(probe, mode) {
  if (!probe) return false;
  if (mode === "preview") return probe.mode === "preview";
  if (mode === "source") return probe.mode === "source" && probe.sourceMode === true;
  return probe.mode === "source" && probe.sourceMode === false;
}

function brief(value) {
  return JSON.stringify(value).slice(0, 900);
}

async function runOwnershipScenario({ client, record, report, vaultDir, beforeHashes, outDir, fixture, h }) {
  const assertCheck = (name, ok, detail) => {
    record(name, ok, detail);
    if (!ok) throw new Error(`${name}: ${detail}`);
  };
  const probe = () => client.evaluate(lib.trackOwnershipProbe());
  const shot = async (name) => {
    const file = path.join(outDir, `track-ownership-${name}.png`);
    await h.capturePage(client, file);
    report.screenshots.push(file);
    return file;
  };
  const waitProbe = (pathValue, mode, predicate, label, timeoutMs = 30_000) => h.waitFor(
    client,
    lib.trackOwnershipProbe(),
    (value) => value?.path === pathValue && modeMatches(value, mode) && predicate(value),
    label,
    timeoutMs,
  );
  const owned = async (name, pathValue, mode) => {
    let value = null;
    try {
      value = await waitProbe(pathValue, mode, (p) => lib.assertOwnedHeaderProbe(p).ok, name);
    } catch (_) {
      const last = await probe().catch((error) => ({ error: String(error?.message || error) }));
      assertCheck(name, false, `${lib.assertOwnedHeaderProbe(last).reason || "wrong path or mode"}; ${brief(last)}`);
    }
    report.probes[name] = value;
    assertCheck(name, true, `${pathValue} ${mode}: one card, Properties/title/walk/callout hidden; absorbed=${value.absorbedCount}`);
    return value;
  };
  // A fail-open header must stay visible once the card has settled: wait for
  // the card and frontmatter ownership, then re-probe after a settle delay so
  // a late hide cannot slip past a single early sample.
  const visibleHeader = async (name, pathValue, mode, options = {}) => {
    const cardSettled = (p) => (options.cards == null ? p.cardCount === 1 : p.cardCount === options.cards)
      && (options.properties == null ? true : p.frontmatterOwned === !options.properties);
    let value = null;
    try {
      value = await waitProbe(pathValue, mode, (p) => cardSettled(p) && lib.assertVisibleHeaderProbe(p).ok, name);
      await h.sleep(900);
      value = await probe();
    } catch (_) {
      value = await probe().catch((error) => ({ error: String(error?.message || error) }));
    }
    report.probes[name] = value;
    const verdict = lib.assertVisibleHeaderProbe(value);
    const ok = verdict.ok && value?.path === pathValue && modeMatches(value, mode) && cardSettled(value);
    assertCheck(name, ok, `${verdict.reason || (ok ? "walk line and callout visible" : "card or mode did not settle")}; ${brief(value)}`);
    return value;
  };
  const open = async (file, mode, label) => {
    const opened = await h.openNote(client, file, mode);
    assertCheck(label, opened?.ok === true && opened.path === file, brief(opened));
    return opened;
  };
  const maskReport = () => client.evaluate(`(() => {
    const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"];
    if (!plugin) throw new Error("bob-ledger-tools unavailable");
    if (!plugin.__trackOwnershipRealReportState) plugin.__trackOwnershipRealReportState = plugin.albumReportState.bind(plugin);
    const original = plugin.__trackOwnershipRealReportState;
    plugin.albumReportState = function() {
      const state = original();
      const report = state?.report ? { ...state.report, capabilities: [] } : null;
      return { ...state, report, stale: true };
    };
    plugin.trackCardSourceCache?.clear?.();
    plugin.trackCardSourceFlights?.clear?.();
    return { maskedCapabilities: plugin.albumReportState()?.report?.capabilities || [], sourceCacheSize: plugin.trackCardSourceCache?.size ?? null };
  })()`);
  const revealReport = async (name) => {
    const result = await client.evaluate(`(async () => {
      const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"];
      if (!plugin?.__trackOwnershipRealReportState) throw new Error("report mask was not installed");
      plugin.albumReportState = plugin.__trackOwnershipRealReportState;
      delete plugin.__trackOwnershipRealReportState;
      const state = await plugin.apiAlbumReport({ force: true, wait: true });
      return { report: !!state?.report, capabilities: state?.report?.capabilities || [] };
    })()`, 90_000);
    assertCheck(name, result?.report === true && (result.capabilities || []).includes("album_tracks_v1"), brief(result));
    await h.sleep(600);
  };
  // Cold start for one view order: leave the page, drop the Track Card source
  // cache, and mask the report capability before the first paint.
  const coldOpen = async (file, mode, label) => {
    await open(ALBUM, "preview", `${label}-leave-page`);
    const masked = await maskReport();
    assertCheck(`${label}-cold`, !(masked.maskedCapabilities || []).includes("album_tracks_v1") && masked.sourceCacheSize === 0, brief(masked));
    await open(file, mode, `${label}-open`);
  };

  record("ownership-shapes", true, `generated=${fixture.generatedShape}; variant=${fixture.variantShape}`);
  report.shapes = fixture;

  // 1. Both byte shapes in both view orders, each from cold caches; the late
  //    report never revokes ownership the local source already granted.
  for (const [shape, file] of [[fixture.generatedShape, LIKED], [fixture.variantShape, RAMEN]]) {
    await coldOpen(file, "preview", `${shape}-reading-first`);
    await owned(`${shape}-shape-reading-first-cold-owned`, file, "preview");
    await revealReport(`${shape}-reading-report-arrives`);
    await owned(`${shape}-shape-reading-report-keeps-ownership`, file, "preview");
    await open(file, "live", `${shape}-reading-to-live-open`);
    await owned(`${shape}-shape-reading-then-live-owned`, file, "live");
  }
  for (const [shape, file] of [[fixture.generatedShape, TURN], [fixture.variantShape, RAMEN]]) {
    await coldOpen(file, "live", `${shape}-live-first`);
    await owned(`${shape}-shape-live-first-cold-owned`, file, "live");
    if (file === TURN) await shot("turn-live");
    await revealReport(`${shape}-live-report-arrives`);
    await owned(`${shape}-shape-live-report-keeps-ownership`, file, "live");
    await open(file, "preview", `${shape}-live-to-reading-open`);
    await owned(`${shape}-shape-live-then-reading-owned`, file, "preview");
    if (file === TURN) await shot("turn-reading");
  }

  // 2. Stored edits: an edited header fails open in both views; an edited
  //    body under an intact header still absorbs. Empty tracks absorb too.
  await open(PIZZA, "preview", "edited-header-reading-open");
  await visibleHeader("edited-header-stays-visible-reading", PIZZA, "preview");
  await shot("edited-header-reading");
  await open(PIZZA, "live", "edited-header-live-open");
  await visibleHeader("edited-header-stays-visible-live", PIZZA, "live");
  await open(TO_TRY, "preview", "edited-body-reading-open");
  await owned("edited-body-absorbs-reading", TO_TRY, "preview");
  await open(TO_TRY, "live", "edited-body-live-open");
  await owned("edited-body-absorbs-live", TO_TRY, "live");
  await open(ARCHIVED, "preview", "empty-track-reading-open");
  await owned("empty-track-absorbs-reading", ARCHIVED, "preview");
  await open(ARCHIVED, "live", "empty-track-live-open");
  await owned("empty-track-absorbs-live", ARCHIVED, "live");

  // 3. Live edits: body edits keep the claim, a header edit releases it, and
  //    the restored header absorbs again. The buffer returns to its exact
  //    bytes and is saved, so the vault hash check still holds.
  await open(LIKED, "live", "live-edit-open");
  await owned("live-edit-starts-owned", LIKED, "live");
  const editAt = (kind) => client.evaluate(`(() => {
    const editor = window.app.workspace.activeLeaf.view.editor;
    const lines = editor.getValue().split("\\n");
    const kind = ${JSON.stringify(kind)};
    if (kind === "body") {
      const at = lines.findIndex((line) => line.startsWith("## "));
      editor.replaceRange("Live body edit. ", { line: at + 2, ch: 0 });
      return { line: at + 2 };
    }
    const at = lines.findIndex((line) => line.startsWith("> Generated by"));
    editor.replaceRange(" Live header edit.", { line: at, ch: lines[at].length });
    return { line: at, ch: lines[at].length };
  })()`);
  const revertEdit = (text) => client.evaluate(`(() => {
    const editor = window.app.workspace.activeLeaf.view.editor;
    const value = editor.getValue();
    const text = ${JSON.stringify(text)};
    const at = value.indexOf(text);
    if (at < 0) return false;
    editor.replaceRange("", editor.offsetToPos(at), editor.offsetToPos(at + text.length));
    return true;
  })()`);
  await editAt("body");
  await owned("live-body-edit-keeps-header-absorbed", LIKED, "live");
  assertCheck("live-body-edit-reverted", await revertEdit("Live body edit. ") === true, "body edit removed");
  await editAt("header");
  await visibleHeader("live-header-edit-reveals-header", LIKED, "live");
  assertCheck("live-header-edit-reverted", await revertEdit(" Live header edit.") === true, "header edit removed");
  await owned("live-header-revert-absorbs-again", LIKED, "live");
  const saved = await client.evaluate(`(async () => {
    const view = window.app.workspace.activeLeaf.view;
    await view.save();
    const disk = await window.app.vault.adapter.read(${JSON.stringify(LIKED)});
    return { same: disk === view.editor.getValue(), length: disk.length };
  })()`, 30_000);
  assertCheck("live-edits-restore-exact-bytes", saved?.same === true, brief(saved));

  // 4. Real Vim keys mapped exactly like the vault vimrc (`exmap … obcommand`
  //    plus `nnoremap ]n :bob_next_link<CR>`): ring steps, field jumps, the
  //    empty track, and the single-choice ring all land with the header owned.
  const vim = await client.evaluate(`(async () => {
    const prior = window.app.vault.getConfig("vimMode") === true;
    window.app.vault.setConfig("vimMode", true);
    for (let i = 0; i < 40 && !window.CodeMirrorAdapter?.Vim; i += 1) await new Promise((r) => setTimeout(r, 100));
    const Vim = window.CodeMirrorAdapter?.Vim;
    if (!Vim || typeof Vim.defineEx !== "function") return { ok: false, prior };
    const routes = { bob_prev_link: "open-prev-link", bob_next_link: "open-next-link", bob_prev_group_link: "open-prev-group-link", bob_next_group_link: "open-next-group-link" };
    for (const [ex, id] of Object.entries(routes)) Vim.defineEx(ex, "", () => window.app.commands.executeCommandById("bob-navigation-hotkeys:" + id));
    const bind = Vim.noremap || Vim.map;
    bind.call(Vim, "[n", ":bob_prev_link<CR>", "normal");
    bind.call(Vim, "]n", ":bob_next_link<CR>", "normal");
    bind.call(Vim, "[N", ":bob_prev_group_link<CR>", "normal");
    bind.call(Vim, "]N", ":bob_next_group_link<CR>", "normal");
    return { ok: true, prior, commands: Object.values(routes).every((id) => !!window.app.commands.commands["bob-navigation-hotkeys:" + id]) };
  })()`, 30_000);
  assertCheck("vim-mode-and-vault-mappings", vim?.ok === true && vim.commands === true, brief(vim));
  // An xvfb window never holds OS focus; emulate page focus so the editor's
  // DOM focus (where trusted CDP key events land) behaves as on a desktop.
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const focusEditor = () => client.evaluate(`(async () => {
    const view = window.app.workspace.activeLeaf.view;
    view.editor.focus();
    await new Promise((r) => setTimeout(r, 120));
    const cm = view.editor.cm;
    const active = document.activeElement;
    return {
      focused: !!cm?.contentDOM && (cm.contentDOM === active || cm.contentDOM.contains(active)),
      hasFocus: !!cm?.hasFocus,
      vim: !!cm?.cm?.state?.vim || document.querySelector(".cm-vimMode") !== null,
    };
  })()`);
  const walk = async (name, from, keys, to) => {
    const focused = await focusEditor();
    assertCheck(`${name}-focus`, focused?.focused === true, brief(focused));
    await pressKey(client, "Escape");
    for (const key of keys) await pressKey(client, key);
    await owned(name, to, "live");
    report.probes[`${name}-route`] = { from, keys: keys.join(""), to };
  };
  await open(LIKED, "live", "vim-walk-open-liked");
  await owned("vim-walk-start-owned", LIKED, "live");
  await walk("vim-]n-steps-to-empty-track", LIKED, ["]", "n"], ARCHIVED);
  await walk("vim-]n-wraps-the-field-ring", ARCHIVED, ["]", "n"], TO_TRY);
  await walk("vim-]N-jumps-to-next-field-head", TO_TRY, ["]", "N"], RAMEN);
  await walk("vim-]N-wraps-to-first-field-head", RAMEN, ["]", "N"], TO_TRY);
  await open(TURN, "live", "vim-walk-open-turn");
  await owned("vim-turn-start-owned", TURN, "live");
  await walk("vim-]N-lands-on-single-choice-track", TURN, ["]", "N"], SOLO);
  const soloFocus = await focusEditor();
  assertCheck("vim-single-choice-focus", soloFocus?.focused === true, brief(soloFocus));
  await pressKey(client, "Escape");
  await pressKey(client, "]");
  await pressKey(client, "n");
  await h.sleep(1500);
  const soloStay = await probe();
  const notices = await client.evaluate(`Array.from(document.querySelectorAll(".notice")).map((n) => n.textContent || "").slice(-3)`);
  report.probes["vim-]n-single-choice"] = { probe: soloStay, notices };
  assertCheck("vim-]n-single-choice-ring-stays", soloStay?.path === SOLO && lib.assertOwnedHeaderProbe(soloStay).ok,
    `path=${soloStay?.path}; notices=${brief(notices)}`);
  await walk("vim-]N-wraps-back-to-first-field", SOLO, ["]", "N"], TURN);
  await client.evaluate(`window.app.vault.setConfig("vimMode", ${JSON.stringify(vim.prior === true)})`);
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: false });

  // 5. Source mode shows the stored Markdown and no card; returning to Live
  //    Preview claims again.
  await open(LIKED, "source", "source-mode-open");
  await visibleHeader("source-mode-restores-stored-header", LIKED, "source", { cards: 0 });
  await open(LIKED, "live", "source-to-live-open");
  await owned("source-to-live-reclaims", LIKED, "live");

  // 6. Denied contexts: an embedded track renders its stored header, and print
  //    media restores the absorbed Reading nodes.
  await open(EMBED_HOST, "preview", "embed-host-open");
  const embed = await h.waitFor(client, `(() => {
    const view = window.app.workspace.activeLeaf.view;
    const root = view.containerEl.querySelector(".markdown-reading-view");
    const host = root?.querySelector(".internal-embed.markdown-embed, .markdown-embed");
    const visible = (node) => { if (!node) return false; for (let at = node; at && at !== document.documentElement; at = at.parentElement) { if (getComputedStyle(at).display === "none") return false; } const r = node.getBoundingClientRect(); return getComputedStyle(node).visibility === "visible" && r.width > 0 && r.height > 0; };
    const walkLink = Array.from(host?.querySelectorAll("a.internal-link") || []).find((a) => /↑\\s/.test(a.textContent || ""));
    const callout = host?.querySelector('.callout[data-callout="track"]');
    return {
      path: view.file?.path || null,
      embed: !!host,
      walkVisible: visible(walkLink),
      calloutVisible: visible(callout),
      absorbed: host ? host.querySelectorAll(".bob-cabinet-absorbed").length : -1,
      cards: host ? host.querySelectorAll(".bob-track-card").length : -1,
    };
  })()`, (value) => value?.path === EMBED_HOST && value.embed && value.calloutVisible, "embedded track render", 30_000)
    .catch(async (error) => ({ error: String(error?.message || error) }));
  report.probes["embed-denied"] = embed;
  assertCheck("embed-keeps-stored-header", embed?.walkVisible === true && embed.calloutVisible === true && embed.absorbed === 0, brief(embed));
  await shot("embed-denied");

  await open(LIKED, "preview", "print-open");
  await owned("print-starts-owned", LIKED, "preview");
  await client.call("Emulation.setEmulatedMedia", { media: "print" });
  let printed = null;
  try {
    printed = await client.evaluate(`(() => {
      const root = window.app.workspace.activeLeaf.view.containerEl.querySelector(".markdown-reading-view");
      const nodes = Array.from(root.querySelectorAll(".bob-cabinet-absorbed"));
      return { count: nodes.length, displays: nodes.map((node) => getComputedStyle(node).display), heights: nodes.map((node) => Math.round(node.getBoundingClientRect().height)) };
    })()`);
  } finally {
    await client.call("Emulation.setEmulatedMedia", { media: "" });
  }
  report.probes["print-media"] = printed;
  // Obsidian's own print stylesheet hides the app chrome around the view, so
  // geometry is meaningless under print media; the computed display of each
  // absorbed node is the restore signal (heights are recorded for evidence).
  assertCheck("print-media-restores-absorbed-header", printed?.count === 2 && printed.displays.every((d) => d !== "none"), brief(printed));
  await owned("screen-media-hides-again", LIKED, "preview");

  // 7. Forced Reading title-slot fallback leaves Properties and the stored
  //    header visible; promoting back to the slot reclaims.
  await open(TURN, "preview", "fallback-open");
  await owned("fallback-starts-owned", TURN, "preview");
  const fallback = await client.evaluate(`(() => {
    const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"];
    const view = window.app?.workspace?.activeLeaf?.view;
    const scope = view?.containerEl?.querySelector?.(".markdown-preview-view");
    if (!plugin || !scope) return { ok: false, reason: "active Reading scope missing" };
    const sizer = Array.from(scope.children || []).find((node) => node.classList?.contains("markdown-preview-sizer"));
    const header = Array.from(sizer?.children || []).find((node) => node.classList?.contains("mod-header"));
    if (!sizer || !header) return { ok: false, reason: "direct native header missing" };
    const wrapper = document.createElement("div");
    wrapper.className = "bob-track-e2e-slot-blocker";
    sizer.insertBefore(wrapper, header);
    wrapper.appendChild(header);
    const root = plugin.trackCardReadingRoot(scope);
    plugin.trackCardRemoveReading(root, scope, ${JSON.stringify(TURN)});
    return { ok: !!plugin.paintTrackCardReading(scope, ${JSON.stringify(TURN)}) };
  })()`);
  assertCheck("fallback-forced", fallback?.ok === true, brief(fallback));
  await visibleHeader("fallback-keeps-stored-header-and-properties", TURN, "preview", { properties: true });
  await shot("reading-fallback");
  const promoted = await client.evaluate(`(() => {
    const plugin = window.app.plugins.plugins["bob-ledger-tools"];
    const scope = window.app.workspace.activeLeaf.view.containerEl.querySelector(".markdown-preview-view");
    const header = document.querySelector(".bob-track-e2e-slot-blocker > .mod-header");
    const wrapper = header?.parentNode;
    if (!header || !wrapper?.parentNode) return { ok: false, reason: "fallback blocker missing" };
    wrapper.parentNode.insertBefore(header, wrapper);
    wrapper.remove();
    plugin.trackCardRemoveReading(plugin.trackCardReadingRoot(scope), scope, ${JSON.stringify(TURN)});
    return { ok: !!plugin.paintTrackCardReading(scope, ${JSON.stringify(TURN)}) };
  })()`);
  assertCheck("fallback-promoted", promoted?.ok === true, brief(promoted));
  await owned("fallback-promotion-reclaims", TURN, "preview");

  // 8. Unload releases every hide; re-enable claims again.
  const disabled = await client.evaluate(`(async () => {
    await window.app.plugins.disablePlugin("bob-ledger-tools");
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { absorbed: document.querySelectorAll(".bob-cabinet-absorbed").length, cards: document.querySelectorAll(".bob-track-card").length };
  })()`, 30_000);
  assertCheck("unload-removes-cards-and-tags", disabled?.absorbed === 0 && disabled.cards === 0, brief(disabled));
  await visibleHeader("unload-shows-stored-header", TURN, "preview", { cards: 0 });
  const enabled = await client.evaluate(`(async () => {
    await window.app.plugins.enablePlugin("bob-ledger-tools");
    await new Promise((resolve) => setTimeout(resolve, 600));
    return Boolean(window.app.plugins.plugins["bob-ledger-tools"]);
  })()`, 30_000);
  assertCheck("reenable-succeeds", enabled === true, String(enabled));
  await owned("reenable-reclaims", TURN, "preview");

  // 9. Card head: the divider tile, data-driven dek, provenance truth table,
  //    header actions, and the empty-track strip — all through real views.
  const headWait = async (name, pathValue, mode, expected, timeoutMs = 30_000) => {
    const value = await h.waitFor(client,
      `(() => ({ path: window.app?.workspace?.activeLeaf?.view?.file?.path || null, head: (${lib.trackUiProbe()}) }))()`,
      (value) => value?.path === pathValue
        && (mode === "live"
          ? value?.head?.mode === "source" && value?.head?.sourceMode !== true
          : value?.head?.mode === mode)
        && lib.assertTrackHeadProbe(value.head, expected).ok,
      name, timeoutMs);
    report.probes[name] = value.head;
    const verdict = lib.assertTrackHeadProbe(value.head, expected);
    assertCheck(name, verdict.ok, `${verdict.reason || "head matches"}; ${brief(value.head)}`);
    return value.head;
  };
  const pluginEval = (body, timeoutMs) => client.evaluate(`(() => {
    const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"];
    if (!plugin) return { ok: false, reason: "bob-ledger-tools unavailable" };
    return ((${body}))(plugin);
  })()`, timeoutMs);
  await open(LIKED, "preview", "head-warm-open");
  const warm = await headWait("head-warm-reading", LIKED, "preview", {
    tileForm: "divider", tabStop: "1", dek: /3 of 4 restaurants/, provenanceKind: "generated",
    provenanceText: /Generated/, actions: [/^＋ Restaurant$/, "⊞ Schema"], noEmpty: true, noRecordAction: true,
  });
  assertCheck("head-warm-kicker", /Track/.test(warm.kickerText) && warm.kickerText.includes("Eat") && warm.kickerText.includes("Status"),
    `kicker=${JSON.stringify(warm.kickerText.slice(0, 120))}`);
  assertCheck("head-warm-title", warm.cardTitleText === "Liked", `title=${JSON.stringify(warm.cardTitleText)}`);
  await shot("card-head-warm");
  // Cold report: the stored snapshot stands alone, still quiet Generated.
  await open(ALBUM, "preview", "head-cold-leave-page");
  const maskedHead = await maskReport();
  assertCheck("head-cold-masked", !(maskedHead.maskedCapabilities || []).includes("album_tracks_v1"), brief(maskedHead));
  await open(LIKED, "preview", "head-cold-open");
  const cold = await headWait("head-cold-reading", LIKED, "preview", {
    tileForm: "divider", dek: /restaurants/, provenanceKind: "generated",
    provenanceText: /Generated/, noEmpty: true, noRecordAction: true,
  });
  assertCheck("head-cold-no-report-join", !/of \d+/.test(cold.dekText), `dek=${JSON.stringify(cold.dekText.slice(0, 160))}`);
  await revealReport("head-cold-report-arrives");
  await headWait("head-warm-again-reading", LIKED, "preview", {
    dek: /3 of 4 restaurants/, provenanceKind: "generated",
  });
  // Stale item, idle flight: Needs refresh with a Refresh button.
  const patched = await pluginEval(`(plugin) => {
    const item = plugin.albumReportState?.()?.report?.albums?.find?.((entry) => entry?.stem === "eat")
      ?.tracks?.items?.find?.((candidate) => candidate?.path === ${JSON.stringify(LIKED)});
    if (!item) return { ok: false, reason: "liked item missing" };
    item.state = "stale";
    plugin.scheduleTrackCardRefresh();
    return { ok: true };
  }`);
  assertCheck("head-stale-patched", patched?.ok === true, brief(patched));
  await headWait("head-stale-needs-refresh", LIKED, "preview", {
    dek: /restaurants/, provenanceKind: "needs-refresh",
    provenanceText: /Needs refresh/, provenanceButton: "Refresh",
  });
  await shot("card-head-stale");
  // Simulated running flight: Refreshing with no button; back to idle after.
  await pluginEval(`(plugin) => { plugin.albumSyncBusy = true; plugin.scheduleTrackCardRefresh?.(); return { ok: true }; }`);
  await headWait("head-running-refreshing", LIKED, "preview", {
    provenanceKind: "refreshing", provenanceText: /Refreshing/, provenanceButton: "",
  });
  await pluginEval(`(plugin) => { plugin.albumSyncBusy = false; plugin.scheduleTrackCardRefresh?.(); return { ok: true }; }`);
  await headWait("head-idle-again", LIKED, "preview", {
    provenanceKind: "needs-refresh", provenanceButton: "Refresh",
  });
  // The real Refresh button runs one sync and the card settles Generated.
  const refreshClicked = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    const button = card?.querySelector(".bob-track-card-provenance-action");
    if (!button || (button.textContent || "").trim() !== "Refresh") return { ok: false };
    button.click();
    return { ok: true };
  })()`);
  assertCheck("head-refresh-clicked", refreshClicked?.ok === true, brief(refreshClicked));
  await headWait("head-refresh-completes", LIKED, "preview", {
    dek: /3 of 4 restaurants/, provenanceKind: "generated",
  }, 90_000);
  // A failed last attempt: Couldn't refresh with Retry; a real sync clears.
  // The Refresh above healed the item back to current, so stale it again —
  // the failed row only applies to stale or missing items.
  await pluginEval(`(plugin) => {
    const item = plugin.albumReportState?.()?.report?.albums?.find?.((entry) => entry?.stem === "eat")
      ?.tracks?.items?.find?.((candidate) => candidate?.path === ${JSON.stringify(LIKED)});
    if (!item) return { ok: false, reason: "liked item missing" };
    item.state = "stale";
    plugin.albumSyncError = { code: "failed", message: "e2e simulated failure" };
    plugin.scheduleTrackCardRefresh?.();
    return { ok: true };
  }`);
  await headWait("head-failed-retry", LIKED, "preview", {
    provenanceKind: "couldnt-refresh", provenanceText: /Couldn't refresh/, provenanceButton: "Retry",
  });
  await pluginEval(`(plugin) => plugin.apiAlbumSync({ automatic: true })`, 120_000);
  await headWait("head-retry-clears", LIKED, "preview", {
    dek: /3 of 4 restaurants/, provenanceKind: "generated",
  }, 90_000);
  // An edited body keeps its header absorbed and shows the red pill.
  await open(TO_TRY, "preview", "head-edited-open");
  await headWait("head-edited-pill", TO_TRY, "preview", {
    tileForm: "divider", pillText: /Edited by hand/, noRecordAction: true,
  });
  const restoreButton = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    const button = Array.from(card?.querySelectorAll("button") || [])
      .find((node) => (node.textContent || "").trim() === "Restore");
    return { ok: !!button };
  })()`);
  assertCheck("head-edited-restore-present", restoreButton?.ok === true, brief(restoreButton));
  // The ＋ action copies the seeded capture draft; the Notice names it.
  await open(LIKED, "preview", "head-clipboard-open");
  await headWait("head-clipboard-ready", LIKED, "preview", {
    actions: [/^＋ Restaurant$/],
  });
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
  const captureClicked = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    const button = Array.from(card?.querySelectorAll(".bob-property-card-actions button") || [])
      .find((node) => /^＋ /.test((node.textContent || "").trim()));
    if (!button) return { ok: false, reason: "capture button missing" };
    button.click();
    return { ok: true };
  })()`);
  assertCheck("head-capture-clicked", captureClicked?.ok === true, brief(captureClicked));
  await h.sleep(900);
  const draft = "Name @eat/\n- status:: liked";
  const captureNotices = await client.evaluate(`Array.from(document.querySelectorAll(".notice")).map((node) => node.textContent || "").slice(-3)`);
  assertCheck("head-capture-names-draft", captureNotices.some((text) => text.includes("Name @eat/") && text.includes("status:: liked")),
    `notices=${brief(captureNotices)}`);
  const clipboard = await client.evaluate(`(async () => {
    try { return { text: await navigator.clipboard.readText() }; }
    catch (error) { return { error: String(error?.message || error) }; }
  })()`);
  report.probes["head-capture-clipboard"] = clipboard;
  if (typeof clipboard?.text === "string") {
    assertCheck("head-capture-clipboard-text", clipboard.text === draft, `clipboard=${JSON.stringify(clipboard.text)}`);
  }
  await client.call("Emulation.setFocusEmulationEnabled", { enabled: false });
  // ⊞ Schema opens the Schema Card at this track's field.
  const schemaClicked = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    const button = Array.from(card?.querySelectorAll(".bob-property-card-actions button") || [])
      .find((node) => (node.textContent || "").trim() === "⊞ Schema");
    if (!button) return { ok: false, reason: "schema button missing" };
    button.click();
    return { ok: true };
  })()`);
  assertCheck("head-schema-clicked", schemaClicked?.ok === true, brief(schemaClicked));
  const schemaModal = await h.waitFor(client, `(() => {
    const modal = document.querySelector(".bob-album-schema-modal");
    if (!modal) return null;
    const row = modal.querySelector('[data-field-key="status"]')
      || modal.querySelector('[data-target-key="field:status"]');
    const statusLabel = ((row && row.querySelector && row.querySelector(".bob-album-schema-label") && row.querySelector(".bob-album-schema-label").textContent) || (row && row.getAttribute && row.getAttribute("aria-label")) || "").trim();
    const statusSelected = !!(row && (row.classList.contains("is-selected") || row.getAttribute("aria-current") === "true"));
    return { open: true, label: modal.getAttribute("aria-label") || "", hasStatusRow: !!row, statusLabel, statusSelected, text: (modal.textContent || "").slice(0, 600) };
  })()`, (value) => Boolean(value && value.open && value.hasStatusRow), "schema card opens at Status field", 30_000)
    .catch(async (error) => ({ error: String(error?.message || error) }));
  report.probes["head-schema-modal"] = schemaModal;
  assertCheck("head-schema-at-field", schemaModal?.open === true && schemaModal?.hasStatusRow === true && /Status/.test(schemaModal?.statusLabel || ""),
    brief(schemaModal));
  await shot("card-head-schema");
  await pluginEval(`(plugin) => { try { plugin.albumSchemaCardModal?.close?.(); } catch (_) {} return { ok: true }; }`);
  // Empty tracks teach instead of erroring, in both views, with no cabinet.
  const emptyExpected = {
    tileForm: "divider", provenanceKind: "generated", empty: /No restaurants in this status yet/,
    noOutlineCabinet: true, actions: ["＋ Restaurant", "⊞ Schema"], noRecordAction: true,
  };
  await open(ARCHIVED, "preview", "head-empty-reading-open");
  await headWait("head-empty-strip-reading", ARCHIVED, "preview", emptyExpected);
  await shot("card-head-empty-reading");
  await open(ARCHIVED, "live", "head-empty-live-open");
  await headWait("head-empty-strip-live", ARCHIVED, "live", emptyExpected);
  // Hand the report back clean: no forced busy, error, or patched item state.
  await pluginEval(`(plugin) => { plugin.albumSyncBusy = false; plugin.albumSyncError = null; return { ok: true }; }`);
  await client.evaluate(`(async () => {
    const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"];
    await plugin.apiAlbumReport({ force: true, wait: true });
    return true;
  })()`, 90_000);
  await h.sleep(600);

  // 10. Painting never wrote the vault.
  const afterHashes = h.hashNotes(vaultDir);
  const changed = Object.keys(beforeHashes).filter((key) => beforeHashes[key] !== afterHashes[key]);
  const added = Object.keys(afterHashes).filter((key) => !(key in beforeHashes));
  assertCheck("ownership-vault-unchanged", changed.length === 0 && added.length === 0,
    changed.length || added.length ? `changed=${changed.concat(added).join(",")}` : `${Object.keys(beforeHashes).length} files identical`);
}

module.exports = {
  prepareOwnershipFixture,
  runOwnershipScenario,
  LIKED,
  ARCHIVED,
  TO_TRY,
  RAMEN,
  PIZZA,
  TURN,
  SOLO,
  EMBED_HOST,
};
