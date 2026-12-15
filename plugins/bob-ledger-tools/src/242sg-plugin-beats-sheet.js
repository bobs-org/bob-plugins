// Keyboard-first Beats sheet. Opens on the caret's section and paints the
// cached plan with every queued gesture already applied. Esc, q, and Ctrl+[
// back out one layer; Enter goes to the beat's section in the post.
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
    // Only a sheet opened from the post knows where its caret is.
    this.beatsHere = this.beatsTarget?.kind === "note"
      ? beatsSheetCaretSection(this.beatsPlugin, this.beatsNotePath, this.beatsPlan) : null;
    this.beatsSnapshot = options.snapshot || null;
    this.beatsRestore = options.restore !== false;
    this.filter = "";
    this.layer = null;
    this.confirm = null;
    this.arrangement = null;
    this.closed = false;
    this.composing = false;
    this.repaintAfterComposing = false;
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
    this.focusedHome = this.beatsHome();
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

  beatsHome() {
    return (this.beatsPlan && beatsSheetSectionOf(this.beatsPlan, this.focused)?.value) ?? null;
  }

  // The plan to paint. The focused beat stays in view when it changes section,
  // and a focused beat that left the album hands focus on.
  beatsFreshPlan() {
    const queue = this.beatsQueue();
    if (!queue) return null;
    const shown = beatsSheetShown(queue);
    this.beatsPlan = shown.plan;
    this.beatsTouched = shown.touched;
    this.beatsNotePath = this.beatsPlan.note;
    if (!this.beatsPlan.byStem.has(this.focused)) this.focused = beatsSheetOpening(this.beatsPlan, {}).focused;
    const home = this.beatsHome();
    if (home !== this.focusedHome) {
      this.focusedHome = home;
      if (home !== null) this.expanded.add(home);
      this.scrollFocused = true;
    }
    return this.beatsPlan;
  }

  beatsUi() {
    const plan = this.beatsPlan;
    const queue = this.beatsQueue();
    const beat = this.beatsLayerBeat() || this.beatsCurrent();
    return {
      expanded: this.expanded,
      overlay: new Map(Array.from(this.beatsTouched || [], (stem) => [stem, plan.byStem.get(stem)?.status])),
      refusal: queue?.refusal || null,
      notice: queue?.notice || null,
      undo: queue ? beatsSheetUndoTarget(queue) !== null : false,
      here: this.beatsHere,
      focused: this.focused,
      filter: this.filter,
      layer: this.layer,
      arrangement: {
        ...(this.arrangement || {}),
        title: beat?.title || "beat",
        ...(this.layer === "arrange" ? beatsSheetArrangeMenu(plan, beat) : {}),
      },
      confirm: this.confirm,
      onToggle: (value) => {
        if (!this.expanded.delete(value)) this.expanded.add(value);
        this.paintBeatsSheet();
      },
      onJump: (section) => {
        try { cabinetBeatsJump(this.beatsPlugin, this.beatsNotePath, section); } catch (_) {}
        if (this.beatsHere !== null) this.beatsHere = section.value;
        this.paintBeatsSheet();
      },
      onStatus: (row, status) => {
        this.beatsFocusQuietly(row.stem);
        this.beatsGesture({ kind: "status", stem: row.stem, status });
      },
      onOpen: (row, event) => { this.beatsOpen(row, event); },
      onOpenAlbum: (path, event) => { this.beatsOpenAlbum(path, event); },
      onHoverAlbum: (event, node, path) => propertyCardFootAdapterHoverLink(this.beatsPlugin, event, node, path, this.beatsNotePath),
      onMoreAttention: () => {},
      onNotice: (key) => {
        if (key === "stop") beatsSheetStopWaiting(this.beatsPlugin, this.beatsPlan);
        else this.beatsUndo();
      },
      onFooter: (key) => this.beatsFooter(key),
      onConfirm: (ok) => this.beatsConfirm(ok),
      onArrangeAction: (key) => this.beatsArrangeAction(key),
      onArrangeChoice: (kind, value) => this.beatsArrangeChoice(kind, value),
    };
  }

  // A report or a finished write can repaint while a text box is in use. The
  // text and the caret stay, and an IME composition is never interrupted.
  paintBeatsSheet() {
    if (this.closed) return false;
    if (this.composing) {
      this.repaintAfterComposing = true;
      return false;
    }
    const host = this.contentEl;
    const doc = host?.ownerDocument || this.app?.document;
    const plan = this.beatsFreshPlan();
    if (!host || !doc || !plan) return false;
    const typing = beatsSheetTypingState(host);
    beatsSheetPaint(doc, host, plan, this.beatsUi());
    if (this.layer === "filter") beatsSheetFocusInput(host, "filter", typing);
    if (this.layer === "cue") beatsSheetFocusInput(host, "cue", typing);
    if (this.layer === "host" || this.layer === "move") {
      beatsSheetFocusArrangement(host, this.arrangement?.selected);
    }
    if (this.scrollFocused) {
      this.scrollFocused = false;
      try { beatsSheetFocusedRow(host, this.focused)?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
    }
    return true;
  }

  beatsListed() {
    return this.beatsPlan ? beatsSheetBeats(this.beatsPlan, this.filter) : [];
  }

  beatsFocusQuietly(stem) {
    this.focused = stem;
    this.focusedHome = this.beatsHome();
    if (this.focusedHome !== null) this.expanded.add(this.focusedHome);
  }

  beatsFocus(stem, options = {}) {
    if (!stem) return;
    this.beatsFocusQuietly(stem);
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

  // The beat an open picker, confirm, or cue box is about. A report can move
  // the focus on while one is open; the answer still goes to this beat.
  beatsLayerBeat() {
    return this.beatsPlan?.byStem.get(this.arrangement?.stem || "") || null;
  }

  beatsGesture(gesture) {
    if (gesture.stem === this.focused) this.scrollFocused = true;
    return this.beatsPlan ? beatsSheetEnqueue(this.beatsPlugin, this.beatsPlan, gesture) : null;
  }

  beatsPlace() {
    const beat = this.beatsCurrent();
    if (beat) this.beatsGesture({ kind: "status", stem: beat.stem, status: beatsSheetPlaceStatus(beat) });
  }

  beatsPark(parked) {
    const beat = this.beatsCurrent();
    if (beat) this.beatsGesture({ kind: "status", stem: beat.stem, status: beatsSheetToggleStatus(beat, parked) });
  }

  beatsPlaceAll() {
    const beat = this.beatsCurrent();
    if (beat) this.beatsCommit({ kind: "place-all", stem: beat.stem });
  }

  // Ask first when a gesture changes more than one record, else queue it.
  beatsCommit(gesture) {
    const write = beatsSheetResolveGesture(this.beatsPlan, gesture);
    const question = write.skip === undefined ? beatsSheetConfirmFor(this.beatsPlan, gesture, write) : null;
    if (question) {
      this.arrangement = { returnLayer: null, ...(this.arrangement || {}), stem: gesture.stem };
      this.confirm = { ...question, gesture };
      this.layer = "confirm";
      this.paintBeatsSheet();
      return;
    }
    this.beatsRun(gesture);
  }

  // A seed that just became a beat needs its cue next, so the box opens.
  beatsRun(gesture) {
    const beat = this.beatsPlan.byStem.get(gesture.stem);
    const triage = beat?.status === "seed" && (gesture.kind === "anchor" || gesture.kind === "host");
    this.confirm = null;
    this.beatsLeaveLayer();
    const queued = this.beatsGesture(gesture);
    if (triage && queued?.skip === undefined) {
      this.arrangement = { returnLayer: this.layer, stem: beat.stem, cue: beat.cueSource || "", triage: true };
      this.layer = "cue";
      this.paintBeatsSheet();
    }
  }

  beatsConfirm(ok) {
    const gesture = this.confirm?.gesture;
    if (ok && gesture) {
      this.beatsRun(gesture);
      return;
    }
    this.confirm = null;
    this.beatsLeaveLayer();
    this.paintBeatsSheet();
  }

  // Back to the Arrange menu when the layer came from it, else to the rows.
  beatsLeaveLayer() {
    this.layer = this.arrangement?.returnLayer || null;
    this.arrangement = this.layer ? { returnLayer: null } : null;
  }

  beatsArrangeOpen() {
    this.arrangement = { returnLayer: null };
    this.layer = "arrange";
    this.paintBeatsSheet();
  }

  beatsArrangeBegin(kind) {
    const beat = this.beatsCurrent();
    if (!beat) return;
    const returnLayer = this.layer === "arrange" ? "arrange" : null;
    const arrangement = { kind, returnLayer, stem: beat.stem, selected: 0 };
    const folds = beatsSheetCarried(beat);
    const along = folds.length ? ` Its ${beatsSheetCount(folds.length, "fold")} come${folds.length === 1 ? "s" : ""} along.` : "";
    if (kind === "host") {
      arrangement.choices = beatsSheetHostChoices(this.beatsPlan, beat);
      arrangement.selected = Math.max(0, arrangement.choices.findIndex((row) => row.stem === beat.host));
      arrangement.prompt = arrangement.choices[0].none
        ? "This section has no other anchor, so it can be a fold without a host."
        : beat.role === "fold" ? "Choose its new host." : "Choose the anchor it goes under.";
      arrangement.prompt += along;
    } else if (kind === "move") {
      arrangement.choices = beatsSheetMoveSections(this.beatsPlan, beat);
      arrangement.prompt = `Choose its new section.${along}`;
    } else {
      arrangement.cue = beat.cueSource || "";
    }
    this.arrangement = arrangement;
    this.layer = kind;
    this.paintBeatsSheet();
  }

  beatsArrangeSelectHost(hostStem) {
    const { kind, section } = this.arrangement || {};
    const stem = this.beatsLayerBeat()?.stem;
    if (!stem) return;
    this.beatsCommit(kind === "move-host"
      ? { kind: "move", stem, section, host: hostStem }
      : { kind: "host", stem, host: hostStem });
  }

  beatsArrangeSelectSection(sectionValue) {
    const beat = this.beatsLayerBeat();
    const section = this.arrangement?.choices?.find((row) => row.value === sectionValue);
    if (!beat || !section) return;
    if (beat.role !== "fold") {
      this.beatsCommit({ kind: "move", stem: beat.stem, section: section.value });
      return;
    }
    const choices = beatsSheetHostChoices(this.beatsPlan, beat, section.value);
    this.arrangement = {
      ...this.arrangement, kind: "move-host", section: section.value, choices, selected: 0,
      prompt: choices[0].none
        ? `${section.name} has no anchor yet, so the fold goes there without a host.`
        : `Choose its host in ${section.name}.`,
    };
    this.layer = "host";
    this.paintBeatsSheet();
  }

  beatsArrangeChoice(kind, value) {
    if (kind === "host") this.beatsArrangeSelectHost(value);
    if (kind === "section") this.beatsArrangeSelectSection(value);
  }

  beatsArrangeAction(key) {
    if (key === "done" || key === "cancel") return this.beatsBackOut();
    if (key === "save-cue") return this.beatsSaveCue();
    if (key === "host" || key === "move" || key === "cue") return this.beatsArrangeBegin(key);
    const beat = this.beatsCurrent();
    if (!beat) return;
    if (key === "down" || key === "up") {
      this.beatsGesture({ kind: "order", stem: beat.stem, delta: key === "down" ? 1 : -1 });
    } else if (key === "anchor") {
      this.arrangement = { returnLayer: this.layer === "arrange" ? "arrange" : null, stem: beat.stem };
      this.beatsCommit({ kind: "anchor", stem: beat.stem });
    }
  }

  // After a triage an empty box means "no cue yet"; from `c` it clears the cue.
  beatsSaveCue() {
    const beat = this.beatsLayerBeat();
    const cue = String(this.contentEl?.querySelector?.("[data-beats-input='cue']")?.value ?? this.arrangement?.cue ?? "");
    const skip = this.arrangement?.triage === true && !cue.trim();
    this.beatsLeaveLayer();
    if (beat && !skip) this.beatsGesture({ kind: "cue", stem: beat.stem, cue });
    this.paintBeatsSheet();
  }

  beatsArrangeMoveChoice(delta) {
    const choices = this.arrangement?.choices || [];
    if (!choices.length) return;
    this.arrangement.selected = ((this.arrangement.selected || 0) + delta + choices.length) % choices.length;
    this.paintBeatsSheet();
  }

  beatsArrangeCommitChoice() {
    const choice = this.arrangement?.choices?.[this.arrangement.selected || 0];
    if (!choice) return;
    if (this.layer === "host") this.beatsArrangeSelectHost(choice.stem);
    else this.beatsArrangeSelectSection(choice.value);
  }

  beatsUndo() {
    if (this.beatsPlan) beatsSheetUndo(this.beatsPlugin, this.beatsPlan);
  }

  beatsOpen(beat, event) {
    const row = beat || this.beatsCurrent();
    if (!row) return;
    try { this.beatsPlugin?.homeCardOpenPath?.(row.path, this.beatsNotePath, event); } catch (_) {}
  }

  // The header's album link leaves the sheet for the album. The caret stays
  // where the album opens, so nothing is restored behind it.
  beatsOpenAlbum(path, event) {
    const plugin = this.beatsPlugin;
    const source = this.beatsNotePath;
    this.beatsRestore = false;
    this.shouldRestoreSelection = false;
    this.close();
    try { void plugin?.homeCardOpenPath?.(path, source, event); } catch (_) {}
  }

  // Enter goes to the beat's section. From a record, the album, or another
  // pane the post comes up first, once this sheet is out of the way.
  beatsJumpAndClose() {
    const plugin = this.beatsPlugin;
    const path = this.beatsNotePath;
    const plan = this.beatsPlan;
    const stem = this.focused;
    this.beatsRestore = false;
    const jump = () => {
      const section = beatsSheetJumpSection(plan, stem);
      const jumped = beatsSheetJump(plugin, path, plan, stem);
      if (!jumped && section) plugin.beatsSheetNotice?.(`The post has no heading for ${section.name} yet.`);
      return jumped;
    };
    if (plugin?.app?.workspace?.activeLeaf?.view?.file?.path === path) {
      this.beatsJumped = jump();
      this.close();
      return null;
    }
    this.shouldRestoreSelection = false;
    this.close();
    return beatsSheetRevealNote(plugin, path, this.beatsSourcePath).then((shown) => {
      if (!shown) return false;
      const jumped = jump();
      beatsSheetFocusNote(plugin, path);
      return jumped;
    });
  }

  beatsFilterOpen() {
    this.layer = "filter";
    this.paintBeatsSheet();
  }

  beatsHelpToggle() {
    this.layer = this.layer === "help" ? null : "help";
    this.paintBeatsSheet();
  }

  beatsFooter(key) {
    if (key === "footer:arrange") return this.beatsArrangeOpen();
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
    if (["confirm", "host", "move", "cue", "arrange"].includes(this.layer)) {
      this.confirm = null;
      this.beatsLeaveLayer();
    } else if (this.layer === "help") {
      this.layer = null;
    } else if (this.layer === "filter" || this.filter) {
      this.layer = null;
      this.filter = "";
    } else {
      this.close();
      return;
    }
    this.paintBeatsSheet();
  }

  beatsIn(event, name) {
    try {
      return Boolean(event?.target?.closest?.(`[data-beats-input='${name}']`));
    } catch (_) {
      return false;
    }
  }

  beatsOnKeyDown(event) {
    if (this.closed || !event || event.isComposing || this.composing) return;
    const closeKind = bobCardCloseKey(event);
    if (closeKind && !(closeKind === "q" && bobCardTypesText(event, this.modalEl || this.contentEl))) {
      event.preventDefault?.();
      event.stopPropagation?.();
      this.beatsBackOut();
      return;
    }
    if (this.layer === "confirm") {
      if (event.key === "Enter" || event.key === "P") {
        event.preventDefault?.();
        this.beatsConfirm(!event.target?.closest?.("[data-beats-key='confirm:cancel']"));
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
    if (this.layer === "host" || this.layer === "move") {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault?.();
        this.beatsArrangeMoveChoice(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter") {
        event.preventDefault?.();
        this.beatsArrangeCommitChoice();
      }
      return;
    }
    if (this.layer === "cue") {
      if (event.key === "Enter") {
        event.preventDefault?.();
        if (event.target?.closest?.("[data-beats-key='arrange:cancel']")) this.beatsBackOut();
        else this.beatsSaveCue();
      }
      return;
    }
    const ctrl = event.ctrlKey === true && event.altKey !== true && event.metaKey !== true;
    if (this.beatsIn(event, "filter")) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp"
          || (ctrl && (event.key === "n" || event.key === "N" || event.key === "p" || event.key === "P"))) {
        event.preventDefault?.();
        this.beatsMove(event.key === "ArrowUp" || event.key === "p" || event.key === "P" ? -1 : 1);
      } else if (event.key === "Enter") {
        event.preventDefault?.();
        this.layer = null;
        this.paintBeatsSheet();
      }
      return;
    }
    const key = event.key;
    if (key === "J") { event.preventDefault?.(); this.beatsArrangeAction("down"); return; }
    if (key === "K") { event.preventDefault?.(); this.beatsArrangeAction("up"); return; }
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
    if (key === "h") { event.preventDefault?.(); this.beatsArrangeBegin("host"); return; }
    if (key === "a") { event.preventDefault?.(); this.beatsArrangeAction("anchor"); return; }
    if (key === "m") { event.preventDefault?.(); this.beatsArrangeBegin("move"); return; }
    if (key === "c") { event.preventDefault?.(); this.beatsArrangeBegin("cue"); return; }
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
    const cue = event?.target?.closest?.("[data-beats-input='cue']");
    if (cue) {
      if (this.arrangement) this.arrangement.cue = String(cue.value || "");
      return;
    }
    const input = event?.target?.closest?.("[data-beats-input='filter']");
    if (!input) return;
    this.filter = String(input.value || "");
    const listed = this.beatsListed();
    if (listed.length && !listed.some((row) => row.beat.stem === this.focused)) {
      this.focused = listed[0].beat.stem;
      const section = beatsSheetSectionOf(this.beatsPlan, this.focused);
      if (section) this.expanded.add(section.value);
      this.focusedHome = section?.value ?? null;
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
    try {
      this.contentEl?.addEventListener?.("compositionend", () => {
        this.composing = false;
        if (!this.repaintAfterComposing) return;
        this.repaintAfterComposing = false;
        this.paintBeatsSheet();
      });
    } catch (_) {}
    try {
      if (typeof bobCardWireCloseKeys === "function") {
        bobCardWireCloseKeys(this, { backOut: () => this.beatsBackOut() });
      }
    } catch (_) {}
    try {
      const root = this.modalEl?.ownerDocument || this.contentEl?.ownerDocument;
      this.beatsDomKeyListener = (event) => {
        if (this.closed || event?.__schemaEscapeHandled) return;
        // The stranded-folds sheet opens above this one and has its own keys.
        // A key another sheet took is not this one's. Esc there has closed that
        // sheet by now, so its target is gone from the page.
        if (this.beatsPlugin?.strandedFoldsModal || event?.defaultPrevented || event?.target?.isConnected === false) return;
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
    const moved = this.beatsRestore
      ? beatsSheetRestore(this.beatsPlugin, this.beatsSnapshot)
      : this.beatsJumped === true;
    if (moved && beatsSheetFocusNote(this.beatsPlugin, this.beatsNotePath)) this.shouldRestoreSelection = false;
    if (this.beatsPlugin?.beatsSheetModal === this) this.beatsPlugin.beatsSheetModal = null;
  }
}
