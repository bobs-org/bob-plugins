// Gap Note picker: the Alt+G keyboard-first list over
// `bob gaps list -D DAY -f json`. Needs-note and unnoted gaps come first,
// noted gaps after. Enter opens the card with the gap's kicker, ribbon,
// and prefill; Esc, q, and Ctrl+[ close. Works on past days with no
// `## Gaps` section yet, because bob reads the ledger, not the bullets.

function gapNotePickerDateForView(app, view) {
  try {
    const path = view && view.file && typeof view.file.path === "string" ? view.file.path : null;
    const daily = gapNoteDateFromDailyPath(path);
    if (daily) return daily;
  } catch (_error) {}
  try {
    if (typeof formatLocalDate === "function") return formatLocalDate(new Date());
  } catch (_error) {}
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Flatten a decoded list report into picker rows: settled gaps only, the
// live open tail never stores a note. Needs-note bullets resolve to their
// bullet pin; unnoted gaps to the gap start; noted gaps prefill the first
// note. Needs-note and unnoted rows sort before noted rows, by start.
function gapNotePickerItems(report) {
  const items = [];
  try {
    const gaps = report && Array.isArray(report.gaps) ? report.gaps : [];
    for (const gap of gaps) {
      if (!gap || typeof gap !== "object" || gap.open === true) continue;
      const start = typeof gap.start === "string" ? gap.start.trim() : "";
      const end = typeof gap.end === "string" ? gap.end.trim() : "";
      const display = typeof gap.display === "string" ? gap.display.trim() : "";
      const minutes = Number(gap.minutes);
      if (!start || !end || !display || !Number.isFinite(minutes) || minutes <= 0) continue;
      const notes = Array.isArray(gap.notes) ? gap.notes.filter((note) => note && typeof note === "object") : [];
      const context = gapNoteGapContext(report, gap);
      if (gap.empty && typeof gap.empty === "object" && typeof gap.empty.at === "string") {
        const pin = gapNotesParsePin(gap.empty.at);
        if (pin === null) continue;
        items.push({
          status: "needs-note",
          pin: gapNotesFormatHhmm(pin),
          label: `${start}–${end} · ${display} · needs a note`,
          hint: "needs a note",
          noteText: "",
          gap: context,
          sortKey: start,
        });
      } else if (notes.length === 0) {
        const pin = gapNotesParsePin(start);
        if (pin === null) continue;
        items.push({
          status: "unnoted",
          pin: gapNotesFormatHhmm(pin),
          label: `${start}–${end} · ${display} · unnoted`,
          hint: "unnoted",
          noteText: "",
          gap: context,
          sortKey: start,
        });
      } else {
        const first = notes[0];
        const pin = typeof first.at === "string" ? gapNotesParsePin(first.at) : null;
        if (pin === null) continue;
        const text = typeof first.text === "string" ? first.text : "";
        items.push({
          status: "noted",
          pin: gapNotesFormatHhmm(pin),
          label: `${start}–${end} · ${display} · ${text}${notes.length > 1 ? ` (+${notes.length - 1})` : ""}`,
          hint: "noted",
          noteText: text,
          gap: context,
          sortKey: start,
        });
      }
    }
  } catch (_error) {}
  const rank = (item) => (item.status === "noted" ? 1 : 0);
  items.sort((left, right) => rank(left) - rank(right) || (left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0));
  return items;
}

function gapNotePickerMatches(item, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return true;
  return `${item.pin} ${item.label}`.toLowerCase().includes(needle);
}

class GapNotePickerModal extends gapNoteModalBase() {
  constructor(app, plugin, args = {}) {
    super(app);
    this.plugin = plugin || null;
    this.dateText = typeof args.date === "string" ? args.date : null;
    this.items = Array.isArray(args.items) ? args.items : [];
    this.selected = 0;
    this.query = "";
    this.settled = false;
    this.inputEl = null;
    this.listEl = null;
  }

  visibleItems() {
    return this.items.filter((item) => gapNotePickerMatches(item, this.query));
  }

  onOpen() {
    const { contentEl } = this;
    if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
    else if (contentEl) while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
    if (this.modalEl && typeof this.modalEl.addClass === "function") {
      this.modalEl.addClass("bob-gap-note-picker-modal");
      this.modalEl.setAttribute("role", "dialog");
      this.modalEl.setAttribute("aria-modal", "true");
      this.modalEl.setAttribute("aria-label", "Note a gap");
    }
    if (contentEl && typeof contentEl.addClass === "function") contentEl.addClass("bob-gap-note-picker");
    contentEl.createDiv({ cls: "bob-gap-note-picker-kicker", text: `GAPS · ${this.dateText || ""}` });
    // bob-text: literal gap picker filter
    this.inputEl = contentEl.createEl("input", {
      cls: "bob-gap-note-picker-input",
      attr: { type: "text", placeholder: "Type to filter · Enter notes the gap", "aria-label": "Filter gaps", autocomplete: "off", spellcheck: "false" },
    });
    this.inputEl.addEventListener("input", () => {
      this.query = String(this.inputEl.value == null ? "" : this.inputEl.value);
      this.selected = 0;
      this.renderList();
    });
    this.listEl = contentEl.createDiv({ cls: "bob-gap-note-picker-list" });
    contentEl.addEventListener("keydown", (event) => this.handlePickerKey(event));
    this.inputEl.addEventListener("keydown", (event) => this.handlePickerKey(event));
    this.renderList();
    const win = this.gapNotePickerWindow();
    if (win && typeof win.setTimeout === "function") {
      win.setTimeout(() => {
        try {
          if (this.inputEl && typeof this.inputEl.focus === "function") this.inputEl.focus();
        } catch (_error) {}
      }, 0);
    }
  }

  gapNotePickerWindow() {
    try {
      if (this.containerEl && this.containerEl.ownerDocument && this.containerEl.ownerDocument.defaultView) {
        return this.containerEl.ownerDocument.defaultView;
      }
    } catch (_error) {}
    return typeof window !== "undefined" ? window : null;
  }

  renderList() {
    if (!this.listEl) return;
    if (typeof this.listEl.empty === "function") this.listEl.empty();
    else while (this.listEl.firstChild) this.listEl.removeChild(this.listEl.firstChild);
    const visible = this.visibleItems();
    if (this.selected >= visible.length) this.selected = Math.max(0, visible.length - 1);
    visible.forEach((item, index) => {
      const row = this.listEl.createDiv({ cls: `bob-gap-note-picker-row${index === this.selected ? " is-selected" : ""}` });
      row.setAttribute("data-gap-pin", item.pin);
      row.createSpan({ cls: `bob-gap-note-picker-status bob-gap-note-picker-status-${item.status}`, text: item.status === "noted" ? "◦" : "▫" });
      row.createSpan({ cls: "bob-gap-note-picker-label", text: item.label });
      row.addEventListener("click", () => {
        this.selected = index;
        void this.chooseSelected();
      });
    });
    if (!visible.length) {
      this.listEl.createDiv({ cls: "bob-gap-note-picker-empty", text: "No gaps match — nothing written." });
    }
  }

  moveSelection(delta) {
    const visible = this.visibleItems();
    if (!visible.length) return;
    this.selected = (this.selected + delta + visible.length) % visible.length;
    this.renderList();
  }

  handlePickerKey(event) {
    if (!event || this.settled) return;
    if (event.isComposing || event.keyCode === 229) return;
    const key = String(event.key || "");
    const hasCtrl = event.ctrlKey === true;
    const hasMeta = event.metaKey === true;
    const hasAlt = event.altKey === true;
    if (hasCtrl && !hasMeta && !hasAlt && (event.code === "BracketLeft" || key === "[")) {
      event.preventDefault();
      event.stopPropagation();
      this.closePicker();
      return;
    }
    if (key === "Escape" && !hasCtrl && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      this.closePicker();
      return;
    }
    if ((key === "q" || key === "Q") && !hasCtrl && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      this.closePicker();
      return;
    }
    if ((key === "ArrowDown" || ((key === "n" || key === "N") && hasCtrl)) && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      this.moveSelection(1);
      return;
    }
    if ((key === "ArrowUp" || ((key === "p" || key === "P") && hasCtrl)) && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      this.moveSelection(-1);
      return;
    }
    if (key === "Enter" && !hasCtrl && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      void this.chooseSelected();
    }
  }

  async chooseSelected() {
    if (this.settled) return;
    const visible = this.visibleItems();
    const item = visible[this.selected] || null;
    if (!item || !this.dateText) {
      this.closePicker();
      return;
    }
    this.settled = true;
    try {
      if (this.plugin && typeof this.plugin.gapNotesOpen === "function") {
        await this.plugin.gapNotesOpen(
          { date: this.dateText, pin: item.pin, gap: item.gap || undefined, initialText: item.noteText || undefined },
          undefined,
        );
      }
    } catch (_error) {}
    try {
      this.close();
    } catch (_error) {}
  }

  closePicker() {
    if (this.settled) return;
    this.settled = true;
    try {
      this.close();
    } catch (_error) {}
  }

  onClose() {
    this.settled = true;
    this.inputEl = null;
    this.listEl = null;
  }
}

class BobLedgerToolsGapNotePickerMixin {
  async openGapNotePickerCommand(editor, view) {
    try {
      const precheck = gapNoteRowClaimPrecheck(editor, view);
      if (precheck) {
        const claimed = await this.gapNoteClaimRow(editor, view);
        if (claimed === true) return true;
      }
      return await this.openGapNotePicker(editor, view);
    } catch (_error) {
      return false;
    }
  }

  async openGapNotePicker(editor, view) {
    try {
      if (typeof this.logHistoryIsDesktop === "function" && !this.logHistoryIsDesktop()) {
        return false;
      }
      const supported = await this.gapNotesSupported();
      if (!supported) {
        try {
          new Notice("Gap Notes need a newer bob — update bob-cli and try again.");
        } catch (_error) {}
        return false;
      }
      const date = gapNotePickerDateForView(this.app, view);
      if (!date) return false;
      const fetched = await this.gapNotesSpawnFetch(
        ["gaps", "list", "-D", date, "-f", "json"],
        gapNoteListDecodeReport,
        "bob gaps list",
      );
      if (!fetched || !fetched.ok || !fetched.report) return false;
      const items = gapNotePickerItems(fetched.report);
      if (!items.length) {
        try {
          new Notice("No gaps to note — nothing written.");
        } catch (_error) {}
        return true;
      }
      const modal = new GapNotePickerModal(this.app, this, { date, items });
      try {
        modal.open();
      } catch (error) {
        return false;
      }
      return true;
    } catch (_error) {
      return false;
    }
  }
}
