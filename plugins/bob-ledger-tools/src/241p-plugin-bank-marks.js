// Live Preview bank-row marks, math-dollar protection, the session
// toggle, and the persistent stats.bank_marks setting. Decorative marks
// never change note bytes or Source mode. Hub `bank` row hiding lives
// with the Setup header surface (`bob-bank-setup-surface`).

let bankMarksRefreshEffect = null;

function ensureBankMarksRefresh() {
  try {
    if (!bankMarksRefreshEffect && StateEffect && typeof StateEffect.define === "function") {
      bankMarksRefreshEffect = StateEffect.define({});
    }
    return bankMarksRefreshEffect;
  } catch (error) {
    return null;
  }
}

let BankAmountWidget = null;
let BankChipWidget = null;
let BankIdWidget = null;
let BankHeadingWidget = null;
let BankDollarWidget = null;
let BankSubscriptionChipWidget = null;
let BankFlagChipWidget = null;
let BankStagedPillWidget = null;
let BankNoteWidget = null;
if (WidgetType && typeof WidgetType === "function") {
  BankAmountWidget = class extends WidgetType {
    constructor(model) {
      super();
      this.model = model;
      this.key = model && model.amountDisplay ? model.amountDisplay : "";
    }
    eq(other) {
      return Boolean(other) && other instanceof BankAmountWidget && other.key === this.key;
    }
    toDOM() {
      return buildBankAmountElement(typeof document !== "undefined" ? document : null, this.model)
        || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return false; }
  };
  BankChipWidget = class extends WidgetType {
    constructor(kind, text, tooltip = "") {
      super();
      this.kind = kind;
      this.text = text;
      this.tooltip = typeof tooltip === "string" ? tooltip : "";
      this.key = `${kind}:${text}:${this.tooltip}`;
    }
    eq(other) {
      return Boolean(other) && other instanceof BankChipWidget && other.key === this.key;
    }
    toDOM() {
      return buildBankChipElement(typeof document !== "undefined" ? document : null, this.kind, this.text, {
        title: this.tooltip || undefined,
      }) || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return true; }
  };
  BankIdWidget = class extends WidgetType {
    constructor() { super(); }
    eq(other) { return Boolean(other) && other instanceof BankIdWidget; }
    toDOM() {
      return buildBankIdElement(typeof document !== "undefined" ? document : null)
        || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return true; }
  };
  BankHeadingWidget = class extends WidgetType {
    constructor(model) {
      super();
      this.model = model;
      this.key = model ? `${model.date}:${model.label}:${model.waitingLabel || ""}` : "";
    }
    eq(other) {
      return Boolean(other) && other instanceof BankHeadingWidget && other.key === this.key;
    }
    toDOM() {
      return buildBankHeadingElement(typeof document !== "undefined" ? document : null, this.model)
        || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return true; }
  };
  BankDollarWidget = class extends WidgetType {
    constructor() { super(); }
    eq(other) { return Boolean(other) && other instanceof BankDollarWidget; }
    toDOM() {
      return buildBankDollarElement(typeof document !== "undefined" ? document : null)
        || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return true; }
  };
  BankNoteWidget = class extends WidgetType {
    constructor(text) {
      super();
      this.text = bankNoteCaptionText(text);
    }
    eq(other) {
      return Boolean(other) && other instanceof BankNoteWidget && other.text === this.text;
    }
    toDOM() {
      return buildBankNoteElement(typeof document !== "undefined" ? document : null, this.text)
        || (typeof document !== "undefined" && document ? document.createElement("span") : null);
    }
    ignoreEvent() { return false; }
  };
  BankSubscriptionChipWidget = class extends WidgetType {
    constructor(model, plugin) {
      super();
      this.model = model;
      this.plugin = plugin;
      this.key = bankSubscriptionChipKey(model);
    }
    eq(other) {
      return Boolean(other) && other instanceof BankSubscriptionChipWidget && other.key === this.key;
    }
    toDOM() {
      const el = buildBankSubscriptionChipElement(
        typeof document !== "undefined" ? document : null,
        this.model,
      ) || (typeof document !== "undefined" && document ? document.createElement("span") : null);
      return bankSubscriptionBindChip(el, this.model, this.plugin) || el;
    }
    ignoreEvent() { return true; }
  };
  BankFlagChipWidget = class extends WidgetType {
    constructor(model, plugin) {
      super();
      this.model = model;
      this.plugin = plugin;
      this.key = bankFlagChipKey(model);
    }
    eq(other) {
      return Boolean(other) && other instanceof BankFlagChipWidget && other.key === this.key;
    }
    toDOM() {
      const el = buildBankFlagChipElement(
        typeof document !== "undefined" ? document : null,
        this.model,
      ) || (typeof document !== "undefined" && document ? document.createElement("span") : null);
      return bankFlagBindChip(el, this.model, this.plugin) || el;
    }
    ignoreEvent() { return true; }
  };
  BankStagedPillWidget = class extends WidgetType {
    constructor(entry) {
      super();
      this.ordinal = Number(entry && entry.ordinal) || 1;
      this.total = Number(entry && entry.total) || 1;
      this.label = this.total > 1 ? `⚑ ${this.ordinal}/${this.total}` : "⚑ staged";
    }
    eq(other) {
      return Boolean(other) && other instanceof BankStagedPillWidget && other.label === this.label;
    }
    toDOM() {
      const doc = typeof document !== "undefined" ? document : null;
      return bankMarkEl(doc, "span", {
        class: "bob-bank-mark-chip bob-bank-mark-staged-pill",
        title: "Staged for flagging — press Alt+F to flag",
      }, this.label) || (doc ? doc.createElement("span") : null);
    }
    ignoreEvent() { return true; }
  };
}

class BobLedgerToolsBankMarksMixin {
  setupBankMarks() {
    try {
      if (typeof this.bankMarksSessionEnabled !== "boolean") this.bankMarksSessionEnabled = true;
      this.bankMarksConfigLastEnabled = this.bankMarksConfigEnabled();
      this.applyMarkGateClass("bob-bank-marks", this.bankMarksEnabled());
      this.registerMarkGatePopoutSync("bob-bank-marks", () => this.bankMarksEnabled());
      if (typeof this.addCommand === "function") {
        this.addCommand({
          id: "toggle-bank-marks",
          name: "Toggle bank marks",
          callback: () => this.toggleBankMarks(),
        });
      }
      const extension = this.createBankMarkExtension();
      if (extension && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(extension);
      }
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.renderBankMarksIn(el, ctx), 40);
      }
      this.bankMarkWireEvents();
    } catch (error) {}
  }

  bankMarksConfigEnabled() {
    try {
      return statsReadConfigValue("bank_marks") !== false;
    } catch (error) {
      return true;
    }
  }

  bankMarksEnabled() {
    if (typeof this.bankMarksConfigLastEnabled !== "boolean") {
      this.bankMarksConfigLastEnabled = this.bankMarksConfigEnabled();
    }
    return this.bankMarksSessionEnabled !== false && this.bankMarksConfigLastEnabled !== false;
  }

  bankMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin && Decoration && WidgetType && StateEffect &&
        typeof StateEffect.define === "function" && RangeSetBuilder &&
        editorInfoField && editorLivePreviewField && BankDollarWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createBankMarkExtension() {
    try {
      if (!this.bankMarksAvailable()) return null;
      if (!ViewPlugin || typeof ViewPlugin.fromClass !== "function" || !Prec || typeof Prec.highest !== "function") {
        return null;
      }
      const plugin = this;
      class BankMarkViewPlugin {
        constructor(view) {
          this.view = view;
          this.decorations = plugin.buildBankMarkDecorations(view);
          this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
          this.syntaxTree = editorSyntaxTree(view, view.state);
        }
        update(update) {
          try {
            if (plugin.bankMarkShouldRebuild(update)) {
              this.decorations = updateIncrementalEditorDecorations(
                plugin,
                this.decorations,
                update,
                this,
                {
                  build: plugin.buildBankMarkDecorations,
                  selectionSensitive: true,
                  rebuildVisibleOnDocChange: true,
                  fenceSensitive: true,
                  refreshEffect: ensureBankMarksRefresh,
                },
              );
            }
          } catch (error) {}
          this.view = update && update.view ? update.view : this.view;
        }
      }
      return Prec.highest(ViewPlugin.fromClass(BankMarkViewPlugin, { decorations: (value) => value.decorations }));
    } catch (error) {
      return null;
    }
  }

  bankMarkShouldRebuild(update) {
    try {
      if (!update || typeof update !== "object") return false;
      if (update.docChanged || update.viewportChanged || update.selectionSet) return true;
      if (editorInfoField && update.startState && update.state) {
        try {
          const before = update.startState.field(editorInfoField);
          const after = update.state.field(editorInfoField);
          const beforePath = before && before.file ? before.file.path : null;
          const afterPath = after && after.file ? after.file.path : null;
          if (beforePath !== afterPath) return true;
        } catch (error) {}
      }
      const refresh = ensureBankMarksRefresh();
      const transactions = update.transactions || [];
      for (const transaction of transactions) {
        const effects = transaction && transaction.effects;
        const list = Array.isArray(effects) ? effects : effects ? [effects] : [];
        for (const effect of list) {
          if (refresh && effect && (effect === refresh || (typeof effect.is === "function" && effect.is(refresh)))) {
            return true;
          }
        }
      }
      if (editorLivePreviewField && update.startState && update.state) {
        try {
          if (update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField)) {
            return true;
          }
        } catch (error) {}
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  bankMarkSourcePath(view) {
    try {
      const info = editorInfoField && view && view.state ? view.state.field(editorInfoField, false) : null;
      return info && info.file && info.file.path ? info.file.path : "";
    } catch (error) {
      return "";
    }
  }

  bankMarkLivePreview(view) {
    try {
      return Boolean(editorLivePreviewField && view && view.state && view.state.field(editorLivePreviewField));
    } catch (error) {
      return false;
    }
  }

  bankMarkCatalogs() {
    try {
      const cached = this.bankLastGoodReport && this.bankLastGoodReport(bankCacheKey(bankBuildArgs({ command: "report" })));
      if (cached) return cached;
    } catch (error) {}
    try {
      if (this.bankMarkReport && this.bankMarkReport.categories) return this.bankMarkReport;
    } catch (error) {}
    return { categories: [], accounts: [] };
  }

  bankMarkReportForMonth(month) {
    try {
      if (this.bankMarkReports instanceof Map && month && this.bankMarkReports.has(month)) {
        return this.bankMarkReports.get(month);
      }
    } catch (error) {}
    return this.bankMarkReport || null;
  }

  bankMarkLineIsVisible(line, ranges, wanted) {
    try {
      if (!line) return false;
      if (wanted && !wanted.has(line.number)) return false;
      const spans = Array.isArray(ranges) ? ranges : [];
      if (!spans.length) return !wanted;
      return spans.some((range) => range && line.to >= range.from && line.from <= range.to);
    } catch (error) {
      return false;
    }
  }

  buildBankMarkDecorations(view, options = {}) {
    try {
      if (!view || !view.state || !RangeSetBuilder || !Decoration) {
        return Decoration.none;
      }
      if (!this.bankMarkLivePreview(view)) {
        return Decoration.none;
      }
      const path = this.bankMarkSourcePath(view);
      const month = bankMonthFromPath(path);
      if (!month) {
        return Decoration.none;
      }
      const doc = view.state.doc;
      const tokens = typeof bankTokensForDoc === "function"
        ? bankTokensForDoc(doc, path)
        : bankTokenizeSource(path, typeof doc.sliceString === "function" ? doc.sliceString(0) : String(doc));
      const builder = new RangeSetBuilder();
      const selection = view.state.selection && view.state.selection.ranges ? view.state.selection.ranges : [];
      let tree = null;
      try { tree = typeof syntaxTree === "function" ? syntaxTree(view.state) : null; } catch (error) { tree = null; }
      const ranges = view.visibleRanges || [{ from: 0, to: doc.length }];
      const wanted = options && Array.isArray(options.lineNumbers) ? new Set(options.lineNumbers) : null;
      const decorate = this.bankMarksEnabled();
      const catalogs = this.bankMarkCatalogs();
      const report = this.bankMarkReportForMonth(month.key);
      if (typeof this.bankFlagSyncEditorBuffer === "function") {
        this.bankFlagSyncEditorBuffer(
          path,
          typeof doc.sliceString === "function" ? doc.sliceString(0) : String(doc),
        );
      }
      const adds = [];
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      const inCode = (pos) => {
        try {
          if (typeof editorPositionExcludedBySyntax === "function") {
            return editorPositionExcludedBySyntax(view, options && options.updateToken, pos);
          }
          return Boolean(tree && freshnessMarkPosInCode(tree, pos));
        } catch (error) { return false; }
      };
      for (const row of tokens.rows) {
        const line = doc.line(row.line);
        if (!line) continue;
        if (!this.bankMarkLineIsVisible(line, ranges, wanted)) continue;
        if (inCode(line.from + row.amount.start)) continue;
        const rowReplacements = [];
        const pushRowReplace = (from, to, spec) => {
          adds.push({ from, to, spec });
          if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
            rowReplacements.push({ from, to });
          }
        };
        const cursor = bankLineHasCursor(line.from, line.to, selection);
        const staged = typeof this.bankFlagEntryForRow === "function"
          ? this.bankFlagEntryForRow(row, path)
          : null;
        let lineStyled = false;
        if (decorate && !cursor && BankAmountWidget) {
          const model = bankRowPresentation(row, catalogs);
          if (model) {
            pushRowReplace(
              line.from + row.amount.start,
              line.from + row.amount.end,
              Decoration.replace({ widget: new BankAmountWidget(model) }),
            );
            if (row.category && row.category.span && BankChipWidget) {
              pushRowReplace(
                line.from + row.category.span.start,
                line.from + row.category.span.end,
                Decoration.replace({ widget: new BankChipWidget("cat", model.categoryLabel) }),
              );
            }
            if (row.account && row.account.span && BankChipWidget) {
              pushRowReplace(
                line.from + row.account.span.start,
                line.from + row.account.span.end,
                Decoration.replace({ widget: new BankChipWidget("acct", model.accountLabel) }),
              );
            }
            if (row.flagSpan && BankChipWidget) {
              pushRowReplace(
                line.from + row.flagSpan.start,
                line.from + row.flagSpan.end,
                Decoration.replace({ widget: new BankChipWidget("flag", "⚑", BANK_BARE_FLAG_TOOLTIP) }),
              );
            }
            if (BankFlagChipWidget) {
              for (const flagChip of this.bankMarkFlagChips(row, catalogs, report)) {
                if (flagChip && flagChip.span && Number.isInteger(flagChip.span.start) && Number.isInteger(flagChip.span.end)) {
                  pushRowReplace(
                    line.from + flagChip.span.start,
                    line.from + flagChip.span.end,
                    Decoration.replace({ widget: new BankFlagChipWidget(flagChip, this) }),
                  );
                }
              }
            }
            if (row.bankIdSpan && BankIdWidget) {
              pushRowReplace(
                line.from + row.bankIdSpan.start,
                line.from + row.bankIdSpan.end,
                Decoration.replace({ widget: new BankIdWidget() }),
              );
            }
            if (row.noteSpan && BankNoteWidget && bankNoteCaptionText(row.noteSpan.text)) {
              const noteStart = row.noteMarkerSpan && Number.isInteger(row.noteMarkerSpan.start)
                ? row.noteMarkerSpan.start
                : row.noteSpan.start;
              pushRowReplace(
                line.from + noteStart,
                line.from + row.noteSpan.end,
                Decoration.replace({ widget: new BankNoteWidget(row.noteSpan.text) }),
              );
            }
            const subChip = this.bankMarkSubscriptionChip(row, catalogs, report);
            if (subChip && BankSubscriptionChipWidget) {
              if (subChip.span && Number.isInteger(subChip.span.start) && Number.isInteger(subChip.span.end)) {
                pushRowReplace(
                  line.from + subChip.span.start,
                  line.from + subChip.span.end,
                  Decoration.replace({ widget: new BankSubscriptionChipWidget(subChip, this) }),
                );
              } else if (Number.isInteger(subChip.widgetOffset)) {
                adds.push({
                  from: line.from + subChip.widgetOffset,
                  to: line.from + subChip.widgetOffset,
                  spec: Decoration.widget({
                    widget: new BankSubscriptionChipWidget(subChip, this),
                    side: -1,
                  }),
                });
              }
            }
            if (Decoration.line) {
              const hue = typeof this.bankCardRootHue === "function" ? this.bankCardRootHue(path) : "magenta";
              const classes = [
                row.acknowledged ? "bob-bank-mark-acked" : "bob-bank-mark-waiting",
                staged ? "bob-bank-mark-staged" : "",
              ].filter(Boolean).join(" ");
              adds.push({
                from: line.from,
                to: line.from,
                spec: Decoration.line({ class: classes, attributes: { "data-root-hue": hue } }),
              });
              lineStyled = true;
            }
          }
        }
        if (staged && !lineStyled && Decoration.line) {
          adds.push({
            from: line.from,
            to: line.from,
            spec: Decoration.line({ class: "bob-bank-mark-staged" }),
          });
        }
        if (staged && !cursor && BankStagedPillWidget) {
          adds.push({
            from: line.to,
            to: line.to,
            spec: Decoration.widget({ widget: new BankStagedPillWidget(staged), side: 1 }),
          });
        }
        if (BankDollarWidget) {
          for (const offset of row.dollars) {
            const from = line.from + offset;
            const to = from + 1;
            const covered = rowReplacements.some((span) => span.from <= from && span.to >= to);
            if (covered) {
              continue;
            }
            adds.push({
              from,
              to,
              spec: Decoration.replace({ widget: new BankDollarWidget() }),
            });
          }
        }
      }
      if (decorate && BankHeadingWidget) {
        for (const heading of tokens.headings) {
          const line = doc.line(heading.line);
          if (!line) continue;
          if (!this.bankMarkLineIsVisible(line, ranges, wanted)) continue;
          if (inCode(line.from)) continue;
          if (bankLineHasCursor(line.from, line.to, selection)) continue;
          const model = bankHeadingPresentation(heading, bankReportDayFor(report, heading.date));
          if (!model) continue;
          adds.push({
            from: line.to,
            to: line.to,
            spec: Decoration.widget({ widget: new BankHeadingWidget(model), side: 1 }),
          });
        }
      }
      adds.sort((left, right) => left.from - right.from || left.to - right.to);
      for (const add of adds) {
        try { builder.add(add.from, add.to, add.spec); } catch (error) {}
        const range = editorDecorationRange(add.spec, add.from, add.to);
        if (range && additions) additions.push(range);
      }
      return builder.finish();
    } catch (error) {
      try { return Decoration.none; } catch (inner) { return null; }
    }
  }

  bankMarkWireEvents() {
    try {
      if (this.bankMarkEventsWired) return;
      this.bankMarkEventsWired = true;
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(workspace.on("active-leaf-change", () => {
          this.bankMarkWatchActiveMonth();
        }));
        this.registerEvent(workspace.on("file-open", () => {
          this.bankMarkWatchActiveMonth();
        }));
        this.registerEvent(workspace.on("obsidian-tasks-plugin:cache-update", () => {
          if (this.bankMarkFlagTargets instanceof Set && this.bankMarkFlagTargets.size > 0) {
            this.refreshBankMarks();
          }
        }));
      }
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(metadataCache.on("changed", (file) => {
          const changedPath = typeof bankNormalizePath === "function" ? bankNormalizePath(file) : "";
          if (changedPath && this.bankMarkFlagTargets instanceof Set && this.bankMarkFlagTargets.has(changedPath)) {
            this.refreshBankMarks();
          }
        }));
      }
      // Bank config checks ride the shared minute ticker: without a
      // subscriber the ticker owns no wakeup, so Node tests stay quiet.
      try {
        if (typeof this.subscribeMinuteTick === "function") {
          if (!this.minuteTickerSubs?.has("bank-marks-config")) {
            this.subscribeMinuteTick("bank-marks-config", () => this.bankMarksCheckConfig());
          }
          this.bankMarksConfigTimer = this.minuteTickerTimer ?? null;
        }
      } catch (error) {
        // Config polling is best-effort.
      }
      this.bankMarkEnsureMonthSubscription();
      this.bankMarkWatchActiveMonth();
    } catch (error) {}
  }

  bankMarkWatchActiveMonth() {
    try {
      const path = this.bankMarkActivePath();
      const month = bankMonthFromPath(path);
      if (!month || typeof this.apiBankSubscribe !== "function") return;
      if (this.bankMarkMonthKey === month.key && this.bankMarkMonthUnsubscribe) return;
      if (typeof this.bankMarkMonthUnsubscribe === "function") this.bankMarkMonthUnsubscribe();
      this.bankMarkMonthKey = month.key;
      this.bankMarkReports = this.bankMarkReports instanceof Map ? this.bankMarkReports : new Map();
      this.bankMarkMonthUnsubscribe = this.apiBankSubscribe({ command: "report", month: month.key }, (state) => {
        try {
          const report = state && state.report ? state.report : null;
          this.bankMarkReport = report;
          if (report && report.period && report.period.key) this.bankMarkReports.set(report.period.key, report);
          this.refreshBankMarks();
        } catch (error) {}
      });
    } catch (error) {}
  }

  bankMarksCheckConfig() {
    try {
      const enabled = this.bankMarksConfigEnabled();
      if (enabled === this.bankMarksConfigLastEnabled) return false;
      this.bankMarksConfigLastEnabled = enabled;
      this.applyMarkGateClass("bob-bank-marks", this.bankMarksEnabled());
      this.refreshBankMarks();
      return true;
    } catch (error) {
      return false;
    }
  }

  bankMarkEnsureMonthSubscription() {
    try {
      if (this.bankMarkUnsubscribe) return;
      if (typeof this.apiBankSubscribe !== "function") return;
      this.bankMarkReports = this.bankMarkReports instanceof Map ? this.bankMarkReports : new Map();
      this.bankMarkUnsubscribe = this.apiBankSubscribe({ command: "report" }, (state) => {
        try {
          const report = state && state.report ? state.report : null;
          this.bankMarkReport = report;
          if (report && report.period && report.period.key) this.bankMarkReports.set(report.period.key, report);
          this.refreshBankMarks();
        } catch (error) {}
      });
    } catch (error) {}
  }

  bankMarkActivePath() {
    try {
      const workspace = this.app && this.app.workspace;
      const view = workspace && (workspace.getActiveViewOfType
        ? workspace.getActiveViewOfType(MarkdownView)
        : workspace.activeLeaf && workspace.activeLeaf.view);
      return view && view.file && view.file.path ? view.file.path : "";
    } catch (error) {
      return "";
    }
  }

  refreshBankMarks() {
    try {
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      const refresh = ensureBankMarksRefresh();
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
          if (refresh && cm && typeof cm.dispatch === "function") cm.dispatch({ effects: refresh.of(null) });
          const container = leaf && leaf.view && leaf.view.containerEl;
          const file = leaf && leaf.view && leaf.view.file;
          if (container) this.renderBankMarksIn(container, { sourcePath: file && file.path ? file.path : "" });
        } catch (error) {}
      }
    } catch (error) {}
  }

  toggleBankMarks() {
    try {
      this.bankMarksSessionEnabled = !this.bankMarksEnabled();
      this.applyMarkGateClass("bob-bank-marks", this.bankMarksEnabled());
      this.refreshBankMarks();
      if (typeof this.runTaskLinkMarksRefresh === "function") {
        this.runTaskLinkMarksRefresh(false);
      }
      try { new Notice(this.bankMarksEnabled() ? "Bank marks on" : "Bank marks off"); } catch (error) {}
      return this.bankMarksEnabled();
    } catch (error) {
      return Boolean(this.bankMarksEnabled());
    }
  }

  bankMarkFlagChips(token, catalogs, report) {
    try {
      const jsonRow = bankJsonRowForToken(token, report) || bankJsonRowForToken(token, catalogs);
      const chips = bankFlagChipModelsForRow(
        token,
        jsonRow,
        typeof this.bankFlagResolveLink === "function"
          ? (link, src) => this.bankFlagResolveLink(link, src)
          : null,
      );
      if (chips.length > 0) {
        if (!(this.bankMarkFlagTargets instanceof Set)) this.bankMarkFlagTargets = new Set();
        for (const chip of chips) {
          if (chip && chip.path) this.bankMarkFlagTargets.add(chip.path);
        }
      }
      return chips;
    } catch (error) {
      return [];
    }
  }

  bankMarkSubscriptionChip(token, catalogs, report) {
    try {
      const jsonRow = bankJsonRowForToken(token, report) || bankJsonRowForToken(token, catalogs);
      return bankSubscriptionChipModel(token, jsonRow);
    } catch (error) {
      return null;
    }
  }

  bankSubscriptionRecordUrl(model) {
    if (model && model.url) return model.url;
    try {
      const path = model && model.recordPath ? `${String(model.recordPath).replace(/\.md$/i, "")}.md` : "";
      if (!path) return null;
      const vault = this.app && this.app.vault;
      const file = vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
      const cacheApi = this.app && this.app.metadataCache;
      const cache = file && cacheApi && typeof cacheApi.getFileCache === "function"
        ? cacheApi.getFileCache(file)
        : null;
      const url = cache && cache.frontmatter && cache.frontmatter.url;
      return typeof url === "string" && url.trim() ? url.trim() : null;
    } catch (error) {
      return null;
    }
  }

  bankSubscriptionOpenRecord(model, newLeaf) {
    const note = model && model.recordPath ? String(model.recordPath).replace(/\.md$/i, "") : "";
    if (!note) return false;
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        void workspace.openLinkText(note, (model && model.rowPath) || "", newLeaf === true);
        return true;
      }
    } catch (error) {}
    return false;
  }

  bankSubscriptionOpenUrl(url) {
    if (typeof url !== "string" || !url) return false;
    try {
      if (typeof openExternal === "function") {
        openExternal(url);
        return true;
      }
    } catch (error) {}
    try {
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(url, "_blank");
        return true;
      }
    } catch (error) {}
    return false;
  }

  async bankSubscriptionInsertLink(model) {
    if (!model || !model.recordPath || !model.rowPath) return false;
    try {
      const opened = await this.bankOpenMonthPathAtLine(model.rowPath, model.rowLine || 1);
      if (!opened) {
        new Notice("Bank: could not open the row to link");
        return false;
      }
      const editor = this.bankActiveEditor();
      if (!editor || typeof editor.getValue !== "function" || typeof editor.replaceRange !== "function") {
        new Notice("Bank: the row is no longer open");
        return false;
      }
      if (this.bankActiveFilePath() !== model.rowPath) {
        new Notice("Bank: the row is no longer open");
        return false;
      }
      const lineIndex = Number.isInteger(model.rowLine) ? model.rowLine - 1 : -1;
      const currentLine = lineIndex >= 0 && typeof editor.getLine === "function"
        ? editor.getLine(lineIndex)
        : model.lineText;
      const plan = bankSubscriptionLinkWritePlan({
        currentPath: model.rowPath,
        currentSource: editor.getValue(),
        capture: {
          path: model.rowPath,
          line: model.rowLine,
          lineText: typeof currentLine === "string" ? currentLine : model.lineText,
          bankId: model.bankId,
        },
        recordPath: model.recordPath,
      });
      if (!plan.ok) {
        new Notice(plan.message || "Bank: the row changed — nothing written");
        return false;
      }
      if (plan.action === "exists") return true;
      if (typeof this.bankCategoryApplyEdits === "function") {
        if (!this.bankCategoryApplyEdits(editor, plan)) {
          new Notice("Bank: the row changed — nothing written");
          return false;
        }
      } else {
        return false;
      }
      try {
        const view = this.app && this.app.workspace && typeof this.app.workspace.getActiveViewOfType === "function"
          ? this.app.workspace.getActiveViewOfType(MarkdownView)
          : null;
        if (view && typeof view.save === "function") void view.save();
      } catch (error) {}
      return true;
    } catch (error) {
      return false;
    }
  }

  bankSubscriptionChipActivate(model, event) {
    try {
      if (!model) return false;
      const modifier = bankSubscriptionModifierClick(event);
      if (model.click === "candidate") {
        return this.bankSubscriptionCandidateActivate(model) === true;
      }
      if (model.click === "insert-link") {
        void this.bankSubscriptionInsertLink(model);
        return true;
      }
      if (model.click === "open-url" && !modifier) {
        const url = this.bankSubscriptionRecordUrl(model);
        if (url && this.bankSubscriptionOpenUrl(url)) return true;
        return this.bankSubscriptionOpenRecord(model, false);
      }
      return this.bankSubscriptionOpenRecord(model, modifier);
    } catch (error) {
      return false;
    }
  }

  teardownBankMarks() {
    try {
      if (typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick("bank-marks-config");
      }
    } catch (error) {
      // Unsubscribe is best-effort.
    }
    this.bankMarksConfigTimer = null;
    try {
      this.bankMarksSessionEnabled = false;
      if (typeof this.bankMarkUnsubscribe === "function") this.bankMarkUnsubscribe();
      this.bankMarkUnsubscribe = null;
      if (typeof this.bankMarkMonthUnsubscribe === "function") this.bankMarkMonthUnsubscribe();
      this.bankMarkMonthUnsubscribe = null;
      this.bankMarkReport = null;
      if (this.bankMarkReports instanceof Map) this.bankMarkReports.clear();
      if (this.bankMarkFlagTargets instanceof Set) this.bankMarkFlagTargets.clear();
      const docs = typeof this.markGateDocuments === "function" ? this.markGateDocuments() : [];
      for (const doc of Array.isArray(docs) ? docs : []) {
        try {
          const root = doc && (doc.body || doc.documentElement);
          bankRestoreMarkHosts(root);
        } catch (error) {}
      }
      this.applyMarkGateClass("bob-bank-marks", false);
    } catch (error) {}
  }
}
