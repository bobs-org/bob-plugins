// --- Task tag marks: Live Preview, rendered views, toggle -----------------
// `BobLedgerToolsTaskTagMarksMixin`, installed in
// `310-install-methods.js` before the priority-mark mixin. Mirrors
// `265-plugin-priority-marks.js` (setup, extension, toggle) but the
// model is trivial: every exact `#task` tag on a task line gets the
// same quiet hash glyph. Every method is synchronous and never
// throws.
class BobLedgerToolsTaskTagMarksMixin {
  setupTaskTagMarks() {
    try {
      if (typeof this.taskTagMarksEnabled !== "boolean") {
        this.taskTagMarksEnabled = true;
      }
      if (typeof this.inheritedTaskTypesEnabled !== "boolean") {
        this.inheritedTaskTypesEnabled = false;
      }
      if (!(this.taskTagIdentityCache instanceof Map)) {
        try {
          this.taskTagIdentityCache = new Map();
        } catch (error) {
          this.taskTagIdentityCache = null;
        }
      }
      this.applyMarkGateClass(
        "bob-task-tag-marks",
        this.taskTagMarksEnabled,
      );
      this.registerMarkGatePopoutSync(
        "bob-task-tag-marks",
        () => this.taskTagMarksEnabled,
      );
      try {
        if (typeof this.addCommand === "function") {
          this.addCommand({
            id: "toggle-task-tag-marks",
            name: "Toggle task tag marks",
            callback: () => this.toggleTaskTagMarks(),
          });
          this.addCommand({
            id: "toggle-inherited-task-types",
            name: "Toggle inherited task types",
            callback: () => this.toggleInheritedTaskTypes(),
          });
        }
      } catch (error) {
        // The toggle is best-effort.
      }
      try {
        this.taskTagWireIdentityRefresh();
      } catch (error) {
        // Catalog refresh is best-effort.
      }
      try {
        const extension = this.createTaskTagMarkExtension();
        if (
          extension &&
          typeof this.registerEditorExtension === "function"
        ) {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview marks are best-effort.
      }
      try {
        if (typeof this.registerMarkdownPostProcessor === "function") {
          this.registerMarkdownPostProcessor(
            (el, ctx) => this.renderTaskTagMarksIn(el, ctx),
            50,
          );
        }
      } catch (error) {
        // Rendered-view marks are best-effort.
      }
    } catch (error) {
      // Marks setup never throws.
    }
  }

  taskTagMarksAvailable() {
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
          TaskTagMarkWidget &&
          RefTaskMarkWidget &&
          ChecklistTaskMarkWidget &&
          PrjTaskMarkWidget &&
          ChapterTaskMarkWidget &&
          HideTagMarkWidget &&
          AgentTagMarkWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createTaskTagMarkExtension() {
    try {
      if (!this.taskTagMarksAvailable()) {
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
            this.decorations = plugin.buildTaskTagMarkDecorations(view);
            try { this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges); } catch (error) { this.visibleSpans = []; }
            try { this.syntaxTree = editorSyntaxTree(view, view.state); } catch (error) { this.syntaxTree = null; }
          } catch (error) {
            try {
              this.decorations = Decoration.none;
            } catch (inner) {
              this.decorations = null;
            }
          }
        }

        update(u) {
          try {
            if (plugin.taskTagMarkShouldRebuild(u)) {
              this.decorations = updateTaskMarkDecorations(plugin, this.decorations, u, this, "buildTaskTagMarkDecorations", { selectionSensitive: true, refresh: (typeof ensureTaskTagMarksRefresh === "function" ? ensureTaskTagMarksRefresh() : null), extraDirtyLines: agentTagDirtyLineNumbers });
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

  taskTagMarkShouldRebuild(u) {
    try {
      if (!u || typeof u !== "object") {
        return false;
      }
      if (u.docChanged || u.viewportChanged || u.selectionSet) {
        return true;
      }
      try {
        const refresh = ensureTaskTagMarksRefresh();
        const transactions = u.transactions || [];
        for (const transaction of transactions) {
          try {
            const effects =
              transaction && transaction.effects !== undefined
                ? transaction.effects
                : null;
            if (!effects) {
              continue;
            }
            const list = Array.isArray(effects) ? effects : [effects];
            for (const effect of list) {
              try {
                if (!effect) {
                  continue;
                }
                if (effect === refresh) {
                  return true;
                }
                if (
                  refresh &&
                  typeof effect.is === "function" &&
                  effect.is(refresh)
                ) {
                  return true;
                }
              } catch (error) {
                continue;
              }
            }
          } catch (error) {
            continue;
          }
        }
      } catch (error) {
        // Effect scan is best-effort.
      }
      try {
        if (editorLivePreviewField && u.startState && u.state) {
          let before = null;
          let after = null;
          try {
            before = u.startState.field(editorLivePreviewField);
          } catch (error) {
            before = null;
          }
          try {
            after = u.state.field(editorLivePreviewField);
          } catch (error) {
            after = null;
          }
          if (before !== after) {
            return true;
          }
        }
        if (editorInfoField && u.startState && u.state) {
          let beforePath = null;
          let afterPath = null;
          try {
            const beforeInfo = u.startState.field(editorInfoField);
            beforePath =
              beforeInfo && beforeInfo.file ? beforeInfo.file.path : null;
          } catch (error) {
            beforePath = null;
          }
          try {
            const afterInfo = u.state.field(editorInfoField);
            afterPath =
              afterInfo && afterInfo.file ? afterInfo.file.path : null;
          } catch (error) {
            afterPath = null;
          }
          if (beforePath !== afterPath) {
            return true;
          }
        }
      } catch (error) {
        // Field comparison is best-effort.
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  buildTaskTagMarkDecorations(view, options = {}) {
    try {
      if (!this.taskTagMarksEnabled) {
        return Decoration.none;
      }
      if (
        !Decoration ||
        !RangeSetBuilder ||
        !TaskTagMarkWidget ||
        !RefTaskMarkWidget ||
        !PrjTaskMarkWidget ||
        !ChapterTaskMarkWidget ||
        !HideTagMarkWidget
      ) {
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
      const updateToken = options && options.updateToken;
      const lineFacts = editorVisibleLineFacts(
        view,
        updateToken,
        options && Array.isArray(options.lineNumbers) ? options.lineNumbers : undefined,
      );
      if (!lineFacts) return Decoration.none;
      let selectionRanges = [];
      try {
        selectionRanges =
          (view.state.selection && view.state.selection.ranges) || [];
      } catch (error) {
        selectionRanges = [];
      }
      const builder = new RangeSetBuilder();
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      const doc = view.state.doc;
      if (!doc || typeof doc.lineAt !== "function") {
        return builder.finish();
      }
      const agentTagFor = agentRequestTagger(this);
      for (const line of lineFacts.lines) {
        try {
            try {
              if (line.text.indexOf("#task") !== -1) {
                const sources = taskTagMarkRanges(line.text);
                // An inline-code mention of #task cannot arm a plain checklist.
                const armed = line.text.includes(AGENT_TAG_TEXT) &&
                  sources.some((source) => isTaskTagIdentityRange(source) &&
                    !editorPositionExcludedBySyntax(view, updateToken, line.from + source.from + 1));
                let stageInfo = null;
                try {
                  if (
                    typeof checklistStageLabelForLine === "function" &&
                    typeof this.freshnessConfigSnapshot === "function"
                  ) {
                    const snapshot = this.freshnessConfigSnapshot();
                    const config = snapshot && snapshot.config ? snapshot.config : null;
                    stageInfo = checklistStageLabelForLine(line.text, config);
                  }
                } catch (error) {
                  stageInfo = null;
                }
                for (const source of sources) {
                  try {
                    if (
                      !source ||
                      typeof source.from !== "number" ||
                      typeof source.to !== "number"
                    ) {
                      continue;
                    }
                    let absFrom = line.from + source.from;
                    let absTo = line.from + source.to;
                    let stage = null;
                    try {
                      if (
                        stageInfo &&
                        (source.kind === "pre" || source.kind === "post") &&
                        stageInfo.kind === source.kind &&
                        stageInfo.taskFrom === source.from
                      ) {
                        stage = stageInfo.stage;
                        absTo = line.from + stageInfo.tagTo;
                      }
                    } catch (error) {
                      stage = null;
                    }
                    let revealed = false;
                    for (const selection of selectionRanges) {
                      try {
                        if (
                          selection &&
                          typeof selection.from === "number" &&
                          typeof selection.to === "number" &&
                          selection.from <= absTo &&
                          selection.to >= absFrom
                        ) {
                          revealed = true;
                          break;
                        }
                      } catch (error) {
                        continue;
                      }
                    }
                    if (revealed) {
                      continue;
                    }
                    let inCode = false;
                    try {
                      inCode = editorPositionExcludedBySyntax(view, updateToken, absFrom + 1);
                    } catch (error) {
                      inCode = false;
                    }
                    if (inCode || (source.kind === "agent" && !armed)) {
                      continue;
                    }
                    // A `ref` range spans the whole `#task #ref` pair,
                    // so one open-book decoration replaces both tags
                    // and one cursor touch reveals both.
                    const identity = isTaskTagIdentityRange(source)
                      ? this.taskTagIdentityForLine(line.text, filePath)
                      : null;
                    const inheritedEnabled =
                      this.inheritedTaskTypesEnabled === true;
                    const widget =
                      source && (source.kind === "pre" || source.kind === "post")
                        ? new ChecklistTaskMarkWidget(
                            source.kind,
                            identity,
                            inheritedEnabled,
                            stage,
                          )
                        : source && source.kind === "ref"
                          ? new RefTaskMarkWidget(identity, inheritedEnabled)
                          : source && source.kind === "prj"
                            ? new PrjTaskMarkWidget(identity, inheritedEnabled)
                            : source && source.kind === "chapter"
                              ? new ChapterTaskMarkWidget(identity, inheritedEnabled)
                              : source && source.kind === "hide"
                                ? new HideTagMarkWidget()
                                : source.kind === "agent"
                                  ? new AgentTagMarkWidget(agentTagFor(
                                    agentRequestsForDoc(doc).get(line.number - 1),
                                    this.agentWaitsForDoc(filePath, doc).get(line.number - 1),
                                  ), agentRequestsForDoc(doc).has(line.number - 1)
                                    ? this.agentCapsuleLines(filePath, line.text, { doc, line: line.number - 1 }) : "")
                                  : new TaskTagMarkWidget(identity, inheritedEnabled);
                    const decoration = Decoration.replace({
                      widget,
                    });
                    builder.add(absFrom, absTo, decoration);
                    const range = editorDecorationRange(decoration, absFrom, absTo);
                    if (range && additions) additions.push(range);
                  } catch (error) {
                    continue;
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
      try {
        return Decoration.none;
      } catch (inner) {
        return null;
      }
    }
  }

  taskTagMarkCandidateAnchors(el) {
    try {
      if (!el || typeof el !== "object") {
        return [];
      }
      try {
        if (typeof el.querySelectorAll === "function") {
          return Array.prototype.slice.call(
            el.querySelectorAll("a.tag"),
          );
        }
      } catch (error) {
        // Fall through to the manual walk.
      }
      const found = [];
      try {
        const stack = [el];
        let guard = 0;
        while (stack.length > 0 && guard < 10000) {
          guard += 1;
          const top = stack.pop();
          try {
            const children = (top && top.childNodes) || [];
            for (let index = children.length - 1; index >= 0; index -= 1) {
              const child = children[index];
              if (!child) {
                continue;
              }
              if (child.nodeType === 1) {
                try {
                  const tag = String(
                    child.tagName || child.nodeName || "",
                  ).toUpperCase();
                  if (tag === "CODE" || tag === "PRE") {
                    continue;
                  }
                  if (tag === "A") {
                    found.push(child);
                  }
                } catch (error) {
                  // Keep walking on per-node failure.
                }
                stack.push(child);
              }
            }
          } catch (error) {
            continue;
          }
        }
      } catch (error) {
        return [];
      }
      return found;
    } catch (error) {
      return [];
    }
  }

  // Annotate one eligible `#task` anchor: ref pairs take precedence,
  // then prj, then chapter, then canonical checklist runs, then the
  // ordinary hash. Returns true on success, false otherwise. Never throws.
  annotateTaskTagAnchor(anchor, identity, inheritedEnabled, ctx, container) {
    try {
      if (!anchor || typeof anchor !== "object") {
        return false;
      }
      const shownInherited = inheritedEnabled === true;
      let partner = null;
      try {
        partner = refTaskPairAnchor(anchor);
      } catch (error) {
        partner = null;
      }
      if (partner) {
        return annotateRefTaskMark(anchor, partner, identity, shownInherited);
      }
      let prjPartner = null;
      try {
        prjPartner = prjTaskPairAnchor(anchor);
      } catch (error) {
        prjPartner = null;
      }
      if (prjPartner) {
        return annotatePrjTaskMark(anchor, prjPartner, identity, shownInherited);
      }
      let chapterPartner = null;
      try {
        chapterPartner =
          typeof chapterTaskPairAnchor === "function"
            ? chapterTaskPairAnchor(anchor)
            : null;
      } catch (error) {
        chapterPartner = null;
      }
      if (chapterPartner) {
        return annotateChapterTaskMark(anchor, chapterPartner, identity, shownInherited);
      }
      const checklistRun = checklistTaskRunAnchors(anchor);
      if (checklistRun) {
        const ok = annotateChecklistTaskMark(
          anchor,
          checklistRun,
          identity,
          shownInherited,
        );
        if (!ok) {
          return false;
        }
        try {
          this.annotateChecklistStageLabel(anchor, checklistRun, ctx, container);
        } catch (error) {
          // A glyph without its label still renders.
        }
        return true;
      }
      return annotateTaskTagMark(anchor, identity, shownInherited);
    } catch (error) {
      return false;
    }
  }

  renderTaskTagMarksIn(el, ctx) {
    if (!el || !ctx) return;
    if (this.taskTagMarksEnabled) this.annotateTaskTagMarksIn(el, ctx);
    else this.annotateAgentSection(el, this.taskTagMarkCandidateAnchors(el), ctx);
  }

  annotateTaskTagMarksInDocument() {
    if (typeof document === "undefined" || !document) return 0;
    return this.annotateTaskTagMarksIn(document.body || document, null);
  }

  // A source-note task can be wrapped by Tasks after post-processing.
  // Its data-line survives, whereas a query result must stay CSS-only.
  agentTagMarkRow(anchor, root) {
    const token = anchor.textContent;
    if (token !== AGENT_TAG_TEXT && token !== TASK_TAG_MARK_TEXT) return null;
    const href = anchor.getAttribute("href");
    if (href && href !== token) return null;
    const previous = anchor.previousSibling;
    if (previous && previous.nodeType === 3 && !/\s$/.test(previous.nodeValue)) return null;
    for (let node = anchor.parentNode; node && node !== root; node = node.parentNode) {
      const tag = this.blockMarkReadingTag(node);
      if (tag === "PRE" || tag === "CODE") return null;
      if (tag !== "LI") continue;
      if (!this.blockMarkReadingHasClass(node, "task-list-item")) return null;
      if (this.blockMarkReadingHasClass(node, "plugin-tasks-list-item") &&
          this.blockMarkReadingAttr(node, "data-line") === null) return null;
      return this.blockMarkReadingRowSkipped(node, root) ? null : node;
    }
    return null;
  }

  // The request a rendered row makes, as `{ request, path, text }`, or null when
  // its source line is not certain. Only a post-processor's `ctx` can map a row,
  // so its answer is kept for a later toggle.
  agentTagReadingRequest(row, root, ctx) {
    if (!(this.agentTagRequests instanceof WeakMap)) this.agentTagRequests = new WeakMap();
    if (ctx && typeof ctx.getSectionInfo === "function") {
      let request = null;
      try {
        const info = ctx.getSectionInfo(row) || ctx.getSectionInfo(root);
        const { lines, requests } = agentRequestsForText(info.text);
        const at = this.taskAnatomyReadingSectionLine(row, info, lines);
        const found = at && requests.get(at.lineIndex);
        request = found ? {
          request: found, path: ctx.sourcePath, text: at.sourceLine, source: { contents: info.text, line: at.lineIndex },
        } : null;
      } catch (error) {
        request = null;
      }
      this.agentTagRequests.set(row, request);
    }
    return this.agentTagRequests.get(row) || null;
  }

  // Tasks replaces the original anchors asynchronously. Revisit only this
  // section after the replacement, never the entire document.
  annotateAgentSection(root, anchors, ctx) {
    try {
      if (!anchors.some((anchor) => anchor.textContent === AGENT_TAG_TEXT)) return 0;
      const marked = this.annotateAgentTagsIn(root, anchors, ctx);
      if (ctx && marked && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (root.isConnected) this.annotateAgentTagsIn(root, this.taskTagMarkCandidateAnchors(root), ctx);
        });
      }
      return marked;
    } catch (error) {
      // Detached or malformed sections keep their native tags.
      return 0;
    }
  }

  // Group by nearest list item. An agent tag may precede #task, and a
  // nested task must never arm a parent or an untracked checklist. While
  // marks are off this only records each row's request.
  annotateAgentTagsIn(root, anchors, ctx = null) {
    const tracked = new Set();
    const agents = [];
    for (const anchor of anchors) {
      const row = this.agentTagMarkRow(anchor, root);
      if (!row) continue;
      if (anchor.textContent === TASK_TAG_MARK_TEXT) tracked.add(row);
      else agents.push({ anchor, row });
    }
    const agentTagFor = agentRequestTagger(this);
    let count = 0;
    for (const { anchor, row } of agents) {
      if (!tracked.has(row)) continue;
      const { request, path, text, source } = this.agentTagReadingRequest(row, root, ctx) || {};
      if (this.taskTagMarksEnabled) {
        annotateAgentTagMark(anchor, agentTagFor(request, request && this.agentWaitsOf(path, { text })),
          request ? this.agentCapsuleLines(path, text, source) : "");
      }
      count++;
    }
    return count;
  }

  annotateTaskTagMarksIn(root, ctx) {
    let count = 0;
    const anchors = this.taskTagMarkCandidateAnchors(root);
    const inherited = this.inheritedTaskTypesEnabled === true;
    for (const anchor of anchors) {
      try {
        if (anchor.textContent === AGENT_TAG_TEXT) continue;
        if (taskTagMarkElementEligible(anchor, root)) {
          const identity = this.taskTagIdentityForRenderedAnchor(anchor, ctx);
          if (this.annotateTaskTagAnchor(anchor, identity, inherited, ctx, root)) count++;
        } else if (hideTagMarkElementEligible(anchor, root) && annotateHideTagMark(anchor)) {
          count++;
        }
      } catch (error) {
        // Ignore a malformed anchor without losing the rest of the section.
      }
    }
    return count + this.annotateAgentSection(root, anchors, ctx);
  }

  stripTaskTagMarksInDocument() {
    try {
      if (typeof document === "undefined" || !document) {
        return 0;
      }
      const root = document.body || document;
      if (!root) {
        return 0;
      }
      let candidates = [];
      let hidden = [];
      let stageLabels = [];
      try {
        if (root.querySelectorAll && typeof root.querySelectorAll === "function") {
          candidates = Array.prototype.slice.call(
            root.querySelectorAll("a.tag.bob-task-tag-mark"),
          );
          hidden = Array.prototype.slice.call(
            root.querySelectorAll("a.tag." + REF_TASK_HIDDEN_CLASS),
          );
          hidden = hidden.concat(
            Array.prototype.slice.call(
              root.querySelectorAll("a.tag." + CHECKLIST_TASK_HIDDEN_CLASS),
            ),
          );
          try {
            hidden = hidden.concat(
              Array.prototype.slice.call(
                root.querySelectorAll("a.tag." + PRJ_TASK_HIDDEN_CLASS),
              ),
            );
          } catch (inner) {
            // Project hidden partners are best-effort.
          }
          try {
            hidden = hidden.concat(
              Array.prototype.slice.call(
                root.querySelectorAll("a.tag." + CHAPTER_TASK_HIDDEN_CLASS),
              ),
            );
          } catch (inner) {
            // Chapter hidden partners are best-effort.
          }
          try {
            stageLabels = Array.prototype.slice.call(
              root.querySelectorAll("span." + CHECKLIST_STAGE_LABEL_CLASS),
            );
          } catch (inner) {
            stageLabels = [];
          }
        } else if (
          typeof document.querySelectorAll === "function" &&
          root === document.body
        ) {
          candidates = Array.prototype.slice.call(
            document.querySelectorAll("a.tag.bob-task-tag-mark"),
          );
          hidden = Array.prototype.slice.call(
            document.querySelectorAll("a.tag." + REF_TASK_HIDDEN_CLASS),
          );
          hidden = hidden.concat(
            Array.prototype.slice.call(
              document.querySelectorAll("a.tag." + CHECKLIST_TASK_HIDDEN_CLASS),
            ),
          );
          try {
            hidden = hidden.concat(
              Array.prototype.slice.call(
                document.querySelectorAll("a.tag." + PRJ_TASK_HIDDEN_CLASS),
              ),
            );
          } catch (inner) {
            // Project hidden partners are best-effort.
          }
          try {
            hidden = hidden.concat(
              Array.prototype.slice.call(
                document.querySelectorAll("a.tag." + CHAPTER_TASK_HIDDEN_CLASS),
              ),
            );
          } catch (inner) {
            // Chapter hidden partners are best-effort.
          }
          try {
            stageLabels = Array.prototype.slice.call(
              document.querySelectorAll("span." + CHECKLIST_STAGE_LABEL_CLASS),
            );
          } catch (inner) {
            stageLabels = [];
          }
        }
      } catch (error) {
        candidates = [];
        hidden = [];
        stageLabels = [];
      }
      if (candidates.length === 0 && hidden.length === 0 && stageLabels.length === 0) {
        try {
          const stack = [root];
          let guard = 0;
          while (stack.length > 0 && guard < 10000) {
            guard += 1;
            const top = stack.pop();
            try {
              const children = (top && top.childNodes) || [];
              for (let index = children.length - 1; index >= 0; index -= 1) {
                const child = children[index];
                if (!child || child.nodeType !== 1) {
                  continue;
                }
                try {
                  const classText =
                    typeof child.className === "string"
                      ? child.className
                      : typeof child.getAttribute === "function"
                        ? child.getAttribute("class") || ""
                        : "";
                  if (typeof classText === "string" && classText !== "") {
                    const parts = classText.split(/\s+/);
                    if (parts.indexOf("bob-task-tag-mark") !== -1) {
                      candidates.push(child);
                    } else if (
                      parts.indexOf(REF_TASK_HIDDEN_CLASS) !== -1 ||
                      parts.indexOf(CHECKLIST_TASK_HIDDEN_CLASS) !== -1 ||
                      parts.indexOf(PRJ_TASK_HIDDEN_CLASS) !== -1 ||
                      (typeof CHAPTER_TASK_HIDDEN_CLASS === "string" &&
                        parts.indexOf(CHAPTER_TASK_HIDDEN_CLASS) !== -1)
                    ) {
                      hidden.push(child);
                    } else if (
                      typeof CHECKLIST_STAGE_LABEL_CLASS === "string" &&
                      parts.indexOf(CHECKLIST_STAGE_LABEL_CLASS) !== -1
                    ) {
                      stageLabels.push(child);
                    }
                  }
                } catch (error) {
                  // Keep walking on per-node failure.
                }
                stack.push(child);
              }
            } catch (error) {
              continue;
            }
          }
        } catch (error) {
          // Best-effort walk only.
        }
      }
      let count = 0;
      for (const candidate of candidates) {
        try {
          if (stripTaskTagMark(candidate)) {
            count += 1;
          }
        } catch (error) {
          continue;
        }
      }
      // Ref, chapter, and checklist partner anchors stay in the DOM
      // and need their hidden class removed separately.
      for (const partner of hidden) {
        try {
          const strippedRef = stripRefTaskHidden(partner);
          const strippedChecklist = stripChecklistTaskHidden(partner);
          let strippedPrj = false;
          try {
            strippedPrj =
              typeof stripPrjTaskHidden === "function"
                ? stripPrjTaskHidden(partner)
                : false;
          } catch (error) {
            strippedPrj = false;
          }
          let strippedChapter = false;
          try {
            strippedChapter =
              typeof stripChapterTaskHidden === "function"
                ? stripChapterTaskHidden(partner)
                : false;
          } catch (error) {
            strippedChapter = false;
          }
          if (strippedRef || strippedChecklist || strippedPrj || strippedChapter) {
            count += 1;
          }
        } catch (error) {
          continue;
        }
      }
      for (const label of stageLabels) {
        try {
          const parent = label && label.parentNode;
          if (parent && typeof parent.removeChild === "function") {
            parent.removeChild(label);
            count += 1;
          } else if (label && typeof label.remove === "function") {
            label.remove();
            count += 1;
          } else if (parent && Array.isArray(parent.childNodes)) {
            const at = parent.childNodes.indexOf(label);
            if (at !== -1) {
              parent.childNodes.splice(at, 1);
              try {
                label.parentNode = null;
              } catch (error) {
                // Parent link clear is best-effort.
              }
              count += 1;
            }
          }
        } catch (error) {
          continue;
        }
      }
      return count;
    } catch (error) {
      return 0;
    }
  }

  toggleTaskTagMarks() {
    try {
      this.taskTagMarksEnabled = !this.taskTagMarksEnabled;
      const enabled = this.taskTagMarksEnabled;
      this.applyMarkGateClass("bob-task-tag-marks", enabled);
      this.taskReqRefreshRenderedRows(enabled);
      if (!enabled) this.taskReqRestoreCheckboxInputs();
      try {
        if (enabled) {
          this.annotateTaskTagMarksInDocument();
        } else {
          this.stripTaskTagMarksInDocument();
        }
      } catch (error) {
        // Document re-annotation is best-effort.
      }
      try {
        this.refreshTaskTagMarkEditors();
      } catch (error) {
        // Editor refresh is best-effort.
      }
      try {
        if (typeof this.refreshNoReplyPillsEditors === "function") {
          this.refreshNoReplyPillsEditors();
        }
      } catch (error) {
        // No-reply pill refresh is best-effort.
      }
      try {
        const workspace = this.app && this.app.workspace;
        if (workspace && typeof workspace.trigger === "function") {
          workspace.trigger(TODAY_RELOAD_EVENT);
        }
      } catch (error) {
        // Tasks re-render is best-effort.
      }
      try {
        new Notice(
          enabled ? "Task tag marks on" : "Task tag marks off",
        );
      } catch (error) {
        // Notice is best-effort.
      }
      return enabled;
    } catch (error) {
      return this.taskTagMarksEnabled;
    }
  }

  refreshTaskTagMarkEditors() {
    try {
      const refresh = ensureTaskTagMarksRefresh();
      const workspace = this.app && this.app.workspace;
      if (!workspace || typeof workspace.getLeavesOfType !== "function") {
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
          const cm =
            leaf && leaf.view && leaf.view.editor
              ? leaf.view.editor.cm
              : null;
          if (cm && typeof cm.dispatch === "function" && refresh) {
            cm.dispatch({ effects: refresh.of(null) });
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh never throws.
    }
  }
}
