// --- Ledger type-agreement marks: Live Preview -----------------------------
// `BobLedgerToolsLedgerTypeMarksMixin`. Prefixes disagreeing (and
// composite-agreeing) Task Links with `#TYPE` using explicit or inherited
// effective types from the cached
// `effectiveTypeFor` / `typeAgrees`. Never spawns bob per row. Stale
// cache yields no prefix rather than a confidently wrong type.
class BobLedgerToolsLedgerTypeMarksMixin {
  setupLedgerTypeMarks() {
    try {
      if (typeof this.ledgerTypeMarksEnabled !== "boolean") {
        this.ledgerTypeMarksEnabled = true;
      }
      if (!(this.ledgerTypeLineCache instanceof Map)) {
        try {
          this.ledgerTypeLineCache = new Map();
        } catch (error) {
          this.ledgerTypeLineCache = null;
        }
      }
      try {
        const extension = this.createLedgerTypeMarkExtension();
        if (extension && typeof this.registerEditorExtension === "function") {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview marks are best-effort.
      }
    } catch (error) {
      // Setup never throws.
    }
  }

  ledgerTypeMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin &&
          Decoration &&
          WidgetType &&
          StateEffect &&
          typeof StateEffect.define === "function" &&
          RangeSetBuilder &&
          editorInfoField &&
          editorLivePreviewField &&
          LedgerTypeMarkWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createLedgerTypeMarkExtension() {
    try {
      if (!this.ledgerTypeMarksAvailable()) {
        return null;
      }
      if (
        !ViewPlugin ||
        typeof ViewPlugin.fromClass !== "function" ||
        typeof Prec.highest !== "function"
      ) {
        return null;
      }
      const plugin = this;
      const MarkPluginClass = class {
        constructor(view) {
          try {
            this.decorations = plugin.buildLedgerTypeMarkDecorations(view);
          } catch (error) {
            try {
              this.decorations = Decoration.none;
            } catch (inner) {
              this.decorations = null;
            }
          }
          this.visibleSpans = typeof editorVisibleLineSpans === "function"
            ? editorVisibleLineSpans(view.state.doc, view.visibleRanges)
            : [];
        }

        update(u) {
          try {
            // Selection movement never changes ledger-type output: the marks
            // are selection independent, so pure cursor updates keep the set.
            if (u && u.docChanged) plugin.ledgerTypeMarkCarryLinks(u);
            if (
              u &&
              (u.docChanged || u.viewportChanged ||
                plugin.ledgerTypeMarkNeedsFullRender(u))
            ) {
              this.decorations = updateDailyContextDecorations(plugin, this.decorations, u, this, {
                build: (view, options) => plugin.buildLedgerTypeMarkDecorations(view, options),
                selectionSensitive: false,
              });
            }
          } catch (error) {
            // Keep previous decorations on failure.
          }
        }
      };
      return Prec.highest(
        ViewPlugin.fromClass(MarkPluginClass, {
          decorations: (value) => value.decorations,
        }),
      );
    } catch (error) {
      return null;
    }
  }

  ledgerTypeLineTextFor(target, blockId, dailyPath, liveDocSource) {
    try {
      const resolved =
        typeof this.progressMarkResolveTarget === "function"
          ? this.progressMarkResolveTarget(target, dailyPath)
          : null;
      if (!resolved) {
        return null;
      }
      const id = String(blockId || "");
      if (!id) {
        return null;
      }
      const cacheKey = resolved + "#^" + id;
      if (
        this.ledgerTypeLineCache &&
        typeof this.ledgerTypeLineCache.get === "function" &&
        this.ledgerTypeLineCache.has(cacheKey)
      ) {
        return this.ledgerTypeLineCache.get(cacheKey);
      }
      const findLine = (text) => {
        if (typeof text !== "string" || text === "") {
          return null;
        }
        const escaped = progressMarkEscapeBlockId(id);
        const pattern = new RegExp(
          "(?:^|\\s)\\^" + escaped + "(?:\\s|$)",
        );
        const lines = text.replace(/\r\n/g, "\n").split("\n");
        for (const line of lines) {
          if (pattern.test(String(line || ""))) {
            return String(line);
          }
        }
        return null;
      };
      let lineText = null;
      try {
        if (
          typeof sameVaultPath === "function" &&
          sameVaultPath(resolved, dailyPath)
        ) {
          if (typeof liveDocSource === "string" && liveDocSource !== "") {
            lineText = findLine(liveDocSource);
          } else if (liveDocSource && Array.isArray(liveDocSource.lines)) {
            const count = Number.isInteger(liveDocSource.count) ? liveDocSource.count : liveDocSource.lines.length;
            const escaped = progressMarkEscapeBlockId(id);
            const pattern = new RegExp("(?:^|\\s)\\^" + escaped + "(?:\\s|$)");
            for (let index = 0; index < count; index += 1) {
              const line = liveDocSource.lines[index];
              if (pattern.test(String(line || ""))) {
                lineText = String(line);
                break;
              }
            }
          }
        }
      } catch (error) {
        lineText = null;
      }
      if (!lineText) {
        try {
          const workspace = this.app && this.app.workspace;
          const leaves =
            workspace && typeof workspace.getLeavesOfType === "function"
              ? workspace.getLeavesOfType("markdown") || []
              : [];
          for (const leaf of leaves) {
            try {
              const view = leaf && leaf.view;
              const filePath = view && view.file && view.file.path;
              const editor = view && view.editor;
              if (
                !editor ||
                typeof editor.getValue !== "function" ||
                typeof filePath !== "string" ||
                (typeof sameVaultPath === "function" &&
                  !sameVaultPath(filePath, resolved))
              ) {
                continue;
              }
              lineText = findLine(editor.getValue());
              if (lineText) {
                break;
              }
            } catch (error) {
              continue;
            }
          }
        } catch (error) {
          lineText = null;
        }
      }
      try {
        if (
          lineText &&
          this.ledgerTypeLineCache &&
          typeof this.ledgerTypeLineCache.set === "function"
        ) {
          this.ledgerTypeLineCache.set(cacheKey, lineText);
        }
      } catch (error) {
        // Cache writes are best-effort.
      }
      return lineText;
    } catch (error) {
      return null;
    }
  }

  ledgerTypeMarkNeedsFullRender(update) {
    try {
      if (typeof dailyContextNeedsFullRender === "function" &&
          dailyContextNeedsFullRender(update, null)) {
        return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  ledgerTypeMarkCachedLinks(doc) {
    try {
      const docState = typeof dailyContextDocState === "function" ? dailyContextDocState(doc) : null;
      if (!docState) return [];
      const store = typeof dailyContextStore === "function" ? dailyContextStore(doc) : null;
      const cached = store ? store.ledgerLinks : null;
      if (cached && cached.doc === doc) return cached.links;
      const content = docState.text;
      const links = ledgerTypeMarkLinks(content).map((link) => {
        const offset = docState.starts[link.line] + link.ch;
        return Object.freeze({ ...link, offset });
      });
      const section = typeof planSectionRange === "function"
        ? planSectionRange(content.split("\n"))
        : null;
      if (store) store.ledgerLinks = { doc, links, section };
      return links;
    } catch (error) {
      return [];
    }
  }

  ledgerTypeMarkCarryLinks(update) {
    try {
      const oldDoc = update && update.startState && update.startState.doc;
      const doc = update && update.state && update.state.doc;
      const changes = update && update.changes;
      if (!oldDoc || !doc || oldDoc === doc || !changes || typeof changes.iterChangedRanges !== "function") return false;
      const oldStore = typeof dailyContextStore === "function" ? dailyContextStore(oldDoc) : null;
      const cached = oldStore && oldStore.ledgerLinks;
      if (!cached || cached.doc !== oldDoc || !Array.isArray(cached.links)) return false;
      let safe = true;
      let changed = false;
      const lineAt = (source, position) => {
        try {
          return typeof source.lineAt === "function" ? source.lineAt(position) : null;
        } catch (error) {
          return null;
        }
      };
      const isStructuralLine = (line, lineIndex) => {
        const text = line && typeof line.text === "string" ? line.text : "";
        const inSection = cached.section && lineIndex >= cached.section.start && lineIndex <= cached.section.end;
        return (inSection && !text.trim()) ||
          /^#{1,6}\s/.test(text) ||
          /^\s{0,3}(?:`{3,}|~{3,})/.test(text) ||
          /^---\s*$/.test(text) ||
          (inSection && typeof planParseEntry === "function" && Boolean(planParseEntry(text))) ||
          (inSection && typeof todayWikilinkTokens === "function" && todayWikilinkTokens(text).length > 0);
      };
      changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        changed = true;
        if (!safe) return;
        if (typeof oldDoc.sliceString !== "function" || typeof doc.sliceString !== "function") {
          safe = false;
          return;
        }
        const removed = oldDoc.sliceString(fromA, toA);
        const inserted = doc.sliceString(fromB, toB);
        if (/[\r\n]/.test(removed) || /[\r\n]/.test(inserted)) {
          safe = false;
          return;
        }
        const before = lineAt(oldDoc, fromA);
        const after = lineAt(doc, fromB);
        if (!before || !after || before.number !== after.number) {
          safe = false;
          return;
        }
        if (isStructuralLine(before, before.number - 1) || isStructuralLine(after, after.number - 1)) {
          safe = false;
          return;
        }
        const inSection = cached.section && before.number - 1 >= cached.section.start && before.number - 1 <= cached.section.end;
        if (inSection && typeof todayIsSubBulletLine === "function" &&
            todayIsSubBulletLine(before.text) !== todayIsSubBulletLine(after.text)) {
          safe = false;
        }
      });
      if (!safe || !changed || typeof changes.mapPos !== "function" || typeof doc.lineAt !== "function") return false;
      const links = cached.links.map((link) => {
        const offset = changes.mapPos(link.offset, -1);
        const line = doc.lineAt(offset);
        if (!line || !Number.isInteger(line.number)) throw new Error("cannot map ledger link");
        return Object.freeze({ ...link, line: line.number - 1, ch: offset - line.from, offset });
      });
      const store = typeof dailyContextStore === "function" ? dailyContextStore(doc) : null;
      if (!store) return false;
      store.ledgerLinks = { doc, links, section: cached.section };
      return true;
    } catch (error) {
      return false;
    }
  }

  buildLedgerTypeMarkDecorations(view, options = {}) {
    try {
      if (!this.ledgerTypeMarksEnabled) {
        return Decoration.none;
      }
      if (!Decoration || !RangeSetBuilder || !LedgerTypeMarkWidget) {
        return Decoration.none;
      }
      if (!editorInfoField || !editorLivePreviewField) {
        return Decoration.none;
      }
      let live = null;
      try {
        live = view.state.field(editorLivePreviewField);
      } catch (error) {
        return Decoration.none;
      }
      if (!live) {
        return Decoration.none;
      }
      let info = null;
      try {
        info = view.state.field(editorInfoField);
      } catch (error) {
        return Decoration.none;
      }
      const filePath =
        info && info.file && typeof info.file.path === "string"
          ? info.file.path
          : null;
      if (!filePath) {
        return Decoration.none;
      }
      const doc = view.state.doc;
      if (!doc || typeof doc.toString !== "function") {
        return Decoration.none;
      }
      const docState = typeof dailyContextDocState === "function" ? dailyContextDocState(doc) : null;
      const dailyPath =
        typeof this.pomodoroThemeTodayPath === "function"
          ? this.pomodoroThemeTodayPath()
          : filePath;
      const links = this.ledgerTypeMarkCachedLinks(doc);
      if (!links.length) {
        return Decoration.none;
      }
      const wanted = typeof dailyContextWantedIndexes === "function"
        ? dailyContextWantedIndexes(view, doc, options)
        : null;
      const sources =
        typeof this.taskTypeSources === "function"
          ? this.taskTypeSources()
          : { vocab: null, exempt: ["PLAN"], inventory: [] };
      const builder = new RangeSetBuilder();
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      const ranges = (view && view.visibleRanges) || [];
      for (const link of links) {
        try {
          if (!link || typeof link.blockId !== "string") {
            continue;
          }
          if (wanted && !wanted.has(link.line)) {
            continue;
          }
          const lineText = this.ledgerTypeLineTextFor(
            link.target,
            link.blockId,
            dailyPath,
            docState || String(doc.toString()),
          );
          if (!lineText) {
            continue;
          }
          const identity = this.taskTagIdentityForLine
            ? this.taskTagIdentityForLine(lineText, link.target || filePath)
            : null;
          const typeName =
            identity && typeof identity.type === "string" ? identity.type : "";
          const typeKey =
            identity && typeof identity.key === "string" ? identity.key : null;
          if (!typeName) {
            continue;
          }
          const kind = ledgerTypeMarkKind(
            typeKey || typeName,
            link.entryName,
            sources,
            this.questionTaskIsOfType(link.target || filePath, lineText, typeKey || typeName),
          );
          if (!kind) {
            continue;
          }
          let from = -1;
          if (docState && Number.isInteger(link.line) && link.line >= 0 && link.line < docState.count) {
            from = docState.starts[link.line];
          } else {
            let line = null;
            try {
              line = doc.line(link.line + 1);
            } catch (error) {
              continue;
            }
            if (!line || typeof line.from !== "number") {
              continue;
            }
            from = line.from;
          }
          const pos = from + link.ch;
          let visible = wanted !== null;
          for (const range of ranges) {
            try {
              if (
                range &&
                typeof range.from === "number" &&
                typeof range.to === "number" &&
                pos >= range.from &&
                pos <= range.to
              ) {
                visible = true;
                break;
              }
            } catch (error) {
              continue;
            }
          }
          if (!visible) {
            continue;
          }
          const widget = Decoration.widget({
            widget: new LedgerTypeMarkWidget({
              type: typeName,
              hue: identity.hue || null,
              kind,
              entryName: link.entryName,
            }),
            side: -2,
          });
          builder.add(pos, pos, widget);
          if (additions && typeof dailyContextEmit === "function") {
            dailyContextEmit(null, additions, pos, pos, widget);
          }
        } catch (error) {
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try {
        return Decoration.none;
      } catch (inner) {
        return null;
      }
    }
  }

  refreshLedgerTypeMarkEditors() {
    try {
      if (this.ledgerTypeLineCache && typeof this.ledgerTypeLineCache.clear === "function") {
        this.ledgerTypeLineCache.clear();
      }
      this.refreshTaskTagMarkEditors();
    } catch (error) {
      // Refresh never throws.
    }
  }
}
