#!/usr/bin/env node
// Real-Obsidian visual acceptance for numbered Track Card headings. The
// Track UI runner owns the isolated vault and Obsidian process; this module
// checks the rendered surfaces and saves fresh screenshots.
"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const CHAPTER = "nested/tracks/section/root.md";
const LEAF = "ledger/tracks/status/cleared.md";

const LOOK_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const root = view?.containerEl || document;
  const tokens = Array.from(root.querySelectorAll(".bob-track-secno"));
  const paneOf = (node) => node?.closest?.(".markdown-preview-view, .markdown-source-view, .cm-scroller, .cm-editor") || null;
  const measurable = (node) => {
    const rect = node?.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  };
  const visible = tokens.filter((node) => measurable(node) && measurable(paneOf(node)));
  const pool = visible.length ? visible : tokens.filter((node) => measurable(node));
  const wanted = (pool.length ? pool : tokens).find((node) => (node.textContent || "").trim() === "88.")
    || (pool.length ? pool : tokens).find((node) => (node.textContent || "").trim() === "1.")
    || (pool.length ? pool : tokens)[0] || null;
  const heading = wanted?.closest?.("h1, h2, h3, h4, h5, h6, .cm-line") || null;
  const style = wanted ? getComputedStyle(wanted) : null;
  const headingStyle = heading ? getComputedStyle(heading) : null;
  const paneCandidates = [
    paneOf(wanted),
    root.querySelector?.(".markdown-source-view.is-live-preview"),
    root.querySelector?.(".markdown-preview-view"),
    root.querySelector?.(".markdown-source-view"),
    root.querySelector?.(".cm-scroller"),
  ].filter(Boolean);
  const pane = paneCandidates.find((node) => measurable(node)) || paneCandidates[0] || null;
  const paneRect = pane?.getBoundingClientRect?.() || null;
  const tokenRect = wanted?.getBoundingClientRect?.() || null;
  const headingRect = heading?.getBoundingClientRect?.() || null;
  const reference = document.createElement("span");
  reference.style.cssText = "color:var(--text-muted);font-weight:var(--font-normal);font-variant-numeric:tabular-nums;position:absolute;visibility:hidden";
  document.body.appendChild(reference);
  const referenceStyle = getComputedStyle(reference);
  const expected = { color: referenceStyle.color, weight: referenceStyle.fontWeight, numeric: referenceStyle.fontVariantNumeric };
  reference.remove();
  return {
    path: view?.file?.path || "",
    mode: typeof view?.getMode === "function" ? view.getMode() : "",
    sourceMode: view?.sourceMode === true,
    count: tokens.length,
    numbers: tokens.map((node) => (node.textContent || "").trim()).slice(0, 8),
    token: wanted ? (wanted.textContent || "").trim() : "",
    color: style?.color || "",
    weight: style?.fontWeight || "",
    numeric: style?.fontVariantNumeric || "",
    expected,
    position: style?.position || "",
    tokenRect: tokenRect && { left: tokenRect.left, right: tokenRect.right, width: tokenRect.width },
    headingRect: headingRect && { left: headingRect.left, right: headingRect.right },
    paneRect: paneRect && { left: paneRect.left, right: paneRect.right },
    headingWeight: headingStyle?.fontWeight || "",
    html: wanted?.outerHTML || "",
  };
})()`;

const SETTLE_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const root = view?.containerEl || document;
  return {
    path: view?.file?.path || "",
    mode: typeof view?.getMode === "function" ? view.getMode() : "",
    sourceMode: view?.sourceMode === true,
    count: root.querySelectorAll(".bob-track-secno").length,
  };
})()`;

const CABINET_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const root = view?.containerEl || document;
  const panel = root.querySelector('[data-cabinet-kind="outline"]');
  const list = panel?.querySelector(".bob-track-outline-list") || null;
  const rows = Array.from(list?.querySelectorAll(".bob-track-outline-row") || []);
  const numbers = Array.from(list?.querySelectorAll(".bob-track-outline-number[data-number]") || []);
  const item = numbers[0]?.closest(".bob-track-outline-row") || rows[0] || null;
  const title = item?.querySelector(".bob-track-outline-title") || null;
  const open = item?.querySelector(".bob-track-outline-open") || null;
  const measure = item?.querySelector(".bob-track-outline-measure") || null;
  const number = numbers[0] || null;
  const rowStyle = item ? getComputedStyle(item) : null;
  return {
    numbered: list?.classList?.contains("is-numbered") === true,
    count: numbers.length,
    rows: rows.length,
    number: number?.textContent?.trim() || "",
    title: title?.textContent?.trim() || "",
    titleHref: title?.closest?.("a")?.getAttribute?.("href") || "",
    measure: measure?.textContent?.trim() || "",
    notesMeasures: Array.from(list?.querySelectorAll(".bob-track-outline-measure") || [])
      .map((node) => (node.textContent || "").trim()).filter(Boolean),
    notesRows: rows.filter((row) => (row.querySelector(".bob-track-outline-title")?.textContent || "").trim() === "Notes").length,
    buttonCount: list?.querySelectorAll("button")?.length || 0,
    rowRole: item?.getAttribute?.("role") || "",
    rowBackground: rowStyle?.backgroundColor || "",
    aria: open?.getAttribute("aria-label") || "",
    href: open?.getAttribute("href") || "",
    numberColor: number ? getComputedStyle(number).color : "",
    numberVariant: number ? getComputedStyle(number).fontVariantNumeric : "",
    overflow: list ? (list.scrollWidth - list.clientWidth) : 0,
  };
})()`;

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

async function runTrackCardLookScenario({ client, record, report, outDir, h, expectedChapterTokens = 0, expectedChapterHeadings = 0 }) {
  const theme = report.theme || "light";
  const chapterTokens = Number(expectedChapterTokens) > 0 ? Number(expectedChapterTokens) : 1;
  const chapterHeadings = Number(expectedChapterHeadings) > 0 ? Number(expectedChapterHeadings) : 1;
  const assertCheck = (name, ok, detail) => {
    record(name, ok, detail);
    if (!ok) throw new Error(`${name}: ${detail}`);
  };
  const shot = async (name) => {
    const file = path.join(outDir, `track-card-look-${theme}-${name}.png`);
    await h.capturePage(client, file);
    report.screenshots.push(file);
  };
  const scrollPreview = async (toBottom) => {
    await client.evaluate(`(() => {
      const view = window.app?.workspace?.activeLeaf?.view || null;
      const scroller = view?.previewMode?.containerEl?.querySelector?.(".markdown-preview-view")
        || view?.containerEl?.querySelector?.(".markdown-preview-view") || null;
      if (scroller) scroller.scrollTop = ${toBottom ? "scroller.scrollHeight" : "0"};
      return Boolean(scroller);
    })()`).catch(() => false);
  };
  const settle = async (file, mode, name, minCount = 1, stable = 8) => {
    const expectedMode = mode === "preview" ? "preview" : "source";
    // Below-fold sections only render once visible: sweep the preview to
    // the bottom, wait for the full token set there, then return to the
    // top for probes and screenshots. Numbered parent pages now carry more
    // tokens (own records plus sections), and a narrow pane unloads
    // off-screen spans after the sweep, so the top settle only requires a
    // stable visible set.
    if (mode === "preview") {
      await scrollPreview(true);
      await h.sleep(800);
      await h.waitFor(client, SETTLE_PROBE, (value) => (
        value?.path === file && value.mode === expectedMode && (value.count || 0) >= minCount
      ), `${name}-bottom`, 20_000);
      await scrollPreview(false);
    }
    // Wait for a settled token set, not the first wrapped heading:
    // an emulated viewport change re-renders the current page, and opening
    // the next page mid-render overlaps stale plus fresh spans. The count
    // must hold steady across polls, not merely reach the bar once. The
    // settle probe is read-only on purpose: the full probe writes a
    // reference node and forces layout, which starves the render it polls.
    // Live Editor decorations churn with the viewport, so live settles on
    // a shorter window than Reading.
    const history = [];
    const topMin = mode === "preview" ? 1 : minCount;
    try {
      await h.waitFor(client, SETTLE_PROBE, (value) => {
        if (value?.path !== file || value.mode !== expectedMode
          || (mode === "live" && value.sourceMode !== false)) { history.length = 0; return false; }
        history.push(value.count);
        if (history.length > stable) history.shift();
        return history.length === stable && history.every((count) => count === history[0]) && history[0] >= topMin;
      }, name, 20_000);
    } catch (error) {
      const snapshot = await client.evaluate(`(async () => {
        const app = window.app;
        const plugin = app?.plugins?.plugins?.["bob-ledger-tools"];
        const view = app?.workspace?.activeLeaf?.view || null;
        const root = view?.containerEl || document;
        const target = window.app?.vault?.getAbstractFileByPath?.(${JSON.stringify(file)});
        const cache = target ? window.app?.metadataCache?.getFileCache?.(target) : null;
        let fileBytes = -1;
        try {
          const text = target ? await window.app.vault.read(target) : "";
          fileBytes = String(text || "").length;
        } catch (_) {}
        let cachedBytes = -1;
        try {
          const text = plugin?.trackCardSourceCache?.get?.(${JSON.stringify(file)});
          cachedBytes = typeof text === "string" ? text.length : -1;
        } catch (_) {}
        return {
          cacheHeadings: (cache?.headings || []).length,
          cacheLinks: (cache?.links || []).length,
          fileBytes,
          sourceCacheBytes: cachedBytes,
          domH2: root.querySelectorAll("h1, h2, h3, h4, h5, h6").length,
        };
      })()`).catch((snapshotError) => ({ snapshotError: String(snapshotError?.message || snapshotError) }));
      report.probes[`${name}-snapshot`] = { history: history.slice(-12), snapshot };
      throw error;
    }
    const probe = await client.evaluate(LOOK_PROBE).catch((error) => ({ probeError: String(error?.message || error) }));
    report.probes[name] = probe;
    return probe;
  };
  const open = async (file, mode, name, minCount = 1, minHeadings = 1, stable = 8) => {
    // The wrap classifier reads the metadata cache, which indexes
    // asynchronously on a fresh vault: opening before the cache carries
    // every heading wraps only the indexed prefix, permanently for this
    // render. Gate the open on the cache, not the clock.
    await h.waitFor(client, `(() => {
      const target = window.app?.vault?.getAbstractFileByPath?.(${JSON.stringify(file)});
      const cache = target ? window.app?.metadataCache?.getFileCache?.(target) : null;
      return { headings: (cache?.headings || []).length };
    })()`, (value) => (value?.headings || 0) >= minHeadings, `${name}-cache`, 30_000);
    // One fresh render usually settles once every input is warm; a render
    // that stalls mid-pipeline (its post-processors never re-run) stays
    // short forever, so retry the open itself a bounded number of times
    // rather than waiting longer on a dead render. Every attempt asserts
    // the full bar, so a persistent product stall still fails loudly.
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const result = await h.openNote(client, file, mode);
      assertCheck(`${name}-open`, result?.ok === true, brief(result));
      const attemptName = attempt === 1 ? name : `${name}-retry${attempt}`;
      try {
        const probe = await settle(file, mode, attemptName, minCount, stable);
        // Reading already proved the full token set at the bottom of the
        // sweep; the probe here is the visible top of the pane.
        const visibleMin = mode === "preview" ? 1 : minCount;
        assertCheck(`${name}-tokens`, probe.count >= visibleMin, brief(probe));
        return probe;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  };
  const checkTokenStyles = (name, probe) => {
    const weight = Number(probe.weight);
    const headingWeight = Number(probe.headingWeight);
    assertCheck(`${name}-muted-tabular-normal`, probe.color === probe.expected.color
      && probe.weight === probe.expected.weight
      && probe.numeric.includes("tabular-nums")
      && (!Number.isFinite(headingWeight) || !Number.isFinite(weight) || weight <= headingWeight), brief(probe));
  };
  const checkHanging = (name, probe, shouldHang) => {
    const token = probe.tokenRect;
    const heading = probe.headingRect;
    const pane = probe.paneRect;
    const geometry = Boolean(token && heading && pane
      && token.left >= pane.left - 1 && token.right <= pane.right + 1);
    assertCheck(name, geometry && (shouldHang
      ? probe.position === "absolute" && token.right < heading.left
      : probe.position === "static"), brief(probe));
  };

  // Collapse first, on the fresh workspace: every preview step then runs
  // without a live-to-preview mode switch under the emulated narrow
  // viewport, which stalls the preview render on athena. Live Preview runs
  // after print, and the unload check re-opens the leaf at full width.
  await client.evaluate(`(() => {
    try {
      window.app?.workspace?.leftSplit?.collapse?.();
      window.app?.workspace?.rightSplit?.collapse?.();
    } catch (_) {}
    return Boolean(window.app?.workspace?.leftSplit) || Boolean(window.app?.workspace?.rightSplit);
  })()`).catch(() => false);
  await h.sleep(400);
  await client.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const chapterReading = await open(CHAPTER, "preview", `look-chapter-reading-wide-${theme}`, chapterTokens, chapterHeadings);
  assertCheck(`look-chapter-has-section-and-record-${theme}`,
    chapterReading.numbers.some((number) => number.includes(".")) && chapterReading.count >= 2,
    brief(chapterReading));
  checkTokenStyles(`look-reading-style-${theme}`, chapterReading);
  checkHanging(`look-reading-hangs-wide-${theme}`, chapterReading, true);
  await shot("chapter-reading-wide");

  const cabinetOpen = await client.evaluate(`(() => {
    const panel = document.querySelector('[data-cabinet-kind="outline"]');
    const button = panel?.querySelector("button[aria-expanded]");
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`);
  assertCheck(`look-outline-cabinet-present-${theme}`, cabinetOpen === true, String(cabinetOpen));
  const cabinet = await h.waitFor(client, CABINET_PROBE, (value) => value?.numbered && value.count > 0,
    `look-outline-cabinet-${theme}`, 10_000);
  report.probes[`look-outline-cabinet-${theme}`] = cabinet;
  assertCheck(`look-outline-cabinet-de-numbers-labels-${theme}`,
    cabinet.number && cabinet.title && !cabinet.title.startsWith(cabinet.number)
      && cabinet.rowRole === "link" && !cabinet.titleHref
      && cabinet.aria.includes(cabinet.title)
      && cabinet.href && cabinet.numberVariant.includes("tabular-nums"), brief(cabinet));
  assertCheck(`look-outline-cabinet-prose-family-${theme}`,
    cabinet.notesRows === 0 && cabinet.buttonCount === 0
      && cabinet.rowBackground === "rgba(0, 0, 0, 0)" && cabinet.overflow <= 1, brief(cabinet));
  await shot("chapter-outline-open");

  const leafReading = await open(LEAF, "preview", `look-leaf-reading-wide-${theme}`, 1, 1);
  assertCheck(`look-leaf-has-records-${theme}`, leafReading.count >= 1, brief(leafReading));
  const leafCabinetOpen = await client.evaluate(`(() => {
    const panel = document.querySelector('[data-cabinet-kind="outline"]');
    const button = panel?.querySelector("button[aria-expanded]");
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`);
  assertCheck(`look-leaf-outline-present-${theme}`, leafCabinetOpen === true, String(leafCabinetOpen));
  const leafCabinet = await h.waitFor(client, CABINET_PROBE, (value) => (value?.rows || 0) > 0,
    `look-leaf-outline-${theme}`, 10_000);
  report.probes[`look-leaf-outline-${theme}`] = leafCabinet;
  assertCheck(`look-leaf-outline-notes-measure-${theme}`,
    leafCabinet.notesRows === 0 && leafCabinet.buttonCount === 0
      && leafCabinet.rowBackground === "rgba(0, 0, 0, 0)"
      && leafCabinet.notesMeasures.some((text) => /2 notes/.test(text))
      && leafCabinet.overflow <= 1, brief(leafCabinet));
  await shot("leaf-outline-open");
  await open(CHAPTER, "preview", `look-chapter-restore-wide-${theme}`, chapterTokens, chapterHeadings);

  await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 820, deviceScaleFactor: 1, mobile: false });
  // Stay on the already-rendered chapter: a fresh open at this width never
  // accumulates every numbered heading, now that own records take tokens too.
  const narrow = await settle(CHAPTER, "preview", `look-chapter-settled-narrow-${theme}`, chapterTokens);
  assertCheck(`look-narrow-pane-measurable-${theme}`,
    narrow?.paneRect && (narrow.paneRect.right - narrow.paneRect.left) >= 300,
    brief(narrow?.paneRect));
  checkHanging(`look-reading-inline-narrow-${theme}`, narrow, false);
  await shot("chapter-reading-narrow");
  const narrowCabinet = await client.evaluate(CABINET_PROBE).catch(() => ({}));
  report.probes[`look-outline-narrow-${theme}`] = narrowCabinet;
  assertCheck(`look-outline-narrow-no-overflow-${theme}`,
    (narrowCabinet?.overflow || 0) <= 1, brief(narrowCabinet));

  // Zoom and print stay on the chapter page: opening a second file right
  // after an emulated viewport change overlaps the teardown render with the
  // fresh build and leaves duplicate rendered sections behind on athena.
  // Probe the widest three-part section token so this works with both the
  // installed and updated numbering rules.
  await client.call("Emulation.setDeviceMetricsOverride", { width: 640, height: 900, deviceScaleFactor: 2, mobile: false });
  const zoom = await settle(CHAPTER, "preview", `look-chapter-settled-zoom-${theme}`, chapterTokens);
  const zoomCabinet = await client.evaluate(CABINET_PROBE).catch(() => ({}));
  report.probes[`look-outline-zoom200-${theme}`] = zoomCabinet;
  assertCheck(`look-outline-zoom200-no-overflow-${theme}`,
    (zoomCabinet?.overflow || 0) <= 1, brief(zoomCabinet));
  const wideNumber = await client.evaluate(`(() => {
    const root = window.app?.workspace?.activeLeaf?.view?.containerEl || document;
    const token = Array.from(root.querySelectorAll(".bob-track-secno"))
      .map((node) => ({ node, text: (node.textContent || "").trim() }))
      .filter(({ text }) => /^\\d+\\.\\d+\\.\\d+$/.test(text))
      .sort((left, right) => right.text.length - left.text.length)[0];
    if (!token) return null;
    const rect = token.node.getBoundingClientRect();
    const pane = root.querySelector(".markdown-preview-view")?.getBoundingClientRect();
    return { text: token.text, left: rect.left, right: rect.right, paneLeft: pane?.left, paneRight: pane?.right, position: getComputedStyle(token.node).position };
  })()`).catch(() => null);
  report.probes[`look-zoom200-number-${theme}`] = wideNumber;
  assertCheck(`look-zoom200-multidigit-fits-${theme}`, zoom.count >= 1
    && /^\d+\.\d+\.\d+$/.test(wideNumber?.text || "")
    && wideNumber.left >= wideNumber.paneLeft - 1 && wideNumber.right <= wideNumber.paneRight + 1,
    brief({ zoom, wideNumber }));
  await shot("chapter-reading-zoom200");

  await client.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call("Emulation.setEmulatedMedia", { media: "print" });
  const print = await settle(CHAPTER, "preview", `look-chapter-settled-print-${theme}`, chapterTokens);
  checkHanging(`look-print-inline-${theme}`, print, false);
  await shot("chapter-reading-print");
  await client.call("Emulation.setEmulatedMedia", { media: "" });
  await settle(CHAPTER, "preview", `look-chapter-settled-live-${theme}`, chapterTokens);

  const chapterLive = await open(CHAPTER, "live", `look-chapter-live-wide-${theme}`, chapterTokens, chapterHeadings, 3);
  checkTokenStyles(`look-live-style-${theme}`, chapterLive);
  checkHanging(`look-live-inline-${theme}`, chapterLive, false);
  await shot("chapter-live-wide");

  // Unload runs on the live chapter view: reopening the leaf here would be
  // another cross-file open, which overlaps the teardown render with the
  // fresh build and leaves duplicate sections behind on athena. The disable
  // check counts spans document-wide, so the active view does not matter.
  const disabled = await client.evaluate(`(async () => {
    await window.app.plugins.disablePlugin("bob-ledger-tools");
    await new Promise((resolve) => setTimeout(resolve, 150));
    return document.querySelectorAll(".bob-track-secno").length;
  })()`).catch((error) => ({ error: String(error?.message || error) }));
  report.probes[`look-plugin-unload-${theme}`] = disabled;
  assertCheck(`look-reading-spans-unwrap-on-unload-${theme}`, disabled === 0, brief(disabled));
}

function optionValue(args, names) {
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    for (const name of names) {
      if (token === name) return { index, value: args[index + 1] };
      if (token.startsWith(`${name}=`)) return { index, value: token.slice(name.length + 1), equals: true };
    }
  }
  return null;
}

function withThemePaths(args, theme) {
  const result = args.slice();
  for (const [names, suffix] of [ [["-r", "--report"], `-${theme}`], [["-o", "--out"], `-${theme}`] ]) {
    const found = optionValue(result, names);
    if (!found || !found.value) continue;
    const value = found.value;
    const next = suffix === `-${theme}` && names[0] === "-r"
      ? value.replace(/(\.[^./\\]+)?$/, `${suffix}$1`)
      : `${value}${suffix}`;
    if (found.equals) result[found.index] = `${result[found.index].split("=")[0]}=${next}`;
    else result[found.index + 1] = next;
  }
  return result;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write("Usage: node scripts/obsidian-track-card-look-e2e.cjs [runner options]\nRuns the look suite in fresh light and dark Obsidian profiles under xvfb.\n");
    return;
  }
  const runner = path.join(__dirname, "obsidian-track-ui-e2e.cjs");
  const forwarded = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--suite") { index += 1; continue; }
    if (args[index] === "--theme") { index += 1; continue; }
    forwarded.push(args[index]);
  }
  for (const theme of ["light", "dark"]) {
    const result = spawnSync("xvfb-run", ["-a", process.execPath, runner, "--suite", "look", "--theme", theme,
      ...withThemePaths(forwarded, theme)], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status || 1;
      return;
    }
  }
}

if (require.main === module) main();

module.exports = { CHAPTER, LEAF, LOOK_PROBE, CABINET_PROBE, runTrackCardLookScenario };
