const test = require("node:test");
const assert = require("node:assert/strict");
const { helpers } = require("./bob-snippets-test-helpers.cjs");

const validExport = {
  schema_version: 1,
  profile: "obsidian",
  revision: "sha256:test",
  tab_mode: "all",
  entries: [
    {
      trigger: "fe",
      canonical: "fe",
      match: "word",
      text: "for example",
      stops_utf16: [],
      exit_utf16: 11,
      direct_tab: true,
      description: null,
    },
  ],
};

function fakeFs(files, extra = {}) {
  const watches = [];
  return {
    files,
    watches,
    existsSync(filePath) {
      return Object.prototype.hasOwnProperty.call(files, filePath);
    },
    statSync(filePath) {
      const entry = files[filePath];
      if (!entry) {
        const error = new Error("ENOENT " + filePath);
        error.code = "ENOENT";
        throw error;
      }
      return extra.statSync ? extra.statSync(filePath, entry) : entry.stat;
    },
    watch(dir, opts, cb) {
      assert.equal(opts && opts.persistent, false);
      const watcher = {
        dir,
        cb,
        closed: false,
        close() { this.closed = true; },
      };
      watches.push(watcher);
      return watcher;
    },
  };
}

test("executable resolver expands ~, requires an absolute override, then walks candidates", () => {
  const home = "/home/b";
  const exists = new Set([home + "/.local/bin/snipstop"]);
  const found = helpers.snippetsResolveExecutable("", {
    home,
    existsSync: (candidate) => exists.has(candidate),
  });
  assert.equal(found.path, home + "/.local/bin/snipstop");
  assert.equal(found.source, "candidate");
  assert.deepEqual(found.tried, [
    home + "/.cargo/bin/snipstop",
    home + "/.local/bin/snipstop",
  ]);

  const override = helpers.snippetsResolveExecutable("~/bin/snipstop", {
    home,
    existsSync: (candidate) => candidate === home + "/bin/snipstop",
  });
  assert.equal(override.path, home + "/bin/snipstop");
  assert.equal(override.source, "config");

  const relative = helpers.snippetsResolveExecutable("bin/snipstop", { home, existsSync: () => true });
  assert.equal(relative.error, "not-absolute");

  const missing = helpers.snippetsResolveExecutable("", { home, existsSync: () => false });
  assert.equal(missing.path, "snipstop");
  assert.equal(missing.source, "path");
  assert.ok(missing.env.PATH.includes(home + "/.cargo/bin"));
});

test("config path uses override, SNIPSTOP_CONFIG, then XDG, then ~/.config", () => {
  assert.equal(
    helpers.snippetsResolveConfigPath("~/snip.yml", { home: "/home/b", env: {} }),
    "/home/b/snip.yml",
  );
  assert.equal(
    helpers.snippetsResolveConfigPath("", { home: "/home/b", env: { SNIPSTOP_CONFIG: "/tmp/s.yml" } }),
    "/tmp/s.yml",
  );
  assert.equal(
    helpers.snippetsResolveConfigPath("", { home: "/home/b", env: { XDG_CONFIG_HOME: "/xdg" } }),
    "/xdg/snipstop/snippets.yml",
  );
  assert.equal(
    helpers.snippetsResolveConfigPath("", { home: "/home/b", env: {} }),
    "/home/b/.config/snipstop/snippets.yml",
  );
});

test("reload pairs check --strict with export and installs a cli snapshot", async () => {
  const calls = [];
  const files = {
    "/home/b/.cargo/bin/snipstop": { stat: { dev: 1, ino: 1, size: 10, mtimeMs: 1 } },
    "/home/b/.config/snipstop/snippets.yml": { stat: { dev: 1, ino: 2, size: 20, mtimeMs: 5 } },
  };
  const fs = fakeFs(files);
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    fs,
    existsSync: (p) => fs.existsSync(p),
    statSync: (p) => fs.statSync(p),
    execFile(binary, args, opts, cb) {
      calls.push({ binary, args: args.slice(), env: opts.env });
      if (args[0] === "check") cb(null, JSON.stringify({ ok: true, command: "check" }), "");
      else cb(null, JSON.stringify({ ...validExport, profile: args[2] }), "");
    },
  });
  await store.reload();
  assert.equal(store.status.kind, "ok");
  assert.equal(store.snapshot.source, "cli");
  assert.equal(store.snapshot.wordMap.get("fe").text, "for example");
  assert.equal(store.sase.status.kind, "ok");
  assert.equal(store.sase.snapshot.profile, "sase");
  assert.equal(calls.length, 4);
  for (const scope of ["obsidian", "sase"]) {
    const pair = calls.filter(call => call.args[2] === scope);
    assert.deepEqual(pair.map(call => call.args), [
      ["check", "--scope", scope, "--strict", "--json"],
      ["export", "--scope", scope, "--format", "json", "--offsets", "utf16"],
    ]);
  }
  assert.ok(!calls[0].args.includes("--project-dir"));
  assert.ok(calls[0].args.includes("--json"));
});

test("a mid-save stat race retries once then succeeds", async () => {
  let stats = 0;
  let checks = 0;
  const files = {
    "/opt/homebrew/bin/snipstop": { stat: { dev: 1, ino: 1, size: 1, mtimeMs: 1 } },
    "/home/b/.config/snipstop/snippets.yml": { stat: { dev: 1, ino: 2, size: 10, mtimeMs: 1 } },
  };
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    existsSync: (p) => Object.prototype.hasOwnProperty.call(files, p),
    statSync(p) {
      if (p.endsWith("snippets.yml")) {
        stats += 1;
        // First pair races (1 then 2); the retry pair is stable at 2.
        return { dev: 1, ino: 2, size: 10, mtimeMs: stats === 1 ? 1 : 2 };
      }
      return files[p].stat;
    },
    execFile(binary, args, opts, cb) {
      if (args[0] === "check" && args[2] === "sase") return cb(null, '{"ok":true}', "");
      if (args[0] === "check") {
        checks += 1;
        cb(null, JSON.stringify({ ok: true }), "");
      } else cb(null, JSON.stringify({ ...validExport, profile: args[2] }), "");
    },
  });
  await store.reload();
  assert.equal(store.status.kind, "ok");
  assert.equal(store.sase.status.kind, "ok");
  assert.equal(checks, 2);
});

test("single-flight reload coalesces a second call into one queued refresh", async () => {
  const files = {
    "/usr/local/bin/snipstop": { stat: { dev: 1, ino: 1, size: 1, mtimeMs: 1 } },
    "/home/b/.config/snipstop/snippets.yml": { stat: { dev: 1, ino: 2, size: 10, mtimeMs: 1 } },
  };
  let checks = 0;
  const gates = [];
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    existsSync: (p) => Object.prototype.hasOwnProperty.call(files, p),
    statSync: (p) => files[p].stat,
    execFile(binary, args, opts, cb) {
      if (args[0] === "check" && args[2] === "sase") return cb(null, '{"ok":true}', "");
      if (args[0] === "check") {
        checks += 1;
        gates.push(cb);
      } else cb(null, JSON.stringify({ ...validExport, profile: args[2] }), "");
    },
  });
  function waitForGate(count) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const tick = () => {
        if (gates.length >= count) {
          resolve();
          return;
        }
        if (Date.now() - start > 2000) {
          reject(new Error("timed out waiting for check gate " + count));
          return;
        }
        setImmediate(tick);
      };
      tick();
    });
  }
  const first = store.reload();
  await waitForGate(1);
  const second = store.reload();
  assert.equal(store.queued, true);
  assert.equal(checks, 1);
  gates[0](null, JSON.stringify({ ok: true }), "");
  await waitForGate(2);
  assert.equal(checks, 2);
  gates[1](null, JSON.stringify({ ok: true }), "");
  await first;
  await second;
  assert.equal(store.status.kind, "ok");
  assert.equal(store.queued, false);
});

test("broken check output retains the last-good snapshot as stale", async () => {
  let mode = "ok";
  const files = {
    "/usr/local/bin/snipstop": { stat: { dev: 1, ino: 1, size: 1, mtimeMs: 1 } },
    "/home/b/.config/snipstop/snippets.yml": { stat: { dev: 1, ino: 2, size: 10, mtimeMs: 1 } },
  };
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    existsSync: (p) => Object.prototype.hasOwnProperty.call(files, p),
    statSync: (p) => files[p].stat,
    execFile(binary, args, opts, cb) {
      if (mode === "ok") {
        if (args[0] === "check") cb(null, JSON.stringify({ ok: true }), "");
        else cb(null, JSON.stringify({ ...validExport, profile: args[2] }), "");
        return;
      }
      if (args[0] === "check") cb(new Error("fail"), JSON.stringify({ ok: false, errors: [{ code: "x" }] }), "");
      else cb(new Error("no"), "", "should not export");
    },
  });
  await store.reload();
  assert.equal(store.snapshot.wordMap.get("fe").text, "for example");
  mode = "bad";
  await store.reload();
  assert.equal(store.status.kind, "stale");
  assert.equal(store.snapshot.wordMap.get("fe").text, "for example");
  assert.equal(store.snapshot.source, "cli");
});

test("nonzero export cannot install parseable stdout over the last good catalog", async () => {
  let fail = false;
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    existsSync: () => true,
    statSync: () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
    execFile(binary, args, opts, cb) {
      if (args[0] === "check") return cb(null, '{"ok":true}', "");
      if (!fail) return cb(null, JSON.stringify(validExport), "");
      cb(Object.assign(new Error("export failed"), { code: 1 }),
        JSON.stringify({ ...validExport, revision: "partial" }), "");
    },
  });
  await store.reload();
  assert.equal(store.status.kind, "ok");
  const good = store.snapshot;
  fail = true;
  await store.reload();
  assert.deepEqual(store.status, { kind: "stale", reason: "export-failed" });
  assert.equal(store.snapshot, good);
});

test("a missing CLI installs the built-in -- fallback", async () => {
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    existsSync: (p) => p.endsWith("snippets.yml"),
    statSync: () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
    execFile(binary, args, opts, cb) {
      const error = new Error("not found");
      error.code = "ENOENT";
      cb(error, "", "");
    },
  });
  await store.reload();
  assert.equal(store.status.kind, "fallback");
  assert.equal(store.snapshot.source, "fallback");
  assert.equal(store.snapshot.suffixEntries[0].trigger, "--");
});

test("parent-directory watch debounces at 250ms and tears down without polling", async () => {
  const files = {
    "/home/b/.cargo/bin/snipstop": { stat: { dev: 1, ino: 1, size: 1, mtimeMs: 1, isDirectory() { return false; } } },
    "/home/b/.config": { stat: { dev: 1, ino: 3, size: 0, mtimeMs: 1, isDirectory() { return true; } } },
    "/home/b/.config/snipstop/snippets.yml": { stat: { dev: 1, ino: 2, size: 10, mtimeMs: 1, isDirectory() { return false; } } },
  };
  const fs = fakeFs(files);
  const timers = [];
  const store = helpers.snippetsCreateStore({
    home: "/home/b",
    env: {},
    fs,
    existsSync: (p) => fs.existsSync(p),
    statSync: (p) => fs.statSync(p),
    watch: (dir, opts, cb) => fs.watch(dir, opts, cb),
    setTimeout(fn, ms) {
      const timer = { fn, ms, id: timers.length };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      timer.cleared = true;
    },
    execFile(binary, args, opts, cb) {
      if (args[0] === "check") cb(null, JSON.stringify({ ok: true }), "");
      else cb(null, JSON.stringify({ ...validExport, profile: args[2] }), "");
    },
  });
  store.startWatch();
  assert.equal(fs.watches.length, 1);
  assert.equal(fs.watches[0].closed, false);
  fs.watches[0].cb("change", "snippets.yml");
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, helpers.SNIPPETS_WATCH_DEBOUNCE_MS);
  store.dispose();
  assert.ok(fs.watches.every((watcher) => watcher.closed));
  assert.equal(timers[0].cleared, true);
  assert.equal(store.disposed, true);
});

test("a failing scope cannot replace or stale the other scope on a shared reload", async () => {
  let failed = "sase";
  let revision = 0;
  const store = helpers.snippetsCreateStore({
    settings: { configPath: "/tmp/custom.yml" },
    existsSync: () => true,
    statSync: () => ({ dev: 1, ino: 1, size: 1, mtimeMs: 1 }),
    execFile(binary, args, opts, cb) {
      const profile = args[2];
      assert.deepEqual(args.slice(-2), ["--config", "/tmp/custom.yml"]);
      if (args[0] === "check") return cb(null, JSON.stringify({ ok: profile !== failed }), "");
      cb(null, JSON.stringify({ ...validExport, profile, revision: String(revision) }), "");
    },
  });
  await store.reload();
  assert.equal(store.status.kind, "ok");
  assert.equal(store.sase.status.kind, "fallback");
  assert.equal(store.sase.snapshot.profile, "sase");
  failed = "obsidian";
  revision++;
  await store.reload();
  assert.equal(store.status.kind, "stale");
  assert.equal(store.snapshot.revision, "0");
  assert.equal(store.sase.status.kind, "ok");
  const good = store.sase.snapshot;
  failed = "sase";
  revision++;
  await store.reload();
  assert.equal(store.snapshot.revision, "2");
  assert.equal(store.status.kind, "ok");
  assert.deepEqual(store.sase.status, { kind: "stale", reason: "check-failed" });
  assert.equal(store.sase.snapshot, good);
});
