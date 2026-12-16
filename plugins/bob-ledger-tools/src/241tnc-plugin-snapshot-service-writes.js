// Shared SnapshotService, writes half. It owns the buffer save, proves the
// disk holds that text before bob reads it, runs one write at a time per
// subject, and passes on bob's early `version_kept` line. Work outlives the
// sheet that started it. A lost result never guesses: history is reread from
// bob. Moved here from Bob Prose, whose `api.prose.snapshot*` now call it.
function snapshotServiceSpawnCapture(binary, args, vaultPath, options = {}) {
  const timeoutMs = Number.isFinite(options.timeout) && options.timeout > 0 ? options.timeout : SNAPSHOT_SERVICE_WRITE_TIMEOUT_MS;
  let onKept = typeof options.onKept === "function" ? options.onKept : null;
  // Sheet reads (241tnd) bring their own decoder and stdin.
  const decode = typeof options.decode === "function" ? options.decode : null;
  const input = typeof options.input === "string" ? options.input : "";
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
        kept: snapshotServiceKeptFromStderr(stderr),
      });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      const kept = onKept ? snapshotServiceKeptFromStderr(stderr) : null;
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
      if (decode) {
        finish(decode(stdout, { exitCode, stderr }));
        return;
      }
      const kept = snapshotServiceKeptFromStderr(stderr);
      const decoded = snapshotServiceDecodeCliJson(stdout, { exitCode, stderr });
      if (!decoded.ok) {
        finish({ ...decoded, stderr, kept });
        return;
      }
      finish({ ok: true, json: decoded.json, exitCode, stderr, kept });
    });
    try {
      if (child.stdin && typeof child.stdin.end === "function") child.stdin.end(input);
    } catch (error) {
      finish({ ok: false, code: "stdin-error", message: String((error && error.message) || error) });
    }
  });
}

// A refusal before bob ran: nothing was kept.
function snapshotServiceRefusal(code, message) {
  return snapshotServiceKeepResult({ ok: false, code, message, refused: true });
}

class BobLedgerToolsSnapshotWritesMixin {
  snapshotServiceVaultPath() {
    try {
      const adapter = this.app && this.app.vault && this.app.vault.adapter;
      if (adapter && typeof adapter.getBasePath === "function") return adapter.getBasePath() || "";
      return (adapter && adapter.basePath) || "";
    } catch (_) {
      return "";
    }
  }

  // A caller may name its own bob (Bob Prose passes its setting).
  snapshotServiceBob(options = {}) {
    if (typeof options.binary === "string" && options.binary) return options.binary;
    try {
      const resolved = typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : null;
      if (resolved && typeof resolved.path === "string" && resolved.path) return resolved.path;
    } catch (_) {}
    return "bob";
  }

  // Every open Markdown editor whose note passes `test`.
  snapshotServiceOpenViews(test) {
    const views = [];
    try {
      const workspace = this.app && this.app.workspace;
      for (const leaf of workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf && leaf.view;
        if (view && view.file && view.editor && test(view.file.path) && !views.includes(view)) views.push(view);
      }
      const active = workspace?.getActiveViewOfType?.(MarkdownView);
      if (active && active.file && active.editor && test(active.file.path) && !views.includes(active)) views.push(active);
    } catch (_) {}
    return views;
  }

  snapshotServiceViewFor(path) {
    return this.snapshotServiceOpenViews((candidate) => candidate === path)[0] || null;
  }

  // Makes the file hold its editor's text. `saveFirst` saves even when the
  // disk already matches (Bob Prose's rule); otherwise only a dirty editor is
  // saved. Returns the exact bytes that bob will read.
  async snapshotServiceSettle(notePath, view, { saveFirst = true } = {}) {
    const adapter = this.app && this.app.vault && this.app.vault.adapter;
    if (!adapter || typeof adapter.readBinary !== "function") {
      return { ok: false, code: "read-failed", message: "Could not read the saved note. Nothing was kept.", path: notePath };
    }
    const bufferText = () => (view && view.editor && typeof view.editor.getValue === "function" ? view.editor.getValue() : null);
    for (const save of saveFirst ? [true, true] : [false, true, true]) {
      if (save && view && typeof view.save === "function") {
        try {
          await view.save();
        } catch (_) {
          return { ok: false, code: "save-failed", message: "Could not save the note. Nothing was kept.", path: notePath };
        }
      }
      let bytes = null;
      try {
        bytes = await adapter.readBinary(notePath);
      } catch (_) {
        return { ok: false, code: "read-failed", message: "Could not read the saved note. Nothing was kept.", path: notePath };
      }
      const text = bufferText();
      if (text === null || snapshotServiceSameText(bytes, text)) return { ok: true, bytes };
    }
    return {
      ok: false,
      code: "not-saved",
      message: "The file on disk isn't the text in the editor. Save the note, then try again. Nothing was kept.",
      path: notePath,
    };
  }

  // Saves the note's open editor and proves the file now holds its text.
  // Returns the exact file bytes' hash, which bob checks again with `-e`.
  async snapshotServiceCapture(path, options = {}) {
    const notePath = snapshotServicePath(path);
    if (!notePath) return { ok: false, code: "bad-note", message: options.missing || "A note is required." };
    let view = null;
    try {
      view = typeof options.viewFor === "function" ? options.viewFor(notePath) : this.snapshotServiceViewFor(notePath);
    } catch (_) {
      view = null;
    }
    const settled = await this.snapshotServiceSettle(notePath, view, { saveFirst: true });
    if (!settled.ok) {
      const { path: _path, ...failure } = settled;
      return failure;
    }
    const sha256 = snapshotServiceSha256Hex(settled.bytes);
    if (!sha256) return { ok: false, code: "hash-failed", message: "Could not check the saved note. Nothing was kept." };
    return { ok: true, sha256 };
  }

  // Before an album-family keep: save every open editor on `<album>.md` or
  // under `<album>/` whose text isn't on disk, so an unsaved record edit is
  // never silently missed. bob reads the whole set twice itself.
  async snapshotServiceFlushAlbum(albumPath) {
    const album = snapshotServiceNotePath(albumPath);
    if (!album) return { ok: false, code: "bad-note", message: "An album is required." };
    const folder = `${album.replace(/\.md$/i, "")}/`;
    const views = this.snapshotServiceOpenViews((path) => path === album || String(path || "").startsWith(folder));
    for (const view of views) {
      const settled = await this.snapshotServiceSettle(view.file.path, view, { saveFirst: false });
      if (!settled.ok) {
        return settled.code === "not-saved"
          ? { ...settled, message: `${view.file.path} isn't saved: the file on disk isn't the text in the editor. Save it, then try again. Nothing was kept.` }
          : settled;
      }
    }
    return { ok: true, editors: views.length };
  }

  // The album note whose history a note's keep belongs to, or "" for a
  // single-note subject. bob's own answer first, then the album report, then
  // the note's and its folders' `type`.
  snapshotServiceAlbumFor(path) {
    const notePath = snapshotServiceNotePath(path);
    if (!notePath) return "";
    const known = snapshotServiceSubjectFor(this.snapshotServiceReadable?.() || null, notePath);
    if (known) return known.kind === "album" ? known.subject : "";
    const albums = this.albumReport?.albumsByPath;
    const isAlbum = (candidate) => {
      try {
        if (albums instanceof Map && albums.has(candidate)) return true;
        const file = this.app?.vault?.getAbstractFileByPath?.(candidate);
        if (!file) return false;
        return albumFrontmatterFingerprint(this.app?.metadataCache?.getFileCache?.(file)?.frontmatter).isAlbum === true;
      } catch (_) {
        return false;
      }
    };
    if (isAlbum(notePath)) return notePath;
    const parts = notePath.replace(/\.md$/i, "").split("/");
    for (let end = parts.length - 1; end > 0; end -= 1) {
      const candidate = `${parts.slice(0, end).join("/")}.md`;
      if (isAlbum(candidate)) return candidate;
    }
    return "";
  }

  // One queue and one set of printing marks per subject: an album's track
  // pages and records share the album's.
  snapshotServiceSubjectKey(path) {
    const notePath = snapshotServiceNotePath(path);
    if (!notePath) return "";
    const album = this.snapshotServiceAlbumFor(notePath);
    if (album) return album;
    return this.snapshotServiceSubject?.(notePath)?.subject || notePath;
  }

  snapshotServiceRunSerialized(key, runner) {
    if (!(this.snapshotServiceQueues instanceof Map)) this.snapshotServiceQueues = new Map();
    const queues = this.snapshotServiceQueues;
    const previous = queues.get(key) || Promise.resolve();
    const current = previous.then(() => runner());
    const settled = current.catch(() => {}).then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    queues.set(key, settled);
    return current;
  }

  snapshotServiceBusy(path) {
    const key = snapshotServicePath(path);
    const queues = this.snapshotServiceQueues;
    if (!key || !(queues instanceof Map) || !queues.size) return false;
    return queues.has(key) || queues.has(this.snapshotServiceSubjectKey(key));
  }

  // The versions whose reading copy is being made right now, by id.
  snapshotServicePrinting(path) {
    const key = snapshotServicePath(path);
    const marks = this.snapshotServicePrintingIds;
    if (!key || !(marks instanceof Map) || !marks.size) return [];
    const ids = new Set([...(marks.get(key)?.keys() || [])]);
    const subject = this.snapshotServiceSubjectKey(key);
    if (subject && subject !== key) for (const id of marks.get(subject)?.keys() || []) ids.add(id);
    return [...ids];
  }

  // Marks one version as printing and returns its release. A later print of the
  // same version takes the mark over, so an old release can't clear it.
  snapshotServiceHoldPrinting(key, versionId, notify = null) {
    if (!(this.snapshotServicePrintingIds instanceof Map)) this.snapshotServicePrintingIds = new Map();
    const marks = this.snapshotServicePrintingIds;
    const ids = marks.get(key) || new Map();
    const token = {};
    ids.set(versionId, token);
    marks.set(key, ids);
    this.snapshotServicePrintingChanged(key, notify);
    return () => {
      if (ids.get(versionId) !== token) return;
      ids.delete(versionId);
      if (!ids.size && marks.get(key) === ids) marks.delete(key);
      this.snapshotServicePrintingChanged(key, notify);
    };
  }

  snapshotServicePrintingChanged(key, notify) {
    if (typeof notify === "function") {
      try { notify(key); } catch (_) {}
    }
    this.snapshotServiceNotify?.("printing");
  }

  // Null when this bob can keep every eligible kind, else the refusal.
  async snapshotServiceGate() {
    if (this.snapshotServiceActive !== true) return snapshotServiceRefusal("unloaded", "Bob Ledger Tools has unloaded.");
    if (!this.snapshotServiceCanSpawn()) return snapshotServiceRefusal("desktop-only", "Snapshots need the desktop app.");
    if (this.snapshotServiceAvailable() === null) await this.snapshotServiceEnsure();
    const available = this.snapshotServiceAvailable();
    if (available === true) return null;
    // bob never answered (missing, timed out): say so, not "too old".
    const error = available === null ? this.snapshotServiceError : null;
    if (error) return snapshotServiceRefusal(error.code, error.message);
    return snapshotServiceRefusal("unsupported", "Snapshots of every note need a newer bob.");
  }

  // Saves what bob is about to read: every dirty album editor, or the note's
  // own editor with its hash for `-e`.
  async snapshotServicePrepare(notePath, album) {
    if (album) {
      const flushed = await this.snapshotServiceFlushAlbum(album);
      return flushed.ok ? { ok: true, expect: "" } : flushed;
    }
    const captured = await this.snapshotServiceCapture(notePath);
    return captured.ok ? { ok: true, expect: captured.sha256 } : captured;
  }

  // Keeps NOTE's subject and, unless `markdownOnly`, prints NOTE's reading
  // copy: `bob snapshots keep NOTE -w -f json`. Resolves with a typed
  // result. `onKept` gets bob's early `version_kept` line while the PDF prints.
  // With `snapshotId` it prints that kept version and reads nothing.
  snapshotServiceKeep(note, options = {}) {
    const notePath = snapshotServiceNotePath(note);
    if (!notePath) return Promise.resolve(snapshotServiceRefusal("bad-note", "A note is required."));
    const snapshotId = typeof options.snapshotId === "string" ? options.snapshotId.trim() : "";
    const label = snapshotId ? { ok: true, label: "" } : snapshotServiceLabelValid(options.label);
    if (!label.ok) return Promise.resolve(snapshotServiceRefusal(label.code, label.message));
    const markdownOnly = options.markdownOnly === true;
    const onKept = typeof options.onKept === "function" ? options.onKept : null;
    return (async () => {
      const refused = await this.snapshotServiceGate();
      if (refused) return refused;
      const album = this.snapshotServiceAlbumFor(notePath);
      const key = album || this.snapshotServiceSubjectKey(notePath);
      return this.snapshotServiceRunSerialized(key, async () => {
        let expect = "";
        if (!snapshotId) {
          const prepared = await this.snapshotServicePrepare(notePath, album);
          if (!prepared.ok) return snapshotServiceRefusal(prepared.code, prepared.message);
          expect = prepared.expect;
        }
        let release = snapshotId && !markdownOnly ? this.snapshotServiceHoldPrinting(key, snapshotId) : null;
        const args = snapshotServiceKeepArgs(notePath, {
          write: true,
          label: label.label,
          markdownOnly,
          parent: options.parent,
          expect,
          snapshotId,
          again: options.again === true,
          closed: options.closed === true,
          showHidden: options.showHidden === true,
        });
        const result = await snapshotServiceSpawnCapture(this.snapshotServiceBob(options), args, this.snapshotServiceVaultPath(), {
          timeout: SNAPSHOT_SERVICE_WRITE_TIMEOUT_MS,
          childProcess: options.childProcess,
          onKept: (kept) => {
            if (!markdownOnly && typeof kept.id === "string" && kept.id) {
              release = this.snapshotServiceHoldPrinting(snapshotServiceNotePath(kept.subject) || key, kept.id);
            }
            void this.snapshotServiceRefreshNow("keep");
            if (onKept) onKept(kept);
          },
        });
        // A failed reading holds no print: release now, then refresh. A busy
        // Retry right after a failure must print again, not read `busy`.
        try {
          const decoded = snapshotServiceKeepResult(result);
          if (decoded && decoded.readingState === "failed" && release) release();
        } catch (_) {}
        // A version reads as printing until bob's own history says otherwise.
        void this.snapshotServiceRefreshNow("keep").then(() => { if (release) release(); });
        return snapshotServiceKeepResult(result);
      });
    })();
  }

  // Prints a version that is already kept: `-s VERSION`. Nothing is read.
  snapshotServiceRetry(note, versionId, options = {}) {
    const id = typeof versionId === "string" ? versionId.trim() : "";
    if (!id) return Promise.resolve(snapshotServiceRefusal("snapshot-not-found", "Name the version to print."));
    return this.snapshotServiceKeep(note, { ...options, snapshotId: id, markdownOnly: false, label: "" });
  }

  // What a keep would do now. Saves first, writes nothing, and doesn't wait
  // for a running keep.
  async snapshotServicePreview(note, options = {}) {
    const notePath = snapshotServiceNotePath(note);
    if (!notePath) return snapshotServiceRefusal("bad-note", "A note is required.");
    const label = snapshotServiceLabelValid(options.label);
    if (!label.ok) return snapshotServiceRefusal(label.code, label.message);
    const refused = await this.snapshotServiceGate();
    if (refused) return refused;
    const prepared = await this.snapshotServicePrepare(notePath, this.snapshotServiceAlbumFor(notePath));
    if (!prepared.ok) return snapshotServiceRefusal(prepared.code, prepared.message);
    const args = snapshotServiceKeepArgs(notePath, {
      label: label.label,
      markdownOnly: options.markdownOnly === true,
      parent: options.parent,
      again: options.again === true,
      closed: options.closed === true,
      showHidden: options.showHidden === true,
    });
    const result = await snapshotServiceSpawnCapture(this.snapshotServiceBob(options), args, this.snapshotServiceVaultPath(), {
      timeout: SNAPSHOT_SERVICE_PREVIEW_TIMEOUT_MS,
      childProcess: options.childProcess,
    });
    return snapshotServiceKeepResult(result, { preview: true });
  }

  // Bob Prose's preview: `bob prose snapshot NOTE -f json`, unchanged.
  async snapshotServiceProsePreview(path, options = {}) {
    const notePath = snapshotServicePath(path);
    if (!notePath) return { ok: false, code: "bad-note", message: "A prose note is required." };
    const label = snapshotServiceLabelValid(options.label);
    if (!label.ok) return label;
    const captured = await this.snapshotServiceCapture(notePath, { missing: "A prose note is required.", viewFor: options.viewFor });
    if (!captured.ok) return captured;
    const args = snapshotServiceProsePreviewArgs(notePath, {
      label: label.label,
      markdownOnly: options.markdownOnly === true,
      parent: options.parent,
    });
    return snapshotServiceSpawnCapture(this.snapshotServiceBob(options), args, this.snapshotServiceVaultPath(), {
      timeout: SNAPSHOT_SERVICE_PREVIEW_TIMEOUT_MS,
      childProcess: options.childProcess,
    });
  }

  // Bob Prose's write: `bob prose snapshot NOTE -w -f json`, unchanged.
  // `refresh(path)` rereads Bob Prose's plan; `notify(path)` repaints its
  // subscribers when a reading copy starts or stops printing.
  snapshotServiceProseWrite(path, options = {}) {
    const notePath = snapshotServicePath(path);
    if (!notePath) return Promise.resolve({ ok: false, code: "bad-note", message: "A prose note is required." });
    const label = snapshotServiceLabelValid(options.label);
    if (!label.ok) return Promise.resolve(label);
    const snapshotId = typeof options.snapshotId === "string" ? options.snapshotId.trim() : "";
    const markdownOnly = options.markdownOnly === true;
    const onKept = typeof options.onKept === "function" ? options.onKept : null;
    const notify = typeof options.notify === "function" ? options.notify : null;
    const refresh = () => {
      try {
        return typeof options.refresh === "function" ? options.refresh(notePath) : null;
      } catch (_) {
        return null;
      }
    };
    return this.snapshotServiceRunSerialized(notePath, async () => {
      let expect = "";
      if (!snapshotId) {
        const captured = await this.snapshotServiceCapture(notePath, { missing: "A prose note is required.", viewFor: options.viewFor });
        if (!captured.ok) return captured;
        expect = captured.sha256;
      }
      let release = snapshotId ? this.snapshotServiceHoldPrinting(notePath, snapshotId, notify) : null;
      const args = snapshotServiceProseWriteArgs(notePath, {
        label: snapshotId ? "" : label.label,
        markdownOnly,
        parent: options.parent,
        expect,
        snapshotId,
        again: options.again === true,
      });
      const result = await snapshotServiceSpawnCapture(this.snapshotServiceBob(options), args, this.snapshotServiceVaultPath(), {
        timeout: SNAPSHOT_SERVICE_WRITE_TIMEOUT_MS,
        childProcess: options.childProcess,
        onKept: (kept) => {
          if (!markdownOnly && typeof kept.id === "string" && kept.id) {
            release = this.snapshotServiceHoldPrinting(notePath, kept.id, notify);
            void refresh();
          }
          this.snapshotServiceInvalidate?.("prose-keep");
          if (onKept) onKept(kept);
        },
      });
      // A failed print holds nothing: release now, then refresh, so an
      // immediate Retry prints again instead of reading `busy`.
      try {
        const failed = result?.ok !== true || result?.json?.reading?.state === "failed";
        if (failed && release) release();
      } catch (_) {}
      // The version still reads as printing until bob's own history says otherwise.
      void Promise.resolve(refresh()).catch(() => null).then(() => { if (release) release(); });
      this.snapshotServiceInvalidate?.("prose-keep");
      return result;
    });
  }
}
