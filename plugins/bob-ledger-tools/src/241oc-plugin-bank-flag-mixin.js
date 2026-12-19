// Session mark basket, Alt+M / Alt+Shift+M editor capture, floating
// staging pill, save-flush + `bob bank flag` spawn boundary, guarded
// [Undo], and live flag chip click navigation.

function bankFlagPendingVimRepeat(cm) {
  const inputState = cm && cm.state && cm.state.vim && cm.state.vim.inputState;
  if (!inputState) return { repeat: 1, explicit: false };
  const rawKeyBuffer = inputState.keyBuffer;
  const keyBufferText = Array.isArray(rawKeyBuffer)
    ? rawKeyBuffer.join("")
    : (typeof rawKeyBuffer === "string" ? rawKeyBuffer : "");
  const match = keyBufferText.match(/^([1-9]\d*)/);
  if (match) {
    const repeat = Math.floor(Number(match[1]));
    if (Number.isFinite(repeat) && repeat > 0) return { repeat, explicit: true };
  }
  const digits = (value) => (Array.isArray(value) ? value.join("") : (typeof value === "string" ? value : ""));
  const prefixText = digits(inputState.prefixRepeat);
  const motionText = digits(inputState.motionRepeat);
  const prefixOk = /^[1-9]\d*$/.test(prefixText);
  const motionOk = /^[1-9]\d*$/.test(motionText);
  if (prefixOk || motionOk) {
    const repeat = (prefixOk ? Math.floor(Number(prefixText)) : 1) * (motionOk ? Math.floor(Number(motionText)) : 1);
    if (Number.isFinite(repeat) && repeat > 0) return { repeat, explicit: true };
  }
  const raw = typeof inputState.getRepeat === "function" ? inputState.getRepeat() : null;
  const repeat = Math.floor(Number(raw));
  return Number.isFinite(repeat) && repeat > 0
    ? { repeat, explicit: true }
    : { repeat: 1, explicit: false };
}

function bankFlagResetVimInputState(cm) {
  const inputState = cm && cm.state && cm.state.vim && cm.state.vim.inputState;
  if (!inputState) return;
  try {
    inputState.prefixRepeat = [];
    inputState.motionRepeat = [];
    inputState.keyBuffer = [];
  } catch (_) {}
}

class BobLedgerToolsBankFlagMixin {
  setupBankFlagging() {
    this.bankFlagBasket = new BankFlagBasket();
    this.bankFlagModal = null;
    this.bankFlagDraft = null;
    this.bankFlagRecentHomes = [];
    this.bankFlagStagingExpanded = false;
    this.bankFlagKeyUnbinders = [];
    this.bankFlagHandledEvents = new WeakSet();

    if (typeof this.addCommand === "function") {
      this.addCommand({
        id: "bank-mark-row-for-flagging",
        name: "Bank: mark row for flagging",
        editorCallback: (editor, view) => {
          this.bankFlagToggleAtEditor(editor, view);
        },
      });
      this.addCommand({
        id: "bank-flag-rows",
        name: "Bank: flag rows",
        callback: () => {
          void this.bankFlagOpenModal();
        },
      });
      this.addCommand({
        id: "bank-clear-marked-rows",
        name: "Bank: clear marked rows",
        callback: () => {
          this.bankFlagClearMarks();
        },
      });
    }

    const boundTargets = new Set();
    const bindDocKeys = (target) => {
      if (!target || typeof target.addEventListener !== "function" || boundTargets.has(target)) return;
      boundTargets.add(target);
      const listener = (event) => this.bankFlagHandlePhysicalKeydown(event);
      target.addEventListener("keydown", listener, true);
      this.bankFlagKeyUnbinders.push(() => {
        try { target.removeEventListener("keydown", listener, true); } catch (_) {}
      });
    };
    if (typeof window !== "undefined") bindDocKeys(window);
    if (typeof document !== "undefined") bindDocKeys(document);
    if (this.app && this.app.document) bindDocKeys(this.app.document);

    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
      this.registerEvent(workspace.on("active-leaf-change", () => this.refreshBankStagingBars()));
      this.registerEvent(workspace.on("file-open", () => this.refreshBankStagingBars()));
      this.registerEvent(workspace.on("layout-change", () => this.refreshBankStagingBars()));
      this.registerEvent(workspace.on("window-open", (win) => {
        try {
          if (win && win.document) bindDocKeys(win.document);
          if (win) bindDocKeys(win);
        } catch (_) {}
      }));
    }
  }

  teardownBankFlagging() {
    try { this.bankFlagModal?.close?.(); } catch (_) {}
    this.bankFlagModal = null;
    for (const unbind of Array.isArray(this.bankFlagKeyUnbinders) ? this.bankFlagKeyUnbinders : []) {
      try { unbind(); } catch (_) {}
    }
    this.bankFlagKeyUnbinders = [];
    this.bankFlagRemoveAllStagingBars();
    if (this.bankFlagBasket) this.bankFlagBasket.clear();
    this.bankFlagDraft = null;
    this.bankFlagStagingExpanded = false;
  }

  bankFlagModalClosed(modal) {
    if (this.bankFlagModal === modal) this.bankFlagModal = null;
    const catModal = this.bankCategoryModal;
    if (catModal && !catModal.closed) {
      const line = !catModal.summary && catModal.context && catModal.context.row &&
        Number.isInteger(catModal.context.row.line)
        ? catModal.context.row.line
        : null;
      if (line !== null && typeof this.bankCategoryContextAt === "function" && catModal.editor) {
        const viewForPath = catModal.view && catModal.view.file
          ? catModal.view
          : (catModal.context && catModal.context.path ? { file: { path: catModal.context.path } } : catModal.view);
        const refreshed = this.bankCategoryContextAt(catModal.editor, viewForPath, line);
        if (refreshed) catModal.context = refreshed;
      }
      if (typeof catModal.paint === "function") catModal.paint();
    }
  }

  bankFlagNotifySurfaces() {
    this.refreshBankMarks();
    this.refreshBankStagingBars();
    try { this.updateFreshnessStatusBar?.(); } catch (_) {}
  }

  bankFlagClaimRow(editor, view = null) {
    const activePath = this.bankActiveFilePath(view);
    if (bankMonthFromPath(activePath) !== null) {
      this.bankFlagOpenModal(editor, view);
      return true;
    }
    if (bankIsHubPath(activePath) && this.bankFlagStagedSummary().count > 0) {
      this.bankFlagOpenModal(editor, view);
      return true;
    }
    return false;
  }

  bankFlagSaveDraft(draft) {
    this.bankFlagDraft = draft ? { ...draft } : null;
  }

  bankFlagRecordRecentHome(pathOrRoute) {
    const route = bankFlagRouteFromPath(pathOrRoute);
    if (!route || /^(?:bank|root)$/i.test(route)) return;
    const prev = Array.isArray(this.bankFlagRecentHomes) ? this.bankFlagRecentHomes : [];
    this.bankFlagRecentHomes = [route, ...prev.filter((item) => item.toLowerCase() !== route.toLowerCase())].slice(0, 5);
  }

  bankFlagFocusedBankView(event) {
    try {
      const target = event && event.target;
      if (target && typeof target.closest === "function") {
        if (target.closest(".modal, .modal-container")) return null;
      }
      const view = typeof schemaDoubleEqualsActiveView === "function"
        ? schemaDoubleEqualsActiveView(this)
        : (this.app?.workspace?.getActiveViewOfType?.(MarkdownView) || null);
      if (!view || !view.file || !view.editor) return null;
      if (bankMonthFromPath(view.file.path) === null) return null;
      if (target && typeof target.closest === "function") {
        const inEditor = schemaDoubleEqualsEventInEditor(event, view);
        if (!inEditor) return null;
        const tag = String(target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select") return null;
      }
      return view;
    } catch (_) {
      return null;
    }
  }

  bankFlagHandlePhysicalKeydown(event) {
    if (!event || event.isComposing || event.keyCode === 229 || event.repeat) return false;
    if (event.defaultPrevented === true) return false;
    if (this.bankFlagHandledEvents && this.bankFlagHandledEvents.has(event)) return false;
    if (event.altKey !== true || event.ctrlKey === true || event.metaKey === true) return false;
    if (event.code === "KeyM") {
      const view = this.bankFlagFocusedBankView(event);
      if (!view) return false;
      this.bankFlagHandledEvents?.add?.(event);
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      if (event.shiftKey === true) {
        this.bankFlagClearMarks();
        return true;
      }
      this.bankFlagToggleAtEditor(view.editor, view);
      return true;
    }
    if (event.code === "KeyF" && event.shiftKey !== true) {
      return this.bankFlagHandleAltF(event);
    }
    return false;
  }

  bankFlagHandleAltF(event) {
    try {
      const target = event && event.target;
      if (target && typeof target.closest === "function" && target.closest(".modal, .modal-container")) {
        return false;
      }
    } catch (_) {}
    const monthView = this.bankFlagFocusedBankView(event);
    if (monthView) {
      if (typeof bankFlagEditorIsVimNormal === "function" && bankFlagEditorIsVimNormal(monthView)) {
        return false;
      }
      this.bankFlagHandledEvents?.add?.(event);
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      return this.bankFlagOpenModal(monthView.editor, monthView) === true;
    }
    const view = typeof schemaDoubleEqualsActiveView === "function"
      ? schemaDoubleEqualsActiveView(this)
      : (this.app?.workspace?.getActiveViewOfType?.(MarkdownView) || null);
    const path = view && view.file && typeof view.file.path === "string" ? view.file.path : "";
    if (!/(^|\/)bank\.md$/i.test(path)) return false;
    if (typeof bankFlagEditorIsVimNormal === "function" && bankFlagEditorIsVimNormal(view)) return false;
    if (this.bankFlagStagedSummary().count <= 0) return false;
    this.bankFlagHandledEvents?.add?.(event);
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    return this.bankFlagOpenModal(view && view.editor, view) === true;
  }

  bankFlagToggleFromContext(context) {
    if (!this.bankFlagBasket) this.bankFlagBasket = new BankFlagBasket();
    const entry = typeof bankFlagEntryFromContext === "function"
      ? bankFlagEntryFromContext(context)
      : null;
    if (!entry) return { ok: false, reason: "no-row" };
    const outcome = this.bankFlagBasket.toggle(entry);
    this.bankFlagNotifySurfaces();
    return { ok: true, ...(outcome || {}) };
  }

  bankFlagEntryForRow(row, path = "") {
    if (!this.bankFlagBasket || this.bankFlagBasket.isEmpty()) return null;
    const candidate = path && !row.path ? { ...row, path } : row;
    return this.bankFlagBasket.entryForRow(candidate);
  }

  bankFlagSyncEditorBuffer(path, source) {
    if (!this.bankFlagBasket || this.bankFlagBasket.isEmpty()) return false;
    const month = bankMonthFromPath(path);
    const report = month && typeof this.bankMarkReportForMonth === "function"
      ? this.bankMarkReportForMonth(month.key)
      : null;
    return this.bankFlagBasket.syncFromSource(path, source, report);
  }

  bankFlagToggleAtEditor(editor, view = null) {
    if (!this.bankFlagBasket) this.bankFlagBasket = new BankFlagBasket();
    const activeEditor = editor || this.bankActiveEditor(view);
    const path = this.bankActiveFilePath(view);
    if (!activeEditor || typeof activeEditor.getValue !== "function" || bankMonthFromPath(path) === null) {
      return { ok: false, reason: "not-bank-note" };
    }
    const source = String(activeEditor.getValue());
    this.bankFlagSyncEditorBuffer(path, source);

    const cm = typeof schemaDoubleEqualsResolveCm === "function"
      ? schemaDoubleEqualsResolveCm(view || { editor: activeEditor })
      : (activeEditor.cm && activeEditor.cm.cm ? activeEditor.cm.cm : null);
    const vimSnap = cm && typeof schemaDoubleEqualsVimSnapshot === "function"
      ? schemaDoubleEqualsVimSnapshot(cm)
      : null;

    const sel = bankFlagSelectionLines(activeEditor, source, path);
    if (sel.kind === "selection") {
      if (sel.rows.length === 0) {
        new Notice("Bank: no bank rows in selection");
        return { ok: false, reason: "no-rows" };
      }
      const enriched = this.bankFlagEnrichRows(sel.rows);
      const outcome = this.bankFlagBasket.toggleRange(enriched);
      if (vimSnap && vimSnap.visualMode && cm && cm.state && cm.state.vim) {
        try {
          cm.state.vim.visualMode = false;
          cm.state.vim.visualLine = false;
          cm.state.vim.visualBlock = false;
        } catch (_) {}
        try {
          if (typeof activeEditor.setCursor === "function" && typeof activeEditor.getCursor === "function") {
            activeEditor.setCursor(activeEditor.getCursor("head"));
          }
        } catch (_) {}
      }
      this.bankFlagNotifySurfaces();
      return { ok: true, ...outcome };
    }

    const pending = (!vimSnap || (!vimSnap.insertMode && !vimSnap.visualMode && !vimSnap.replaceMode))
      ? bankFlagPendingVimRepeat(cm)
      : { repeat: 1, explicit: false };
    if (pending.explicit) bankFlagResetVimInputState(cm);

    if (pending.explicit && pending.repeat > 1) {
      const rows = bankFlagCountedRows(path, source, sel.cursorLine, pending.repeat);
      if (rows.length === 0) {
        new Notice("Bank: put the cursor on a bank row first");
        return { ok: false, reason: "no-row" };
      }
      const outcome = this.bankFlagBasket.toggleRange(this.bankFlagEnrichRows(rows));
      this.bankFlagNotifySurfaces();
      return { ok: true, ...outcome };
    }

    if (sel.rows.length === 0) {
      new Notice("Bank: put the cursor on a bank row first");
      return { ok: false, reason: "no-row" };
    }
    const enriched = this.bankFlagEnrichRows(sel.rows)[0];
    const outcome = this.bankFlagBasket.toggle(enriched);
    this.bankFlagNotifySurfaces();
    return { ok: true, ...outcome };
  }

  bankFlagClearMarks() {
    if (!this.bankFlagBasket) return 0;
    const count = this.bankFlagBasket.clear();
    this.bankFlagDraft = null;
    this.bankFlagStagingExpanded = false;
    this.bankFlagNotifySurfaces();
    if (count > 0) {
      new Notice(`Cleared ${count} marked bank ${count === 1 ? "row" : "rows"}`);
    }
    return count;
  }

  bankFlagStagedSummary() {
    if (!this.bankFlagBasket) return { count: 0, text: "" };
    const pill = this.bankFlagBasket.summary();
    return pill
      ? { count: pill.count, monthCount: pill.monthCount, formattedTotals: pill.formattedTotals, text: pill.summaryText }
      : { count: 0, text: "" };
  }

  bankFlagMemoTasksIndex() {
    try {
      return typeof this.dependencyTasksIndex === "function" ? this.dependencyTasksIndex() : null;
    } catch (_) {
      return null;
    }
  }

  bankFlagMemoTasksList() {
    try {
      const memo = typeof this.freshnessEnsureMemo === "function" ? this.freshnessEnsureMemo() : null;
      return memo && Array.isArray(memo.tasks) ? memo.tasks : [];
    } catch (_) {
      return [];
    }
  }

  bankFlagResolveLink(flagLink, sourcePath) {
    return bankFlagResolveLinkFallback(flagLink, sourcePath, this.app, this.bankFlagMemoTasksIndex());
  }

  bankFlagEnrichRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
      const month = bankMonthFromPath(row.path);
      const report = month && typeof this.bankMarkReportForMonth === "function"
        ? this.bankMarkReportForMonth(month.key)
        : null;
      const jsonRow = report ? bankJsonRowForToken(row, report) : null;
      let flagTasks = jsonRow && Array.isArray(jsonRow.flag_tasks) ? jsonRow.flag_tasks : null;
      if (!flagTasks || flagTasks.length === 0) {
        const links = Array.isArray(row.flagLinks) ? row.flagLinks : [];
        flagTasks = links
          .map((link) => this.bankFlagResolveLink(link, row.path))
          .filter(Boolean);
      }
      return { ...row, flagTasks };
    });
  }

  bankFlagDefaultHome() {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.("bank.md");
      const fm = file ? this.app?.metadataCache?.getFileCache?.(file)?.frontmatter : null;
      return bankFlagDefaultHomeFromFrontmatter(fm);
    } catch (_) {
      return "cash";
    }
  }

  bankFlagFallbackHomes() {
    const out = [];
    try {
      const files = this.app?.vault?.getMarkdownFiles?.() || [];
      for (const file of files) {
        const path = bankFlagPath(file.path);
        const fm = this.app?.metadataCache?.getFileCache?.(file)?.frontmatter || null;
        if (!bankFlagIsValidHomePath(path, fm)) continue;
        const typeStr = typeof fm?.type === "string" ? fm.type : JSON.stringify(fm?.type || "");
        if (!/\b(?:area|project)\b/i.test(typeStr)) continue;
        out.push({
          path,
          label: file.basename || bankFlagRouteFromPath(path),
          kind: /\bproject\b/i.test(typeStr) ? "project" : "area",
        });
      }
    } catch (_) {}
    return out;
  }

  bankFlagCachedReports() {
    const list = [];
    try {
      if (this.bankMarkReports instanceof Map) {
        for (const r of this.bankMarkReports.values()) {
          if (r) list.push(r);
        }
      }
      const flaggedKey = bankCacheKey(bankBuildArgs({ command: "list", flagged: true }));
      const flaggedList = typeof this.bankLastGoodReport === "function" ? this.bankLastGoodReport(flaggedKey) : null;
      if (flaggedList) list.push(flaggedList);
    } catch (_) {}
    return list;
  }

  bankFlagOpenModal(editor = null, view = null, options = {}) {
    if (!this.bankFlagBasket) this.bankFlagBasket = new BankFlagBasket();
    const activeView = view || (typeof schemaDoubleEqualsActiveView === "function"
      ? schemaDoubleEqualsActiveView(this)
      : (this.app?.workspace?.getActiveViewOfType?.(MarkdownView) || null));
    const activeEditor = editor || this.bankActiveEditor(activeView);
    const activePath = this.bankActiveFilePath(activeView);
    if (activeEditor && typeof activeEditor.getValue === "function" && bankMonthFromPath(activePath) !== null) {
      this.bankFlagSyncEditorBuffer(activePath, String(activeEditor.getValue()));
    }

    let rows = [];
    let fromBasket = false;
    const fallbackEntry = options && options.fallbackContext && typeof bankFlagEntryFromContext === "function"
      ? bankFlagEntryFromContext(options.fallbackContext)
      : null;
    if (this.bankFlagBasket.count() > 0) {
      rows = this.bankFlagEnrichRows(this.bankFlagBasket.list());
      fromBasket = true;
    } else if (fallbackEntry) {
      rows = this.bankFlagEnrichRows([fallbackEntry]);
    } else if (activeEditor && typeof activeEditor.getValue === "function" && bankMonthFromPath(activePath) !== null) {
      const sel = bankFlagSelectionLines(activeEditor, String(activeEditor.getValue()), activePath);
      if (sel.rows.length === 0) {
        new Notice("Bank: put the cursor on a bank row first");
        return false;
      }
      rows = this.bankFlagEnrichRows(sel.rows);
    } else {
      new Notice("Bank: mark a bank row or put the cursor on one first");
      return false;
    }

    let originLocation = null;
    if (activeEditor && activePath && typeof activeEditor.getCursor === "function") {
      const cur = activeEditor.getCursor();
      if (cur && Number.isInteger(cur.line)) {
        originLocation = { path: activePath, line: cur.line, ch: Number.isInteger(cur.ch) ? cur.ch : 0 };
      }
    }

    const defaultHome = this.bankFlagDefaultHome();
    const hasKelly = Boolean(this.app?.vault?.getAbstractFileByPath?.("kelly.md"));
    const areas = typeof this.areasReportState === "function" ? (this.areasReportState()?.report?.areas || []) : [];
    const projects = typeof this.projectsReportState === "function" ? (this.projectsReportState()?.report?.projects || []) : [];
    const fallbackHomes = this.bankFlagFallbackHomes();
    const existingTasks = bankFlagCollectExistingTasks({
      reports: this.bankFlagCachedReports(),
      memoTasks: this.bankFlagMemoTasksList(),
      selectedRows: rows,
    });

    try { this.bankFlagModal?.close?.(); } catch (_) {}
    const modal = new BankFlagCardModal(this.app, {
      plugin: this,
      rows,
      fromBasket,
      defaultHome,
      hasKelly,
      recentHomes: this.bankFlagRecentHomes,
      existingTasks,
      areas,
      projects,
      fallbackHomes,
      draft: this.bankFlagDraft,
      originLocation,
      onSubmit: (payload) => this.bankFlagCommit(payload),
      onOpenTask: (task) => this.bankFlagOpenTaskLocation(task, originLocation),
    });
    this.bankFlagModal = modal;
    modal.open();

    // Refresh flagged task list & area/project catalogs asynchronously without blocking modal open.
    if (typeof this.apiBankFetch === "function") {
      void Promise.resolve(this.apiBankFetch({ command: "list", flagged: true, force: true }))
        .then((res) => {
          if (this.bankFlagModal !== modal || modal.closed) return;
          const updated = bankFlagCollectExistingTasks({
            flaggedListReport: res && res.report ? res.report : null,
            reports: this.bankFlagCachedReports(),
            memoTasks: this.bankFlagMemoTasksList(),
            selectedRows: modal.rows,
          });
          modal.setExistingTasks(updated);
        })
        .catch(() => {});
    }
    if (typeof this.apiAreasReport === "function" && areas.length === 0) {
      void Promise.resolve(this.apiAreasReport()).then((st) => {
        if (this.bankFlagModal === modal && !modal.closed && st?.report?.areas) {
          modal.areas = st.report.areas;
        }
      }).catch(() => {});
    }
    if (typeof this.apiProjectsReport === "function" && projects.length === 0) {
      void Promise.resolve(this.apiProjectsReport()).then((st) => {
        if (this.bankFlagModal === modal && !modal.closed && st?.report?.projects) {
          modal.projects = st.report.projects;
        }
      }).catch(() => {});
    }
    return true;
  }

  async bankFlagOpenTaskLocation(task, originLocation = null, newLeaf = false) {
    if (!task || !task.path) return false;
    const targetPath = bankFlagPath(task.path);
    const targetLine = Number.isInteger(task.line) && task.line > 0 ? task.line : 1;
    let resolvedLine = targetLine;
    if (task.id && resolvedLine === 1) {
      try {
        const file = this.app?.vault?.getAbstractFileByPath?.(targetPath);
        const cache = file ? this.app?.metadataCache?.getFileCache?.(file) : null;
        const cachedLine = typeof taskLinkMarkCachedBlockLine === "function"
          ? taskLinkMarkCachedBlockLine(cache, task.id)
          : null;
        if (Number.isInteger(cachedLine)) resolvedLine = cachedLine + 1;
      } catch (_) {}
    }
    const opened = await this.bankOpenMonthPathAtLine(targetPath, resolvedLine, 0, { newLeaf });
    if (opened && !newLeaf && originLocation && typeof this.bankCategoryRecordJump === "function") {
      this.bankCategoryRecordJump(originLocation, {
        path: targetPath,
        line: Math.max(0, resolvedLine - 1),
        ch: 0,
      });
    }
    return opened;
  }

  async bankFlagReadBytes(filePath) {
    const adapter = this.app?.vault?.adapter;
    if (adapter && typeof adapter.readBinary === "function") {
      const buf = await adapter.readBinary(filePath);
      const bytes = Buffer.from(buf);
      return { bytes, text: bytes.toString("utf8").replace(/^\uFEFF/, "") };
    }
    const file = this.app?.vault?.getAbstractFileByPath?.(filePath);
    if (file && this.app?.vault && typeof this.app.vault.read === "function") {
      const text = String(await this.app.vault.read(file));
      return { bytes: Buffer.from(text, "utf8"), text };
    }
    return null;
  }

  async bankFlagFlushAndCapturePreimages(paths) {
    const preimages = new Map();
    const viewsByPath = new Map();
    try {
      const leaves = this.app?.workspace?.getLeavesOfType?.("markdown") || [];
      for (const leaf of Array.isArray(leaves) ? leaves : []) {
        const view = leaf && leaf.view;
        const vPath = view && view.file ? bankFlagPath(view.file.path) : "";
        if (vPath) {
          const list = viewsByPath.get(vPath) || [];
          list.push(view);
          viewsByPath.set(vPath, list);
        }
      }
    } catch (_) {}

    for (const rawPath of paths) {
      const filePath = bankFlagPath(rawPath);
      if (!filePath || preimages.has(filePath)) continue;
      const views = viewsByPath.get(filePath) || [];
      for (const view of views) {
        if (typeof view.save === "function") {
          try {
            await view.save();
          } catch (_) {
            return {
              ok: false,
              message: `Could not save ${filePath} before flagging — nothing was written.`,
            };
          }
        }
      }
      const disk = await this.bankFlagReadBytes(filePath);
      if (!disk) {
        return {
          ok: false,
          message: `Could not read ${filePath} — nothing was written.`,
        };
      }
      for (const view of views) {
        const editorText = view.editor && typeof view.editor.getValue === "function"
          ? view.editor.getValue()
          : null;
        if (typeof editorText === "string") {
          const same = typeof snapshotServiceSameText === "function"
            ? snapshotServiceSameText(disk.bytes, editorText)
            : disk.text.replace(/\r\n?/g, "\n") === editorText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
          if (!same) {
            return {
              ok: false,
              message: `${filePath} has unsaved or divergent editor contents — save or reload first. Nothing was written.`,
            };
          }
        }
      }
      const sha256 = bankFlagSha256Hex(disk.bytes);
      preimages.set(filePath, { text: disk.text, bytes: disk.bytes, sha256 });
    }
    return { ok: true, preimages };
  }

  async bankFlagCommit(payload, options = {}) {
    if (typeof Platform !== "undefined" && Platform && Platform.isMobile === true && options.ignoreMobile !== true) {
      return { ok: false, code: "mobile-unsupported", message: "Bank flagging requires the desktop app." };
    }
    const rows = Array.isArray(payload?.rows) ? payload.rows : [];
    if (rows.length === 0) {
      return { ok: false, code: "empty-selection", message: "Select at least one bank row." };
    }

    const destPath = payload.mode === "append" && payload.append
      ? `${bankFlagRouteFromPath(String(payload.append).split("#^")[0])}.md`
      : `${bankFlagRouteFromPath(payload.route || this.bankFlagDefaultHome())}.md`;
    const touched = [destPath, ...rows.map((row) => bankFlagPath(row.path))];
    const flushed = await this.bankFlagFlushAndCapturePreimages(touched);
    if (!flushed.ok) return flushed;

    const destImage = flushed.preimages.get(destPath);
    const envelope = bankFlagBuildEnvelope({
      mode: payload.mode,
      rows,
      title: payload.title,
      note: payload.note,
      route: payload.route,
      append: payload.append,
      expect: destImage && destImage.sha256 ? `sha256:${destImage.sha256}` : null,
    });
    const decoded = await this.bankSpawnBankCommand(
      ["bank", "flag", "-i", "-", "-f", "json"],
      bankFlagDecodeResponse,
      BANK_FLAG_COMMAND_LABEL,
      { ...(options.spawnOptions || {}), stdin: JSON.stringify(envelope) },
    );
    if (!decoded || decoded.ok !== true || !decoded.report) {
      return {
        ok: false,
        code: (decoded && decoded.code) || "bob-error",
        message: (decoded && decoded.message) || "Could not flag bank rows.",
      };
    }
    const report = decoded.report;
    const undoPlan = bankFlagBuildUndoPlan(report.write_images, flushed.preimages);

    if (payload.fromBasket && this.bankFlagBasket) {
      for (const row of rows) {
        this.bankFlagBasket.removeByKey(bankFlagRowKey(row));
      }
    }
    this.bankFlagDraft = null;
    this.bankFlagStagingExpanded = false;
    this.bankFlagRecordRecentHome(report.task.path);
    this.bankFlagNotifySurfaces();
    if (typeof this.apiBankInvalidate === "function") {
      try { this.apiBankInvalidate("flag"); } catch (_) {}
    }

    if (payload.jumpToTask === true) {
      void this.bankFlagOpenTaskLocation(report.task, payload.originLocation, false);
    }

    const totalsText = bankFlagFormatTotals(rows, " · ");
    const message = `⚑ Flagged ${rows.length} ${rows.length === 1 ? "row" : "rows"} (${totalsText}) → ${report.task.path}`;
    this.bankFlagShowSuccessNotice(message, report.task, undoPlan, payload.originLocation);
    return { ok: true, report, undoPlan };
  }

  bankFlagShowSuccessNotice(message, task, undoPlan, originLocation = null) {
    const notice = new Notice(message, 15000);
    try {
      const container = notice && notice.noticeEl;
      if (!container) return notice;
      const makeBtn = (label, onClick) => {
        const btn = typeof container.createEl === "function"
          ? container.createEl("button", { cls: "bob-bank-flag-notice-btn", text: label })
          : (() => {
              const doc = container.ownerDocument || (typeof document !== "undefined" ? document : null);
              const el = doc ? doc.createElement("button") : null;
              if (el) {
                el.className = "bob-bank-flag-notice-btn";
                el.textContent = label;
                container.appendChild?.(el);
              }
              return el;
            })();
        btn?.addEventListener?.("click", onClick);
      };
      if (task && task.path) {
        makeBtn("Open task", () => {
          void this.bankFlagOpenTaskLocation(task, originLocation, false);
        });
      }
      if (undoPlan && undoPlan.ok) {
        makeBtn("Undo", () => {
          void this.bankFlagExecuteUndo(undoPlan, notice);
        });
      }
    } catch (_) {}
    return notice;
  }

  async bankFlagExecuteUndo(undoPlan, notice = null) {
    if (!undoPlan || undoPlan.ok !== true || !Array.isArray(undoPlan.restores)) {
      new Notice("Cannot undo bank flag — no preimages recorded.");
      return false;
    }
    const vault = this.app && this.app.vault;
    if (!vault) {
      new Notice("Cannot undo bank flag — vault is unavailable.");
      return false;
    }

    const openEditors = new Map();
    try {
      for (const leaf of this.app?.workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf && leaf.view;
        const vPath = view && view.file ? bankFlagPath(view.file.path) : "";
        if (vPath && view.editor) openEditors.set(vPath, view.editor);
      }
    } catch (_) {}

    const verified = [];
    for (const restore of undoPlan.restores) {
      const disk = await this.bankFlagReadBytes(restore.path);
      if (!disk) {
        new Notice(`Cannot undo — ${restore.path} could not be read.`);
        return false;
      }
      const currentHash = bankFlagSha256Hex(disk.bytes).toLowerCase();
      if (currentHash !== String(restore.afterSha256 || "").toLowerCase()) {
        new Notice(`Cannot undo — ${restore.path} changed after flagging.`);
        return false;
      }
      const editor = openEditors.get(restore.path);
      if (editor && typeof editor.getValue === "function") {
        const editorText = editor.getValue();
        const same = typeof snapshotServiceSameText === "function"
          ? snapshotServiceSameText(disk.bytes, editorText)
          : disk.text.replace(/\r\n?/g, "\n") === editorText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        if (!same) {
          new Notice(`Cannot undo — ${restore.path} has unsaved edits.`);
          return false;
        }
      }
      const file = typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(restore.path)
        : null;
      verified.push({ ...restore, file, afterText: disk.text });
    }

    const applied = [];
    try {
      for (const entry of verified) {
        if (entry.file && typeof vault.modify === "function") {
          await vault.modify(entry.file, entry.beforeText);
        } else if (vault.adapter && typeof vault.adapter.write === "function") {
          await vault.adapter.write(entry.path, entry.beforeText);
        } else {
          throw new Error(`No writer for ${entry.path}`);
        }
        applied.push(entry);
      }
    } catch (error) {
      for (const entry of applied.reverse()) {
        try {
          if (entry.file && typeof vault.modify === "function") {
            await vault.modify(entry.file, entry.afterText);
          } else if (vault.adapter && typeof vault.adapter.write === "function") {
            await vault.adapter.write(entry.path, entry.afterText);
          }
        } catch (_) {}
      }
      new Notice(`Undo failed: ${(error && error.message) || error}`);
      return false;
    }

    try { notice?.hide?.(); } catch (_) {}
    if (typeof this.apiBankInvalidate === "function") {
      try { this.apiBankInvalidate("flag-undo"); } catch (_) {}
    }
    this.refreshBankMarks();
    new Notice(`Undid bank flag — restored ${verified.length} ${verified.length === 1 ? "file" : "files"}`);
    return true;
  }

  bankFlagChipActivate(model, event) {
    if (!model) return false;
    const newLeaf = typeof bankSubscriptionModifierClick === "function"
      ? bankSubscriptionModifierClick(event)
      : Boolean(event && (event.metaKey || event.ctrlKey || event.shiftKey));
    let originLocation = null;
    try {
      const activeView = this.app?.workspace?.getActiveViewOfType?.(MarkdownView) || null;
      const activePath = this.bankActiveFilePath?.(activeView) || "";
      const activeCur = activeView?.editor?.getCursor?.();
      if (activePath && activeCur && Number.isInteger(activeCur.line)) {
        originLocation = { path: activePath, line: activeCur.line, ch: Number.isInteger(activeCur.ch) ? activeCur.ch : 0 };
      } else if (model.rowPath) {
        originLocation = { path: model.rowPath, line: Number.isInteger(model.rowLine) ? Math.max(0, model.rowLine) : 0, ch: 0 };
      }
    } catch (_) {}
    if (model.status === "missing") {
      const target = `${bankFlagRouteFromPath(model.target)}.md`;
      const exists = Boolean(this.app?.vault?.getAbstractFileByPath?.(target));
      if (!exists) {
        new Notice(`Flag task not found: ${model.target}#^${model.blockId}`);
        return false;
      }
      return this.bankFlagOpenTaskLocation({ path: target, line: 1 }, originLocation, newLeaf);
    }
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.openLinkText === "function") {
      const linktext = `${bankFlagRouteFromPath(model.path)}#^${model.blockId}`;
      void workspace.openLinkText(linktext, model.rowPath || "", newLeaf ? "tab" : false);
      if (!newLeaf && originLocation && typeof this.bankCategoryRecordJump === "function") {
        let targetLine = 0;
        try {
          const targetFile = this.app?.vault?.getAbstractFileByPath?.(model.path);
          const cache = targetFile ? this.app?.metadataCache?.getFileCache?.(targetFile) : null;
          const cachedLine = typeof taskLinkMarkCachedBlockLine === "function"
            ? taskLinkMarkCachedBlockLine(cache, model.blockId)
            : null;
          if (Number.isInteger(cachedLine)) targetLine = cachedLine;
        } catch (_) {}
        this.bankCategoryRecordJump(originLocation, { path: model.path, line: Math.max(0, targetLine), ch: 0 });
      }
      return true;
    }
    return this.bankFlagOpenTaskLocation({ path: model.path, id: model.blockId }, originLocation, newLeaf);
  }

  bankFlagRemoveAllStagingBars() {
    try {
      const leaves = this.app?.workspace?.getLeavesOfType?.("markdown") || [];
      for (const leaf of Array.isArray(leaves) ? leaves : []) {
        const container = leaf?.view?.containerEl;
        for (const bar of Array.from(container?.querySelectorAll?.(".bob-bank-staging-bar") || [])) {
          bar.parentNode?.removeChild?.(bar);
        }
      }
    } catch (_) {}
  }

  refreshBankStagingBars() {
    try {
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      const model = this.bankFlagBasket ? this.bankFlagBasket.summary() : null;
      for (const leaf of Array.isArray(leaves) ? leaves : []) {
        const view = leaf && leaf.view;
        const container = view && view.containerEl;
        if (!container) continue;
        const path = view.file && view.file.path ? view.file.path : "";
        const isBankLeaf = bankMonthFromPath(path) !== null || bankIsHubPath(path);
        const host = container.querySelector?.(".view-content") || container;
        const existing = container.querySelector?.(".bob-bank-staging-bar") || null;
        if (!model || !isBankLeaf) {
          existing?.parentNode?.removeChild?.(existing);
          continue;
        }
        const doc = container.ownerDocument || (typeof document !== "undefined" ? document : null);
        if (!doc || typeof doc.createElement !== "function") continue;
        const bar = existing || bankFlagEl(doc, "aside", "bob-bank-staging-bar", null, {
          role: "region",
          "aria-label": "Marked bank rows",
        });
        if (!bar) continue;
        if (!existing) host.appendChild?.(bar);
        this.paintBankStagingBar(bar, doc, model);
      }
    } catch (_) {}
  }

  paintBankStagingBar(bar, doc, model) {
    try {
      if (typeof bar.empty === "function") bar.empty();
      else if (typeof bar.replaceChildren === "function") bar.replaceChildren();
      else bar.textContent = "";

      if (this.bankFlagStagingExpanded) {
        const preview = bankFlagAppend(bar, "div", "bob-bank-staging-preview");
        for (const row of model.rows) {
          const item = bankFlagAppend(preview, "div", "bob-bank-staging-preview-row");
          bankFlagAppend(item, "span", "bob-bank-staging-preview-ord", `${row.ordinal}/${row.total}`);
          bankFlagAppend(item, "span", "bob-bank-staging-preview-amt", bankFlagDisplayAmount(row.cents));
          bankFlagAppend(item, "span", "bob-bank-staging-preview-payee", row.payee || "");
          const rm = bankFlagAppend(item, "button", "bob-bank-staging-preview-rm", "×", {
            type: "button",
            tabindex: "-1",
            "aria-label": `Unmark ${row.payee || "row"}`,
          });
          rm?.addEventListener?.("click", (event) => {
            event?.preventDefault?.();
            event?.stopPropagation?.();
            this.bankFlagBasket?.removeByKey(bankFlagRowKey(row));
            this.bankFlagNotifySurfaces();
          });
        }
      }

      const main = bankFlagAppend(bar, "div", "bob-bank-staging-main");
      const toggleBtn = bankFlagAppend(main, "button", "bob-bank-staging-summary", model.summaryText, {
        type: "button",
        tabindex: "-1",
        "aria-expanded": this.bankFlagStagingExpanded ? "true" : "false",
      });
      toggleBtn?.addEventListener?.("click", (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        this.bankFlagStagingExpanded = !this.bankFlagStagingExpanded;
        this.refreshBankStagingBars();
      });

      const flagBtn = bankFlagAppend(main, "button", "bob-bank-staging-flag", "Alt+F Flag", {
        type: "button",
        tabindex: "-1",
      });
      flagBtn?.addEventListener?.("click", (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        void this.bankFlagOpenModal();
      });

      const clearBtn = bankFlagAppend(main, "button", "bob-bank-staging-clear", "×", {
        type: "button",
        tabindex: "-1",
        "aria-label": "Clear marked bank rows",
      });
      clearBtn?.addEventListener?.("click", (event) => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        this.bankFlagClearMarks();
      });
    } catch (_) {}
  }
}
