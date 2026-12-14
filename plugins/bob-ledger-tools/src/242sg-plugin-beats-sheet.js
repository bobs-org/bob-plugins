// Keyboard-first Beats sheet. Opens on the caret's section, paints from the
// cached plan, and queues place / later / cut / undo through the shared
// writer. Esc, q, and Ctrl+[ close; Enter jumps then closes.
const BeatsSheetModalBase = typeof albumSchemaCardModalBase === "function"
  ? albumSchemaCardModalBase()
  : class BeatsSheetFallback {
    constructor(app) { this.app = app; }
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); }
  };

const BEATS_SHEET_MOBILE_NOTICE = "The Beats sheet is desktop only.";
const BEATS_SHEET_MISSING_NOTICE = "Open a bound post, one of its records, or its album to work the beats.";

class BeatsSheetModal extends BeatsSheetModalBase {
  constructor(app, options = {}) {
    super(app);
    this.beatsPlugin = options.plugin || null;
    this.beatsTarget = options.target || null;
    this.beatsPlan = options.plan || this.beatsTarget?.plan || null;
    this.beatsNotePath = this.beatsTarget?.notePath || this.beatsPlan?.note || "";
    this.beatsSourcePath = this.beatsTarget?.sourcePath || this.beatsNotePath;
    this.beatsSnapshot = options.snapshot || null;
    this.beatsRestore = options.restore !== false;
    this.filter = "";
    this.layer = null;
    this.confirm = null;
    this.closed = false;
    this.composing = false;
    this.scrollFocused = false;
    this.unsubscribeAlbum = null;
    this.unsubscribeQueue = null;
    const opening = this.beatsPlan
      ? beatsSheetOpening(this.beatsPlan, {
        stem: this.beatsTarget?.stem || "",
        section: this.beatsTarget?.section || "",
      })
      : { focused: "", expanded: new Set() };
    this.focused = opening.focused;
    this.expanded = opening.expanded;
    if (!this.contentEl) {
      const doc = options.doc || app?.document || (typeof document !== "undefined" ? document : null);
      this.contentEl = doc?.createElement?.("div") || { children: [], appendChild() {}, querySelector() { return null; }, querySelectorAll() { return []; } };
      this.modalEl = this.contentEl;
      this.containerEl = this.contentEl;
    }
  }

  open() {
    if (typeof super.open === "function") return super.open();
    this.onOpen();
  }

  close() {
    if (this.closed) return;
    this.onClose();
    try { if (typeof super.close === "function") super.close(); } catch (_) {}
  }

  beatsQueue() {
    return this.beatsPlan ? beatsSheetQueue(this.beatsPlugin, this.beatsPlan) : null;
  }

  beatsFreshPlan() {
    const target = beatsSheetResolve(this.beatsPlugin, { path: this.beatsSourcePath, stem: this.focused });
    if (target?.plan) {
      this.beatsPlan = target.plan;
      this.beatsNotePath = target.notePath;
      this.beatsTarget = { ...this.beatsTarget, ...target, stem: this.focused || target.stem };
    }
    return this.beatsPlan;
  }

  beatsUi() {
    const plan = this.beatsFreshPlan();
    const queue = this.beatsQueue();
    if (plan && queue) beatsSheetSettleOverlay(queue, plan);
    const overlay = queue ? beatsSheetOverlayMap(queue) : new Map();
    return {
      expanded: this.expanded,
      overlay,
      busy: queue?.busy === true || queue?.pumping === true,
      refusal: queue?.refusal || null,
      notice: queue?.notice || null,
      undo: queue?.undo || null,
      focused: this.focused,
      filter: this.filter,
      layer: this.layer,
      confirm: this.confirm,
      onToggle: (value) => {
        if (!this.expanded.delete(value)) this.expanded.add(value);
        this.paintBeatsSheet();
      },
      onJump: (section) => {
        try { cabinetBeatsJump(this.beatsPlugin, this.beatsNotePath, section); } catch (_) {}
      },
      onStatus: (beat, status) => { this.beatsStatus(beat, status); },
      onOpen: (beat, event) => { this.beatsOpen(beat, event); },
      onMoreAttention: () => {},
      onNotice: (key) => {
        if (key === "stop") beatsSheetStopWaiting(this.beatsPlugin, this.beatsPlan);
        else this.beatsUndo();
      },
      onFooter: (key) => this.beatsFooter(key),
      onConfirm: (ok) => this.beatsConfirm(ok),
    };
  }

  paintBeatsSheet() {
    const host = this.contentEl;
    const doc = host?.ownerDocument || this.app?.document;
    const plan = this.beatsFreshPlan();
    if (!host || !doc || !plan) return false;
    beatsSheetPaint(doc, host, plan, this.beatsUi());
    if (this.layer === "filter") beatsSheetFocusFilter(host);
    if (this.scrollFocused) {
      this.scrollFocused = false;
      try { beatsSheetFocusedRow(host, this.focused)?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
    }
    return true;
  }

  beatsListed() {
    return this.beatsPlan ? beatsSheetBeats(this.beatsPlan, this.filter) : [];
  }

  beatsFocus(stem, options = {}) {
    if (!stem) return;
    this.focused = stem;
    const section = this.beatsPlan ? beatsSheetSectionOf(this.beatsPlan, stem) : null;
    if (section) this.expanded.add(section.value);
    this.scrollFocused = options.scroll === true;
    this.paintBeatsSheet();
  }

  beatsMove(delta) {
    const next = beatsSheetMove(this.beatsListed(), this.focused, delta);
    this.beatsFocus(next, { scroll: true });
  }

  beatsMoveSection(delta) {
    const next = beatsSheetMoveSection(this.beatsListed(), this.focused, delta);
    this.beatsFocus(next, { scroll: true });
  }

  beatsCurrent() {
    return this.beatsPlan?.byStem.get(this.focused) || null;
  }

  beatsStatus(beat, status) {
    if (!beat || !this.beatsPlan) return;
    this.focused = beat.stem;
    beatsSheetEnqueueStatus(this.beatsPlugin, this.beatsPlan, beat, status);
  }

  beatsPlace() {
    const beat = this.beatsCurrent();
    if (!beat) return;
    const queue = this.beatsQueue();
    const overlay = queue?.overlay;
    this.beatsStatus(beat, beatsSheetPlaceStatus(beat, overlay));
  }

  beatsPark(parked) {
    const beat = this.beatsCurrent();
    if (!beat) return;
    const queue = this.beatsQueue();
    this.beatsStatus(beat, beatsSheetToggleStatus(beat, parked, queue?.overlay));
  }

  beatsPlaceAll() {
    const beat = this.beatsCurrent();
    if (!beat || !this.beatsPlan) return;
    const overlay = this.beatsQueue()?.overlay;
    const gesture = beatsSheetPlaceAll(this.beatsPlan, beat, overlay);
    if (gesture.kind === "empty") {
      const queue = this.beatsQueue();
      if (queue) queue.notice = { text: `Nothing left to place in “${gesture.title}”` };
      this.paintBeatsSheet();
      return;
    }
    if (gesture.kind === "single") {
      beatsSheetEnqueuePlaceAll(this.beatsPlugin, this.beatsPlan, gesture);
      return;
    }
    this.layer = "confirm";
    this.confirm = { gesture, prompt: beatsSheetPlacePrompt(gesture) };
    this.paintBeatsSheet();
  }

  beatsConfirm(ok) {
    const gesture = this.confirm?.gesture;
    this.layer = null;
    this.confirm = null;
    if (ok && gesture) beatsSheetEnqueuePlaceAll(this.beatsPlugin, this.beatsPlan, gesture);
    this.paintBeatsSheet();
  }

  beatsUndo() {
    if (!this.beatsPlan) return;
    beatsSheetUndo(this.beatsPlugin, this.beatsPlan);
  }

  beatsOpen(beat, event) {
    const row = beat || this.beatsCurrent();
    if (!row) return;
    try { this.beatsPlugin?.homeCardOpenPath?.(row.path, this.beatsNotePath, event); } catch (_) {}
  }

  beatsJumpAndClose() {
    this.beatsRestore = false;
    try { beatsSheetJump(this.beatsPlugin, this.beatsNotePath, this.beatsPlan, this.focused); } catch (_) {}
    this.close();
  }

  beatsFilterOpen() {
    this.layer = "filter";
    this.paintBeatsSheet();
    beatsSheetFocusFilter(this.contentEl);
  }

  beatsHelpToggle() {
    this.layer = this.layer === "help" ? null : "help";
    this.paintBeatsSheet();
  }

  beatsFooter(key) {
    if (key === "footer:place") return this.beatsPlace();
    if (key === "footer:place-all") return this.beatsPlaceAll();
    if (key === "footer:later") return this.beatsPark("later");
    if (key === "footer:cut") return this.beatsPark("cut");
    if (key === "footer:undo") return this.beatsUndo();
    if (key === "footer:open") return this.beatsOpen();
    if (key === "footer:jump") return this.beatsJumpAndClose();
    if (key === "footer:filter") return this.beatsFilterOpen();
    if (key === "footer:help") return this.beatsHelpToggle();
  }

  beatsBackOut() {
    if (this.layer === "confirm") {
      this.layer = null;
      this.confirm = null;
      this.paintBeatsSheet();
      return;
    }
    if (this.layer === "help") {
      this.layer = null;
      this.paintBeatsSheet();
      return;
    }
    if (this.layer === "filter") {
      if (this.filter) {
        this.filter = "";
        this.paintBeatsSheet();
        return;
      }
      this.layer = null;
      this.paintBeatsSheet();
      return;
    }
    this.close();
  }

  beatsInFilter(event) {
    try {
      return Boolean(event?.target?.closest?.("[data-beats-input='filter']"));
    } catch (_) {
      return false;
    }
  }

  beatsOnKeyDown(event) {
    if (this.closed || !event || event.isComposing || this.composing) return;
    const closeKind = typeof bobCardCloseKey === "function" ? bobCardCloseKey(event) : null;
    if (closeKind === "escape" || closeKind === "ctrl-bracket" || (closeKind === "q" && !this.beatsInFilter(event))) {
      event.preventDefault?.();
      event.stopPropagation?.();
      this.beatsBackOut();
      return;
    }
    if (this.layer === "confirm") {
      if (event.key === "Enter" || event.key === "P") {
        event.preventDefault?.();
        this.beatsConfirm(true);
      }
      return;
    }
    if (this.layer === "help") {
      if (event.key === "?" || event.key === "Enter") {
        event.preventDefault?.();
        this.beatsHelpToggle();
      }
      return;
    }
    const ctrl = event.ctrlKey === true && event.altKey !== true && event.metaKey !== true;
    if (this.beatsInFilter(event)) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp"
          || (ctrl && (event.key === "n" || event.key === "N" || event.key === "p" || event.key === "P"))) {
        event.preventDefault?.();
        this.beatsMove(event.key === "ArrowUp" || event.key === "p" || event.key === "P" ? -1 : 1);
      }
      return;
    }
    const key = event.key;
    if (key === "j" || key === "ArrowDown" || (ctrl && (key === "n" || key === "N"))) {
      event.preventDefault?.();
      this.beatsMove(1);
      return;
    }
    if (key === "k" || key === "ArrowUp" || (ctrl && (key === "p" || key === "P"))) {
      event.preventDefault?.();
      this.beatsMove(-1);
      return;
    }
    if (key === "Tab") {
      event.preventDefault?.();
      this.beatsMoveSection(event.shiftKey ? -1 : 1);
      return;
    }
    if (key === "p") { event.preventDefault?.(); this.beatsPlace(); return; }
    if (key === "P") { event.preventDefault?.(); this.beatsPlaceAll(); return; }
    if (key === "l") { event.preventDefault?.(); this.beatsPark("later"); return; }
    if (key === "x") { event.preventDefault?.(); this.beatsPark("cut"); return; }
    if (key === "u") { event.preventDefault?.(); this.beatsUndo(); return; }
    if (key === "o") { event.preventDefault?.(); this.beatsOpen(); return; }
    if (key === "Enter") { event.preventDefault?.(); this.beatsJumpAndClose(); return; }
    if (key === "/") { event.preventDefault?.(); this.beatsFilterOpen(); return; }
    if (key === "?") { event.preventDefault?.(); this.beatsHelpToggle(); }
  }

  beatsOnClick(event) {
    const row = event?.target?.closest?.("[data-beat]");
    if (row?.getAttribute) {
      const stem = row.getAttribute("data-beat");
      if (stem && stem !== this.focused) this.beatsFocus(stem);
    }
  }

  beatsOnInput(event) {
    const input = event?.target?.closest?.("[data-beats-input='filter']");
    if (!input) return;
    this.filter = String(input.value || "");
    const listed = this.beatsListed();
    if (listed.length && !listed.some((row) => row.beat.stem === this.focused)) {
      this.focused = listed[0].beat.stem;
      const section = beatsSheetSectionOf(this.beatsPlan, this.focused);
      if (section) this.expanded.add(section.value);
    }
    this.paintBeatsSheet();
  }

  onEscapeKey(event) {
    event?.preventDefault?.();
    this.beatsBackOut();
    return false;
  }

  onOpen() {
    try {
      this.modalEl?.classList?.add?.("bob-beats-sheet-modal");
      this.modalEl?.addClass?.("bob-beats-sheet-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", "Beats");
      this.contentEl?.classList?.add?.("bob-beats-sheet-host");
      this.contentEl?.addClass?.("bob-beats-sheet-host");
      if (this.modalEl?.style) {
        this.modalEl.style.width = "min(44rem, calc(100vw - 2rem))";
        this.modalEl.style.maxWidth = "calc(100vw - 2rem)";
      }
    } catch (_) {}
    this.paintBeatsSheet();
    this.beatsClickListener = (event) => this.beatsOnClick(event);
    this.beatsKeyListener = (event) => this.beatsOnKeyDown(event);
    this.beatsInputListener = (event) => this.beatsOnInput(event);
    try { this.contentEl?.addEventListener?.("click", this.beatsClickListener); } catch (_) {}
    try { this.contentEl?.addEventListener?.("keydown", this.beatsKeyListener); } catch (_) {}
    try { this.contentEl?.addEventListener?.("input", this.beatsInputListener); } catch (_) {}
    try { this.contentEl?.addEventListener?.("compositionstart", () => { this.composing = true; }); } catch (_) {}
    try { this.contentEl?.addEventListener?.("compositionend", () => { this.composing = false; }); } catch (_) {}
    try {
      if (typeof bobCardWireCloseKeys === "function") {
        bobCardWireCloseKeys(this, { backOut: () => this.beatsBackOut() });
      }
    } catch (_) {}
    try {
      const root = this.modalEl?.ownerDocument || this.contentEl?.ownerDocument;
      this.beatsDomKeyListener = (event) => {
        if (this.closed || event?.__schemaEscapeHandled) return;
        const panel = this.modalEl || this.contentEl;
        try {
          if (panel && event?.target && typeof panel.contains === "function" && panel.contains(event.target)) return;
        } catch (_) {}
        this.beatsOnKeyDown(event);
      };
      root?.addEventListener?.("keydown", this.beatsDomKeyListener, true);
      this.beatsDomKeyRoot = root;
    } catch (_) {}
    try {
      this.unsubscribeAlbum = this.beatsPlugin?.apiAlbumSubscribe?.(() => this.paintBeatsSheet()) || null;
    } catch (_) {}
    try {
      const queue = this.beatsQueue();
      this.unsubscribeQueue = queue ? beatsSheetListen(queue, () => {
        if (!this.closed) this.paintBeatsSheet();
      }) : null;
    } catch (_) {}
  }

  onClose() {
    if (this.closed) return;
    this.closed = true;
    try { if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this); } catch (_) {}
    try { this.beatsDomKeyRoot?.removeEventListener?.("keydown", this.beatsDomKeyListener, true); } catch (_) {}
    try { this.contentEl?.removeEventListener?.("click", this.beatsClickListener); } catch (_) {}
    try { this.contentEl?.removeEventListener?.("keydown", this.beatsKeyListener); } catch (_) {}
    try { this.contentEl?.removeEventListener?.("input", this.beatsInputListener); } catch (_) {}
    try { this.unsubscribeAlbum?.(); } catch (_) {}
    try { this.unsubscribeQueue?.(); } catch (_) {}
    this.unsubscribeAlbum = null;
    this.unsubscribeQueue = null;
    try { this.contentEl?.empty?.(); } catch (_) {}
    if (this.beatsRestore && this.beatsSnapshot) {
      try { beatsSheetRestore(this.beatsPlugin, this.beatsSnapshot); } catch (_) {}
    }
    if (this.beatsPlugin?.beatsSheetModal === this) this.beatsPlugin.beatsSheetModal = null;
  }
}
