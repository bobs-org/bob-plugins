// Send task to… (Ctrl+Shift+M). One box finds every place a task can go. A
// move keeps it a task: the picker closes and `commitTaskMoveSession` writes,
// as it always has. Filing makes it a note, and `bob task merge` writes that
// (643), so the picker stays open until bob has answered.
//
// `place` is the note the picker looks inside, `work` the bob run it waits
// for, and `armed` a dry run that needs Enter once more. `preview` (252b) runs
// the dry runs, and `shown` is the one in the strip.
class TaskMoveDestinationPickerModal extends FilteredPickerModal {
  constructor(app, plugin, destinations, session) {
    super(app, {
      items: destinations,
      title: formatSendTaskTitle(session),
      headerIcon: "send",
      inputLabel: "Where this task goes",
      resultsLabel: "Places for this task",
      getSubtitle: () => formatSendTaskSubtitle(session, { place: Boolean(this.place) }),
      closeBeforeOpenItem: true,
      openItem: (row) => plugin.commitTaskMoveSession(session, row.entry),
    });
    this.plugin = plugin;
    this.session = session;
    this.place = null;
    this.work = null;
    this.armed = null;
    this.message = "";
    this.enterWaits = false;
    // Whether the arrow keys chose the row. Tab then looks inside that one.
    this.arrowed = false;
    // Null until bob answers; the rows stay usable meanwhile.
    this.capability = null;
    this.sectionReplies = new Map();
    this.heldSections = null;
    this.shown = null;
    this.previewHeight = 0;
    this.preview = new SendTaskPreview(app, {
      requestFor: (into) => plugin.sendTaskRequest(session, into),
      onChange: () => this.renderPreview(),
    });
    const cache = app && app.metadataCache;
    const vault = app && app.vault;
    this.notes = collectSendTaskNotes({
      files: vault && typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : [],
      sourcePath: session.sourcePath,
      moves: this.items,
      getFrontmatter: (file) => {
        const entry = cache && typeof cache.getFileCache === "function"
          ? cache.getFileCache(file)
          : null;
        return (entry && entry.frontmatter) || null;
      },
    });
    this.noteNames = this.notes.flatMap((note) => [note.name, note.route]);
    this.visibleItems = this.getFilteredItems();
  }

  onOpen() {
    this.bindCloseKeys();
    this.preview.open();
    super.onOpen();
    void this.readCapability();
  }

  renderAll(options) {
    if (this.searchEl && !this.chipEl) {
      this.chipEl = this.searchEl.createEl("button", {
        cls: "bob-cnp-send-chip",
        attr: { type: "button", tabindex: "-1" },
      });
      this.searchEl.insertBefore(this.chipEl, this.inputEl);
      this.chipEl.addEventListener("mousedown", (event) => event.preventDefault());
      this.chipEl.addEventListener("click", () => this.closePlace());
      this.previewEl = this.contentEl.createDiv({
        cls: "bob-cnp-send-preview is-hidden",
        // No aria-label: Obsidian would show it as a tooltip.
        attr: { role: "status", "aria-live": "polite" },
      });
      this.contentEl.insertBefore(this.previewEl, this.footerEl);
      this.statusEl = this.contentEl.createDiv({
        cls: "bob-cnp-send-status",
        attr: { role: "status", "aria-live": "polite" },
      });
      this.contentEl.insertBefore(this.statusEl, this.footerEl);
    }
    super.renderAll(options);
  }

  onClose() {
    const { plugin, session } = this;
    this.preview.close();
    if (plugin && plugin.activeTaskMoveDestinationPicker === this) {
      plugin.activeTaskMoveDestinationPicker = null;
    }
    // A check has written nothing, so closing ends it. A filing goes on, and
    // settles the review itself.
    if (this.work && this.work.step === "checking") {
      this.work = null;
    }
    const origin = session ? session.reviewOrigin : null;
    if (plugin && origin && !this.work && !this.filed) {
      // The picker closes before a move commits. A started commit parks or
      // settles the review; a dismissal settles it here without advancing.
      setTimeout(() => {
        try {
          if (plugin.taskMoveReviewCommitStarted !== true) {
            void plugin.continueReviewWalkAfter(origin, null);
          }
        } catch (error) {
          // Settle is best effort after close.
        }
      }, 0);
    }
    super.onClose();
  }

  // ---- The rows

  readBox() {
    return readSendTaskBox(this.inputEl ? this.inputEl.value : "", this.noteNames);
  }

  getFilteredItems() {
    this.screen = this.place ? this.readSections() : this.readNotes();
    return this.screen.rows;
  }

  readNotes() {
    const box = this.readBox();
    this.renderedNote = box.place ? null : box.note;
    // A `#` or `+` that led nowhere must not leave a move under Enter.
    if (box.place) {
      return { rows: [], empty: this.message };
    }
    return {
      ...buildSendTaskNoteRows({ moves: this.items, notes: this.notes, query: box.note }),
      empty: "No matching notes",
    };
  }

  readSections() {
    const refusal = this.filingRefusal();
    if (refusal) {
      return { rows: [], ready: true, empty: refusal };
    }
    const section = readSendTaskSection(this.getRawQuery());
    const replies = this.repliesOf(this.place.note);
    // Until bob answers for this text, the last rows stay, but Enter waits.
    if (!replies.has(section.selector)) {
      return this.heldSections
        ? { ...this.heldSections, ready: false, stale: true }
        : { rows: [], ready: false, icon: "search", empty: "Looking for sections…" };
    }
    const screen = buildSendTaskSectionRows(section, replies);
    this.heldSections = { ...screen, empty: screen.message || "No sections" };
    return this.heldSections;
  }

  repliesOf(note) {
    if (!this.sectionReplies.has(note.path)) {
      this.sectionReplies.set(note.path, new Map());
    }
    return this.sectionReplies.get(note.path);
  }

  // Why no task can be filed at all, or "".
  filingRefusal() {
    return this.capability && this.capability.ok !== true ? this.capability.message : "";
  }

  rowRefusal(row) {
    return row.action === "move" ? "" : this.filingRefusal() || row.reason || "";
  }

  renderResults() {
    if (!this.resultsEl) {
      return;
    }
    this.visibleItems = this.getFilteredItems();
    this.selectedIndex = this.clampSelectedIndex(this.selectedIndex, this.visibleItems.length);
    this.updateSubtitle();
    renderSendTaskChip(this);
    renderSendTaskRows(this, this.screen);
    this.renderAnswer();
  }

  // Everything around the rows: the strip, the status line, the hints, and the
  // box.
  renderAnswer() {
    this.preview.want(this.work ? null : this.highlightedPlace());
    this.renderPreview();
    renderSendTaskStatus(this);
    this.footerHints = sendTaskFooterHints(this);
    this.renderFooter();
    if (this.inputEl) {
      this.inputEl.readOnly = Boolean(this.work);
    }
  }

  // Where Enter would file, as `bob task merge` takes it. Null for a row that
  // moves, opens a note, or is refused, and while bob still lists the rows.
  highlightedPlace() {
    const row = this.visibleItems[this.selectedIndex];
    return row && row.action === "file" && !this.rowRefusal(row) &&
      (!this.place || this.screen.ready)
      ? this.placeOf(row)
      : null;
  }

  placeOf(row) {
    return row.section
      ? { note: this.place.note.path, section: row.section }
      : { note: row.path };
  }

  // The last result stays, dimmed, until the next one is there.
  renderPreview() {
    const { previewEl } = this;
    if (!previewEl || !this.pickerOpen) {
      return;
    }
    const into = this.highlightedPlace();
    const looking = Boolean(this.place) && !this.screen.ready;
    const result = into && this.preview.get(into);
    const last = this.shown;
    if (result && (!last || last.result !== result)) {
      const row = this.visibleItems[this.selectedIndex];
      const stops = result.ok
        ? this.plugin.sendTaskAgentStops(this.session, result.request, result.report)
        : [];
      this.shown = { result, view: describeSendTaskPreview(result, { stops, level: row.level }) };
      renderSendTaskPreview(previewEl, this.shown.view);
    } else if (!into && !looking) {
      this.shown = null;
    }
    const { shown } = this;
    const waiting = !shown && Boolean(into) && !this.work;
    if (waiting) {
      previewEl.empty();
      previewEl.createDiv({
        cls: "bob-cnp-send-preview-waiting",
        text: this.preview.unsaved ? "Waiting for your open notes to be saved…" : "Checking with bob…",
      });
    }
    // After Enter, the status line has the refusal.
    const said = Boolean(shown && shown.view.refusal) && shown.view.refusal === this.message;
    const hidden = (!shown && !waiting) || said;
    const stale = Boolean(shown) && !result && !this.isFiling();
    const redrawn = waiting || shown !== last || hidden !== previewEl.classList.contains("is-hidden");
    previewEl.classList.toggle("is-hidden", hidden);
    previewEl.classList.toggle("is-stale", stale);
    previewEl.setAttribute("aria-busy", stale || waiting ? "true" : "false");
    // A taller strip can cover the highlighted row. At any other time, leave
    // the rows where the user scrolled them.
    if (redrawn) {
      const height = hidden ? 0 : previewEl.offsetHeight;
      if (height > this.previewHeight && this.rowEls) {
        this.scrollRowIntoView(this.rowEls[this.selectedIndex]);
      }
      this.previewHeight = height;
    }
  }

  say(message) {
    this.message = sendTaskPlainMessage(message);
    this.renderAnswer();
  }

  // An answer belongs to the row it was given for.
  clearAnswer() {
    this.armed = null;
    this.message = "";
    this.enterWaits = false;
  }

  selectRow(index) {
    this.clearAnswer();
    this.selectedIndex = index;
    markSendTaskRow(this);
    this.renderAnswer();
  }

  moveSelection(delta) {
    const count = this.visibleItems.length;
    if (this.work || count === 0) {
      return;
    }
    this.arrowed = true;
    this.selectRow((this.selectedIndex + delta + count) % count);
  }

  async readCapability() {
    const api = findTaskMergeApi(this.app);
    let answer = null;
    if (!api || typeof api.capability !== "function" || typeof api.places !== "function") {
      answer = { ok: false, message: "Update Bob Ledger Tools to file tasks as notes" };
    } else {
      try {
        answer = await api.capability();
      } catch (_error) {
        // Leave it unknown. Bob is asked again when a task is filed.
      }
    }
    this.capability = answer;
    if (answer && answer.ok !== true && this.pickerOpen && !this.work) {
      this.renderResults();
    }
  }

  // ---- Looking inside a note

  handlePickerInput() {
    if (this.work) {
      return true;
    }
    this.clearAnswer();
    this.arrowed = false;
    if (this.place) {
      this.selectedIndex = 0;
      void this.loadSections();
      return true;
    }
    const box = this.readBox();
    if (box.place === "section") {
      this.lookInside(box.note, "#", box.inside);
      return true;
    }
    if (box.place === "task") {
      this.message = "Tasks can't be picked here yet. Ctrl+Shift+L merges a task into another.";
    }
    this.selectedIndex = 0;
    this.renderResults();
    return true;
  }

  // `#` and Tab: open the note that the text or the highlight names.
  lookInside(text, key, inside = "") {
    // The highlight is still the one for `text`, unless both came in at once.
    const rows = this.renderedNote === text
      ? this.visibleItems
      : buildSendTaskNoteRows({ moves: this.items, notes: this.notes, query: text }).rows;
    const at = this.renderedNote === text ? this.selectedIndex : 0;
    const row = rows[at] || null;
    const found = resolveSendTaskNote({
      notes: this.notes, text, row, key, moved: this.arrowed,
    });
    const refusal = this.filingRefusal() || found.message;
    if (refusal) {
      this.message = refusal;
      this.renderResults();
      return;
    }
    this.openPlace(found.note, { text, inside, rowId: row && row.id });
  }

  openPlace(note, { text, inside = "", rowId = null }) {
    this.place = { note, text, rowId };
    this.heldSections = null;
    this.setBox(inside);
    void this.loadSections();
  }

  closePlace() {
    if (!this.place || this.work) {
      return;
    }
    const { text, rowId } = this.place;
    this.place = null;
    this.heldSections = null;
    this.setBox(text);
    this.renderResults();
    const at = this.visibleItems.findIndex((row) => row.id === rowId);
    if (at > 0) {
      this.selectRow(at);
    }
  }

  setBox(text) {
    this.clearAnswer();
    this.arrowed = false;
    this.selectedIndex = 0;
    if (this.inputEl) {
      this.inputEl.value = text;
    }
  }

  // Ask bob for the rows of the typed text. The API runs one request at a
  // time and drops the ones a newer text replaced.
  async loadSections() {
    const { place } = this;
    const text = this.getRawQuery();
    const section = readSendTaskSection(text);
    const replies = this.repliesOf(place.note);
    const api = findTaskMergeApi(this.app);
    const isCurrent = () =>
      this.pickerOpen && this.place === place && this.getRawQuery() === text;
    // A failure is not an answer. Ask again.
    for (const [selector, reply] of replies) {
      if (reply.ok === false) replies.delete(selector);
    }
    this.renderResults();
    if (!api || this.filingRefusal()) {
      return;
    }
    const first = this.session.discovery.targets[0];
    const source = {
      path: this.session.sourcePath,
      blockId: first ? getTrailingBlockId(first.rawLine) : null,
    };
    let selector = nextSendTaskSectionRequest(section, replies);
    while (selector !== null) {
      let reply = null;
      try {
        reply = await api.places({ source, note: place.note.path, place: "section", text: selector });
      } catch (_error) {
        // Told below.
      }
      if (reply && reply.code === "superseded") {
        return;
      }
      replies.set(selector, reply && reply.ok === true ? reply.report : {
        ok: false,
        message: (reply && reply.message) || "Bob couldn't list the sections",
      });
      if (!isCurrent()) {
        return;
      }
      this.renderResults();
      selector = nextSendTaskSectionRequest(section, replies);
    }
    this.finishWaitingEnter(section);
  }

  // Enter came before the rows did. Take it only for what was typed: that
  // heading, or a new one with nothing like it.
  finishWaitingEnter(section) {
    if (!this.enterWaits) {
      return;
    }
    this.enterWaits = false;
    const row = this.visibleItems[0];
    const typed = row && section.title && (row.creates
      ? this.visibleItems.length === 1
      : sendTaskSectionKey(row.title) === sendTaskSectionKey(section.title));
    if (typed && this.selectedIndex === 0) {
      void this.openItemAtIndex(0);
    } else {
      this.renderAnswer();
    }
  }

  // ---- Enter

  openSelectedItem() {
    if (!this.work && this.place && !this.screen.ready) {
      this.enterWaits = true;
      this.renderAnswer();
      return;
    }
    super.openSelectedItem();
  }

  async openItemAtIndex(index) {
    const row = this.visibleItems[index];
    if (!row || this.work || (this.place && !this.screen.ready)) {
      return;
    }
    if (index !== this.selectedIndex) {
      this.selectRow(index);
    }
    if (row.action === "move") {
      await super.openItemAtIndex(index);
      return;
    }
    const refusal = this.rowRefusal(row);
    if (refusal) {
      this.say(refusal);
    } else if (row.action === "open") {
      this.openPlace(row.note, { text: this.readBox().note, rowId: row.id });
    } else {
      await this.fileInto(this.placeOf(row));
    }
  }

  isFiling() {
    return Boolean(this.work && this.work.step === "filing");
  }

  // Dry run, unless the strip has it already. Ask again when there is a reason
  // to, then file. A refusal or a question stays in the picker with nothing
  // written.
  async fileInto(into) {
    const { plugin, session } = this;
    const key = JSON.stringify(into);
    const armed = this.armed && this.armed.key === key ? this.armed : null;
    const work = { step: "checking" };
    this.clearAnswer();
    this.work = work;
    this.renderAnswer();
    const stop = (message, question = null) => {
      this.work = null;
      if (this.pickerOpen) {
        this.armed = question;
        this.say(message);
        return;
      }
      // The picker was closed while bob filed, so the answer goes elsewhere.
      new Notice(message);
      if (session.reviewOrigin) {
        void plugin.continueReviewWalkAfter(session.reviewOrigin, null);
      }
    };
    try {
      const request = plugin.sendTaskRequest(session, into);
      if (!request.ok) {
        stop(request.message);
        return;
      }
      const reasonsOf = (report) =>
        sendTaskConfirmReasons(report, plugin.sendTaskAgentStops(session, request, report));
      let report = armed && armed.report;
      let reasons = armed ? armed.reasons : [];
      if (!report) {
        const check = await this.preview.take(into, () => this.work === work);
        if (this.work !== work) {
          return;
        }
        if (!check.ok) {
          stop(check.message);
          return;
        }
        report = check.report;
        if (Array.isArray(report.planned_paths) && report.planned_paths.length === 0) {
          stop(report.summary || "It is already there, so nothing was filed.");
          return;
        }
        reasons = reasonsOf(report);
        if (reasons.length > 0) {
          stop("", { key, report, reasons });
          return;
        }
      }
      work.step = "filing";
      this.renderAnswer();
      const agreed = new Set(reasons.map((reason) => reason.text));
      const stops = plugin.sendTaskAgentStops(session, request, report);
      const filed = await runTaskMerge(this.app, request, report, (next) =>
        reasonsOf(next).every((reason) => agreed.has(reason.text)));
      if (!filed.ok && !filed.undo) {
        const again = filed.code === "changed" ? reasonsOf(filed.report) : [];
        stop(filed.message, again.length > 0
          ? { key, report: filed.report, reasons: again }
          : null);
        return;
      }
      // Bob wrote, so this picker's tasks are gone from where it found them.
      this.filed = true;
      this.work = null;
      this.close();
      await plugin.finishSendTask(session, filed, stops);
    } catch (_error) {
      if (!this.filed) {
        stop(work.step === "filing"
          ? "Filing stopped, so the result is unknown. Check the note before you try again."
          : TASK_MERGE_MESSAGES.failed);
      }
    }
  }

  // ---- Keys

  // Modal bound Escape to close() at construction, and a scope runs its
  // handlers in order, so this one has to come first to go back one step.
  bindCloseKeys() {
    const { scope } = this;
    if (!scope || typeof scope.register !== "function") {
      return;
    }
    const handler = scope.register(null, null, (event) =>
      this.handleCloseKey(event) ? false : undefined);
    const index = Array.isArray(scope.keys) ? scope.keys.indexOf(handler) : -1;
    if (index > 0) {
      scope.keys.splice(index, 1);
      scope.keys.unshift(handler);
    }
  }

  // Esc, `Ctrl+[`, and `q` outside the box.
  handleCloseKey(event) {
    if (
      !isTaskCardCloseKeydown(event) || event.isComposing === true || event.keyCode === 229 ||
      (String(event.key).toLowerCase() === "q" && event.target === this.inputEl)
    ) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat !== true) {
      this.goBack();
    }
    return true;
  }

  // One step. A filing can't be called back, so it ignores the key.
  goBack() {
    if (this.isFiling()) {
      return;
    }
    if (this.work || this.armed) {
      this.work = null;
      this.clearAnswer();
      this.renderAnswer();
    } else if (this.place) {
      this.closePlace();
    } else {
      this.close();
    }
  }

  handleKeydown(event) {
    if (event.defaultPrevented === true || event.isComposing === true || event.keyCode === 229) {
      return;
    }
    if (this.handleCloseKey(event)) {
      return;
    }
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const back = event.key === "Backspace" && this.place && this.inputEl.value === "";
    const tab = event.key === "Tab" && plain;
    if (back || tab || (event.key === "Enter" && event.repeat === true)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat === true || this.work) {
        return;
      }
      if (back) {
        this.closePlace();
      } else if (tab && !event.shiftKey && !this.place && !this.readBox().place) {
        this.clearAnswer();
        this.lookInside(this.readBox().note, "Tab");
      }
      return;
    }
    super.handleKeydown(event);
  }
}
