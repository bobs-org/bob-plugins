BobArticlesPlugin.prototype.articleSetupLook = function articleSetupLook() {
  this.articleOutlines = this.articleOutlines || new Map();
  this.articleLookGeneration = this.articleLookGeneration || new Map();
  this.articleReadingRenderGeneration = this.articleReadingRenderGeneration || new Map();
  this.articleLookState = this.articleLookState || articleCreateLookState();
  this.articleStaleTimers = this.articleStaleTimers || new Map();
  this.articleOutlineRetryTimers = this.articleOutlineRetryTimers || new Map();

  const extension = this.articleCreateSecnoExtension();
  if (extension && typeof this.registerEditorExtension === "function") {
    this.registerEditorExtension(extension);
  }
  if (typeof this.registerMarkdownPostProcessor === "function") {
    this.registerMarkdownPostProcessor((el, ctx) => this.articleRenderReadingSecnos(el, ctx), 50);
  }
  if (typeof this.registerDomEvent === "function") {
    this.registerDomEvent(window, "compositionstart", () => this.articleSetComposing(true));
    this.registerDomEvent(window, "compositionend", () => {
      this.articleSetComposing(false);
      const view = this.articleActiveMarkdownView();
      if (view && view.file) this.articleArmStaleHintTimer(view.file.path, view);
    });
  }
  this.articleSetupStatusBar();
};

BobArticlesPlugin.prototype.articleTeardownLook = function articleTeardownLook() {
  for (const timer of (this.articleStaleTimers || new Map()).values()) clearTimeout(timer);
  if (this.articleStaleTimers) this.articleStaleTimers.clear();
  this.articleClearAllOutlineRetryTimers();
  if (this.articleReadingRenderGeneration) this.articleReadingRenderGeneration.clear();
  this.articlePaintStatusBar(null);
};

BobArticlesPlugin.prototype.articleSetComposing = function articleSetComposing(composing) {
  const view = this.articleActiveMarkdownView();
  const path = view && view.file && view.file.path;
  if (!path || !this.articleLookState) return;
  if (composing) this.articleLookState.composing.add(path);
  else this.articleLookState.composing.delete(path);
};

BobArticlesPlugin.prototype.articleCreateSecnoExtension = function articleCreateSecnoExtension() {
  if (!ArticleViewPlugin || typeof ArticleViewPlugin.fromClass !== "function" || !ArticleDecoration) {
    return null;
  }
  const plugin = this;
  const SecnoPlugin = class {
    constructor(view) {
      this.decorations = plugin.articleBuildSecnoDecorations(view);
      this.generation = plugin.articleLookGenerationForView(view);
    }

    update(update) {
      const generation = plugin.articleLookGenerationForView(update.view);
      if (generation !== this.generation) {
        this.generation = generation;
        this.decorations = plugin.articleBuildSecnoDecorations(update.view);
        return;
      }
      if (update.docChanged && this.decorations && typeof this.decorations.map === "function") {
        this.decorations = this.decorations.map(update.changes);
      }
    }
  };
  const extension = ArticleViewPlugin.fromClass(SecnoPlugin, {
    decorations: (value) => value.decorations,
  });
  if (ArticlePrec && typeof ArticlePrec.high === "function") return ArticlePrec.high(extension);
  return extension;
};

BobArticlesPlugin.prototype.articleLookGenerationForView = function articleLookGenerationForView(view) {
  const path = this.articlePathForCmView(view);
  return path && this.articleLookGeneration ? (this.articleLookGeneration.get(path) || 0) : 0;
};

BobArticlesPlugin.prototype.articlePathForCmView = function articlePathForCmView(view) {
  try {
    if (ArticleEditorInfoField && view && view.state) {
      const info = view.state.field(ArticleEditorInfoField);
      if (info && info.file && info.file.path) return info.file.path;
    }
  } catch (error) {
    // Fall through to workspace matching.
  }
  try {
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.getLeavesOfType === "function") {
      for (const leaf of workspace.getLeavesOfType("markdown")) {
        const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
        if (cm === view) return leaf.view.file && leaf.view.file.path;
      }
    }
  } catch (error) {
    // Fall through to the active view.
  }
  const active = this.articleActiveMarkdownView();
  if (active && active.editor && active.editor.cm === view && active.file) return active.file.path;
  return null;
};

BobArticlesPlugin.prototype.articleBuildSecnoDecorations = function articleBuildSecnoDecorations(view) {
  try {
    if (!ArticleDecoration) return null;
    const path = this.articlePathForCmView(view);
    const outline = path && this.articleOutlines ? this.articleOutlines.get(path) : null;
    const text = view && view.state && view.state.doc && typeof view.state.doc.toString === "function"
      ? view.state.doc.toString()
      : "";
    const ranges = articleSecnoDecorationRanges(text, outline, {
      savesBlocked: Boolean(path && this.articleUndoBlocked && this.articleUndoBlocked.has(path)),
    });
    if (!ranges.length) return ArticleDecoration.none;
    if (!ArticleRangeSetBuilder) return ArticleDecoration.none;
    const builder = new ArticleRangeSetBuilder();
    for (const range of ranges) {
      const spec = { class: range.stale ? "bob-secno is-stale" : "bob-secno" };
      if (range.titleAttr) spec.attributes = { title: range.titleAttr };
      builder.add(range.from, range.to, ArticleDecoration.mark(spec));
    }
    return builder.finish();
  } catch (error) {
    return ArticleDecoration && ArticleDecoration.none;
  }
};

BobArticlesPlugin.prototype.articleRefreshSecnoViews = function articleRefreshSecnoViews(path) {
  const workspace = this.app && this.app.workspace;
  if (!workspace || typeof workspace.getLeavesOfType !== "function") return;
  for (const leaf of workspace.getLeavesOfType("markdown")) {
    const view = leaf && leaf.view;
    if (!view || !view.file || view.file.path !== path) continue;
    const cm = view.editor && view.editor.cm;
    if (!cm || typeof cm.dispatch !== "function") continue;
    try { cm.dispatch({}); } catch (error) { /* A later edit still remaps. */ }
  }
};

BobArticlesPlugin.prototype.articleRefreshReadingViews = function articleRefreshReadingViews(path) {
  const workspace = this.app && this.app.workspace;
  if (!workspace || typeof workspace.getLeavesOfType !== "function") return;
  const generation = this.articleLookGeneration && this.articleLookGeneration.get(path);
  if (!generation) return;
  if (!this.articleReadingRenderGeneration) this.articleReadingRenderGeneration = new Map();
  if (this.articleReadingRenderGeneration.get(path) === generation) return;
  this.articleReadingRenderGeneration.set(path, generation);
  for (const leaf of workspace.getLeavesOfType("markdown")) {
    const view = leaf && leaf.view;
    if (!view || !view.file || view.file.path !== path) continue;
    let mode = "";
    try { mode = typeof view.getMode === "function" ? view.getMode() : ""; }
    catch (error) { mode = ""; }
    const preview = view.previewMode;
    if (mode !== "preview" || !preview || typeof preview.rerender !== "function") continue;
    try { preview.rerender(true); } catch (error) { /* Obsidian will render on the next view update. */ }
  }
};

function articleProseDeepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) articleProseDeepFreeze(child);
  return Object.freeze(value);
}

function articleProseFrozenCopy(value) {
  if (value === null || value === undefined) return value === undefined ? null : null;
  try {
    return articleProseDeepFreeze(JSON.parse(JSON.stringify(value)));
  } catch (_) {
    return null;
  }
}

async function articleOutlineText(plugin, view, file) {
  let editorText = "";
  if (view?.file?.path === file?.path && view.editor && typeof view.editor.getValue === "function") {
    try {
      editorText = view.editor.getValue();
      if (typeof editorText === "string" && editorText.length > 0) return editorText;
    } catch (_) {}
  }
  const cachedRead = plugin?.app?.vault?.cachedRead;
  if (typeof cachedRead === "function" && file) {
    try { return await cachedRead.call(plugin.app.vault, file); }
    catch (_) {}
  }
  return typeof editorText === "string" ? editorText : "";
}

function articleIsTransientOutlineFailure(result) {
  return Boolean(result && ["timeout", "spawn-error", "stdin-error", "bad-json"].includes(result.code));
}

BobArticlesPlugin.prototype.articleSetupProseApi = function articleSetupProseApi() {
  if (!(this.articleProseSnapshots instanceof Map)) this.articleProseSnapshots = new Map();
  if (!(this.articleProseGenerations instanceof Map)) this.articleProseGenerations = new Map();
  if (!(this.articleProseRequestGenerations instanceof Map)) this.articleProseRequestGenerations = new Map();
  if (!(this.articleProseListeners instanceof Set)) this.articleProseListeners = new Set();
  this.api = this.api || {};
  this.articleProseUnloaded = false;
  const plugin = this;
  this.api.prose = Object.freeze({
    version: 1,
    snapshot(path) {
      if (typeof path !== "string" || !path) return null;
      return plugin.articleProseSnapshots.get(path) || null;
    },
    printSnapshot(path, versionId) {
      return plugin.articlePrintSnapshot(path, versionId);
    },
    diffSnapshot(path, options) {
      return plugin.articleDiffSnapshot(path, options || {});
    },
    snapshotPreview: (path, options) => plugin.articleSnapshotPreview(path, options),
    snapshotWrite: (path, options) => plugin.articleSnapshotWrite(path, options),
    snapshotBusy: (path) => plugin.articleSnapshotBusy(path),
    snapshotPrinting: (path) => plugin.articleSnapshotPrinting(path),
    snapshotAvailable: () => plugin.articleSnapshotAvailable(),
    snapshotRefresh: (path) => plugin.articleSnapshotRefreshPlan(path),
    subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      plugin.articleProseListeners.add(fn);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        plugin.articleProseListeners.delete(fn);
      };
    },
  });
};

BobArticlesPlugin.prototype.articleDisposeProseApi = function articleDisposeProseApi() {
  this.articleProseUnloaded = true;
  this.articleClearAllOutlineRetryTimers();
  const paths = new Set([
    ...((this.articleProseSnapshots && this.articleProseSnapshots.keys()) || []),
    ...((this.articleOutlines && this.articleOutlines.keys()) || []),
  ]);
  for (const path of paths) this.articleForgetPlan(path);
  this.articleProseListeners?.clear?.();
  if (this.api && this.api.prose) delete this.api.prose;
};

BobArticlesPlugin.prototype.articleBeginProseRequest = function articleBeginProseRequest(path) {
  if (!path) return 0;
  this.articleClearOutlineRetry(path);
  if (!(this.articleProseRequestGenerations instanceof Map)) this.articleProseRequestGenerations = new Map();
  const generation = (this.articleProseRequestGenerations.get(path) || 0) + 1;
  this.articleProseRequestGenerations.set(path, generation);
  return generation;
};

BobArticlesPlugin.prototype.articleProseRequestIsCurrent = function articleProseRequestIsCurrent(path, generation) {
  if (this.articleProseUnloaded === true) return false;
  return generation === undefined || generation === null
    || !this.articleProseRequestGenerations
    || this.articleProseRequestGenerations.get(path) === generation;
};

BobArticlesPlugin.prototype.articleProseNotify = function articleProseNotify(path) {
  for (const listener of Array.from(this.articleProseListeners || [])) {
    try { listener(path); } catch (_) { /* A consumer cannot interrupt Bob's formatter. */ }
  }
};

BobArticlesPlugin.prototype.articleForgetPlan = function articleForgetPlan(path) {
  if (!path) return false;
  this.articleClearOutlineRetry(path);
  if (!(this.articleProseRequestGenerations instanceof Map)) this.articleProseRequestGenerations = new Map();
  this.articleProseRequestGenerations.set(path, (this.articleProseRequestGenerations.get(path) || 0) + 1);
  this.articleOutlines?.delete?.(path);
  this.articleProseSnapshots?.delete?.(path);
  this.articleProseGenerations?.set?.(path, (this.articleProseGenerations.get(path) || 0) + 1);
  this.articleLookGeneration?.delete?.(path);
  this.articleReadingRenderGeneration?.delete?.(path);
  this.articleProseNotify(path);
  return true;
};

BobArticlesPlugin.prototype.articleRememberPlan = function articleRememberPlan(path, plan, options = {}) {
  if (!path || !plan || typeof plan !== "object") return false;
  if (!this.articleProseRequestIsCurrent(path, options.requestGeneration)) return false;
  if (!(this.articleProseSnapshots instanceof Map)) this.articleProseSnapshots = new Map();
  if (!(this.articleProseGenerations instanceof Map)) this.articleProseGenerations = new Map();
  const hasOutline = plan.outline && typeof plan.outline === "object";
  if (hasOutline) {
    if (!this.articleOutlines) this.articleOutlines = new Map();
    if (!this.articleLookGeneration) this.articleLookGeneration = new Map();
    this.articleOutlines.set(path, articleOutlineForCurrentBuffer(plan.outline, Boolean(options.applied)));
    this.articleLookGeneration.set(path, (this.articleLookGeneration.get(path) || 0) + 1);
    this.articleRefreshSecnoViews(path);
    this.articleRefreshReadingViews(path);
  }
  const generation = (this.articleProseGenerations.get(path) || 0) + 1;
  this.articleProseGenerations.set(path, generation);
  const refused = plan.status === "skipped" || plan.status === "error";
  const reason = plan.reason && typeof plan.reason === "object" ? plan.reason : {};
  const refusal = refused ? {
    code: String(reason.code || plan.code || plan.status),
    message: String(reason.message || plan.notice || plan.message || "Bob declined to format this prose note."),
  } : null;
  this.articleProseSnapshots.set(path, Object.freeze({
    path,
    generation,
    status: refused ? "refused" : "ready",
    outline: articleProseFrozenCopy(plan.outline),
    snapshots: articleProseFrozenCopy(plan.outline?.snapshots),
    findings: articleProseFrozenCopy(Array.isArray(plan.findings) ? plan.findings : []),
    refusal: refusal ? articleProseFrozenCopy(refusal) : null,
    numbering: typeof plan.outline?.numbering === "boolean" ? plan.outline.numbering : null,
  }));
  this.articleProseNotify(path);
  return true;
};

function articleDecodeSnapshotText(stdout, outcome = {}) {
  if (outcome.exitCode !== 0) {
    const detail = String(outcome.stderr || "").split("\n")[0].trim();
    return {
      ok: false,
      code: "snapshot-read-failed",
      message: detail || "Bob could not read this saved version.",
    };
  }
  return { ok: true, text: String(stdout ?? "") };
}

function articleVaultPath(plugin) {
  const adapter = plugin && plugin.app && plugin.app.vault && plugin.app.vault.adapter;
  try {
    return adapter && typeof adapter.getBasePath === "function"
      ? adapter.getBasePath()
      : (adapter && adapter.basePath) || "";
  } catch (_) {
    return (adapter && adapter.basePath) || "";
  }
}

function articleDecodeDiff(stdout, outcome = {}) {
  let value;
  try {
    value = JSON.parse(String(stdout ?? ""));
  } catch (_) {
    const detail = String(outcome.stderr || "").split("\n")[0].trim();
    return {
      ok: false,
      code: outcome.exitCode === 0 ? "bad-json" : "diff-failed",
      message: detail || "Bob returned invalid JSON.",
    };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "bad-shape", message: "Bob returned an invalid comparison." };
  }
  const refusal = value.error && typeof value.error === "object" && !Array.isArray(value.error)
    ? value.error
    : null;
  if (refusal) {
    return {
      ok: false,
      code: String(refusal.code || "diff-failed"),
      message: String(refusal.message || "Bob could not compare these versions."),
    };
  }
  if (outcome.exitCode !== 0) {
    const detail = String(outcome.stderr || "").split("\n")[0].trim();
    return {
      ok: false,
      code: "diff-failed",
      message: detail || "Bob could not compare these versions.",
    };
  }
  if (value.schema_version !== 1 || value.command !== "prose.diff") {
    return { ok: false, code: "schema-mismatch", message: "Bob returned an unsupported comparison." };
  }
  if (!Array.isArray(value.capabilities) || !value.capabilities.includes("prose_diff_v1")) {
    return {
      ok: false,
      code: "capability-missing",
      message: "Comparing versions needs a bob that reports prose_diff_v1.",
    };
  }
  if (!Array.isArray(value.sections) || !Array.isArray(value.unchanged)) {
    return { ok: false, code: "bad-shape", message: "Bob returned an incomplete comparison." };
  }
  return { ok: true, report: value };
}

BobArticlesPlugin.prototype.articlePrintSnapshot = function articlePrintSnapshot(path, versionId) {
  const notePath = typeof path === "string" ? path.trim() : "";
  const id = typeof versionId === "string" ? versionId.trim() : "";
  if (!notePath || !id) {
    return Promise.resolve({ ok: false, code: "invalid-snapshot", message: "A note and saved version are required." });
  }
  const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
  return articleSpawnBob(
    resolved.path,
    ["prose", "snapshots", notePath, "--print", id],
    "",
    articleVaultPath(this),
    { timeout: 10000, decoder: articleDecodeSnapshotText },
  );
};

BobArticlesPlugin.prototype.articleDiffSnapshot = function articleDiffSnapshot(path, options = {}) {
  const notePath = typeof path === "string" ? path.trim() : "";
  const from = typeof options.from === "string" ? options.from.trim() : "";
  const to = typeof options.to === "string" ? options.to.trim() : "";
  const hasStdin = Object.prototype.hasOwnProperty.call(options, "stdin");
  if (!notePath || !from) {
    return Promise.resolve({ ok: false, code: "invalid-diff", message: "A note and a saved version are required." });
  }
  if (hasStdin && to) {
    return Promise.resolve({
      ok: false,
      code: "invalid-diff",
      message: "A live buffer cannot be compared with a second saved version.",
    });
  }
  const args = ["prose", "diff", notePath, from];
  if (to) args.push(to);
  args.push("-f", "json");
  let input = "";
  if (hasStdin) {
    args.push("-s");
    input = String(options.stdin ?? "");
  }
  const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
  return articleSpawnBob(
    resolved.path,
    args,
    input,
    articleVaultPath(this),
    { timeout: 10000, decoder: articleDecodeDiff },
  );
};

BobArticlesPlugin.prototype.articleEnsureOutline = function articleEnsureOutline(snapshot, options = {}) {
  if (!snapshot || !snapshot.file || !snapshot.view || !snapshot.view.editor) return;
  if (!articleHasArticleType(this.articleFrontmatter(snapshot.file))) return;
  const path = snapshot.file.path;
  if (!options.force && this.articleOutlines && this.articleOutlines.has(path)) {
    this.articleRefreshStatusBar(snapshot.view);
    this.articleRefreshSecnoViews(path);
    return;
  }
  void this.articleRefreshOutlineFromBuffer(path, snapshot.view);
};

BobArticlesPlugin.prototype.articleOutlineViewForPath = function articleOutlineViewForPath(path, preferredView) {
  const workspace = this.app && this.app.workspace;
  if (workspace && typeof workspace.getLeavesOfType === "function") {
    for (const leaf of workspace.getLeavesOfType("markdown")) {
      const view = leaf && leaf.view;
      if (view && view.file && view.file.path === path && view.editor
        && articleHasArticleType(this.articleFrontmatter(view.file))) return view;
    }
    return null;
  }
  const view = preferredView || this.articleViewForPath(path);
  return view && view.file && view.file.path === path && view.editor
    && articleHasArticleType(this.articleFrontmatter(view.file)) ? view : null;
};

BobArticlesPlugin.prototype.articleOutlineText = function articleGetOutlineText(view, file) {
  return articleOutlineText(this, view, file);
};

BobArticlesPlugin.prototype.articleClearOutlineRetry = function articleClearOutlineRetry(path) {
  const pending = this.articleOutlineRetryTimers && this.articleOutlineRetryTimers.get(path);
  if (!pending) return false;
  this.articleOutlineRetryTimers.delete(path);
  clearTimeout(pending.timer);
  pending.resolve(false);
  return true;
};

BobArticlesPlugin.prototype.articleClearAllOutlineRetryTimers = function articleClearAllOutlineRetryTimers() {
  for (const path of Array.from(this.articleOutlineRetryTimers?.keys?.() || [])) {
    this.articleClearOutlineRetry(path);
  }
};

BobArticlesPlugin.prototype.articleWaitOutlineRetry = function articleWaitOutlineRetry(path, delay) {
  if (!(this.articleOutlineRetryTimers instanceof Map)) this.articleOutlineRetryTimers = new Map();
  return new Promise((resolve) => {
    const pending = { timer: null, resolve };
    pending.timer = setTimeout(() => {
      if (this.articleOutlineRetryTimers.get(path) === pending) this.articleOutlineRetryTimers.delete(path);
      resolve(true);
    }, delay);
    this.articleOutlineRetryTimers.set(path, pending);
  });
};

BobArticlesPlugin.prototype.articleOutlineRequestIsLive = function articleOutlineRequestIsLive(path, generation, preferredView) {
  return this.articleProseUnloaded !== true
    && this.articleProseRequestIsCurrent(path, generation)
    && Boolean(this.articleOutlineViewForPath(path, preferredView));
};

BobArticlesPlugin.prototype.articleRunOutlineWithRetries = async function articleRunOutlineWithRetries(path, view, requestGeneration) {
  let attempts = 0;
  let triedCachedText = false;
  let latestView = view;
  let latestText = "";
  while (attempts < 3) {
    if (!this.articleOutlineRequestIsLive(path, requestGeneration, latestView)) return { stopped: true };
    latestView = this.articleOutlineViewForPath(path, latestView);
    if (!latestView) return { stopped: true };
    const file = latestView.file;
    latestText = await this.articleOutlineText(latestView, file);
    if (!this.articleOutlineRequestIsLive(path, requestGeneration, latestView)) return { stopped: true };

    let result;
    try {
      result = await this.articleRunPlan("format", path, latestText, { timeout: ARTICLE_BOB_OUTLINE_TIMEOUT_MS });
    } catch (error) {
      result = { ok: false, code: "spawn-error", message: String(error && error.message || error) };
    }
    attempts += 1;
    if (!this.articleOutlineRequestIsLive(path, requestGeneration, latestView)) return { stopped: true };

    const reason = result?.plan?.reason && typeof result.plan.reason === "object" ? result.plan.reason : {};
    const notArticle = result?.ok && result.plan?.status === "skipped"
      && String(reason.code || result.plan.code || "") === "not-article";
    if (notArticle && !triedCachedText && attempts < 3 && articleHasArticleType(this.articleFrontmatter(file))) {
      triedCachedText = true;
      const cachedRead = this.app?.vault?.cachedRead;
      if (typeof cachedRead === "function") {
        try { latestText = await cachedRead.call(this.app.vault, file); }
        catch (_) { return { result, view: latestView, text: latestText, attempts }; }
        if (!this.articleOutlineRequestIsLive(path, requestGeneration, latestView)) return { stopped: true };
        try {
          result = await this.articleRunPlan("format", path, latestText, { timeout: ARTICLE_BOB_OUTLINE_TIMEOUT_MS });
        } catch (error) {
          result = { ok: false, code: "spawn-error", message: String(error && error.message || error) };
        }
        attempts += 1;
        if (!this.articleOutlineRequestIsLive(path, requestGeneration, latestView)) return { stopped: true };
      }
    }

    if (result?.ok && result.plan) return { result, view: latestView, text: latestText, attempts };
    if (!articleIsTransientOutlineFailure(result) || attempts >= 3) {
      return { result: result || { ok: false, code: "spawn-error", message: "bob could not read this prose note." }, view: latestView, text: latestText, attempts };
    }
    const delay = ARTICLE_OUTLINE_RETRY_DELAYS_MS[attempts - 1];
    if (!(await this.articleWaitOutlineRetry(path, delay))) return { stopped: true };
  }
  return { stopped: true };
};

BobArticlesPlugin.prototype.articleRememberFailedPlan = function articleRememberFailedPlan(path, result, options = {}) {
  if (!path || !this.articleProseRequestIsCurrent(path, options.requestGeneration)) return false;
  const current = this.articleProseSnapshots?.get?.(path) || null;
  const currentGeneration = current ? current.generation : null;
  if (currentGeneration !== options.startingSnapshotGeneration
    && ["ready", "refused"].includes(current?.status)) return false;
  if (!(this.articleProseSnapshots instanceof Map)) this.articleProseSnapshots = new Map();
  if (!(this.articleProseGenerations instanceof Map)) this.articleProseGenerations = new Map();
  const generation = (this.articleProseGenerations.get(path) || 0) + 1;
  this.articleProseGenerations.set(path, generation);
  const refusal = Object.freeze({
    code: String(result?.code || "unknown"),
    message: String(result?.message || "Bob Prose couldn't read this note."),
  });
  this.articleProseSnapshots.set(path, Object.freeze({
    path,
    generation,
    status: "failed",
    outline: null,
    findings: Object.freeze([]),
    refusal,
    numbering: null,
  }));
  this.articleProseNotify(path);
  return true;
};

BobArticlesPlugin.prototype.articleRefreshOutlineFromBuffer = async function articleRefreshOutlineFromBuffer(path, view) {
  const startingSnapshotGeneration = this.articleProseSnapshots?.get?.(path)?.generation ?? null;
  const requestGeneration = this.articleBeginProseRequest(path);
  const outcome = await this.articleRunOutlineWithRetries(path, view, requestGeneration);
  if (outcome.stopped || !outcome.result) return;
  if (!outcome.result.ok || !outcome.result.plan) {
    this.articleRememberFailedPlan(path, outcome.result, { requestGeneration, startingSnapshotGeneration });
    return;
  }
  this.articleRememberPlan(path, outcome.result.plan, { applied: false, requestGeneration });
  if (outcome.result.plan.status === "skipped" || outcome.result.plan.status === "error") return;
  if (outcome.view) this.articleRefreshStatusBar(outcome.view);
};

BobArticlesPlugin.prototype.articleObserveLookUpdate = function articleObserveLookUpdate(update) {
  if (!this.articleLookState || !update) return;
  const path = this.articlePathForCmView(update.view);
  if (path) {
    if (update.view && update.view.composing) this.articleLookState.composing.add(path);
    else this.articleLookState.composing.delete(path);
    if (update.docChanged) {
      try {
        const hintView = this.articleViewForPath(path) || this.articleActiveMarkdownView();
        if (hintView) this.articleScheduleStaleHint(path, hintView);
      } catch (error) {}
    }
  }
  let active = null;
  try {
    active = this.articleActiveMarkdownView();
  } catch (error) {
    active = null;
  }
  if (!active || !active.file || !active.editor) return;
  try {
    const activeCm = active.editor.cm || null;
    if (activeCm && update.view && update.view !== activeCm) return;
  } catch (error) {}
  let activePath = null;
  try {
    activePath = this.articlePathForCmView(update.view) || active.file.path;
  } catch (error) {
    activePath = active.file.path;
  }
  if (!activePath || activePath !== active.file.path) return;
  this.articleRefreshStatusBar(active);
};

BobArticlesPlugin.prototype.articleViewForPath = function articleViewForPath(path) {
  if (!path) return null;
  const workspace = this.app && this.app.workspace;
  if (workspace && typeof workspace.getLeavesOfType === "function") {
    for (const leaf of workspace.getLeavesOfType("markdown")) {
      const view = leaf && leaf.view;
      if (view && view.file && view.file.path === path && view.editor) return view;
    }
  }
  const active = this.articleActiveMarkdownView();
  return active && active.file && active.file.path === path ? active : null;
};

BobArticlesPlugin.prototype.articleScheduleStaleHint = function articleScheduleStaleHint(path, view) {
  if (!this.articleLookState) return;
  articleNoteStaleHintEdit(this.articleLookState, path);
  this.articleArmStaleHintTimer(path, view);
};

BobArticlesPlugin.prototype.articleArmStaleHintTimer = function articleArmStaleHintTimer(path, view) {
  if (!this.articleStaleTimers) this.articleStaleTimers = new Map();
  const existing = this.articleStaleTimers.get(path);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    this.articleStaleTimers.delete(path);
    void this.articleFireStaleHint(path, view);
  }, ARTICLE_STALE_HINT_MS);
  this.articleStaleTimers.set(path, timer);
};

BobArticlesPlugin.prototype.articleFireStaleHint = async function articleFireStaleHint(path, view) {
  if (!this.articleLookState) return;
  const liveView = this.articleViewForPath(path) || view;
  const composing = this.articleLookState.composing.has(path)
    || Boolean(liveView && liveView.editor && liveView.editor.cm && liveView.editor.cm.composing);
  const decision = articleNoteStaleHintTimer(this.articleLookState, path, {
    desktop: articleIsDesktopApp(),
    enabled: !(this.settings && this.settings.staleNumberHints === false),
    composing,
  });
  if (decision.action === "schedule") {
    this.articleArmStaleHintTimer(path, liveView);
    return;
  }
  if (decision.action !== "spawn") return;
  if (!liveView || !liveView.editor) {
    articleNoteStaleHintResult(this.articleLookState, path, decision.version);
    return;
  }
  const startingSnapshotGeneration = this.articleProseSnapshots?.get?.(path)?.generation ?? null;
  const requestGeneration = this.articleBeginProseRequest(path);
  const outcome = await this.articleRunOutlineWithRetries(path, liveView, requestGeneration);
  const settled = articleNoteStaleHintResult(this.articleLookState, path, decision.version);
  if (!this.articleOutlineRequestIsLive(path, requestGeneration, liveView)) return;
  if (settled.reschedule) this.articleArmStaleHintTimer(path, liveView);
  if (!settled.accept) {
    if (!settled.reschedule && !this.articleProseSnapshots?.has?.(path)) {
      const currentView = this.articleOutlineViewForPath(path, liveView);
      if (currentView) this.articleEnsureOutline({ file: currentView.file, view: currentView }, { force: true });
    }
    return;
  }
  if (outcome.stopped || !outcome.result) return;
  const currentText = outcome.view?.editor?.getValue?.();
  if (typeof currentText === "string" && currentText.length > 0 && currentText !== outcome.text) {
    articleNoteStaleHintEdit(this.articleLookState, path);
    this.articleArmStaleHintTimer(path, outcome.view);
    if (!this.articleProseSnapshots?.has?.(path)) {
      this.articleEnsureOutline({ file: outcome.view.file, view: outcome.view }, { force: true });
    }
    return;
  }
  if (!outcome.result.ok || !outcome.result.plan) {
    this.articleRememberFailedPlan(path, outcome.result, { requestGeneration, startingSnapshotGeneration });
    this.articleRefreshStatusBar(outcome.view || liveView);
    return;
  }
  this.articleRememberPlan(path, outcome.result.plan, { applied: false, requestGeneration });
  if (outcome.result.plan.status === "skipped" || outcome.result.plan.status === "error") return;
  this.articleRefreshStatusBar(outcome.view || liveView);
};

BobArticlesPlugin.prototype.articleRenderReadingSecnos = function articleRenderReadingSecnos(el, ctx) {
  if (!el || !ctx || !this.articleOutlines) return;
  const path = ctx.sourcePath;
  if (!path) return;
  const outline = this.articleOutlines.get(path);
  if (!outline) return;
  let headings = [];
  try {
    headings = typeof el.querySelectorAll === "function" ? el.querySelectorAll("h1, h2, h3, h4, h5, h6") : [];
  } catch (error) {
    headings = [];
  }
  for (const heading of headings) {
    let info = null;
    try {
      info = typeof ctx.getSectionInfo === "function"
        ? (ctx.getSectionInfo(heading) || ctx.getSectionInfo(el))
        : null;
    } catch (error) {
      info = null;
    }
    if (!info || !Number.isInteger(info.lineStart)) continue;
    const line = info.lineStart + 1;
    const section = articleSectionAtLine(outline, line);
    if (!section || section.line !== line) continue;
    articleWrapHeadingElement(heading, section, undefined, {
      savesBlocked: Boolean(this.articleUndoBlocked && this.articleUndoBlocked.has(path)),
    });
  }
};

BobArticlesPlugin.prototype.articleSetupStatusBar = function articleSetupStatusBar() {
  if (typeof this.addStatusBarItem !== "function") return;
  const el = this.addStatusBarItem();
  if (!el) return;
  this.articleStatusEl = el;
  if (typeof el.addClass === "function") el.addClass("bob-article-status");
  else if (el.classList && typeof el.classList.add === "function") el.classList.add("bob-article-status");
  this.articlePaintStatusBar(null);
};

BobArticlesPlugin.prototype.articleRefreshStatusBar = function articleRefreshStatusBar(view) {
  try {
    let active = null;
    try {
      active = this.articleActiveMarkdownView();
    } catch (error) {
      active = null;
    }
    if (!active || !active.file) {
      this.articlePaintStatusBar(null);
      return;
    }
    const viewPath = view && view.file && view.file.path;
    if (viewPath && viewPath !== active.file.path) {
      return;
    }
    const target = active;
    if (!target.file || !articleHasArticleType(this.articleFrontmatter(target.file))) {
      this.articlePaintStatusBar(null);
      return;
    }
    const outline = this.articleOutlines ? this.articleOutlines.get(target.file.path) : null;
    let line = 1;
    try {
      if (target.editor && typeof target.editor.getCursor === "function") {
        const cursor = target.editor.getCursor();
        line = (cursor && Number.isInteger(cursor.line) ? cursor.line : 0) + 1;
      } else if (target.editor && target.editor.cm && target.editor.cm.state) {
        const head = target.editor.cm.state.selection.main.head;
        line = target.editor.cm.state.doc.lineAt(head).number;
      }
    } catch (error) {
      line = 1;
    }
    this.articlePaintStatusBar(articleStatusBarModel(outline, line));
  } catch (error) {}
};

BobArticlesPlugin.prototype.articlePaintStatusBar = function articlePaintStatusBar(model) {
  const el = this.articleStatusEl;
  if (!el) return;
  const hide = !model;
  const text = hide ? "" : String(model.text || "");
  const title = hide ? "" : String(model.title || "");
  const key = [hide ? "1" : "0", text, title].join("\0");
  if (this.articleStatusPaintKey === key) {
    return;
  }
  this.articleStatusPaintKey = key;
  if (typeof el.toggleClass === "function") {
    el.toggleClass("bob-article-status-hidden", hide);
  } else if (el.classList && typeof el.classList.toggle === "function") {
    el.classList.toggle("bob-article-status-hidden", hide);
  }
  if (typeof el.setText === "function") el.setText(text);
  else el.textContent = text;
  if (typeof el.setAttribute === "function") {
    if (title) el.setAttribute("aria-label", title);
    else el.removeAttribute("aria-label");
  }
  el.title = title;
};
