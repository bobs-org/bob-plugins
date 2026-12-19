// --- Agents status bar (plugins-status-bar) --------------------------------
// Desktop-only `bob-ledger-tools` status-bar item displaying non-zero
// delegation counts from cached Agent Note frontmatter only (`metadataCache` +
// `vault` events with 150ms debounce; zero polling, zero subprocesses). Hides
// completely at zero or when disabled (`agents_dash.enabled` and
// `agents_dash.status_bar`, both default false).

function agentsStatusBarIsDesktop() {
  try {
    const platform = typeof Platform !== "undefined" ? Platform : null;
    if (platform && platform.isMobile === true) return false;
    if (platform && platform.isDesktopApp === false) return false;
    return true;
  } catch (_error) {
    return true;
  }
}

function agentsStatusBarToggleClass(node, className, on) {
  if (!node || !className) return;
  try {
    if (node.classList && typeof node.classList.add === "function") {
      if (on) node.classList.add(className);
      else if (typeof node.classList.remove === "function") node.classList.remove(className);
      return;
    }
    if (on && typeof node.addClass === "function") {
      node.addClass(className);
      return;
    }
    if (!on && typeof node.removeClass === "function") {
      node.removeClass(className);
      return;
    }
    if (typeof node.getAttribute === "function" && typeof node.setAttribute === "function") {
      const current = String(node.getAttribute("class") || "").split(/\s+/).filter(Boolean);
      const has = current.includes(className);
      if (on && !has) current.push(className);
      else if (!on && has) current.splice(current.indexOf(className), 1);
      node.setAttribute("class", current.join(" "));
    }
  } catch (_error) {}
}

function agentsStatusBarClear(el) {
  if (!el) return;
  try {
    if (typeof el.empty === "function") {
      el.empty();
      return;
    }
    if ("textContent" in el) {
      el.textContent = "";
      return;
    }
    if (Array.isArray(el.children)) el.children = [];
  } catch (_error) {}
}

function agentsStatusBarCreateChild(parent, tag, className) {
  if (!parent) return null;
  try {
    const doc = parent.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (doc && typeof doc.createElement === "function" && typeof parent.appendChild === "function") {
      const node = doc.createElement(tag);
      if (className && typeof node.setAttribute === "function") node.setAttribute("class", className);
      parent.appendChild(node);
      return node;
    }
  } catch (_error) {}
  try {
    if (typeof parent.createEl === "function") {
      return parent.createEl(tag, className ? { cls: className } : undefined);
    }
  } catch (_error) {}
  return null;
}

function agentsStatusBarSetAttr(node, name, value) {
  if (!node || !name) return;
  try {
    if (typeof node.setAttribute === "function") node.setAttribute(name, String(value));
    else if (typeof node.setAttr === "function") node.setAttr(name, String(value));
  } catch (_error) {}
}

function agentsStatusBarRemoveAttr(node, name) {
  if (!node || !name) return;
  try {
    if (typeof node.removeAttribute === "function") node.removeAttribute(name);
  } catch (_error) {}
}

// Render the status-bar container from an `agentsStatusBarModel` result.
// Hides completely (`.bob-agents-status-hidden` + `aria-hidden="true"`) when
// disabled or at zero, and skips unchanged frames via `paintKey`. Never throws.
function agentsStatusBarPaint(el, model, onSelect) {
  if (!el) return false;
  try {
    const safe = model && typeof model === "object" ? model : null;
    agentsStatusBarToggleClass(el, AGENTS_STATUS_BAR_CLASS, true);
    if (!safe || !safe.visible || !Array.isArray(safe.segments) || safe.segments.length === 0) {
      const key = (safe && safe.paintKey) || "hidden";
      agentsStatusBarToggleClass(el, AGENTS_STATUS_BAR_HIDDEN_CLASS, true);
      agentsStatusBarSetAttr(el, "aria-hidden", "true");
      agentsStatusBarRemoveAttr(el, "role");
      agentsStatusBarRemoveAttr(el, "aria-label");
      if (el._bobAgentsStatusPaintKey !== key) {
        agentsStatusBarClear(el);
      }
      el._bobAgentsStatusPaintKey = key;
      el._bobAgentsStatusModel = safe;
      el._bobAgentsStatusOnSelect = null;
      return false;
    }
    el._bobAgentsStatusOnSelect = typeof onSelect === "function" ? onSelect : null;
    if (el._bobAgentsStatusPaintKey === safe.paintKey && Array.isArray(el._bobAgentsStatusButtons) && el._bobAgentsStatusButtons.length > 0) {
      agentsStatusBarToggleClass(el, AGENTS_STATUS_BAR_HIDDEN_CLASS, false);
      agentsStatusBarSetAttr(el, "aria-hidden", "false");
      el._bobAgentsStatusModel = safe;
      return true;
    }
    agentsStatusBarToggleClass(el, AGENTS_STATUS_BAR_HIDDEN_CLASS, false);
    agentsStatusBarSetAttr(el, "aria-hidden", "false");
    agentsStatusBarSetAttr(el, "role", "group");
    agentsStatusBarSetAttr(el, "aria-label", safe.ariaLabel || "Delegation counts");
    agentsStatusBarClear(el);
    const buttons = [];
    for (let index = 0; index < safe.segments.length; index += 1) {
      const segment = safe.segments[index];
      if (index > 0) {
        const sep = agentsStatusBarCreateChild(el, "span", "bob-agents-status-sep");
        if (sep) {
          agentsStatusBarSetAttr(sep, "aria-hidden", "true");
          sep.textContent = " · ";
        }
      }
      const button = agentsStatusBarCreateChild(el, "button", "bob-agents-status-seg");
      if (!button) continue;
      agentsStatusBarSetAttr(button, "type", "button");
      agentsStatusBarSetAttr(button, "data-bob-agents-section", segment.section);
      agentsStatusBarSetAttr(button, "data-bob-agent-tone", segment.tone);
      agentsStatusBarSetAttr(button, "aria-label", segment.ariaLabel);
      agentsStatusBarSetAttr(button, "data-tooltip-position", "top");
      const glyph = agentsStatusBarCreateChild(button, "span", "bob-agents-status-glyph");
      if (glyph) {
        agentsStatusBarSetAttr(glyph, "aria-hidden", "true");
        glyph.textContent = segment.glyph;
      }
      const gap = agentsStatusBarCreateChild(button, "span", "bob-agents-status-gap");
      if (gap) {
        agentsStatusBarSetAttr(gap, "aria-hidden", "true");
        gap.textContent = " ";
      }
      const count = agentsStatusBarCreateChild(button, "span", "bob-agents-status-count");
      if (count) count.textContent = String(segment.count);
      try {
        if (typeof button.addEventListener === "function") {
          button.addEventListener("click", (event) => {
            try {
              if (event && typeof event.preventDefault === "function") event.preventDefault();
              if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            } catch (_error) {}
            try {
              const handler = el._bobAgentsStatusOnSelect;
              if (typeof handler === "function") handler(segment.section, event);
            } catch (_error) {}
          });
        }
      } catch (_error) {}
      buttons.push(button);
    }
    el._bobAgentsStatusButtons = buttons;
    el._bobAgentsStatusModel = safe;
    el._bobAgentsStatusPaintKey = safe.paintKey;
    return true;
  } catch (_error) {
    return false;
  }
}

class BobLedgerToolsAgentsStatusBarMixin {
  agentsStatusBarIsEnabled() {
    try {
      return typeof agentsStatusBarEnabled === "function" ? agentsStatusBarEnabled() : false;
    } catch (_error) {
      return false;
    }
  }

  agentsStatusBarNow() {
    try {
      if (typeof this.minuteTickerClockNow === "function") return this.minuteTickerClockNow();
    } catch (_error) {}
    return new Date();
  }

  agentsStatusBarEnsureEl() {
    if (this.agentsStatusBarEl) return this.agentsStatusBarEl;
    if (!agentsStatusBarIsDesktop()) return null;
    if (typeof this.addStatusBarItem !== "function") return null;
    let el = null;
    try {
      el = this.addStatusBarItem();
    } catch (_error) {
      return null;
    }
    if (!el) return null;
    this.agentsStatusBarEl = el;
    try {
      agentsStatusBarPaint(el, agentsStatusBarModel(null, { enabled: false }));
    } catch (_error) {}
    return el;
  }

  setupAgentsStatusBar() {
    if (!agentsStatusBarIsDesktop()) return;
    if (typeof this.addStatusBarItem !== "function") return;
    if (this.agentsStatusBarSubscribed) return;
    this.agentsStatusBarUnloaded = false;
    this.agentsStatusBarTimer = null;
    this.agentsStatusBarLastModel = null;
    this.agentsStatusBarTaskPaths = new Set();
    this.agentsStatusBarSubscribed = true;
    if (this.agentsStatusBarIsEnabled()) {
      this.agentsStatusBarEnsureEl();
    }
    this.agentsStatusBarSubscribe();
  }

  agentsStatusBarSubscribe() {
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.onLayoutReady === "function") {
        workspace.onLayoutReady(() => {
          try {
            if (!this.agentsStatusBarUnloaded) this.agentsStatusBarRefreshNow();
          } catch (_error) {}
        });
      }
    } catch (_error) {}
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(metadataCache.on("changed", (file) => {
          try {
            if (!this.agentsStatusBarUnloaded && this.agentsStatusBarShouldRefreshFor(file)) {
              this.agentsStatusBarScheduleRefresh();
            }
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
              if (
                !this.agentsStatusBarUnloaded &&
                (this.agentsStatusBarShouldRefreshFor(file) || this.agentsStatusBarShouldRefreshFor(oldPath))
              ) {
                this.agentsStatusBarScheduleRefresh();
              }
            } catch (_error) {}
          }));
        }
      }
    } catch (_error) {}
  }

  agentsStatusBarShouldRefreshFor(file) {
    try {
      const folder = typeof this.agentsDashFolder === "function"
        ? this.agentsDashFolder()
        : typeof agentsDashConfiguredFolder === "function" ? agentsDashConfiguredFolder() : "agents";
      if (typeof agentsDashRelevantPath === "function" && agentsDashRelevantPath(file, folder)) {
        return true;
      }
      const changed = typeof file === "string" ? file : String((file && file.path) || "");
      if (!changed || !(this.agentsStatusBarTaskPaths instanceof Set) || this.agentsStatusBarTaskPaths.size === 0) {
        return false;
      }
      const key = changed.toLowerCase().replace(/\\/g, "/").replace(/\.md$/i, "");
      return Boolean(key && this.agentsStatusBarTaskPaths.has(key));
    } catch (_error) {
      return false;
    }
  }

  agentsStatusBarScheduleRefresh() {
    try {
      if (this.agentsStatusBarUnloaded) return;
      if (!this.agentsStatusBarEl && !this.agentsStatusBarSubscribed) return;
      if (this.agentsStatusBarTimer !== null && this.agentsStatusBarTimer !== undefined) {
        try {
          const clear = typeof window !== "undefined" && window && typeof window.clearTimeout === "function"
            ? window.clearTimeout
            : clearTimeout;
          clear(this.agentsStatusBarTimer);
        } catch (_error) {}
        this.agentsStatusBarTimer = null;
      }
      const schedule = typeof window !== "undefined" && window && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
      const self = this;
      this.agentsStatusBarTimer = schedule(() => {
        self.agentsStatusBarTimer = null;
        try {
          if (!self.agentsStatusBarUnloaded) self.agentsStatusBarRefreshNow();
        } catch (_error) {}
      }, AGENTS_STATUS_BAR_DEBOUNCE_MS);
      if (this.agentsStatusBarTimer && typeof this.agentsStatusBarTimer.unref === "function") {
        try {
          this.agentsStatusBarTimer.unref();
        } catch (_error) {}
      }
    } catch (_error) {
      try {
        if (!this.agentsStatusBarUnloaded) this.agentsStatusBarRefreshNow();
      } catch (_inner) {}
    }
  }

  agentsStatusBarRefreshNow(nowOverride) {
    try {
      if (this.agentsStatusBarUnloaded) return null;
      const enabled = this.agentsStatusBarIsEnabled();
      if (!enabled) {
        if (this.agentsStatusBarTaskPaths instanceof Set) this.agentsStatusBarTaskPaths.clear();
        const viewModel = agentsStatusBarModel(null, { enabled: false });
        this.agentsStatusBarLastModel = viewModel;
        if (this.agentsStatusBarEl) agentsStatusBarPaint(this.agentsStatusBarEl, viewModel);
        return viewModel;
      }
      const el = this.agentsStatusBarEnsureEl();
      if (!el) return null;
      const now = nowOverride instanceof Date ? nowOverride : this.agentsStatusBarNow();
      const entries = typeof this.agentsDashScanEntriesSync === "function"
        ? this.agentsDashScanEntriesSync()
        : [];
      const dashModel = typeof agentsDashModelFromEntries === "function"
        ? agentsDashModelFromEntries(entries, now)
        : { empty: true, count: 0, sections: [] };
      const nextTaskPaths = new Set();
      for (const section of dashModel && Array.isArray(dashModel.sections) ? dashModel.sections : []) {
        for (const row of Array.isArray(section.rows) ? section.rows : []) {
          const taskPath = String((row && row.taskPath) || "").toLowerCase().replace(/\\/g, "/").replace(/\.md$/i, "");
          if (taskPath) nextTaskPaths.add(taskPath);
        }
      }
      this.agentsStatusBarTaskPaths = nextTaskPaths;
      const viewModel = agentsStatusBarModel(dashModel, { enabled: true });
      this.agentsStatusBarLastModel = viewModel;
      agentsStatusBarPaint(el, viewModel, (section) => {
        if (typeof this.openAgentsDash === "function") {
          this.openAgentsDash({ filter: section });
        }
      });
      return viewModel;
    } catch (_error) {
      return null;
    }
  }

  teardownAgentsStatusBar() {
    try {
      this.agentsStatusBarUnloaded = true;
      this.agentsStatusBarSubscribed = false;
      if (this.agentsStatusBarTimer !== null && this.agentsStatusBarTimer !== undefined) {
        try {
          const clear = typeof window !== "undefined" && window && typeof window.clearTimeout === "function"
            ? window.clearTimeout
            : clearTimeout;
          clear(this.agentsStatusBarTimer);
        } catch (_error) {}
      }
      this.agentsStatusBarTimer = null;
      if (this.agentsStatusBarTaskPaths instanceof Set) this.agentsStatusBarTaskPaths.clear();
      if (this.agentsStatusBarEl) {
        try {
          agentsStatusBarPaint(this.agentsStatusBarEl, agentsStatusBarModel(null, { enabled: false }));
          if (typeof this.agentsStatusBarEl.remove === "function") this.agentsStatusBarEl.remove();
        } catch (_error) {}
        try {
          this.agentsStatusBarEl._bobAgentsStatusOnSelect = null;
          this.agentsStatusBarEl._bobAgentsStatusModel = null;
          this.agentsStatusBarEl._bobAgentsStatusButtons = null;
          this.agentsStatusBarEl._bobAgentsStatusPaintKey = "";
        } catch (_error) {}
      }
      this.agentsStatusBarEl = null;
      this.agentsStatusBarLastModel = null;
    } catch (_error) {}
  }
}
