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
  const wanted = tokens.find((node) => (node.textContent || "").trim() === "88.")
    || tokens.find((node) => (node.textContent || "").trim() === "1.")
    || tokens[0] || null;
  const heading = wanted?.closest?.("h1, h2, h3, h4, h5, h6, .cm-line") || null;
  const style = wanted ? getComputedStyle(wanted) : null;
  const headingStyle = heading ? getComputedStyle(heading) : null;
  const pane = root.querySelector?.(".markdown-preview-view") || root.querySelector?.(".markdown-source-view") || null;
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

const CABINET_PROBE = `(() => {
  const view = window.app?.workspace?.activeLeaf?.view || null;
  const root = view?.containerEl || document;
  const panel = root.querySelector('[data-cabinet-kind="records"]');
  const rows = Array.from(panel?.querySelectorAll(".bob-track-records-number[data-number]") || []);
  const item = rows[0]?.closest(".bob-track-records-row") || null;
  const button = item?.querySelector(".bob-track-records-link") || null;
  const open = item?.querySelector(".bob-track-records-open") || null;
  const number = rows[0] || null;
  return {
    numbered: root.querySelector(".bob-track-records-list.is-numbered") !== null,
    count: rows.length,
    number: number?.textContent?.trim() || "",
    title: button?.textContent?.trim() || "",
    buttonTitle: button?.getAttribute("title") || "",
    aria: open?.getAttribute("aria-label") || "",
    href: open?.getAttribute("href") || "",
    numberColor: number ? getComputedStyle(number).color : "",
    numberVariant: number ? getComputedStyle(number).fontVariantNumeric : "",
  };
})()`;

function brief(value) { return JSON.stringify(value).slice(0, 900); }

async function runTrackCardLookScenario({ client, record, report, outDir, h }) {
  const theme = report.theme || "light";
  const assertCheck = (name, ok, detail) => {
    record(name, ok, detail);
    if (!ok) throw new Error(`${name}: ${detail}`);
  };
  const shot = async (name) => {
    const file = path.join(outDir, `track-card-look-${theme}-${name}.png`);
    await h.capturePage(client, file);
    report.screenshots.push(file);
  };
  const open = async (file, mode, name) => {
    const result = await h.openNote(client, file, mode);
    assertCheck(`${name}-open`, result?.ok === true, brief(result));
    const expectedMode = mode === "preview" ? "preview" : "source";
    const probe = await h.waitFor(client, LOOK_PROBE, (value) =>
      value?.path === file && value.mode === expectedMode && value.count > 0
      && (mode !== "live" || value.sourceMode === false), name, 25_000);
    report.probes[name] = probe;
    assertCheck(`${name}-tokens`, probe.count > 0, brief(probe));
    return probe;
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

  await client.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const chapterReading = await open(CHAPTER, "preview", `look-chapter-reading-wide-${theme}`);
  assertCheck(`look-chapter-has-section-and-record-${theme}`,
    chapterReading.numbers.some((number) => number.includes(".")) && chapterReading.count >= 2,
    brief(chapterReading));
  checkTokenStyles(`look-reading-style-${theme}`, chapterReading);
  checkHanging(`look-reading-hangs-wide-${theme}`, chapterReading, true);
  await shot("chapter-reading-wide");

  const cabinetOpen = await client.evaluate(`(() => {
    const panel = document.querySelector('[data-cabinet-kind="records"]');
    const button = panel?.querySelector("button[aria-expanded]");
    if (button?.getAttribute("aria-expanded") !== "true") button?.click?.();
    return Boolean(panel);
  })()`);
  assertCheck(`look-records-cabinet-present-${theme}`, cabinetOpen === true, String(cabinetOpen));
  const cabinet = await h.waitFor(client, CABINET_PROBE, (value) => value?.numbered && value.count > 0,
    `look-records-cabinet-${theme}`, 10_000);
  report.probes[`look-records-cabinet-${theme}`] = cabinet;
  assertCheck(`look-records-cabinet-de-numbers-labels-${theme}`,
    cabinet.number && cabinet.title && !cabinet.title.startsWith(cabinet.number)
      && cabinet.buttonTitle === cabinet.title && cabinet.aria.includes(cabinet.title)
      && cabinet.href && cabinet.numberVariant.includes("tabular-nums"), brief(cabinet));

  const chapterLive = await open(CHAPTER, "live", `look-chapter-live-wide-${theme}`);
  checkTokenStyles(`look-live-style-${theme}`, chapterLive);
  checkHanging(`look-live-inline-${theme}`, chapterLive, false);
  await shot("chapter-live-wide");

  await client.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 820, deviceScaleFactor: 1, mobile: false });
  const narrow = await open(CHAPTER, "preview", `look-chapter-reading-narrow-${theme}`);
  checkHanging(`look-reading-inline-narrow-${theme}`, narrow, false);
  await shot("chapter-reading-narrow");

  await client.call("Emulation.setDeviceMetricsOverride", { width: 640, height: 900, deviceScaleFactor: 2, mobile: false });
  const zoom = await open(LEAF, "preview", `look-leaf-reading-zoom200-${theme}`);
  const wideNumber = await client.evaluate(`(() => {
    const root = window.app?.workspace?.activeLeaf?.view?.containerEl || document;
    const token = Array.from(root.querySelectorAll(".bob-track-secno")).find((node) => (node.textContent || "").trim() === "88.");
    if (!token) return null;
    const rect = token.getBoundingClientRect();
    const pane = root.querySelector(".markdown-preview-view")?.getBoundingClientRect();
    return { text: token.textContent.trim(), left: rect.left, right: rect.right, paneLeft: pane?.left, paneRight: pane?.right, position: getComputedStyle(token).position };
  })()`).catch(() => null);
  report.probes[`look-zoom200-number-${theme}`] = wideNumber;
  assertCheck(`look-zoom200-multidigit-fits-${theme}`, zoom.count >= 10 && wideNumber?.text === "88."
    && wideNumber.left >= wideNumber.paneLeft - 1 && wideNumber.right <= wideNumber.paneRight + 1,
    brief({ zoom, wideNumber }));
  await shot("leaf-reading-zoom200");

  await client.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.call("Emulation.setEmulatedMedia", { media: "print" });
  const print = await open(LEAF, "preview", `look-leaf-reading-print-${theme}`);
  checkHanging(`look-print-inline-${theme}`, print, false);
  await shot("leaf-reading-print");
  await client.call("Emulation.setEmulatedMedia", { media: "" });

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
