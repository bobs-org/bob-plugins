// Prose Snapshot write service (Bob Prose). One serialized request per note,
// buffer saves owned here, stderr `version_kept` streamed early, cached plan
// refreshed when done. A lost result never guesses: the next paint rereads
// history from bob.
function proseSnapshotCleanPath(value) {
  if (typeof value !== "string") return "";
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "..")) return "";
  return path;
}

function proseSnapshotCleanLabel(value) {
  if (value === undefined || value === null) return "";
  const text = String(value).replace(/\r\n/g, "\n").split("\n")[0] ?? "";
  if (/\r|\n/.test(String(value))) return null;
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (trimmed.length > 140) return null;
  return trimmed;
}

function proseSnapshotLabelValid(label) {
  if (label === undefined || label === null || String(label).trim() === "") return { ok: true, label: "" };
  const cleaned = proseSnapshotCleanLabel(label);
  if (cleaned === null) return { ok: false, code: "bad-label", message: "Label must be one line of at most 140 characters." };
  return { ok: true, label: cleaned };
}

function proseSnapshotPreviewArgs(notePath, options = {}) {
  const args = ["prose", "snapshot", notePath];
  if (typeof options.label === "string" && options.label) args.push("-l", options.label);
  if (options.markdownOnly === true) args.push("-m");
  if (typeof options.parent === "string" && options.parent.trim()) args.push("-P", options.parent.trim());
  args.push("-f", "json");
  return args;
}

function proseSnapshotWriteArgs(notePath, options = {}) {
  const args = ["prose", "snapshot", notePath, "-w"];
  if (typeof options.label === "string" && options.label) args.push("-l", options.label);
  if (options.markdownOnly === true) args.push("-m");
  if (typeof options.parent === "string" && options.parent.trim()) args.push("-P", options.parent.trim());
  if (typeof options.expect === "string" && options.expect.trim()) args.push("-e", options.expect.trim());
  if (typeof options.snapshotId === "string" && options.snapshotId.trim()) args.push("-s", options.snapshotId.trim());
  if (options.again === true) args.push("-a");
  args.push("-f", "json");
  return args;
}

function proseSnapshotDecodeCliJson(stdout, outcome = {}) {
  const exitCode = Number.isFinite(outcome.exitCode) ? outcome.exitCode : null;
  const stderr = String(outcome.stderr || "");
  let value = null;
  try {
    value = JSON.parse(String(stdout || ""));
  } catch (_) {
    const detail = stderr.split("\n").map((line) => line.trim()).filter(Boolean)[0] || "";
    return { ok: false, code: "bad-json", message: detail || "bob returned invalid snapshot JSON." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "bad-shape", message: "bob returned an invalid snapshot result." };
  }
  return { ok: true, json: value, exitCode };
}

function proseSnapshotKeptFromStderr(stderr) {
  const events = [];
  for (const line of String(stderr || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const value = JSON.parse(trimmed);
      if (value && value.event === "version_kept") events.push(value);
    } catch (_) {}
  }
  return events.length ? events[events.length - 1] : null;
}

function proseSnapshotSha256Hex(text) {
  try {
    const crypto = require("crypto");
    if (crypto && typeof crypto.createHash === "function") {
      return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
    }
  } catch (_) {}
  return "";
}

function proseSnapshotToastForWrite(result) {
  const json = result && result.json ? result.json : null;
  const version = json && json.version ? json.version : null;
  const label = version && Number.isInteger(version.ordinal) ? `v${version.ordinal}` : "version";
  if (!result || result.ok !== true) {
    return { kind: "kept-failed", text: `${label} kept · reading copy failed` };
  }
  const state = json && json.reading ? json.reading.state : "";
  if (json && json.written === false) {
    return { kind: "unchanged", text: `Unchanged since ${label}.` };
  }
  if (state === "filed") return { kind: "ready", text: `${label} ready to read` };
  if (state === "queued" || state === "waiting") return { kind: "waiting", text: `${label} kept · waiting to file` };
  if (state === "failed") return { kind: "kept-failed", text: `${label} kept · reading copy failed` };
  if (state === "skipped") return { kind: "kept", text: `${label} kept` };
  return { kind: "kept", text: `${label} kept` };
}

BobArticlesPlugin.prototype.articleSnapshotVaultPath = function articleSnapshotVaultPath() {
  try {
    const adapter = this.app && this.app.vault && this.app.vault.adapter;
    if (adapter && typeof adapter.getBasePath === "function") return adapter.getBasePath() || "";
    return (adapter && adapter.basePath) || "";
  } catch (_) {
    return "";
  }
};

BobArticlesPlugin.prototype.articleSnapshotQueueFor = function articleSnapshotQueueFor(path) {
  if (!(this.articleSnapshotQueues instanceof Map)) this.articleSnapshotQueues = new Map();
  const key = proseSnapshotCleanPath(path);
  if (!this.articleSnapshotQueues.has(key)) this.articleSnapshotQueues.set(key, Promise.resolve());
  return key;
};

BobArticlesPlugin.prototype.articleSnapshotSaveView = async function articleSnapshotSaveView(path) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return { ok: false, code: "bad-note", message: "A prose note is required." };
  let view = null;
  try {
    view = typeof this.articleViewForPath === "function" ? this.articleViewForPath(notePath) : null;
  } catch (_) {
    view = null;
  }
  if (!view) {
    try {
      const active = typeof this.articleActiveMarkdownView === "function" ? this.articleActiveMarkdownView() : null;
      if (active && active.file && active.file.path === notePath) view = active;
    } catch (_) {}
  }
  if (!view || typeof view.save !== "function") return { ok: true, saved: false, view: null };
  try {
    await view.save();
  } catch (error) {
    return { ok: false, code: "save-failed", message: "Could not save the note before the snapshot." };
  }
  return { ok: true, saved: true, view };
};

function articleSnapshotSpawnCapture(binary, args, vaultPath, options = {}) {
  const timeoutMs = Number.isFinite(options.timeout) && options.timeout > 0 ? options.timeout : 120000;
  return new Promise((resolve) => {
    let childProcess = options.childProcess || null;
    if (!childProcess) {
      try {
        childProcess = require("child_process");
      } catch (_) {
        childProcess = null;
      }
    }
    if (!childProcess || typeof childProcess.spawn !== "function") {
      resolve({ ok: false, code: "bob-not-found", message: "Running bob needs the desktop app." });
      return;
    }
    let env = {};
    try {
      env = { ...(typeof process !== "undefined" ? process.env : {}) };
    } catch (_) {
      env = {};
    }
    if (vaultPath) env.BOB_DIR = vaultPath;
    env.NO_COLOR = "1";
    let child = null;
    const stdoutChunks = [];
    let stderr = "";
    let settled = false;
    let timer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    try {
      child = childProcess.spawn(binary, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      finish({ ok: false, code: "spawn-error", message: String((error && error.message) || error) });
      return;
    }
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch (_) {}
      finish({ ok: false, code: "timeout", message: `bob timed out after ${Math.round(timeoutMs / 1000)} s.` });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      const kept = proseSnapshotKeptFromStderr(stderr);
      if (kept && typeof options.onKept === "function") {
        try {
          options.onKept(kept, stderr);
        } catch (_) {}
        options.onKept = null;
      }
    });
    child.on("error", (error) => {
      finish({ ok: false, code: "spawn-error", message: String((error && error.message) || error) });
    });
    child.on("close", (exitCode) => {
      if (settled) return;
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const kept = proseSnapshotKeptFromStderr(stderr);
      const decoded = proseSnapshotDecodeCliJson(stdout, { exitCode, stderr });
      if (!decoded.ok) {
        finish({ ...decoded, stderr, kept });
        return;
      }
      finish({ ok: true, json: decoded.json, exitCode, stderr, kept });
    });
    try {
      if (child.stdin && typeof child.stdin.end === "function") child.stdin.end("");
    } catch (error) {
      finish({ ok: false, code: "stdin-error", message: String((error && error.message) || error) });
    }
  });
}

BobArticlesPlugin.prototype.articleSnapshotRefreshPlan = async function articleSnapshotRefreshPlan(path) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return false;
  try {
    if (typeof this.articleRefreshOutlineFromBuffer === "function") {
      const view = typeof this.articleViewForPath === "function" ? this.articleViewForPath(notePath) : null;
      const target = view || (typeof this.articleActiveMarkdownView === "function" ? this.articleActiveMarkdownView() : null);
      if (target && target.file && target.file.path === notePath && target.editor) {
        await this.articleRefreshOutlineFromBuffer(notePath, target);
        return true;
      }
    }
  } catch (_) {}
  return false;
};

BobArticlesPlugin.prototype.articleSnapshotRunSerialized = function articleSnapshotRunSerialized(path, runner) {
  const key = this.articleSnapshotQueueFor(path);
  const queues = this.articleSnapshotQueues;
  const previous = queues.get(key) || Promise.resolve();
  let release = null;
  const current = previous.then(() => runner()).finally(() => {
    if (queues.get(key) === current) queues.delete(key);
    if (typeof release === "function") release();
  });
  queues.set(key, current.catch(() => {}));
  return current;
};

BobArticlesPlugin.prototype.articleSnapshotBusy = function articleSnapshotBusy(path) {
  const key = proseSnapshotCleanPath(path);
  return Boolean(key && this.articleSnapshotQueues && this.articleSnapshotQueues.has(key));
};

BobArticlesPlugin.prototype.articleSnapshotPreview = function articleSnapshotPreview(path, options = {}) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return Promise.resolve({ ok: false, code: "bad-note", message: "A prose note is required." });
  const label = proseSnapshotLabelValid(options.label);
  if (!label.ok) return Promise.resolve(label);
  const parent = typeof options.parent === "string" ? options.parent.trim() : "";
  return this.articleSnapshotRunSerialized(notePath, async () => {
    const saved = await this.articleSnapshotSaveView(notePath);
    if (!saved.ok) return saved;
    const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
    const vaultPath = this.articleSnapshotVaultPath();
    const args = proseSnapshotPreviewArgs(notePath, { label: label.label, markdownOnly: options.markdownOnly === true, parent });
    const result = await articleSnapshotSpawnCapture(resolved.path, args, vaultPath, { timeout: 60000 });
    return result;
  });
};

BobArticlesPlugin.prototype.articleSnapshotWrite = function articleSnapshotWrite(path, options = {}) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return Promise.resolve({ ok: false, code: "bad-note", message: "A prose note is required." });
  const label = proseSnapshotLabelValid(options.label);
  if (!label.ok) return Promise.resolve(label);
  const parent = typeof options.parent === "string" ? options.parent.trim() : "";
  const expect = typeof options.expect === "string" ? options.expect.trim() : "";
  const snapshotId = typeof options.snapshotId === "string" ? options.snapshotId.trim() : "";
  const onKept = typeof options.onKept === "function" ? options.onKept : null;
  return this.articleSnapshotRunSerialized(notePath, async () => {
    const saved = await this.articleSnapshotSaveView(notePath);
    if (!saved.ok) return saved;
    let diskSha = "";
    if (saved.view && saved.view.file) {
      try {
        const vault = this.app && this.app.vault;
        const text = typeof vault.cachedRead === "function"
          ? await vault.cachedRead(saved.view.file)
          : typeof vault.read === "function" ? await vault.read(saved.view.file) : "";
        if (typeof text === "string") diskSha = proseSnapshotSha256Hex(text);
      } catch (_) {
        diskSha = "";
      }
    }
    const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
    const vaultPath = this.articleSnapshotVaultPath();
    const args = proseSnapshotWriteArgs(notePath, {
      label: label.label,
      markdownOnly: options.markdownOnly === true,
      parent,
      expect: expect || diskSha,
      snapshotId,
      again: options.again === true,
    });
    const result = await articleSnapshotSpawnCapture(resolved.path, args, vaultPath, {
      timeout: 120000,
      onKept,
      childProcess: options.childProcess,
    });
    try {
      await this.articleSnapshotRefreshPlan(notePath);
    } catch (_) {}
    return result;
  });
};

// Extend the read-only api.prose with the write capability. The frozen object
// is replaced so older readers keep working.
(function articleSnapshotExtendProseApi() {
  try {
    const setup = BobArticlesPlugin.prototype.articleSetupProseApi;
    if (typeof setup !== "function" || setup.articleSnapshotWrapped === true) return;
    const wrapped = function articleSetupProseApiWithSnapshots() {
      const result = setup.apply(this, Array.prototype.slice.call(arguments));
      try {
        const previous = this.api && this.api.prose ? this.api.prose : null;
        const plugin = this;
        const bound = {};
        if (previous && typeof previous === "object") {
          for (const key of Object.keys(previous)) {
            const value = previous[key];
            bound[key] = typeof value === "function" ? value.bind(previous) : value;
          }
        }
        const extended = Object.freeze({
          ...bound,
          version: (previous && previous.version) || 1,
          snapshot: typeof (previous && previous.snapshot) === "function"
            ? previous.snapshot.bind(previous)
            : (path) => plugin.articleProseSnapshots.get(path) || null,
          printSnapshot: typeof (previous && previous.printSnapshot) === "function"
            ? previous.printSnapshot.bind(previous)
            : (path, versionId) => plugin.articlePrintSnapshot(path, versionId),
          snapshotPreview: (path, options) => plugin.articleSnapshotPreview(path, options),
          snapshotWrite: (path, options) => plugin.articleSnapshotWrite(path, options),
          snapshotBusy: (path) => plugin.articleSnapshotBusy(path),
          subscribe: typeof (previous && previous.subscribe) === "function"
            ? previous.subscribe.bind(previous)
            : (fn) => {
              if (typeof fn !== "function") return () => {};
              return () => {};
            },
        });
        this.api = this.api || {};
        this.api.prose = extended;
      } catch (_) {}
      return result;
    };
    wrapped.articleSnapshotWrapped = true;
    BobArticlesPlugin.prototype.articleSetupProseApi = wrapped;
  } catch (_) {}
})();
