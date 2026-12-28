const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { NavigationHotkeysPlugin, notices } = require("./navigation-hotkeys-harness.cjs");
const { loadPluginWithVaultRoot } = require("./vault-root-test-helper.cjs");

function makePlugin() {
  const plugin = new NavigationHotkeysPlugin();
  const root = { path: "root.md", extension: "md" };
  const lookups = [];
  const opened = [];
  plugin.app = {
    vault: {
      getAbstractFileByPath(notePath) {
        lookups.push(notePath);
        return notePath === "root.md" ? root : null;
      },
    },
  };
  plugin.isMarkdownFile = (file) => Boolean(file && file.extension === "md");
  plugin.captureActiveFilePosition = () => {};
  plugin.openMarkdownFileWithLeafReuse = async (file, failureNotice) => {
    opened.push({ file, failureNotice });
    return true;
  };
  return { plugin, root, lookups, opened };
}

test("Open vault root opens the exact root.md path", async () => {
  const { plugin, root, lookups, opened } = makePlugin();

  assert.equal(await plugin.openVaultRoot(), true);
  assert.deepEqual(lookups, ["root.md"]);
  assert.deepEqual(opened, [{ file: root, failureNotice: "Could not open vault root" }]);
});

test("Open vault root reports when root.md is missing", async () => {
  const { plugin } = makePlugin();
  plugin.app.vault.getAbstractFileByPath = () => null;
  notices.length = 0;

  assert.equal(await plugin.openVaultRoot(), false);
  assert.deepEqual(notices, ["No vault root yet — root.md is missing"]);
});

test("Ctrl+- on root.md reports that it is already at the vault root", async () => {
  const { plugin } = makePlugin();
  plugin.app.workspace = { getActiveFile: () => ({ path: "root.md" }) };
  plugin.openFrontmatterLink = async () => {
    assert.fail("root.md must not resolve a parent link");
  };
  notices.length = 0;

  await plugin.openParentNote();
  assert.deepEqual(notices, ["Already at the vault root (root.md)"]);
});

test("Open vault root and Ctrl+- follow configured vault.root_file=life", async () => {
  const { PluginClass, notices: lifeNotices } = loadPluginWithVaultRoot("bob-navigation-hotkeys", { rootFile: "life" });
  const life = { path: "life.md", extension: "md" };
  const decoyRoot = { path: "root.md", extension: "md" };
  const nestedLife = { path: "sub/life.md", extension: "md" };
  const tagPage = { path: "_generated/tag_pages/topic/root.md", extension: "md" };
  const byPath = new Map([
    ["life.md", life],
    ["root.md", decoyRoot],
    ["sub/life.md", nestedLife],
    ["_generated/tag_pages/topic/root.md", tagPage],
  ]);
  const lookups = [];
  const opened = [];
  const parentCalls = [];
  const plugin = new PluginClass();
  plugin.app = {
    vault: {
      getAbstractFileByPath(notePath) {
        lookups.push(notePath);
        return byPath.get(notePath) || null;
      },
    },
    workspace: { getActiveFile: () => life },
  };
  plugin.isMarkdownFile = (file) => Boolean(file && file.extension === "md");
  plugin.captureActiveFilePosition = () => {};
  plugin.openMarkdownFileWithLeafReuse = async (file, failureNotice) => {
    opened.push({ file, failureNotice });
    return true;
  };
  plugin.openFrontmatterLink = async (...args) => { parentCalls.push(args); };

  assert.equal(await plugin.openVaultRoot(), true);
  assert.deepEqual(lookups, ["life.md"]);
  assert.deepEqual(opened, [{ file: life, failureNotice: "Could not open vault root" }]);

  lifeNotices.length = 0;
  await plugin.openParentNote();
  assert.deepEqual(lifeNotices, ["Already at the vault root (life.md)"]);
  assert.equal(parentCalls.length, 0);

  // Decoy root.md, nested sub/life.md, and the tag page are ordinary notes under life.
  for (const ordinary of [decoyRoot, nestedLife, tagPage]) {
    lifeNotices.length = 0;
    plugin.app.workspace = { getActiveFile: () => ordinary };
    await plugin.openParentNote();
    assert.deepEqual(lifeNotices, []);
  }
  assert.equal(parentCalls.length, 3);

  // Missing life.md names life.md in the notice even when decoy root.md exists.
  byPath.delete("life.md");
  lifeNotices.length = 0;
  assert.equal(await plugin.openVaultRoot(), false);
  assert.deepEqual(lifeNotices, ["No vault root yet — life.md is missing"]);
});

test("Open vault root command is registered without an unverified default chord", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../plugins/bob-navigation-hotkeys/src/490-plugin-lifecycle.js"),
    "utf8",
  );
  const command = /id: "open-vault-root",\s*name: "Open vault root",\s*callback: \(\) => this\.openVaultRoot\(\),/;

  assert.match(source, command);
  const registered = source.slice(source.search(command), source.search(command) + 200);
  assert.doesNotMatch(registered, /hotkeys\s*:/);
});
