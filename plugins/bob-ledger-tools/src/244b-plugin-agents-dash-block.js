// --- Agents dash block (plugins-dash) ---------------------------------------
// The `bob-agents` code block: one quiet page (`dash_agents`, opened via
// **Open Agents Dash**) reading cached Agent Note frontmatter only — zero
// polling, zero subprocesses — showing active delegations in exact attention
// order: **Needs you**, **Failed**, **Ready to review**, **Held**,
// **Running**. Grouped by delegation (folding superseded `next:` redo
// chains; never listing individual turns or swarm workers), with a calm real
// zero state and no badge when empty. Gated behind
// `agents_dash.enabled: true` in shared Bob config.

class BobLedgerToolsAgentsDashMixin {
  agentsDashViewsStore() {
    try {
      if (!(this.agentsDashViews instanceof Set)) this.agentsDashViews = new Set();
      return this.agentsDashViews;
    } catch (_error) {
      return new Set();
    }
  }

  agentsDashNow() {
    try {
      if (typeof this.minuteTickerClockNow === "function") return this.minuteTickerClockNow();
    } catch (_error) {}
    return new Date();
  }

  setupAgentsDashBlock() {
    this.agentsDashActiveFilter = null;
    try {
      if (typeof this.registerMarkdownCodeBlockProcessor === "function") {
        this.registerMarkdownCodeBlockProcessor(AGENTS_DASH_PROCESSOR, (source, el, ctx) =>
          this.renderAgentsDashBlock(el, ctx, source),
        );
      }
    } catch (_error) {}
    try {
      if (typeof this.addCommand === "function") {
        this.addCommand({
          id: "open-agents-dash",
          name: "Open Agents Dash",
          callback: () => this.openAgentsDash({ filter: null }),
        });
      }
    } catch (_error) {}
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(metadataCache.on("changed", (file) => {
          try {
            if (this.agentsDashShouldRefreshFor(file)) this.agentsDashScheduleRefresh(file);
          } catch (_error) {}
        }));
      }
    } catch (_error) {}
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function" && typeof this.registerEvent === "function") {
        for (const event of ["create", "delete", "rename"]) {
          this.registerEvent(vault.on(event, (file, oldPath) => {
            try {
              if (this.agentsDashShouldRefreshFor(file) || this.agentsDashShouldRefreshFor(oldPath)) {
                this.agentsDashScheduleRefresh(file);
              }
            } catch (_error) {}
          }));
        }
      }
    } catch (_error) {}
    try {
      if (typeof this.subscribeMinuteTick === "function") {
        this.subscribeMinuteTick("agents-dash", (now) => {
          try {
            this.agentsDashTick(now instanceof Date ? now : new Date());
          } catch (_error) {}
        }, { eligible: () => this.agentsDashTickEligible() });
      }
    } catch (_error) {}
  }

  teardownAgentsDashBlock() {
    try {
      this.agentsDashActiveFilter = null;
      if (this.agentsDashViews instanceof Set) this.agentsDashViews.clear();
    } catch (_error) {}
  }

  openAgentsDash(options) {
    try {
      if (!this.agentsDashIsEnabled()) return false;
      const opts = options && typeof options === "object" ? options : {};
      const filter = typeof agentsDashNormalizeFilter === "function"
        ? agentsDashNormalizeFilter(opts.filter)
        : null;
      this.agentsDashActiveFilter = filter;
      this.agentsDashScheduleRefresh();
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        const opened = workspace.openLinkText(AGENTS_DASH_PAGE, "", false);
        this.agentsDashFocusFirstRow();
        if (opened && typeof opened.then === "function") {
          void opened.then(() => {
            try {
              this.agentsDashScheduleRefresh();
              this.agentsDashFocusFirstRow();
            } catch (_error) {}
          }, () => {});
        }
        return true;
      }
    } catch (_error) {}
    try {
      new Notice("Could not open Agents Dash");
    } catch (_error) {}
    return false;
  }

  clearAgentsDashFilter(targetView) {
    try {
      const hadFilter = Boolean(
        typeof agentsDashNormalizeFilter === "function"
          ? agentsDashNormalizeFilter(this.agentsDashActiveFilter)
          : this.agentsDashActiveFilter,
      );
      this.agentsDashActiveFilter = null;
      this.agentsDashScheduleRefresh();
      if (targetView && !targetView.unloaded) {
        this.agentsDashFocusViewFirstRow(targetView);
      } else {
        this.agentsDashFocusFirstRow();
      }
      return hadFilter;
    } catch (_error) {
      return false;
    }
  }

  agentsDashFocusViewFirstRow(view) {
    try {
      if (!view || view.unloaded || !view.board) return false;
      const rows = this.agentsDashRowNodes(view);
      if (rows.length > 0) {
        this.agentsDashFocusRow(rows[0]);
        return true;
      }
      if (view.board.root && typeof view.board.root.focus === "function") {
        view.board.root.focus({ preventScroll: true });
        return true;
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  agentsDashFocusFirstRow() {
    try {
      if (!(this.agentsDashViews instanceof Set)) return false;
      let focused = false;
      for (const view of this.agentsDashViews) {
        if (this.agentsDashFocusViewFirstRow(view)) focused = true;
      }
      return focused;
    } catch (_error) {
      return false;
    }
  }

  agentsDashFolder() {
    try {
      return typeof agentsDashConfiguredFolder === "function" ? agentsDashConfiguredFolder() : "agents";
    } catch (_error) {
      return "agents";
    }
  }

  agentsDashIsEnabled() {
    try {
      return typeof agentsDashEnabled === "function" ? agentsDashEnabled() : false;
    } catch (_error) {
      return false;
    }
  }

  agentsDashShouldRefreshFor(file) {
    try {
      if (agentsDashRelevantPath(file, this.agentsDashFolder())) return true;
      const changed = typeof file === "string" ? file : String((file && file.path) || "");
      if (!changed || !(this.agentsDashViews instanceof Set)) return false;
      const key = changed.toLowerCase().replace(/\\/g, "/").replace(/\.md$/i, "");
      for (const view of this.agentsDashViews) {
        const model = (view && view.fullModel) || (view && view.model);
        for (const section of model && Array.isArray(model.sections) ? model.sections : []) {
          for (const row of Array.isArray(section.rows) ? section.rows : []) {
            const taskPath = String(row.taskPath || "").toLowerCase().replace(/\\/g, "/").replace(/\.md$/i, "");
            if (taskPath && taskPath === key) return true;
          }
        }
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  agentsDashTickEligible() {
    try {
      if (!(this.agentsDashViews instanceof Set)) return false;
      for (const view of this.agentsDashViews) {
        if (view && view.hasRunning && !view.unloaded) return true;
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  agentsDashTick(now) {
    try {
      if (!(this.agentsDashViews instanceof Set)) return;
      for (const view of Array.from(this.agentsDashViews)) {
        try {
          if (view && !view.unloaded && view.hasRunning) this.paintAgentsDashBlock(view, now);
        } catch (_error) {}
      }
    } catch (_error) {}
  }

  agentsDashScheduleRefresh() {
    try {
      if (!(this.agentsDashViews instanceof Set)) return;
      for (const view of Array.from(this.agentsDashViews)) {
        try {
          if (view && !view.unloaded) this.paintAgentsDashBlock(view);
        } catch (_error) {}
      }
    } catch (_error) {}
  }

  agentsDashScanEntriesSync() {
    try {
      const vault = this.app && this.app.vault;
      const metadataCache = this.app && this.app.metadataCache;
      if (!vault || typeof vault.getMarkdownFiles !== "function" || !metadataCache || typeof metadataCache.getFileCache !== "function") return Object.freeze([]);
      const files = vault.getMarkdownFiles() || [];
      const out = [];
      const folder = this.agentsDashFolder();
      const machines = agentMachinesLive();
      for (const file of files) {
        try {
          const path = file && typeof file.path === "string" ? file.path : "";
          if (!agentsDashYearlyPath(path, folder)) continue;
          const cache = metadataCache.getFileCache(file);
          if (!cache) continue;
          const frontmatter = cache.frontmatter || null;
          if (!frontmatter) continue;
          const base = path.split("/").pop() || "";
          const stem = base.replace(/\.md$/i, "");
          if (!stem) continue;
          let facts = null;
          try {
            facts = typeof agentCardFactsFromFrontmatter === "function"
              ? agentFactsWithMachine(agentCardFactsFromFrontmatter(frontmatter), machines)
              : null;
          } catch (_error) {
            facts = null;
          }
          const task = this.agentsDashResolveTask(frontmatter.task, path);
          out.push({
            stem,
            path,
            frontmatter,
            facts,
            taskClosed: task.taskClosed,
            taskLine: task.taskLine,
            taskPath: task.taskPath,
            taskBlockId: task.taskBlockId,
            taskResolved: task.taskResolved,
          });
        } catch (_error) {}
      }
      return Object.freeze(out);
    } catch (_error) {
      return Object.freeze([]);
    }
  }

  agentsDashResolveTask(value, sourcePath) {
    const target = typeof agentsDashParseTaskTarget === "function" ? agentsDashParseTaskTarget(value) : null;
    const unresolved = {
      taskClosed: false,
      taskLine: "",
      taskPath: "",
      taskBlockId: target ? target.blockId : "",
      taskResolved: false,
    };
    if (!target) return unresolved;
    unresolved.taskPath = target.path;
    try {
      const metadataCache = this.app && this.app.metadataCache;
      const vault = this.app && this.app.vault;
      if (!metadataCache || typeof metadataCache.getFirstLinkpathDest !== "function" ||
          typeof metadataCache.getFileCache !== "function") return unresolved;
      const file = metadataCache.getFirstLinkpathDest(target.path, sourcePath || "");
      if (!file || typeof file.path !== "string") return unresolved;
      unresolved.taskPath = file.path;
      const cache = metadataCache.getFileCache(file);
      const line = typeof pomodoroHomeBlockLine === "function"
        ? pomodoroHomeBlockLine(file.path, target.blockId, metadataCache, vault)
        : null;
      if (!Number.isInteger(line)) return unresolved;
      const listItem = cache && Array.isArray(cache.listItems)
        ? cache.listItems.find((item) => item && item.position && item.position.start &&
          item.position.start.line === line - 1 && typeof item.task === "string")
        : null;
      let taskLine = null;
      if (typeof this.taskThemeLineTextFor === "function") {
        taskLine = this.taskThemeLineTextFor(file.path, line, null);
      }
      const status = listItem && String(listItem.task || "").trim();
      unresolved.taskClosed = /^(?:x|-)$/i.test(status || "") ||
        (typeof agentChipLineClosed === "function" && agentChipLineClosed(taskLine || ""));
      unresolved.taskLine = typeof taskLine === "string" ? taskLine : "";
      unresolved.taskResolved = Boolean(listItem || unresolved.taskLine);
      return unresolved;
    } catch (_error) {
      return unresolved;
    }
  }

  renderAgentsDashBlock(el, ctx, source) {
    if (!el) return;
    const view = {
      el,
      sourcePath: (ctx && ctx.sourcePath) || "",
      model: null,
      renderKey: null,
      board: null,
      anchorNode: null,
      anchor: null,
      hasRunning: false,
      unloaded: false,
    };
    try {
      this.agentsDashViewsStore().add(view);
    } catch (_error) {}
    const release = () => {
      view.unloaded = true;
      try {
        this.agentsDashViewsStore().delete(view);
      } catch (_error) {}
    };
    if (ctx && typeof ctx.addChild === "function") {
      let child = null;
      try {
        if (typeof MarkdownRenderChild === "function") {
          child = new MarkdownRenderChild(el);
          child.onunload = release;
        }
      } catch (_error) {
        child = null;
      }
      if (!child) child = { unload: release };
      try {
        ctx.addChild(child);
      } catch (_error) {}
    }
    this.paintAgentsDashBlock(view);
  }

  agentsDashClear(view) {
    try {
      if (typeof view.el.empty === "function") view.el.empty();
      else view.el.textContent = "";
    } catch (_error) {}
  }

  paintAgentsDashBlock(view, nowOverride) {
    try {
      if (!view || !view.el) return;
      const doc = (view.el.ownerDocument) || (typeof document !== "undefined" ? document : null);
      if (!doc || typeof doc.createElement !== "function") return;
      const enabled = this.agentsDashIsEnabled();
      if (!enabled) {
        view.model = Object.freeze({ empty: true, count: 0, sections: Object.freeze([]), disabled: true });
        view.hasRunning = false;
        this.agentsDashClear(view);
        const root = doc.createElement("div");
        root.setAttribute("class", "bob-agents bob-agents-disabled");
        root.textContent = AGENTS_DASH_DISABLED_TEXT;
        view.el.appendChild(root);
        view.board = { root };
        view.renderKey = "disabled";
        return;
      }
      const now = nowOverride instanceof Date ? nowOverride : this.agentsDashNow();
      const entries = this.agentsDashScanEntriesSync();
      const fullModel = typeof agentsDashModelFromEntries === "function"
        ? agentsDashModelFromEntries(entries, now)
        : { empty: true, count: 0, sections: [] };
      const activeFilter = typeof agentsDashNormalizeFilter === "function"
        ? agentsDashNormalizeFilter(this.agentsDashActiveFilter)
        : null;
      const model = activeFilter && typeof agentsDashFilterModel === "function"
        ? agentsDashFilterModel(fullModel, activeFilter)
        : fullModel;
      const key = this.agentsDashRenderKey(model);
      view.fullModel = fullModel;
      view.model = model;
      view.hasRunning = Boolean(model.sections && model.sections.some((section) =>
        section.id === "running" && section.rows.some((row) => row.state === "running")));
      if (view.board && view.renderKey === key && view.el.querySelector && view.el.querySelector(".bob-agents")) {
        this.agentsDashRefreshTimes(view, now);
        return;
      }
      let focusedStem = "";
      try {
        const active = doc.activeElement;
        const oldRows = view.board && Array.isArray(view.board.rows) ? view.board.rows : [];
        const focused = oldRows.find((node) => node === active);
        if (focused && typeof focused.getAttribute === "function") {
          focusedStem = String(focused.getAttribute("data-bob-agents-row") || "");
        }
      } catch (_error) {}
      this.agentsDashClear(view);
      const board = this.agentsDashBuildBoard(doc, model, now, view);
      view.el.appendChild(board.root);
      view.board = board;
      view.renderKey = key;
      view.anchorNode = null;
      try {
        board.root.addEventListener("keydown", (event) => this.agentsDashKeydown(view, event));
      } catch (_error) {}
      try {
        board.root.setAttribute("tabindex", "0");
        const restore = board.rows.find((node) =>
          focusedStem && node.getAttribute("data-bob-agents-row") === focusedStem);
        if (restore) this.agentsDashFocusRow(restore);
        else if (focusedStem && typeof board.root.focus === "function") board.root.focus({ preventScroll: true });
      } catch (_error) {}
    } catch (_error) {
      try {
        view.el.textContent = "Agents Dash unavailable.";
      } catch (_inner) {}
    }
  }

  agentsDashRenderKey(model) {
    try {
      const filterPrefix = model && model.filter ? "filter:" + model.filter + ";" : "";
      if (!model || !Array.isArray(model.sections) || model.sections.length === 0) {
        return filterPrefix + "empty";
      }
      const parts = [];
      for (const section of model.sections) {
        parts.push(section.id + ":" + section.rows.map((row) => [
          row.stem,
          row.state,
          row.pillText,
          row.pillTone,
          row.progress,
          row.taskTitle,
          row.projectLabel,
          row.visibility,
          row.modeLabel,
          row.generations,
        ].join("@")).join(","));
      }
      return filterPrefix + (parts.join("|") || "empty");
    } catch (_error) {
      return "empty";
    }
  }

  agentsDashRefreshTimes(view, now) {
    try {
      if (!view || !view.board || !view.board.root) return;
      const model = view.model;
      if (!model || !model.sections) return;
      const clock = now instanceof Date ? now : this.agentsDashNow();
      const nodes = view.board.root.querySelectorAll ? view.board.root.querySelectorAll("[data-bob-agents-row]") : [];
      const byStem = new Map();
      for (const section of model.sections) {
        for (const row of section.rows) byStem.set(row.stem, row);
      }
      for (const node of Array.from(nodes || [])) {
        try {
          const stem = node.getAttribute("data-bob-agents-row");
          const row = byStem.get(stem);
          if (!row) continue;
          const meta = node.querySelector ? node.querySelector(".bob-agents-row-meta") : null;
          if (meta) meta.textContent = this.agentsDashRowMetaText(row, clock);
        } catch (_error) {}
      }
    } catch (_error) {}
  }

  agentsDashRowMetaText(row, now) {
    try {
      const parts = [];
      if (row.taskTitle) parts.push(row.taskTitle);
      const bits = [];
      if (row.projectLabel) bits.push(row.projectLabel + (row.visibilityGlyph ? " " + row.visibilityGlyph : ""));
      if (row.modeLabel) bits.push(row.modeLabel);
      if (row.generations > 1) bits.push("×" + String(row.generations));
      if (bits.length) parts.push(bits.join(" · "));
      return parts.join(" — ");
    } catch (_error) {
      return "";
    }
  }

  agentsDashBuildBoard(doc, model, now, view) {
    const root = doc.createElement("div");
    root.setAttribute("class", "bob-agents");
    root.setAttribute("role", "list");
    root.setAttribute("aria-label", "Agents Dash");
    if (model && model.filter) root.setAttribute("data-bob-agents-filter", model.filter);
    const head = doc.createElement("div");
    head.setAttribute("class", "bob-agents-head");
    const title = doc.createElement("span");
    title.setAttribute("class", "bob-agents-title");
    title.textContent = "Agents";
    head.appendChild(title);
    if (model && !model.empty) {
      const count = doc.createElement("span");
      count.setAttribute("class", "bob-agents-count");
      count.textContent = String(model.count);
      head.appendChild(count);
    }
    root.appendChild(head);
    if (model && model.filter) {
      const filterBar = doc.createElement("div");
      filterBar.setAttribute("class", "bob-agents-filter");
      filterBar.setAttribute("data-bob-agents-filter", model.filter);
      const filterLabel = doc.createElement("span");
      filterLabel.setAttribute("class", "bob-agents-filter-label");
      filterLabel.textContent = "Queue: " + String(model.filterName || model.filter);
      filterBar.appendChild(filterLabel);
      filterBar.appendChild(this.agentsDashBuildClearFilterButton(doc, "bob-agents-filter-clear", "Show all (a)", view));
      root.appendChild(filterBar);
    }
    const hint = doc.createElement("div");
    hint.setAttribute("class", "bob-agents-hint");
    hint.textContent = model && model.filter
      ? "↑↓ or j/k move · Enter opens the Agent Card · t opens the task · o opens the note · a/Esc show all"
      : "↑↓ or j/k move · Enter opens the Agent Card · t opens the task · o opens the note";
    root.appendChild(hint);
    if (!model || model.empty) {
      if (model && model.filter) {
        const zero = doc.createElement("div");
        zero.setAttribute("class", "bob-agents-zero bob-agents-zero-filtered");
        const label = doc.createElement("span");
        const sectionLower = String(model.filterName || model.filter).toLowerCase();
        label.textContent = "No " + sectionLower + " delegations · ";
        zero.appendChild(label);
        zero.appendChild(this.agentsDashBuildClearFilterButton(doc, "bob-agents-zero-clear", "Show all", view));
        root.appendChild(zero);
        return { root, rows: [] };
      }
      const zero = doc.createElement("div");
      zero.setAttribute("class", "bob-agents-zero");
      zero.textContent = AGENTS_DASH_ZERO_TEXT;
      root.appendChild(zero);
      return { root, rows: [] };
    }
    const rows = [];
    for (const section of model.sections) {
      const sectionEl = doc.createElement("div");
      sectionEl.setAttribute("class", "bob-agents-section");
      sectionEl.setAttribute("data-bob-agents-section", section.id);
      const name = doc.createElement("div");
      name.setAttribute("class", "bob-agents-section-name");
      name.textContent = section.name + " · " + String(section.rows.length);
      sectionEl.appendChild(name);
      const list = doc.createElement("div");
      list.setAttribute("class", "bob-agents-rows");
      list.setAttribute("role", "list");
      for (const row of section.rows) {
        const node = this.agentsDashBuildRow(doc, row, now);
        list.appendChild(node);
        rows.push(node);
      }
      sectionEl.appendChild(list);
      root.appendChild(sectionEl);
    }
    return { root, rows };
  }

  agentsDashBuildClearFilterButton(doc, className, label, view) {
    const button = doc.createElement("button");
    button.setAttribute("type", "button");
    button.setAttribute("class", className);
    button.setAttribute("data-bob-agents-filter-clear", "true");
    button.setAttribute("aria-label", "Show all delegations");
    button.textContent = label;
    try {
      button.addEventListener("click", (event) => {
        try {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        } catch (_error) {}
        this.clearAgentsDashFilter(view);
      });
    } catch (_error) {}
    return button;
  }

  agentsDashBuildRow(doc, row, now) {
    const node = doc.createElement("div");
    node.setAttribute("class", "bob-agents-row");
    node.setAttribute("role", "listitem");
    node.setAttribute("tabindex", "-1");
    node.setAttribute("data-bob-agents-row", row.stem);
    node.setAttribute("data-bob-agent-state", row.state);
    node.setAttribute("data-bob-agent-tone", row.pillTone);
    const pill = doc.createElement("span");
    pill.setAttribute("class", "bob-agents-pill");
    pill.setAttribute("data-bob-agent-tone", row.pillTone);
    pill.textContent = row.pillText;
    node.appendChild(pill);
    const main = doc.createElement("span");
    main.setAttribute("class", "bob-agents-row-main");
    const name = doc.createElement("span");
    name.setAttribute("class", "bob-agents-row-name");
    name.textContent = row.stem + (row.generations > 1 ? " ×" + String(row.generations) : "");
    main.appendChild(name);
    const meta = doc.createElement("span");
    meta.setAttribute("class", "bob-agents-row-meta");
    meta.textContent = this.agentsDashRowMetaText(row, now);
    main.appendChild(meta);
    node.appendChild(main);
    try {
      node.addEventListener("click", (event) => {
        try {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
        } catch (_error) {}
        this.agentsDashFocusRow(node);
        this.agentsDashOpenCard(row);
      });
    } catch (_error) {}
    return node;
  }

  agentsDashFocusRow(node) {
    try {
      if (!node) return;
      if (typeof node.focus === "function") node.focus({ preventScroll: true });
      if (typeof node.scrollIntoView === "function") node.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (node.setAttribute) node.setAttribute("tabindex", "0");
    } catch (_error) {}
  }

  agentsDashRowNodes(view) {
    try {
      if (!view || !view.board || !view.board.root || !view.board.root.querySelectorAll) return [];
      return Array.from(view.board.root.querySelectorAll("[data-bob-agents-row]"));
    } catch (_error) {
      return [];
    }
  }

  agentsDashKeydown(view, event) {
    try {
      if (!event || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const key = String(event.key || "").toLowerCase();
      const activeFilter = typeof agentsDashNormalizeFilter === "function"
        ? agentsDashNormalizeFilter(this.agentsDashActiveFilter)
        : null;
      if (activeFilter && (key === "a" || key === "escape")) {
        if (event.preventDefault) event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        this.clearAgentsDashFilter(view);
        return;
      }
      const active = (typeof document !== "undefined" && document && document.activeElement) || null;
      if (active && typeof active.getAttribute === "function" && active.getAttribute("data-bob-agents-filter-clear") === "true") {
        if (key === "enter" || key === " ") {
          if (event.preventDefault) event.preventDefault();
          this.clearAgentsDashFilter(view);
        }
        return;
      }
      const nodes = this.agentsDashRowNodes(view);
      if (!nodes.length) return;
      let index = nodes.indexOf(active);
      if (key === "arrowdown" || key === "j") {
        if (event.preventDefault) event.preventDefault();
        const next = index < 0 ? 0 : Math.min(nodes.length - 1, index + 1);
        this.agentsDashFocusRow(nodes[next]);
        return;
      }
      if (key === "arrowup" || key === "k") {
        if (event.preventDefault) event.preventDefault();
        const prev = index < 0 ? nodes.length - 1 : Math.max(0, index - 1);
        this.agentsDashFocusRow(nodes[prev]);
        return;
      }
      if (key === "enter") {
        if (event.preventDefault) event.preventDefault();
        const row = this.agentsDashRowForNode(view, index >= 0 ? nodes[index] : nodes[0]);
        if (row) this.agentsDashOpenCard(row);
        return;
      }
      if (key === "t") {
        if (event.preventDefault) event.preventDefault();
        const row = this.agentsDashRowForNode(view, index >= 0 ? nodes[index] : nodes[0]);
        if (row) this.agentsDashOpenTask(row);
        return;
      }
      if (key === "o") {
        if (event.preventDefault) event.preventDefault();
        const row = this.agentsDashRowForNode(view, index >= 0 ? nodes[index] : nodes[0]);
        if (row) this.agentsDashOpenNote(row);
        return;
      }
    } catch (_error) {}
  }

  agentsDashRowForNode(view, node) {
    try {
      if (!node || !view || !view.model || !view.model.sections) return null;
      const stem = node.getAttribute ? node.getAttribute("data-bob-agents-row") : "";
      for (const section of view.model.sections) {
        for (const row of section.rows) {
          if (row.stem === stem) return row;
        }
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  agentsDashOpenCard(row) {
    try {
      if (!row) return null;
      if (typeof this.openAgentCard === "function") {
        return this.openAgentCard({ pathPart: row.path || (this.agentsDashFolder() + "/" + row.stem), stem: row.stem, sourcePath: "", lineText: row.taskLine || "" });
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  agentsDashOpenNote(row) {
    try {
      const workspace = this.app && this.app.workspace;
      const target = row && row.path ? row.path : (row ? this.agentsDashFolder() + "/" + row.stem : "");
      if (workspace && typeof workspace.openLinkText === "function" && target) {
        void workspace.openLinkText(target.replace(/\.md$/i, ""), "", false);
        return true;
      }
    } catch (_error) {}
    try {
      new Notice("Could not open agent note");
    } catch (_error) {}
    return false;
  }

  agentsDashOpenTask(row) {
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function" && row &&
          row.taskResolved === true && row.taskPath && row.taskBlockId) {
        void workspace.openLinkText(row.taskPath + "#^" + row.taskBlockId, row.path || "", false);
        return true;
      }
      return false;
    } catch (_error) {
      return false;
    }
  }
}
