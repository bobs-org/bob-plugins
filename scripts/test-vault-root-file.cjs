// Vault-root file identity twin: byte equality, ordering, marker, literal
// guard, shared validation table, config path precedence, and warnings.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { parseConfigYaml, loadPluginWithVaultRoot } = require("./vault-root-test-helper.cjs");

const ROOT = path.join(__dirname, "..");
const TWIN = "012-vault-root-file-twin.js";
const SNAPSHOT = "011-shared-config-snapshot-twin.js";
const MARKER = "bob-vault-root-file-v1";
const PLUGINS = ["bob-ledger-tools", "bob-navigation-hotkeys"];

const srcPath = (plugin, name) => path.join(ROOT, "plugins", plugin, "src", name);
const manifest = (plugin) => JSON.parse(fs.readFileSync(srcPath(plugin, "fragments.json"), "utf8"));

function fakeFs(files) {
  return {
    readFileSync(target) {
      if (!Object.hasOwn(files, target)) {
        const err = new Error(`ENOENT ${target}`);
        err.code = "ENOENT";
        throw err;
      }
      const entry = files[target];
      if (entry.error) {
        const err = new Error(entry.error);
        err.code = entry.code || "EACCES";
        throw err;
      }
      return entry.content;
    },
    statSync(target) {
      if (!Object.hasOwn(files, target)) {
        const err = new Error(`ENOENT ${target}`);
        err.code = "ENOENT";
        throw err;
      }
      return files[target].stat || { mtimeMs: 1, size: 10 };
    },
  };
}

test("vault-root twins are byte-identical, load right after shared config, and carry the marker", () => {
  const ledger = fs.readFileSync(srcPath("bob-ledger-tools", TWIN));
  const nav = fs.readFileSync(srcPath("bob-navigation-hotkeys", TWIN));
  assert.ok(ledger.equals(nav), "bob-ledger-tools and bob-navigation-hotkeys twins must be byte-identical");
  assert.ok(ledger.toString("utf8").includes(MARKER), `twin must carry ${MARKER}`);
  assert.ok(ledger.toString("utf8").split("\n").length <= 1000);

  for (const plugin of PLUGINS) {
    const files = manifest(plugin);
    const snapIdx = files.indexOf(SNAPSHOT);
    const twinIdx = files.indexOf(TWIN);
    assert.notEqual(snapIdx, -1, `${plugin} lists ${SNAPSHOT}`);
    assert.equal(twinIdx, snapIdx + 1, `${plugin} loads ${TWIN} right after ${SNAPSHOT}`);
    const bundle = fs.readFileSync(path.join(ROOT, "plugins", plugin, "main.js"), "utf8");
    assert.ok(bundle.includes(MARKER), `${plugin}/main.js carries ${MARKER}`);
  }
});

test("source guard: no root.md literals remain anywhere in plugins/*/src", () => {
  const offenders = [];
  const pluginsDir = path.join(ROOT, "plugins");
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const srcDir = path.join(pluginsDir, entry.name, "src");
    if (!fs.existsSync(srcDir)) continue;
    const walk = (dir, relBase) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        const rel = relBase ? `${relBase}/${item.name}` : item.name;
        if (item.isDirectory()) walk(full, rel);
        else if (item.isFile() && item.name.endsWith(".js")) {
          const text = fs.readFileSync(full, "utf8");
          if (/["'`][^"'`\n]*\broot\.md\b[^"'`\n]*["'`]/.test(text) || /\broot\.md\b/.test(text)) {
            offenders.push(`plugins/${entry.name}/src/${rel}`);
          }
        }
      }
    };
    walk(srcDir, "");
  }
  assert.deepEqual(offenders, [], `hard-coded root.md references in plugin sources: ${offenders.join(", ")}`);
});

test("shared validation table accepts valid stems and rejects invalid and reserved values", () => {
  const { helpers: H } = loadPluginWithVaultRoot("bob-ledger-tools", { missing: true });
  const { helpers: NH } = loadPluginWithVaultRoot("bob-navigation-hotkeys", { missing: true });
  const valid = [
    ["root", "root"],
    ["life", "life"],
    ["  life  ", "life"],
    ["my_life", "my_life"],
    ["top-1", "top-1"],
    ["_a", "_a"],
  ];
  const reserved = [
    "area", "project", "type", "bank", "dash", "all_time",
    "inbox", "mac_inbox", "gmail_inbox", "gkeep_inbox", "meet_inbox",
  ];
  const invalid = [
    "", "   ", "Life", "life.md", "a/b", "2026", "-life", "_123",
    42, true, false, [], {}, ...reserved,
  ];
  assert.deepEqual([...H.VAULT_ROOT_FILE_RESERVED], reserved);
  for (const helper of [H, NH]) {
    for (const [input, expected] of valid) {
      const result = helper.vaultRootValidateStem(input);
      assert.equal(result.ok, true, `expected valid: ${JSON.stringify(input)}`);
      assert.equal(result.stem, expected);
    }
    for (const input of invalid) {
      const result = helper.vaultRootValidateStem(input);
      assert.equal(result.ok, false, `expected invalid: ${JSON.stringify(input)}`);
    }
  }
});

test("config resolution handles BOB_CONFIG_FILE, XDG, home, missing, unreadable, mobile, and invalid warnings", () => {
  const { helpers: H } = loadPluginWithVaultRoot("bob-ledger-tools", { missing: true });
  const osMod = { homedir: () => "/home/u" };

  assert.equal(
    H.vaultRootExplicitConfigPath({ env: { BOB_CONFIG_FILE: "~/custom/bob.yml", XDG_CONFIG_HOME: "/xdg" }, osModule: osMod }),
    "/home/u/custom/bob.yml",
  );
  assert.equal(
    H.vaultRootExplicitConfigPath({ env: { BOB_CONFIG_FILE: "   ", XDG_CONFIG_HOME: "/xdg" }, osModule: osMod }),
    undefined,
  );

  // Precedence: BOB_CONFIG_FILE > XDG_CONFIG_HOME > ~/.config/bob/config.yml
  const fsMod = fakeFs({
    "/explicit/bob.yml": { content: "vault:\n  root_file: life\n", stat: { mtimeMs: 1, size: 22 } },
    "/xdg/bob/config.yml": { content: "vault:\n  root_file: my_life\n", stat: { mtimeMs: 2, size: 25 } },
    "/home/u/.config/bob/config.yml": { content: "vault:\n  root_file: top-1\n", stat: { mtimeMs: 3, size: 23 } },
    "/unreadable.yml": { error: "EACCES", code: "EACCES" },
    "/bad-yaml.yml": { content: ":::broken", stat: { mtimeMs: 4, size: 9 } },
    "/bad-value.yml": { content: "vault:\n  root_file: bank\n", stat: { mtimeMs: 5, size: 22 } },
    "/bad-block.yml": { content: "vault: 42\n", stat: { mtimeMs: 6, size: 10 } },
  });
  const warnings = [];
  const warn = (msg) => warnings.push(msg);

  const byBobEnv = H.vaultRootResolveConfig({
    env: { BOB_CONFIG_FILE: "/explicit/bob.yml", XDG_CONFIG_HOME: "/xdg" },
    osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(byBobEnv.stem, "life");
  assert.equal(byBobEnv.path, "life.md");
  assert.equal(byBobEnv.label, "Life");
  assert.equal(byBobEnv.configPath, "/explicit/bob.yml");

  const byXdg = H.vaultRootResolveConfig({
    env: { BOB_CONFIG_FILE: "  ", XDG_CONFIG_HOME: "/xdg" },
    osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(byXdg.stem, "my_life");
  assert.equal(byXdg.path, "my_life.md");

  const byHome = H.vaultRootResolveConfig({
    env: {}, osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(byHome.stem, "top-1");
  assert.equal(byHome.path, "top-1.md");

  // Missing, unreadable, bad YAML -> root with NO warning
  const missing = H.vaultRootResolveConfig({
    configPath: "/nope.yml", osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(missing.stem, "root");
  assert.equal(missing.invalid, false);

  const unreadable = H.vaultRootResolveConfig({
    configPath: "/unreadable.yml", osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(unreadable.stem, "root");
  assert.equal(unreadable.invalid, false);

  const badYaml = H.vaultRootResolveConfig({
    configPath: "/bad-yaml.yml", osModule: osMod, fsModule: fsMod,
    parseYaml: () => { throw new Error("syntax"); }, warn,
  });
  assert.equal(badYaml.stem, "root");
  assert.equal(badYaml.invalid, false);
  assert.equal(warnings.length, 0);

  // Invalid value and malformed vault block -> root + one warning each
  const badValue = H.vaultRootResolveConfig({
    configPath: "/bad-value.yml", osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(badValue.stem, "root");
  assert.equal(badValue.invalid, true);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /vault\.root_file/);

  const badBlock = H.vaultRootResolveConfig({
    configPath: "/bad-block.yml", osModule: osMod, fsModule: fsMod, parseYaml: parseConfigYaml, warn,
  });
  assert.equal(badBlock.stem, "root");
  assert.equal(badBlock.invalid, true);
  assert.equal(warnings.length, 2);

  // Mobile never reads fs and uses root
  let reads = 0;
  const mobile = H.vaultRootResolveConfig({
    configPath: "/explicit/bob.yml",
    Platform: { isDesktopApp: false },
    fsModule: { readFileSync: () => { reads += 1; return ""; }, statSync: () => ({ mtimeMs: 1, size: 1 }) },
    parseYaml: parseConfigYaml,
    warn,
  });
  assert.equal(mobile.stem, "root");
  assert.equal(mobile.source, "mobile");
  assert.equal(reads, 0);
});

test("module-load resolution sets identity and frozen tables for life in both plugins", () => {
  const ledger = loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  const nav = loadPluginWithVaultRoot("bob-navigation-hotkeys", { rootFile: "life" });
  for (const loaded of [ledger, nav]) {
    assert.equal(loaded.helpers.vaultRootStem(), "life");
    assert.equal(loaded.helpers.vaultRootPath(), "life.md");
    assert.equal(loaded.helpers.vaultRootLabel(), "Life");
    assert.equal(loaded.helpers.vaultRootIsPath("life.md"), true);
    assert.equal(loaded.helpers.vaultRootIsPath("./life.md"), true);
    assert.equal(loaded.helpers.vaultRootIsPath("sub/life.md"), false);
    assert.equal(loaded.helpers.vaultRootIsPath("root.md"), false);
    assert.equal(loaded.helpers.vaultRootIsPath("_generated/tag_pages/topic/root.md"), false);
    assert.equal(loaded.helpers.vaultRootIsPath("_generated/tag_pages/topic/life.md"), false);
    assert.equal(loaded.helpers.vaultRootIsLinkTarget("life"), true);
    assert.equal(loaded.helpers.vaultRootIsLinkTarget("LIFE"), true);
    assert.equal(loaded.helpers.vaultRootIsLinkTarget("life.md"), true);
    assert.equal(loaded.helpers.vaultRootIsLinkTarget("sub/life"), false);
    assert.equal(loaded.helpers.vaultRootIsLinkTarget("root"), false);
  }
  // Species table built at module load carries Life for kicker and aria-label.
  assert.equal(ledger.helpers.propertyCardSpecies("root").word, "Life");
  assert.equal(ledger.helpers.propertyCardAccessibleName("root", "Bugyi’s Obsidian"), "Life: Bugyi’s Obsidian");
});
