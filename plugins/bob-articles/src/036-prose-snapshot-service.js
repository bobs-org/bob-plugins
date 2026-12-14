// Prose Snapshot write service (Bob Prose). It owns the buffer save, proves the
// disk holds that text before bob reads it, runs one write at a time per note,
// and passes on bob's early `version_kept` line. Work outlives the sheet that
// started it. A lost result never guesses: the plan is reread from bob.
const ARTICLE_SNAPSHOT_CAPABILITY = "prose_snapshot_write_v1";
const ARTICLE_SNAPSHOT_PREVIEW_TIMEOUT_MS = 60000;
const ARTICLE_SNAPSHOT_WRITE_TIMEOUT_MS = 300000;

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

// bob exits 2 when it refused and kept nothing, and 1 when the text was kept but
// its reading copy wasn't made. Only the first is a failure of the request.
function proseSnapshotDecodeCliJson(stdout, outcome = {}) {
  const exitCode = Number.isFinite(outcome.exitCode) ? outcome.exitCode : null;
  const stderr = String(outcome.stderr || "");
  let value = null;
  try {
    value = JSON.parse(String(stdout || ""));
  } catch (_) {
    const detail = stderr.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("{"))[0] || "";
    return { ok: false, code: "bad-json", message: detail || "bob returned invalid snapshot JSON." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "bad-shape", message: "bob returned an invalid snapshot result." };
  }
  const version = value.version && typeof value.version === "object" ? value.version : null;
  if (!version) {
    const error = value.error && typeof value.error === "object" ? value.error : {};
    return {
      ok: false,
      code: String(error.code || "refused"),
      message: String(error.message || "bob kept nothing and gave no reason."),
      json: value,
      exitCode,
    };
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

function proseSnapshotSha256Hex(value) {
  try {
    const crypto = require("crypto");
    if (crypto && typeof crypto.createHash === "function") {
      const hash = crypto.createHash("sha256");
      if (value && typeof value === "object") hash.update(Buffer.from(value));
      else hash.update(String(value ?? ""), "utf8");
      return hash.digest("hex");
    }
  } catch (_) {}
  return "";
}

// Obsidian's editor drops a BOM and turns CRLF into LF. Neither is a difference
// in the note's text; anything else is.
function proseSnapshotSameText(bytes, text) {
  try {
    const plain = (value) => String(value).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    return plain(Buffer.from(bytes).toString("utf8")) === plain(text);
  } catch (_) {
    return false;
  }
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

// Saves the note's open editor and proves the file now holds its text. Returns
// the exact file bytes' hash, which bob checks again before it keeps anything.
BobArticlesPlugin.prototype.articleSnapshotCapture = async function articleSnapshotCapture(path) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return { ok: false, code: "bad-note", message: "A prose note is required." };
  const adapter = this.app && this.app.vault && this.app.vault.adapter;
  if (!adapter || typeof adapter.readBinary !== "function") {
    return { ok: false, code: "read-failed", message: "Could not read the saved note. Nothing was kept." };
  }
  let view = null;
  try {
    view = typeof this.articleViewForPath === "function" ? this.articleViewForPath(notePath) : null;
  } catch (_) {
    view = null;
  }
  const bufferText = () => (view && view.editor && typeof view.editor.getValue === "function" ? view.editor.getValue() : null);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (view && typeof view.save === "function") {
      try {
        await view.save();
      } catch (_) {
        return { ok: false, code: "save-failed", message: "Could not save the note. Nothing was kept." };
      }
    }
    let bytes = null;
    try {
      bytes = await adapter.readBinary(notePath);
    } catch (_) {
      return { ok: false, code: "read-failed", message: "Could not read the saved note. Nothing was kept." };
    }
    const text = bufferText();
    if (text === null || proseSnapshotSameText(bytes, text)) {
      const sha256 = proseSnapshotSha256Hex(bytes);
      if (!sha256) return { ok: false, code: "hash-failed", message: "Could not check the saved note. Nothing was kept." };
      return { ok: true, sha256 };
    }
  }
  return {
    ok: false,
    code: "not-saved",
    message: "The file on disk isn't the text in the editor. Save the note, then try again. Nothing was kept.",
  };
};

function articleSnapshotSpawnCapture(binary, args, vaultPath, options = {}) {
  const timeoutMs = Number.isFinite(options.timeout) && options.timeout > 0 ? options.timeout : ARTICLE_SNAPSHOT_WRITE_TIMEOUT_MS;
  let onKept = typeof options.onKept === "function" ? options.onKept : null;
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
      finish({
        ok: false,
        code: "timeout",
        message: `bob timed out after ${Math.round(timeoutMs / 1000)} s.`,
        kept: proseSnapshotKeptFromStderr(stderr),
      });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      const kept = onKept ? proseSnapshotKeptFromStderr(stderr) : null;
      if (!kept) return;
      const notify = onKept;
      onKept = null;
      try { notify(kept); } catch (_) {}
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

// Reread the note's plan, and so its history, from bob. Only an open note has
// one; a closed note gets a fresh plan when it opens.
BobArticlesPlugin.prototype.articleSnapshotRefreshPlan = async function articleSnapshotRefreshPlan(path) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath || this.articleProseUnloaded === true) return false;
  try {
    const view = typeof this.articleViewForPath === "function" ? this.articleViewForPath(notePath) : null;
    if (!view || !view.editor || typeof this.articleRefreshOutlineFromBuffer !== "function") return false;
    await this.articleRefreshOutlineFromBuffer(notePath, view);
    return true;
  } catch (_) {
    return false;
  }
};

BobArticlesPlugin.prototype.articleSnapshotRunSerialized = function articleSnapshotRunSerialized(path, runner) {
  if (!(this.articleSnapshotQueues instanceof Map)) this.articleSnapshotQueues = new Map();
  const queues = this.articleSnapshotQueues;
  const previous = queues.get(path) || Promise.resolve();
  const current = previous.then(() => runner());
  const settled = current.catch(() => {}).then(() => {
    if (queues.get(path) === settled) queues.delete(path);
  });
  queues.set(path, settled);
  return current;
};

BobArticlesPlugin.prototype.articleSnapshotBusy = function articleSnapshotBusy(path) {
  const key = proseSnapshotCleanPath(path);
  return Boolean(key && this.articleSnapshotQueues && this.articleSnapshotQueues.has(key));
};

// The versions whose reading copy is being made right now, by id.
BobArticlesPlugin.prototype.articleSnapshotPrinting = function articleSnapshotPrinting(path) {
  const ids = this.articleSnapshotPrintingIds && this.articleSnapshotPrintingIds.get(proseSnapshotCleanPath(path));
  return ids ? [...ids.keys()] : [];
};

// Marks one version as printing and returns its release. A later print of the
// same version takes the mark over, so an old release can't clear it.
BobArticlesPlugin.prototype.articleSnapshotHoldPrinting = function articleSnapshotHoldPrinting(path, versionId) {
  if (!(this.articleSnapshotPrintingIds instanceof Map)) this.articleSnapshotPrintingIds = new Map();
  const marks = this.articleSnapshotPrintingIds;
  const ids = marks.get(path) || new Map();
  const token = {};
  ids.set(versionId, token);
  marks.set(path, ids);
  this.articleProseNotify(path);
  return () => {
    if (ids.get(versionId) !== token) return;
    ids.delete(versionId);
    if (!ids.size && marks.get(path) === ids) marks.delete(path);
    this.articleProseNotify(path);
  };
};

// `null` until bob has described itself in a plan report.
BobArticlesPlugin.prototype.articleSnapshotAvailable = function articleSnapshotAvailable() {
  const capabilities = this.articleBobCapabilities;
  return Array.isArray(capabilities) ? capabilities.includes(ARTICLE_SNAPSHOT_CAPABILITY) : null;
};

BobArticlesPlugin.prototype.articleSnapshotPreview = async function articleSnapshotPreview(path, options = {}) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return { ok: false, code: "bad-note", message: "A prose note is required." };
  const label = proseSnapshotLabelValid(options.label);
  if (!label.ok) return label;
  const captured = await this.articleSnapshotCapture(notePath);
  if (!captured.ok) return captured;
  const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
  const args = proseSnapshotPreviewArgs(notePath, {
    label: label.label,
    markdownOnly: options.markdownOnly === true,
    parent: options.parent,
  });
  return articleSnapshotSpawnCapture(resolved.path, args, this.articleSnapshotVaultPath(), {
    timeout: ARTICLE_SNAPSHOT_PREVIEW_TIMEOUT_MS,
    childProcess: options.childProcess,
  });
};

// Without `snapshotId` this keeps the note's current text. With one it prints a
// reading copy of a version already kept, so the note itself is never consulted.
BobArticlesPlugin.prototype.articleSnapshotWrite = function articleSnapshotWrite(path, options = {}) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath) return Promise.resolve({ ok: false, code: "bad-note", message: "A prose note is required." });
  const label = proseSnapshotLabelValid(options.label);
  if (!label.ok) return Promise.resolve(label);
  const snapshotId = typeof options.snapshotId === "string" ? options.snapshotId.trim() : "";
  const markdownOnly = options.markdownOnly === true;
  const onKept = typeof options.onKept === "function" ? options.onKept : null;
  return this.articleSnapshotRunSerialized(notePath, async () => {
    let expect = "";
    if (!snapshotId) {
      const captured = await this.articleSnapshotCapture(notePath);
      if (!captured.ok) return captured;
      expect = captured.sha256;
    }
    let release = snapshotId ? this.articleSnapshotHoldPrinting(notePath, snapshotId) : null;
    const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
    const args = proseSnapshotWriteArgs(notePath, {
      label: snapshotId ? "" : label.label,
      markdownOnly,
      parent: options.parent,
      expect,
      snapshotId,
      again: options.again === true,
    });
    const result = await articleSnapshotSpawnCapture(resolved.path, args, this.articleSnapshotVaultPath(), {
      timeout: ARTICLE_SNAPSHOT_WRITE_TIMEOUT_MS,
      childProcess: options.childProcess,
      onKept: (kept) => {
        if (!markdownOnly && typeof kept.id === "string" && kept.id) {
          release = this.articleSnapshotHoldPrinting(notePath, kept.id);
          void this.articleSnapshotRefreshPlan(notePath);
        }
        if (onKept) onKept(kept);
      },
    });
    // The version still reads as printing until bob's own history says otherwise.
    void this.articleSnapshotRefreshPlan(notePath).then(() => { if (release) release(); });
    return result;
  });
};
