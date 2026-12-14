// Shared reference home-picker controller (reparent-surfaces phase of
// plan:202612/ref_reparent_obsidian_gestures.md). All reference entry
// points — Ctrl+Shift+- on a library ref note, Ctrl+Shift+M on its managed
// reading-task embed, and the Ref Card's Lives under row — open this one
// picker through `api.openRefReparent(notePath, options)`. It shares the
// reparent-service candidates, preview, and commit handling from 174c/174d
// and reuses the Lives-under row presentation (kind, hue pip, current
// badge) and hue helpers from 298aa. Reference residence never issues
// `bob props` parent writes; every write is `bob ref reparent`.
//
// Guarantees, all covered by the picker tests:
// - debounced dry runs after candidate selection, with generation tokens
//   scoped to the note, route, picker instance, and bob path; stale
//   responses after change/close are dropped;
// - at most one mutation per gesture: Enter commits only the current
//   validated selection, double Enter is a single apply, and closing
//   cancels pending work;
// - open Markdown views on affected paths are saved before a CLI
//   preview/apply, and a failed save refuses without spawning;
// - the source context is revalidated after awaited work (the note still
//   exists, its parent is unchanged since the preview); nothing restores an
//   obsolete whole-note snapshot after a CLI write — the picker never
//   writes editor content at all;
// - after any reported apply the visible reference/task/property data is
//   refreshed; a transport timeout never claims nothing changed.
const REF_REPARENT_PICKER_API_VERSION = 1;
const REF_REPARENT_PICKER_PREVIEW_DEBOUNCE_MS = 150;
const REF_REPARENT_PICKER_ROW_LIMIT = 50;
const REF_REPARENT_PICKER_ACTION = "ref_reparent";

function refReparentPickerObsidianSetIcon() {
  try {
    const obsidian = require("obsidian");
    return obsidian && typeof obsidian.setIcon === "function" ? obsidian.setIcon : null;
  } catch (_) {
    return null;
  }
}

function refReparentPickerApplyIcon(el, name) {
  if (!el || !name) return;
  const setIcon = refReparentPickerObsidianSetIcon();
  if (typeof setIcon !== "function") return;
  try {
    setIcon(el, name);
  } catch (_) {}
}

// The capability-absent guidance shared by every entry point: a direct
// ref-parent write would be reverted, so the reading-task mover owns it.
function refReparentPickerFallbackNotice() {
  return "Changing where this reference lives here would be reverted — open its reading task and press Ctrl+Shift+M on it instead.";
}

// Exact library ref notes (`type: [[ref]]`, under `ref/`): the same rule
// the Ref Card species check applies (240t), reduced to the two facts the
// hotkey dispatchers can read. Hidden directories, asset bundles, and
// generated/conflict copies never qualify.
function refReparentPickerTypeNames(value) {
  try {
    if (Array.isArray(value)) return value.flatMap((part) => refReparentPickerTypeNames(part));
    if (typeof value !== "string") return [];
    let text = value.trim();
    if (!text) return [];
    if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
      text = text.slice(1, -1).trim();
    }
    if (text.startsWith("[[") && text.endsWith("]]") && /^\[\[[^\[\]]+\]\]$/.test(text)) {
      text = text.slice(2, -2).split("|")[0].split("#")[0].trim();
    } else if (text.startsWith("[") && text.endsWith("]")) {
      return text.slice(1, -1).split(",").flatMap((part) => refReparentPickerTypeNames(part));
    }
    if (text.startsWith("- ")) return refReparentPickerTypeNames(text.slice(2));
    if (text.startsWith("[[") && text.endsWith("]]")) {
      text = text.slice(2, -2).split("|")[0].split("#")[0].trim();
    }
    text = text.replace(/\.md$/i, "").trim().toLowerCase();
    return text ? [text] : [];
  } catch (_) {
    return [];
  }
}

function refReparentIsRefLibraryNote(path, frontmatter) {
  try {
    const key = String(path || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
    if (!key || !/^ref\//.test(key) || !/\.md$/i.test(key)) return false;
    for (const segment of key.split("/")) {
      if (!segment || segment.startsWith(".")) return false;
      if (segment === "_generated" || segment === "_templates" || segment === "_conflicts") return false;
      if (segment === "ref_history") return false;
      if (/\.assets$/i.test(segment)) return false;
    }
    const base = key.split("/").pop() || "";
    if (/\(conflict/i.test(base) || /conflicted copy/i.test(base) || /\.sync-conflict\./i.test(base)) return false;
    const fm = frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
    const names = refReparentPickerTypeNames(fm.type);
    return names.length === 1 && names[0] === "ref";
  } catch (_) {
    return false;
  }
}

// The current residence route from note frontmatter: a scalar parent only.
// Lists, duplicate keys, and missing parents read as "" so the dry run
// stays the authority and no current row is pinned.
function refReparentPickerCurrentParentRoute(frontmatter) {
  try {
    const fm = frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
    if (typeof fm.parent !== "string") return "";
    return refReparentRouteOf(fm.parent);
  } catch (_) {
    return "";
  }
}

function refReparentPickerFrontmatter(plugin, notePath) {
  try {
    const app = plugin && plugin.app;
    const vault = app && app.vault;
    const cache = app && app.metadataCache;
    if (!vault || !cache || typeof vault.getAbstractFileByPath !== "function") return {};
    const file = vault.getAbstractFileByPath(notePath);
    if (!file) return {};
    const entry = typeof cache.getFileCache === "function" ? cache.getFileCache(file) : null;
    return (entry && entry.frontmatter && typeof entry.frontmatter === "object") ? entry.frontmatter : {};
  } catch (_) {
    return {};
  }
}

function refReparentPickerNoteExists(plugin, notePath) {
  try {
    const vault = plugin && plugin.app && plugin.app.vault;
    if (!vault || typeof vault.getAbstractFileByPath !== "function") return false;
    return vault.getAbstractFileByPath(notePath) != null;
  } catch (_) {
    return false;
  }
}

// Hue for one residence row, through the Lives-under helper in 298aa so
// the picker pips match the Area/Project stage exactly.
function refReparentPickerHueFor(plugin, path) {
  try {
    if (typeof propertyEditorParentHueFor === "function") {
      return propertyEditorParentHueFor({ propertyPlugin: plugin, app: plugin && plugin.app }, path) || "";
    }
  } catch (_) {}
  return "";
}

function refReparentPickerPaintHue(item, hue) {
  const value = hue ? String(hue) : "";
  const attr = value
    ? { "data-hue": value, title: `Hue ${value}`, "aria-label": `Hue ${value}` }
    : {};
  item.createSpan({
    cls: value ? "bob-parent-row-hue" : "bob-parent-row-hue is-empty",
    attr,
  });
}

function refReparentPickerPaintRow(item, row, plugin) {
  let hue = "";
  try {
    hue = refReparentPickerHueFor(plugin, row && row.path);
  } catch (_) {
    hue = "";
  }
  refReparentPickerPaintHue(item, hue);
  const text = item.createDiv({ cls: "bob-ref-reparent-row-text" });
  text.createSpan({
    cls: "bob-parent-row-name",
    text: String((row && (row.basename || row.route)) || ""),
  });
  const parent = row && row.parent ? String(row.parent) : "";
  if (parent) {
    text.createDiv({ cls: "bob-ref-reparent-row-meta", text: `under ${parent}` });
  }
  const badges = item.createDiv({ cls: "bob-ref-reparent-row-badges" });
  const kind = String((row && row.kind) || "note");
  badges.createSpan({ cls: "bob-parent-row-kind", text: kind, attr: { "data-kind": kind } });
  if (row && row.current) {
    badges.createSpan({ cls: "bob-ref-reparent-chip is-current", text: "current" });
  }
  if (row && row.child) {
    badges.createSpan({ cls: "bob-ref-reparent-chip is-sub", text: "sub-project" });
  }
}

function refReparentPickerScrollSelected(item) {
  if (!item) return;
  if (typeof item.scrollIntoView === "function") {
    try {
      item.scrollIntoView({ block: "nearest" });
    } catch (_) {}
  }
  const align = () => {
    try {
      if (!item.isConnected) return;
      const parent = typeof item.closest === "function"
        ? item.closest(".bob-ref-reparent-results")
        : item.parentElement;
      if (!parent || typeof parent.getBoundingClientRect !== "function") return;
      if (typeof item.getBoundingClientRect !== "function") return;
      if (typeof parent.scrollTop !== "number") return;
      const itemBox = item.getBoundingClientRect();
      const parentBox = parent.getBoundingClientRect();
      if (itemBox.bottom > parentBox.bottom + 1) {
        parent.scrollTop += itemBox.bottom - parentBox.bottom;
      }
      const nextBox = item.getBoundingClientRect();
      const nextParent = parent.getBoundingClientRect();
      if (nextBox.top < nextParent.top - 1) {
        parent.scrollTop -= nextParent.top - nextBox.top;
      }
    } catch (_) {}
  };
  align();
  if (typeof requestAnimationFrame === "function") {
    try {
      requestAnimationFrame(align);
    } catch (_) {}
  }
}

// Revalidate the source context after awaited work: the note still exists
// and its parent is unchanged since the preview. Never restores anything.
function refReparentPickerRevalidate(plugin, session) {
  try {
    if (!refReparentPickerNoteExists(plugin, session.notePath)) {
      return { ok: false, message: "The reference note is gone; the move was not started." };
    }
    const now = refReparentPickerCurrentParentRoute(refReparentPickerFrontmatter(plugin, session.notePath));
    if (now !== session.previewParent) {
      return { ok: false, message: "The parent changed while the panel was open — close and try again." };
    }
    return { ok: true };
  } catch (_) {
    return { ok: false, message: "The reference could not be rechecked; the move was not started." };
  }
}

// Refresh visible reference/task/property data after any reported apply.
// Best-effort and guarded: every path is optional.
async function refReparentPickerRefresh(plugin, result, snapshots, notePath, previewResult) {
  let viewRefresh = { updated: 0, conflicts: [], failures: [] };
  try {
    if (typeof refReparentPickerRefreshOpenViews === "function") {
      const paths = new Set();
      const candidates = [result, previewResult].filter((value) => value && typeof value === "object");
      for (const candidate of candidates) {
        const sourcePath = notePath || candidate.notePath || "";
        if (typeof refReparentPickerRelatedPaths !== "function") {
          if (sourcePath) paths.add(String(sourcePath));
          continue;
        }
        for (const path of refReparentPickerRelatedPaths(sourcePath, candidate)) paths.add(path);
      }
      viewRefresh = await refReparentPickerRefreshOpenViews(plugin, [...paths], snapshots);
      if ((viewRefresh.conflicts && viewRefresh.conflicts.length) || (viewRefresh.failures && viewRefresh.failures.length)) {
        try {
          if (typeof Notice !== "undefined") new Notice("A note changed during the move or could not refresh; close and reopen it to see the saved result.");
        } catch (_) {}
      }
    }
  } catch (_) {}
  try {
    if (plugin && typeof plugin.propertyEditorRefreshDrawers === "function") plugin.propertyEditorRefreshDrawers();
  } catch (_) {}
  try {
    if (plugin && typeof plugin.scheduleRefNoteCardRefresh === "function") plugin.scheduleRefNoteCardRefresh();
  } catch (_) {}
  try {
    const workspace = plugin && plugin.app && plugin.app.workspace;
    if (workspace && typeof workspace.trigger === "function" && typeof TODAY_RELOAD_EVENT === "string") {
      workspace.trigger(TODAY_RELOAD_EVENT);
    }
  } catch (_) {}
  try {
    // This existing refresh fans out through the plan-block lane to ready
    // and dashboard lane badges. The Tasks event above asks open task query
    // panes to reload from the updated source/destination notes.
    if (plugin && typeof plugin.schedulePlanBlockRerender === "function") plugin.schedulePlanBlockRerender();
  } catch (_) {}
  return viewRefresh;
}

// --- Session: the shared controller behind every entry point ---

let refReparentPickerInstanceSeq = 0;

function refReparentPickerCreateSession(plugin, notePath, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const session = {
    id: (refReparentPickerInstanceSeq += 1),
    plugin,
    notePath,
    bobKey: "",
    currentParent: "",
    previewParent: "",
    query: typeof opts.initialQuery === "string" ? opts.initialQuery : "",
    snapshot: null,
    ranked: { rows: [], current: null, total: 0, query: "" },
    selectedIndex: -1,
    selectedRoute: "",
    epoch: 0,
    previewTimer: null,
    previewState: { status: "idle", route: "", epoch: 0, result: null },
    openViewConflict: null,
    committing: false,
    committed: false,
    closed: false,
    returnFocus: null,
    onDone: typeof opts.onDone === "function" ? opts.onDone : null,
    // A caller that only needs a home passes onChoose: nothing is previewed or moved.
    onChoose: typeof opts.onChoose === "function" ? opts.onChoose : null,
    title: typeof opts.title === "string" ? opts.title : "",
    subtitle: typeof opts.subtitle === "string" ? opts.subtitle : "",
    source: typeof opts.source === "string" ? opts.source : "",
    previewDelayMs: Number.isInteger(opts.previewDelayMs) ? opts.previewDelayMs : REF_REPARENT_PICKER_PREVIEW_DEBOUNCE_MS,
    schedule: typeof opts.schedule === "function" ? opts.schedule : ((fn, ms) => setTimeout(fn, ms)),
    announced: "",
  };
  try {
    session.bobKey = typeof plugin.refReparentBobKey === "function" ? plugin.refReparentBobKey() : "";
  } catch (_) {
    session.bobKey = "";
  }
  try {
    session.currentParent = refReparentPickerCurrentParentRoute(refReparentPickerFrontmatter(plugin, notePath));
    if (session.onChoose) session.currentParent = String(opts.currentParent || "");
    session.previewParent = session.currentParent;
  } catch (_) {}
  try {
    if (typeof document !== "undefined" && document.activeElement) session.returnFocus = document.activeElement;
  } catch (_) {
    session.returnFocus = null;
  }
  if (opts.returnFocus && typeof opts.returnFocus.focus === "function") session.returnFocus = opts.returnFocus;
  return session;
}

function refReparentPickerSelectableRows(session) {
  return (session.ranked.rows || []).filter((row) => row && row.disabled !== true);
}

function refReparentPickerRerank(session) {
  try {
    const ranked = typeof session.plugin.refReparentApi === "function"
      ? session.plugin.refReparentApi().rows(session.snapshot, { currentParent: session.currentParent, query: session.query, limit: REF_REPARENT_PICKER_ROW_LIMIT })
      : { rows: [], current: null, total: 0, query: "" };
    session.ranked = ranked && Array.isArray(ranked.rows) ? ranked : { rows: [], current: null, total: 0, query: "" };
  } catch (_) {
    session.ranked = { rows: [], current: null, total: 0, query: "" };
  }
  const selectable = refReparentPickerSelectableRows(session);
  const still = selectable.findIndex((row) => row.route === session.selectedRoute);
  if (still >= 0) {
    session.selectedIndex = session.ranked.rows.indexOf(selectable[still]);
  } else {
    const first = session.ranked.rows.findIndex((row) => row && row.disabled !== true);
    session.selectedIndex = first;
    session.selectedRoute = first >= 0 ? session.ranked.rows[first].route : "";
  }
}

function refReparentPickerSelectedRow(session) {
  const row = session.ranked.rows[session.selectedIndex];
  return row && row.disabled !== true ? row : null;
}

// A preview validates exactly one generation: the note, route, picker
// instance, and bob path it was scheduled for.
function refReparentPickerPreviewValid(session) {
  const state = session.previewState;
  const row = refReparentPickerSelectedRow(session);
  if (!row || state.status !== "ok" || !state.result) return false;
  if (state.route !== row.route) return false;
  if (state.epoch !== session.epoch) return false;
  if (state.notePath !== session.notePath || state.instanceId !== session.id) return false;
  try {
    if (state.bobKey !== (typeof session.plugin.refReparentBobKey === "function" ? session.plugin.refReparentBobKey() : "")) return false;
  } catch (_) {
    return false;
  }
  return true;
}

function refReparentPickerClearTimer(session) {
  try {
    if (session.previewTimer !== null && session.previewTimer !== undefined) clearTimeout(session.previewTimer);
  } catch (_) {}
  session.previewTimer = null;
}

async function refReparentPickerRunPreview(session, epoch, onPaint) {
  const plugin = session.plugin;
  const row = refReparentPickerSelectedRow(session);
  const paint = typeof onPaint === "function" ? onPaint : () => {};
  if (session.closed || epoch !== session.epoch || session.committed) return;
  if (!row) {
    session.previewState = { status: "idle", route: "", epoch, result: null, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
    paint();
    return;
  }
  if (session.openViewConflict) {
    session.previewState = {
      status: "failed", route: row.route, epoch, result: null,
      notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey,
      message: session.openViewConflict.message,
    };
    paint();
    return;
  }
  session.previewState = { status: "pending", route: row.route, epoch, result: null, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
  paint();
  const saved = await refReparentPickerSaveViews(plugin, [session.notePath]);
  if (session.closed || epoch !== session.epoch || session.committed) return;
  if (!saved || saved.ok !== true) {
    session.previewState = {
      status: "failed", route: row.route, epoch, result: null,
      notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey,
      message: (saved && saved.message) || "Open notes could not be saved; save them and try again.",
    };
    paint();
    return;
  }
  let result = null;
  try {
    result = await plugin.apiRefReparent(session.notePath, row.route, { dryRun: true });
  } catch (error) {
    result = { ok: false, status: "failed", code: "failed", message: (error && error.message) || "The preview failed." };
  }
  if (session.closed || epoch !== session.epoch || session.committed) return;
  if (result && (result.status === "previewed" || result.status === "unchanged")) {
    session.previewState = { status: "ok", route: row.route, epoch, result, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
  } else {
    session.previewState = { status: "failed", route: row.route, epoch, result, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
  }
  paint();
}

function refReparentPickerSchedulePreview(session, onPaint) {
  refReparentPickerClearTimer(session);
  if (session.onChoose) return;
  const epoch = session.epoch;
  session.previewTimer = session.schedule(() => {
    session.previewTimer = null;
    void refReparentPickerRunPreview(session, epoch, onPaint);
  }, session.previewDelayMs);
}

function refReparentPickerPreviewText(session) {
  const state = session.previewState;
  const row = refReparentPickerSelectedRow(session);
  if (session.onChoose) return { kind: "ready", text: !session.snapshot ? "Loading homes…" : row ? "" : "No home matches. Keep typing." };
  if (state.status === "pending" && state.route) return { kind: "checking", text: `Previewing a move under ${state.route}…` };
  if (state.status === "ok" && state.result) {
    try {
      const described = session.plugin.refReparentApi().describe(state.result);
      return { kind: "ready", text: [described.headline, ...described.lines].filter(Boolean).join("\n") };
    } catch (_) {
      return { kind: "ready", text: "Preview ready — Enter moves, Esc cancels." };
    }
  }
  if (state.status === "failed") {
    if (state.result) {
      try {
        const described = session.plugin.refReparentApi().describe(state.result);
        return { kind: "refusal", text: [described.headline, ...described.lines].filter(Boolean).join("\n") };
      } catch (_) {}
    }
    return { kind: "refusal", text: state.message || "The preview failed." };
  }
  if (!row) {
    if ((session.ranked.rows || []).length) return { kind: "ready", text: "That note already lives here — pick a new home or Esc to cancel." };
    return { kind: "ready", text: "No home matches — keep typing." };
  }
  return { kind: "ready", text: "Previewing… pick a home." };
}

const RefReparentPickerModalBase = typeof Modal === "function" ? Modal : class {};

class RefReparentPickerModal extends RefReparentPickerModalBase {
  constructor(app, plugin, session) {
    super(app);
    this.plugin = plugin;
    this.session = session;
    this.pickerOpen = false;
  }

  open() {
    if (this.pickerOpen) return this;
    this.pickerOpen = true;
    try {
      return super.open();
    } catch (error) {
      this.pickerOpen = false;
      throw error;
    }
  }

  close() {
    if (!this.pickerOpen) return super.close();
    this.pickerOpen = false;
    const session = this.session;
    if (session) {
      session.closed = true;
      session.epoch += 1;
      refReparentPickerClearTimer(session);
    }
    return super.close();
  }

  registerScopeKeys() {
    try {
      if (!this.scope || typeof this.scope.register !== "function") return;
      this.scope.register([], "Escape", () => {
        this.cancelPicker("esc");
        return false;
      });
      this.scope.register([], "q", (event) => {
        try {
          const panel = this.modalEl || this.contentEl;
          if (typeof bobCardTypesText === "function" && bobCardTypesText(event, panel)) return false;
        } catch (_) {}
        this.cancelPicker("q");
        return false;
      });
      this.scope.register(["Ctrl"], "[", () => {
        this.cancelPicker("ctrl-bracket");
        return false;
      });
    } catch (_) {}
  }

  onOpen() {
    const session = this.session;
    const host = this.contentEl;
    this.registerScopeKeys();
    if (!host) return;
    if (this.modalEl) {
      if (typeof this.modalEl.addClass === "function") this.modalEl.addClass("bob-ref-reparent-modal");
      else this.modalEl.classList?.add?.("bob-ref-reparent-modal");
    }
    if (typeof host.addClass === "function") host.addClass("bob-ref-reparent");
    else host.classList?.add?.("bob-ref-reparent");
    if (typeof host.empty === "function") host.empty();
    const doc = (host.ownerDocument) || (typeof document !== "undefined" ? document : null);
    const useObsidian = typeof host.createDiv === "function";
    const header = useObsidian ? host.createDiv({ cls: "bob-ref-reparent-header" }) : null;
    if (header) {
      const icon = header.createDiv({ cls: "bob-ref-reparent-header-icon", attr: { "aria-hidden": "true" } });
      refReparentPickerApplyIcon(icon, "network");
      const headerText = header.createDiv({ cls: "bob-ref-reparent-header-text" });
      headerText.createDiv({ cls: "bob-ref-reparent-title", text: session.title || "Change reference home" });
      const stem = session.notePath.split("/").pop().replace(/\.md$/i, "");
      headerText.createDiv({
        cls: "bob-ref-reparent-subtitle",
        text: session.subtitle || (session.currentParent ? `${stem} · now lives under ${session.currentParent}` : `${stem} · no current home recorded`),
      });
    }
    const search = useObsidian ? host.createDiv({ cls: "bob-ref-reparent-search" }) : null;
    this.inputEl = null;
    if (search) {
      const searchIcon = search.createDiv({ cls: "bob-ref-reparent-search-icon", attr: { "aria-hidden": "true" } });
      refReparentPickerApplyIcon(searchIcon, "search");
      // bob-text: literal reference home picker query
      this.inputEl = search.createEl("input", { cls: "bob-ref-reparent-input", attr: { type: "text", placeholder: "Type a home name…", "aria-label": "Type a home name" } });
      this.inputEl.value = session.query;
      this.inputEl.addEventListener("input", () => {
        session.query = String(this.inputEl.value || "");
        session.epoch += 1;
        session.previewState = { status: "idle", route: "", epoch: session.epoch, result: null, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
        refReparentPickerRerank(session);
        refReparentPickerSchedulePreview(session, () => this.paint());
        this.paint();
      });
      this.inputEl.addEventListener("keydown", (event) => this.handleKeydown(event));
    }
    this.statusEl = useObsidian ? host.createDiv({ cls: "bob-ref-reparent-status", attr: { role: "status", "aria-live": "polite" } }) : null;
    this.resultsEl = useObsidian ? host.createDiv({ cls: "bob-ref-reparent-results", attr: { role: "listbox", "aria-label": "Home notes" } }) : null;
    if (useObsidian) {
      const footer = host.createDiv({ cls: "bob-ref-reparent-footer" });
      for (const hint of [["↑↓", "navigate"], ["↵", session.onChoose ? "choose" : "move"], ["esc", "cancel"]]) {
        const group = footer.createDiv({ cls: "bob-ref-reparent-hint" });
        group.createEl("kbd", { text: hint[0] });
        group.createSpan({ cls: "bob-ref-reparent-hint-label", text: hint[1] });
      }
      if (typeof host.addEventListener === "function") host.addEventListener("keydown", (event) => this.handleKeydown(event));
      void doc;
    }
    this.paint();
    void this.refreshCandidates();
    if (this.inputEl && typeof this.inputEl.focus === "function") {
      const input = this.inputEl;
      try {
        (session.schedule || ((fn) => fn()))(() => {
          try {
            if (this.pickerOpen && this.inputEl === input) {
              input.focus();
              if (typeof input.select === "function") input.select();
            }
          } catch (_) {}
        }, 0);
      } catch (_) {}
    }
  }

  onClose() {
    if (this.modalEl) {
      try {
        if (typeof this.modalEl.removeClass === "function") this.modalEl.removeClass("bob-ref-reparent-modal");
        else this.modalEl.classList?.remove?.("bob-ref-reparent-modal");
      } catch (_) {}
    }
    const session = this.session;
    if (session && this.plugin && this.plugin.refReparentPickerActive === this) {
      try {
        this.plugin.refReparentPickerActive = null;
      } catch (_) {}
    }
    if (session && session.returnFocus && typeof session.returnFocus.focus === "function") {
      try {
        if (session.returnFocus.isConnected === false) return;
        if (typeof document !== "undefined" && document && typeof document.contains === "function") {
          try {
            if (!document.contains(session.returnFocus)) return;
          } catch (_) {}
        }
        session.returnFocus.focus();
      } catch (_) {}
    }
  }

  async refreshCandidates() {
    const session = this.session;
    if (!session || session.closed) return;
    this.paint();
    let snapshot = null;
    try {
      snapshot = await session.plugin.refReparentLoadCandidates();
    } catch (_) {
      snapshot = null;
    }
    if (!session || session.closed) return;
    session.snapshot = snapshot;
    refReparentPickerRerank(session);
    refReparentPickerSchedulePreview(session, () => this.paint());
    this.paint();
  }

  paint() {
    const session = this.session;
    if (!session || !this.resultsEl) return;
    const rows = session.ranked.rows || [];
    this.resultsEl.empty();
    rows.forEach((row, index) => {
      const selected = index === session.selectedIndex;
      const attr = { role: "option", "aria-selected": selected ? "true" : "false" };
      if (row.disabled) attr["aria-disabled"] = "true";
      const item = this.resultsEl.createDiv({
        cls: `bob-ref-reparent-row${selected ? " is-selected" : ""}${row.disabled ? " is-current" : ""}`,
        attr,
      });
      refReparentPickerPaintRow(item, row, this.plugin);
      if (selected) refReparentPickerScrollSelected(item);
      if (typeof item.addEventListener === "function") {
        item.addEventListener("click", () => {
          if (row.disabled) return;
          session.selectedIndex = index;
          session.selectedRoute = row.route;
          if (session.onChoose) {
            void this.commitSelection();
            return;
          }
          session.epoch += 1;
          session.previewState = { status: "idle", route: "", epoch: session.epoch, result: null, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
          refReparentPickerSchedulePreview(session, () => this.paint());
          this.paint();
        });
      }
    });
    if (this.statusEl) {
      const preview = refReparentPickerPreviewText(session);
      if (typeof this.statusEl.empty === "function") this.statusEl.empty();
      if (typeof this.statusEl.setAttribute === "function") this.statusEl.setAttribute("data-kind", preview.kind);
      if (typeof this.statusEl.setText === "function") this.statusEl.setText(preview.text);
      else this.statusEl.textContent = preview.text;
    }
  }

  moveSelection(delta) {
    const session = this.session;
    const rows = session.ranked.rows || [];
    if (!rows.length) return;
    let next = session.selectedIndex;
    for (let step = 0; step < rows.length; step += 1) {
      next = (next + delta + rows.length) % rows.length;
      if (rows[next] && rows[next].disabled !== true) break;
    }
    if (rows[next] && rows[next].disabled !== true && next !== session.selectedIndex) {
      session.selectedIndex = next;
      session.selectedRoute = rows[next].route;
      session.epoch += 1;
      session.previewState = { status: "idle", route: "", epoch: session.epoch, result: null, notePath: session.notePath, instanceId: session.id, bobKey: session.bobKey };
      refReparentPickerSchedulePreview(session, () => this.paint());
      this.paint();
    }
  }

  handleKeydown(event) {
    const session = this.session;
    if (!event || !session || session.closed) return;
    const inInput = Boolean(event.target && typeof event.target.closest === "function"
      ? event.target.closest("input,select,textarea,[contenteditable]")
      : /^(INPUT|SELECT|TEXTAREA)$/.test((event.target && event.target.tagName) || "") || (event.target && event.target.isContentEditable === true));
    const hasCtrl = event.ctrlKey === true;
    const hasMeta = event.metaKey === true;
    const hasAlt = event.altKey === true;
    if (hasCtrl && !hasMeta && !hasAlt && (event.code === "BracketLeft" || event.key === "[")) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.cancelPicker("ctrl-bracket");
      return;
    }
    if (!hasCtrl && !hasMeta && !hasAlt && (event.key === "q" || event.key === "Q") && !inInput) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.cancelPicker("q");
      return;
    }
    if (event.key === "ArrowDown" && !inInput) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      this.moveSelection(1);
      return;
    }
    if (event.key === "ArrowUp" && !inInput) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      this.moveSelection(-1);
      return;
    }
    if (inInput && !hasCtrl && !hasMeta && !hasAlt && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.moveSelection(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      void this.commitSelection();
    }
  }

  cancelPicker(_kind) {
    const session = this.session;
    if (session) {
      session.closed = true;
      session.epoch += 1;
      refReparentPickerClearTimer(session);
    }
    try {
      this.close();
    } catch (_) {}
  }

  announce(message) {
    const session = this.session;
    if (session) session.announced = String(message || "");
    try {
      if (typeof Notice !== "undefined") new Notice(message);
    } catch (_) {}
  }

  async commitSelection() {
    const session = this.session;
    const plugin = this.plugin;
    if (!session || session.closed || session.committing || session.committed) return false;
    if (session.openViewConflict) {
      this.announce(session.openViewConflict.message);
      return false;
    }
    const row = refReparentPickerSelectedRow(session);
    if (!row) {
      if (session.onChoose) return false;
      const current = session.ranked && session.ranked.current ? session.ranked.current.route : session.currentParent;
      if (current) {
        const stem = session.notePath.split("/").pop().replace(/\.md$/i, "");
        this.announce(`${stem} already lives under ${current}.`);
      }
      return false;
    }
    if (session.onChoose) {
      session.committed = true;
      this.close();
      session.onChoose(row.route);
      return true;
    }
    if (!refReparentPickerPreviewValid(session)) {
      refReparentPickerSchedulePreview(session, () => this.paint());
      session.announced = "Previewing that home — Enter again to move.";
      this.paint();
      return false;
    }
    session.committing = true;
    this.paint();
    try {
      const prechecked = refReparentPickerRevalidate(plugin, session);
      if (!prechecked.ok) {
        this.announce(prechecked.message);
        return false;
      }
      const affectedPaths = refReparentPickerRelatedPaths(session.notePath, session.previewState.result);
      const saved = await refReparentPickerSaveViews(plugin, affectedPaths);
      // A close while saving cancels before any CLI write starts.
      if (session.closed) return false;
      if (!saved || saved.ok !== true) {
        this.announce((saved && saved.message) || "Open notes could not be saved; save them and try again.");
        return false;
      }
      const savedViewSnapshots = typeof refReparentPickerSnapshotOpenViews === "function"
        ? refReparentPickerSnapshotOpenViews(plugin, affectedPaths)
        : [];
      // Revalidate identity, parent, route, generation, capability and
      // preview after the awaited saves: a changed source or selection
      // needs a fresh preview, never the old choice.
      const postchecked = refReparentPickerRevalidate(plugin, session);
      if (!postchecked.ok) {
        this.announce(postchecked.message);
        return false;
      }
      if (!refReparentPickerPreviewValid(session)) {
        refReparentPickerSchedulePreview(session, () => this.paint());
        this.announce("That home changed while saving — previewing again. Enter again to move.");
        this.paint();
        return false;
      }
      try {
        const availability = typeof plugin.refReparentPickerAvailability === "function"
          ? plugin.refReparentPickerAvailability()
          : (typeof plugin.refReparentAvailability === "function" ? plugin.refReparentAvailability() : { available: true });
        if (!availability || availability.available !== true) {
          this.announce((availability && availability.message) || "Checking whether bob can change where references live.");
          return false;
        }
      } catch (_) {}
      if (session.closed) return false;
      session.epoch += 1;
      let result = null;
      try {
        result = await plugin.apiRefReparent(session.notePath, row.route, { dryRun: false });
      } catch (error) {
        result = { ok: false, status: "failed", code: "failed", message: (error && error.message) || "The move failed." };
      }
      const wasClosed = session.closed === true;
      let described = null;
      try {
        described = plugin.refReparentApi().describe(result);
      } catch (_) {
        described = null;
      }
      // Closing during an already-started apply cannot cancel the CLI:
      // process the result and refresh even when the modal closed, without
      // reopening a stale modal or stealing focus. Uncertainty stays
      // distinct from success; never retry or restore over an applied move.
      this.announce(described ? described.toast : "The move finished.");
      if (wasClosed) {
        try {
          if (result && result.refresh === true) {
            await refReparentPickerRefresh(plugin, result, savedViewSnapshots, session.notePath, session.previewState.result);
          }
        } catch (_) {}
        if (result && result.refresh === true) session.committed = true;
        const done = session.onDone;
        if (typeof done === "function") {
          try {
            done(result);
          } catch (_) {}
        }
        return Boolean(result && result.ok === true);
      }
      // Only a reported apply closes the picker: a refusal or failure
      // keeps it open on the announced reason so another home can be
      // picked without reopening.
      if (!result || result.refresh !== true) {
        this.paint();
        return false;
      }
      try {
        await refReparentPickerRefresh(plugin, result, savedViewSnapshots, session.notePath, session.previewState.result);
      } catch (_) {}
      session.committed = true;
      const done = session.onDone;
      try {
        this.close();
      } catch (_) {}
      if (typeof done === "function") {
        try {
          done(result);
        } catch (_) {}
      }
      return Boolean(result && result.ok === true);
    } finally {
      session.committing = false;
    }
  }
}

class BobLedgerToolsRefReparentPickerMixin {
  refReparentPickerAvailability() {
    try {
      if (typeof this.refReparentAvailability === "function") return this.refReparentAvailability();
    } catch (_) {}
    return { available: false, status: "unknown", message: "", key: "" };
  }

  refReparentPickerActiveModal() {
    try {
      return this.refReparentPickerActive || null;
    } catch (_) {
      return null;
    }
  }

  // The single shared opener for every reference entry point. Synchronous
  // and never throws: returns the picker modal, or false when the gesture
  // cannot start (bad path, not a library ref, capability unconfirmed, or
  // no desktop). Callers show their own guidance when it returns false.
  refReparentOpenPicker(notePath, options = {}) {
    try {
      const opts = options && typeof options === "object" ? options : {};
      const path = refReparentNotePath(notePath);
      if (!path) return false;
      if (typeof this.refReparentIsDesktop === "function" && !this.refReparentIsDesktop()) return false;
      const availability = this.refReparentPickerAvailability();
      if (!availability || availability.available !== true) return false;
      if (!refReparentIsRefLibraryNote(path, refReparentPickerFrontmatter(this, path))) return false;
      const active = this.refReparentPickerActiveModal();
      if (active && active.pickerOpen === true) {
        try {
          if (active.inputEl && typeof active.inputEl.focus === "function") active.inputEl.focus();
        } catch (_) {}
        return true;
      }
      const session = refReparentPickerCreateSession(this, path, opts);
      if (typeof refReparentPickerFindViewConflict === "function") {
        session.openViewConflict = refReparentPickerFindViewConflict(this, [path]);
      }
      const modal = new RefReparentPickerModal(this.app, this, session);
      try {
        this.refReparentPickerActive = modal;
      } catch (_) {}
      modal.open();
      return modal.pickerOpen === true ? modal : false;
    } catch (_) {
      return false;
    }
  }

  teardownRefReparentPicker() {
    try {
      const active = this.refReparentPickerActiveModal();
      this.refReparentPickerActive = null;
      if (active && active.pickerOpen === true) active.close();
    } catch (_) {}
    try {
      refReparentPickerInstanceSeq += 1;
    } catch (_) {}
  }
}
