// Completion has three separate parts. The session is the token the user is
// typing in. A job is the one request in flight for it. The popup field holds
// the rows, and maps them through an edit before anything can read a key.

// Null when nothing moved, like a selection echo after typing.
function saseCause(tr) {
  if (!tr.docChanged) return tr.newSelection.eq(tr.startState.selection) ? null : "other";
  if (tr.isUserEvent("input.type") && !tr.isUserEvent("input.type.compose")) return "typed";
  return tr.isUserEvent("delete") && !tr.isUserEvent("delete.cut") ? "deleted" : "other";
}

function saseCaret(plugin, state) {
  const { main, ranges } = state.selection;
  if (ranges.length !== 1 || !main.empty || state.readOnly) return null;
  const path = saseEditorPath(state);
  const fence = path && plugin.fenceAt({ state }, main.head);
  if (!fence) return null;
  const { line, character } = sasePosition(fence, main.head);
  const before = fence.payloadLines[line].slice(0, character);
  const token = saseToken(before);
  return { path, fence, pos: main.head, before, token, from: main.head - token.length };
}

// A paired insertion leaves the caret between the two characters.
function saseTypedOpener(changes, head) {
  let found = false;
  changes.iterChanges((_from, _to, start, end, insert) => {
    if (start + 1 === head && (end === head || end === head + 1) && insert.sliceString(0, 1) === "(") found = true;
  });
  return found;
}

function saseAwaited(token) {
  return /%|#\p{L}/u.test(token);
}

// Carry rows through typing and deleting in one token. Everything else
// closes the list. These rows are for display and never supply an edit.
function saseHold(plugin, list, tr) {
  const cause = saseCause(tr);
  if (!cause) return list;
  if (cause === "other" || list.fixes || !list.token) return null;
  const caret = saseCaret(plugin, tr.state);
  const from = tr.changes.mapPos(list.from, -1);
  if (!caret?.token || caret.from !== from || caret.path !== list.path) return null;
  const moved = { ...list, from, pos: from, token: caret.token };
  if (list.status) return saseAwaited(caret.token) ? moved : null;
  const { request, shows } = saseRequestFor({ before: caret.before, cause, active: true }, list.triggers);
  if (!request) return null;
  const spans = list.spans.map(span => ({ from: tr.changes.mapPos(span.from, -1), to: tr.changes.mapPos(span.to, 1) }));
  const queries = saseQueries(tr.newDoc, spans, caret.pos);
  const rows = saseNarrow(list.all, queries);
  return {
    ...moved, ...saseChoose(rows, queries, list.selected, list.chosen),
    rows, spans, queries, open: shows && rows.length > 0,
  };
}

// A CM6 tooltip keeps input focus in the editor. Only the owning view
// handles the keys, before Vim and the ordinary Tab/Enter bindings.
function saseCompletionExtension(plugin, refresh, hideHover) {
  const { StateEffect, StateField } = require("@codemirror/state");
  const { EditorView, showTooltip, ViewPlugin } = require("@codemirror/view");
  const display = StateEffect.define();
  const typedFence = StateField.define({ create: () => null, update: saseTypedFence });
  const popup = StateField.define({
    create: () => null,
    update(list, tr) {
      for (const effect of tr.effects) {
        if (effect.is(display)) return effect.value;
        if (effect.is(refresh) && list?.reply && !list.reply.bound()) return null;
      }
      return list && saseHold(plugin, list, tr);
    },
    // A hidden list, such as the prefetch for a bare #, has no tooltip.
    provide: field => showTooltip.from(field, list => list?.open || list?.status ? list : null),
  });
  const assist = ViewPlugin.define(view => new SaseCompletion(plugin, view, popup, display, hideHover, typedFence));
  // Focus never leaves the editor, so it has to name the selected row.
  const attributes = EditorView.contentAttributes.compute([popup], state => {
    const list = state.field(popup);
    return list?.open ? {
      "aria-autocomplete": "list", "aria-haspopup": "listbox", "aria-controls": list.id,
      "aria-activedescendant": list.id + "-" + list.rows.indexOf(list.selected),
    } : {};
  });
  return { popup, assist, extension: [popup, typedFence, attributes, assist] };
}

let saseMenus = 0;

class SaseCompletion {
  constructor(plugin, view, popup, display, hideHover, typedFence) {
    this.plugin = plugin;
    this.view = view;
    this.popup = popup;
    this.display = display;
    this.hideHover = hideHover;
    this.id = "bob-sase-menu-" + ++saseMenus;
    this.menu = () => saseMenu(this);
    this.notice = () => saseStartupNotice(this);
    // Resolve has its own key, so it never cancels a completion request.
    this.resolveKey = {};
    this.onKey = event => {
      if (event.defaultPrevented || view.composing) return;
      if (!this.key(event) && (this.stops || !saseStartRecipe(plugin, view, typedFence, event))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    view.dom.addEventListener("keydown", this.onKey, true);
    plugin.completions.add(this);
  }

  destroy() {
    this.view.dom.removeEventListener("keydown", this.onKey, true);
    this.plugin.completions.delete(this);
    this.retire();
  }

  get list() {
    return this.view.state.field(this.popup, false) ?? null;
  }

  show(list) {
    if (list || this.list) this.view.dispatch({ effects: this.display.of(list) });
  }

  // Drop a waiting accept. The rows stay.
  release() {
    if (!this.accepting) return;
    clearTimeout(this.accepting.timer);
    this.accepting.client.rpc?.cancel(this.resolveKey);
    this.accepting = null;
  }

  // End the session without dispatching, so this is safe in a CM6 update.
  retire() {
    clearTimeout(this.noticeTimer);
    this.release();
    this.job?.client.rpc?.cancel(this);
    this.job = null;
    this.session = null;
  }

  dismiss() {
    this.retire();
    this.show(null);
  }

  // The field closes itself on edits. Blur and a lost session leave it open,
  // and CM6 allows no dispatch until its current update is done.
  sweep() {
    if (!this.list) return;
    queueMicrotask(() => {
      if (!this.view.destroyed && !this.session && !this.job) this.show(null);
    });
  }

  key(event) {
    const { list } = this;
    const open = !!list?.open;
    // With no rows on screen, Escape still belongs to the editor and Vim.
    // Cancel the request, so a late reply cannot open a menu afterwards.
    if (!open && saseCompletionKey(event, true) === "dismiss") {
      this.stops = null;
      this.dismiss();
      return false;
    }
    switch (saseCompletionKey(event, open, this.stops)) {
      case "complete": return this.complete();
      case "advance": {
        this.stops.shift();
        const selection = this.stops[0];
        if (this.stops.length === 1) this.stops = null;
        this.view.dispatch({ selection, scrollIntoView: true });
        return true;
      }
      case "accept":
        if (event.key === "Enter" && !list.fixes && this.finished(list)) {
          this.dismiss();
          return false;
        }
        this.accept(list.selected);
        return true;
      case "next": this.move(1); return true;
      case "previous": this.move(-1); return true;
      case "dismiss":
        if (!list.fixes && list.token) this.silenced = { path: list.path, from: list.from };
        this.dismiss();
        return true;
    }
    return false;
  }

  finished({ selected: { item, span }, spans }) {
    const { from, to } = spans[span];
    return saseKeyChoice({
      // Without an edit yet, nothing is known to match the live text.
      span: item.textEdit ? this.view.state.sliceDoc(from, to) : "",
      insert: saseTemplate(item),
      pending: !!this.job,
      snippet: item.insertTextFormat === 2,
      extra: !!item.additionalTextEdits?.length,
    }).return === "host";
  }

  move(step) {
    this.release();
    const { list } = this;
    const { rows, selected } = list;
    const index = (rows.indexOf(selected) + step + rows.length) % rows.length;
    this.show({ ...list, selected: rows[index], chosen: true });
  }

  update(update) {
    if (update.focusChanged && !this.view.hasFocus) {
      this.stops = null;
      this.retire();
      this.sweep();
      return;
    }
    let cause = null;
    for (const tr of update.transactions) if (cause !== "other") cause = saseCause(tr) ?? cause;
    if (!cause) return;
    this.release();
    const { state, changes } = update;
    const { main } = state.selection;
    if (this.stops) {
      this.stops = this.stops.map((stop, i) => ({
        anchor: changes.mapPos(stop.anchor, i ? 1 : -1),
        head: changes.mapPos(stop.head, 1),
      }));
      const active = this.stops[0];
      if (main.from < active.anchor || main.to > active.head || !this.plugin.fenceAt(this.view, main.head) ||
          update.transactions.some(tr => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) this.stops = null;
    }

    const last = this.session;
    const caret = last || this.silenced || cause !== "other" ? saseCaret(this.plugin, state) : null;
    const inside = (old, side) => !!caret?.token && caret.path === old?.path && caret.from === changes.mapPos(old.from, side);
    if (this.silenced) this.silenced = inside(this.silenced, 1) ? { path: caret.path, from: caret.from } : null;
    const active = !!last?.caret.token && inside(last.caret, -1);
    const opener = cause === "typed" && saseTypedOpener(changes, main.head);
    if (!caret?.token || cause === "other" || (cause === "deleted" && !active) || (this.silenced && !opener) ||
        !this.view.hasFocus || this.view.composing) {
      this.retire();
      this.sweep();
      return;
    }
    this.begin(caret, cause, active ? last.started : Date.now());
    this.ask(opener);
  }

  // Remember the latest input with its exact snapshot. The server may not be
  // ready for it, or may reopen the document before it answers.
  begin(caret, cause, started = Date.now()) {
    const { doc, selection } = this.view.state;
    this.session = { caret, cause, started, doc, main: selection.main, reply: null };
  }

  complete() {
    const caret = saseCaret(this.plugin, this.view.state);
    if (!caret) return false;
    if (this.list?.fixes) this.dismiss();
    this.release();
    this.silenced = null;
    this.begin(caret, "explicit");
    return this.ask();
  }

  // Apply the shared rules to the session. False means nothing was sent.
  ask(opener = false) {
    const { plugin, session: { caret, cause } } = this;
    const client = plugin.documents?.client;
    if (!client?.ready) {
      if (plugin.starting && !this.silenced) {
        this.announce();
        return true;
      }
    } else {
      const { request, shows } = saseRequestFor({
        before: caret.before, cause, active: true, silenced: !!this.silenced,
      }, client.triggerCharacters);
      const format = opener && client.formatOnParen;
      const reply = (request || format) && this.snapshot(caret);
      if (reply) {
        const job = this.job = { ...reply, session: this.session, request, shows, format };
        this.load(job).catch(() => this.fail(job));
        return true;
      }
    }
    this.retire();
    this.sweep();
    return false;
  }

  // Capture the immutable CM6 doc and the mutable LSP document's version.
  // Flush text the 80 ms sync has not sent yet.
  snapshot({ path, fence }, pos = this.view.state.selection.main.head) {
    const { plugin, view } = this;
    const { doc, selection: { main } } = view.state;
    const { documents } = plugin;
    if (!saseDocument(plugin, path, fence)) documents.update(path, plugin.fences(doc));
    const document = saseDocument(plugin, path, fence);
    if (!document) return null;
    const { client } = documents;
    const { rpc } = client;
    const { version } = document;
    const bound = () => plugin.documents === documents && client.ready && client.rpc === rpc &&
      client.documents.get(document.uri) === document;
    return {
      client, rpc, document, path, fence, pos, position: sasePosition(fence, pos), bound,
      current: () => bound() && !plugin.unloaded && !view.destroyed && !view.state.readOnly &&
        view.state.doc === doc && view.state.selection.main.eq(main) && path === saseEditorPath(view.state) &&
        document.version === version && document === saseDocument(plugin, path, fence),
    };
  }

  // Readiness, a restart or a new project binding. Ask again for the same
  // input, once, and only if the user has not moved on or dismissed it.
  resume() {
    const { session, plugin, view } = this;
    if (!session) return;
    const ready = plugin.documents?.client.ready;
    if (ready) {
      const { doc, selection } = view.state;
      if (doc !== session.doc || !selection.main.eq(session.main) || !view.hasFocus) return this.dismiss();
      if ((this.job ?? session.reply)?.bound()) return;
    } else if (!plugin.starting) return this.dismiss();
    clearTimeout(this.noticeTimer);
    this.release();
    // These rows belong to the old binding, but the user's choice still counts.
    if (this.list?.rows) session.held = this.list;
    this.show(null);
    if (ready) this.ask();
  }

  announce() {
    clearTimeout(this.noticeTimer);
    const { session } = this;
    const { caret: { path, token, from }, cause, started } = session;
    if (this.list?.status || (cause !== "explicit" && !saseAwaited(token))) return;
    this.noticeTimer = setTimeout(() => {
      if (this.session !== session || !this.plugin.starting || this.view.destroyed) return;
      this.show({ status: true, path, token, from, pos: from, create: this.notice });
    }, Math.max(0, started + 150 - Date.now()));
  }

  async load(job) {
    const { client, document, position, fence, request } = job;
    const textDocument = { uri: document.uri };
    if (job.format) {
      const edits = await client.request("textDocument/onTypeFormatting", {
        textDocument, position, ch: "(",
        options: { tabSize: this.view.state.tabSize, insertSpaces: !fence.contentPrefix.includes("\t") },
      }, { key: this, timeout: 3000 }).catch(() => null);
      if (this.job !== job) return;
      const mapped = job.current() && saseEdits(fence, edits);
      if (mapped) {
        this.apply(mapped, "input.format");
        // The collapse moved the caret and the token. Ask from there.
        const caret = request && saseCaret(this.plugin, this.view.state);
        if (!caret) return;
        this.begin(caret, "typed");
        this.ask();
        return;
      }
      if (!request) return this.dismiss();
    }
    const result = await client.request("textDocument/completion", {
      textDocument, position,
      context: request === "explicit" ? { triggerKind: 1 } : { triggerKind: 2, triggerCharacter: request },
    }, { key: this, timeout: 10000 });
    if (this.job !== job) return;
    if (!job.current()) return this.fail(job);
    this.job = null;
    job.session.reply = job;
    this.receive(job, result?.items ?? result ?? []);
  }

  // A failed request can't confirm the held rows, so they go. The session
  // stays, and the next edit asks again.
  fail(job) {
    if (this.job !== job) return;
    this.job = null;
    if (job.session && job.bound()) job.session.reply = job;
    this.release();
    this.show(null);
  }

  receive(job, items) {
    const { session: { caret, doc }, fence, position, pos, shows } = job;
    const { rows, spans } = saseRows(fence, position, caret.from, items);
    if (!rows.length) {
      this.release();
      this.show(null);
      return;
    }
    const held = this.list ?? job.session.held;
    const queries = saseQueries(doc, spans, pos);
    const effects = [this.display.of({
      id: this.id, path: caret.path, token: caret.token, from: caret.from, pos: caret.from,
      triggers: job.client.triggerCharacters, reply: job, all: rows, rows, spans, queries, open: shows, create: this.menu,
      ...saseChoose(rows, queries, held?.selected, held?.chosen),
    })];
    if (shows) effects.push(this.hideHover.of(null));
    this.view.dispatch({ effects });

    const { accepting } = this;
    if (!accepting) return;
    const matches = rows.filter(row => saseSameRow(row, accepting.row));
    if (saseReplyApplies({
      current: job.current(), matches: matches.length, elapsedMs: Date.now() - accepting.started,
    })) this.finish(accepting, job, matches[0]);
    else this.release();
  }

  // Take one row for one key or click. Rows held through an edit wait for the
  // reply in flight. Fresh rows apply at once.
  accept(row) {
    const { list } = this;
    if (!list?.open || !row || this.accepting) return;
    const { reply } = list;
    if (!this.job && !reply.current()) return this.dismiss();
    if (list.fixes) return this.apply(row.mapped, "input.fix");
    const accepting = this.accepting = { row, client: reply.client, started: Date.now() };
    accepting.timer = setTimeout(() => {
      if (this.accepting === accepting) this.release();
    }, SASE_ACCEPT_MS);
    if (!this.job) this.finish(accepting, reply, row);
  }

  async finish(accepting, reply, { item }) {
    const { client, document, fence, path, position } = reply;
    let resolved = item;
    if (client.resolveCompletion && saseDeferred(item)) {
      const timeout = Math.max(1, accepting.started + SASE_ACCEPT_MS - Date.now());
      const details = await client.request("completionItem/resolve", item, { key: this.resolveKey, timeout }).catch(() => null);
      if (this.accepting !== accepting) return;
      resolved = { ...item, ...details };
      if (!resolved.textEdit) return this.release();
    }
    const mapped = reply.current() && saseCompletionEdits(fence, position, resolved);
    if (!mapped) return this.dismiss();
    const { plugin, view } = this;
    const before = view.state.doc;
    this.apply(mapped, "input.complete");
    const { command, arguments: args } = resolved.command ?? {};
    if (command !== "sase.macroLsp.acceptCompletion" || view.state.doc === before) return;
    plugin.documents.update(path, plugin.fences(view.state.doc));
    if (client.documents.get(document.uri) === document) {
      client.request("workspace/executeCommand", { command, arguments: args }).catch(() => {});
    }
  }

  fix(pos) {
    const { plugin, view } = this;
    const { state } = view;
    const fence = plugin.fenceAt(view, pos);
    const path = saseEditorPath(state);
    if (!plugin.documents?.client.ready || !path || !fence || state.readOnly ||
        state.selection.ranges.length !== 1 || !state.selection.main.empty) return false;
    this.dismiss();
    const reply = this.snapshot({ path, fence }, pos);
    if (!reply) return false;
    const job = this.job = reply;
    this.loadFixes(job).catch(() => this.fail(job));
    return true;
  }

  async loadFixes(job) {
    const { client, document, fence, path, pos } = job;
    const diagnostics = saseIssuesAt(fence, document.diagnostics, pos);
    if (!diagnostics.length) return this.dismiss();
    const actions = await client.request("textDocument/codeAction", {
      textDocument: { uri: document.uri }, range: diagnostics[0].range, context: { diagnostics, only: ["quickfix"] },
    }, { key: this, timeout: 3000 });
    if (this.job !== job) return;
    if (!job.current()) return this.dismiss();
    this.job = null;
    const rows = saseQuickFixes(fence, document, actions).map(fix => ({ item: fix, label: fix.label, mapped: fix.mapped }));
    if (!rows.length) {
      new Notice("No SASE quick fixes for this diagnostic.");
      return this.dismiss();
    }
    this.view.dispatch({ effects: [this.hideHover.of(null), this.display.of({
      id: this.id, fixes: true, path, from: pos, pos, reply: job, all: rows, rows, open: true, create: this.menu,
      selected: rows.find(row => row.item.preselect) ?? rows[0],
    })] });
  }

  apply(mapped, userEvent) {
    const completing = userEvent === "input.complete";
    // A plain completion inside a snippet field leaves the fields after it.
    if (!completing || mapped.stops.length > 1) this.stops = null;
    this.retire();
    this.view.dispatch({
      changes: mapped.changes,
      selection: completing ? mapped.stops[0] : undefined,
      effects: this.display.of(null),
      annotations: saseIsolated(),
      userEvent, scrollIntoView: true,
    });
    if (completing && mapped.stops.length > 1) this.stops = mapped.stops;
  }
}
