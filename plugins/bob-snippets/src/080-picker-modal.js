// Snippet Picker modal, plain-DOM preview well, and toggleable Ctrl+G Scope leader.
// Plain-DOM only: the preview well never touches MarkdownRenderer or embeds.
const SNIPPETS_PICKER_VISIBLE_ROWS = 5;
const SNIPPETS_CTRL_G_HINT_DELAY_MS = 260;
const SNIPPETS_PICKER_LEADER_OVERLAY_SELECTORS = ".modal, .prompt, .menu, .suggestion-container, .suggestion, .cm-tooltip-autocomplete, .hover-popover, .popover.hover-popover, .bob-copy-card, .bob-copy-card-modal, .bob-task-card, .bob-decay-card, .bob-key-card-modal, .bob-cm-sheet, [data-bob-command-mode], .bob-command-mode";

function snippetsPickerComposeSummary(entry) {
  const text = entry && typeof entry.text === "string" ? entry.text : "";
  return text.split("\n").join(" \u21b5 ");
}

function snippetsPickerStopCount(entry) {
  const stops = entry && Array.isArray(entry.stops_utf16) ? entry.stops_utf16 : [];
  let count = 0;
  for (const stop of stops) {
    if (stop && Number.isInteger(stop.index) && stop.index >= 1) count += 1;
  }
  return count;
}

function snippetsPickerIsTextControl(el, panelEl) {
  if (!el) return false;
  try {
    if (panelEl && typeof panelEl.contains === "function" && !panelEl.contains(el)) return false;
    const tag = String(el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if (el.isContentEditable === true) return true;
    if (typeof el.closest === "function" && el.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")) {
      return true;
    }
  } catch (error) {
    return false;
  }
  return false;
}

function snippetsPickerIsCtrlBracket(event) {
  if (!event || event.altKey || event.metaKey || event.shiftKey) return false;
  if (event.key === "Ctrl-[" || event.key === "ctrl-[") return true;
  return event.ctrlKey === true && (event.code === "BracketLeft" || event.key === "[" || event.key === "\u001b");
}

// Classify a picker key event. Returns one of:
// "close" | "insert" | "insert-capitalized" | "up" | "down" | "open-config" | "type" | "ignore"
function snippetsPickerClassifyKey(event, isTextControl) {
  if (!event || event.isComposing === true || event.keyCode === 229) return "ignore";
  const key = event.key;
  if (key === "Escape" || snippetsPickerIsCtrlBracket(event)) return "close";
  if (event.ctrlKey === true && (key === "e" || key === "E")) return "open-config";
  if (event.ctrlKey === true && (key === "n" || key === "N")) return "down";
  if (event.ctrlKey === true && (key === "p" || key === "P")) return "up";
  if (key === "ArrowDown") return "down";
  if (key === "ArrowUp") return "up";
  if (key === "Enter") {
    if (event.shiftKey === true) return "insert-capitalized";
    return "insert";
  }
  if (key === "Tab") return "insert";
  if ((key === "q" || key === "Q") && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (isTextControl) return "type";
    return "close";
  }
  return "ignore";
}

function snippetsPickerDisplayRow(row, query, options = {}) {
  if (!row) return null;
  const entry = snippetsDisplayEntry(row, query, options);
  if (!entry) return null;
  return {
    entry,
    trigger: entry.trigger,
    canonical: entry.canonical,
    summary: snippetsPickerComposeSummary(entry),
    stopCount: snippetsPickerStopCount(entry),
    pickerOnly: entry.direct_tab !== true,
    capitalized: Boolean(options && options.forceCapitalized),
  };
}

function snippetsPickerRankSnapshot(snapshot, query) {
  const rows = snapshot && Array.isArray(snapshot.canonicalRows) ? snapshot.canonicalRows : [];
  return snippetsRankPickerRows(rows, query);
}

function snippetsPickerCaptureOrigin(options = {}) {
  const docText = typeof options.docText === "string" ? options.docText : "";
  const from = Number.isInteger(options.selectionFrom) ? options.selectionFrom : docText.length;
  const to = Number.isInteger(options.selectionTo) ? options.selectionTo : from;
  const start = Math.max(0, Math.min(from, to, docText.length));
  const end = Math.max(0, Math.min(Math.max(from, to), docText.length));
  return Object.freeze({
    view: options.view || null,
    filePath: typeof options.filePath === "string" ? options.filePath : "",
    docLength: docText.length,
    selectionFrom: start,
    selectionTo: end,
    docSlicePreimage: docText.slice(start, end),
    sessionSnapshot: options.sessionSnapshot || null,
    catalogRevision: typeof options.catalogRevision === "string" ? options.catalogRevision : "",
  });
}

function snippetsPickerValidateOrigin(origin, current = {}) {
  if (!origin) return { ok: false, reason: "no-origin" };
  if (origin.view && current.view && origin.view !== current.view) {
    return { ok: false, reason: "view-changed" };
  }
  const filePath = typeof current.filePath === "string" ? current.filePath : "";
  if (origin.filePath !== filePath) return { ok: false, reason: "file-changed" };
  const docText = typeof current.docText === "string" ? current.docText : null;
  if (docText == null) return { ok: false, reason: "no-doc" };
  if (docText.length !== origin.docLength) return { ok: false, reason: "length-changed" };
  const slice = docText.slice(origin.selectionFrom, origin.selectionTo);
  if (slice !== origin.docSlicePreimage) return { ok: false, reason: "preimage-mismatch" };
  return { ok: true };
}

function snippetsPickerLineIndentFor(docText, offset) {
  const text = typeof docText === "string" ? docText : "";
  const safe = Math.max(0, Math.min(Number.isInteger(offset) ? offset : 0, text.length));
  const lineStart = text.lastIndexOf("\n", safe - 1) + 1;
  const lineEnd = text.indexOf("\n", safe);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  const match = line.match(/^[ \t]*/);
  return { lineText: line, indent: match ? match[0] : "", lineStart };
}

function snippetsPickerInsertPositionAllowed(entry, context = {}) {
  if (context.isFrontmatter === true) return { ok: false, reason: "frontmatter" };
  const lineText = typeof context.lineText === "string" ? context.lineText : "";
  const trimmed = lineText.trim();
  if (trimmed === "---" || trimmed === "+++") return { ok: false, reason: "frontmatter-delimiter" };
  const text = entry && typeof entry.text === "string" ? entry.text : "";
  if (text.includes("\n") && /^\s*```/.test(lineText)) {
    return { ok: false, reason: "fence-line" };
  }
  return { ok: true };
}

// Pure headless insert planner used by unit tests and the Obsidian fallback path.
// Returns { text, selectionFrom, selectionTo } against the origin document.
function snippetsPickerPlanInsert(entry, origin, docText, options = {}) {
  const text = typeof docText === "string" ? docText : "";
  const indentInfo = snippetsPickerLineIndentFor(text, origin.selectionFrom);
  const indented = snippetsApplyContinuationIndent(entry, indentInfo.indent);
  const rendered = indented && typeof indented.text === "string" ? indented.text : "";
  const before = text.slice(0, origin.selectionFrom);
  const after = text.slice(origin.selectionTo);
  const next = before + rendered + after;
  const stops = Array.isArray(indented.stops_utf16) ? indented.stops_utf16 : [];
  const numbered = stops.filter((stop) => Number.isInteger(stop.index) && stop.index >= 1);
  let selectionFrom = origin.selectionFrom + rendered.length;
  let selectionTo = selectionFrom;
  if (numbered.length > 0) {
    const first = numbered.slice().sort((a, b) => a.index - b.index)[0];
    selectionFrom = origin.selectionFrom + first.location;
    selectionTo = selectionFrom + first.length;
  } else if (Number.isInteger(indented.exit_utf16)) {
    selectionFrom = origin.selectionFrom + indented.exit_utf16;
    selectionTo = selectionFrom;
  }
  return { text: next, selectionFrom, selectionTo, rendered };
}

function snippetsPickerSetText(node, value) {
  if (!node) return;
  const text = value == null ? "" : String(value);
  if (typeof node.setText === "function") {
    node.setText(text);
    return;
  }
  node.textContent = text;
}

function snippetsPickerAppendText(parent, doc, value) {
  const text = value == null ? "" : String(value);
  if (!parent) return null;
  if (typeof parent.createSpan === "function") {
    const el = parent.createSpan({});
    snippetsPickerSetText(el, text);
    return el;
  }
  const ownerDoc = doc || (parent && parent.ownerDocument) || (typeof document !== "undefined" ? document : null);
  if (ownerDoc && typeof ownerDoc.createTextNode === "function" && typeof parent.appendChild === "function") {
    const node = ownerDoc.createTextNode(text);
    parent.appendChild(node);
    return node;
  }
  if (typeof parent.appendChild === "function" && typeof document === "undefined") {
    parent.appendChild({ nodeType: 3, textContent: text });
    return parent;
  }
  return null;
}

function snippetsPickerAppendBadge(parent, doc, label, className) {
  if (!parent) return null;
  let badge = null;
  if (typeof parent.createSpan === "function") {
    badge = parent.createSpan({ cls: className });
  } else {
    const ownerDoc = doc || (parent && parent.ownerDocument) || (typeof document !== "undefined" ? document : null);
    if (!ownerDoc || typeof ownerDoc.createElement !== "function") return null;
    badge = ownerDoc.createElement("span");
    badge.className = className;
    if (typeof parent.appendChild === "function") parent.appendChild(badge);
  }
  snippetsPickerSetText(badge, label);
  return badge;
}

function snippetsPickerClearChildren(node) {
  if (!node) return;
  if (typeof node.empty === "function") {
    node.empty();
    return;
  }
  while (node.firstChild && typeof node.removeChild === "function") {
    node.removeChild(node.firstChild);
  }
  if (Array.isArray(node.children)) node.children.length = 0;
  try {
    node.textContent = "";
  } catch (error) {
    // Fake DOM nodes without a setter are cleared above.
  }
}

// Render the full untruncated body with tabstop badges using text nodes only.
function snippetsPickerRenderPreview(container, entry, doc) {
  snippetsPickerClearChildren(container);
  if (!container || !entry) return;
  const text = typeof entry.text === "string" ? entry.text : "";
  const stops = (Array.isArray(entry.stops_utf16) ? entry.stops_utf16 : []).slice()
    .filter((stop) => stop && Number.isInteger(stop.location) && Number.isInteger(stop.length) && Number.isInteger(stop.index))
    .sort((a, b) => a.location - b.location || a.index - b.index);
  const ownerDoc = doc || (container && container.ownerDocument) || (typeof document !== "undefined" ? document : null);
  let cursor = 0;
  const emitText = (value) => {
    if (!value) return;
    snippetsPickerAppendText(container, ownerDoc, value);
  };
  for (const stop of stops) {
    const start = Math.max(0, Math.min(stop.location, text.length));
    const end = Math.max(start, Math.min(stop.location + stop.length, text.length));
    if (start > cursor) emitText(text.slice(cursor, start));
    if (stop.index === 0) {
      snippetsPickerAppendBadge(container, ownerDoc, "$0", "bob-snippets-preview-exit");
    } else if (stop.length > 0) {
      emitText(text.slice(start, end));
      snippetsPickerAppendBadge(container, ownerDoc, "$" + stop.index, "bob-snippets-preview-stop");
    } else {
      snippetsPickerAppendBadge(container, ownerDoc, "$" + stop.index, "bob-snippets-preview-stop");
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) emitText(text.slice(cursor));
  if (stops.length === 0) {
    // Plain entries with no stops render as literal text only.
  }
}

function snippetsPickerStatusLabel(status) {
  if (!status || typeof status !== "object") return "";
  if (status.kind === "stale") return "Stale \u00b7 reload failed";
  if (status.kind === "fallback") return "Fallback (-- only)";
  if (status.kind === "error") return "Catalog error";
  return "";
}

function snippetsCtrlGClassifyKey(event) {
  if (!event) return "ignore";
  if (event.key === "Escape" || snippetsPickerIsCtrlBracket(event)) return "cancel";
  if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === "s" || event.key === "S") return "insert";
    if (event.key === "r" || event.key === "R") return "reload";
    if (event.key === "q" || event.key === "Q") return "cancel";
  }
  return "cancel-unbound";
}

function snippetsCtrlGOverlayOpen(doc) {
  if (!doc || typeof doc.querySelector !== "function") return false;
  try {
    const found = doc.querySelector(SNIPPETS_PICKER_LEADER_OVERLAY_SELECTORS);
    if (!found) return false;
    if (found.hidden === true) return false;
    if (found.isConnected === false) return false;
    if (found.style && found.style.display === "none") return false;
    return true;
  } catch (error) {
    return false;
  }
}

function snippetsShouldArmCtrlGLeader(options = {}) {
  const settings = options.settings || {};
  if (settings.enableCtrlGLeader === false) return { ok: false, reason: "disabled" };
  const vimState = options.vimState === undefined ? null : options.vimState;
  if (vimState) {
    const insertOnly = snippetsIsVimInsertOnly(vimState);
    const normal = snippetsIsVimNormal(vimState);
    if (!insertOnly && !normal) return { ok: false, reason: "vim-visual" };
    if (snippetsHasPendingVimInput(vimState)) return { ok: false, reason: "vim-pending" };
  }
  const doc = options.doc || (typeof document !== "undefined" ? document : null);
  if (doc && snippetsCtrlGOverlayOpen(doc)) return { ok: false, reason: "overlay" };
  if (options.overlayOpen === true) return { ok: false, reason: "overlay" };
  return { ok: true };
}

function snippetsCreateCtrlGLeader(options = {}) {
  const getSettings = typeof options.getSettings === "function" ? options.getSettings : () => (options.settings || {});
  const openPicker = typeof options.openPicker === "function" ? options.openPicker : () => {};
  const reloadCatalog = typeof options.reloadCatalog === "function" ? options.reloadCatalog : () => {};
  const onCtrlG = typeof options.onCtrlG === "function" ? options.onCtrlG : null;
  const startTimer = options.setTimeout || (typeof setTimeout === "function" ? setTimeout : null);
  const cancelTimer = options.clearTimeout || (typeof clearTimeout === "function" ? clearTimeout : null);
  const state = {
    scope: null,
    rootScope: null,
    hintEl: null,
    hintTimer: null,
    keymap: null,
    app: options.app || null,
    disposed: false,
  };

  function clearHintTimer() {
    if (state.hintTimer != null && cancelTimer) {
      try {
        cancelTimer(state.hintTimer);
      } catch (error) {
        // Best-effort timer teardown.
      }
    }
    state.hintTimer = null;
  }

  function hideHint() {
    clearHintTimer();
    if (state.hintEl && typeof state.hintEl.remove === "function") {
      try {
        state.hintEl.remove();
      } catch (error) {
        // Hint teardown is best-effort.
      }
    }
    state.hintEl = null;
  }

  function showHint(doc) {
    if (state.hintEl || !doc || typeof doc.createElement !== "function") return;
    try {
      const host = doc.body || doc;
      const el = doc.createElement("div");
      el.className = "bob-snippets-ctrlg-hint";
      el.textContent = "\u2303G \u00b7 S insert snippet \u00b7 R reload catalog";
      if (typeof host.appendChild === "function") host.appendChild(el);
      state.hintEl = el;
    } catch (error) {
      state.hintEl = null;
    }
  }

  function pushScope() {
    const app = typeof state.app === "function" ? state.app() : state.app;
    const keymap = app && app.keymap;
    if (!keymap || typeof keymap.pushScope !== "function") return null;
    let ScopeCtor = null;
    if (typeof Scope === "function") {
      ScopeCtor = Scope;
    } else {
      try {
        ScopeCtor = app && app.scope && app.scope.constructor;
      } catch (error) {
        ScopeCtor = null;
      }
    }
    if (typeof ScopeCtor !== "function") return null;
    let scope = null;
    try {
      scope = new ScopeCtor(app.scope || undefined);
    } catch (error) {
      return null;
    }
    try {
      if (scope && typeof scope.register === "function") {
        scope.register(null, null, (event) => {
          handleLeaderKey(event);
          return false;
        });
      }
      keymap.pushScope(scope);
    } catch (error) {
      return null;
    }
    return scope;
  }

  function install() {
    if (state.disposed || state.rootScope) return Boolean(state.rootScope);
    if (!onCtrlG) return false;
    const app = typeof state.app === "function" ? state.app() : state.app;
    const keymap = app && app.keymap;
    if (!keymap || typeof keymap.pushScope !== "function") return false;
    let ScopeCtor = null;
    if (typeof Scope === "function") {
      ScopeCtor = Scope;
    } else {
      try {
        ScopeCtor = app && app.scope && app.scope.constructor;
      } catch (error) {
        ScopeCtor = null;
      }
    }
    if (typeof ScopeCtor !== "function") return false;
    let rootScope = null;
    try {
      rootScope = new ScopeCtor(app.scope || undefined);
      if (!rootScope || typeof rootScope.register !== "function") return false;
      rootScope.register(["Ctrl"], "g", (event) => {
        let handled = false;
        try {
          handled = onCtrlG(event) === true;
        } catch (error) {
          handled = false;
        }
        return handled ? false : true;
      });
      keymap.pushScope(rootScope);
    } catch (error) {
      if (rootScope && typeof keymap.popScope === "function") {
        try { keymap.popScope(rootScope); } catch (_) { /* Best-effort rollback. */ }
      }
      return false;
    }
    state.rootScope = rootScope;
    state.keymap = keymap;
    return true;
  }

  function popRootScope() {
    const scope = state.rootScope;
    const keymap = state.keymap;
    state.rootScope = null;
    if (!scope || !keymap || typeof keymap.popScope !== "function") return;
    try {
      keymap.popScope(scope);
    } catch (error) {
      // Teardown is best-effort.
    }
  }

  function popScope() {
    const app = typeof state.app === "function" ? state.app() : state.app;
    const keymap = app && app.keymap;
    const scope = state.scope;
    state.scope = null;
    if (!scope || !keymap || typeof keymap.popScope !== "function") return;
    try {
      keymap.popScope(scope);
    } catch (error) {
      // Scope teardown is best-effort.
    }
  }

  function cancel() {
    hideHint();
    popScope();
  }

  function handleLeaderKey(event) {
    const action = snippetsCtrlGClassifyKey(event);
    if (action === "insert") {
      cancel();
      try {
        openPicker();
      } catch (error) {
        // Picker open is best-effort.
      }
      return true;
    }
    if (action === "reload") {
      cancel();
      try {
        reloadCatalog();
      } catch (error) {
        // Reload is best-effort.
      }
      return true;
    }
    cancel();
    return true;
  }

  function arm(doc, meta = {}) {
    if (state.disposed) return false;
    const settings = getSettings() || {};
    const gate = snippetsShouldArmCtrlGLeader({ settings, doc, vimState: meta.vimState });
    if (!gate.ok) return false;
    cancel();
    state.scope = pushScope();
    if (!state.scope) return false;
    if (startTimer && doc) {
      state.hintTimer = startTimer(() => {
        state.hintTimer = null;
        if (!state.scope) return;
        const targetDoc = doc.ownerDocument || doc;
        showHint(targetDoc && typeof targetDoc.createElement === "function" ? targetDoc : doc);
      }, SNIPPETS_CTRL_G_HINT_DELAY_MS);
      if (state.hintTimer && typeof state.hintTimer.unref === "function") {
        try {
          state.hintTimer.unref();
        } catch (error) {
          // Timer unref is best-effort.
        }
      }
    }
    return true;
  }

  function dispose() {
    state.disposed = true;
    cancel();
    popRootScope();
  }

  return {
    state,
    install,
    arm,
    cancel,
    dispose,
    handleLeaderKey,
    showHint,
    hideHint,
  };
}

class SnippetsPickerModal extends SnippetsModal {
  constructor(app, plugin, options = {}) {
    super(app);
    this.plugin = plugin || null;
    this.options = options || {};
    this.snapshot = options.snapshot || null;
    this.status = options.status || null;
    this.settings = options.settings || snippetsDefaultSettings();
    this.origin = options.origin || null;
    this.onInsert = typeof options.onInsert === "function" ? options.onInsert : null;
    this.openConfig = typeof options.openConfig === "function" ? options.openConfig : null;
    this.rows = [];
    this.selectedIndex = 0;
    this.windowStart = 0;
    this.handledEvents = new WeakSet();
    this.scopeRef = null;
    this.inserted = false;
    this.query = "";
    this.searchInput = null;
    this.rowsEl = null;
    this.previewEl = null;
    this.bannerEl = null;
    this.statusEl = null;
    this.settled = false;
  }

  onOpen() {
    const contentEl = this.contentEl;
    if (!contentEl) return;
    if (typeof contentEl.empty === "function") contentEl.empty();
    if (this.modalEl && typeof this.modalEl.addClass === "function") {
      this.modalEl.addClass("bob-snippets-picker-modal");
    }
    const doc = (contentEl && contentEl.ownerDocument) || (typeof document !== "undefined" ? document : null);
    const wrap = (typeof contentEl.createDiv === "function")
      ? contentEl.createDiv({ cls: "bob-snippets-picker" })
      : contentEl;
    const header = wrap && typeof wrap.createDiv === "function"
      ? wrap.createDiv({ cls: "bob-snippets-picker-header" })
      : null;
    if (header) {
      const title = (typeof header.createDiv === "function")
        ? header.createDiv({ cls: "bob-snippets-picker-title" })
        : null;
      if (title) snippetsPickerSetText(title, "Insert snippet");
      this.statusEl = (typeof header.createDiv === "function")
        ? header.createDiv({ cls: "bob-snippets-picker-status" })
        : null;
      this.renderStatus();
    }
    if (wrap && typeof wrap.createEl === "function") {
      // bob-text: literal snippet picker filter
      this.searchInput = wrap.createEl("input", { cls: "bob-snippets-picker-search", attr: { type: "text", placeholder: "Type to filter snippets\u2026" } });
    } else if (doc && typeof doc.createElement === "function") {
      // bob-text: literal snippet picker filter
      this.searchInput = doc.createElement("input");
      this.searchInput.className = "bob-snippets-picker-search";
      if (typeof wrap.appendChild === "function") wrap.appendChild(this.searchInput);
    }
    if (this.searchInput) {
      if (typeof this.searchInput.addEventListener === "function") {
        this.searchInput.addEventListener("input", () => {
          this.query = typeof this.searchInput.value === "string" ? this.searchInput.value : "";
          this.selectedIndex = 0;
          this.windowStart = 0;
          this.renderRows();
        });
        this.searchInput.addEventListener("keydown", (event) => this.handleContentKey(event));
      }
      const focusTarget = this.searchInput;
      const focusFn = () => {
        try {
          if (!this.settled && typeof focusTarget.focus === "function") focusTarget.focus();
        } catch (error) {
          // Focus is best-effort in tests.
        }
      };
      if (typeof queueMicrotask === "function") queueMicrotask(focusFn);
      else if (typeof setTimeout === "function") setTimeout(focusFn, 0);
    }
    this.rowsEl = (wrap && typeof wrap.createDiv === "function")
      ? wrap.createDiv({ cls: "bob-snippets-picker-rows" })
      : null;
    this.previewEl = (wrap && typeof wrap.createDiv === "function")
      ? wrap.createDiv({ cls: "bob-snippets-picker-preview" })
      : null;
    this.bannerEl = (wrap && typeof wrap.createDiv === "function")
      ? wrap.createDiv({ cls: "bob-snippets-picker-banner" })
      : null;
    if (this.bannerEl) {
      if (this.bannerEl.style) this.bannerEl.style.display = "none";
      snippetsPickerSetText(this.bannerEl, "");
    }
    const footer = (wrap && typeof wrap.createDiv === "function")
      ? wrap.createDiv({ cls: "bob-snippets-picker-footer" })
      : null;
    if (footer) {
      snippetsPickerSetText(footer, "\u2191\u2193 navigate \u00b7 Enter insert \u00b7 ⇧Enter capitalized \u00b7 ^E config \u00b7 Esc close");
    }
    if (typeof this.scope === "object" && this.scope && typeof this.scope.register === "function") {
      try {
        // Obsidian prevents the default action for any scope handler returning false.
        this.scopeRef = this.scope.register(null, null, (event) => !this.handleScopeKey(event));
      } catch (error) {
        // Scope registration is best-effort; content keydown still works.
      }
    }
    if (wrap && typeof wrap.addEventListener === "function") {
      wrap.addEventListener("keydown", (event) => this.handleContentKey(event));
    }
    if (wrap && typeof wrap.addEventListener === "function") {
      wrap.addEventListener("click", (event) => {
        const target = event && event.target;
        const rowEl = target && typeof target.closest === "function"
          ? target.closest("[data-snippets-row]")
          : null;
        if (rowEl && typeof rowEl.getAttribute === "function") {
          const index = Number(rowEl.getAttribute("data-snippets-row"));
          if (Number.isInteger(index)) {
            this.choose(index, { capitalized: false });
          }
        }
      });
    }
    this.renderRows();
  }

  onClose() {
    this.settled = true;
    if (this.scopeRef != null) {
      this.scope?.unregister?.(this.scopeRef);
      this.scopeRef = null;
    }
    this.rows = [];
    this.searchInput = null;
    this.rowsEl = null;
    this.previewEl = null;
    this.bannerEl = null;
    this.statusEl = null;
    if (!this.inserted) {
      const editor = this.origin?.view?.editor;
      if (typeof editor?.cm?.focus === "function") editor.cm.focus();
      else editor?.focus?.();
    }
  }

  renderStatus() {
    if (!this.statusEl) return;
    const label = [
      snippetsPickerStatusLabel(this.status),
      this.snapshot?.requiresProject ? SNIPPETS_PROJECT_HINT : "",
    ].filter(Boolean).join(" · ");
    snippetsPickerSetText(this.statusEl, label);
    if (this.statusEl.style) {
      this.statusEl.style.display = label ? "" : "none";
    }
  }

  currentRanked() {
    return snippetsPickerRankSnapshot(this.snapshot, this.query);
  }

  renderRows() {
    this.rows = this.currentRanked().map((row) => snippetsPickerDisplayRow(row, this.query));
    this.selectedIndex = Math.max(0, Math.min(this.selectedIndex, this.rows.length - 1));
    this.renderWindow();
  }

  renderWindow() {
    const size = SNIPPETS_PICKER_VISIBLE_ROWS;
    const lastStart = Math.max(0, this.rows.length - size);
    this.windowStart = Math.max(this.selectedIndex - size + 1,
      Math.min(this.windowStart, this.selectedIndex, lastStart));
    if (!this.rowsEl) {
      this.renderPreview();
      return;
    }
    snippetsPickerClearChildren(this.rowsEl);
    const visible = this.rows.slice(this.windowStart, this.windowStart + size);
    for (let i = 0; i < visible.length; i += 1) {
      const display = visible[i];
      if (!display) continue;
      const index = this.windowStart + i;
      const selected = index === this.selectedIndex;
      const cls = "bob-snippets-picker-row" + (selected ? " is-selected" : "");
      let rowEl = null;
      if (typeof this.rowsEl.createDiv === "function") {
        rowEl = this.rowsEl.createDiv({ cls });
      } else {
        const doc = this.rowsEl.ownerDocument || (typeof document !== "undefined" ? document : null);
        if (!doc || typeof doc.createElement !== "function") continue;
        rowEl = doc.createElement("div");
        rowEl.className = cls;
        this.rowsEl.appendChild(rowEl);
      }
      if (rowEl && typeof rowEl.setAttribute === "function") {
        rowEl.setAttribute("data-snippets-row", String(index));
        rowEl.setAttribute("role", "option");
        rowEl.setAttribute("aria-selected", String(selected));
      }
      const triggerEl = rowEl && typeof rowEl.createSpan === "function"
        ? rowEl.createSpan({ cls: "bob-snippets-picker-trigger" })
        : null;
      if (triggerEl) snippetsPickerSetText(triggerEl, display.trigger);
      else if (rowEl) snippetsPickerAppendText(rowEl, rowEl.ownerDocument, display.trigger + " ");
      const summaryEl = rowEl && typeof rowEl.createSpan === "function"
        ? rowEl.createSpan({ cls: "bob-snippets-picker-summary" })
        : null;
      if (summaryEl) snippetsPickerSetText(summaryEl, display.summary);
      if (display.pickerOnly) {
        const pill = rowEl && typeof rowEl.createSpan === "function"
          ? rowEl.createSpan({ cls: "bob-snippets-picker-only" })
          : null;
        if (pill) snippetsPickerSetText(pill, "picker only");
      }
      const countEl = rowEl && typeof rowEl.createSpan === "function"
        ? rowEl.createSpan({ cls: "bob-snippets-picker-count" })
        : null;
      if (countEl) snippetsPickerSetText(countEl, "\u21e5 " + display.stopCount);
    }
    this.renderPreview();
  }

  renderPreview() {
    if (!this.previewEl) return;
    const active = this.rows[this.selectedIndex] || this.rows[0] || null;
    if (!active) {
      snippetsPickerSetText(this.previewEl, "No matching snippets.");
      return;
    }
    snippetsPickerRenderPreview(this.previewEl, active.entry, this.previewEl.ownerDocument);
  }

  showBanner(message) {
    if (!this.bannerEl) return;
    snippetsPickerSetText(this.bannerEl, message || "");
    if (this.bannerEl.style) {
      this.bannerEl.style.display = message ? "" : "none";
    }
  }

  moveSelection(delta) {
    const count = this.rows.length;
    if (count <= 0) return;
    this.selectedIndex = (this.selectedIndex + delta + count) % count;
    this.renderWindow();
  }

  handleScopeKey(event) {
    if (!event) return false;
    if (this.handledEvents.has(event)) return true;
    const panel = this.modalEl || this.containerEl || this.contentEl;
    const target = event.target || panel?.ownerDocument?.activeElement;
    const action = snippetsPickerClassifyKey(event, snippetsPickerIsTextControl(target, panel));
    if (action === "ignore" || action === "type") return false;
    this.handledEvents.add(event);
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    this.dispatchPickerAction(action, event);
    return true;
  }

  handleContentKey(event) {
    return this.handleScopeKey(event);
  }

  dispatchPickerAction(action, event) {
    if (action === "close") {
      this.close();
      return;
    }
    if (action === "up") {
      this.moveSelection(-1);
      return;
    }
    if (action === "down") {
      this.moveSelection(1);
      return;
    }
    if (action === "open-config") {
      if (this.openConfig) {
        try {
          this.openConfig();
        } catch (error) {
          // Config open is best-effort.
        }
      }
      return;
    }
    if (action === "insert" || action === "insert-capitalized") {
      const shiftCap = action === "insert-capitalized" ||
        (event && event.shiftKey === true && event.key === "Enter");
      this.choose(this.selectedIndex, { capitalized: shiftCap });
    }
  }

  choose(index, options = {}) {
    const ranked = this.currentRanked();
    const row = ranked[index] || ranked[0] || null;
    if (!row) {
      this.showBanner("No matching snippet.");
      return;
    }
    const display = snippetsPickerDisplayRow(row, this.query, { forceCapitalized: Boolean(options.capitalized) });
    if (!display || !display.entry) {
      this.showBanner("No matching snippet.");
      return;
    }
    if (!this.origin) {
      this.showBanner("The note changed while the picker was open.");
      return;
    }
    if (this.onInsert) {
      try {
        const outcome = this.onInsert(display.entry, { display, origin: this.origin, capitalized: Boolean(options.capitalized) });
        if (outcome && outcome.ok === false) {
          this.showBanner(outcome.message || "The note changed while the picker was open.");
          return;
        }
      } catch (error) {
        this.showBanner("The note changed while the picker was open.");
        return;
      }
      this.inserted = true;
    }
    this.close();
  }

  close() {
    this.settled = true;
    try {
      if (typeof super.close === "function" && super.close !== SnippetsPickerModal.prototype.close) {
        super.close();
        return;
      }
    } catch (error) {
      // Fall through to manual teardown in headless stubs.
    }
    try {
      this.onClose();
    } catch (error) {
      // Teardown is best-effort.
    }
  }
}
