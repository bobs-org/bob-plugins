// A CM6 tooltip keeps input focus in the editor. Only the owning view
// handles the keys, before Vim and the ordinary Tab/Enter bindings.
function saseCompletionExtension(plugin, refresh, hideHover) {
  const { StateEffect, StateField } = require("@codemirror/state");
  const { showTooltip, ViewPlugin } = require("@codemirror/view");
  const display = StateEffect.define();
  const popup = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(display)) return effect.value;
        if (value && effect.is(refresh) && !value.job.current()) return null;
      }
      return tr.docChanged || tr.selection ? null : value;
    },
    provide: field => showTooltip.from(field),
  });
  const assist = ViewPlugin.define(view => new SaseCompletion(plugin, view, popup, display, hideHover));
  return { popup, assist, extension: [popup, assist] };
}

function saseMenu(controller, items) {
  const dom = controller.view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-completion";
  dom.setAttribute("role", "listbox");
  dom.setAttribute("aria-label", controller.job.fixes ? "SASE quick fixes" : "SASE completions");
  const rows = items.map((item, index) => {
    const row = dom.createDiv({ cls: "bob-sase-option" });
    row.setAttribute("role", "option");
    row.createEl("span", { text: item.label });
    const detail = item.detail || item.labelDetails?.description;
    if (detail) row.createEl("small", { text: detail });
    row.addEventListener("mousedown", event => {
      event.preventDefault();
      if (event.button === 0) controller.accept(index);
    });
    return row;
  });
  const select = index => {
    rows[controller.index]?.removeAttribute("aria-selected");
    controller.index = (index + rows.length) % rows.length;
    const row = rows[controller.index];
    row.setAttribute("aria-selected", "true");
    row.scrollIntoView({ block: "nearest" });
  };
  controller.select = select;
  // Obsidian handles New note and Command palette before editor keydown.
  // Shadow only those shortcuts, and only for this tooltip's lifetime.
  const { app } = controller.plugin;
  const scope = new Scope(app.scope);
  for (const key of ["n", "p"]) {
    scope.register(["Ctrl"], key, event =>
      !controller.view.contentDOM.contains(event.target) || !controller.key(event));
  }
  return {
    dom,
    mount() {
      app.keymap.pushScope(scope);
      select(Math.max(0, items.findIndex(item => item.preselect)));
    },
    destroy: () => app.keymap.popScope(scope),
  };
}

class SaseCompletion {
  constructor(plugin, view, popup, display, hideHover) {
    this.plugin = plugin;
    this.view = view;
    this.popup = popup;
    this.display = display;
    this.hideHover = hideHover;
    this.onKey = event => {
      if (event.defaultPrevented || view.composing || !this.key(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    view.dom.addEventListener("keydown", this.onKey, true);
  }

  destroy() {
    this.view.dom.removeEventListener("keydown", this.onKey, true);
    this.cancel();
  }

  cancel() {
    this.job?.client.rpc?.cancel(this);
    this.job = null;
    this.select = null;
  }

  dismiss() {
    this.cancel();
    if (this.view.state.field(this.popup, false)) {
      this.view.dispatch({ effects: this.display.of(null) });
    }
  }

  key(event) {
    const open = this.view.state.field(this.popup);
    // Escape can arrive before the first server response. Never let a
    // canceled request reopen a popup after returning to Vim normal mode.
    if (!open && saseCompletionKey(event, true) === "dismiss") {
      this.stops = null;
      if (!this.job) return false;
      this.dismiss();
      return true;
    }
    switch (saseCompletionKey(event, open, this.stops)) {
      case "complete": return this.start();
      case "advance": {
        this.stops.shift();
        const selection = this.stops[0];
        if (this.stops.length === 1) this.stops = null;
        this.view.dispatch({ selection, scrollIntoView: true });
        return true;
      }
      case "accept": this.accept(this.index); return true;
      case "next": this.select(this.index + 1); return true;
      case "previous": this.select(this.index - 1); return true;
      case "dismiss": this.dismiss(); return true;
    }
    return false;
  }

  update(update) {
    if (update.focusChanged && !this.view.hasFocus) {
      this.stops = null;
      this.cancel();
      // Dispatch only after CM6 finishes its current update.
      if (update.state.field(this.popup)) queueMicrotask(() => {
        if (!this.view.destroyed && !this.view.hasFocus) this.dismiss();
      });
      return;
    }
    if (!update.docChanged && !update.selectionSet) {
      if (this.job && !this.job.current()) this.cancel();
      return;
    }
    const continuing = this.job && !this.job.fixes;
    this.cancel();
    if (this.stops) {
      const { main } = update.state.selection;
      this.stops = this.stops.map((stop, i) => ({
        anchor: update.changes.mapPos(stop.anchor, i ? 1 : -1),
        head: update.changes.mapPos(stop.head, 1),
      }));
      const active = this.stops[0];
      if (main.from < active.anchor || main.to > active.head || !this.plugin.fenceAt(this.view, main.head) ||
          update.transactions.some(tr => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) this.stops = null;
    }
    const client = this.plugin.documents?.client;
    if (!client?.ready || !update.docChanged || !this.view.hasFocus || this.view.composing ||
        !update.transactions.some(tr => tr.isUserEvent("input.type") || (continuing && tr.isUserEvent("delete")))) return;
    const { main, ranges } = update.state.selection;
    if (ranges.length !== 1 || !main.empty) return;
    // A paired bracket insertion leaves the caret between the two characters.
    let typed;
    update.changes.iterChanges((_from, _to, start, end, insert) => {
      if (start + 1 === main.head && (end === main.head || end === main.head + 1)) {
        typed = insert.sliceString(0, 1);
      } else if (continuing && start === end && end === main.head) typed = "";
    });
    if (typed == null) return;
    const trigger = client.triggerCharacters.includes(typed) ? typed : null;
    if (trigger || typed === "(" || (continuing && !/\s/.test(typed))) {
      this.start(trigger, typed === "(");
    }
  }

  // Flush only when the user needs a reply before the normal 80 ms debounce.
  // Capture both the immutable CM6 doc and the mutable LSP document's version.
  start(trigger = null, format = false, issuePos = null) {
    const { plugin, view } = this;
    const { state } = view;
    const { main, ranges } = state.selection;
    const client = plugin.documents?.client;
    if (!client?.ready || state.readOnly || ranges.length !== 1 || !main.empty) return false;
    const pos = issuePos ?? main.head;
    const fence = plugin.fenceAt(view, pos);
    const path = saseEditorPath(state);
    if (!path || !fence) return false;
    if (!saseDocument(plugin, path, fence)) plugin.documents.update(path, plugin.fences(state.doc));
    const document = saseDocument(plugin, path, fence);
    if (!document) return false;
    const { uri, version } = document;
    const position = sasePosition(fence, pos);
    this.dismiss();
    const job = this.job = {
      client, document, fence, pos, position, fixes: issuePos != null,
      current: () => this.job === job && !plugin.unloaded && !view.destroyed && !view.state.readOnly &&
        state.doc === view.state.doc && main.eq(view.state.selection.main) &&
        path === saseEditorPath(view.state) && document.version === version &&
        document === saseDocument(plugin, path, fence),
      request: (method, params) => client.request(method, params, { key: this, timeout: 3000 }),
    };
    this.load(job, trigger, format).catch(() => {
      if (this.job === job) this.dismiss();
    });
    return true;
  }

  async load(job, trigger, format) {
    const { client, document, position, fence, pos, fixes } = job;
    const textDocument = { uri: document.uri };
    if (format && client.formatOnParen) {
      const edits = await job.request("textDocument/onTypeFormatting", {
        textDocument, position, ch: "(",
        options: { tabSize: this.view.state.tabSize, insertSpaces: !fence.contentPrefix.includes("\t") },
      }).catch(() => null);
      if (!job.current()) return;
      const mapped = saseEdits(fence, edits);
      if (mapped) {
        this.apply(mapped, "input.format");
        // Collapse moves the caret and invalidates the original request range.
        if (trigger) this.start(trigger);
        return;
      }
    }
    let items;
    if (fixes) {
      const diagnostics = saseIssuesAt(fence, document.diagnostics, pos);
      if (!diagnostics.length) return this.dismiss();
      const actions = await job.request("textDocument/codeAction", {
        textDocument, range: diagnostics[0].range, context: { diagnostics, only: ["quickfix"] },
      });
      if (!job.current()) return;
      items = saseQuickFixes(fence, document, actions);
      if (!items.length) new Notice("No SASE quick fixes for this diagnostic.");
    } else {
      const result = await job.request("textDocument/completion", {
        textDocument, position,
        context: trigger ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 },
      });
      if (!job.current()) return;
      items = (result?.items || result || []).filter(item => typeof item?.label === "string");
    }
    if (!items.length) return this.dismiss();
    job.items = items;
    this.view.dispatch({ effects: [
      this.hideHover.of(null),
      this.display.of({ pos, job, create: () => saseMenu(this, items) }),
    ] });
  }

  async accept(index) {
    const job = this.job;
    if (!job?.current() || job.accepting) return;
    job.accepting = true;
    const item = job.items[index];
    if (job.fixes) return this.apply(item.mapped, "input.fix");
    let resolved = item;
    if (job.client.resolveCompletion) {
      const details = await job.request("completionItem/resolve", item).catch(() => null);
      if (!job.current()) return;
      resolved = { ...item, ...details };
    }
    const mapped = saseCompletionEdits(job.fence, job.position, resolved);
    if (!mapped) return this.dismiss();
    this.apply(mapped, "input.complete");
    const command = resolved.command;
    if (command?.command === "sase.macroLsp.acceptCompletion") {
      const { plugin, view } = this;
      const path = saseEditorPath(view.state);
      plugin.documents.update(path, plugin.fences(view.state.doc));
      if (job.client.documents.get(job.document.uri) === job.document) {
        job.client.request("workspace/executeCommand", {
          command: command.command, arguments: command.arguments,
        }).catch(() => {});
      }
    }
  }

  apply(mapped, userEvent) {
    const completing = userEvent === "input.complete";
    const isolate = requireOptionalNodeModule("@codemirror/commands")?.isolateHistory;
    this.stops = null;
    this.cancel();
    this.view.dispatch({
      changes: mapped.changes,
      selection: completing ? mapped.stops[0] : undefined,
      effects: this.display.of(null),
      annotations: isolate ? isolate.of("full") : undefined,
      userEvent, scrollIntoView: true,
    });
    if (completing && mapped.stops.length > 1) this.stops = mapped.stops;
  }
}
