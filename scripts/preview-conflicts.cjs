#!/usr/bin/env node
// Draws the production Conflict Card and footer chip in headless Chrome, over
// synthetic conflicts, in light, dark, and forced colors, wide and narrow.
// Fails on text that is hard to read or spills out.
//
//   node scripts/preview-conflicts.cjs --out /tmp/bob-conflicts-preview
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { parseArgs } = require("node:util");
const shared = require("./obsidian-record-card-e2e.cjs");
const { LOOKS, audit } = require("./bob-conflicts-look.cjs");
const { css } = require("./preview-obsidian-baseline.cjs");

const { values: options } = parseArgs({ options: { out: { type: "string", default: "/tmp/bob-conflicts-preview" }, only: { type: "string" } } });
const PLUGIN = path.join(__dirname, "../plugins/bob-conflicts");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/conflicts", `${name}.json`), "utf8"));

const LONG = "Compare the two irrigation controllers, écrire the résumé 🌱 and decide which one can water the raised beds without https://example.com/a/very/long/link/that/has/no/place/to/break/at/all";
function long() {
  const report = fixture("task");
  const [item] = report.items;
  const row = (text, mark = "+") => ({ mark, text, spans: [] });
  Object.assign(item, {
    path: "projects/a_garden_note_with_a_long_name_that_goes_on.md", where: "Next & In Progress", parent: LONG, title: LONG,
    linked_from: ["2026/20261222.md", "a.md", "b.md", "c.md", "d.md"],
    reason: 'A garden note has no "Next & In Progress" section now, so it goes in with the other tasks.',
    rows: [row(`- [ ] #task ${LONG} ^compare`), ...Array.from({ length: 40 }, (_, at) => row(`\t- Detail ${at + 1}: ${LONG.slice(0, 30 + at * 4)}`)), row("- [ ] #task Paint the door", " ")],
  });
  report.items.push({ ...item, id: "c-2" }, { ...item, id: "c-3" });
  Object.assign(report.counts, { open: 3, tasks: 3 });
  report.undo = fixture("undo").undo;
  return report;
}
const halted = () => ({ ...fixture("task"), sync: fixture("halted").sync });
const FILES = {
  "garden.md": "# Garden\n\n## Next & In Progress\n\n- [ ] #task Order peat pots [priority:: high] ^order-seed-trays\n\t- Two sizes\n",
  "_conflicts/garden.mac-2026-12-22T093209-0500.md": "# Garden\n\n## Next & In Progress\n\n- [ ] #task Order ten seed trays [priority:: high] ^order-seed-trays\n\t- Two sizes\n",
};
// Name, bob's replies in order, and the keys that are pressed.
const CASES = [
  ["task", [fixture("task")]], ["edit", [fixture("edit")]], ["deletion", [fixture("deletion")]],
  ["preview", [fixture("edit"), fixture("answers/preview")], ["Tab"]], ["file", [fixture("file")]], ["queue", [fixture("queue")]],
  ["long", [long()]], ["compare", [fixture("edit")], ["e"]], ["evidence", [fixture("task")], ["e"]],
  ["removed", [fixture("task"), fixture("removed")], ["r"]], ["halted", [halted()]], ["empty", [fixture("undo")]],
  ["stale", [fixture("task"), { failure: { ok: false, code: "timeout", message: "Bob took too long to answer." } }], ["refresh", "refresh"]],
  ["unknown", [fixture("error")], ["refresh"]],
];

const PAGE = (source) => `<!doctype html><meta charset="utf-8"><style>${css()}
body { margin: 0; font: 15px/1.5 var(--font-interface); color: var(--text-normal); background: var(--background-secondary); }
h2, h3, p { margin: 0; }
.modal { position: absolute; top: 24px; left: 50%; transform: translateX(-50%); padding: 16px; border-radius: 10px; border: 1px solid var(--background-modifier-border); background: var(--background-primary); }
.status-bar { position: fixed; right: 0; bottom: 0; display: flex; gap: 8px; padding: 4px 8px; font-size: 12px; background: var(--background-secondary); border: 1px solid var(--background-modifier-border); }
.status-bar-item { display: inline-flex; padding: 3px; line-height: 1; }
</style><style>${fs.readFileSync(path.join(PLUGIN, "styles.css"), "utf8")}</style><body data-theme="light"><script>
class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = document.createElement("div");
    this.modalEl.className = "modal";
    this.contentEl = this.modalEl.appendChild(document.createElement("div"));
    this.scope = { register: (a, b, work) => { this.press = work; }, unregister() {} };
  }
  open() { document.body.appendChild(this.modalEl); this.onOpen(); }
  close() { this.onClose(); this.modalEl.remove(); }
}
const module = { exports: {} };
(function (require) { ${source.replace(/<\/script/gi, "<\\/script")}
})((name) => (name === "obsidian" ? { Modal, Plugin: class {}, PluginSettingTab: class {} } : null));
const { helpers } = module.exports;
const NOW = new Date("2026-12-22T15:00:00-05:00");
window.show = async (replies, keys, files) => {
  document.body.replaceChildren();
  const bar = document.body.appendChild(document.createElement("div"));
  bar.className = "status-bar";
  const chip = bar.appendChild(document.createElement("div"));
  chip.className = "status-bar-item bob-conflicts-chip mod-clickable";
  bar.appendChild(Object.assign(document.createElement("div"), { className: "status-bar-item", textContent: "412 words" }));
  const run = async () => {
    const json = replies.length > 1 ? replies.shift() : replies[0];
    return json.failure || helpers.conflictsReply(json.ok ? null : { code: 1 }, JSON.stringify(json), "");
  };
  const source = new helpers.ConflictSource({ run, now: () => NOW, later: () => 0, cancel() {}, log() {} });
  source.subscribe(() => helpers.conflictsPaintChip(chip, helpers.conflictsChip(source, NOW)));
  await source.refresh();
  const text = new TextEncoder();
  const adapter = { exists: async (at) => at in files, readBinary: async (at) => text.encode(files[at]) };
  const plugin = { app: { vault: { adapter } }, source, now: () => NOW, reveal: async () => false, cardClosed() {} };
  const card = new helpers.ConflictCard(plugin, {});
  card.open();
  for (const key of keys) {
    if (key === "refresh") await source.refresh();
    else card.press({ key, preventDefault() {}, stopPropagation() {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
</script>`;

function findChrome() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0) return found.stdout.trim();
  }
  throw new Error("Could not find Chrome. Set CHROMIUM_PATH.");
}

async function connect(port) {
  for (let tries = 0; tries < 100; tries += 1) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = pages.find(({ type }) => type === "page");
      if (page) return await shared.CdpClient.connect(page.webSocketDebuggerUrl);
    } catch (error) {
      // Chrome is still starting.
    }
    await shared.sleep(100);
  }
  throw new Error("Chrome did not start");
}

async function run() {
  fs.mkdirSync(options.out, { recursive: true });
  const profile = fs.mkdtempSync("/tmp/bob-conflicts-chrome-");
  const html = path.join(profile, "preview.html");
  fs.writeFileSync(html, PAGE(fs.readFileSync(path.join(PLUGIN, "main.js"), "utf8")));
  const port = await shared.freePort();
  const chrome = spawn(findChrome(), [
    "--headless=new", "--no-sandbox", "--hide-scrollbars", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, pathToFileURL(html).href,
    // Chrome puts a socket in TMPDIR, and a long path there stops it.
  ], { stdio: "ignore", env: { ...process.env, TMPDIR: "/tmp" } });
  const gone = new Promise((resolve) => chrome.once("exit", resolve));
  let client;
  try {
    client = await connect(port);
    await client.call("Page.enable");
    const faults = {};
    let shots = 0;
    for (const [name, replies, keys = []] of CASES) {
      if (options.only && options.only !== name) continue;
      for (const width of [900, 380]) {
        await shared.setViewport(client, width, 760);
        for (const [theme, forced] of LOOKS) {
          await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
          await client.evaluate(`document.body.dataset.theme = ${JSON.stringify(theme)}; show(${JSON.stringify(replies)}, ${JSON.stringify(keys)}, ${JSON.stringify(FILES)})`);
          const shot = `${name}-${width}-${forced ? "forced" : theme}`;
          const found = [".modal", ".status-bar"].map((root) => client.evaluate(audit(root)));
          const problems = (await Promise.all(found)).flat();
          if (problems.length) faults[shot] = problems;
          await shared.capture(client, options.out, shot, width, theme, name);
          shots += 1;
        }
      }
    }
    console.log(`${shots} pictures in ${options.out}`);
    assert.deepEqual(faults, {});
  } finally {
    // Asked to close, Chrome also stops the helpers that write to its profile.
    await client?.call("Browser.close").catch(() => {});
    client?.close();
    const slow = setTimeout(() => chrome.kill("SIGKILL"), 5000);
    await gone;
    clearTimeout(slow);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
