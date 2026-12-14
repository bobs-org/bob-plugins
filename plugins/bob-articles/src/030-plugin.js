class BobArticlesPlugin extends Plugin {
  async onload() {
    const stored = await this.loadData();
    this.settings = { ...articleDefaultSettings(), ...(stored || {}) };
    this.articleActiveSnapshot = null;
    this.articleUndoBlocked = new Set();
    this.articleFormatHistory = new Map();
    this.articleRefusalNotices = new Set();
    this.articleBobErrorNoticed = false;
    this.articleBobProseUpdateNoticed = false;
    this.articleBobProseSummaryUpdateNoticed = false;
    this.articleLeaveTimers = new Set();
    this.articleSaveCommand = null;
    this.articleOutlines = new Map();
    this.articleLookGeneration = new Map();
    this.articleProseSnapshots = new Map();
    this.articleProseGenerations = new Map();
    this.articleProseRequestGenerations = new Map();
    this.articleProseListeners = new Set();
    this.articleLookState = articleCreateLookState();
    this.articleStaleTimers = new Map();
    this.articleOutlineRetryTimers = new Map();
    this.articleStatusEl = null;
    this.articleSetupProseApi();

    this.addSettingTab(new BobArticlesSettingTab(this.app, this));
    this.addCommand({
      id: "format-article",
      name: "Format prose note",
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || !articleHasArticleType(this.articleFrontmatter(view.file))) return false;
        if (checking) return true;
        void this.articleFormatActive(view, { save: true });
        return true;
      },
    });
    this.addCommand({
      id: "toggle-section-numbers",
      name: "Toggle section numbers",
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || !articleHasArticleType(this.articleFrontmatter(view.file))) return false;
        if (checking) return true;
        void this.articleToggleSectionNumbers(view);
        return true;
      },
    });
    this.addCommand({
      id: "convert-to-article",
      name: "Convert note to prose note…",
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || articleHasArticleType(this.articleFrontmatter(view.file))) return false;
        if (checking) return true;
        void this.articleAdoptActive(view);
        return true;
      },
    });
    this.addCommand({
      id: "extract-prose-section",
      name: "Extract section to prose note",
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || !this.articleCanExtractProseSection(view)) return false;
        if (checking) return true;
        void this.articleExtractProseSection(view);
        return true;
      },
    });
    this.addCommand({
      id: "inline-prose-note",
      name: "Inline prose note into parent",
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || !articleHasArticleType(this.articleFrontmatter(view.file))) return false;
        if (checking) return true;
        void this.articleInlineProseNote(view);
        return true;
      },
    });
    this.addCommand({
      id: "toggle-prose-section",
      name: "Extract or inline prose section",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "E" }],
      checkCallback: (checking) => {
        const view = this.articleActiveMarkdownView();
        if (!view || !this.articleCanExtractProseSection(view)) return false;
        if (checking) return true;
        void this.articleToggleProseSection(view);
        return true;
      },
    });

    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.on === "function") {
      for (const eventName of ["file-open", "active-leaf-change", "layout-change"]) {
        this.registerEvent(workspace.on(eventName, () => this.articleHandleActiveChange()));
      }
    }
    const metadataCache = this.app && this.app.metadataCache;
    if (metadataCache && typeof metadataCache.on === "function") {
      this.registerEvent(
        metadataCache.on("changed", (file) => this.articleHandleMetadataChange(file)),
      );
    }
    if (ArticleEditorView && ArticleEditorView.updateListener) {
      this.registerEditorExtension(
        ArticleEditorView.updateListener.of((update) => this.articleObserveEditorUpdate(update)),
      );
    }
    this.articleWrapSaveCommand();
    this.articleSetupLook();
    this.articleHandleActiveChange(true);
    this.app?.workspace?.trigger?.("bob-articles:prose-api-changed");
  }

  onunload() {
    if (this.articleSaveCommand && this.articleSaveCommand.command.callback === this.articleSaveCommand.wrapper) {
      this.articleSaveCommand.command.callback = this.articleSaveCommand.original;
    }
    for (const timer of this.articleLeaveTimers || []) clearTimeout(timer);
    this.articleDisposeProseApi();
    this.app?.workspace?.trigger?.("bob-articles:prose-api-changed");
    this.articleTeardownLook();
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.getLeavesOfType === "function") {
      for (const leaf of workspace.getLeavesOfType("markdown")) {
        const element = leaf && leaf.view && leaf.view.containerEl;
        if (element && element.classList) {
          element.classList.remove("bob-article", "bob-article-serif");
        }
      }
    }
  }

  articleActiveMarkdownView() {
    const workspace = this.app && this.app.workspace;
    if (!workspace) return null;
    try {
      if (typeof workspace.getActiveViewOfType === "function") {
        const view = workspace.getActiveViewOfType(MarkdownView);
        if (view && view.file && view.editor) return view;
      }
      const leaf = typeof workspace.getMostRecentLeaf === "function" ? workspace.getMostRecentLeaf() : null;
      return leaf && leaf.view instanceof MarkdownView ? leaf.view : null;
    } catch (error) {
      return null;
    }
  }

  articleFrontmatter(file) {
    if (!file || !this.app || !this.app.metadataCache) return null;
    try {
      return this.app.metadataCache.getFileCache(file)?.frontmatter || null;
    } catch (error) {
      return null;
    }
  }

  articleSnapshot(view) {
    return view && view.file && view.editor
      ? { file: view.file, path: view.file.path, view }
      : null;
  }

  articleHandleActiveChange(initial = false) {
    const current = this.articleSnapshot(this.articleActiveMarkdownView());
    const previous = this.articleActiveSnapshot;
    if (
      !initial && previous && previous.path && (!current || previous.path !== current.path) &&
      articleHasArticleType(this.articleFrontmatter(previous.file))
    ) {
      this.articleQueueLeave(previous);
    }
    this.articleActiveSnapshot = current;
    this.articleActiveIsProse = Boolean(current && articleHasArticleType(this.articleFrontmatter(current.file)));
    this.articleRefreshViewClasses();
    const pathChanged = !previous || !current || previous.path !== current.path;
    if (current && (initial || pathChanged)) this.articleEnsureOutline(current, { force: pathChanged });
    this.articleRefreshStatusBar(current && current.view);
  }

  // A note can open before Obsidian has read its type, as on a first index, or
  // become prose while open. Ask bob for its plan when the type arrives.
  articleHandleMetadataChange(file) {
    this.articleRefreshViewClasses();
    const active = this.articleActiveSnapshot;
    if (!active || !file || file.path !== active.path) return;
    const wasProse = this.articleActiveIsProse;
    this.articleActiveIsProse = Boolean(articleHasArticleType(this.articleFrontmatter(active.file)));
    if (this.articleActiveIsProse && !wasProse) this.articleEnsureOutline(active, { force: true });
  }

  articleRefreshViewClasses() {
    const workspace = this.app && this.app.workspace;
    if (!workspace || typeof workspace.getLeavesOfType !== "function") return;
    for (const leaf of workspace.getLeavesOfType("markdown")) {
      const view = leaf && leaf.view;
      const element = view && view.containerEl;
      if (!element || !element.classList) continue;
      const isArticle = view.file && articleHasArticleType(this.articleFrontmatter(view.file));
      element.classList.toggle("bob-article", Boolean(isArticle));
      const serif = Boolean(isArticle) && (!this.settings || this.settings.articleTypeface !== "theme");
      element.classList.toggle("bob-article-serif", serif);
      if (!isArticle && view.file && (this.articleOutlines?.has(view.file.path)
        || this.articleProseSnapshots?.has(view.file.path))) {
        this.articleForgetPlan(view.file.path);
      }
    }
  }

  articleWrapSaveCommand() {
    const commands = this.app && this.app.commands && this.app.commands.commands;
    const command = commands && commands["editor:save-file"];
    if (!command || typeof command.callback !== "function") return;
    const original = command.callback;
    const wrapper = async (...args) => {
      const view = this.articleActiveMarkdownView();
      try {
        if (view && this.settings.formatOnSave) await this.articleFormatView(view);
      } catch (error) {
        console.warn("Bob Prose could not format before save", error);
      }
      return original.apply(command, args);
    };
    command.callback = wrapper;
    this.articleSaveCommand = { command, original, wrapper };
  }

  articleObserveEditorUpdate(update) {
    const view = this.articleActiveMarkdownView();
    const path = view && view.file && view.file.path;
    if (path && update && Array.isArray(update.transactions)) {
      const history = this.articleFormatHistory.get(path);
      for (const transaction of update.transactions) {
        const event = String(
          (ArticleTransaction && ArticleTransaction.userEvent
            ? transaction.annotation(ArticleTransaction.userEvent)
            : "") || "",
        );
        if ((event === "undo" || event === "input.undo") && history) {
          const current = update.state.doc.toString();
          if (current === history.before) this.articleUndoBlocked.add(path);
        } else if (
          event === "paste" || event === "input.paste" ||
          event === "input" || event.startsWith("input.") || event.startsWith("delete.")
        ) {
          this.articleUndoBlocked.delete(path);
          this.articleFormatHistory.delete(path);
        }
      }
    }
    this.articleObserveLookUpdate(update);
  }

  async articleFormatActive(view, options = {}) {
    await this.articleFormatView(view, options);
    if (options.save && view && typeof view.save === "function") {
      try { await view.save(); } catch (error) { console.warn("Bob Prose could not save the formatted note", error); }
    }
  }

  // Toggle section numbers: read the note's current `section_numbers` from
  // the metadata cache and ask bob to flip it and format in one plan, applied
  // as one undoable transaction exactly like Format prose note.
  async articleToggleSectionNumbers(view) {
    if (!view || !view.file || !view.editor) return false;
    const frontmatter = this.articleFrontmatter(view.file);
    if (!articleHasArticleType(frontmatter)) return false;
    const sectionNumbers = articleSectionNumbersToggleState(frontmatter);
    await this.articleFormatActive(view, { save: true, sectionNumbers });
    return true;
  }

  async articleFormatView(view, options = {}) {
    if (!view || !view.file || !view.editor) return false;
    if (!articleHasArticleType(this.articleFrontmatter(view.file))) return false;
    const path = view.file.path;
    const explicit = options.sectionNumbers === "on" || options.sectionNumbers === "off";
    if (!explicit && this.articleUndoBlocked.has(path)) return false;
    const requestGeneration = this.articleBeginProseRequest(path);
    const sent = view.editor.getValue();
    const result = explicit
      ? await this.articleRunPlan("format", path, sent, { sectionNumbers: options.sectionNumbers })
      : await this.articleRunPlan("format", path, sent);
    if (!result.ok) {
      if (explicit) this.articleShowNotice(result.detail || result.message || "bob could not toggle section numbers.");
      else this.articleReportRunFailure(result);
      return false;
    }
    const plan = result.plan;
    if (plan.status === "skipped" || plan.status === "error") {
      this.articleRememberPlan(path, plan, { requestGeneration });
      this.articleReportRefusal(path, plan, { always: explicit });
      return false;
    }
    if (view.editor.getValue() !== sent) return false;
    let formatted;
    let changes;
    try {
      formatted = articleApplyEditsToText(sent, plan.edits);
      changes = articleBuildChanges(sent, plan.edits);
      if (articleApplyChangesToText(sent, changes) !== formatted) {
        throw new Error("article edits do not reproduce bob's plan");
      }
    } catch (error) {
      console.warn("Bob Prose received edits it could not apply", error);
      return false;
    }
    if (formatted !== sent && !this.articleDispatchChanges(view, sent, formatted, changes)) return false;
    if (formatted !== sent) this.articleFormatHistory.set(path, { before: sent, after: formatted });
    this.articleRememberPlan(path, plan, { applied: formatted !== sent, requestGeneration });
    await this.articleApplyInbound(plan);
    if (plan.status === "changed") this.articleShowNotice(articleNoticeText(plan));
    return formatted !== sent;
  }

  articleDispatchChanges(view, before, formatted, changes) {
    const cm = view && view.editor && view.editor.cm;
    if (!cm || typeof cm.dispatch !== "function") {
      console.warn("Bob Prose needs the CodeMirror editor to apply a format safely.");
      return false;
    }
    try {
      const spec = { changes };
      if (ArticleTransaction && ArticleTransaction.userEvent) {
        spec.annotations = ArticleTransaction.userEvent.of("input");
      }
      cm.dispatch(spec);
      return view.editor.getValue() === formatted;
    } catch (error) {
      console.warn("Bob Prose could not apply the format transaction", error);
      return false;
    }
  }

  async articleAdoptActive(view) {
    if (!view || !view.file || !view.editor) return;
    const path = view.file.path;
    const requestGeneration = this.articleBeginProseRequest(path);
    const sent = view.editor.getValue();
    const result = await this.articleRunPlan("adopt", path, sent);
    if (!result.ok) {
      this.articleReportRunFailure(result);
      return;
    }
    const plan = result.plan;
    if (plan.status === "skipped" || plan.status === "error") {
      this.articleRememberPlan(path, plan, { requestGeneration });
      this.articleReportRefusal(path, plan, { always: true });
      return;
    }
    let formatted;
    let changes;
    try {
      formatted = articleApplyEditsToText(sent, plan.edits);
      changes = articleBuildChanges(sent, plan.edits);
      if (articleApplyChangesToText(sent, changes) !== formatted) throw new Error("invalid article plan edits");
    } catch (error) {
      this.articleReportRunFailure({ code: "bad-shape", message: "bob returned edits that could not be applied." });
      return;
    }
    const outline = plan.outline;
    const summarySupported = Boolean(outline && Object.prototype.hasOwnProperty.call(outline, "summary"));
    if (!summarySupported) this.articleReportProseSummaryUpdate();
    new BobArticleAdoptModal(
      this.app, this, view, sent, formatted, changes, plan, requestGeneration, summarySupported,
    ).open();
  }

  async articleCommitAdoption(view, sent, formatted, changes, plan, requestGeneration) {
    if (!view || !view.editor || view.editor.getValue() !== sent) {
      this.articleShowNotice("The note changed while the preview was open. Reopen the preview to convert it.");
      return false;
    }
    if (formatted !== sent) {
      if (!this.articleDispatchChanges(view, sent, formatted, changes)) return false;
      this.articleFormatHistory.set(view.file.path, { before: sent, after: formatted });
    }
    this.articleRememberPlan(view.file.path, plan, { applied: formatted !== sent, requestGeneration });
    await this.articleApplyInbound(plan);
    if (plan.status === "changed") this.articleShowNotice(articleNoticeText(plan));
    if (typeof view.save === "function") {
      try { await view.save(); } catch (error) { console.warn("Bob Prose could not save the adopted note", error); }
    }
    return true;
  }

  async articleApplyInbound(plan) {
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.process !== "function" || typeof vault.getAbstractFileByPath !== "function") return;
    const groups = new Map();
    for (const entry of plan.inbound || []) {
      if (!entry || typeof entry.path !== "string" || !Number.isInteger(entry.line) || entry.line < 1) continue;
      const group = groups.get(entry.path) || [];
      group.push(entry);
      groups.set(entry.path, group);
    }
    for (const [path, entries] of groups) {
      const file = vault.getAbstractFileByPath(path);
      if (!file) continue;
      try {
        await vault.process(file, (current) => {
          const lines = String(current).split("\n");
          let changed = false;
          for (const entry of entries) {
            const index = entry.line - 1;
            if (index >= lines.length || typeof entry.before !== "string" || typeof entry.after !== "string") continue;
            const raw = lines[index];
            const ending = raw.endsWith("\r") ? "\r" : "";
            if (raw.slice(0, raw.length - ending.length) !== entry.before) continue;
            lines[index] = entry.after + ending;
            changed = true;
          }
          return changed ? lines.join("\n") : current;
        });
      } catch (error) {
        console.warn(`Bob Prose could not update inbound links in ${path}`, error);
      }
    }
  }

  articleQueueLeave(snapshot) {
    if (!this.settings.formatOnLeave || !snapshot || !snapshot.file) return;
    if (this.articleUndoBlocked && this.articleUndoBlocked.has(snapshot.file.path)) return;
    const timer = setTimeout(() => {
      this.articleLeaveTimers.delete(timer);
      const active = this.articleActiveMarkdownView();
      if (active && active.file && active.file.path === snapshot.file.path) return;
      void this.articleFormatSavedFile(snapshot.file, snapshot.view);
    }, 100);
    this.articleLeaveTimers.add(timer);
  }

  async articleFormatSavedFile(file, previousView) {
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.read !== "function" || typeof vault.process !== "function") return;
    if (this.articleUndoBlocked && this.articleUndoBlocked.has(file.path)) return;
    if (!articleHasArticleType(this.articleFrontmatter(file))) return;
    const requestGeneration = this.articleBeginProseRequest(file.path);
    let sent;
    if (previousView && typeof previousView.save === "function") {
      try { await previousView.save(); } catch (error) { /* Read the saved file and keep the leave path best-effort. */ }
    }
    try { sent = await vault.read(file); } catch (error) { return; }
    const result = await this.articleRunPlan("format", file.path, sent);
    if (!result.ok) {
      this.articleReportRunFailure(result);
      return;
    }
    const plan = result.plan;
    if (plan.status === "skipped" || plan.status === "error") {
      this.articleRememberPlan(file.path, plan, { requestGeneration });
      this.articleReportRefusal(file.path, plan);
      return;
    }
    let formatted;
    try { formatted = articleApplyEditsToText(sent, plan.edits); }
    catch (error) { this.articleReportRunFailure({ code: "bad-shape", message: "bob returned invalid edits." }); return; }
    let applied = false;
    if (formatted !== sent) {
      try {
        await vault.process(file, (current) => {
          if (current !== sent) return current;
          applied = true;
          return formatted;
        });
      } catch (error) {
        applied = false;
      }
    }
    if (applied || formatted === sent) {
      this.articleRememberPlan(file.path, plan, { applied, requestGeneration });
      await this.articleApplyInbound(plan);
    }
    if (plan.status === "changed" && (applied || formatted === sent)) {
      this.articleShowNotice(articleNoticeText(plan));
    }
  }

  async articleRunPlan(action, path, text, options = {}) {
    const args = articlePlanArgs(action, path, options);
    const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
    const adapter = this.app && this.app.vault && this.app.vault.adapter;
    let vaultPath = "";
    try {
      vaultPath = adapter && typeof adapter.getBasePath === "function"
        ? adapter.getBasePath()
        : (adapter && adapter.basePath) || "";
    } catch (error) {
      vaultPath = (adapter && adapter.basePath) || "";
    }
    const result = await articleSpawnBob(resolved.path, args, text, vaultPath, { timeout: options.timeout });
    if (result && result.ok && action === "format") this.articleBobCapabilities = result.capabilities || [];
    return result;
  }

  articleCanExtractProseSection(view) {
    if (!view || !view.file) return false;
    const frontmatter = this.articleFrontmatter(view.file);
    if (articleHasArticleType(frontmatter)) return true;
    const type = frontmatter && frontmatter.type;
    const values = Array.isArray(type) ? type : [type];
    return values.some((value) => ["area", "project"].includes(articleNormalizeType(value)));
  }

  async articleSaveBeforeProseConversion(view) {
    if (!view || typeof view.save !== "function") {
      this.articleShowNotice("Save the active note before extracting or inlining prose sections.");
      return false;
    }
    try {
      await view.save();
      return true;
    } catch (error) {
      this.articleShowNotice("Could not save the active note before running the prose conversion.");
      return false;
    }
  }

  async articleExtractProseSection(view) {
    if (!this.articleCanExtractProseSection(view) || !(await this.articleSaveBeforeProseConversion(view))) return false;
    const cursor = view.editor && typeof view.editor.getCursor === "function" ? view.editor.getCursor() : null;
    const line = cursor && Number.isInteger(cursor.line) ? cursor.line + 1 : 1;
    const result = await this.articleRunProseConversion("extract", view.file.path, { line });
    return this.articlePresentProseConversion(view, {
      command: "extract", notePath: view.file.path, line,
      stem: result.ok && result.plan.target ? result.plan.target.stem : "",
    }, result);
  }

  async articleInlineProseNote(view) {
    if (!view || !view.file || !articleHasArticleType(this.articleFrontmatter(view.file)) ||
        !(await this.articleSaveBeforeProseConversion(view))) return false;
    const result = await this.articleRunProseConversion("inline", view.file.path);
    return this.articlePresentProseConversion(view, {
      command: "inline", notePath: view.file.path,
    }, result);
  }

  async articleToggleProseSection(view) {
    if (!this.articleCanExtractProseSection(view) || !(await this.articleSaveBeforeProseConversion(view))) return false;
    const cursor = view.editor && typeof view.editor.getCursor === "function" ? view.editor.getCursor() : null;
    const line = cursor && Number.isInteger(cursor.line) ? cursor.line + 1 : 1;
    const extract = await this.articleRunProseConversion("extract", view.file.path, { line });
    if (!extract.ok) {
      this.articleReportProseConversionFailure(extract);
      return false;
    }
    if (extract.plan.status === "preview") {
      return this.articlePresentProseConversion(view, {
        command: "extract", notePath: view.file.path, line,
        stem: extract.plan.target ? extract.plan.target.stem : "",
      }, extract);
    }
    const next = extract.plan.next;
    if (extract.plan.status === "refused" && next && next.command === "inline" && typeof next.note === "string") {
      const inline = await this.articleRunProseConversion("inline", next.note);
      return this.articlePresentProseConversion(view, {
        command: "inline", notePath: next.note,
      }, inline);
    }
    return this.articlePresentProseConversion(view, {
      command: "extract", notePath: view.file.path, line,
    }, extract);
  }

  articlePresentProseConversion(view, context, result) {
    if (!result || !result.ok) {
      this.articleReportProseConversionFailure(result || { code: "unknown", message: "bob could not preview the prose conversion." });
      return false;
    }
    const plan = result.plan;
    if (plan.status === "preview") {
      if (context.command === "extract") {
        context.summarySupported = Object.prototype.hasOwnProperty.call(plan, "summary");
        if (!context.summarySupported) this.articleReportProseSummaryUpdate();
        else if (plan.summary && plan.summary.source === "section") {
          context.summaryCaption = "From the section's summary";
        }
      }
      context.plan = plan;
      this.articleShowProseConversion(view, context);
      return true;
    }
    if (plan.status === "refused") {
      this.articleShowNotice(articleProseConversionRefusalText(plan) || "bob refused this prose conversion.");
      return false;
    }
    this.articleShowNotice(plan.notice || "The prose conversion completed.");
    return true;
  }

  articleShowProseConversion(view, context) {
    new BobProseConversionModal(this.app, this, view, context).open();
  }

  async articleRunProseConversion(command, notePath, options = {}) {
    const isDesktop = typeof this.articleIsDesktopApp === "function"
      ? this.articleIsDesktopApp()
      : articleIsDesktopApp();
    if (!isDesktop) {
      return { ok: false, code: "desktop-only", message: "Prose section conversion needs the Obsidian desktop app." };
    }
    const args = articleProseConversionArgs(command, notePath, options);
    const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
    const adapter = this.app && this.app.vault && this.app.vault.adapter;
    let vaultPath = "";
    try {
      vaultPath = adapter && typeof adapter.getBasePath === "function"
        ? adapter.getBasePath()
        : (adapter && adapter.basePath) || "";
    } catch (error) {
      vaultPath = (adapter && adapter.basePath) || "";
    }
    const writing = options.write === true;
    const result = await articleSpawnBob(resolved.path, args, "", vaultPath, {
      decoder: articleDecodeProseConversion,
      timeout: writing ? ARTICLE_PROSE_CONVERSION_WRITE_TIMEOUT_MS : ARTICLE_PROSE_CONVERSION_PREVIEW_TIMEOUT_MS,
    });
    if (result.ok && result.plan.command !== command) {
      return { ok: false, code: "bad-shape", message: "bob returned a response for a different prose conversion." };
    }
    return result;
  }

  articleReportProseConversionFailure(result) {
    const detail = String(result && result.detail || "");
    if (/unrecognized subcommand/i.test(detail)) {
      if (this.articleBobProseUpdateNoticed) return;
      this.articleBobProseUpdateNoticed = true;
      this.articleShowNotice("Update bob to extract prose sections");
      return;
    }
    this.articleShowNotice(result && (result.message || result.detail) || "bob could not read the prose conversion response.");
  }

  articleReportProseSummaryUpdate() {
    if (this.articleBobProseSummaryUpdateNoticed) return;
    this.articleBobProseSummaryUpdateNoticed = true;
    this.articleShowNotice("Update bob to add prose summaries");
  }

  async articleCheckProseEditors(plan) {
    const touched = new Set((plan && plan.changes || []).map((change) => change && change.path).filter(Boolean));
    if (touched.size === 0) return true;
    const workspace = this.app && this.app.workspace;
    const vault = this.app && this.app.vault;
    if (!workspace || typeof workspace.getLeavesOfType !== "function") return true;
    const leaves = workspace.getLeavesOfType("markdown") || [];
    for (const leaf of leaves) {
      const view = leaf && leaf.view;
      const path = view && view.file && view.file.path;
      if (!path || !touched.has(path) || !view.editor || typeof view.editor.getValue !== "function") continue;
      if (!vault || typeof vault.read !== "function") {
        this.articleShowNotice("Could not check whether affected open notes are saved before the prose conversion.");
        return false;
      }
      try {
        const saved = await vault.read(view.file);
        const normalizeEol = (text) => String(text).replace(/\r\n?/g, "\n");
        if (normalizeEol(saved) !== normalizeEol(view.editor.getValue())) {
          this.articleShowNotice(`Save or close affected open notes before ${plan.command === "inline" ? "inlining" : "extracting"} prose sections.`);
          return false;
        }
      } catch (error) {
        this.articleShowNotice("Could not check whether affected open notes are saved before the prose conversion.");
        return false;
      }
    }
    return true;
  }

  async articleOpenProseFocus(focus) {
    if (!focus || typeof focus.path !== "string") return false;
    const workspace = this.app && this.app.workspace;
    const vault = this.app && this.app.vault;
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(focus.path)
      : null;
    try {
      if (file && workspace && typeof workspace.getLeaf === "function") {
        const leaf = workspace.getLeaf(false);
        if (leaf && typeof leaf.openFile === "function") await leaf.openFile(file);
      } else if (workspace && typeof workspace.openLinkText === "function") {
        await workspace.openLinkText(focus.path, "", false);
      }
    } catch (error) {
      this.articleShowNotice(`Could not open ${focus.path} after the prose conversion.`);
      return false;
    }
    const view = this.articleActiveMarkdownView();
    if (view && view.file && view.file.path === focus.path && view.editor && typeof view.editor.setCursor === "function") {
      view.editor.setCursor({ line: Math.max(0, Number(focus.line || 1) - 1), ch: 0 });
    }
    return true;
  }

  async articleConfirmProseConversion(context, modal) {
    const plan = context && context.plan;
    if (!plan || plan.status !== "preview" || typeof plan.fingerprint !== "string") return false;
    if (!(await this.articleCheckProseEditors(plan))) return false;
    if (context.command === "inline" && plan.focus) await this.articleOpenProseFocus(plan.focus);
    const result = await this.articleRunProseConversion(context.command, context.notePath, {
      line: context.line,
      name: context.command === "extract" ? context.stem : undefined,
      ...(context.command === "extract" && context.summarySupported ? { summary: context.summary } : {}),
      write: true,
      expect: plan.fingerprint,
    });
    if (!result.ok) {
      this.articleReportProseConversionFailure(result);
      return false;
    }
    if (result.plan.status === "refused" && result.plan.refusal && result.plan.refusal.code === "plan-changed") {
      this.articleShowNotice("The vault changed since the preview. Review the refreshed preview before confirming.");
      const refreshed = await this.articleRunProseConversion(context.command, context.notePath, {
        line: context.line,
        name: context.command === "extract" ? context.stem : undefined,
        ...(context.command === "extract" && context.summarySupported ? { summary: context.summary } : {}),
      });
      if (refreshed.ok && refreshed.plan.status === "preview" && modal && typeof modal.updatePlan === "function") {
        context.plan = refreshed.plan;
        modal.updatePlan(refreshed.plan, "The vault changed since this preview. Review the updated changes before confirming.");
      } else if (refreshed.ok && refreshed.plan.status === "refused") {
        this.articleShowNotice(articleProseConversionRefusalText(refreshed.plan) || "bob refused the refreshed preview.");
      } else if (!refreshed.ok) {
        this.articleReportProseConversionFailure(refreshed);
      }
      return false;
    }
    if (result.plan.status !== "written") {
      this.articleShowNotice(articleProseConversionRefusalText(result.plan) || result.plan.notice || "bob did not write the prose conversion.");
      return false;
    }
    if (result.plan.focus) await this.articleOpenProseFocus(result.plan.focus);
    if (result.plan.notice) this.articleShowNotice(result.plan.notice);
    return true;
  }

  articleReportRefusal(path, plan, options = {}) {
    const reason = plan.reason || {};
    const always = options.always === true;
    if (!always && reason.code === "not-article") return;
    if (!always && this.articleRefusalNotices.has(path)) return;
    if (!always) this.articleRefusalNotices.add(path);
    this.articleShowNotice(reason.message || plan.notice || "bob skipped this prose note.");
  }

  articleReportRunFailure(result) {
    if (result.code === "bob-not-found" || result.code === "timeout" || result.code === "bad-json") {
      if (this.articleBobErrorNoticed) return;
      this.articleBobErrorNoticed = true;
      const message = result.code === "bad-json"
        ? "This version of bob does not support prose notes. Update bob to use Bob Prose."
        : result.message || (result.code === "timeout" ? "bob timed out." : "bob was not found.");
      this.articleShowNotice(message);
      return;
    }
    console.warn("Bob Prose could not read the bob plan", result.message || result.code);
  }

  articleShowNotice(message) {
    try { new Notice(String(message || ""), 3500); } catch (error) { console.warn("Bob Prose notice failed", error); }
  }
}

function articleSpawnBob(binary, args, input, vaultPath, options = {}) {
  const timeoutMs = Number.isFinite(options.timeout) && options.timeout > 0
    ? options.timeout
    : ARTICLE_BOB_TIMEOUT_MS;
  return new Promise((resolve) => {
    let childProcess = options.childProcess;
    if (!childProcess) {
      try { childProcess = require("child_process"); } catch (error) { childProcess = null; }
    }
    if (!childProcess || typeof childProcess.spawn !== "function") {
      resolve({ ok: false, code: "bob-not-found", message: "Running bob needs the desktop app." });
      return;
    }
    let env = {};
    try { env = { ...(typeof process !== "undefined" ? process.env : {}) }; } catch (error) { env = {}; }
    if (vaultPath) env.BOB_DIR = vaultPath;
    env.NO_COLOR = "1";
    let child;
    const stdoutChunks = [];
    let stdoutLength = 0;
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
      finish({ ok: false, code: error && error.code === "ENOENT" ? "bob-not-found" : "spawn-error", message: String(error && error.message || error) });
      return;
    }
    timer = setTimeout(() => {
      try { child.kill(); } catch (error) { /* The timeout still wins. */ }
      finish({ ok: false, code: "timeout", message: `bob timed out after ${Math.round(timeoutMs / 1000)} s.` });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      stdoutChunks.push(buffer);
      stdoutLength += buffer.length;
      if (stdoutLength > (Number.isFinite(options.maxOutput) && options.maxOutput > 0
        ? options.maxOutput : ARTICLE_BOB_MAX_OUTPUT)) {
        try { child.kill(); } catch (error) { /* The size error still wins. */ }
        finish({
          ok: false,
          code: "output-too-large",
          message: options.outputTooLargeMessage || "bob returned oversized output.",
        });
      }
    });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", (error) => {
      finish({ ok: false, code: error && error.code === "ENOENT" ? "bob-not-found" : "spawn-error", message: String(error && error.message || error) });
    });
    child.on("close", (exitCode) => {
      if (settled) return;
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const decoder = typeof options.decoder === "function" ? options.decoder : articleDecodePlan;
      const decoded = decoder(stdout, { exitCode, stderr });
      if (decoded.ok) finish(decoded);
      else finish({ ...decoded, detail: stderr.split("\n")[0] || "" });
    });
    if (child.stdin && typeof child.stdin.on === "function") {
      child.stdin.on("error", (error) => {
        finish({ ok: false, code: "stdin-error", message: String(error && error.message || error) });
      });
    }
    try { child.stdin.end(String(input || "")); }
    catch (error) { finish({ ok: false, code: "stdin-error", message: String(error && error.message || error) }); }
  });
}
