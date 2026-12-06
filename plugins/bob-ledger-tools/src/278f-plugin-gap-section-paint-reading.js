// Gap section paint in Reading view (gap-notes phase `obsidian_section`).
// Exact source mapping or neutral; never title-matches, never writes.
// Split from `278e-plugin-gap-section-paint.js` to keep each fragment at
// or below 1000 lines. Contract: bob-cli `docs/gap-notes.md`.

class BobLedgerToolsGapSectionPaintReadingMixin {
  setupGapSectionPaintReading() {
    try {
      if (!(this.gapSectionPaintReadingViews instanceof Map)) {
        try {
          this.gapSectionPaintReadingViews = new Map();
        } catch (error) {
          this.gapSectionPaintReadingViews = null;
        }
      }
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor(
          (el, ctx) => this.renderGapSectionPaintIn(el, ctx),
          57,
        );
      }
    } catch (error) {
      // Reading-view wiring never blocks plugin startup.
    }
  }

  gapSectionReadingTag(node) {
    try {
      return String(
        (node && (node.tagName || node.nodeName)) || "",
      ).toUpperCase();
    } catch (error) {
      return "";
    }
  }

  gapSectionPaintSourceText(sourcePath) {
    try {
      if (typeof this.taskThemeSourceTextFor === "function") {
        const text = this.taskThemeSourceTextFor(sourcePath);
        if (typeof text === "string" && text !== "") {
          return text;
        }
      }
    } catch (error) {
      // Fall through to the fill request.
    }
    try {
      if (
        typeof this.taskThemeRequestSourceText === "function"
      ) {
        this.taskThemeRequestSourceText(sourcePath);
      }
    } catch (error) {
      // Best-effort.
    }
    return null;
  }

  gapSectionReadingLines(record) {
    try {
      const sourcePath = String(
        (record && record.sourcePath) || "",
      );
      if (!sourcePath) {
        return null;
      }
      const ctx = record && record.ctx;
      try {
        if (
          ctx &&
          typeof ctx.getSectionInfo === "function" &&
          record.el
        ) {
          const info = ctx.getSectionInfo(record.el);
          if (
            info &&
            typeof info.text === "string" &&
            info.text !== ""
          ) {
            const lines = info.text
              .replace(/\r\n/g, "\n")
              .split("\n");
            if (gapNotesParseAllSections(info.text)) {
              return lines;
            }
          }
        }
      } catch (error) {
        // Fall through to the source-text cache.
      }
      const cached = this.gapSectionPaintSourceText(sourcePath);
      if (typeof cached === "string" && cached !== "") {
        if (gapNotesParseAllSections(cached)) {
          return cached.replace(/\r\n/g, "\n").split("\n");
        }
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  gapSectionOwnedChips(node) {
    try {
      if (!node || typeof node.querySelectorAll !== "function") {
        return [];
      }
      const found = node.querySelectorAll(
        ".bob-gap-pill, .bob-gap-heading-chip, .bob-gap-ghosts",
      );
      const out = [];
      for (const child of found || []) {
        try {
          let owner = child;
          let guard = 0;
          while (owner && guard++ < 50) {
            const tag = String(
              (owner && (owner.tagName || owner.nodeName)) || "",
            ).toUpperCase();
            if (tag === "LI" || tag === "H2") {
              break;
            }
            owner = owner.parentNode || null;
          }
          if (owner === node || child === node) {
            out.push(child);
          }
        } catch (error) {
          continue;
        }
      }
      return out;
    } catch (error) {
      return [];
    }
  }

  gapSectionRemoveNode(node) {
    try {
      if (
        node &&
        node.parentNode &&
        typeof node.parentNode.removeChild === "function"
      ) {
        node.parentNode.removeChild(node);
      }
    } catch (error) {
      // Best-effort.
    }
  }

  gapSectionApplyRowClass(li, tone) {
    try {
      if (!li) {
        return;
      }
      const names = [
        "bob-gap-row",
        "bob-gap-row--noted",
        "bob-gap-row--covered",
        "bob-gap-row--outside",
        "bob-gap-row--muted",
        "bob-gap-row--needs-note",
        "bob-gap-row--stale",
        "bob-gap-row--plain",
      ];
      if (li.classList && typeof li.classList.remove === "function") {
        for (const name of names) {
          try {
            li.classList.remove(name);
          } catch (error) {
            // Best-effort.
          }
        }
        if (tone && tone !== "none") {
          try {
            li.classList.add("bob-gap-row");
            li.classList.add("bob-gap-row--" + tone);
          } catch (error) {
            // Best-effort.
          }
        }
        return;
      }
      const current =
        typeof li.getAttribute === "function"
          ? li.getAttribute("class") || ""
          : typeof li.className === "string"
            ? li.className
            : "";
      const kept = String(current)
        .split(/\s+/)
        .filter((part) => part && names.indexOf(part) === -1);
      if (tone && tone !== "none") {
        kept.push("bob-gap-row");
        kept.push("bob-gap-row--" + tone);
      }
      const next = kept.join(" ").trim();
      if (typeof li.setAttribute === "function") {
        li.setAttribute("class", next);
      } else {
        li.className = next;
      }
    } catch (error) {
      // Class paint is best-effort.
    }
  }

  gapSectionRestorePin(li) {
    try {
      if (!li || typeof li.querySelector !== "function") {
        return;
      }
      const strong = li.querySelector("strong.bob-gap-pin");
      if (!strong) {
        return;
      }
      let source = null;
      try {
        source =
          typeof strong.getAttribute === "function"
            ? strong.getAttribute("data-bob-gap-pin-source")
            : null;
      } catch (error) {
        source = null;
      }
      if (typeof source === "string" && source !== "") {
        try {
          strong.textContent = source;
        } catch (error) {
          // Best-effort.
        }
      }
      try {
        if (typeof strong.removeAttribute === "function") {
          strong.removeAttribute("data-bob-gap-pin-source");
        }
      } catch (error) {
        // Best-effort.
      }
      try {
        if (strong.classList && typeof strong.classList.remove === "function") {
          strong.classList.remove("bob-gap-pin");
        }
      } catch (error) {
        // Best-effort.
      }
    } catch (error) {
      // Best-effort.
    }
  }

  renderGapSectionPaintIn(el, ctx) {
    try {
      if (!el || !ctx) {
        return;
      }
      if (!(this.gapSectionPaintReadingViews instanceof Map)) {
        try {
          this.gapSectionPaintReadingViews = new Map();
        } catch (error) {
          return;
        }
      }
      const sourcePath =
        ctx && typeof ctx.sourcePath === "string"
          ? ctx.sourcePath
          : "";
      const record = { el, ctx, sourcePath };
      try {
        const previous = this.gapSectionPaintReadingViews.get(el);
        if (previous) this.gapSectionForgetLiveTailStale(previous);
      } catch (error) {
        // Replaced render records are best-effort.
      }
      this.gapSectionPaintReadingViews.set(el, record);
      this.sweepGapSectionReadingView(record);
      try {
        if (typeof this.scheduleSnoozeMarksRefresh === "function") {
          this.scheduleSnoozeMarksRefresh();
        }
      } catch (error) {
        // A follow-up sweep covers late source fills.
      }
      if (typeof ctx.addChild === "function") {
        let child = null;
        try {
          if (typeof MarkdownRenderChild === "function") {
            child = new MarkdownRenderChild(el);
            const views = this.gapSectionPaintReadingViews;
            child.onunload = () => {
              if (views) {
                try { this.gapSectionForgetLiveTailStale(record); } catch (error) {}
                views.delete(el);
              }
            };
          }
        } catch (error) {
          child = null;
        }
        if (!child) {
          const views = this.gapSectionPaintReadingViews;
          child = {
            unload: () => {
              if (views) {
                try { this.gapSectionForgetLiveTailStale(record); } catch (error) {}
                views.delete(el);
              }
            },
          };
        }
        try {
          ctx.addChild(child);
        } catch (error) {
          // Older hosts may reject processor children.
        }
      }
    } catch (error) {
      // Reading-view marks never throw.
    }
  }

  gapSectionPreviewRecords() {
    const records = [];
    try {
      const workspace = this.app && this.app.workspace;
      if (
        !workspace ||
        typeof workspace.getLeavesOfType !== "function"
      ) {
        return records;
      }
      const leaves = workspace.getLeavesOfType("markdown") || [];
      for (const leaf of leaves) {
        try {
          const view = leaf && leaf.view ? leaf.view : null;
          const sourcePath =
            view && view.file && typeof view.file.path === "string"
              ? view.file.path
              : "";
          if (!sourcePath) {
            continue;
          }
          const container =
            (view.previewMode && view.previewMode.containerEl) ||
            view.contentEl ||
            view.containerEl ||
            null;
          if (
            !container ||
            typeof container.querySelector !== "function"
          ) {
            continue;
          }
          const root =
            container.querySelector(
              ".markdown-preview-view, .markdown-reading-view",
            ) || container;
          if (root) {
            records.push({
              el: root,
              ctx: { sourcePath },
              sourcePath,
            });
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      return records;
    }
    return records;
  }

  refreshGapSectionReadingViews() {
    let refreshed = false;
    try {
      if (this.gapSectionPaintReadingViews instanceof Map) {
        for (const [el, record] of Array.from(
          this.gapSectionPaintReadingViews.entries(),
        )) {
          try {
            if (!el) {
              this.gapSectionPaintReadingViews.delete(el);
              continue;
            }
            this.sweepGapSectionReadingView(record);
            refreshed = true;
          } catch (error) {
            continue;
          }
        }
      }
      for (const record of this.gapSectionPreviewRecords()) {
        try {
          this.sweepGapSectionReadingView(record);
          refreshed = true;
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Best-effort.
    }
    return refreshed;
  }

  gapSectionReadingHeadings(scope) {
    const headings = [];
    try {
      const all =
        scope && typeof scope.querySelectorAll === "function"
          ? Array.from(scope.querySelectorAll("h2"))
          : [];
      for (const heading of all) {
        try {
          const label = String(
            (heading && heading.textContent) || "",
          ).trim();
          const data =
            heading && typeof heading.getAttribute === "function"
              ? String(heading.getAttribute("data-heading") || "").trim()
              : "";
          if (
            label === "Gaps" ||
            label.startsWith("Gaps \u00b7") ||
            label.startsWith("Gaps ") ||
            data === "Gaps" ||
            data.startsWith("Gaps")
          ) {
            headings.push(heading);
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Best-effort.
    }
    return headings;
  }

  gapSectionReadingItems(scope, heading) {
    const items = [];
    try {
      const takeList = (list) => {
        const children = list.children || list.childNodes || [];
        for (const child of Array.from(children)) {
          try {
            if (this.gapSectionReadingTag(child) === "LI") {
              items.push(child);
            }
          } catch (error) {
            continue;
          }
        }
      };
      let started = false;
      let guard = 0;
      const walkOrder = (node, depth) => {
        if (!node || depth > 12 || guard++ > 2000) {
          return true;
        }
        const children = node.children || node.childNodes || [];
        for (const child of Array.from(children)) {
          if (!started) {
            if (child === heading) {
              started = true;
              continue;
            }
            if (
              child.contains &&
              typeof child.contains === "function" &&
              child.contains(heading)
            ) {
              if (walkOrder(child, depth + 1) === false) {
                return false;
              }
              continue;
            }
            continue;
          }
          const tag = this.gapSectionReadingTag(child);
          if (tag === "H1" || tag === "H2") {
            return false;
          }
          if (tag === "UL" || tag === "OL") {
            takeList(child);
            continue;
          }
          if (tag === "LI") {
            continue;
          }
          if (child.children && child.children.length) {
            if (walkOrder(child, depth + 1) === false) {
              return false;
            }
          }
        }
        return true;
      };
      walkOrder(scope, 0);
    } catch (error) {
      // Item scan is best-effort.
    }
    return items;
  }

  sweepGapSectionReadingView(record) {
    try {
      if (record) {
        record.noteDate = "";
        record.requestKey = null;
        record.paintedRowLines = new Set();
        record.rowsInViewport = false;
        record.liveEdgePill = false;
        record.liveTailStale = false;
      }
      const root = record && record.el;
      const sourcePath = String(
        (record && record.sourcePath) || "",
      );
      if (!root || !sourcePath) {
        return false;
      }
      let scope = root;
      try {
        const view =
          root && typeof root.closest === "function"
            ? root.closest(
                ".markdown-preview-view, .markdown-reading-view",
              )
            : null;
        if (view) {
          scope = view;
        }
      } catch (error) {
        // Fall back to the postprocessor container.
      }
      const teardown = () => {
        try {
          const chips =
            typeof scope.querySelectorAll === "function"
              ? Array.from(
                  scope.querySelectorAll(
                    ".bob-gap-pill, .bob-gap-heading-chip, .bob-gap-ghosts",
                  ),
                )
              : [];
          for (const node of chips) {
            this.gapSectionRemoveNode(node);
          }
          const rows =
            typeof scope.querySelectorAll === "function"
              ? Array.from(scope.querySelectorAll("li.bob-gap-row"))
              : [];
          for (const li of rows) {
            this.gapSectionApplyRowClass(li, "none");
            this.gapSectionRestorePin(li);
          }
        } catch (error) {
          // Best-effort.
        }
        try {
          if (typeof this.gapSectionAfterReadingBuild === "function") {
            this.gapSectionAfterReadingBuild(record);
          }
        } catch (error) {
          // Ticker teardown is best-effort.
        }
        return true;
      };
      if (!PLAN_DAILY_PATH_RE.test(sourcePath)) {
        return teardown();
      }
      const lines = this.gapSectionReadingLines(record);
      if (!lines) {
        return teardown();
      }
      const text = lines.join("\n");
      let sections = null;
      try {
        sections =
          typeof gapNotesParseAllSections === "function"
            ? gapNotesParseAllSections(text)
            : null;
      } catch (error) {
        sections = null;
      }
      if (!Array.isArray(sections) || sections.length === 0) {
        return teardown();
      }
      const headings = this.gapSectionReadingHeadings(scope);
      if (headings.length === 0) {
        return teardown();
      }
      const doc =
        root.ownerDocument ||
        (typeof document !== "undefined" ? document : null);
      let noteDate = "";
      try {
        noteDate =
          typeof snoozedNoteDateFromDailyPath === "function"
            ? snoozedNoteDateFromDailyPath(sourcePath) || ""
            : "";
      } catch (error) {
        noteDate = "";
      }
      if (record) record.noteDate = noteDate;
      let today = "";
      try {
        today =
          typeof this.dayStripLocalNow === "function"
            ? this.dayStripLocalNow()
            : "";
      } catch (error) {
        today = "";
      }
      let ribbon = null;
      let decoded = null;
      let cached = null;
      if (noteDate && /^\d{4}-\d{2}-\d{2}$/.test(noteDate)) {
        try {
          cached =
            typeof this.gapSectionDayReport === "function"
              ? this.gapSectionDayReport(noteDate)
              : null;
          if (record) record.requestKey = cached && cached.key ? cached.key : null;
          if (cached && cached.report) {
            const built =
              typeof dayRibbonBuild === "function"
                ? dayRibbonBuild(cached.report, noteDate, {
                    localToday: today,
                    fetchedAt: cached.fetchedAt,
                  })
                : null;
            ribbon =
              built && built.present === true ? built : null;
            decoded =
              ribbon && ribbon.daySpan
                ? gapSectionDecodeNotes(ribbon.daySpan)
                : null;
          }
        } catch (error) {
          ribbon = null;
          decoded = null;
        }
      }
      const segments =
        ribbon && Array.isArray(ribbon.segments)
          ? ribbon.segments
          : [];
      const allRows = sections.flatMap((section) =>
        section && Array.isArray(section.rows) ? section.rows : [],
      );
      const sectionPaint = gapSectionPaintModel({
        rows: allRows,
        ribbon,
        decoded,
        nowMinute: this.gapSectionNowMinute(),
        fetchedAt: cached ? cached.fetchedAt : null,
      });
      if (record) record.liveTailStale = sectionPaint.liveTailStale;
      // Paint per section so a duplicate `## Gaps` heading (a vault-sync
      // merge) never misaligns rows: the nth item under a heading carries
      // the nth parsed row of that same section.
      const self = this;
      const paintedItems = [];
      const sectionCount = Math.min(sections.length, headings.length);
      for (
        let sectionIndex = 0;
        sectionIndex < sectionCount;
        sectionIndex += 1
      ) {
        try {
          const section = sections[sectionIndex];
          const heading = headings[sectionIndex];
          const rows =
            section && Array.isArray(section.rows)
              ? section.rows
              : [];
          for (const owned of this.gapSectionOwnedChips(heading)) {
            this.gapSectionRemoveNode(owned);
          }
          try {
            Array.from(
              heading.querySelectorAll
                ? heading.querySelectorAll(".bob-gap-heading-chip")
                : [],
            ).forEach((node) => this.gapSectionRemoveNode(node));
          } catch (error) {
            // Best-effort.
          }
          if (sectionIndex === 0 && sectionPaint.summary && doc) {
            try {
              const chip = buildGapSectionHeadingChipElement(
                doc,
                sectionPaint.summary,
              );
              if (
                chip &&
                typeof heading.appendChild === "function"
              ) {
                heading.appendChild(chip);
              }
            } catch (error) {
              // Heading summary is best-effort.
            }
          }
          const items = this.gapSectionReadingItems(
            scope,
            heading,
          );
          const count = Math.max(items.length, rows.length);
          for (let index = 0; index < count; index += 1) {
            try {
              const li = index < items.length ? items[index] : null;
              const row = index < rows.length ? rows[index] : null;
              if (!li) {
                continue;
              }
              paintedItems.push(li);
              for (const owned of this.gapSectionOwnedChips(li)) {
                this.gapSectionRemoveNode(owned);
              }
              this.gapSectionRestorePin(li);
              if (!row) {
                this.gapSectionApplyRowClass(li, "none");
                continue;
              }
              const paint = sectionPaint.paints.get(row.line) ||
                gapSectionRowPaint(row, null);
              if (!paint || paint.tone === "none") {
                this.gapSectionApplyRowClass(li, "none");
                continue;
              }
              this.gapSectionApplyRowClass(li, paint.tone);
              if (record && typeof this.gapSectionNodeInViewport === "function" && this.gapSectionNodeInViewport(li)) {
                record.paintedRowLines.add(row.line);
                record.rowsInViewport = true;
              }
              if (
                (row.kind === "note" || row.kind === "empty") &&
                paint.pin &&
                typeof li.querySelector === "function"
              ) {
                try {
                  const strong = li.querySelector("strong");
                  if (strong && strong.textContent !== paint.pin) {
                    if (
                      typeof strong.getAttribute === "function" &&
                      !strong.getAttribute("data-bob-gap-pin-source")
                    ) {
                      try {
                        strong.setAttribute(
                          "data-bob-gap-pin-source",
                          String(strong.textContent || ""),
                        );
                      } catch (error) {
                        // Best-effort.
                      }
                    }
                    strong.textContent = paint.pin;
                    try {
                      if (
                        strong.classList &&
                        typeof strong.classList.add === "function"
                      ) {
                        strong.classList.add("bob-gap-pin");
                      }
                    } catch (error) {
                      // Best-effort.
                    }
                  }
                } catch (error) {
                  // Pin paint is best-effort.
                }
              }
              const chipText = paint.pill || paint.label;
              if (doc && chipText) {
                try {
                  const chip = buildGapSectionPillElement(doc, {
                    tone: paint.tone,
                    text: chipText,
                  });
                  if (
                    chip &&
                    typeof li.appendChild === "function"
                  ) {
                    li.appendChild(chip);
                  }
                  if (record && paint.liveEdge === true) record.liveEdgePill = true;
                } catch (error) {
                  // Pill paint is best-effort.
                }
              }
            } catch (error) {
              continue;
            }
          }
        } catch (error) {
          continue;
        }
      }
      // Ghost rows after the last painted item: decoration only, never
      // written. Clicking opens the Gap Note card for that pin.
      try {
        const ghostsParent =
          paintedItems.length > 0
            ? paintedItems[paintedItems.length - 1].parentNode
            : null;
        const existing =
          scope && typeof scope.querySelectorAll === "function"
            ? Array.from(
                scope.querySelectorAll(".bob-gap-ghosts"),
              )
            : [];
        for (const node of existing) {
          this.gapSectionRemoveNode(node);
        }
        const ghosts = sectionPaint.ghosts;
        if (
          ghosts.length > 0 &&
          ghostsParent &&
          doc &&
          noteDate
        ) {
          const host = doc.createElement("div");
          host.setAttribute("class", "bob-gap-ghosts");
          for (const ghost of ghosts) {
            try {
              const node = buildGapSectionGhostElement(
                doc,
                ghost,
                ({ pin }) =>
                  self.gapSectionOpenGhost(noteDate, pin),
              );
              if (
                node &&
                typeof host.appendChild === "function"
              ) {
                host.appendChild(node);
                if (record && typeof this.gapSectionNodeInViewport === "function" && this.gapSectionNodeInViewport(node)) {
                  record.rowsInViewport = true;
                }
              }
            } catch (error) {
              continue;
            }
          }
          try {
            if (typeof ghostsParent.appendChild === "function") {
              ghostsParent.appendChild(host);
            } else if (
              paintedItems.length > 0 &&
              paintedItems[paintedItems.length - 1].parentNode
            ) {
              paintedItems[paintedItems.length - 1].parentNode.appendChild(
                host,
              );
            }
          } catch (error) {
            // Ghost paint is best-effort.
          }
        }
      } catch (error) {
        // Ghost paint is best-effort.
      }
      try {
        if (typeof this.gapSectionAfterReadingBuild === "function") {
          this.gapSectionAfterReadingBuild(record);
        }
      } catch (error) {
        // Freshness bookkeeping never breaks Reading paint.
      }
      return true;
    } catch (error) {
      return false;
    }
  }
}
