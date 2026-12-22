// One menu stays mounted from the first visible row until the list closes.
// CM6 keeps this DOM while the tooltip's `create` stays the same function.
function saseMenu(controller) {
  const { view, popup, plugin: { app } } = controller;
  const dom = view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-completion";
  dom.setAttribute("role", "listbox");
  const options = [];
  let painted;
  let active;

  const option = () => {
    const el = dom.createDiv({ cls: "bob-sase-option" });
    const entry = { el, label: el.createEl("span"), detail: el.createEl("small"), row: null };
    el.setAttribute("role", "option");
    el.addEventListener("mousedown", event => {
      event.preventDefault();
      if (event.button === 0) controller.accept(entry.row);
    });
    return entry;
  };
  const reveal = () => active?.el.scrollIntoView({ block: "nearest" });
  const paint = list => {
    if (list === painted) return;
    if (list.rows !== painted?.rows) {
      list.rows.forEach((row, i) => {
        const entry = options[i] ??= option();
        if (entry.row === row) return;
        entry.row = row;
        entry.label.textContent = row.label;
        entry.detail.textContent = row.item.detail || row.item.labelDetails?.description || "";
      });
      for (const { el } of options.splice(list.rows.length)) el.remove();
    }
    painted = list;
    active?.el.removeAttribute("aria-selected");
    active = options[list.rows.indexOf(list.selected)];
    active?.el.setAttribute("aria-selected", "true");
    dom.setAttribute("aria-label", list.fixes ? "SASE quick fixes" : "SASE completions");
  };
  paint(view.state.field(popup));

  // Obsidian handles New note and Command palette before editor keydown.
  // Shadow only those shortcuts, and only for this tooltip's lifetime.
  const scope = new Scope(app.scope);
  for (const key of ["n", "p"]) {
    scope.register(["Ctrl"], key, event =>
      !view.contentDOM.contains(event.target) || !controller.key(event));
  }
  return {
    dom,
    mount() {
      app.keymap.pushScope(scope);
      reveal();
    },
    update({ state }) {
      const list = state.field(popup);
      if (!list?.open || list === painted) return;
      paint(list);
      reveal();
    },
    destroy: () => app.keymap.popScope(scope),
  };
}

// Bob Snippets leaves Tab alone while it can see .bob-sase-completion. This
// message owns no keys, so it must not use that class.
function saseStartupNotice(view) {
  const dom = view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-startup";
  dom.setAttribute("role", "status");
  dom.textContent = "Starting SASE…";
  return { dom };
}
