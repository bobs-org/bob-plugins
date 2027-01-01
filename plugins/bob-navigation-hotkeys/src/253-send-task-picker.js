// Send task to… (Ctrl+Shift+M). One box finds every place a task can go. A
// move keeps it a task: the picker closes and `commitTaskMoveSession` writes,
// as it always has. Bob writes a filing, merge or demotion (643), so the
// picker stays open until bob has answered.
//
// `place` is what the picker looks inside, or null for all notes. Its `kind` is
// "section" or "task" in a `note`, "drawer" in a `task` of it, or "id" for a
// block ID that bob needs first. `back` is the place it came from, with the
// `text` and the row that were there.
//
// `work` is the bob run it waits for, and `armed` a dry run that needs Enter
// once more. `preview` (252b) runs the dry runs, and `shown` is the one in the
// strip.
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
    this.moves = session.discovery.moveRefusal ? [] : destinations;
    this.place = null;
    this.work = null;
    this.armed = null;
    this.message = "";
    this.enterWaits = false;
    // Whether the arrow keys chose the row. Tab then looks inside that one.
    this.arrowed = false;
    // Null until bob answers; the rows stay usable meanwhile.
    this.capability = null;
    // What bob listed: a place -> the text asked for -> its reply.
    this.replies = new Map();
    // The last rows of this place, until bob answers for a newer text.
    this.held = null;
    this.shown = null;
    // IDs on their way out again. The next Enter waits for that.
    this.takenBack = null;
    this.previewHeight = 0;
    this.preview = new SendTaskPreview(app, {
      requestFor: (into, demote) => plugin.sendTaskRequest(this.session, into, demote),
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
    if (!this.work && !this.filed) {
      this.clearAnswer();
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
    this.screen = this.place ? this.readPlace() : this.readNotes();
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
      ...buildSendTaskNoteRows({ moves: this.moves, notes: this.notes, query: box.note }),
      empty: "No matching notes",
    };
  }

  readPlace() {
    const refusal = this.filingRefusal();
    if (refusal) {
      return { rows: [], ready: true, empty: refusal };
    }
    const { place } = this;
    const text = this.getRawQuery();
    const { many } = sendTaskPlaceWords(place);
    const box = place.kind === "task" ? readSendTaskTaskBox(text) : null;
    this.renderedTask = box && box.drawer === null ? box.task : null;
    // Until bob answers for this text, the last rows stay, but Enter waits.
    if (place.kind !== "id" && !this.repliesOf(place).has(this.firstRequest(text))) {
      return this.held
        ? { ...this.held, ready: false, stale: true }
        : { rows: [], ready: false, icon: "search", empty: `Looking for ${many}…` };
    }
    // A `#` that led nowhere must not leave a task under Enter.
    if (box && box.drawer !== null) {
      return { rows: [], ready: true, empty: this.message };
    }
    const screen = this.placeRows(box ? box.task : text);
    this.held = { ...screen, empty: screen.message || `No ${many}` };
    return this.held;
  }

  placeRows(text) {
    const { place } = this;
    if (place.kind === "id") {
      return buildSendTaskIdRows(text, place.requests[place.index], this.reservedIds());
    }
    const replies = this.repliesOf(place);
    if (place.kind === "section") {
      return buildSendTaskSectionRows(readSendTaskSection(text), replies);
    }
    const reply = replies.get(this.firstRequest(text));
    if (place.kind === "drawer") {
      return buildSendTaskDrawerRows(text, reply);
    }
    return buildSendTaskTaskRows({
      note: place.note,
      reply,
      query: text,
      sources: place.note.path === this.session.sourcePath
        ? this.session.discovery.targets.map(({ line, rawLine }) =>
            ({ line, blockId: getTrailingBlockId(rawLine) || "" }))
        : [],
    });
  }

  repliesOf(place) {
    const key = [place.kind, place.note.path, place.kind === "drawer" ? place.task.blockId : ""].join("\n");
    if (!this.replies.has(key)) {
      this.replies.set(key, new Map());
    }
    return this.replies.get(key);
  }

  // What bob is asked first for the typed text. It lists all the tasks of a
  // note at once.
  firstRequest(text) {
    return this.place.kind === "task" ? "" : readSendTaskSection(text).selector;
  }

  // What to ask bob next, or null once the rows are complete.
  nextRequest(text, replies) {
    if (this.place.kind === "section") {
      return nextSendTaskSectionRequest(readSendTaskSection(text), replies);
    }
    const first = this.firstRequest(text);
    return replies.has(first) ? null : first;
  }

  // Why no task can be filed at all, or "".
  filingRefusal() {
    return this.capability && this.capability.ok !== true ? this.capability.message : "";
  }

  rowRefusal(row) {
    return row.action === "move" ? "" : this.filingRefusal() || row.reason || "";
  }

  // What Enter does to a task here: "merge" into another one, or "file".
  get verb() {
    const { place } = this;
    return place && place.kind === "task" && place.note.kind !== "notebook" ? "merge" : "file";
  }

  // A notebook's + rows look like tasks but name notes. A count can
  // reach the end of the note with only one task left.
  canDemote(row = this.visibleItems[this.selectedIndex]) {
    return this.verb === "merge" && this.session.discovery.requestedCount === 1 &&
      this.screen.ready && row?.action === "file" && !row.isNote && !this.rowRefusal(row);
  }

  // Why a row can't be tried out yet, or "": bob needs an ID first.
  idNote(row) {
    const { place } = this;
    const kind = place && place.kind;
    if (!row || (kind !== "task" && kind !== "drawer") || this.rowRefusal(row)) {
      return "";
    }
    return formatSendTaskIdNote(
      sendTasksWithoutId(this.session, place.note).length,
      kind === "task" && !row.blockId,
      this.canDemote(row),
    );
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
    this.preview.want(this.work ? null : this.highlightedPlace(), this.canDemote());
    this.renderPreview();
    renderSendTaskStatus(this);
    this.footerHints = sendTaskFooterHints(this);
    this.renderFooter();
    if (this.inputEl) {
      this.inputEl.readOnly = Boolean(this.work);
    }
  }

  // Where Enter would file, as `bob task merge` takes it. Null for a row that
  // moves, opens a note, needs an ID, or is refused, and while bob still lists
  // the rows.
  highlightedPlace() {
    const { into } = this.armed || this.work || {};
    if (into) {
      return into;
    }
    const row = this.visibleItems[this.selectedIndex];
    return row && row.action === "file" && !this.rowRefusal(row) &&
      (!this.place || this.screen.ready) && !this.idNote(row)
      ? this.placeOf(row)
      : null;
  }

  placeOf(row) {
    const { place } = this;
    if (!place) {
      return { note: row.path };
    }
    const { path } = place.note;
    if (place.kind === "section") {
      return { note: path, section: row.section };
    }
    return place.kind === "drawer"
      ? { path, blockId: place.task.blockId, drawer: row.title }
      : { path, blockId: row.blockId };
  }

  // The last result stays, dimmed, until the next one is there.
  renderPreview() {
    const { previewEl } = this;
    if (!previewEl || !this.pickerOpen) {
      return;
    }
    const into = this.highlightedPlace();
    const looking = Boolean(this.place) && !this.screen.ready;
    const row = this.visibleItems[this.selectedIndex];
    const last = this.shown;
    let result = into && this.preview.get(into);
    const option = into && this.canDemote(row) && this.preview.get(into, true);
    // Once a refusal is in the status line, don't repeat it in the strip.
    const demote = this.message && this.message === sendTaskPlainMessage(option?.message) ? null : option;
    if (!into && !looking && !this.work) {
      const note = this.idNote(row);
      result = note && (last?.result?.note === note ? last.result : { note });
    }
    if ((result || demote) && (last?.result !== result || last?.demote !== demote)) {
      const stops = result?.ok
        ? this.plugin.sendTaskAgentStops(this.session, result.request, result.report)
        : [];
      const view = result ? describeSendTaskPreview(result, { stops, level: row.level }) : null;
      this.shown = { result, view, demote };
      renderSendTaskPreview(previewEl, view, demote);
    } else if ((!into && !looking && !result) || (last?.demote && !demote && !this.isFiling())) {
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
    const said = !demote && Boolean(shown?.view?.refusal) && shown.view.refusal === this.message;
    const hidden = (!shown && !waiting) || said;
    const stale = Boolean(shown) && !result && !demote && !this.isFiling();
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

  // An answer belongs to the row it was given for, and so do the IDs that were
  // added to ask for it.
  clearAnswer() {
    this.takeBackIds(this.armed && this.armed.ids);
    this.armed = null;
    this.message = "";
    this.enterWaits = false;
  }

  takeBackIds(ids) {
    if (ids) {
      this.session = ids.before;
      this.takenBack = this.plugin.removeSendTaskIds(ids.written);
    }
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

  // ---- Looking inside a note or a task

  handlePickerInput() {
    if (this.work) {
      return true;
    }
    this.clearAnswer();
    this.arrowed = false;
    this.selectedIndex = 0;
    if (this.place) {
      this.placeChanged();
      return true;
    }
    const box = this.readBox();
    if (box.place) {
      this.lookInside(box.note, box.place === "task" ? "+" : "#", box.inside);
    } else {
      this.renderResults();
    }
    return true;
  }

  // The text in a place is new.
  placeChanged() {
    const { place } = this;
    if (place.kind === "id") {
      this.renderResults();
      return;
    }
    // A failure is not an answer. Ask again.
    const replies = this.repliesOf(place);
    for (const [request, reply] of replies) {
      if (reply.ok === false) replies.delete(request);
    }
    const box = place.kind === "task" ? readSendTaskTaskBox(this.getRawQuery()) : null;
    if (box && box.drawer !== null && replies.has("")) {
      this.lookInsideTask(box.task, "#", box.drawer);
      return;
    }
    void this.loadRows();
  }

  // `#`, `+`, and Tab: open the note that the text or the highlight names.
  lookInside(text, key, inside = "") {
    // The highlight is still the one for `text`, unless both came in at once.
    const rendered = this.renderedNote === text;
    const rows = rendered
      ? this.visibleItems
      : buildSendTaskNoteRows({ moves: this.moves, notes: this.notes, query: text }).rows;
    const row = rows[rendered ? this.selectedIndex : 0] || null;
    const found = resolveSendTaskNote({
      notes: this.notes, text, row, key, moved: this.arrowed,
    });
    const refusal = this.filingRefusal() || found.message ||
      (key === "+" ? sendTaskNoTasksReason(found.note) : "");
    if (refusal) {
      this.refuseLook(refusal);
      return;
    }
    this.openPlace(
      { kind: key === "+" ? "task" : "section", note: found.note },
      { text, inside, rowId: row && row.id },
    );
  }

  // `#` and Tab inside the tasks of a note: open the drawers of one.
  lookInsideTask(text, key, inside = "") {
    const rendered = this.renderedTask === text;
    const { rows } = rendered ? { rows: this.visibleItems } : this.placeRows(text);
    const typed = rows.find((row) => row.blockId && row.blockId.toLowerCase() === text.toLowerCase());
    const row = (!(key === "Tab" && this.arrowed) && typed) ||
      rows[rendered ? this.selectedIndex : 0] || null;
    const refusal = this.filingRefusal() || sendTaskNoDrawersReason(row, text);
    if (refusal) {
      this.refuseLook(refusal);
      return;
    }
    this.openPlace(
      { kind: "drawer", note: this.place.note, task: row }, { text, inside, rowId: row.id });
  }

  refuseLook(message) {
    this.message = message;
    this.renderResults();
  }

  openPlace(place, { text, inside = "", rowId = null }) {
    this.place = { ...place, text, rowId, back: this.place };
    this.held = null;
    this.setBox(inside);
    this.placeChanged();
  }

  closePlace() {
    if (!this.place || this.work) {
      return;
    }
    const { text, rowId, back } = this.place;
    this.place = back;
    this.held = null;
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
  async loadRows() {
    const { place } = this;
    const text = this.getRawQuery();
    const replies = this.repliesOf(place);
    const api = findTaskMergeApi(this.app);
    // One answer holds all the tasks, so it is good for any text.
    const isCurrent = () => this.pickerOpen && this.place === place &&
      (place.kind === "task" || this.getRawQuery() === text);
    this.renderResults();
    if (!api || this.filingRefusal() || place.asking) {
      return;
    }
    let request = this.nextRequest(text, replies);
    while (request !== null) {
      place.asking = place.kind === "task";
      const reply = await this.askPlaces(api, place, request);
      place.asking = false;
      if (reply.code === "superseded") {
        return;
      }
      replies.set(request, reply);
      if (!isCurrent()) {
        return;
      }
      this.renderResults();
      request = this.nextRequest(text, replies);
    }
    if (place.kind === "task" && this.getRawQuery().includes("#")) {
      // `#` came before the tasks did.
      this.placeChanged();
      return;
    }
    this.finishWaitingEnter();
  }

  async askPlaces(api, place, request) {
    const first = this.session.discovery.targets[0];
    let reply = null;
    try {
      reply = await api.places({
        source: {
          path: this.session.sourcePath,
          blockId: first ? getTrailingBlockId(first.rawLine) : null,
        },
        note: place.note.path,
        place: place.kind === "section" ? "section" : "task",
        text: place.kind === "drawer" ? `${place.task.blockId}#${request}` : request,
      });
    } catch (_error) {
      // Told below.
    }
    if (reply && (reply.ok === true || reply.code === "superseded")) {
      return reply.ok === true ? reply.report : reply;
    }
    return {
      ok: false,
      message: (reply && reply.message) ||
        `Bob couldn't list the ${sendTaskPlaceWords(place).many}`,
    };
  }

  // Enter came before the rows did. Take it only for what was typed: that
  // name, or a new one with nothing like it.
  finishWaitingEnter() {
    if (!this.enterWaits) {
      return;
    }
    const demote = this.enterWaits === "demote";
    this.enterWaits = false;
    const row = this.visibleItems[0];
    if (row && this.selectedIndex === 0 && this.isTyped(row) && (!demote || this.canDemote(row))) {
      void this.openItemAtIndex(0, demote);
    } else {
      this.renderAnswer();
    }
  }

  isTyped(row) {
    const text = this.getRawQuery();
    if (this.place.kind === "task") {
      return Boolean(row.blockId) && row.blockId.toLowerCase() === text.toLowerCase();
    }
    const { title } = readSendTaskSection(text);
    return Boolean(title) && (row.creates
      ? this.visibleItems.length === 1
      : sendTaskSectionKey(row.title) === sendTaskSectionKey(title));
  }

  // ---- Block IDs

  // The IDs already chosen for tasks of the same note.
  reservedIds() {
    const { requests, index } = this.place;
    return new Set(requests.slice(0, index)
      .filter(({ path }) => path === requests[index].path).map(({ id }) => id));
  }

  // Enter on a row that bob can't merge into before some tasks have IDs. Each
  // one gets a step with a suggestion, and nothing is written until the last.
  async askForIds(row, demote) {
    const work = { step: "checking" };
    const { place, session } = this;
    const into = this.placeOf(row);
    this.clearAnswer();
    this.work = work;
    this.renderAnswer();
    let asked = null;
    try {
      await this.takenBack;
      asked = await this.plugin.sendTaskIdRequests(session, place.note, {
        ...row, blockId: into.blockId,
      });
    } catch (_error) {
      asked = taskMergeRefusal("unread");
    }
    if (this.work !== work) {
      return;
    }
    this.work = null;
    if (!asked.ok) {
      // The rows are from before the change.
      this.repliesOf(place).clear();
      this.message = asked.message;
      void this.loadRows();
      return;
    }
    this.openIdStep(into, asked.requests, 0, demote, row.id);
  }

  openIdStep(into, requests, index, demote, rowId = "id") {
    const { path, rawLine, content } = requests[index];
    this.openPlace({ kind: "id", note: this.place.note, into, requests, index, demote },
      { text: this.getRawQuery(), rowId });
    this.setBox(suggestPromptBlockId(rawLine, content, { reservedIds: this.reservedIds(), notePath: path }) || "");
    this.renderResults();
    this.inputEl.select();
  }

  async acceptId(id) {
    const { into, index, demote } = this.place;
    const requests = this.place.requests.map((request, at) =>
      (at === index ? { ...request, id } : request));
    if (index + 1 < requests.length) {
      this.openIdStep(into, requests, index + 1, demote);
      return;
    }
    while (this.place.kind === "id") {
      this.closePlace();
    }
    const target = requests.find((request) => request.into);
    await this.fileInto(target ? { ...into, blockId: target.id } : into, requests, demote);
  }

  // ---- Enter

  openSelectedItem() {
    if (!this.work && this.place && !this.screen.ready) {
      this.enterWaits = "file";
      this.renderAnswer();
      return;
    }
    super.openSelectedItem();
  }

  async openItemAtIndex(index, demote = false) {
    const row = this.visibleItems[index];
    if (!row || this.work || (this.place && !this.screen.ready) || (demote && !this.canDemote(row))) {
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
      this.openPlace({ kind: "section", note: row.note }, { text: this.readBox().note, rowId: row.id });
    } else if (row.action === "name") {
      await this.acceptId(row.blockId);
    } else if (this.armed) {
      await this.fileInto(this.armed.into, [], demote);
    } else if (this.idNote(row)) {
      await this.askForIds(row, demote);
    } else {
      await this.fileInto(this.placeOf(row), [], demote);
    }
  }

  isFiling() {
    return Boolean(this.work && this.work.step === "filing");
  }

  // Dry run, unless the strip has it already. Ask again when there is a reason
  // to, then file. A refusal or a question stays in the picker with nothing
  // written, except for the block IDs of `requests`: bob reads notes on disk, so
  // those come first, and go again when nothing is filed.
  async fileInto(into, requests = [], demote = false) {
    const { plugin, armed } = this;
    const seen = this.shown?.demote;
    const work = { step: "checking", into };
    let ids = armed?.ids;
    // A second key can change the operation. Only the IDs carry over.
    const merge = !demote && armed && !armed.demote ? armed : null;
    let { report = null, picks = null } = merge || {};
    const agreed = new Set((merge ? merge.reasons : []).map((reason) => reason.text));
    // Its IDs are in use, so `clearAnswer` must not take them back.
    this.armed = null;
    this.clearAnswer();
    this.work = work;
    this.renderAnswer();
    const { reviewOrigin } = this.session;
    const stop = (message, question = null) => {
      this.work = null;
      if (this.pickerOpen) {
        if (question) this.armed = { into, ids, picks, ...question };
        else this.takeBackIds(ids);
        this.say(message);
        return;
      }
      // The picker was closed while bob filed, so the answer goes elsewhere.
      this.takeBackIds(ids);
      new Notice(message);
      if (reviewOrigin) {
        void plugin.continueReviewWalkAfter(reviewOrigin, null);
      }
    };
    // Esc, or closing the picker, ends a check.
    const ended = () => {
      if (this.work === work) return false;
      this.takeBackIds(ids);
      return true;
    };
    try {
      await this.takenBack;
      if (requests.length > 0) {
        const before = this.session;
        const added = await plugin.writeSendTaskIds(before, requests);
        if (added.ok) {
          ids = { before, written: added.written };
          this.session = added.session;
        }
        if (ended()) return;
        if (!added.ok) {
          stop(added.message);
          return;
        }
      }
      const { session } = this;
      const request = plugin.sendTaskRequest(session, into, demote);
      if (!request.ok) {
        stop(request.message);
        return;
      }
      const reasonsOf = (next) =>
        sendTaskConfirmReasons(next, plugin.sendTaskAgentStops(session, request, next));
      const isAgreed = (next) => reasonsOf(next).every((reason) => agreed.has(reason.text));
      if (!report) {
        const check = await this.preview.take(into, () => this.work === work, demote);
        if (ended()) return;
        if (!check.ok) {
          stop(check.message);
          return;
        }
        report = check.report;
        if (Array.isArray(report.planned_paths) && report.planned_paths.length === 0) {
          stop(report.summary || "It is already there, so nothing was filed.");
          return;
        }
        // A fast Alt+Enter must not discard fields or rename IDs unseen.
        if (demote && seen !== check && (report.dropped.length || report.renamed_block_ids.length)) {
          stop("", { demote: true });
          return;
        }
        if (!demote && !isAgreed(report)) {
          stop("", { report, reasons: reasonsOf(report) });
          return;
        }
      }
      if (!demote && picks === null) {
        picks = await plugin.pickSendTaskOffers(report);
        if (ended()) return;
        if (picks.length > 0) {
          // A picked offer links the task in Today, which can write other notes.
          const check = await checkTaskMerge(this.app, { ...request, picks });
          if (ended()) return;
          if (!check.ok) {
            stop(check.message);
            return;
          }
          report = check.report;
          if (!isAgreed(report)) {
            stop("", { report, reasons: reasonsOf(report) });
            return;
          }
        }
      }
      work.step = "filing";
      this.renderAnswer();
      const stops = demote ? [] : plugin.sendTaskAgentStops(session, request, report);
      const filed = demote
        ? await runTaskDemote(this.app, request, report)
        : await runTaskMerge(this.app, { ...request, picks }, report, isAgreed);
      if (filed.code === "timeout") {
        // Bob may still write, and its links need the IDs.
        ids = null;
      }
      if (!filed.ok && !filed.undo) {
        if (demote) this.preview.vaultChanged();
        const again = !demote && filed.code === "changed" ? reasonsOf(filed.report) : [];
        stop(filed.message, again.length > 0 ? { report: filed.report, reasons: again } : null);
        return;
      }
      // Bob wrote, so this picker's tasks are gone from where it found them.
      this.filed = true;
      this.work = null;
      this.close();
      if (ids) {
        filed.undo = undoSendTaskIds(filed.undo, ids.written);
      }
      await plugin.finishSendTask(ids ? ids.before : session, filed, stops);
    } catch (_error) {
      if (!this.filed) {
        if (work.step === "filing") ids = null;
        stop(work.step === "filing"
          ? "Filing stopped, so the result is unknown. Check the note before you try again."
          : demote ? "bob task demote failed." : TASK_MERGE_MESSAGES.failed);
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
    const { place } = this;
    // The base picker treats every modified Enter as Enter. Never fall
    // through to a move, merge or filing when demotion is unavailable.
    if (event.key === "Enter" && event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      if (this.work || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (this.verb === "merge" && this.session.discovery.requestedCount === 1 && !this.screen.ready) {
        this.enterWaits = "demote";
        this.renderAnswer();
      } else {
        void this.openItemAtIndex(this.selectedIndex, true);
      }
      return;
    }
    const back = event.key === "Backspace" && place && this.inputEl.value === "";
    const tab = event.key === "Tab" && plain;
    if (back || tab || (event.key === "Enter" && event.repeat === true)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat === true || this.work) {
        return;
      }
      if (back) {
        this.closePlace();
      } else if (tab && !event.shiftKey && !place && !this.readBox().place) {
        this.clearAnswer();
        this.lookInside(this.readBox().note, "Tab");
      } else if (tab && !event.shiftKey && place && place.kind === "task" && this.screen.ready) {
        this.clearAnswer();
        this.lookInsideTask(readSendTaskTaskBox(this.getRawQuery()).task, "Tab");
      }
      return;
    }
    super.handleKeydown(event);
  }
}
