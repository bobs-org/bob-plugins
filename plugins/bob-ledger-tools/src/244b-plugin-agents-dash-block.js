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
          callback: () => {
            try {
              const workspace = this.app && this.app.workspace;
              if (workspace && typeof workspace.openLinkText === "function") {
                void workspace.openLinkText(AGENTS_DASH_PAGE, "", false);
                return;
              }
            } catch (_error) {}
            try {
              new Notice("Could not open Agents Dash");
            } catch (_error) {}
          },
        });
      }
    } catch (_error) {}
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(metadataCache.on("changed", (file) => {
          try {
            if (agentsDashRelevantPath(file)) this.agentsDashScheduleRefresh(file);
          } catch (_error) {}
        }));
      }
    } catch (_error) {}
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function" && typeof this.registerEvent === "function") {
        for (const event of ["create", "delete", "rename"]) {
          this.registerEvent(vault.on(event, (file) => {
            try {
              if (agentsDashRelevantPath(file)) this.agentsDashScheduleRefresh(file);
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
      if (this.agentsDashViews instanceof Set) this.agentsDashViews.clear();
    } catch (_error) {}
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
      for (const file of files) {
        try {
          const path = file && typeof file.path === "string" ? file.path : "";
          if (!agentsDashRelevantPath(path)) continue;
          if (!/^agents\/\d{4}\//i.test(path)) continue;
          const cache = metadataCache.getFileCache(file);
          if (!cache) continue;
          const frontmatter = cache.frontmatter || null;
          if (!frontmatter) continue;
          const base = path.split("/").pop() || "";
          const stem = base.replace(/\.md$/i, "");
          if (!stem) continue;
          let facts = null;
          try {
            facts = typeof agentNoteFactsFromFrontmatter === "function" ? agentNoteFactsFromFrontmatter(frontmatter) : null;
          } catch (_error) {
            facts = null;
          }
          out.push({ stem, path, frontmatter, facts, taskClosed: false, taskLine: "" });
        } catch (_error) {}
      }
      return Object.freeze(out);
    } catch (_error) {
      return Object.freeze([]);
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
      let enabled = false;
      try {
        enabled = typeof agentsDashEnabled === "function" ? agentsDashEnabled() : false;
      } catch (_error) {
        enabled = false;
      }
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
      const model = typeof agentsDashModelFromEntries === "function" ? agentsDashModelFromEntries(entries, now) : { empty: true, count: 0, sections: [] };
      const key = this.agentsDashRenderKey(model);
      view.model = model;
      view.hasRunning = Boolean(model.sections && model.sections.some((section) => section.id === "running" && section.rows.length > 0));
      if (view.board && view.renderKey === key && view.el.querySelector && view.el.querySelector(".bob-agents")) {
        this.agentsDashRefreshTimes(view, now);
        return;
      }
      this.agentsDashClear(view);
      const board = this.agentsDashBuildBoard(doc, model, now);
      view.el.appendChild(board.root);
      view.board = board;
      view.renderKey = key;
      view.anchorNode = null;
      try {
        board.root.addEventListener("keydown", (event) => this.agentsDashKeydown(view, event));
      } catch (_error) {}
      const first = board.root.querySelector ? board.root.querySelector("[data-bob-agents-row]") : null;
      if (first) {
        try {
          board.root.setAttribute("tabindex", "0");
        } catch (_error) {}
      } else {
        try {
          board.root.setAttribute("tabindex", "0");
        } catch (_error) {}
      }
    } catch (_error) {
      try {
        view.el.textContent = "Agents Dash unavailable.";
      } catch (_inner) {}
    }
  }

  agentsDashRenderKey(model) {
    try {
      if (!model || !Array.isArray(model.sections)) return "empty";
      const parts = [];
      for (const section of model.sections) {
        parts.push(section.id + ":" + section.rows.map((row) => row.stem + "@" + row.state + "#" + row.generations).join(","));
      }
      return parts.join("|") || "empty";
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
      if (row.progress && row.state === "running") bits.push(row.progress);
      if (row.elapsed) bits.push(row.state === "running" ? "for " + row.elapsed : row.elapsed);
      else if (row.seen) bits.push("seen " + row.seen + " ago");
      if (row.generations > 1) bits.push("×" + String(row.generations));
      if (bits.length) parts.push(bits.join(" · "));
      return parts.join(" — ");
    } catch (_error) {
      return "";
    }
  }

  agentsDashBuildBoard(doc, model, now) {
    const root = doc.createElement("div");
    root.setAttribute("class", "bob-agents");
    root.setAttribute("role", "list");
    root.setAttribute("aria-label", "Agents Dash");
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
    const hint = doc.createElement("div");
    hint.setAttribute("class", "bob-agents-hint");
    hint.textContent = "↑↓ or j/k move · Enter opens the Agent Card · t opens the task · o opens the note";
    root.appendChild(hint);
    if (!model || model.empty) {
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
      const nodes = this.agentsDashRowNodes(view);
      if (!nodes.length) return;
      const active = (typeof document !== "undefined" && document && document.activeElement) || null;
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
        return this.openAgentCard({ pathPart: row.path || ("agents/" + row.stem), stem: row.stem, sourcePath: "", lineText: row.taskTitle || "" });
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  agentsDashOpenNote(row) {
    try {
      const workspace = this.app && this.app.workspace;
      const target = row && row.path ? row.path : (row ? "agents/" + row.stem : "");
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
      if (workspace && typeof workspace.openLinkText === "function" && row && row.taskTitle) {
        void workspace.openLinkText(row.taskTitle, "", false);
        return true;
      }
      return this.agentsDashOpenNote(row);
    } catch (_error) {
      return false;
    }
  }
}
