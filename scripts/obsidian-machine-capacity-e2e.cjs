#!/usr/bin/env node
// Machine capacity in a real, scratch Obsidian: the footer item at the far right
// in light, dark and forced colors, wide and narrow, its hover text, its popover
// by mouse, key and command, and the walk footer beside it. A stub stands in for
// `bob`, so no machine is asked. Never opens the live vault.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { captureShot, evaluate, pause } = require("./obsidian-task-anatomy-look-e2e.cjs");
const { BLOCKED, capacityReport, machine } = require("./machine-capacity-fixture.cjs");

const HELP = [
  "Usage: node --experimental-websocket scripts/obsidian-machine-capacity-e2e.cjs [OPTIONS]",
  "",
  "Check the machine capacity footer item in an isolated real Obsidian vault through CDP.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/obsidian/current/app/obsidian)",
  "  -h, --help              Print help",
  "  -r, --report PATH       Write the JSON report, and the screenshots beside it",
  "  -s, --self-test         Run offline self-tests",
].join("\n");

const WIDE = 1400;
const NARROW = 700;
const CRAMPED = 480;
const PLUGIN = 'window.app.plugins.plugins["bob-ledger-tools"]';
const DOC = ["# Capacity", ...Array.from({ length: 4 }, (_, at) => `- [ ] #task Review item ${at + 1} [created:: 2026-10-2${at}]`), ""].join("\n");
const EVERY_STATE = (now) => [
  machine("athena", "live", now - 6e3, BLOCKED),
  machine("apollo", "live", now - 6e3),
  machine("mac", "stale", now - 720e3, { note: "Update SASE on mac" }),
];
const LOOKS = ["light", "dark", "forced"].flatMap((theme) => [["wide", WIDE], ["narrow", NARROW]]
  .flatMap(([size, width]) => ["room", "states"].map((state) => ({ name: `capacity ${theme} ${size} ${state}`, theme, size, width, state }))));
const FLOWS = [
  { name: "capacity popover by mouse", run: byMouse },
  { name: "capacity popover by keyboard", run: byKeyboard },
  { name: "capacity command and an old bob", run: byCommand },
  { name: "capacity beside a cramped walk footer", run: cramped },
];

// A `bob` that writes down how it was called and prints the answer beside it.
function stubBob(vault) {
  const dir = path.join(path.dirname(vault), "stub");
  const bob = path.join(dir, "bob");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(bob, `#!/bin/sh\n[ "$1 $2" = "agents capacity" ] || exit 1\necho "$@" >> "${dir}/calls"\n`
    + `[ -f "${dir}/answer.json" ] && exec cat "${dir}/answer.json"\necho "error: unrecognized subcommand 'capacity'" >&2\nexit 2\n`, { mode: 0o755 });
  return {
    bob,
    answer: (report) => (report ? fs.writeFileSync(path.join(dir, "answer.json"), JSON.stringify(report))
      : fs.rmSync(path.join(dir, "answer.json"), { force: true })),
    calls: () => fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n"),
  };
}

async function show(client, deps, { theme = "light", width = WIDE, machines = undefined, report = undefined } = {}) {
  deps.stub.answer(report === null ? null : capacityReport(Date.now(), machines));
  await client.call("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 2, mobile: false });
  await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: theme === "forced" ? "active" : "none" }] });
  await evaluate(client, async ({ theme: want, bob }) => {
    document.querySelectorAll(".modal-bg").forEach((bg) => bg.click());
    document.body.classList.toggle("theme-dark", want === "dark");
    document.body.classList.toggle("theme-light", want !== "dark");
    window.app.workspace.leftSplit?.collapse();
    window.app.workspace.rightSplit?.collapse();
    const plugin = window.app.plugins.plugins["bob-ledger-tools"];
    plugin.apiStatsBobPath = () => ({ path: bob, source: "test" });
    await plugin.machineCapacityRequest({ force: true });
  }, { theme, bob: deps.stub.bob });
  await pause(350);
}

// In page: the item, its neighbours, and the contrast of each word on its ground.
function pageItem() {
  const item = document.querySelector(".status-bar-item.bob-capacity");
  const bar = item.closest(".status-bar");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const rgb = (...colors) => {
    context.clearRect(0, 0, 1, 1);
    for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (values) => values.map((value) => value / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, at) => sum + c * [0.2126, 0.7152, 0.0722][at], 0);
  const forced = matchMedia("(forced-colors: active)").matches;
  const contrast = (el) => {
    const grounds = [forced ? "Canvas" : getComputedStyle(document.body).getPropertyValue("--background-primary")];
    for (let node = el; node && !forced; node = node.parentElement) grounds.splice(1, 0, getComputedStyle(node).backgroundColor);
    const pair = [light(rgb(...grounds, getComputedStyle(el).color)), light(rgb(...grounds))].sort((a, b) => b - a);
    return (pair[0] + 0.05) / (pair[1] + 0.05);
  };
  const shown = (el) => getComputedStyle(el).display !== "none";
  const words = [...item.querySelectorAll(".bob-capacity-name, .bob-capacity-glance, .bob-capacity-suffix")].filter(shown);
  const box = item.getBoundingClientRect();
  const others = [...bar.children].filter((el) => el !== item && el.getBoundingClientRect().width > 0);
  const walk = bar.querySelector(".bob-freshness");
  return {
    forced,
    visible: box.width > 0,
    text: item.querySelector(".bob-capacity-face").innerText.replace(/\s+/g, " ").trim(),
    dots: [...item.querySelectorAll(".bob-capacity-dot")].filter(shown).length,
    contrast: words.map((el) => [el.textContent, Math.round(contrast(el) * 100) / 100]),
    last: others.every((el) => el.getBoundingClientRect().right <= box.left + 0.5),
    width: box.width, height: box.height, barHeight: bar.getBoundingClientRect().height,
    inside: bar.getBoundingClientRect().left >= -0.5 && box.right <= window.innerWidth + 0.5,
    walk: walk && walk.getBoundingClientRect().width > 0 ? {
      text: walk.innerText.replace(/\s+/g, " ").trim(), width: walk.getBoundingClientRect().width,
      clipped: walk.scrollWidth > walk.clientWidth + 1,
    } : null,
    hover: item.querySelector("button").getAttribute("aria-label"),
    name: item.querySelector(".bob-capacity-label").textContent,
  };
}

function pagePopover() {
  const panel = document.querySelector(".modal.bob-capacity-popover");
  if (!panel) return null;
  const item = document.querySelector(".status-bar-item.bob-capacity").getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  return {
    rows: [...panel.querySelectorAll(".bob-capacity-row")].map((row) => row.innerText.replace(/\s+/g, " ").trim()),
    gauges: [...panel.querySelectorAll(".bob-capacity-gauge")].map((gauge) =>
      Math.round((gauge.firstElementChild?.getBoundingClientRect().width || 0) / (gauge.clientWidth || 1) * 100)),
    foot: panel.querySelector(".bob-capacity-foot").textContent,
    above: box.bottom <= item.top + 1 || item.width === 0,
    inside: box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth,
    clipped: panel.scrollWidth > panel.clientWidth + 1 || panel.scrollHeight > panel.clientHeight + 1,
    focused: panel.contains(document.activeElement),
    buttons: [...panel.querySelectorAll('[class*="button"]')].filter((el) => el.getClientRects().length).length,
  };
}

const waitPopover = (client, deps, open) => deps.waitFor(client,
  'Boolean(document.querySelector(".modal.bob-capacity-popover"))', (value) => value === open, open ? "the popover" : "no popover", 4000);
const press = (client, key) => base.key(client, { key });

// Chromium presses a focused button only for an Enter that carries its text.
async function enter(client) {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await client.call("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
  await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function click(client) {
  const at = await evaluate(client, () => {
    const box = document.querySelector(".bob-capacity-button").getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  for (const type of ["mousePressed", "mouseReleased"]) {
    await client.call("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  }
}

async function runLook(client, entry, deps) {
  await show(client, deps, { ...entry, machines: entry.state === "states" ? EVERY_STATE(Date.now()) : undefined });
  const item = await evaluate(client, pageItem);
  const seen = JSON.stringify(item);
  const wide = entry.size === "wide";
  assert.equal(item.forced, entry.theme === "forced");
  const texts = { room: ["athena 1 · apollo 0 · mac 2 free", "1 · 0 · 2 free"], states: ["athena ! · apollo 0 · mac –", "! · 0 · –"] };
  assert.equal(item.text, texts[entry.state][wide ? 0 : 1], seen);
  assert.equal(item.dots, wide ? 0 : 3, seen);
  assert.ok(item.last && item.inside && item.height <= item.barHeight, seen);
  for (const [word, ratio] of item.contrast) assert.ok(ratio >= 4.5, `${word}: ${seen}`);
  await click(client);
  await waitPopover(client, deps, true);
  await pause(400);
  const panel = await evaluate(client, pagePopover);
  const shown = JSON.stringify(panel);
  assert.equal(panel.rows.length, 3, shown);
  assert.ok(panel.above && panel.inside && !panel.clipped && panel.focused && !panel.buttons, shown);
  assert.match(panel.foot, /^Updated \d+ seconds ago$/, shown);
  if (entry.state === "states") {
    assert.deepEqual(panel.rows, [
      "athena blocked New agents are blocked",
      "apollo 0 free 4.25 of 5 in use 0.75 unit free, so a default agent would queue",
      "mac no answer Last seen 0 of 2 in use, 12 minutes ago Update SASE on mac",
    ], shown);
  } else assert.deepEqual(panel.gauges, [22, 15, 100], shown);
  const shot = await captureShot(client, deps.args, entry.name.replaceAll(" ", "-"));
  await press(client, "Escape");
  await waitPopover(client, deps, false);
  return shot || "";
}

const editorHasFocus = () => Boolean(document.activeElement?.closest(".cm-editor"));

async function byMouse(client, entry, deps) {
  await show(client, deps);
  await evaluate(client, () => window.app.workspace.activeLeaf.view.editor.focus());
  const before = deps.stub.calls().length;
  const at = await evaluate(client, () => {
    const box = document.querySelector(".bob-capacity-button").getBoundingClientRect();
    return { x: box.left + 10, y: box.top + 5 };
  });
  // The first move after a start only wakes the pointer up.
  for (const x of [at.x - 80, at.x, at.x + 4]) {
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at, x });
    await pause(60);
  }
  await deps.waitFor(client, 'document.querySelector(".tooltip")?.innerText || ""', (text) => /mac · 2 free/.test(text), "the hover text", 4000);
  const hover = await evaluate(client, () => {
    const tip = document.querySelector(".tooltip");
    const box = tip.getBoundingClientRect();
    return { text: tip.innerText, inside: box.left >= 0 && box.right <= window.innerWidth, align: getComputedStyle(tip).textAlign };
  });
  assert.match(hover.text, /^athena · 1 free · 6\.25 of 8 in use · 2 queued\napollo · 0 free · 4\.25 of 5 in use\n {2}0\.75 unit free, so a default agent would queue\nmac · 2 free · 0 of 2 in use\nUpdated \d+ seconds ago/);
  assert.ok(hover.inside && hover.align === "start", JSON.stringify(hover));
  const shot = await captureShot(client, deps.args, "capacity-hover");
  assert.equal(deps.stub.calls().length, before, "a hover asks nobody");
  await click(client);
  await waitPopover(client, deps, true);
  await deps.waitFor(client, `!${PLUGIN}.machineCapacityRunning`, Boolean, "the answer", 4000);
  assert.deepEqual(deps.stub.calls().slice(before), ["agents capacity -f json -r"]);
  // A new answer lands in the open popover and in the footer together.
  deps.stub.answer(capacityReport(Date.now(), EVERY_STATE(Date.now())));
  await evaluate(client, () => window.app.plugins.plugins["bob-ledger-tools"].machineCapacityRequest({ force: true }));
  assert.match((await evaluate(client, pagePopover)).rows[0], /^athena blocked/);
  // An outside click closes it and the editor keeps the caret.
  for (const type of ["mousePressed", "mouseReleased"]) {
    await client.call("Input.dispatchMouseEvent", { type, x: 200, y: 200, button: "left", clickCount: 1 });
  }
  await waitPopover(client, deps, false);
  assert.equal(await evaluate(client, editorHasFocus), true, "the editor has focus again");
  return shot || "";
}

async function byKeyboard(client, entry, deps) {
  await show(client, deps);
  for (const close of ["q", "Escape"]) {
    await evaluate(client, () => document.querySelector(".bob-capacity-button").focus());
    await enter(client);
    await waitPopover(client, deps, true);
    assert.equal((await evaluate(client, pagePopover)).focused, true);
    await press(client, close);
    await waitPopover(client, deps, false);
    assert.equal(await evaluate(client, () => document.activeElement.className), "bob-capacity-button", `${close} hands focus back`);
  }
  return "";
}

async function byCommand(client, entry, deps) {
  await show(client, deps, { report: null });
  assert.equal((await evaluate(client, pageItem)).visible, false, "an old bob hides the item");
  assert.deepEqual(await evaluate(client, () => window.app.plugins.plugins["bob-ledger-tools"].api.machineCapacity.rows()), []);
  await evaluate(client, () => window.app.commands.executeCommandById("bob-ledger-tools:show-machine-capacity"));
  await waitPopover(client, deps, true);
  await deps.waitFor(client, 'document.querySelector(".bob-capacity-foot").textContent', (text) => /Update bob/.test(text), "why it is empty", 4000);
  const shot = await captureShot(client, deps.args, "capacity-old-bob");
  await press(client, "q");
  await waitPopover(client, deps, false);
  // The item is back with the next answer, and readers hear of it once.
  await evaluate(client, () => {
    window.capacityTold = [];
    window.app.plugins.plugins["bob-ledger-tools"].api.machineCapacity.onChange((rows) => window.capacityTold.push(rows.length));
  });
  await show(client, deps);
  assert.equal((await evaluate(client, pageItem)).visible, true);
  assert.deepEqual(await evaluate(client, () => window.capacityTold), [3]);
  return shot || "";
}

// The walk footer sheds words for this item, and takes them back without it.
async function cramped(client, entry, deps) {
  await show(client, deps, { width: CRAMPED });
  await base.setDoc(client, DOC, [2, 10]);
  await evaluate(client, async () => {
    await window.app.workspace.activeLeaf.view.save();
    window.app.plugins.plugins["bob-navigation-hotkeys"].api.walkMode.select("s");
  });
  await deps.waitFor(client, 'document.querySelector(".bob-freshness")?.getBoundingClientRect().width || 0', (width) => width > 0, "the walk footer", 8000);
  await pause(600);
  const read = async (width, label) => {
    await client.call("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 2, mobile: false });
    await pause(400);
    const item = await evaluate(client, pageItem);
    assert.ok(item.walk && !item.walk.clipped && item.inside && (item.last || !item.visible), `${label}: ${JSON.stringify(item)}`);
    return item;
  };
  const beside = await read(CRAMPED, "beside");
  const shot = await captureShot(client, deps.args, "capacity-cramped");
  deps.stub.answer(null);
  await evaluate(client, () => window.app.plugins.plugins["bob-ledger-tools"].machineCapacityRequest({ force: true }));
  const alone = await read(CRAMPED, "alone");
  assert.equal(alone.visible, false);
  deps.stub.answer(capacityReport(Date.now()));
  await evaluate(client, () => window.app.plugins.plugins["bob-ledger-tools"].machineCapacityRequest({ force: true }));
  const again = await read(CRAMPED, "again");
  assert.equal(again.walk.text, beside.walk.text);
  assert.ok(alone.walk.text.length > beside.walk.text.length, JSON.stringify([alone.walk, beside.walk]));
  for (const width of [WIDE, 1010, 990, 800, 600, CRAMPED]) await read(width, `at ${width}`);
  return shot || "";
}

function selfTest() {
  assert.equal(LOOKS.length, 12);
  assert.deepEqual(EVERY_STATE(0).map((row) => row.tone), ["blocked", "none", "unknown"]);
  console.log("offline self-test complete (not an Obsidian pass)");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.selfTest) { selfTest(); return; }
  const deps = { waitFor: base.waitFor, args, stub: null };
  const withStub = (run) => (client, entry, { vault }) => {
    deps.stub ||= stubBob(vault);
    return run(client, entry, deps);
  };
  await base.runE2e(args, {
    defaultGroups: ["capacity", "capacity-flows"],
    groups: {
      capacity: { cases: LOOKS, run: withStub(runLook) },
      "capacity-flows": { cases: FLOWS, run: withStub((client, entry, own) => entry.run(client, entry, own)) },
    },
  });
}

module.exports = { FLOWS, LOOKS, selfTest };

if (require.main === module) {
  main().catch((error) => {
    console.error((error && error.stack) || error);
    process.exitCode = error && error.exitCode ? error.exitCode : 1;
  });
}
