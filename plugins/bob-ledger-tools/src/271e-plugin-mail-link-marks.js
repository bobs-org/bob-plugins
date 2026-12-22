// --- Mail link marks: Live Preview, toggle, and mail-note lookup -----------
// Display-only reply badge after a task's mail wikilink. Owned by
// bob-cli `docs/mail-link-marks.md`.

// Note switches must not re-run the whole-vault `bob gmail list` while the
// last settled snapshot is still fresh. Matches the bob-mail banner cache.
const MAIL_ARCHIVE_RECEIPT_REFRESH_TTL_MS = 60000;

let mailLinkMarksRefreshEffect = null;
function ensureMailLinkMarksRefresh() {
  if (mailLinkMarksRefreshEffect) return mailLinkMarksRefreshEffect;
  try {
    if (StateEffect && typeof StateEffect.define === "function") {
      mailLinkMarksRefreshEffect = StateEffect.define();
    }
  } catch (error) {
    mailLinkMarksRefreshEffect = null;
  }
  return mailLinkMarksRefreshEffect;
}

class BobLedgerToolsMailLinkMarksMixin {
  setupMailLinkMarks() {
    try {
      if (typeof this.mailLinkMarksEnabled !== "boolean") this.mailLinkMarksEnabled = true;
      if (!(this.mailLinkMarksReadingViews instanceof Map)) this.mailLinkMarksReadingViews = new Map();
      this.applyMarkGateClass("bob-mail-link-marks", this.mailLinkMarksEnabled);
      this.registerMarkGatePopoutSync("bob-mail-link-marks", () => this.mailLinkMarksEnabled);
      try {
        if (typeof this.addCommand === "function") {
          this.addCommand({
            id: "toggle-mail-link-marks",
            name: "Toggle mail link marks",
            callback: () => this.toggleMailLinkMarks(),
          });
        }
      } catch (error) {
        // The toggle is best-effort.
      }
      try {
        const extension = this.createMailLinkMarksExtension();
        if (extension && typeof this.registerEditorExtension === "function") {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview is best-effort.
      }
      try {
        if (typeof this.setupMailLinkMarksReading === "function") this.setupMailLinkMarksReading();
      } catch (error) {
        // Reading view is best-effort.
      }
      this.setupMailLinkMarkListeners();
      this.setupMailArchiveReceiptCache();
      if (typeof this.register === "function") this.register(() => this.teardownMailLinkMarks());
    } catch (error) {
      // Display-only setup never blocks plugin startup.
    }
  }

  // The row's own first mail link. The no-reply pill and the "Also replied"
  // tooltip line read this; the reply badge reads `gmailTaskWiresForRow`.
  mailNoteFacts(lineText, sourcePath) {
    try {
      const empty = Object.freeze({ who: "", turn: "", turnSince: "" });
      const metadataCache = this.app && this.app.metadataCache;
      if (
        !metadataCache ||
        typeof metadataCache.getFirstLinkpathDest !== "function" ||
        typeof metadataCache.getFileCache !== "function"
      ) {
        return empty;
      }
      const tokens = mailLinkMarkTokens(lineText);
      for (const token of tokens) {
        try {
          const file = token && token.pathPart
            ? metadataCache.getFirstLinkpathDest(token.pathPart, String(sourcePath || ""))
            : null;
          const cache = file ? metadataCache.getFileCache(file) : null;
          const facts = mailNoteFactsFromFrontmatter(cache && cache.frontmatter);
          if (facts) return facts;
        } catch (error) {
          continue;
        }
      }
      return empty;
    } catch (error) {
      return Object.freeze({ who: "", turn: "", turnSince: "" });
    }
  }

  // The mail note a wikilink target names, as `{ path, frontmatter }`, or
  // null when it names none or a bare name could mean several notes.
  gmailTaskResolveMail(target, sourcePath) {
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (
        !metadataCache ||
        typeof metadataCache.getFirstLinkpathDest !== "function" ||
        typeof metadataCache.getFileCache !== "function"
      ) {
        return null;
      }
      const file = metadataCache.getFirstLinkpathDest(String(target || ""), String(sourcePath || ""));
      if (!file || typeof file.path !== "string") return null;
      const cache = metadataCache.getFileCache(file);
      const frontmatter = cache && cache.frontmatter;
      if (!blockMarkIsMailFrontmatter(frontmatter)) return null;
      const vault = this.app.vault;
      if (
        String(target).indexOf("/") === -1 &&
        vault && typeof vault.getMarkdownFiles === "function" &&
        gmailTaskBareTargetIsAmbiguous(target, vault.getMarkdownFiles())
      ) {
        return null;
      }
      return { path: file.path, frontmatter };
    } catch (error) {
      return null;
    }
  }

  // Every mail note wired to the task at `lines[lineIndex]`. `inCode(token)`
  // lets Live Preview veto a row link its syntax tree places in code.
  gmailTaskWiresForRow(lineText, lines, lineIndex, sourcePath, inCode) {
    try {
      const children = Array.isArray(lines) && lineIndex >= 0
        ? gmailTaskLinkChildren(lines, lineIndex)
        : [];
      if (!children.length && String(lineText || "").indexOf("[[") === -1) return Object.freeze([]);
      return gmailTaskWires(lineText, children, (target, token) =>
        token && typeof inCode === "function" && inCode(token)
          ? null
          : this.gmailTaskResolveMail(target, sourcePath));
    } catch (error) {
      return Object.freeze([]);
    }
  }

  // The one reply badge a task row shows: `{ wire, model }`, or null.
  mailReplyBadgeForRow(lineText, lines, lineIndex, sourcePath, today, now, inCode) {
    try {
      const wires = this.gmailTaskWiresForRow(lineText, lines, lineIndex, sourcePath, inCode);
      const wire = gmailTaskReplyWire(lineText, wires, today);
      const model = wire ? mailReplyBadgeModel(lineText, wire.facts, today, now) : null;
      return model ? { wire, model } : null;
    } catch (error) {
      return null;
    }
  }

  mailLinkMarkTokenInCode(view, updateToken, tree, position) {
    try {
      if (typeof editorPositionExcludedBySyntax === "function" && updateToken) {
        return Boolean(editorPositionExcludedBySyntax(view, updateToken, position));
      }
      return Boolean(tree && typeof freshnessMarkPosInCode === "function" &&
        freshnessMarkPosInCode(tree, position));
    } catch (error) {
      return false;
    }
  }

  setupMailLinkMarkListeners() {
    try {
      if (typeof this.registerEvent !== "function") return;
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        this.registerEvent(metadataCache.on("changed", () => this.scheduleMailLinkMarksRefresh()));
        this.registerEvent(metadataCache.on("resolved", () => this.scheduleMailLinkMarksRefresh()));
      }
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function") {
        this.registerEvent(workspace.on("layout-change", () => this.scheduleMailLinkMarksRefresh()));
      }
    } catch (error) {
      // Liveness listeners are best-effort.
    }
  }

  mailArchiveReceiptSharedApi() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const owner = plugins && plugins["bob-mail"];
      const api = owner && owner.api && owner.api.mailArchive;
      return api && Number(api.version) >= 1 &&
        typeof api.refresh === "function" && typeof api.stateForNote === "function"
        ? api
        : null;
    } catch (error) {
      return null;
    }
  }

  mailArchiveSubscribeSharedApi() {
    try {
      const api = this.mailArchiveReceiptSharedApi();
      if (!api) return false;
      if (this.mailArchiveReceiptSubscribedApi === api) return true;
      try {
        if (typeof this.mailArchiveReceiptUnsubscribe === "function") this.mailArchiveReceiptUnsubscribe();
      } catch (error) {}
      this.mailArchiveReceiptSubscribedApi = api;
      this.mailArchiveReceiptUnsubscribe = null;
      if (typeof api.onChange === "function") {
        const dispose = api.onChange(() => {
          this.mailArchiveReceiptSnapshotStale = false;
          this.scheduleMailLinkMarksRefresh();
        });
        if (typeof dispose === "function") this.mailArchiveReceiptUnsubscribe = dispose;
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  setupMailArchiveReceiptCache() {
    try {
      if (!this.mailArchiveReceiptCache || typeof this.mailArchiveReceiptCache !== "object") {
        this.mailArchiveReceiptCache = mailArchiveReceiptCacheCreate();
      }
      this.mailArchiveReceiptRefreshTimer = null;
      this.mailArchiveReceiptSnapshotStale = true;
      this.mailArchiveReceiptLastRefreshAt = 0;
      const register = typeof this.registerEvent === "function";
      const metadataCache = this.app && this.app.metadataCache;
      if (register && metadataCache && typeof metadataCache.on === "function") {
        // `changed` carries the file, so the relevance filter gates the
        // whole-vault `bob gmail list` run. `resolved` carries no file and
        // fires after every save, so it stays unsubscribed: any real receipt
        // change also fires `changed` (or a vault journal event) first.
        this.registerEvent(metadataCache.on("changed", (file) => {
          if (this.mailArchiveReceiptRelevantFile(file)) this.mailArchiveScheduleReceiptRefresh("metadata");
        }));
      }
      const vault = this.app && this.app.vault;
      if (register && vault && typeof vault.on === "function") {
        for (const event of ["modify", "create", "delete", "rename"]) {
          this.registerEvent(vault.on(event, (file, oldPath) => {
            if (this.mailArchiveReceiptRelevantFile(file) || this.mailArchiveReceiptRelevantFile(oldPath)) {
              this.mailArchiveScheduleReceiptRefresh("journal");
            }
          }));
        }
      }
      const workspace = this.app && this.app.workspace;
      if (register && workspace && typeof workspace.on === "function") {
        this.registerEvent(workspace.on("active-leaf-change", () => this.mailArchiveScheduleReceiptRefresh("activation")));
      }
      if (typeof this.register === "function") {
        this.register(() => {
          try { if (typeof this.mailArchiveReceiptUnsubscribe === "function") this.mailArchiveReceiptUnsubscribe(); } catch (error) {}
        });
      }
      this.mailArchiveScheduleReceiptRefresh("startup");
    } catch (error) {
      // Missing receipt data stays unavailable; it never blocks the existing marks.
    }
  }

  mailArchiveReceiptRelevantFile(file) {
    try {
      const path = typeof file === "string" ? file : String(file && file.path || "");
      if (path.startsWith("mail/") || path.includes(".bob/gmail/")) return true;
      const metadataCache = this.app && this.app.metadataCache;
      const frontmatter = file && metadataCache && typeof metadataCache.getFileCache === "function"
        ? (metadataCache.getFileCache(file) || {}).frontmatter
        : null;
      return Boolean(mailArchiveNoteIdentityFromFrontmatter(frontmatter));
    } catch (error) {
      return false;
    }
  }

  mailArchiveScheduleReceiptRefresh(reason) {
    try {
      // Note switches are the hottest trigger: serve them from the snapshot
      // while it is fresh instead of re-running the whole-vault list.
      if (reason === "activation" && !this.mailArchiveReceiptRefreshDue()) {
        return;
      }
      const explicit = reason === "startup" || reason === "sync" || reason === "undo";
      this.mailArchiveReceiptSnapshotStale = true;
      if (!this.mailArchiveReceiptCache || typeof this.mailArchiveReceiptCache !== "object") {
        this.mailArchiveReceiptCache = mailArchiveReceiptCacheCreate();
      }
      mailArchiveReceiptCacheInvalidate(this.mailArchiveReceiptCache);
      if (this.mailArchiveReceiptRefreshTimer !== null && this.mailArchiveReceiptRefreshTimer !== undefined) {
        return;
      }
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout.bind(window)
        : setTimeout;
      const delay = explicit ? 0 : 400;
      this.mailArchiveReceiptRefreshTimer = schedule(() => {
        this.mailArchiveReceiptRefreshTimer = null;
        void this.mailArchiveRefreshReceiptSnapshot(reason);
      }, delay);
    } catch (error) {
      // The cached marks will remain absent until a later view activation.
    }
  }

  mailArchiveReceiptRefreshDue() {
    // True when the snapshot needs a re-read: it is stale, it never loaded,
    // or the last settled read is older than the receipt TTL. Fail-open so
    // a clock or bookkeeping fault still refreshes. Never throws.
    try {
      if (this.mailArchiveReceiptSnapshotStale) return true;
      const last = Number(this.mailArchiveReceiptLastRefreshAt) || 0;
      if (!last) return true;
      return Date.now() - last >= MAIL_ARCHIVE_RECEIPT_REFRESH_TTL_MS;
    } catch (error) {
      return true;
    }
  }

  mailArchiveRefreshReceiptSnapshot(reason) {
    try {
      this.mailArchiveSubscribeSharedApi();
      const api = this.mailArchiveReceiptSharedApi();
      if (api) {
        return Promise.resolve(api.refresh())
          .then(() => {
            this.mailArchiveReceiptSnapshotStale = false;
            this.mailArchiveReceiptLastRefreshAt = Date.now();
            this.scheduleMailLinkMarksRefresh();
            return api;
          })
          .catch(() => {
            this.mailArchiveReceiptSnapshotStale = false;
            this.mailArchiveReceiptLastRefreshAt = Date.now();
            this.scheduleMailLinkMarksRefresh();
            return api;
          });
      }
      const spawn = typeof this.bobSpawnJson === "function" ? this.bobSpawnJson.bind(this) : bobSpawnJson;
      return mailArchiveReceiptCacheRefresh(this.mailArchiveReceiptCache, () => spawn(
        [...MAIL_ARCHIVE_LIST_ARGS],
        mailArchiveReceiptDecodeListOutput,
        {
          commandLabel: "bob gmail list",
          resolveBobPath: () => typeof this.apiStatsBobPath === "function"
            ? this.apiStatsBobPath()
            : { path: "bob", source: "path" },
          getVaultPath: () => typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null,
          timeout: 30000,
          maxBuffer: 1024 * 1024,
        },
      )).then((cache) => {
        this.mailArchiveReceiptSnapshotStale = false;
        this.mailArchiveReceiptLastRefreshAt = Date.now();
        this.scheduleMailLinkMarksRefresh();
        return cache;
      });
    } catch (error) {
      this.mailArchiveReceiptSnapshotStale = false;
      return Promise.resolve(null);
    }
  }

  mailArchiveReceiptStateForNote(notePath, identity) {
    try {
      if (this.mailArchiveReceiptSnapshotStale) return { kind: "unavailable", status: "stale" };
      const api = this.mailArchiveReceiptSharedApi();
      if (api) return api.stateForNote(String(notePath || ""));
      return mailArchiveReceiptCacheStateForNote(
        this.mailArchiveReceiptCache,
        notePath,
        identity && identity.account,
        identity && identity.threadId,
      );
    } catch (error) {
      return { kind: "unavailable", status: "unavailable" };
    }
  }

  mailArchiveResolveReceiptTarget(pathPart, sourcePath) {
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (!metadataCache || typeof metadataCache.getFirstLinkpathDest !== "function" ||
          typeof metadataCache.getFileCache !== "function") return null;
      const file = metadataCache.getFirstLinkpathDest(String(pathPart || ""), String(sourcePath || ""));
      if (!file || typeof file.path !== "string") return null;
      const frontmatter = (metadataCache.getFileCache(file) || {}).frontmatter;
      const identity = mailArchiveNoteIdentityFromFrontmatter(frontmatter);
      if (!identity) return null;
      const state = this.mailArchiveReceiptStateForNote(file.path, identity);
      return { notePath: file.path, identity, state };
    } catch (error) {
      return null;
    }
  }

  mailArchiveReceiptTargetsForTask(lines, lineIndex, sourcePath, tree, lineFrom) {
    try {
      if (!Array.isArray(lines) || !Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) return [];
      const lineText = String(lines[lineIndex] || "");
      if (!mailArchiveReceiptTaskStatus(lineText)) return [];
      const targets = [];
      const seen = new Set();
      const add = (pathPart) => {
        const target = this.mailArchiveResolveReceiptTarget(pathPart, sourcePath);
        if (!target) return;
        const key = `${target.notePath}\u0000${target.identity.account.toLowerCase()}\u0000${target.identity.threadId.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push(target);
      };
      for (const token of mailLinkMarkTokens(lineText)) {
        try {
          if (tree && typeof freshnessMarkPosInCode === "function" && Number.isInteger(lineFrom) &&
              freshnessMarkPosInCode(tree, lineFrom + token.start + 1)) continue;
          add(token.pathPart);
        } catch (error) {
          continue;
        }
      }
      const parentIndent = typeof gmailOpenHintIndent === "function" ? gmailOpenHintIndent(lineText) : (lineText.match(/^\s*/)[0] || "").length;
      const children = [];
      for (let index = lineIndex + 1; index < lines.length; index += 1) {
        const child = String(lines[index] || "");
        if (!child.trim()) continue;
        const indent = typeof gmailOpenHintIndent === "function" ? gmailOpenHintIndent(child) : (child.match(/^\s*/)[0] || "").length;
        if (indent <= parentIndent) break;
        if (/^\s*[-*+]/.test(child)) children.push({ text: child, indent });
      }
      let directIndent = null;
      for (const child of children) {
        if (directIndent === null || child.indent < directIndent) directIndent = child.indent;
      }
      for (const child of children) {
        if (child.indent !== directIndent) continue;
        const target = typeof gmailOpenHintLinkOnlyTarget === "function"
          ? gmailOpenHintLinkOnlyTarget(child.text)
          : null;
        if (target) add(target);
      }
      return targets;
    } catch (error) {
      return [];
    }
  }

  mailArchiveReceiptModelsForTask(lines, lineIndex, sourcePath, today, tree, lineFrom) {
    try {
      const lineText = String(Array.isArray(lines) ? lines[lineIndex] || "" : "");
      const targets = this.mailArchiveReceiptTargetsForTask(lines, lineIndex, sourcePath, tree, lineFrom);
      return mailArchiveReceiptModelsForTask(lineText, targets, today);
    } catch (error) {
      return Object.freeze([]);
    }
  }

  mailLinkMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin && Decoration && WidgetType && StateEffect &&
        typeof StateEffect.define === "function" && RangeSetBuilder &&
        editorInfoField && editorLivePreviewField && MailReplyBadgeWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createMailLinkMarksExtension() {
    try {
      if (!this.mailLinkMarksAvailable() || !ViewPlugin || typeof ViewPlugin.fromClass !== "function" || !Prec || typeof Prec.highest !== "function") {
        return null;
      }
      const plugin = this;
      const BadgePluginClass = class {
        constructor(view) {
          try { this.decorations = plugin.buildMailLinkMarkDecorations(view); }
          catch (error) { this.decorations = Decoration.none; }
          this.visibleSpans = typeof editorVisibleLineSpans === "function"
            ? editorVisibleLineSpans(view.state.doc, view.visibleRanges)
            : [];
          this.syntaxTree = typeof editorSyntaxTree === "function"
            ? editorSyntaxTree(view, view.state)
            : null;
        }
        update(update) {
          try {
            if (plugin.mailLinkMarksShouldRebuild(update)) {
              this.decorations = updateDailyContextDecorations(plugin, this.decorations, update, this, {
                build: (view, options) => plugin.buildMailLinkMarkDecorations(view, options),
                refreshEffect: () => ensureMailLinkMarksRefresh(),
                selectionSensitive: false,
                usesSyntax: true,
              });
            }
          } catch (error) {
            // Keep the last good decoration set.
          }
        }
      };
      return Prec.highest(ViewPlugin.fromClass(BadgePluginClass, { decorations: (value) => value.decorations }));
    } catch (error) {
      return null;
    }
  }

  mailLinkMarksShouldRebuild(update) {
    try {
      if (!update || typeof update !== "object") return false;
      if (update.docChanged || update.viewportChanged) return true;
      const refresh = ensureMailLinkMarksRefresh();
      for (const transaction of update.transactions || []) {
        for (const effect of (transaction && transaction.effects)
          ? (Array.isArray(transaction.effects) ? transaction.effects : [transaction.effects]) : []) {
          if (effect === refresh || (refresh && effect && typeof effect.is === "function" && effect.is(refresh))) return true;
        }
      }
      if (editorLivePreviewField && update.startState && update.state &&
        update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField)) return true;
      if (editorInfoField && update.startState && update.state) {
        const before = update.startState.field(editorInfoField);
        const after = update.state.field(editorInfoField);
        if ((before && before.file && before.file.path) !== (after && after.file && after.file.path)) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  buildMailLinkMarkDecorations(view, options = {}) {
    try {
      if (!this.mailLinkMarksEnabled || !Decoration || !RangeSetBuilder || !MailReplyBadgeWidget) {
        return Decoration.none;
      }
      if (!editorInfoField || !editorLivePreviewField) return Decoration.none;
      if (!view || !view.state || !view.state.field(editorLivePreviewField)) return Decoration.none;
      const info = view.state.field(editorInfoField);
      const sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      if (!sourcePath) return Decoration.none;
      const doc = view.state.doc;
      if (!doc || typeof doc.lineAt !== "function") return Decoration.none;
      let today = null;
      try { today = this.dateMarksToday(); } catch (error) { today = null; }
      const now = new Date();
      const updateToken = options && options.updateToken;
      let tree = null;
      try {
        if (typeof editorSyntaxTree === "function") tree = editorSyntaxTree(view, updateToken);
        else if (syntaxTree && typeof syntaxTree === "function" && view.state) tree = syntaxTree(view.state);
      } catch (error) {
        tree = null;
      }
      const docState = typeof dailyContextDocState === "function" ? dailyContextDocState(doc) : null;
      const lines = docState ? docState.lines : (typeof doc.toString === "function" ? String(doc.toString()).split("\n") : null);
      let rows = typeof dailyContextVisibleRows === "function"
        ? dailyContextVisibleRows(view, doc, options && Array.isArray(options.lineNumbers) ? options.lineNumbers : null)
        : null;
      if (rows === null && docState) {
        rows = docState.lines.map((text, index) => ({ index, text, from: docState.starts[index] }));
      }
      if (!rows) return Decoration.none;
      const builder = new RangeSetBuilder();
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      const archiveLines = new Set();
      for (const row of rows) {
        try {
          const line = {
            from: row.from,
            to: row.from + String(row.text).length,
            text: String(row.text),
            number: row.index + 1,
          };
          try {
            const lineKey = Number.isInteger(line.number) && line.number > 0 ? line.number : `from:${line.from}`;
            const archiveIndex = Number.isInteger(line.number) && line.number > 0 ? line.number - 1 : -1;
            const isTask = line.text.indexOf("#task") !== -1;
            // The badge goes first: after a row link it sits before the
            // archive chip, and the builder takes positions in order.
            const inCode = (at) => this.mailLinkMarkTokenInCode(view, updateToken, tree, line.from + at + 1);
            const reply = isTask
              ? this.mailReplyBadgeForRow(line.text, lines, archiveIndex, sourcePath, today, now,
                (token) => inCode(token.start))
              : null;
            // A child bullet's link is on another line, so a fenced example
            // row is ruled out by its own tag.
            if (reply && !(reply.wire.source === "child" && inCode(line.text.indexOf("#task")))) {
              const abs = reply.wire.source === "line" ? line.from + reply.wire.end : line.to;
              const badge = Decoration.widget({
                widget: new MailReplyBadgeWidget(reply.model),
                side: MAIL_REPLY_BADGE_SIDE,
              });
              builder.add(abs, abs, badge);
              if (additions && typeof dailyContextEmit === "function") {
                dailyContextEmit(null, additions, abs, abs, badge);
              }
            }
            if (isTask && lines && archiveIndex >= 0 && !archiveLines.has(lineKey)) {
              archiveLines.add(lineKey);
              const models = this.mailArchiveReceiptModelsForTask(lines, archiveIndex, sourcePath, today, tree, line.from);
              if (models.length > 0 && MailArchiveChipWidget) {
                const chip = Decoration.widget({
                  widget: new MailArchiveChipWidget(models),
                  side: MAIL_ARCHIVE_CHIP_SIDE,
                });
                builder.add(line.to, line.to, chip);
                if (additions && typeof dailyContextEmit === "function") {
                  dailyContextEmit(null, additions, line.to, line.to, chip);
                }
              }
            }
          } catch (error) {
            // One bad line never breaks the build.
          }
        } catch (error) {
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try { return Decoration.none; } catch (inner) { return null; }
    }
  }

  toggleMailLinkMarks() {
    try {
      this.mailLinkMarksEnabled = !this.mailLinkMarksEnabled;
      this.applyMarkGateClass("bob-mail-link-marks", this.mailLinkMarksEnabled);
      this.refreshMailLinkMarksEditors();
      if (typeof this.refreshMailLinkMarksReadingViews === "function") {
        this.refreshMailLinkMarksReadingViews();
      }
      try {
        new Notice(this.mailLinkMarksEnabled ? "Mail reply badges on" : "Mail reply badges off");
      } catch (error) {}
      return this.mailLinkMarksEnabled;
    } catch (error) {
      return Boolean(this.mailLinkMarksEnabled);
    }
  }

  refreshMailLinkMarksEditors() {
    try {
      const refresh = ensureMailLinkMarksRefresh();
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
          if (cm && typeof cm.dispatch === "function" && refresh) cm.dispatch({ effects: refresh.of(null) });
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh is best-effort.
    }
  }

  refreshMailLinkMarksEditorEffects() {
    // Both effects ride one dispatch per leaf: a single editor update cycle
    // repaints the reply badges and the no-reply pills together instead of
    // running the whole update pass twice back to back. Never throws.
    try {
      const effects = [];
      const mail = ensureMailLinkMarksRefresh();
      if (mail) effects.push(mail.of(null));
      if (typeof ensureNoReplyPillsRefresh === "function") {
        const pills = ensureNoReplyPillsRefresh();
        if (pills) effects.push(pills.of(null));
      }
      return effects;
    } catch (error) {
      return [];
    }
  }

  refreshMailLinkMarksEditorsCombined() {
    try {
      const effects = this.refreshMailLinkMarksEditorEffects();
      if (!effects.length) return;
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
          if (cm && typeof cm.dispatch === "function") cm.dispatch({ effects });
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh is best-effort.
    }
  }

  scheduleMailLinkMarksRefresh() {
    try {
      if (this.mailLinkMarksTimer !== null && this.mailLinkMarksTimer !== undefined) return;
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout.bind(window)
        : setTimeout;
      this.mailLinkMarksTimer = schedule(() => {
        this.mailLinkMarksTimer = null;
        this.refreshMailLinkMarksEditorsCombined();
        if (typeof this.refreshMailLinkMarksReadingViews === "function") {
          this.refreshMailLinkMarksReadingViews();
        }
        if (typeof this.scheduleBlockMarksRefresh === "function") {
          this.scheduleBlockMarksRefresh();
        }
      }, 120);
    } catch (error) {
      // No timer host; nothing to schedule.
    }
  }

  teardownMailLinkMarks() {
    try {
      if (this.mailLinkMarksTimer !== null && this.mailLinkMarksTimer !== undefined) {
        clearTimeout(this.mailLinkMarksTimer);
      }
      this.mailLinkMarksTimer = null;
      if (this.mailArchiveReceiptRefreshTimer !== null && this.mailArchiveReceiptRefreshTimer !== undefined) {
        clearTimeout(this.mailArchiveReceiptRefreshTimer);
      }
      this.mailArchiveReceiptRefreshTimer = null;
      try { if (typeof this.mailArchiveReceiptUnsubscribe === "function") this.mailArchiveReceiptUnsubscribe(); } catch (error) {}
      this.mailArchiveReceiptUnsubscribe = null;
      this.mailArchiveReceiptSubscribedApi = null;
      if (this.mailArchiveReceiptCache) mailArchiveReceiptCacheInvalidate(this.mailArchiveReceiptCache);
      if (this.mailLinkMarksReadingViews instanceof Map) this.mailLinkMarksReadingViews.clear();
      this.applyMarkGateClass("bob-mail-link-marks", false);
    } catch (error) {
      // Cleanup is best-effort.
    }
  }
}
