const assert = require("node:assert/strict");
const test = require("node:test");

const {
  NavigationHotkeysPlugin,
  helpers,
  notices,
  noticeDurations,
} = require("./navigation-hotkeys-harness.cjs");

function makePlugin(options = {}) {
  const events = [];
  const originalCalls = [];
  const command = {
    callback: (...args) => {
      events.push("reload");
      originalCalls.push(args);
    },
  };
  const files = options.files || [];
  const adapter = options.adapter || {
    queue: async (operation) => {
      events.push("drain");
      return operation();
    },
  };
  const app = {
    commands: { commands: options.commands || { "app:reload": command } },
    workspace: {
      iterateAllLeaves: (callback) => {
        for (const leaf of options.leaves || []) callback(leaf);
      },
    },
    vault: {
      adapter,
      getFiles: () => files,
      ...(options.vault || {}),
    },
    ...(options.app || {}),
  };
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.app = app;
  plugin.installSafeAppReloadHook();
  return { app, command, events, originalCalls, plugin };
}

function clearNotices() {
  notices.length = 0;
  noticeDurations.length = 0;
}

async function waitFor(predicate, timeoutMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("condition did not become true");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("install wraps app:reload, unload restores it, and leaves a later replacement alone", () => {
  const fixture = makePlugin();
  const original = fixture.plugin.safeAppReloadOriginalCallback;
  assert.notEqual(fixture.command.callback, original);
  fixture.plugin.restoreSafeAppReloadHook();
  assert.equal(fixture.command.callback, original);

  const replaced = makePlugin();
  const foreign = () => {};
  replaced.command.callback = foreign;
  replaced.plugin.restoreSafeAppReloadHook();
  assert.equal(replaced.command.callback, foreign);
});

test("a missing app:reload callback neither throws nor installs a wrapper", () => {
  const command = {};
  const fixture = makePlugin({ commands: { "app:reload": command } });
  assert.equal(command.callback, undefined);
  fixture.plugin.restoreSafeAppReloadHook();
});

test("dirty views save before the adapter drains and the original reload runs", async () => {
  clearNotices();
  const events = [];
  const dirtyView = {
    file: { path: "dirty.md" },
    dirty: true,
    data: "new",
    lastSavedData: "old",
    save: async () => {
      events.push("save:dirty");
      dirtyView.dirty = false;
      dirtyView.lastSavedData = dirtyView.data;
    },
  };
  const cleanView = {
    file: { path: "clean.md" },
    dirty: false,
    data: "same",
    lastSavedData: "same",
    save: async () => events.push("save:clean"),
  };
  const fixture = makePlugin({
    leaves: [{ view: dirtyView }, { view: cleanView }],
    vault: {
      requestSaveConfig: {
        run: async () => events.push("save:vault-config"),
      },
    },
    adapter: {
      queue: async (operation) => {
        events.push("drain");
        return operation();
      },
    },
  });
  fixture.command.callback = (...args) => {
    events.push("reload");
    fixture.originalCalls.push(args);
  };
  fixture.plugin.installSafeAppReloadHook();

  await fixture.command.callback();

  assert.deepEqual(events, [
    "save:dirty",
    "save:vault-config",
    "drain",
    "drain",
    "save:vault-config",
    "drain",
    "drain",
    "reload",
  ]);
  assert.equal(notices.length, 0);
});

test("a deferred adapter queue delays reload until its earlier operation resolves", async () => {
  clearNotices();
  let finishDrain;
  let drainCount = 0;
  const fixture = makePlugin({
    adapter: {
      queue: (operation) => {
        drainCount += 1;
        if (drainCount > 1) return Promise.resolve().then(operation);
        return new Promise((resolve, reject) => {
          finishDrain = () => Promise.resolve(operation()).then(resolve, reject);
        });
      },
    },
  });

  const pending = fixture.command.callback();
  await waitFor(() => typeof finishDrain === "function");
  assert.deepEqual(fixture.events, []);
  finishDrain();
  await pending;

  assert.equal(fixture.originalCalls.length, 1);
  assert.equal(notices.length, 0);
});

test("without adapter.queue, reload waits for file saving counters to clear", async () => {
  clearNotices();
  const file = { saving: 1 };
  const fixture = makePlugin({
    files: [file],
    adapter: {},
  });
  fixture.plugin.safeAppReloadOptions = { pollMs: 5, idleMs: 0, timeoutMs: 300 };

  const pending = fixture.command.callback();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fixture.originalCalls.length, 0);
  file.saving = 0;
  await pending;

  assert.equal(fixture.originalCalls.length, 1);
});

test("a follow-up write is picked up by another flush pass", async () => {
  clearNotices();
  const events = [];
  const firstPromise = {};
  const secondPromise = {};
  const adapter = {
    promise: firstPromise,
    queue: async (operation) => {
      events.push("drain");
      return operation();
    },
  };
  let saves = 0;
  const view = {
    file: { path: "chain.md" },
    dirty: true,
    data: "changed",
    lastSavedData: "old",
    save: async () => {
      saves += 1;
      view.dirty = false;
      view.lastSavedData = view.data;
      if (saves === 1) {
        setTimeout(() => {
          adapter.promise = secondPromise;
          view.dirty = true;
        }, 5);
      }
      events.push(`save:${saves}`);
    },
  };
  const fixture = makePlugin({
    leaves: [{ view }],
    adapter,
  });
  fixture.plugin.safeAppReloadOptions = { idleMs: 20, timeoutMs: 500 };
  fixture.command.callback = () => events.push("reload");
  fixture.plugin.installSafeAppReloadHook();

  await fixture.command.callback();

  assert.equal(saves, 2);
  assert.deepEqual(events, ["save:1", "drain", "save:2", "drain", "drain", "reload"]);
});

test("a rejected save holds reload with a path notice; a second trigger forces it", async () => {
  clearNotices();
  const view = {
    file: { path: "broken.md" },
    dirty: true,
    data: "new",
    lastSavedData: "old",
    save: async () => {
      view.dirty = false;
      view.lastSavedData = view.data;
      throw new Error("disk error");
    },
  };
  const fixture = makePlugin({ leaves: [{ view }] });

  await fixture.command.callback();
  assert.equal(fixture.originalCalls.length, 0);
  assert.match(notices[0], /Reload held: could not save broken\.md/);
  assert.equal(noticeDurations[0], 0);

  fixture.command.callback();
  assert.equal(fixture.originalCalls.length, 1);
  fixture.plugin.restoreSafeAppReloadHook();
});

test("a timed out flush holds reload and a second trigger forces it", async () => {
  clearNotices();
  const fixture = makePlugin({
    adapter: { queue: () => new Promise(() => {}) },
  });
  fixture.plugin.safeAppReloadTimeoutMs = 15;

  await fixture.command.callback();
  assert.equal(fixture.originalCalls.length, 0);
  assert.match(notices[0], /Reload held: a save is still running/);
  fixture.command.callback();
  assert.equal(fixture.originalCalls.length, 1);
  fixture.plugin.restoreSafeAppReloadHook();
});

test("a second trigger during a pending flush forces reload and the first flush is ignored", async () => {
  clearNotices();
  const fixture = makePlugin();
  fixture.plugin.safeAppReloadOptions = { idleMs: 50, timeoutMs: 500 };

  const pending = fixture.command.callback();
  fixture.command.callback();
  assert.equal(fixture.originalCalls.length, 1);
  await pending;
  assert.equal(fixture.originalCalls.length, 1);
  assert.equal(notices.length, 0);
});

test("an empty flush reloads promptly without a notice", async () => {
  clearNotices();
  const fixture = makePlugin();
  const started = Date.now();

  await fixture.command.callback();

  assert.equal(fixture.originalCalls.length, 1);
  assert.ok(Date.now() - started < 300);
  assert.equal(notices.length, 0);
});

test("the dirty-view and pass-clean helpers match the reload flush rules", () => {
  assert.equal(helpers.isSafeAppReloadViewDirty({ file: {}, dirty: true, save() {} }), true);
  assert.equal(
    helpers.isSafeAppReloadViewDirty({
      file: {},
      dirty: false,
      saving: 0,
      data: "same",
      lastSavedData: "same",
      save() {},
    }),
    false,
  );
  assert.equal(
    helpers.evaluateSafeAppReloadPass({
      savedViewCount: 0,
      tracksAdapterPromise: true,
      adapterPromiseBeforeIdle: "same",
      adapterPromiseAfterIdle: "same",
    }),
    true,
  );
  assert.equal(
    helpers.evaluateSafeAppReloadPass({
      savedViewCount: 1,
      tracksAdapterPromise: false,
    }),
    false,
  );
});
