// Gap section paint in Live Preview (gap-notes phase `obsidian_section`).
// Modelled on the Snoozed row paint (`278a` model, `278b` Reading): a ring
// replaces the bullet dot, the pin renders quiet `HH:MM`, an extent pill
// rides the row end, and ghost rows open the Gap Note card. Decoration
// only: Markdown is never rewritten and ghost rows never write. Data comes
// from the Day Strip's stats fetch and cache for that day; this surface
// never spawns bob per keystroke. Contract: bob-cli `docs/gap-notes.md`.

class BobLedgerToolsGapSectionPaintMixin {
  setupGapSectionPaint() {
    try {
      if (!(this.gapSectionPaintViews instanceof Set)) {
        this.gapSectionPaintViews = new Set();
      }
      if (typeof this.setupGapSectionFreshness === "function") {
        this.setupGapSectionFreshness();
      }
      const extension = this.createGapSectionPaintExtension();
      if (
        extension &&
        typeof this.registerEditorExtension === "function"
      ) {
        const ghostField = gapSectionCreateGhostStateField(this);
        this.registerEditorExtension(ghostField ? [ghostField, extension] : extension);
      }
      if (typeof this.register === "function") {
        this.register(() => this.teardownGapSectionPaint());
      }
    } catch (error) {
      // A failed decorative surface never blocks startup.
    }
  }

  gapSectionPaintAvailable() {
    try {
      return Boolean(
        ViewPlugin &&
          Decoration &&
          WidgetType &&
          RangeSetBuilder &&
          editorInfoField &&
          editorLivePreviewField &&
          ensureSnoozeMarksRefresh(),
      );
    } catch (error) {
      return false;
    }
  }

  // Peek the Day Strip's stats cache for one day: the shared default entry
  // when it covers the day, otherwise the explicit 8-day `-g day` range.
  // Synchronous and spawn-free; null on a cold cache. Never throws.
  gapSectionDayReport(day) {
    try {
      if (
        typeof day !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(day)
      ) {
        return null;
      }
      const request = this.gapSectionStatsRequestForDay(day);
      const key = request && request.key ? request.key : null;
      if (!key || typeof this.statsCacheGet !== "function") {
        return null;
      }
      let entry = null;
      try {
        entry = this.statsCacheGet(key);
      } catch (error) {
        entry = null;
      }
      return entry
        ? { report: entry.report || null, fetchedAt: entry.fetchedAt, key, options: request.options }
        : { report: null, fetchedAt: null, key, options: request.options };
    } catch (error) {
      return null;
    }
  }

  // Open the Gap Note card for one ghost row. Delegates to the card API,
  // which validates support and keeps the dismissal contract. Never throws.
  gapSectionOpenGhost(date, pin) {
    try {
      if (typeof this.gapNotesOpen === "function") {
        this.gapNotesOpen({ date, pin });
      }
    } catch (error) {
      // Card opens are best-effort.
    }
  }

  // Classify the current daily-note document for gap paint. Returns the
  // flattened rows of every `## Gaps` section plus the ribbon model for
  // the day, or null when paint stays neutral (no section, non-daily
  // path). A cold stats cache still paints structural rings and pins.
  // Never throws.
  gapSectionClassify(sourcePath, text) {
    try {
      if (
        typeof sourcePath !== "string" ||
        !sourcePath ||
        !PLAN_DAILY_PATH_RE.test(sourcePath)
      ) {
        return null;
      }
      const content = typeof text === "string" ? text : "";
      if (!content) {
        return null;
      }
      let sections = null;
      try {
        sections =
          typeof gapNotesParseAllSections === "function"
            ? gapNotesParseAllSections(content)
            : null;
      } catch (error) {
        sections = null;
      }
      if (!Array.isArray(sections) || sections.length === 0) {
        return null;
      }
      const first = sections[0] || null;
      if (!first) {
        return null;
      }
      const rows = [];
      for (const section of sections) {
        const list =
          section && Array.isArray(section.rows)
            ? section.rows
            : [];
        for (const row of list) {
          rows.push(row);
        }
      }
      let noteDate = "";
      try {
        noteDate =
          typeof snoozedNoteDateFromDailyPath === "function"
            ? snoozedNoteDateFromDailyPath(sourcePath) || ""
            : "";
      } catch (error) {
        noteDate = "";
      }
      let today = "";
      try {
        today =
          typeof this.dayStripLocalNow === "function"
            ? this.dayStripLocalNow()
            : formatLocalDate(new Date());
      } catch (error) {
        today = "";
      }
      const cached =
        noteDate && /^\d{4}-\d{2}-\d{2}$/.test(noteDate)
          ? this.gapSectionDayReport(noteDate)
          : null;
      let ribbon = null;
      let decoded = null;
      if (cached && cached.report) {
        try {
          ribbon =
            typeof dayRibbonBuild === "function"
              ? dayRibbonBuild(cached.report, noteDate, {
                  localToday: today,
                  fetchedAt: cached.fetchedAt,
                })
              : null;
        } catch (error) {
          ribbon = null;
        }
        if (!ribbon || ribbon.present !== true) {
          ribbon = null;
        }
        try {
          decoded =
            ribbon && ribbon.daySpan
              ? gapSectionDecodeNotes(ribbon.daySpan)
              : null;
        } catch (error) {
          decoded = null;
        }
      }
      return {
        sections,
        headerNumber: Number.isInteger(first.headerNumber)
          ? first.headerNumber
          : null,
        rows,
        noteDate,
        today,
        ribbon,
        decoded,
        requestKey: cached && cached.key ? cached.key : null,
        fetchedAt: cached ? cached.fetchedAt : null,
      };
    } catch (error) {
      return null;
    }
  }

  createGapSectionPaintExtension() {
    try {
      if (
        !this.gapSectionPaintAvailable() ||
        !ViewPlugin ||
        typeof ViewPlugin.fromClass !== "function" ||
        !Prec ||
        typeof Prec.highest !== "function"
      ) {
        return null;
      }
      const plugin = this;
      const RowPaintPluginClass = class {
        constructor(view) {
          this.view = view;
          try {
            if (plugin.gapSectionPaintViews instanceof Set) {
              plugin.gapSectionPaintViews.add(this);
            }
          } catch (error) {
            // View tracking is best-effort.
          }
          try {
            this.decorations = plugin.buildGapSectionDecorations(view, {
              pluginState: this,
            });
            try { this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges); } catch (error) { this.visibleSpans = []; }
            try { this.syntaxTree = editorSyntaxTree(view, view.state); } catch (error) { this.syntaxTree = null; }
          } catch (error) {
            this.decorations = Decoration.none;
          }
        }

        update(update) {
          try {
            if (plugin.gapSectionPaintShouldRebuild(update, this)) {
              const view = update && update.view ? update.view : this.view;
              this.view = view;
              this.decorations = plugin.buildGapSectionDecorations(view, {
                pluginState: this,
              });
            }
          } catch (error) {
            // Keep the last valid decoration set.
          }
        }

        destroy() {
          try {
            if (
              plugin.gapSectionPaintViews instanceof Set &&
              this.view
            ) {
              plugin.gapSectionPaintViews.delete(this);
            }
          } catch (error) {
            // Teardown is best-effort.
          }
          try {
            plugin.gapSectionForgetLiveTailStale(this);
            this.view = null;
            plugin.gapSectionSyncLiveMinuteTicker();
          } catch (error) {
            // Ticker teardown is best-effort.
          }
        }
      };
      return Prec.highest(
        ViewPlugin.fromClass(RowPaintPluginClass, {
          decorations: (value) => value.decorations,
        }),
      );
    } catch (error) {
      return null;
    }
  }

  gapSectionPaintShouldRebuild(update, instance) {
    try {
      if (!update || typeof update !== "object") {
        return false;
      }
      if (update.docChanged || update.viewportChanged) {
        return true;
      }
      if (update.selectionSet && update.startState && update.state) {
        const rows = instance && instance.paintedRowLines instanceof Set
          ? instance.paintedRowLines
          : new Set();
        const caretLine = (state) => {
          try {
            const head = state && state.selection && state.selection.main
              ? state.selection.main.head
              : null;
            const doc = state && state.doc;
            return Number.isInteger(head) && doc && typeof doc.lineAt === "function"
              ? doc.lineAt(head).number
              : null;
          } catch (error) {
            return null;
          }
        };
        const beforeLine = caretLine(update.startState);
        const afterLine = caretLine(update.state);
        if (rows.has(beforeLine) || rows.has(afterLine)) return true;
      }
      const refresh = ensureSnoozeMarksRefresh();
      const transactions = update.transactions || [];
      for (const transaction of transactions) {
        const effects =
          transaction && transaction.effects !== undefined
            ? transaction.effects
            : null;
        const list = Array.isArray(effects)
          ? effects
          : effects
            ? [effects]
            : [];
        for (const effect of list) {
          if (
            effect === refresh ||
            (refresh &&
              effect &&
              typeof effect.is === "function" &&
              effect.is(refresh))
          ) {
            return true;
          }
        }
      }
      if (editorLivePreviewField && update.startState && update.state) {
        try {
          if (
            update.startState.field(editorLivePreviewField) !==
            update.state.field(editorLivePreviewField)
          ) {
            return true;
          }
        } catch (error) {
          // Field comparison is best-effort.
        }
      }
      if (editorInfoField && update.startState && update.state) {
        try {
          const before = update.startState.field(editorInfoField);
          const after = update.state.field(editorInfoField);
          const beforePath =
            before && before.file ? before.file.path : null;
          const afterPath =
            after && after.file ? after.file.path : null;
          if (beforePath !== afterPath) {
            return true;
          }
        } catch (error) {
          // Field comparison is best-effort.
        }
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  buildGapSectionDecorations(view, options = {}) {
    const pluginState = options && options.pluginState ? options.pluginState : null;
    const finish = (decorations) => {
      try {
        if (pluginState && typeof this.gapSectionAfterLivePreviewBuild === "function") {
          this.gapSectionAfterLivePreviewBuild(pluginState);
        }
      } catch (error) {
        // Freshness bookkeeping never breaks decoration paint.
      }
      return decorations;
    };
    try {
      if (pluginState) {
        pluginState.noteDate = "";
        pluginState.requestKey = null;
        pluginState.paintedRowLines = new Set();
        pluginState.rowsInViewport = false;
        pluginState.liveEdgePill = false;
        pluginState.liveTailStale = false;
      }
      if (
        !Decoration ||
        !RangeSetBuilder ||
        !view ||
        !view.state
      ) {
        return finish(Decoration.none);
      }
      let livePreview = false;
      try {
        livePreview = Boolean(
          view.state.field(editorLivePreviewField),
        );
      } catch (error) {
        livePreview = false;
      }
      if (!livePreview) {
        return finish(Decoration.none);
      }
      let sourcePath = "";
      try {
        const info = view.state.field(editorInfoField);
        sourcePath =
          info && info.file && typeof info.file.path === "string"
            ? info.file.path
            : "";
      } catch (error) {
        sourcePath = "";
      }
      if (!sourcePath || !PLAN_DAILY_PATH_RE.test(sourcePath)) {
        return finish(Decoration.none);
      }
      const doc = view.state.doc;
      if (!doc || typeof doc.toString !== "function") {
        return finish(Decoration.none);
      }
      let rawText = "";
      try { const facts = editorDocumentFacts(doc); rawText = facts ? facts.text() : doc.toString(); } catch (error) { rawText = doc.toString(); }
      const text = rawText.replace(/\r\n/g, "\n");
      const model = this.gapSectionClassify(sourcePath, text);
      if (!model || !Array.isArray(model.rows)) {
        return finish(Decoration.none);
      }
      if (pluginState) {
        pluginState.noteDate = model.noteDate || "";
        pluginState.requestKey = model.requestKey || null;
      }
      const segments =
        model.ribbon && Array.isArray(model.ribbon.segments)
          ? model.ribbon.segments
          : [];
      const builder = new RangeSetBuilder();
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      try {
        const rawAdd = builder.add.bind(builder);
        builder.add = (from, to, value) => {
          try { const range = editorDecorationRange(value, from, to); if (range && additions) additions.push(range); } catch (error) {}
          return rawAdd(from, to, value);
        };
      } catch (error) {}
      let ranges = Array.isArray(view.visibleRanges) ? view.visibleRanges : [];
      try { if (options && Array.isArray(options.lineNumbers) && options.lineNumbers.length > 0) ranges = editorLineSpansForNumbers(doc, options.lineNumbers); } catch (error) {}
      const inRange = (pos) => {
        if (!ranges.length) {
          return true;
        }
        for (const range of ranges) {
          try {
            if (pos >= range.from && pos <= range.to) {
              return true;
            }
          } catch (error) {
            continue;
          }
        }
        return false;
      };
      let caretLine = null;
      try {
        const head =
          view.state.selection &&
          view.state.selection.main
            ? view.state.selection.main.head
            : null;
        if (Number.isInteger(head)) {
          caretLine = doc.lineAt(head).number;
        }
      } catch (error) {
        caretLine = null;
      }
      const self = this;
      const sectionPaint = gapSectionPaintModel({
        rows: model.rows,
        ribbon: model.ribbon,
        decoded: model.decoded,
        nowMinute: this.gapSectionNowMinute(),
        fetchedAt: model.fetchedAt,
      });
      const paintByLine = sectionPaint.paints;
      if (pluginState) pluginState.liveTailStale = sectionPaint.liveTailStale;
      // Heading summary chip after the `## Gaps` header line, added
      // first: RangeSetBuilder requires ascending positions.
      try {
        const summary = sectionPaint.summary;
        if (summary && Number.isInteger(model.headerNumber)) {
          let headerLine = null;
          try {
            headerLine = doc.line(model.headerNumber);
          } catch (error) {
            headerLine = null;
          }
          if (headerLine && inRange(headerLine.from)) {
            const chip = buildGapSectionHeadingChipElement(
              typeof document !== "undefined" ? document : null,
              summary,
            );
            if (chip && typeof WidgetType === "function") {
              const key = "gap-heading|" + summary;
              const widget = new (class extends WidgetType {
                constructor() {
                  super();
                  this.key = key;
                }
                eq(other) {
                  return Boolean(other && other.key === this.key);
                }
                toDOM() {
                  return chip;
                }
                ignoreEvent() {
                  return true;
                }
              })();
              builder.add(
                headerLine.to,
                headerLine.to,
                Decoration.widget({ widget, side: 1 }),
              );
            }
          }
        }
      } catch (error) {
        // Heading summary is best-effort.
      }
      let lastRowLine = null;
      const ordered = Array.from(paintByLine.entries()).sort(
        (left, right) => left[0] - right[0],
      );
      for (const [lineNumber, paint] of ordered) {
        try {
          if (!paint || paint.tone === "none") {
            continue;
          }
          let line = null;
          try {
            line = doc.line(lineNumber);
          } catch (error) {
            line = null;
          }
          if (!line) {
            continue;
          }
          if (!inRange(line.from)) {
            continue;
          }
          if (pluginState) {
            pluginState.paintedRowLines.add(lineNumber);
            pluginState.rowsInViewport = true;
          }
          lastRowLine = line;
          try {
            builder.add(
              line.from,
              line.from,
              Decoration.line({
                class:
                  "bob-gap-row bob-gap-row--" + paint.tone,
              }),
            );
          } catch (error) {
            // Line paint is best-effort.
          }
          if (
            paint.pin &&
            caretLine !== lineNumber &&
            typeof WidgetType === "function"
          ) {
            try {
              const pinText = paint.pin;
              const widget = new (class extends WidgetType {
                constructor() {
                  super();
                  this.key = "gap-pin|" + pinText;
                }
                eq(other) {
                  return Boolean(other && other.key === this.key);
                }
                toDOM() {
                  return (
                    buildGapSectionPinElement(
                      typeof document !== "undefined"
                        ? document
                        : null,
                      pinText,
                    ) ||
                    (typeof document !== "undefined" && document
                      ? document.createElement("span")
                      : null)
                  );
                }
                ignoreEvent() {
                  return true;
                }
              })();
              const lineText = line.text || "";
              const match = /^-\s*(\*\*[^*]+\*\*)/.exec(lineText);
              if (match) {
                const boldStart =
                  line.from + match[0].indexOf("**");
                const boldEnd = boldStart + match[1].length;
                builder.add(
                  boldStart,
                  boldEnd,
                  Decoration.replace({ widget }),
                );
              }
            } catch (error) {
              // Pin paint is best-effort.
            }
          }
          const chipText = paint.pill || paint.label;
          if (chipText && typeof WidgetType === "function") {
            try {
              const tone = paint.tone;
              const chip = buildGapSectionPillElement(
                typeof document !== "undefined" ? document : null,
                { tone, text: chipText },
              );
              if (chip) {
                const key = [
                  "gap-pill",
                  tone,
                  chipText,
                  lineNumber,
                ].join("|");
                const widget = new (class extends WidgetType {
                  constructor() {
                    super();
                    this.key = key;
                  }
                  eq(other) {
                    return Boolean(other && other.key === this.key);
                  }
                  toDOM() {
                    return chip;
                  }
                  ignoreEvent() {
                    return true;
                  }
                })();
                builder.add(
                  line.to,
                  line.to,
                  Decoration.widget({ widget, side: 1 }),
                );
                if (pluginState && paint.liveEdge === true) {
                  pluginState.liveEdgePill = true;
                }
              }
            } catch (error) {
              // Pill paint is best-effort.
            }
          }
        } catch (error) {
          continue;
        }
      }
      // The StateField owns block ghost rows. Keep this viewport check for
      // freshness scheduling, but never provide a block decoration here:
      // CodeMirror rejects block decorations from a ViewPlugin.
      try {
        const ghosts = sectionPaint.ghosts;
        if (ghosts.length > 0) {
          let anchor = lastRowLine;
          if (!anchor && Number.isInteger(model.headerNumber)) {
            try {
              anchor = doc.line(model.headerNumber);
            } catch (error) {
              anchor = null;
            }
          }
          if (anchor && inRange(anchor.from)) {
            if (pluginState) pluginState.rowsInViewport = true;
          }
        }
      } catch (error) {
        // Ghost paint is best-effort.
      }
      return finish(builder.finish());
    } catch (error) {
      try {
        return finish(Decoration.none);
      } catch (inner) {
        return finish(null);
      }
    }
  }

  refreshGapSectionEditors() {
    try {
      const refresh = ensureSnoozeMarksRefresh();
      const workspace = this.app && this.app.workspace;
      if (
        !refresh ||
        !workspace ||
        typeof workspace.getLeavesOfType !== "function"
      ) {
        return;
      }
      let leaves = [];
      try {
        leaves = workspace.getLeavesOfType("markdown") || [];
      } catch (error) {
        leaves = [];
      }
      for (const leaf of leaves) {
        try {
          const leafPath =
            leaf && leaf.view && leaf.view.file &&
            typeof leaf.view.file.path === "string"
              ? leaf.view.file.path
              : "";
          if (!leafPath || !PLAN_DAILY_PATH_RE.test(leafPath)) {
            continue;
          }
          const cm =
            leaf && leaf.view && leaf.view.editor
              ? leaf.view.editor.cm
              : null;
          if (cm && typeof cm.dispatch === "function") {
            cm.dispatch({ effects: refresh.of(null) });
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh is best-effort.
    }
  }
}

function gapSectionCreateGhostStateField(plugin) {
  try {
    if (!StateField || typeof StateField.define !== "function") return null;
    if (!EditorView || !EditorView.decorations || typeof EditorView.decorations.from !== "function") return null;
    return StateField.define({
      create: (state) => gapSectionGhostDecorations(plugin, state),
      update: (current, transaction) => {
        try {
          if (transaction.docChanged) return gapSectionGhostDecorations(plugin, transaction.state);
          const refresh = ensureSnoozeMarksRefresh();
          for (const effect of transaction.effects || []) {
            if (effect === refresh || (refresh && effect && typeof effect.is === "function" && effect.is(refresh))) {
              return gapSectionGhostDecorations(plugin, transaction.state);
            }
          }
          for (const field of [editorLivePreviewField, editorInfoField]) {
            if (!field) continue;
            try {
              if (transaction.startState.field(field) !== transaction.state.field(field)) {
                return gapSectionGhostDecorations(plugin, transaction.state);
              }
            } catch (error) {
              // Obsidian fields may be absent during initial setup.
            }
          }
        } catch (error) {
          return gapSectionGhostDecorations(plugin, transaction && transaction.state);
        }
        return current;
      },
      provide: (field) => EditorView.decorations.from(field, (value) => value || Decoration.none),
    });
  } catch (error) {
    return null;
  }
}

function gapSectionGhostDecorations(plugin, state) {
  try {
    if (!Decoration || !RangeSetBuilder || typeof WidgetType !== "function" || !state || !state.doc) return Decoration && Decoration.none;
    if (!state.field(editorLivePreviewField)) return Decoration.none;
    const info = state.field(editorInfoField);
    const sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
    if (!sourcePath || !PLAN_DAILY_PATH_RE.test(sourcePath)) return Decoration.none;
    let text = "";
    try {
      const facts = editorDocumentFacts(state.doc);
      text = facts ? facts.text() : state.doc.toString();
    } catch (error) {
      text = state.doc.toString();
    }
    const model = plugin.gapSectionClassify(sourcePath, String(text || "").replace(/\r\n/g, "\n"));
    if (!model || !Array.isArray(model.rows)) return Decoration.none;
    const sectionPaint = gapSectionPaintModel({
      rows: model.rows,
      ribbon: model.ribbon,
      decoded: model.decoded,
      nowMinute: plugin.gapSectionNowMinute(),
      fetchedAt: model.fetchedAt,
    });
    if (!sectionPaint.ghosts.length) return Decoration.none;
    let anchor = null;
    const painted = Array.from(sectionPaint.paints.entries()).sort((left, right) => right[0] - left[0]);
    for (const [lineNumber, paint] of painted) {
      if (!paint || paint.tone === "none") continue;
      try {
        anchor = state.doc.line(lineNumber);
        break;
      } catch (error) {
        // A stale row line does not prevent later rows from anchoring.
      }
    }
    if (!anchor && Number.isInteger(model.headerNumber)) {
      try { anchor = state.doc.line(model.headerNumber); } catch (error) { anchor = null; }
    }
    if (!anchor) return Decoration.none;
    const date = model.noteDate || "";
    const ghostKey = sectionPaint.ghosts.map((ghost) => ghost.pin + ":" + ghost.minutes).join(",");
    const widget = new (class extends WidgetType {
      constructor() {
        super();
        this.key = "gap-ghosts|" + date + "|" + ghostKey;
      }
      eq(other) { return Boolean(other && other.key === this.key); }
      toDOM() {
        const host = typeof document !== "undefined" && document ? document.createElement("div") : null;
        if (!host) return null;
        host.setAttribute("class", "bob-gap-ghosts");
        for (const ghost of sectionPaint.ghosts) {
          try {
            const node = buildGapSectionGhostElement(document, ghost, ({ pin }) => plugin.gapSectionOpenGhost(date, pin));
            if (node && typeof host.appendChild === "function") host.appendChild(node);
          } catch (error) {
            continue;
          }
        }
        return host;
      }
      ignoreEvent() { return false; }
    })();
    const builder = new RangeSetBuilder();
    builder.add(anchor.to, anchor.to, Decoration.widget({ widget, side: 1, block: true }));
    return builder.finish();
  } catch (error) {
    return Decoration && Decoration.none;
  }
}
