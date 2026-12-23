// Guard: unit/perf processes cannot see the real vault or state.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const SENTINEL_VAULT = "/definitely/missing/bob-plugins-test-vault";
const REPO_ROOT = path.join(__dirname, "..");
const PLUGIN_BOOTING_HARNESSES = [
  "scripts/block-id-prompt-harness.cjs",
  "scripts/command-mode-harness.cjs",
  "scripts/ledger-tools-harness.cjs",
  "scripts/navigation-dependencies-stage-harness.cjs",
  "scripts/navigation-hotkeys-harness.cjs",
  "scripts/navigation-review-gestures-harness.cjs",
  "scripts/task-status-cycler-harness.cjs",
];

test("unit and perf processes pin a missing vault and tmp state", () => {
  assert.equal(process.env.BOB_DIR, SENTINEL_VAULT);
  assert.ok(
    typeof process.env.XDG_STATE_HOME === "string"
      && process.env.XDG_STATE_HOME.startsWith(os.tmpdir()),
    `XDG_STATE_HOME ${process.env.XDG_STATE_HOME} is under os.tmpdir()`,
  );
});

test("no process sees the user's own config", () => {
  const config = process.env.XDG_CONFIG_HOME;
  assert.ok(
    typeof config === "string" && config.startsWith(os.tmpdir()),
    `XDG_CONFIG_HOME ${config} is under os.tmpdir()`,
  );
  assert.deepEqual(fs.readdirSync(config), []);
  assert.equal(process.env.BOB_CONFIG_FILE, undefined);

  // Whatever the shell exports, the empty folder wins.
  const child = spawnSync(
    process.execPath,
    [
      "--require",
      path.join(__dirname, "hermetic-bob-env.cjs"),
      "--print",
      "JSON.stringify([process.env.XDG_CONFIG_HOME, process.env.BOB_CONFIG_FILE ?? null])",
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        XDG_CONFIG_HOME: "/home/somebody/.config",
        BOB_CONFIG_FILE: "/home/somebody/config.yml",
      },
    },
  );
  assert.equal(child.status, 0, child.stderr);
  const [folder, file] = JSON.parse(child.stdout);
  assert.ok(folder.startsWith(path.join(os.tmpdir(), "bob-plugins-test-config-")), folder);
  assert.deepEqual(fs.readdirSync(folder), []);
  assert.equal(file, null);
  fs.rmdirSync(folder);
});

test("test:unit and test:perf preload the hermetic env", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  for (const script of ["test:unit", "test:perf"]) {
    const command = pkg.scripts[script];
    assert.ok(
      command.includes("--require ./scripts/hermetic-bob-env.cjs"),
      `${script} preloads hermetic-bob-env.cjs: ${command.slice(0, 80)}…`,
    );
  }
});

test("plugin-booting harnesses require the hermetic env", () => {
  for (const relative of PLUGIN_BOOTING_HARNESSES) {
    const source = fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
    assert.ok(
      source.includes('require("./hermetic-bob-env.cjs")'),
      `${relative} requires hermetic-bob-env.cjs`,
    );
  }
});
