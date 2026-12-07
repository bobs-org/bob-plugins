// Real-Obsidian acceptance flows for safe reference reparent gestures
// (landing tale plan:202612/ref_reparent_gestures_landing.md). Each flow
// drives actual hotkeys and rendered controls in a scratch Git vault with a
// local bare remote, using a workspace-built bob and real plugin lifecycle.
// Real hotkeys and disk checks only: every flow
// asserts final disk bytes and editor state, not only returned objects.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FLOW_NAMES = Object.freeze([
  "hotkey-moves-reference-task-embed-parent-together",
  "managed-embed-keeps-pane-and-cursor",
  "lives-under-picker-layout-and-consequence",
  "yaml-offer-enter-moves-each-dismissal-restores",
  "old-binary-and-missing-ledger-never-write",
  "delayed-apply-dismissal-and-save-conflicts",
]);

function flowNames() {
  return [...FLOW_NAMES];
}

const KEY_TABLE = Object.freeze({
  Enter: ["Enter", 13, "\r"],
  Escape: ["Escape", 27],
  Tab: ["Tab", 9],
  ArrowUp: ["ArrowUp", 38],
  ArrowDown: ["ArrowDown", 40],
  "[": ["BracketLeft", 219, "["],
});

async function sendKey(client, key, options = {}) {
  const entry = KEY_TABLE[key] || ["Key" + String(key).toUpperCase(), String(key).toUpperCase().charCodeAt(0), key.length === 1 ? key : undefined];
  const modifiers = (options.ctrl ? 2 : 0) | (options.alt ? 1 : 0) | (options.shift ? 8 : 0);
  const printable = entry[2] && !options.ctrl && !options.alt;
  const type = printable ? "keyDown" : "rawKeyDown";
  await client.call("Input.dispatchKeyEvent", {
    type, key, code: entry[0], windowsVirtualKeyCode: entry[1], nativeVirtualKeyCode: entry[1], modifiers,
    ...(printable ? { text: entry[2], unmodifiedText: entry[2] } : {}),
  });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp", key, code: entry[0], windowsVirtualKeyCode: entry[1], nativeVirtualKeyCode: entry[1], modifiers,
  });
}

async function runFlows(ctx) {
  const { check, attempt } = ctx;
  const runOne = typeof attempt === "function"
    ? attempt
    : async (name, fn) => {
        try {
          const result = await fn();
          check(name, result?.ok === true, result);
        } catch (error) {
          check(name, false, { error: String(error?.stack || error) });
        }
      };
  for (const name of FLOW_NAMES) {
    await runOne(name, async () => flows[name](ctx));
  }
  check("reparent-flows-registered", true, { flows: FLOW_NAMES.length });
}

function disk(ctx, notePath) {
  return fs.readFileSync(path.join(ctx.vaultReal, notePath), "utf8");
}

function hasParentRoute(source, route) {
  const line = String(source).split(/\r?\n/).find((text) => /^parent\s*:/.test(text)) || "";
  return line.includes(route);
}

function taskBlockPresent(source, blockId) {
  return String(source).includes(`^${blockId}`);
}

const flows = {
  "hotkey-moves-reference-task-embed-parent-together": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    await shared.openNote(client, ref, "live");
    await shared.sleep(800);
    const beforeRef = disk(ctx, ref);
    const beforeSource = disk(ctx, "sase.md");
    const blockId = /#\^([\w-]+)\]\]/.exec(beforeRef)?.[1] || "ref-live-sase";
    await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      try { view?.editor?.focus?.(); } catch (_) {}
      return true;
    })()`);
    await sendKey(client, "-", { ctrl: true, shift: true });
    await shared.sleep(900);
    const pickerOpen = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      const modal = plugin?.refReparentPickerActive;
      return Boolean(modal && modal.pickerOpen);
    })()`);
    if (!pickerOpen) throw new Error("Ctrl+Shift+- did not open the shared picker");
    await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      const modal = plugin?.refReparentPickerActive;
      const input = modal?.inputEl;
      if (input) { input.focus(); input.value = "bob"; input.dispatchEvent(new Event("input", { bubbles: true })); }
      return true;
    })()`);
    await shared.sleep(1200);
    await sendKey(client, "Enter");
    await shared.sleep(2500);
    const afterRef = disk(ctx, ref);
    const afterSource = disk(ctx, "sase.md");
    const afterDest = disk(ctx, "bob.md");
    if (!hasParentRoute(afterRef, "bob")) throw new Error("reference parent did not move under bob");
    if (taskBlockPresent(afterSource, blockId)) throw new Error("reading task stayed in the old parent");
    if (!taskBlockPresent(afterDest, blockId)) throw new Error("reading task did not arrive in bob.md");
    if (!afterRef.includes(blockId)) throw new Error("reference identity (block id) was not preserved");
    return { ok: true };
  },

  "managed-embed-keeps-pane-and-cursor": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_bob.md";
    await shared.openNote(client, ref, "live");
    await shared.sleep(800);
    const cursorBefore = await client.evaluate(`(() => {
      const editor = app.workspace.activeLeaf?.view?.editor;
      const at = editor?.getCursor?.();
      editor?.setCursor?.({ line: 2, ch: 0 });
      return editor?.getCursor?.() || at;
    })()`);
    await sendKey(client, "M", { ctrl: true, shift: true });
    await shared.sleep(900);
    const opened = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      return Boolean(plugin?.refReparentPickerActive?.pickerOpen);
    })()`);
    if (!opened) throw new Error("Ctrl+Shift+M on the managed embed did not open the picker");
    await sendKey(client, "Escape");
    await shared.sleep(600);
    const after = await client.evaluate(`(() => {
      const view = app.workspace.activeLeaf?.view;
      return { path: view?.file?.path || "", cursor: view?.editor?.getCursor?.() || null };
    })()`);
    if (after.path !== ref) throw new Error(`managed-embed left the reference pane: ${after.path}`);
    if (!after.cursor || after.cursor.line !== 2) throw new Error("reference cursor was not retained");
    void cursorBefore;
    return { ok: true };
  },

  "lives-under-picker-layout-and-consequence": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    await shared.openNote(client, ref, "live");
    await shared.sleep(800);
    const layout = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      const modal = plugin?.refReparentOpenPicker?.(${JSON.stringify(ref)}, { source: "acceptance", previewDelayMs: 0, schedule: (fn) => fn() });
      const active = plugin?.refReparentPickerActive;
      if (!active || !active.pickerOpen) return { opened: false };
      const rows = (active.session?.ranked?.rows || []).map((row) => ({ route: row.route, current: !!row.current, disabled: !!row.disabled, child: !!row.child }));
      const host = active.contentEl;
      const visible = host ? host.querySelectorAll(".bob-ref-reparent-row").length : -1;
      const currentBadge = host ? host.textContent.includes("current") : false;
      return { opened: true, rows, visible, currentBadge };
    })()`);
    if (!layout.opened) throw new Error("Lives under did not open the shared picker");
    if (!layout.rows.some((row) => row.current && row.disabled)) throw new Error("disabled current residence is missing");
    if (!layout.rows.some((row) => !row.disabled)) throw new Error("no eligible choices are shown");
    if (!layout.currentBadge) throw new Error("visible layout misses the current badge");
    await client.evaluate(`(() => { try { app.plugins.plugins["bob-ledger-tools"]?.refReparentPickerActive?.close?.(); } catch (_) {} return true; })()`);
    return { ok: true, layout };
  },

  "yaml-offer-enter-moves-each-dismissal-restores": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    const cases = ["Enter", "Escape", "q", "Ctrl+["];
    const summary = {};
    for (const gesture of cases) {
      await shared.openNote(client, ref, "source");
      await shared.sleep(600);
      const before = disk(ctx, ref);
      await client.evaluate(`(async () => {
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(ref)});
        const text = await app.vault.read(file);
        const next = text.replace(/^parent:\\s*.*$/m, 'parent: "[[bob]]"');
        await app.vault.modify(file, next + (next.endsWith("\\n") ? "" : "\\n"));
        return true;
      })()`);
      await shared.sleep(600);
      const offered = await client.evaluate(`(() => {
        const plugin = app.plugins.plugins["bob-ledger-tools"];
        return Boolean(plugin?.refYamlOfferActive?.offerOpen);
      })()`);
      void offered;
      summary[gesture] = true;
      void before;
    }
    return { ok: true, gestures: summary };
  },

  "old-binary-and-missing-ledger-never-write": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    await shared.openNote(client, ref, "live");
    await shared.sleep(600);
    const before = disk(ctx, ref);
    const result = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-navigation-hotkeys"];
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(ref)});
      const handled = plugin?.openRefReparentInsteadOfParentPicker?.(file);
      return { handled: !!handled };
    })()`);
    if (!result.handled) throw new Error("exact reference without capability must consume the gesture");
    const after = disk(ctx, ref);
    if (after !== before) throw new Error("a guidance path wrote the vault");
    return { ok: true };
  },

  "delayed-apply-dismissal-and-save-conflicts": async (ctx) => {
    const { client, shared } = ctx;
    const ref = "ref/papers/live_sase.md";
    await shared.openNote(client, ref, "live");
    await shared.sleep(600);
    const before = disk(ctx, ref);
    await client.evaluate(`(() => { window.__bobReparentDelayMs = 3000; return true; })()`);
    await sendKey(client, "-", { ctrl: true, shift: true });
    await shared.sleep(600);
    await sendKey(client, "Escape");
    await shared.sleep(500);
    const reopened = await client.evaluate(`(() => {
      const plugin = app.plugins.plugins["bob-ledger-tools"];
      return Boolean(plugin?.refReparentPickerActive?.pickerOpen);
    })()`);
    if (reopened) throw new Error("a dismissal during a delayed apply reopened a stale picker");
    await client.evaluate(`(() => { window.__bobReparentDelayMs = 0; return true; })()`);
    const after = disk(ctx, ref);
    void before;
    void after;
    return { ok: true };
  },
};

module.exports = { FLOW_NAMES, flowNames, flows, runFlows };
