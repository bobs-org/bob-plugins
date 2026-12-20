const SAFE_APP_RELOAD_TIMEOUT_MS = 4000;
const SAFE_APP_RELOAD_HOLD_MS = 10000;
const SAFE_APP_RELOAD_IDLE_MS = 100;
const SAFE_APP_RELOAD_POLL_MS = 50;
const SAFE_APP_RELOAD_MAX_PASSES = 3;

function isSafeAppReloadViewDirty(view) {
  return Boolean(
    view &&
      view.file &&
      typeof view.save === "function" &&
      (view.dirty || view.saving || view.data !== view.lastSavedData),
  );
}

function evaluateSafeAppReloadPass({
  savedViewCount,
  tracksAdapterPromise,
  adapterPromiseBeforeIdle,
  adapterPromiseAfterIdle,
}) {
  return (
    savedViewCount === 0 &&
    (!tracksAdapterPromise || adapterPromiseBeforeIdle === adapterPromiseAfterIdle)
  );
}

function makeSafeAppReloadError(message, options = {}) {
  const error = new Error(message, options.cause ? { cause: options.cause } : undefined);
  error.filePath = options.filePath;
  error.timedOut = Boolean(options.timedOut || (options.cause && options.cause.timedOut));
  return error;
}

function delaySafeAppReload(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertSafeAppReloadTime(deadline) {
  if (Date.now() >= deadline) {
    throw makeSafeAppReloadError("the save flush timed out", { timedOut: true });
  }
}

async function awaitSafeAppReloadWork(work, deadline) {
  assertSafeAppReloadTime(deadline);
  const remaining = deadline - Date.now();
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          makeSafeAppReloadError("the save flush timed out", { timedOut: true }),
        ),
      remaining,
    );
  });
  try {
    return await Promise.race([Promise.resolve(work), timeout]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function saveSafeAppReloadViews(app, deadline) {
  const workspace = app && app.workspace;
  if (!workspace || typeof workspace.iterateAllLeaves !== "function") {
    throw makeSafeAppReloadError("Obsidian's open-note list is unavailable");
  }

  const dirtyViews = [];
  workspace.iterateAllLeaves((leaf) => {
    const view = leaf && leaf.view;
    if (isSafeAppReloadViewDirty(view)) dirtyViews.push(view);
  });

  for (const view of dirtyViews) {
    const filePath = view.file && view.file.path;
    try {
      await awaitSafeAppReloadWork(Promise.resolve().then(() => view.save()), deadline);
    } catch (cause) {
      throw makeSafeAppReloadError(
        `saving ${filePath || "an open note"} failed`,
        { cause, filePath },
      );
    }
  }
  return dirtyViews.length;
}

async function runSafeAppReloadConfigSave(app, owner, deadline) {
  const requestSaveConfig = owner && owner.requestSaveConfig;
  if (!requestSaveConfig || typeof requestSaveConfig.run !== "function") return;
  try {
    await awaitSafeAppReloadWork(
      Promise.resolve().then(() => requestSaveConfig.run()),
      deadline,
    );
  } catch (cause) {
    throw makeSafeAppReloadError(`saving ${app} config failed`, { cause });
  }
}

async function drainSafeAppReloadAdapter(app, deadline, pollMs) {
  const vault = app && app.vault;
  const adapter = vault && vault.adapter;
  if (adapter && typeof adapter.queue === "function") {
    try {
      await awaitSafeAppReloadWork(
        Promise.resolve().then(() => adapter.queue(async () => {})),
        deadline,
      );
    } catch (cause) {
      if (cause && cause.timedOut) throw cause;
      throw makeSafeAppReloadError("the vault adapter did not drain", { cause });
    }
    return;
  }

  if (!vault || typeof vault.getFiles !== "function") {
    throw makeSafeAppReloadError("Obsidian's save status is unavailable");
  }
  while (vault.getFiles().some((file) => Number(file && file.saving) > 0)) {
    await awaitSafeAppReloadWork(delaySafeAppReload(pollMs), deadline);
  }
}

async function flushSafeAppReload(app, options = {}) {
  const timeoutMs = options.timeoutMs ?? SAFE_APP_RELOAD_TIMEOUT_MS;
  const idleMs = options.idleMs ?? SAFE_APP_RELOAD_IDLE_MS;
  const pollMs = options.pollMs ?? SAFE_APP_RELOAD_POLL_MS;
  const maxPasses = options.maxPasses ?? SAFE_APP_RELOAD_MAX_PASSES;
  const deadline = Date.now() + timeoutMs;
  const adapter = app && app.vault && app.vault.adapter;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    const savedViewCount = await saveSafeAppReloadViews(app, deadline);
    await runSafeAppReloadConfigSave("vault", app && app.vault, deadline);
    await runSafeAppReloadConfigSave(
      "internal plugin",
      app && app.internalPlugins,
      deadline,
    );
    await runSafeAppReloadConfigSave("community plugin", app && app.plugins, deadline);
    await drainSafeAppReloadAdapter(app, deadline, pollMs);

    const tracksAdapterPromise = Boolean(adapter && "promise" in adapter);
    const adapterPromiseBeforeIdle = tracksAdapterPromise ? adapter.promise : undefined;
    await awaitSafeAppReloadWork(delaySafeAppReload(idleMs), deadline);
    const adapterPromiseAfterIdle = tracksAdapterPromise ? adapter.promise : undefined;
    if (!tracksAdapterPromise) {
      await drainSafeAppReloadAdapter(app, deadline, pollMs);
    }
    if (
      evaluateSafeAppReloadPass({
        savedViewCount,
        tracksAdapterPromise,
        adapterPromiseBeforeIdle,
        adapterPromiseAfterIdle,
      })
    ) {
      return { passes: pass + 1 };
    }
  }

  throw makeSafeAppReloadError("saves kept changing during the flush");
}

class BobNavigationHotkeysSafeAppReloadMixin {
  installSafeAppReloadHook() {
    try {
      const command =
        this.app && this.app.commands && this.app.commands.commands
          ? this.app.commands.commands["app:reload"]
          : null;
      if (!command || typeof command.callback !== "function") {
        console.debug("Bob safe reload: app:reload callback is unavailable");
        return;
      }

      const originalCallback = command.callback;
      const wrapper = (...args) =>
        this.handleSafeAppReloadTrigger(command, originalCallback, args);
      command.callback = wrapper;
      this.safeAppReloadCommand = command;
      this.safeAppReloadOriginalCallback = originalCallback;
      this.safeAppReloadWrapper = wrapper;
    } catch (error) {
      console.warn("Bob safe reload: could not install app:reload wrapper", error);
    }
  }

  restoreSafeAppReloadHook() {
    try {
      if (this.safeAppReloadHoldTimer !== null && this.safeAppReloadHoldTimer !== undefined) {
        clearTimeout(this.safeAppReloadHoldTimer);
      }
      this.safeAppReloadHoldTimer = null;
      this.safeAppReloadState = null;
      if (
        this.safeAppReloadCommand &&
        this.safeAppReloadCommand.callback === this.safeAppReloadWrapper
      ) {
        this.safeAppReloadCommand.callback = this.safeAppReloadOriginalCallback;
      }
      this.safeAppReloadCommand = null;
      this.safeAppReloadOriginalCallback = null;
      this.safeAppReloadWrapper = null;
    } catch (error) {
      console.warn("Bob safe reload: could not restore app:reload callback", error);
    }
  }

  invokeOriginalSafeAppReload(originalCallback, command, args) {
    try {
      const result = originalCallback.apply(command, args);
      if (result && typeof result.then === "function") {
        Promise.resolve(result).catch((error) =>
          console.warn("Bob safe reload: original app:reload callback failed", error),
        );
      }
    } catch (error) {
      console.warn("Bob safe reload: original app:reload callback failed", error);
    }
  }

  handleSafeAppReloadTrigger(command, originalCallback, args) {
    if (this.safeAppReloadState) {
      this.safeAppReloadState = null;
      if (this.safeAppReloadHoldTimer !== null && this.safeAppReloadHoldTimer !== undefined) {
        clearTimeout(this.safeAppReloadHoldTimer);
      }
      this.safeAppReloadHoldTimer = null;
      this.invokeOriginalSafeAppReload(originalCallback, command, args);
      return;
    }

    const state = { phase: "pending" };
    this.safeAppReloadState = state;
    const flushOptions = this.safeAppReloadOptions || {};
    return flushSafeAppReload(this.app, {
      ...flushOptions,
      timeoutMs: this.safeAppReloadTimeoutMs ?? flushOptions.timeoutMs,
    })
      .then(() => {
        if (this.safeAppReloadState !== state) return;
        this.safeAppReloadState = null;
        this.invokeOriginalSafeAppReload(originalCallback, command, args);
      })
      .catch((error) => {
        console.warn("Bob safe reload: save flush failed; reload held", error);
        if (this.safeAppReloadState !== state) return;
        state.phase = "held";
        const reason = error && error.filePath
          ? `could not save ${error.filePath}`
          : error && error.timedOut
            ? "a save is still running"
            : error && error.message
              ? error.message
              : "the save flush failed";
        try {
          new Notice(`Reload held: ${reason}. Press ⌘R again to reload anyway.`, 0);
        } catch (noticeError) {
          console.warn("Bob safe reload: could not show hold notice", noticeError);
        }
        this.safeAppReloadHoldTimer = setTimeout(() => {
          if (this.safeAppReloadState === state) this.safeAppReloadState = null;
          this.safeAppReloadHoldTimer = null;
        }, SAFE_APP_RELOAD_HOLD_MS);
      });
  }
}
