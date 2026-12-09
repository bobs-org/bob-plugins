#!/usr/bin/env node
// Real-Obsidian acceptance for the Track Card cabinets, rail, and body styling.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const lib = require("./obsidian-track-ui-e2e-lib.cjs");

const LIKED = "eat/tracks/status/liked.md";
const TO_TRY = "eat/tracks/status/to_try.md";
const ARCHIVED = "eat/tracks/status/archived.md";
const THREE_FIELDS = "play/tracks/turn/first.md";
const ONE_FIELD = "quiet/tracks/mood/calm.md";

const FLOOR_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const path = view?.file?.path || null;
  const state = (typeof view?.getState === "function" ? view.getState() : {}) || {};
  const mode = typeof view?.getMode === "function" ? view.getMode() : "";
  const isReading = mode === "preview";
  const isSource = mode === "source" && state.source === true;
  const container = view?.containerEl || document;
  const preview = isReading
    ? (container.matches?.(".markdown-preview-view") ? container : container.querySelector(".markdown-preview-view"))
    : null;
  const modeRoot = isReading ? preview || container.querySelector(".markdown-reading-view") : container.querySelector(".markdown-source-view");
  const root = modeRoot || container;
  const reading = isReading ? preview : null;
  const live = !isReading && !isSource ? root.querySelector(".cm-editor") : null;
  const card = root.querySelector(".bob-track-card-surface");
  const stack = card?.querySelector(".bob-property-card-cabinets") || null;
  const panels = Array.from(stack?.children || []).filter((node) => node.hasAttribute?.("data-cabinet-kind"));
  const css = (node, pseudo = null) => node ? getComputedStyle(node, pseudo) : null;
  const headings = reading ? Array.from(reading.querySelectorAll(".markdown-preview-sizer h2")).filter((node) => !card?.contains(node)) : [];
  const featured = reading ? Array.from(reading.querySelectorAll(".markdown-preview-sizer .bob-track-card-featured-quote")) : [];
  const authored = reading ? Array.from(reading.querySelectorAll('.markdown-preview-sizer .callout[data-callout="quote"]')) : [];
  const parent = card?.querySelector('.bob-track-card-rail .bob-property-card-rail-item[data-rail="parent"]') || null;
  const trailer = live ? Array.from(live.querySelectorAll(".cm-line")).find((line) => /^<!-- bob:track v\\d+ sha256:[0-9a-f]{64} -->$/.test((line.textContent || "").trim())) : null;
  const stamp = card?.querySelector(".bob-property-card-foot-stamp") || null;
  const plugin = window.app?.plugins?.plugins?.["bob-ledger-tools"] || null;
  const frontmatter = plugin?.trackCardFrontmatterFor?.(path) || {};
  const trackSource = plugin?.trackCardSourceCache?.get?.(path) || "";
  const trackModel = plugin?.trackCardModelFor?.(path, trackSource) || null;
  const outline = card?.querySelector('[data-cabinet-kind="outline"]') || null;
  const tracks = card?.querySelector('[data-cabinet-kind="tracks"]') || null;
  const key = (panel) => panel?.querySelector("[data-cabinet-keycap]")?.getAttribute("data-cabinet-rest-key") || "";
  const open = (panel) => panel?.querySelector(".bob-cabinet-drawer")?.getAttribute("data-open") === "true";
  const current = card?.querySelector(".bob-cabinet-tracks-chip.is-current") || null;
  const empty = card?.querySelector(".bob-cabinet-tracks-chip.is-empty") || null;
  const group = card?.querySelector(".bob-property-card-group-row") || null;
  const kicker = card?.querySelector(".bob-property-card-kicker") || null;
  const fieldPart = Array.from(kicker?.querySelectorAll(".bob-property-card-kicker-part") || []).at(-1) || null;
  const fieldTextRange = fieldPart ? document.createRange() : null;
  if (fieldTextRange && fieldPart) fieldTextRange.selectNodeContents(fieldPart);
  const fieldTextWidth = fieldTextRange?.getBoundingClientRect?.().width || 0;
  const kickerStyle = css(kicker);
  const kickerLineHeight = Number.parseFloat(kickerStyle?.lineHeight || "0") || 0;
  const kickerHeight = kicker?.getBoundingClientRect?.().height || 0;
  const step = (direction) => {
    const node = card?.querySelector('.bob-track-card-rail .bob-property-card-rail-item[data-rail="' + direction + '"]') || null;
    const rect = node?.getBoundingClientRect?.();
    return node ? {
      aria: node.getAttribute("aria-label") || "",
      display: css(node)?.display || "",
      width: rect?.width || 0,
      height: rect?.height || 0,
      before: css(node, "::before")?.content || "",
      target: node.getAttribute("data-href") || node.getAttribute("href") || "",
    } : null;
  };
  const stepText = parent ? {
    aria: parent.getAttribute("aria-label") || "",
    wideDisplay: css(parent.querySelector(".bob-property-card-rail-label-wide"))?.display || "",
    narrowDisplay: css(parent.querySelector(".bob-property-card-rail-label-narrow"))?.display || "",
    narrow: parent.querySelector(".bob-property-card-rail-label-narrow")?.textContent?.trim() || "",
  } : null;
  return {
    path,
    mode: isReading ? "reading" : live ? "live" : isSource ? "source" : "unknown",
    card: !!card,
    cardWidth: card?.clientWidth || 0,
    cardScrollWidth: card?.scrollWidth || 0,
    order: panels.map((panel) => panel.getAttribute("data-cabinet-kind")),
    trackRuntime: {
      cardKind: card?.getAttribute("data-card-kind") || "",
      frontmatterType: frontmatter.type || null,
      sourceLength: trackSource.length,
      model: trackModel ? {
        kind: trackModel.kind,
        title: trackModel.title,
        count: trackModel.count,
        state: trackModel.state,
        isEmpty: trackModel.isEmpty,
        dek: trackModel.dek,
      } : null,
      outlineProviderRegistered: typeof plugin?.trackOutlineUnregister === "function",
      tracksProviderRegistered: typeof plugin?.cabinetTracksUnregister === "function",
    },
    open: { outline: open(outline), tracks: open(tracks) },
    keys: { outline: key(outline), tracks: key(tracks), properties: key(card?.querySelector('[data-cabinet-kind="properties"]')) },
    outline: Array.from(outline?.querySelectorAll(".bob-track-outline-row") || []).map((row) => ({
      occurrence: row.getAttribute("data-occurrence"),
      line: row.getAttribute("data-source-line"),
      text: row.querySelector(".bob-track-outline-title")?.textContent?.trim() || "",
      measure: row.querySelector(".bob-track-outline-measure")?.textContent?.trim() || "",
      href: row.querySelector(".bob-track-outline-open")?.getAttribute("data-href") || "",
    })),
    currentTrack: current ? { text: current.textContent.trim(), background: css(current)?.backgroundColor || "", ariaCurrent: current.getAttribute("aria-current") } : null,
    emptyTrack: empty ? { text: empty.textContent.trim(), borderStyle: css(empty)?.borderTopStyle || "" } : null,
    kicker: {
      height: kickerHeight,
      lineHeight: kickerLineHeight,
      fieldText: fieldPart?.textContent?.trim() || "",
      fieldWidth: fieldPart?.getBoundingClientRect?.().width || 0,
      fieldTextWidth,
    },
    steps: { prev: step("prev"), next: step("next") },
    stamp: stamp?.textContent?.trim() || "",
    headings: headings.map((node) => ({
      text: node.textContent.trim(),
      first: node.classList.contains("bob-track-card-first-record"),
      border: css(node)?.borderBlockStartWidth || "",
      wrapperBorder: css(node.parentElement)?.borderBlockStartWidth || "",
    })),
    featured: featured.map((node) => ({
      text: node.textContent.trim(), border: css(node)?.borderInlineStartWidth || "",
    })),
    authored: authored.map((node) => ({ text: node.textContent.trim(), border: css(node)?.borderInlineStartWidth || "" })),
    stepText,
    singleGroup: !!group?.classList?.contains("is-single"),
    groupArms: Array.from(group?.querySelectorAll(".bob-property-card-group-arm") || []).map((node) => ({
      direction: node.getAttribute("data-group"), text: node.textContent.trim(),
    })),
    trailer: trailer ? { display: css(trailer)?.display || "", text: trailer.textContent.trim() } : null,
  };
})()`;

function brief(value) { return JSON.stringify(value).slice(0, 1200); }

async function runFloorScenario({ client, record, report, vaultDir, configPath, beforeHashes, outDir, h }) {
  const assertCheck = (name, ok, detail) => {
    record(name, ok, detail);
    if (!ok) throw new Error(name + ": " + detail);
  };
  const waitProbe = (pathValue, label, timeout) => h.waitFor(
    client,
    FLOOR_PROBE,
    (value) => value?.path === pathValue && value.card === true,
    label,
    timeout || 30000,
  );
  const open = async (pathValue, mode, label) => {
    const result = await h.openNote(client, pathValue, mode);
    assertCheck(label + "-open", result?.ok === true, brief(result));
    return waitProbe(pathValue, label);
  };
  const shot = async (name) => {
    const file = path.join(outDir, "track-floor-" + name + ".png");
    await h.capturePage(client, file);
    report.screenshots.push(file);
  };

  // Broad thresholds do not open duplicate catalogs beside the record body.
  let probe = await open(LIKED, "preview", "floor-broad-defaults");
  assertCheck("floor-broad-defaults-stay-closed",
    probe.open.outline === false && probe.open.tracks === false,
    "broad outline/tracks open_up_to must leave both closed: " + brief(probe.open));
  report.probes.broadDefaults = probe;

  // Switch only the temporary XDG config to direct Track Card rules, then
  // visit another page so the shared provider stack reads the changed file.
  fs.writeFileSync(configPath, ["cabinets:", "  track:", "    records: open", "    tracks: open", ""].join("\n"));
  const now = new Date();
  fs.utimesSync(configPath, now, now);
  await client.evaluate(`(() => { window.app?.plugins?.plugins?.["bob-ledger-tools"]?.scheduleTrackCardRefresh?.(); return true; })()`);
  await open(TO_TRY, "preview", "floor-explicit-refresh");
  probe = await open(LIKED, "preview", "floor-explicit-track-rules");
  assertCheck("floor-cabinet-order-and-keycaps",
    JSON.stringify(probe.order) === JSON.stringify(["tracks", "outline", "properties"])
      && probe.keys.tracks === "-2" && probe.keys.outline === "-1" && probe.keys.properties === "-0",
    "order=" + probe.order.join(",") + " keys=" + JSON.stringify(probe.keys));
  assertCheck("floor-explicit-track-rules-open",
    probe.open.outline === true && probe.open.tracks === true,
    "explicit cabinets.track rules open both: " + brief(probe.open));
  await shot("cabinets-open");

  const duplicateRows = probe.outline.filter((row) => row.text === "A One");
  assertCheck("floor-duplicate-titles-have-exact-occurrences",
    duplicateRows.length === 2 && duplicateRows[0].occurrence === "1" && duplicateRows[1].occurrence === "2"
      && duplicateRows[1].href.includes("eat/a-two"),
    brief(duplicateRows));
  assertCheck("floor-outline-hides-internals-and-counts-notes",
    probe.outline.length > 0
      && !probe.outline.some((row) => row.text === "Notes" || row.text === "Draft")
      && probe.outline.some((row) => /2 notes/.test(row.measure || ""))
      && !probe.outline.some((row) => /eat\/a-one/.test(row.href || "") && row.text !== "A One"),
    brief(probe.outline));
  const jump = await client.evaluate(`(() => {
    const view = window.app?.workspace?.activeLeaf?.view || null;
    const container = view?.containerEl || document;
    const root = container.matches?.(".markdown-preview-view")
      ? container
      : container.querySelector?.(".markdown-preview-view") || document.querySelector(".markdown-preview-view");
    const heads = Array.from(root?.querySelectorAll(".markdown-preview-sizer h2") || []).filter((node) => !node.closest(".bob-track-card"));
    window.__trackFloorScrollTarget = null;
    heads.forEach((node, index) => { node.scrollIntoView = () => { window.__trackFloorScrollTarget = index; }; });
    const rows = Array.from(root?.querySelectorAll(".bob-track-outline-row") || []);
    const row = rows.find((node) => node.querySelector(".bob-track-outline-title")?.textContent?.trim() === "A One"
      && node.getAttribute("data-occurrence") === "2");
    const button = row || null;
    button?.click();
    return {
      count: heads.length,
      occurrence: row?.getAttribute("data-occurrence") || null,
      scrollTarget: window.__trackFloorScrollTarget,
      mode: typeof view?.getMode === "function" ? view.getMode() : "",
      rootConnected: root?.isConnected === true,
      buttonConnected: button?.isConnected === true,
      buttonInRoot: root?.contains?.(button) === true,
      headings: heads.map((node) => node.textContent?.trim() || ""),
    };
  })()`);
  report.probes.duplicateJump = jump;
  assertCheck("floor-second-duplicate-row-jumps-to-second-heading",
    jump?.occurrence === "2" && jump?.buttonInRoot && jump?.scrollTarget === 1,
    "row=" + brief(jump));

  assertCheck("floor-tracks-current-and-empty-chips",
    Boolean(probe.currentTrack && probe.currentTrack.ariaCurrent === "true" && probe.currentTrack.background !== "rgba(0, 0, 0, 0)")
      && Boolean(probe.emptyTrack && probe.emptyTrack.borderStyle === "dashed"),
    "current=" + brief(probe.currentTrack) + " empty=" + brief(probe.emptyTrack));
  assertCheck("floor-properties-stamp-is-current", probe.stamp === "generated · current", probe.stamp);
  assertCheck("floor-two-field-group-uses-one-both-arm",
    probe.singleGroup && probe.groupArms.length === 1 && probe.groupArms[0].direction === "single"
      && probe.groupArms[0].text.includes("⇄"),
    "single=" + probe.singleGroup + " arms=" + brief(probe.groupArms));

  const three = await open(THREE_FIELDS, "preview", "floor-three-fields");
  assertCheck("floor-three-fields-have-two-arms",
    !three.singleGroup && three.groupArms.length === 2
      && three.groupArms.some((arm) => arm.direction === "prev")
      && three.groupArms.some((arm) => arm.direction === "next"),
    brief(three.groupArms));
  const one = await open(ONE_FIELD, "preview", "floor-one-field");
  assertCheck("floor-one-field-hides-group-row", one.groupArms.length === 0, brief(one.groupArms));

  probe = await open(LIKED, "preview", "floor-body-style-reading");
  assertCheck("floor-one-border-per-record-heading",
    probe.headings.length >= 2 && probe.headings[0].first && probe.headings[0].border === "0px"
      && probe.headings.slice(1).every((heading) => heading.border === "1px")
      && probe.headings.every((heading) => heading.wrapperBorder === "0px"),
    brief(probe.headings));
  assertCheck("floor-featured-quote-is-scoped", probe.featured.length === 1 && probe.featured[0].border === "2px",
    brief(probe.featured));
  assertCheck("floor-authored-quote-keeps-native-style",
    probe.authored.some((quote) => /Recipe note/.test(quote.text))
      && probe.authored.every((quote) => !/Recipe note/.test(quote.text) || quote.border !== "2px"),
    brief(probe.authored));
  await shot("body-styles");

  const sidebarState = await client.evaluate(`(() => {
    const workspace = window.app?.workspace;
    const state = {
      leftCollapsed: Boolean(workspace?.leftSplit?.collapsed),
      rightCollapsed: Boolean(workspace?.rightSplit?.collapsed),
    };
    if (typeof workspace?.leftSplit?.collapse !== "function" || typeof workspace?.rightSplit?.collapse !== "function") {
      return { ok: false, state };
    }
    workspace.leftSplit.collapse();
    workspace.rightSplit.collapse();
    window.__trackFloorSidebarState = state;
    return { ok: true, state };
  })()`);
  assertCheck("floor-narrow-viewport-collapses-sidebars", sidebarState?.ok === true, brief(sidebarState));
  await h.setViewport(client, 360, 800);
  await h.sleep(400);
  probe = await open(ONE_FIELD, "preview", "floor-narrow-kicker");
  assertCheck("floor-narrow-kicker-stays-one-line-and-keeps-field-label",
    probe.kicker?.height > 0
      && probe.kicker.height <= probe.kicker.lineHeight * 1.2
      && probe.kicker.fieldText === "Long multi-word field label"
      && probe.kicker.fieldWidth + 1 >= probe.kicker.fieldTextWidth,
    brief(probe.kicker));
  probe = await open(LIKED, "preview", "floor-narrow-rail");
  const steps = probe.steps || {};
  const visibleStep = (item, name) => item && item.display !== "none"
    && item.width >= 24 && item.height >= 24 && item.aria.includes(name);
  assertCheck("floor-narrow-rail-collapses-accessibly",
    probe.stepText?.narrow === "2/3" && probe.stepText.narrowDisplay !== "none"
      && probe.stepText.wideDisplay === "none" && /2 of 3/.test(probe.stepText.aria)
      && visibleStep(steps.prev, "Previous track") && visibleStep(steps.next, "Next track")
      && steps.prev.before.includes("‹") && steps.next.before.includes("›")
      && probe.cardScrollWidth <= probe.cardWidth,
    "rail=" + brief({ parent: probe.stepText, steps }) + " width=" + JSON.stringify([probe.cardWidth, probe.cardScrollWidth]));
  await shot("narrow-rail");
  const nextClick = await client.evaluate(`(() => {
    const item = document.querySelector('.bob-track-card-rail .bob-property-card-rail-item[data-rail="next"]');
    const label = item?.getAttribute("aria-label") || "";
    item?.click();
    return label;
  })()`);
  assertCheck("floor-narrow-next-arm-has-full-accessible-name", nextClick === "Next track: Archived", String(nextClick));
  probe = await waitProbe(ARCHIVED, "floor-narrow-next-opens-ring-successor");
  assertCheck("floor-narrow-next-arm-opens-ring-successor", probe.path === ARCHIVED, probe.path || "no next path");
  await h.setViewport(client, 1280, 800);
  await client.evaluate(`(() => {
    const workspace = window.app?.workspace;
    const state = window.__trackFloorSidebarState || { leftCollapsed: false, rightCollapsed: false };
    if (!state.leftCollapsed) workspace?.leftSplit?.expand?.();
    if (!state.rightCollapsed) workspace?.rightSplit?.expand?.();
    delete window.__trackFloorSidebarState;
    return true;
  })()`);

  let live = await open(LIKED, "live", "floor-live-trailer");
  const scrolledToTrailer = await client.evaluate(`(() => {
    const view = window.app?.workspace?.activeLeaf?.view;
    const scrollDOM = view?.editor?.cm?.scrollDOM || null;
    if (!scrollDOM) return false;
    scrollDOM.scrollTop = scrollDOM.scrollHeight;
    return true;
  })()`);
  assertCheck("floor-live-trailer-scrolls-into-editor-viewport", scrolledToTrailer === true, String(scrolledToTrailer));
  await h.sleep(350);
  live = await waitProbe(LIKED, "floor-live-trailer-visible");
  assertCheck("floor-live-preview-hides-writer-trailer", live.trailer?.display === "none", brief(live.trailer));
  await shot("live-trailer");
  const sourceOpen = await h.openNote(client, LIKED, "source");
  assertCheck("floor-source-open", sourceOpen?.ok === true, brief(sourceOpen));
  await h.sleep(300);
  const sourceBytes = await client.evaluate(`(() => {
    const view = window.app?.workspace?.activeLeaf?.view;
    try { return view?.editor?.getValue?.() || ""; } catch (_) { return ""; }
  })()`);
  assertCheck("floor-source-keeps-writer-trailer",
    /<!-- bob:track v1 sha256:[0-9a-f]{64} -->/.test(String(sourceBytes || "")),
    "source chars=" + String(sourceBytes || "").length);

  const empty = await open(ARCHIVED, "preview", "floor-empty-track");
  const emptyOwnership = await client.evaluate(lib.trackOwnershipProbe());
  assertCheck("floor-empty-track-keeps-header-ownership",
    empty?.card === true && lib.assertOwnedHeaderProbe(emptyOwnership).ok,
    brief({ empty, ownership: emptyOwnership }));
  report.probes.emptyOwnership = emptyOwnership;

  const afterHashes = h.hashNotes(vaultDir);
  const changed = Object.keys(beforeHashes).filter((key) => beforeHashes[key] !== afterHashes[key]);
  const added = Object.keys(afterHashes).filter((key) => !(key in beforeHashes));
  assertCheck("floor-vault-bytes-unchanged", changed.length === 0 && added.length === 0,
    changed.length || added.length ? "changed=" + changed.concat(added).join(",") : Object.keys(beforeHashes).length + " files identical");
}

module.exports = { runFloorScenario, FLOOR_PROBE };
