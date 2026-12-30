// Copy card plugin mixin: Cmd+Y Copy card, clipboard writes, and the
// yank-block-id palette command. The model (101/101a/102) is frozen at open;
// this mixin only gathers the active file, editor guards, vault paths, and
// templates, then hands the frozen model to CopyCardModal (103).

function copyCardEditorGuardsOk(view, editor) {
  if (!view || !editor) {
    return false;
  }
  if (
    view.file === null ||
    view.file === undefined ||
    typeof view.file.path !== "string" ||
    !view.file.path
  ) {
    return false;
  }
  if (typeof view.getMode === "function") {
    const mode = String(view.getMode() || "").toLowerCase();
    if (mode === "preview" || mode === "reading") {
      return false;
    }
  }
  if (
    editor &&
    typeof editor.listSelections === "function" &&
    editor.listSelections().length !== 1
  ) {
    return false;
  }
  return true;
}

function getCopyCardCopyChipsApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const plugin = plugins
      ? plugins["bob-chips"] ?? plugins["bob-copy-chips"]
      : null;
    const api = plugin && plugin.api && plugin.api.copyChips;
    return api && Number(api.version) >= 1 &&
        typeof api.chipAt === "function"
      ? api
      : null;
  } catch (_error) {
    return null;
  }
}

function getCopyCardBlockIdNamingApi(app) {
  try {
    const plugin = app && app.plugins && app.plugins.plugins
      ? app.plugins.plugins["block-id-prompt"]
      : null;
    const api = plugin && plugin.api && plugin.api.blockIdNaming;
    return api && Number(api.version) >= 1 && typeof api.nameLine === "function"
      ? api
      : null;
  } catch (_error) {
    return null;
  }
}

function resolveCopyCardChip(api, lines, selections, taskScopeLines) {
  if (!api) {
    return null;
  }
  const list = Array.isArray(selections) ? selections : [];
  if (list.length !== 1) {
    return null;
  }
  const selection = list[0] && typeof list[0] === "object" ? list[0] : null;
  const head = selection && (selection.head || selection);
  if (!head || !Number.isInteger(head.line) || !Number.isFinite(head.ch)) {
    return null;
  }
  try {
    const result = api.chipAt({
      lines,
      line: Math.floor(head.line),
      ch: Math.floor(head.ch),
      ...(Array.isArray(taskScopeLines)
        ? { scope: { kind: "task", lines: taskScopeLines } }
        : null),
    });
    if (result && result.state === "ready" && result.chip) {
      return {
        state: "ready",
        count: Number.isInteger(result.count) ? result.count : 1,
        scope: result.scope === "task" ? "task" : "cursor",
        chip: result.chip,
      };
    }
    if (result && result.state === "ambiguous") {
      const count = Number.isInteger(result.count) ? result.count : 0;
      return {
        state: "ambiguous",
        count,
        scope: result.scope === "task" ? "task" : "cursor",
      };
    }
    return null;
  } catch (_error) {
    return null;
  }
}

class BobNavigationHotkeysCopyCardMixin {
  openCopyCard() {
    const openToken = (Number(this.copyCardOpenToken) || 0) + 1;
    this.copyCardOpenToken = openToken;
    const file = this.getActiveMarkdownFile();
    if (!file) {
      return;
    }

    const view =
      this.app &&
      this.app.workspace &&
      typeof this.app.workspace.getActiveViewOfType === "function"
        ? this.app.workspace.getActiveViewOfType(MarkdownView)
        : null;
    const editor = (view && view.editor) || null;
    const guardsOk = copyCardEditorGuardsOk(view, editor);

    let lines = [];
    let selections = [];
    let editorText = "";
    if (guardsOk && editor && typeof editor.getValue === "function") {
      editorText = String(editor.getValue() || "");
      lines = editorText.split(/\r?\n/);
      if (typeof editor.listSelections === "function") {
        try {
          selections = editor.listSelections() || [];
        } catch (_error) {
          selections = [];
        }
      } else if (
        typeof editor.getCursor === "function" &&
        editor.getCursor() &&
        Number.isInteger(editor.getCursor().line)
      ) {
        const cursor = editor.getCursor();
        selections = [{ anchor: cursor, head: cursor }];
      }
    } else {
      selections = [];
    }

    const singleSelection = selections.length === 1 ? selections : [];
    let task = resolveCopyCardTask(lines, singleSelection);
    const link = task.state === "none"
      ? resolveCopyCardTaskLink(lines, singleSelection)
      : null;
    if (!link) {
      this.openCopyCardSnapshot({ file, view, editor, lines, selections, task, text: editorText });
      return;
    }

    let targetFile = null;
    try {
      targetFile = this.resolveLinkTargetFile(
        `${link.target}#^${link.blockId}`,
        file.path,
      );
    } catch (_error) {
      targetFile = null;
    }
    if (!targetFile || !this.isMarkdownFile(targetFile)) {
      task = buildCopyCardLinkedTask({
        link,
        error: `linked note not found · ${link.target || file.path}`,
      });
      this.openCopyCardSnapshot({ file, view, editor, lines, selections, task, text: editorText });
      return;
    }

    const activePath = normalizeVaultRelativePath(file.path);
    const targetPath = normalizeVaultRelativePath(targetFile.path);
    if (targetPath === activePath) {
      task = buildCopyCardLinkedTask({
        link,
        path: targetPath,
        content: editorText,
      });
      this.openCopyCardSnapshot({ file, view, editor, lines, selections, task, text: editorText });
      return;
    }

    return (async () => {
      let content = null;
      try {
        content = await this.readLinkPickerNoteContent(targetPath, targetFile);
      } catch (_error) {
        content = null;
      }
      if (!this.copyCardOpenReadIsCurrent(openToken, file, view, editor, editorText)) {
        return;
      }
      task = content === null
        ? buildCopyCardLinkedTask({
            link,
            path: targetPath,
            error: `could not read ${targetPath}`,
          })
        : buildCopyCardLinkedTask({ link, path: targetPath, content });
      this.openCopyCardSnapshot({ file, view, editor, lines, selections, task, text: content });
    })();
  }

  copyCardOpenReadIsCurrent(openToken, file, view, editor, editorText) {
    if (this.copyCardOpenToken !== openToken) {
      return false;
    }
    try {
      const currentView = this.app && this.app.workspace &&
        typeof this.app.workspace.getActiveViewOfType === "function"
        ? this.app.workspace.getActiveViewOfType(MarkdownView)
        : null;
      return currentView === view &&
        currentView.file === file &&
        currentView.editor === editor &&
        this.getActiveMarkdownFile() === file &&
        String(editor.getValue() || "") === editorText;
    } catch (_error) {
      return false;
    }
  }

  openCopyCardSnapshot({ file, view, editor, lines, selections, task, text }) {
    const draftApi = copyCardDraftApi(this.app, task);
    const bullet = resolveCopyCardBullet(lines, selections);
    const copyChipsApi = getCopyCardCopyChipsApi(this.app);
    const blockIdNamingApi = getCopyCardBlockIdNamingApi(this.app);
    const openToken = this.copyCardOpenToken;
    const taskScopeLines =
      task && task.linked !== true &&
        (task.state === "ready" || task.state === "no-id")
        ? copyCardTaskScopeLines(lines, task.line)
        : null;
    const copyChip = resolveCopyCardChip(
      copyChipsApi,
      lines,
      selections,
      taskScopeLines,
    );
    const relativePath = getVaultRelativeFilePath(file);
    const basePath = this.getVaultBasePath();
    const homePath = getHomeDirectoryPath();
    let loaded = null;
    try {
      loaded = loadCopyCardTemplates();
    } catch (_error) {
      loaded = null;
    }
    const templates = loaded && Array.isArray(loaded.templates) ? loaded.templates : [];
    const diagnostic =
      loaded && typeof loaded.diagnostic === "string" ? loaded.diagnostic : null;
    let markdownPaths = [];
    try {
      if (typeof this.readDependencyVaultFileList === "function") {
        markdownPaths = this.readDependencyVaultFileList() || [];
      } else {
        const vault = this.app && this.app.vault;
        if (vault && typeof vault.getMarkdownFiles === "function") {
          const files = vault.getMarkdownFiles() || [];
          markdownPaths = [];
          for (const file of files) {
            const normalized = normalizeVaultRelativePath(file && file.path);
            if (normalized) {
              markdownPaths.push(normalized);
            }
          }
        }
      }
    } catch (_error) {
      markdownPaths = [];
    }
    const model = buildCopyCardModel({
      filePath: relativePath,
      captureDraft: Boolean(draftApi),
      basePath,
      homePath,
      task,
      bullet,
      canNameBullet: Boolean(blockIdNamingApi && bullet.state === "no-id" && bullet.nameable),
      templates,
      diagnostic,
      copyChip,
      markdownPaths,
    });
    const editorView = editor && (editor.cm || editor.cm6)
      ? (editor.cm || editor.cm6)
      : null;

    const modal = new CopyCardModal(this.app, {
      model,
      onCopy: (row) => this.copyCardRow(row, { copyChipsApi, editorView }),
      onSuccess: (row) => {
        new Notice(row.notice || formatCopiedNotice(row.value));
      },
      onName: async () => {
        if (!blockIdNamingApi || !editor || !file || this.copyCardOpenToken !== openToken) {
          return;
        }
        const line = Number.isInteger(bullet.line) ? bullet.line : -1;
        const expectedText = line >= 0 ? String(lines[line] || "") : "";
        let outcome;
        try {
          outcome = await blockIdNamingApi.nameLine({ editor, file, line, expectedText });
        } catch (_error) {
          outcome = { state: "refused", reason: "could not open Block ID prompt" };
        }
        if (!outcome || outcome.state === "cancelled") {
          return;
        }
        if (this.copyCardOpenToken !== openToken) {
          return;
        }
        if (outcome.state !== "named" || !outcome.id) {
          new Notice(outcome && outcome.reason ? String(outcome.reason) : "could not name bullet");
          return;
        }
        const linkResult = copyCardLinkNote(relativePath, String(outcome.id), markdownPaths);
        const linkText = linkResult && typeof linkResult.text === "string" ? linkResult.text : "";
        if (!linkText) {
          new Notice(`Named ^${outcome.id} · couldn't copy: needs a note`);
          return;
        }
        const copied = await this.copyCardRow({ id: "bullet-link", value: linkText });
        if (this.copyCardOpenToken !== openToken) {
          return;
        }
        if (!copied || copied.ok !== true) {
          new Notice(`Named ^${outcome.id} · couldn't copy: ${copyCardMiddleTruncate(copied && copied.reason || "copy failed", COPY_CARD_NOTICE_VALUE_LIMIT)}`);
          return;
        }
        new Notice(`Named ^${outcome.id} · copied ${copyCardMiddleTruncate(linkText, COPY_CARD_NOTICE_VALUE_LIMIT)}`);
      },
    });
    modal.open();
    if (draftApi) {
      void requestCopyCardDraft(
        draftApi,
        { text, line: task.line, path: task.linked ? task.path : relativePath },
        modal,
        () => this.copyCardOpenToken === openToken,
      );
    }
  }

  async copyCardRow(row, context) {
    if (!row || typeof row.value !== "string" || !row.value) {
      return { ok: false, reason: (row && row.reason) || "nothing to copy" };
    }
    const clipboard =
      typeof navigator !== "undefined" ? navigator.clipboard : null;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      return { ok: false, reason: "clipboard is unavailable" };
    }
    try {
      await clipboard.writeText(row.value);
    } catch (error) {
      return {
        ok: false,
        reason: error && error.message ? error.message : "copy failed",
      };
    }
    if (row.id === "chip" && row.copyChip) {
      const options = context && typeof context === "object" ? context : {};
      const api = options.copyChipsApi || getCopyCardCopyChipsApi(this.app);
      if (api && typeof api.flash === "function") {
        try {
          api.flash(row.copyChip, { view: options.editorView || null });
        } catch (_error) {
          // Flash failures never turn a successful copy into a failure.
        }
      }
    }
    return { ok: true };
  }

  async yankTaskBlockId() {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      return false;
    }
    const view =
      this.app &&
      this.app.workspace &&
      typeof this.app.workspace.getActiveViewOfType === "function"
        ? this.app.workspace.getActiveViewOfType(MarkdownView)
        : null;
    const editor = (view && view.editor) || null;
    if (!copyCardEditorGuardsOk(view, editor) || typeof editor.getValue !== "function") {
      new Notice("No task at the cursor");
      return false;
    }
    let selections = [];
    if (typeof editor.listSelections === "function") {
      try {
        selections = editor.listSelections() || [];
      } catch (_error) {
        selections = [];
      }
    }
    const editorText = String(editor.getValue() || "");
    const lines = editorText.split(/\r?\n/);
    const singleSelection = selections.length === 1 ? selections : [];
    let task = resolveCopyCardTask(lines, singleSelection);
    const link = task.state === "none"
      ? resolveCopyCardTaskLink(lines, singleSelection)
      : null;
    if (link) {
      let targetFile = null;
      try {
        targetFile = this.resolveLinkTargetFile(
          `${link.target}#^${link.blockId}`,
          file.path,
        );
      } catch (_error) {
        targetFile = null;
      }
      if (!targetFile || !this.isMarkdownFile(targetFile)) {
        task = buildCopyCardLinkedTask({
          link,
          error: `linked note not found · ${link.target || file.path}`,
        });
      } else {
        const targetPath = normalizeVaultRelativePath(targetFile.path);
        let content = editorText;
        if (targetPath !== normalizeVaultRelativePath(file.path)) {
          try {
            content = await this.readLinkPickerNoteContent(targetPath, targetFile);
          } catch (_error) {
            content = null;
          }
        }
        task = content === null
          ? buildCopyCardLinkedTask({
              link,
              path: targetPath,
              error: `could not read ${targetPath}`,
            })
          : buildCopyCardLinkedTask({ link, path: targetPath, content });
      }
    }
    if (!task || task.state === "none") {
      new Notice("No task at the cursor");
      return false;
    }
    if (task.state === "unresolved") {
      new Notice(task.reason);
      return false;
    }
    if (task.state === "no-id" || !task.blockId) {
      new Notice("This task has no block ID yet · Ctrl+6 on the task line names one");
      return false;
    }
    return this.writeTextToClipboard(task.blockId, "block ID");
  }
}
