// The banner and the ghosts in open notes. A ghost is an editor decoration, so
// the note's text, the cursor, folds and copies know nothing of it.
//
// Only a note's own tab gets them. An embed, a hover preview or a table cell
// shows a piece of a note, and a line number means nothing there.

const CONFLICTS_UNMARKED = Object.freeze({ marks: null, widgets: null, places: new Map(), decorations: Decoration?.none, panel: null });
const CONFLICTS_RECHECK_MS = 1000;

function conflictsBannerEl(doc, { id, text, when }, open) {
  const root = doc.createElement("div");
  root.className = "bob-conflicts-banner";
  conflictsEl(root, "span", "bob-conflicts-banner-icon", "⚠\uFE0E").setAttribute("aria-hidden", "true");
  conflictsEl(root, "span", "bob-conflicts-banner-text", when ? `${text} · ${when}` : text);
  const button = conflictsEl(root, "button", "bob-conflicts-banner-review");
  button.type = "button";
  conflictsEl(button, "span", "", "Review");
  conflictsEl(button, "kbd", "bob-conflicts-key", "]c").setAttribute("aria-hidden", "true");
  // The editor keeps the focus, and the card gives it back.
  root.addEventListener("mousedown", (event) => event.preventDefault());
  root.addEventListener("click", () => open(id));
  return root;
}

function conflictsGhostEl(doc, look, open) {
  const root = doc.createElement("div");
  root.className = "bob-conflicts-ghost";
  root.setAttribute("aria-label", "Review this conflict");
  // Obsidian lays out what is directly in the editor its own way.
  const inner = conflictsEl(root, "div", "bob-conflicts-ghost-inner");
  const body = conflictsEl(inner, "div", "bob-conflicts-ghost-body");
  for (const { mark, pieces } of look.rows) {
    const row = conflictsEl(body, "div", `bob-conflicts-ghost-row ${mark === "-" ? "is-removed" : "is-added"}`);
    conflictsEl(row, "span", "bob-conflicts-mark", mark === "-" ? "−" : mark);
    const text = conflictsEl(row, "span", "bob-conflicts-text");
    for (const piece of pieces) conflictsEl(text, piece.changed ? "mark" : "span", "", piece.text);
  }
  if (look.remark) conflictsEl(body, "div", "bob-conflicts-ghost-remark", look.remark);
  if (look.more) conflictsEl(body, "div", "bob-conflicts-ghost-remark", conflictsPlural(look.more, "more line"));
  conflictsEl(inner, "span", "bob-conflicts-ghost-tag", look.tag);
  root.addEventListener("mousedown", (event) => event.preventDefault());
  root.addEventListener("click", () => open(look.id));
  return root;
}

class ConflictGhostWidget extends WidgetType {
  constructor(look, open) {
    super();
    this.look = look;
    this.open = open;
    this.key = JSON.stringify(look);
  }

  eq(other) {
    return other.key === this.key;
  }

  toDOM(view) {
    return conflictsGhostEl(view.dom.ownerDocument, this.look, this.open);
  }

  // A guess for ghosts that are not on the screen yet.
  get estimatedHeight() {
    return 12 + 24 * (this.look.rows.length + (this.look.remark ? 1 : 0) + (this.look.more ? 1 : 0));
  }
}

// `read(state)` has the marks of the note in an editor that is being made, so
// they are there with its first paint. `open(id)` opens the card.
function conflictsMarksField({ refresh, read, open }) {
  const draw = (value) => {
    const count = value.places.size;
    const ranges = Array.from(value.places, ([id, { from, under }], at) => Decoration.widget({
      widget: value.widgets.get(id), block: true, side: under ? at + 1 : at - count,
    }).range(from));
    return { ...value, decorations: count ? Decoration.set(ranges, true) : Decoration.none };
  };
  const mark = (marks, doc, last = CONFLICTS_UNMARKED) => {
    if (!marks) return CONFLICTS_UNMARKED;
    const { banner, path } = marks;
    const isSameNote = last.marks?.path === path;
    return draw({
      marks,
      widgets: new Map(marks.ghosts.map(({ id, look }) => [id, new ConflictGhostWidget(look, open)])),
      places: conflictsPlaces(marks.ghosts, doc, isSameNote ? last.places : undefined),
      // The same function keeps the same panel on the screen.
      panel: isSameNote && JSON.stringify(last.marks.banner) === JSON.stringify(banner) ? last.panel
        : (view) => ({ top: true, dom: conflictsBannerEl(view.dom.ownerDocument, banner, open) }),
    });
  };
  const move = (value, tr) => {
    const places = new Map();
    let isSame = true;
    for (const [id, place] of value.places) {
      const moved = conflictsMovedPlace(place, tr.changes, tr.startState.doc, tr.state.doc);
      if (moved) places.set(id, moved);
      isSame &&= moved?.from === place.from;
    }
    return isSame ? value : draw({ ...value, places });
  };
  // An error here would break the editor. A note without marks is better.
  const safely = (work) => {
    try {
      return work();
    } catch (error) {
      return CONFLICTS_UNMARKED;
    }
  };
  return StateField.define({
    create: (state) => safely(() => mark(read(state), state.doc)),
    update: (value, tr) => {
      const moved = tr.docChanged && value.places.size ? safely(() => move(value, tr)) : value;
      const effect = tr.effects.find((other) => other.is(refresh));
      return effect ? safely(() => mark(effect.value, tr.state.doc, moved)) : moved;
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value) => value.decorations),
      showPanel.from(field, (value) => value.panel),
    ],
  });
}

// Keeps the marks of every open note in step with the list.
class ConflictMarks {
  // `marksFor(path)` is null for a note without conflicts.
  constructor({ app, marksFor, open }) {
    this.app = app;
    this.marksFor = marksFor;
    this.open = open;
    this.boxes = new Set();
    this.refresh = StateEffect.define();
    this.field = conflictsMarksField({ refresh: this.refresh, read: (state) => this.read(state), open });
  }

  // A table cell has an editor of its own in the note's tab, with the note's
  // file, but it is not the tab's editor.
  read(state) {
    if (!editorInfoField || !editorEditorField) return null;
    const tab = state.field(editorInfoField, false);
    if (tab?.getViewType?.() !== "markdown" || state.field(editorEditorField, false) !== tab.editor?.cm) return null;
    return this.marksFor(tab.file?.path);
  }

  // One tab that cannot be painted leaves the others and the alarm alone.
  paint() {
    let isWaiting = false;
    this.app.workspace.iterateAllLeaves(({ view }) => {
      if (view?.getViewType?.() !== "markdown") return;
      try {
        const marks = this.marksFor(view.file?.path);
        isWaiting = this.paintEditor(view.editor?.cm, marks) || isWaiting;
        this.paintReading(view.contentEl.querySelector(".markdown-reading-view"), marks);
      } catch (error) {
        // The next report tries again.
      }
    });
    return isWaiting;
  }

  // True when a ghost waits for the text that bob saw.
  paintEditor(cm, marks) {
    const value = cm?.state.field(this.field, false);
    if (!value) return false;
    const isWaiting = ({ marks: shown, places }) => Boolean(shown) && places.size < shown.ghosts.length;
    if (value.marks?.key === marks?.key && !isWaiting(value)) return false;
    cm.dispatch({ effects: this.refresh.of(marks) });
    return isWaiting(cm.state.field(this.field));
  }

  paintReading(box, marks) {
    if (!box) return;
    const shown = box.querySelector(".bob-conflicts-reading-banner");
    const key = marks ? JSON.stringify(marks.banner) : "";
    if ((shown?.bobConflictsKey || "") === key) return;
    shown?.remove();
    box.classList.toggle("has-bob-conflicts", Boolean(marks));
    if (!marks) {
      this.boxes.delete(box);
      return;
    }
    const banner = conflictsBannerEl(box.ownerDocument, marks.banner, this.open);
    banner.classList.add("bob-conflicts-reading-banner");
    banner.bobConflictsKey = key;
    box.prepend(banner);
    this.boxes.add(box);
  }

  // The editors drop their field with the plugin.
  release() {
    for (const box of [...this.boxes]) this.paintReading(box, null);
  }
}
