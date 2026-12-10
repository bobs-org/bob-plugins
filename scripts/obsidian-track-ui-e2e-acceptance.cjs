#!/usr/bin/env node
// Real-Obsidian acceptance for the Track Card representative set: the long
// walk-line title, the emoji-less album, the 16-choice field, and the
// 88-record track, in both themes, plus a 200% zoom pass, a narrow-pane pass,
// and a keyboard-only cabinet pass. Screenshots land in the run's out dir.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const lib = require("./obsidian-track-ui-e2e-lib.cjs");

const SAGA = "saga/tracks/phase/turn.md";
const LEDGER = "ledger/tracks/status/cleared.md";
const SUBS = "subscriptions/tracks/cadence/daily.md";
const PALETTE = "palette/tracks/hue/vermilion.md";
const PALETTE_EMPTY = "palette/tracks/hue/amber.md";
const EMPTY = "eat/tracks/status/archived.md";
const NESTED_ROOT = "nested/tracks/section/root.md";
const NESTED_DEEP = "nested/tracks/section/root/branch/deep.md";
const NESTED_EMPTY = "nested/tracks/section/root/peer/empty.md";

const RAIL_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const container = view?.containerEl || document;
  const parent = container.querySelector('.bob-track-card-rail .bob-property-card-rail-item[data-rail="parent"]');
  const card = container.querySelector(".bob-track-card");
  return {
    path: view?.file?.path || null,
    railAria: parent?.getAttribute("aria-label") || "",
    cardScrollWidth: card?.scrollWidth || 0,
    cardClientWidth: card?.clientWidth || 0,
    docScrollWidth: document.documentElement.scrollWidth || 0,
    innerWidth: window.innerWidth || 0,
  };
})()`;

const TILE_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const container = view?.containerEl || document;
  const tile = container.querySelector(".bob-track-card .bob-property-card-tile");
  const glyph = tile?.querySelector(".bob-property-card-tile-glyph") || null;
  return {
    path: view?.file?.path || null,
    form: tile?.getAttribute("data-tile-form") || "",
    tabStop: tile?.getAttribute("data-tab-stop") || "",
    glyph: glyph?.getAttribute("data-glyph") || "",
    icon: glyph?.getAttribute("data-icon") || "",
  };
})()`;

const KEYBOARD_PROBE = `(() => {
  const active = document.activeElement || null;
  const card = active?.closest?.(".bob-track-card") || null;
  const view = window.app?.workspace?.activeLeaf?.view || null;
  return {
    path: view?.file?.path || null,
    activeTag: active ? String(active.tagName || "").toLowerCase() : "none",
    activeText: (active?.textContent || "").trim().slice(0, 80),
    activeAria: active?.getAttribute?.("aria-expanded") || "",
    inCard: !!card,
    cabinetKind: active?.closest?.("button[aria-expanded]")?.closest?.("[data-cabinet-kind]")?.getAttribute?.("data-cabinet-kind") || "",
    cabinetExpanded: active?.closest?.("button[aria-expanded]")?.getAttribute?.("aria-expanded") || "",
  };
})()`;

const CABINET_STATE_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const container = view?.containerEl || document;
  const card = container.querySelector(".bob-track-card");
  return Array.from(card?.querySelectorAll("[data-cabinet-kind]") || []).map((panel) => {
    const button = panel.querySelector("button[aria-expanded]");
    return {
      kind: panel.getAttribute("data-cabinet-kind"),
      expanded: button?.getAttribute("aria-expanded") || "",
      open: panel.querySelector(".bob-cabinet-drawer")?.getAttribute("data-open") || "",
    };
  });
})()`;

const TAB_KEY = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
const ENTER_KEY = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" };

async function tapKey(client, parts) {
  await client.call("Input.dispatchKeyEvent", { type: "keyDown", ...parts });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: parts.key,
    code: parts.code,
    windowsVirtualKeyCode: parts.windowsVirtualKeyCode,
    nativeVirtualKeyCode: parts.nativeVirtualKeyCode,
    modifiers: 0,
  });
}

// Live Preview key shape from the cabinets e2e sendKey: focus the editor's
// contentDOM first (where trusted CDP key events land), then dispatch the
// real key with its code, virtual key, and text.
async function tapLiveKey(client, parts, sleep) {
  await client.evaluate(`(() => {
    const view = window.app?.workspace?.activeLeaf?.view || null;
    view?.editor?.cm?.contentDOM?.focus?.();
    return true;
  })()`).catch(() => false);
  await client.call("Input.dispatchKeyEvent", { type: "keyDown", ...parts });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: parts.key,
    code: parts.code,
    windowsVirtualKeyCode: parts.windowsVirtualKeyCode,
    nativeVirtualKeyCode: parts.nativeVirtualKeyCode,
    modifiers: 0,
  });
  await sleep(150);
}

const DASH_KEY = { key: "-", code: "Minus", windowsVirtualKeyCode: 189, nativeVirtualKeyCode: 189, text: "-", unmodifiedText: "-" };
const DIGIT_ONE_KEY = { key: "1", code: "Digit1", windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49, text: "1", unmodifiedText: "1" };
const ESCAPE_KEY = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };

function brief(value) {
  try {
    return String(JSON.stringify(value) ?? "").slice(0, 900);
  } catch (_) {
    try {
      return String(value).slice(0, 900);
    } catch (_) {
      return "";
    }
  }
}

async function runAcceptanceScenario({ client, record, report, vaultDir, beforeHashes, outDir, h }) {
  const theme = report.theme || "light";
  const assertCheck = (name, ok, detail) => {
    record(name, ok, detail);
    if (!ok) throw new Error(`${name}: ${detail}`);
  };
  const probe = () => client.evaluate(lib.trackOwnershipProbe());
  const shot = async (name) => {
    const file = path.join(outDir, `track-acceptance-${name}.png`);
    await h.capturePage(client, file);
    report.screenshots.push(file);
    return file;
  };
  // getMode() reports Live Preview as "source" with sourceMode false;
  // only Reading reports "preview".
  const modeMatches = (result, mode) => {
    if (!result) return false;
    if (mode === "preview") return result.mode === "preview";
    return result.mode === "source" && result.sourceMode === false;
  };
  const owned = async (pathValue, mode, label) => {
    const opened = await h.openNote(client, pathValue, mode);
    assertCheck(`${label}-open`, opened?.ok === true, brief(opened));
    let value = null;
    try {
      value = await h.waitFor(
        client,
        lib.trackOwnershipProbe(),
        (result) => result?.path === pathValue && modeMatches(result, mode) && lib.assertOwnedHeaderProbe(result).ok,
        label,
        30_000,
      );
    } catch (_) {
      const last = await probe().catch((error) => ({ error: String(error?.message || error) }));
      assertCheck(label, false, `${(lib.assertOwnedHeaderProbe(last) || {}).reason || "wrong path or mode"}; ${brief(last)}`);
    }
    report.probes[label] = value;
    assertCheck(label, true, `${pathValue} ${mode}: one card, stored header absorbed`);
    return value;
  };

  // Both themes run the same representative set: long title, 88 records,
  // emoji-less, 16 choices, a sparse empty choice, and the classic empty.
  const pages = [SAGA, LEDGER, SUBS, PALETTE, PALETTE_EMPTY, EMPTY, NESTED_ROOT, NESTED_DEEP, NESTED_EMPTY];
  for (const page of pages) {
    const stem = path.basename(page, ".md");
    await owned(page, "live", `acceptance-${stem}-live-${theme}`);
    await shot(`${stem}-live-${theme}`);
    await owned(page, "preview", `acceptance-${stem}-reading-${theme}`);
    await shot(`${stem}-reading-${theme}`);
  }

  // The 16-choice field reads its ring position on the rail.
  await h.openNote(client, PALETTE, "live");
  const rail = await h.waitFor(
    client,
    RAIL_PROBE,
    (value) => value?.path === PALETTE && /of 16/.test(value?.railAria || ""),
    `acceptance-rail-16-${theme}`,
    30_000,
  ).catch(async () => client.evaluate(RAIL_PROBE).catch(() => ({})));
  report.probes[`acceptance-rail-16-${theme}`] = rail;
  assertCheck(`acceptance-rail-16-${theme}`, /of 16/.test(rail?.railAria || ""), `rail=${brief(rail)}`);

  // The emoji-less label falls back to the divider species icon, never a
  // music glyph: the tile keeps form=divider with an icon glyph.
  await h.openNote(client, SUBS, "live");
  const tile = await h.waitFor(
    client,
    TILE_PROBE,
    (value) => value?.path === SUBS && value?.form === "divider",
    `acceptance-tile-${theme}`,
    30_000,
  ).catch(async () => client.evaluate(TILE_PROBE).catch(() => ({})));
  report.probes[`acceptance-tile-${theme}`] = tile;
  assertCheck(
    `acceptance-emoji-less-tile-${theme}`,
    tile?.form === "divider" && tile?.glyph === "icon",
    `tile=${brief(tile)}`,
  );

  // Nested Track Card outline: the crumb chain, depth tab, parent arm, and
  // current branch disclosure all follow the generated ancestor path.
  await owned(NESTED_DEEP, "preview", `acceptance-subtrack-open-${theme}`);
  const tracksOpen = await client.evaluate(`(() => {
    const panel = document.querySelector('.bob-track-card [data-cabinet-kind="tracks"]');
    const button = panel?.querySelector('button[aria-expanded]') || null;
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`).catch(() => false);
  assertCheck(`acceptance-subtrack-tracks-cabinet-${theme}`, tracksOpen === true, "Tracks cabinet exists and opened");
  const nested = await h.waitFor(client, `(() => {
    const card = document.querySelector(".bob-track-card");
    const tile = card?.querySelector(".bob-property-card-tile") || null;
    const parent = card?.querySelector('.bob-track-card-rail a[data-rail="parent"]') || null;
    const tree = card?.querySelector(".bob-cabinet-tracks-choice-tree") || null;
    const branches = Array.from(tree?.querySelectorAll("details.bob-cabinet-tracks-branch") || []).map((details) => ({
      choice: details.closest("li")?.getAttribute("data-choice") || "",
      open: Boolean(details.open),
    }));
    return {
      depth: card?.getAttribute("data-track-depth") || "",
      tileDepth: tile?.getAttribute("data-track-depth") || "",
      tileOffset: tile ? getComputedStyle(tile, "::before").transform : "",
      dek: card?.querySelector(".bob-track-card-dek")?.textContent?.trim() || "",
      crumbs: Array.from(card?.querySelectorAll(".bob-property-card-kicker a") || []).map((link) => ({
        text: (link.textContent || "").trim(),
        target: link.getAttribute("data-href") || link.getAttribute("href") || "",
      })),
      parent: parent ? { target: parent.getAttribute("data-href") || "", aria: parent.getAttribute("aria-label") || "" } : null,
      prev: Boolean(card?.querySelector('.bob-track-card-rail a[data-rail="prev"]')),
      next: Boolean(card?.querySelector('.bob-track-card-rail a[data-rail="next"]')),
      current: tree?.querySelector('.bob-cabinet-tracks-tree-link[data-current="true"]')?.getAttribute("data-href") || "",
      branches,
    };
  })()`, (value) => value?.current === NESTED_DEEP && value?.branches?.some((branch) => branch.choice === "root" && branch.open)
    && value?.branches?.some((branch) => branch.choice === "branch" && branch.open), `acceptance-subtrack-tree-${theme}`, 30_000);
  report.probes[`acceptance-subtrack-tree-${theme}`] = nested;
  const crumbTargets = (nested?.crumbs || []).map((crumb) => crumb.target.replace(/\.md$/i, ""));
  assertCheck(
    `acceptance-subtrack-crumbs-${theme}`,
    crumbTargets.includes("nested/tracks/section/root")
      && crumbTargets.includes("nested/tracks/section/root/branch"),
    `crumbs=${brief(nested?.crumbs)}`,
  );
  assertCheck(
    `acceptance-subtrack-parent-singleton-${theme}`,
    nested?.depth === "2" && nested?.tileDepth === "2"
      && nested?.parent?.target === "nested/tracks/section/root/branch"
      && /parent track/i.test(nested?.parent?.aria || "")
      && nested?.prev === false && nested?.next === false,
    `parent=${brief(nested?.parent)} depth=${nested?.depth} ring=${brief([nested?.prev, nested?.next])}`,
  );
  assertCheck(`acceptance-subtrack-dek-${theme}`, /here · in subtracks/.test(nested?.dek || ""), `dek=${nested?.dek || ""}`);

  // The parent page's Outline cabinet mirrors the source chapter tree: one
  // flat list where rows jump to section headings at H2 and H3 while own
  // records stay at root depth.
  await owned(NESTED_ROOT, "preview", `acceptance-chapter-open-${theme}`);
  const outlineOpen = await client.evaluate(`(() => {
    const panel = document.querySelector('.bob-track-card [data-cabinet-kind="outline"]');
    const button = panel?.querySelector('button[aria-expanded]') || null;
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`).catch(() => false);
  assertCheck(`acceptance-chapter-outline-cabinet-${theme}`, outlineOpen === true, "Outline cabinet exists and opened");
  const outline = await h.waitFor(client, `(() => {
    const card = document.querySelector(".bob-track-card");
    const list = card?.querySelector(".bob-track-outline-list") || null;
    const rows = Array.from(list?.querySelectorAll(".bob-track-outline-row") || []).map((row) => ({
      tag: row.tagName || "",
      role: row.getAttribute("role") || "",
      text: row.querySelector(".bob-track-outline-title")?.textContent?.trim() || "",
      lede: row.querySelector(".bob-track-outline-summary")?.textContent?.trim() || "",
      measure: row.querySelector(".bob-track-outline-measure")?.textContent?.trim() || "",
      kind: row.getAttribute("data-kind") || "",
      level: row.getAttribute("data-heading-level") || "",
      depth: row.getAttribute("data-depth") || "",
    }));
    return { rows, groups: Array.from(list?.querySelectorAll(".bob-track-outline-children") || []).length };
  })()`, (value) => value?.rows?.some((row) => row.kind === "section" && row.level === "2")
    && value?.rows?.some((row) => row.kind === "section" && row.level === "3")
    && value?.rows?.some((row) => row.text === "Root record" && row.level === "2"), `acceptance-chapter-record-tree-${theme}`, 30_000);
  report.probes[`acceptance-chapter-record-tree-${theme}`] = outline;
  assertCheck(`acceptance-chapter-outline-flat-${theme}`,
    outline?.groups === 0 && outline?.rows?.length > 0
      && outline?.rows?.every((row) => row.tag === "A" && row.role === "link")
      && outline?.rows?.some((row) => row.kind === "section" && row.depth === "2"),
    `outline=${brief(outline)}`);
  assertCheck(`acceptance-chapter-section-lede-${theme}`,
    outline?.rows?.some((row) => row.kind === "section" && /nested leaf|mid-level chapter|spine of the book/i.test(row.lede || "")),
    `outline=${brief(outline)}`);

  // Track Outline dash pick in Live Preview (the recording's mode): `--`
  // opens the Outline cabinet and `-1` closes it again, through the same
  // provider control a header click uses. `-` arms only in Vim Normal mode,
  // so turn Vim on for this probe the way the ownership suite does.
  await owned(NESTED_ROOT, "live", `acceptance-dash-pick-open-${theme}`);
  const dashVimPrior = await client.evaluate(`(() => {
    try { return window.app?.vault?.getConfig("vimMode") === true; } catch (_) { return false; }
  })()`).catch(() => false);
  try {
    await client.evaluate(`window.app?.vault?.setConfig("vimMode", true)`);
    await client.evaluate(`(async () => {
      for (let i = 0; i < 40 && !window.CodeMirrorAdapter?.Vim; i += 1) await new Promise((r) => setTimeout(r, 100));
      return Boolean(window.CodeMirrorAdapter?.Vim);
    })()`);
    // Start from a closed Outline, as a header click would leave it.
    await client.evaluate(`(() => {
      const panel = document.querySelector('.bob-track-card [data-cabinet-kind="outline"]');
      const button = panel?.querySelector('button[aria-expanded]');
      if (button?.getAttribute("aria-expanded") === "true") button.click();
      return Boolean(panel);
    })()`).catch(() => false);
    await tapLiveKey(client, ESCAPE_KEY, h.sleep);
    await tapLiveKey(client, DASH_KEY, h.sleep);
    await tapLiveKey(client, DASH_KEY, h.sleep);
    const dashOpen = await h.waitFor(client, CABINET_STATE_PROBE,
      (value) => (value || []).some((row) => row.kind === "outline" && row.expanded === "true" && row.open === "true"),
      `acceptance-dash-pick-opens-outline-${theme}`, 30_000)
      .catch(async () => client.evaluate(CABINET_STATE_PROBE).catch(() => []));
    report.probes[`acceptance-dash-pick-opens-outline-${theme}`] = dashOpen;
    const dashOutline = (Array.isArray(dashOpen) ? dashOpen : []).find((row) => row.kind === "outline") || {};
    const dashTracks = (Array.isArray(dashOpen) ? dashOpen : []).find((row) => row.kind === "tracks") || {};
    assertCheck(`acceptance-dash-pick-opens-outline-${theme}`,
      dashOutline.expanded === "true" && dashOutline.open === "true" && dashTracks.expanded !== "true",
      `outline=${brief(dashOutline)} tracks=${brief(dashTracks)}`);
    // Let the ladder's 1000 ms settle overlay clear so it cannot steer `-1`.
    await h.sleep(1_100);
    await tapLiveKey(client, ESCAPE_KEY, h.sleep);
    await tapLiveKey(client, DASH_KEY, h.sleep);
    await tapLiveKey(client, DIGIT_ONE_KEY, h.sleep);
    const dashClosed = await h.waitFor(client, CABINET_STATE_PROBE,
      (value) => (value || []).some((row) => row.kind === "outline" && row.expanded === "false" && row.open === "false"),
      `acceptance-dash-one-toggles-outline-${theme}`, 30_000)
      .catch(async () => client.evaluate(CABINET_STATE_PROBE).catch(() => []));
    report.probes[`acceptance-dash-one-toggles-outline-${theme}`] = dashClosed;
    const dashOutlineAfter = (Array.isArray(dashClosed) ? dashClosed : []).find((row) => row.kind === "outline") || {};
    assertCheck(`acceptance-dash-one-toggles-outline-${theme}`,
      dashOutlineAfter.expanded === "false" && dashOutlineAfter.open === "false",
      `outline=${brief(dashOutlineAfter)}`);
  } finally {
    await client.evaluate(`window.app?.vault?.setConfig("vimMode", ${JSON.stringify(dashVimPrior === true)})`).catch(() => false);
  }

  const LIKED = "eat/tracks/status/liked.md";
  await owned(LIKED, "preview", `acceptance-liked-described-${theme}`);
  await owned(LIKED, "live", `acceptance-numbered-live-${theme}`);
  const numbered = await client.evaluate(`(async () => {
    const app = window.app;
    const plugin = app?.plugins?.plugins?.["bob-ledger-tools"];
    const view = app?.workspace?.activeLeaf?.view || null;
    const path = ${JSON.stringify(LIKED)};
    const cache = view?.file ? app.metadataCache.getFileCache(view.file) : null;
    const heading = (cache?.headings || []).find((item) => item.level === 2 && /^\\d{1,3}\\. A One$/.test(item.heading || ""));
    if (!plugin || !view?.editor || !heading) return {
      ok: false,
      reason: "numbered record heading unavailable",
      diag: {
        hasPlugin: Boolean(plugin),
        hasEditor: Boolean(view?.editor),
        mode: typeof view?.getMode === "function" ? view.getMode() : null,
        sourceMode: view?.sourceMode === true,
        path: view?.file?.path || null,
        cacheNull: cache == null,
        headings: (cache?.headings || []).map((item) => ({ level: item.level, heading: item.heading })),
      },
    };
    view.editor.setCursor({ line: heading.position.start.line, ch: 3 });
    await new Promise((resolve) => setTimeout(resolve, 80));
    let cursor = null;
    try { cursor = view.editor.getCursor?.() || null; } catch (_) {}
    let offset = null;
    try {
      const cm = view.editor.cm;
      if (cm?.state?.doc?.line) offset = cm.state.doc.line(heading.position.start.line + 1).from + 3;
    } catch (_) {}
    const notice = plugin.trackCardShowEditNotice({ path, position: offset, view: view.editor.cm });
    const guardLabels = Array.from(notice?.noticeEl?.querySelectorAll?.("button") || []).map((button) => button.textContent.trim());
    notice?.hide?.();
    const workspace = app.workspace;
    const originalOpenLinkText = workspace.openLinkText.bind(workspace);
    let opened = null;
    workspace.openLinkText = async (...args) => {
      opened = args;
      return originalOpenLinkText(...args);
    };
    try {
      await plugin.trackCardOpenRecordAtCursor(view.editor, view, {});
    } finally {
      workspace.openLinkText = originalOpenLinkText;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    return {
      ok: true,
      heading: heading.heading,
      cursor,
      offset,
      guardLabels,
      target: opened?.[0] || "",
      source: opened?.[1] || "",
      openedPath: app.workspace.activeLeaf?.view?.file?.path || "",
    };
  })()`).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
  report.probes[`acceptance-numbered-record-${theme}`] = numbered;
  assertCheck(`acceptance-numbered-edit-guard-label-${theme}`,
    numbered?.guardLabels?.[0] === "Open A One",
    `heading=${numbered?.heading || ""} labels=${brief(numbered?.guardLabels)} diag=${brief(numbered?.diag)} reason=${numbered?.reason || ""}`);
  assertCheck(`acceptance-numbered-open-record-${theme}`,
    numbered?.target === "eat/a-one#A One" && numbered?.source === LIKED
      && numbered?.openedPath === "eat/a-one.md",
    `target=${numbered?.target || ""} opened=${numbered?.openedPath || ""}`);
  await owned(LIKED, "preview", `acceptance-numbered-return-${theme}`);
  const likedHead = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    const subtitle = card?.querySelector(".bob-property-card-subtitle");
    return {
      subtitle: subtitle?.textContent?.trim() || "",
      title: subtitle?.getAttribute("title") || "",
      ghost: Boolean(card?.querySelector(".bob-track-card-add-description")),
    };
  })()`).catch(() => null);
  report.probes[`acceptance-liked-description-${theme}`] = likedHead;
  assertCheck(
    `acceptance-liked-subtitle-${theme}`,
    /Places I want to go back to/.test(likedHead?.subtitle || ""),
    `head=${brief(likedHead)}`,
  );
  assertCheck(`acceptance-liked-no-ghost-${theme}`, likedHead?.ghost === false, `head=${brief(likedHead)}`);

  // The chapter scroll check needs the chapter page: the numbered-edit guard
  // above leaves the flat liked track open, which has no sections.
  await owned(NESTED_ROOT, "preview", `acceptance-chapter-scroll-open-${theme}`);
  await client.evaluate(`(() => {
    const panel = document.querySelector('.bob-track-card [data-cabinet-kind="outline"]');
    const button = panel?.querySelector('button[aria-expanded]');
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`).catch(() => false);
  await h.waitFor(client,
    `(() => document.querySelectorAll(".bob-track-outline-row[data-kind=section]").length)()`,
    (count) => count >= 2, `acceptance-chapter-scroll-rows-${theme}`, 30_000);
  const scrollTargets = await client.evaluate(`(() => {
    window.__bobTrackOutlineTargets = [];
    for (const heading of document.querySelectorAll("h2, h3, h4, h5, h6")) {
      heading.scrollIntoView = () => window.__bobTrackOutlineTargets.push(String(heading.tagName) + ":" + String(heading.textContent || "").trim());
    }
    const sections = Array.from(document.querySelectorAll(".bob-track-outline-row[data-kind=section]"));
    const h2 = sections.find((row) => row.getAttribute("data-heading-level") === "2");
    const h3 = sections.find((row) => row.getAttribute("data-heading-level") === "3");
    h2?.click?.();
    h3?.click?.();
    return window.__bobTrackOutlineTargets;
  })()`).catch(() => []);
  report.probes[`acceptance-chapter-scroll-${theme}`] = scrollTargets;
  assertCheck(`acceptance-chapter-scroll-h2-h3-${theme}`,
    Array.isArray(scrollTargets) && /^H2:/.test(scrollTargets[0] || "") && /^H3:/.test(scrollTargets[1] || "")
      && scrollTargets[0].includes("📘 Branch chapter") && scrollTargets[1].includes("🧭 Deep section"),
    `targets=${brief(scrollTargets)}`);

  await owned(NESTED_EMPTY, "preview", `acceptance-empty-subtrack-open-${theme}`);
  const emptySubtrack = await client.evaluate(`(() => {
    const card = document.querySelector(".bob-track-card");
    return {
      depth: card?.getAttribute("data-track-depth") || "",
      dek: card?.querySelector(".bob-track-card-dek")?.textContent?.trim() || "",
      outline: Boolean(card?.querySelector('[data-cabinet-kind="outline"]')),
    };
  })()`).catch(() => ({}));
  report.probes[`acceptance-empty-subtrack-${theme}`] = emptySubtrack;
  assertCheck(`acceptance-empty-subtrack-stub-${theme}`,
    emptySubtrack.depth === "2" && /No chapters in this section yet/.test(emptySubtrack.dek) && !emptySubtrack.outline,
    `empty=${brief(emptySubtrack)}`);

  // Narrow pane: the long-title page must not scroll horizontally. Collapse
  // the sidebars first like the floor suite: otherwise the explorer squeezes
  // the editor to zero and CodeMirror renders no lines at all.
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
    return { ok: true, state };
  })()`);
  assertCheck(`acceptance-sidebar-collapse-${theme}`, sidebarState?.ok === true, brief(sidebarState));
  await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.sleep(400);
  await owned(SAGA, "live", `acceptance-narrow-${theme}`);
  const narrow = await client.evaluate(RAIL_PROBE).catch(() => ({}));
  report.probes[`acceptance-narrow-${theme}`] = narrow;
  assertCheck(
    `acceptance-narrow-no-overflow-${theme}`,
    (narrow?.cardScrollWidth || 0) <= (narrow?.cardClientWidth || 0) && (narrow?.docScrollWidth || 0) <= (narrow?.innerWidth || 0) + 1,
    `width=${brief([narrow?.cardClientWidth, narrow?.cardScrollWidth, narrow?.innerWidth, narrow?.docScrollWidth])}`,
  );
  await shot(`narrow-${theme}`);

  // 200% zoom: halve the layout viewport at 2x density, like Electron's
  // zoom factor 2 at a 1280 window. The long-title page still fits.
  await client.call("Emulation.setDeviceMetricsOverride", { width: 640, height: 800, deviceScaleFactor: 2, mobile: false });
  await h.sleep(400);
  await owned(SAGA, "live", `acceptance-zoom200-${theme}`);
  const zoomed = await client.evaluate(RAIL_PROBE).catch(() => ({}));
  report.probes[`acceptance-zoom200-${theme}`] = zoomed;
  assertCheck(
    `acceptance-zoom200-no-overflow-${theme}`,
    (zoomed?.cardScrollWidth || 0) <= (zoomed?.cardClientWidth || 0) && (zoomed?.docScrollWidth || 0) <= (zoomed?.innerWidth || 0) + 1,
    `width=${brief([zoomed?.cardClientWidth, zoomed?.cardScrollWidth, zoomed?.innerWidth, zoomed?.docScrollWidth])}`,
  );
  await shot(`zoom200-${theme}`);
  await client.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.sleep(300);
  await client.evaluate(`(() => {
    const workspace = window.app?.workspace;
    if (!workspace?.leftSplit || !workspace?.rightSplit) return false;
    workspace.leftSplit.expand?.();
    workspace.rightSplit.expand?.();
    return true;
  })()`).catch(() => false);
  await h.sleep(300);

  // Keyboard-only: Tab from the open page must reach a card control, and
  // Enter must toggle the cabinet under it. No pointer involved. Reading
  // mode keeps Tab out of the Live Preview editor, which traps Tab as an
  // indent key by Obsidian design; the card's Live Preview keys (]n, ]N,
  // -, =) ride real key events already proven in the ownership suite. The
  // empty track keeps the focus cycle short enough that a full Tab wrap fits.
  await owned(EMPTY, "preview", `acceptance-keyboard-open-${theme}`);
  let focus = await client.evaluate(KEYBOARD_PROBE).catch(() => ({}));
  let tabs = 0;
  while ((!focus?.inCard || !focus?.cabinetKind) && tabs < 80) {
    await tapKey(client, TAB_KEY);
    await h.sleep(60);
    tabs += 1;
    focus = await client.evaluate(KEYBOARD_PROBE).catch(() => ({}));
  }
  report.probes[`acceptance-keyboard-focus-${theme}`] = { ...focus, tabs };
  assertCheck(
    `acceptance-keyboard-focus-${theme}`,
    focus?.inCard === true && focus?.cabinetKind !== "",
    `tabs=${tabs} focus=${brief(focus)}`,
  );
  const expandedBefore = focus?.cabinetExpanded || "";
  await tapKey(client, ENTER_KEY);
  await h.sleep(500);
  const toggledState = await client.evaluate(`(() => {
    const active = document.activeElement || null;
    const header = active?.closest?.("button[aria-expanded]") || null;
    const panel = header?.closest?.("[data-cabinet-kind]") || null;
    return {
      sameFocus: !!header,
      kind: panel?.getAttribute?.("data-cabinet-kind") || "",
      headerExpanded: header?.getAttribute?.("aria-expanded") || "",
      drawerOpen: panel?.querySelector?.(".bob-cabinet-drawer")?.getAttribute?.("data-open") || "",
      panelButtons: Array.from(panel?.querySelectorAll?.("button[aria-expanded]") || []).map((node) => ({
        text: (node.textContent || "").trim().slice(0, 40),
        expanded: node.getAttribute("aria-expanded"),
        focused: node === active,
      })),
    };
  })()`).catch((error) => ({ error: String(error?.message || error) }));
  report.probes[`acceptance-keyboard-toggle-${theme}`] = toggledState;
  const toggled = toggledState?.sameFocus === true
    && toggledState?.kind === focus?.cabinetKind
    && toggledState?.headerExpanded !== expandedBefore
    && toggledState?.drawerOpen === toggledState?.headerExpanded;
  assertCheck(
    `acceptance-keyboard-toggle-${theme}`,
    toggled === true,
    `cabinet=${focus?.cabinetKind} header ${expandedBefore}->${toggledState?.headerExpanded} drawer=${toggledState?.drawerOpen} ${brief(toggledState?.panelButtons)}`,
  );

  // Passive viewing across the matrix leaves the vault untouched.
  const afterHashes = h.hashNotes(vaultDir);
  const changed = Object.keys(beforeHashes).filter((key) => beforeHashes[key] !== afterHashes[key]);
  const added = Object.keys(afterHashes).filter((key) => !(key in beforeHashes));
  assertCheck(
    `acceptance-vault-unchanged-${theme}`,
    changed.length === 0 && added.length === 0,
    changed.length || added.length ? `changed=${changed.concat(added).join(",")}` : `${Object.keys(beforeHashes).length} files identical`,
  );
}

module.exports = { runAcceptanceScenario };
