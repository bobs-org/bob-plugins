const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const builderModule = import("./build-plugins.mjs");
const parityModule = import("./check-split-parity.mjs");

const fixtureRoots = new Set();
test.after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

function fixture(files, manifest = Object.keys(files)) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bob-plugin-build-test-"));
  const pluginRoot = path.join(root, "plugins", "fixture-plugin");
  const srcRoot = path.join(pluginRoot, "src");
  mkdirSync(srcRoot, { recursive: true });
  for (const [relativePath, content] of Object.entries(files)) {
    const filename = path.join(srcRoot, ...relativePath.split("/"));
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, content);
  }
  writeFileSync(
    path.join(srcRoot, "fragments.json"),
    typeof manifest === "string" ? manifest : JSON.stringify(manifest, null, 2),
  );
  fixtureRoots.add(root);
  return {
    root,
    srcRoot,
    outputPath: path.join(pluginRoot, "main.js"),
  };
}

function quiet(callback) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return callback();
  } finally {
    console.log = originalLog;
  }
}

function assertCheckFailureIsReadOnly(buildPlugins, root, outputPath, expression) {
  const before = existsSync(outputPath) ? readFileSync(outputPath) : null;
  assert.throws(() => quiet(() => buildPlugins(root, { check: true })), expression);
  const after = existsSync(outputPath) ? readFileSync(outputPath) : null;
  if (before === null) {
    assert.equal(after, null, "read-only failure must not create main.js");
  } else {
    assert.deepEqual(after, before, "read-only failure must not edit main.js");
  }
}

test("manifest order is authoritative and fragments share one lexical scope", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture(
    {
      "z-first.js": 'const shared = 42; globalThis.order = ["first"];\n',
      "a-second.js": 'globalThis.order.push("second"); globalThis.value = shared;\n',
    },
    ["z-first.js", "a-second.js"],
  );
  quiet(() => buildPlugins(repo.root));
  const output = readFileSync(repo.outputPath, "utf8");
  assert.ok(output.indexOf("src/z-first.js") < output.indexOf("src/a-second.js"));
  const context = {};
  vm.runInNewContext(output, context);
  assert.deepEqual(Array.from(context.order), ["first", "second"]);
  assert.equal(context.value, 42);
});

test("builds are deterministic and build:check is read-only on success", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture({ "one.js": "globalThis.built = true;\n" });
  quiet(() => buildPlugins(repo.root));
  const first = readFileSync(repo.outputPath);
  quiet(() => buildPlugins(repo.root));
  const second = readFileSync(repo.outputPath);
  assert.deepEqual(second, first);
  quiet(() => buildPlugins(repo.root, { check: true }));
  assert.deepEqual(readFileSync(repo.outputPath), first);
});

test("read-only check rejects changed fragments and edited generated output", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture({ "one.js": "globalThis.value = 1;\n" });
  quiet(() => buildPlugins(repo.root));
  const originalOutput = readFileSync(repo.outputPath);
  writeFileSync(path.join(repo.srcRoot, "one.js"), "globalThis.value = 2;\n");
  assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /stale generated bundle/);
  assert.deepEqual(readFileSync(repo.outputPath), originalOutput);

  writeFileSync(path.join(repo.srcRoot, "one.js"), "globalThis.value = 1;\n");
  writeFileSync(repo.outputPath, Buffer.from("hand edit\n"));
  const handEdited = readFileSync(repo.outputPath);
  assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /stale generated bundle/);
  assert.deepEqual(readFileSync(repo.outputPath), handEdited);
});

test("check rejects a missing generated bundle without writing it", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture({ "one.js": "const value = 1;\n" });
  assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /missing generated bundle/);
});

test("fragment line limit is enforced before writing output", async () => {
  const { buildPlugins } = await builderModule;
  const body = Array.from({ length: 1001 }, () => "// line").join("\n") + "\n";
  const repo = fixture({ "large.js": body });
  assert.throws(() => quiet(() => buildPlugins(repo.root)), /has 1001 lines; limit is 1000/);
  assert.equal(existsSync(repo.outputPath), false);
});

test("fragment syntax errors are rejected before writing output", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture({
    "bad.js": "const first = 1;\nconst second = 2;\nconst broken = ;\nconst fourth = 4;\n",
  });
  assert.throws(() => quiet(() => buildPlugins(repo.root)), (error) => {
    assert.match(error.message, /src\/bad\.js does not parse under Node/);
    assert.match(error.message, /bad\.js:3\b/);
    assert.match(error.message, /const broken = ;/);
    return true;
  });
  assert.equal(existsSync(repo.outputPath), false);
});

test("assembled bundle syntax errors are rejected before writing output", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture(
    {
      "first.js": "const duplicateName = 1;\n",
      "second.js": "const duplicateName = 2;\n",
    },
    ["first.js", "second.js"],
  );
  assert.throws(() => quiet(() => buildPlugins(repo.root)), (error) => {
    assert.match(error.message, /assembled main\.js does not parse under Node/);
    assert.match(error.message, /assembled main\.js:\d+/);
    assert.match(error.message, /already been declared/);
    return true;
  });
  assert.equal(existsSync(repo.outputPath), false);
});

test("syntax check matches CommonJS module wrapper scope", async () => {
  const { buildPlugins } = await builderModule;
  const topLevelReturn = fixture({
    "early-return.js": "if (false) return;\nconst ok = 1;\n",
  });
  quiet(() => buildPlugins(topLevelReturn.root));
  assert.equal(existsSync(topLevelReturn.outputPath), true);

  const shadowedRequire = fixture({
    "shadow-require.js": "const require = 1;\n",
  });
  assert.throws(() => quiet(() => buildPlugins(shadowedRequire.root)), (error) => {
    assert.match(error.message, /src\/shadow-require\.js does not parse under Node/);
    assert.match(error.message, /shadow-require\.js:1\b/);
    assert.match(error.message, /already been declared/);
    return true;
  });
  assert.equal(existsSync(shadowedRequire.outputPath), false);
});

test("build and build:check neither spawn child processes nor execute plugin code", async () => {
  const { buildPlugins } = await builderModule;
  const repo = fixture(
    {
      "first.js": 'const sentinel = "never-run";\nthrow new Error("plugin executed");\n',
      "second.js": "void sentinel;\n",
    },
    ["first.js", "second.js"],
  );
  const launchNames = ["exec", "execFile", "execFileSync", "execSync", "fork", "spawn", "spawnSync"];
  const originals = {};
  let launches = 0;
  for (const name of launchNames) {
    originals[name] = childProcess[name];
    childProcess[name] = function countedLaunch(...args) {
      launches += 1;
      return originals[name].apply(this, args);
    };
  }
  syncBuiltinESMExports();
  try {
    quiet(() => buildPlugins(repo.root));
    assert.equal(launches, 0, "build must not launch child processes");
    quiet(() => buildPlugins(repo.root, { check: true }));
    assert.equal(launches, 0, "build:check must not launch child processes");
  } finally {
    for (const name of launchNames) {
      childProcess[name] = originals[name];
    }
    syncBuiltinESMExports();
  }
});

test("malformed, empty, duplicate, and traversal manifests are rejected read-only", async (t) => {
  const { buildPlugins } = await builderModule;
  const cases = [
    ["invalid JSON", "{", /not valid JSON/],
    ["empty manifest", "[]", /nonempty JSON array/],
    ["non-array manifest", '{"fragment":"one.js"}', /nonempty JSON array/],
    ["duplicate entries", ["one.js", "one.js"], /duplicate fragment entry/],
    ["traversal entry", ["../outside.js"], /normalized relative path under src/],
    ["absolute entry", [path.resolve("/outside.js")], /normalized relative path under src/],
  ];
  for (const [name, manifest, expected] of cases) {
    await t.test(name, () => {
      const repo = fixture({ "one.js": "const value = 1;\n" }, manifest);
      assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, expected);
    });
  }
});

test("missing and omitted fragments are rejected read-only", async (t) => {
  const { buildPlugins } = await builderModule;
  await t.test("missing manifest entry", () => {
    const repo = fixture({}, ["missing.js"]);
    assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /missing fragment/);
  });
  await t.test("unlisted JavaScript source", () => {
    const repo = fixture(
      { "listed.js": "const listed = 1;\n", "omitted.js": "const omitted = 2;\n" },
      ["listed.js"],
    );
    assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /omitted from manifest/);
  });
});

test("uninstalled mixin classes are rejected until an install fragment lists them", async () => {
  const { buildPlugins } = await builderModule;
  const files = {
    "orphan-mixin.js": "class OrphanMixin {}\n",
    "install-methods.js": "const mixins = [];\n",
  };
  const repo = fixture(files, ["orphan-mixin.js", "install-methods.js"]);
  assertCheckFailureIsReadOnly(
    buildPlugins,
    repo.root,
    repo.outputPath,
    /\[fixture-plugin\] mixin classes no install fragment lists: OrphanMixin \(src\/orphan-mixin.js\)/,
  );
  writeFileSync(
    path.join(repo.srcRoot, "install-methods.js"),
    "const mixins = [OrphanMixin];\n",
  );
  quiet(() => buildPlugins(repo.root));
  assert.equal(existsSync(repo.outputPath), true);
});

test("escaping fragment symlinks are rejected read-only", async (t) => {
  const { buildPlugins } = await builderModule;
  const repo = fixture({});
  const outsidePath = path.join(repo.root, "outside.js");
  writeFileSync(outsidePath, "const outside = true;\n");
  symlinkSync(outsidePath, path.join(repo.srcRoot, "escape.js"));
  writeFileSync(
    path.join(repo.srcRoot, "fragments.json"),
    JSON.stringify(["escape.js"]),
  );
  assertCheckFailureIsReadOnly(buildPlugins, repo.root, repo.outputPath, /symlink escapes src/);
});

test("parity comparator identifies changed helper and plugin methods", async () => {
  const { comparePluginExports } = await parityModule;
  class BasePlugin {
    method() {
      return "base";
    }
  }
  BasePlugin.helpers = {
    helper() {
      return "base";
    },
  };
  class BuiltPlugin {
    method() {
      return "built";
    }
  }
  BuiltPlugin.helpers = {
    helper() {
      return "built";
    },
  };
  const mismatches = comparePluginExports(BasePlugin, BuiltPlugin);
  assert.ok(mismatches.includes("helpers.helper source differs"));
  assert.ok(mismatches.includes("default export.prototype.method source differs"));
});

test("parity comparator accepts a mixin-split helper class but not a changed method or superclass", async () => {
  const { comparePluginExports } = await parityModule;
  function exportWith(Helper) {
    class Plugin {}
    Plugin.helpers = { Picker: Helper };
    return Plugin;
  }
  class BaseParent {}
  const base = exportWith(
    class Picker extends BaseParent {
      constructor() {
        super();
        this.stage = "card";
      }
      first() {
        return 1;
      }
      second() {
        return 2;
      }
    },
  );
  function splitPicker(Parent, secondBody) {
    const Picker = class Picker extends Parent {
      constructor() {
        super();
        this.stage = "card";
      }
      first() {
        return 1;
      }
    };
    Object.defineProperty(Picker.prototype, "second", {
      value: secondBody,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    return Picker;
  }
  const options = { additionalSplitHelpers: ["Picker"] };

  class BuiltParent {}
  Object.defineProperty(BuiltParent, "name", { value: "BaseParent" });
  const split = exportWith(
    splitPicker(BuiltParent, {
      second() {
        return 2;
      },
    }.second),
  );
  assert.deepEqual(comparePluginExports(base, split, options), []);
  assert.ok(
    comparePluginExports(base, split).includes("helpers.Picker source differs"),
    "without --split-helper the whole class source is compared",
  );

  const changed = exportWith(
    splitPicker(BuiltParent, {
      second() {
        return 3;
      },
    }.second),
  );
  assert.ok(
    comparePluginExports(base, changed, options).includes(
      "helpers.Picker.prototype.second source differs",
    ),
  );

  class OtherParent {}
  const reparented = exportWith(
    splitPicker(OtherParent, {
      second() {
        return 2;
      },
    }.second),
  );
  assert.ok(
    comparePluginExports(base, reparented, options).includes(
      "helpers.Picker superclass differs (base: BaseParent; built: OtherParent)",
    ),
  );
});

// A mixin class that no install fragment lists never reaches the plugin
// prototype, so its methods (and the hooks that probe for them with
// `typeof this.method === "function"`) silently do nothing. That is how the
// period stats strip shipped without its `bob-stats-strip` fence.
test("every committed plugin installs each mixin class its fragments define", () => {
  const pluginsRoot = path.join(__dirname, "..", "plugins");
  const { readdirSync } = require("node:fs");
  let checked = 0;
  for (const plugin of readdirSync(pluginsRoot)) {
    const srcRoot = path.join(pluginsRoot, plugin, "src");
    const manifestPath = path.join(srcRoot, "fragments.json");
    if (!existsSync(manifestPath)) continue;
    const fragments = JSON.parse(readFileSync(manifestPath, "utf8"));
    const defined = new Set();
    let installSource = "";
    for (const fragment of fragments) {
      const source = readFileSync(path.join(srcRoot, ...fragment.split("/")), "utf8");
      for (const match of source.matchAll(/^class ([A-Za-z0-9_]+Mixin)\b/gm)) defined.add(match[1]);
      if (/install/i.test(path.basename(fragment))) installSource += "\n" + source;
    }
    if (!defined.size) continue;
    checked += 1;
    const missing = [...defined].filter((name) => !new RegExp("\\b" + name + "\\b").test(installSource));
    assert.deepEqual(missing, [], `${plugin} defines mixins that no install fragment lists`);
  }
  assert.ok(checked >= 1, "at least one plugin defines mixins");
});
