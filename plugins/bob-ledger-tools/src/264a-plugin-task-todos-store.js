// --- Task TODO counts and agent requests for other notes --------------------
// `BobLedgerToolsTaskTodoStoreMixin`, installed in `310-install-methods.js`.
// A link, a chip or a query row shows the count of a task in another note, and
// a link's agent mark names the machine that task's `#agent` will run on.
// The answer for a note is, in order: the text of its open editor, the scan
// cached for the file's current revision, or unknown. Unknown shows nothing,
// because a stale count is worse than none. A miss queues one `cachedRead`
// per note, outside rendering; when an answer changes, the views that draw
// counts repaint and `api.taskTodos.onChange` listeners hear about it. A changed
// request repaints the agent marks alone: it is not a TODO change. The same
// scan names the note's requirements for the diamonds on links to them
// (`148a-task-link-req-marks.js`), and a changed one repaints the link marks.
//
// A scan uses the contract's fixed `#task` filter and Gmail folder, so no
// setting can change a cached answer; the marks toggle only hides it.

const TASK_TODO_STORE_NOTES = 1000;
// A note asked for this recently is never evicted: a page that shows more
// notes than the cache holds would otherwise reread them for ever.
const TASK_TODO_STORE_KEEP_MS = 60 * 1000;
const TASK_TODO_STORE_READS = 8;
const TASK_TODO_STORE_EDIT_MS = 120;
const TASK_TODO_STORE_READ_MS = 16;
// Told the views a request or a requirement, then lost track of the note. No
// note signs like this, so the next answer repaints, even one without any.
const TASK_TODO_REQUESTS_LOST = "\u0000";

// The answers one version of a note gives. Entries are `{ record, text,
// request }`, where `text` is the task's raw source line and `request` its
// `agentRequestIndex` entry, or null. An ID or a line that more than one place
// carries maps to null: it names no task. `signature` covers everything a count
// shows, and `requestSignature` everything a link's machine tag shows, so equal
// signatures need no repaint. `blocks` and `lines` come from the task-link
// marks' note model, which makes an ID ambiguous here exactly when it is for a
// status ring. `reqs` is the note's `taskLinkReqIndex`, signed by
// `reqSignature`.
function taskTodoNoteIndex(records, { blocks, lines }, requests, reqs) {
  const byId = new Map();
  const byLine = new Map();
  const byText = new Map();
  const shown = [];
  const requested = [];
  for (const record of records) {
    const request = requests.get(record.line - 1) || null;
    const entry = Object.freeze({ record, text: lines[record.line - 1], request });
    const { blockId } = record;
    byLine.set(record.line, entry);
    let named = true;
    if (blockId) {
      const at = blocks.get(blockId);
      named = Boolean(at) && at.length === 1 && at[0] === record.line - 1;
      byId.set(blockId, named ? entry : null);
      if (named && request) requested.push(blockId + "\n" + agentRequestKey(request));
    }
    const key = entry.text.trimEnd();
    byText.set(key, byText.has(key) ? null : entry);
    if (record.count && named) {
      const excerpts = record.items.map((item) => `${item.header} ${item.excerpt}`);
      shown.push([blockId || key, record.count, record.armed, ...excerpts].join("\n"));
    }
  }
  return Object.freeze({
    byId, byLine, byText, signature: shown.join("\u0000"), requestSignature: requested.join("\n"),
    reqs, reqSignature: taskLinkReqSignature(reqs),
  });
}

// Null when the scan failed: no answer, rather than a wrong one.
function taskTodoNoteForText(text, path) {
  try {
    const contents = text.replace(/\r\n?/g, "\n");
    const model = taskTodoNoteModel(contents);
    const requests = agentRequestsPossible(contents)
      ? agentRequestIndex(model.texts, model.markdown)
      : AGENT_REQUESTS_NONE;
    const linkModel = taskLinkMarkLiveDocModel(contents, path);
    const reqs = taskLinkReqIndex(linkModel, () => model.reqs || taskReqForestRows(contents, model.markdown));
    return taskTodoNoteIndex(taskTodosFromModel(model), linkModel, requests, reqs);
  } catch (error) {
    return null;
  }
}

function taskTodoRevision(file) {
  if (!file) return null;
  const { mtime, size } = file.stat || {};
  return `${mtime}:${size}`;
}

class BobLedgerToolsTaskTodoStoreMixin {
  setupTaskTodoStore() {
    // Path → entry, least recently asked for first.
    this.taskTodoEntries = new Map();
    // Editor → the path its text belongs to, last edited last.
    this.taskTodoViews = new Map();
    this.taskTodoDocNotes = new WeakMap();
    this.taskTodoListeners ||= new Set();
    this.taskTodoReadQueue = [];
    this.taskTodoReadsActive = 0;
    this.taskTodoReadTimer = null;
    this.taskTodoChanged = new Set();
    this.taskTodoFlushTimer = null;
    this.taskTodoFlushAt = 0;
    if (typeof this.registerEvent !== "function") return;
    const { metadataCache, vault } = this.app;
    if (metadataCache && typeof metadataCache.on === "function") {
      this.registerEvent(metadataCache.on("changed", (file, data) => this.taskTodoFileChanged(file, data)));
    }
    if (vault && typeof vault.on === "function") {
      this.registerEvent(vault.on("rename", (file, oldPath) => this.taskTodoFileRenamed(file, oldPath)));
      this.registerEvent(vault.on("delete", (file) => this.invalidateTaskTodoNote(file && file.path)));
    }
  }

  teardownTaskTodoStore() {
    const timers = this.taskTodoTimerHost();
    timers.clear(this.taskTodoReadTimer);
    timers.clear(this.taskTodoFlushTimer);
    this.taskTodoEntries = null;
    this.taskTodoViews = null;
    this.taskTodoListeners = null;
  }

  taskTodoTimerHost() {
    return this.taskTodoTimers || {
      now: () => Date.now(),
      set: (run, ms) => setTimeout(run, ms),
      clear: (handle) => clearTimeout(handle),
    };
  }

  // --- Lookups ---------------------------------------------------------------

  // The task a link or a query row names, as an index entry. Null when
  // the note is unknown, and when nothing in it, or more than one thing,
  // answers to the name. A block ID never falls back to a line. A row without
  // one is found by its source text, which moves with the task; a bare line
  // number is only as good as the caller's copy of the note.
  taskTodoFind(path, target) {
    const { blockId, line, text } = target || {};
    const note = this.taskTodoNote(path);
    if (!note) return null;
    if (blockId) return note.byId.get(blockId) || null;
    if (typeof text === "string") return note.byText.get(text.trimEnd()) || null;
    return note.byLine.get(line) || null;
  }

  // The current index of a note, or null while it is unknown. Asking is what
  // makes the store follow the note from here on.
  taskTodoNote(path) {
    const entries = this.taskTodoEntries;
    if (!entries || typeof path !== "string" || !/\.md$/i.test(path)) return null;
    const now = this.taskTodoTimerHost().now();
    let entry = entries.get(path);
    if (entry) {
      entries.delete(path);
    } else {
      entry = { note: null, revision: null, failed: null, generation: 0, reading: false, told: undefined };
    }
    entry.askedAt = now;
    entries.set(path, entry);
    for (const [oldest, { askedAt }] of entries) {
      if (entries.size <= TASK_TODO_STORE_NOTES || now - askedAt < TASK_TODO_STORE_KEEP_MS) break;
      entries.delete(oldest);
    }
    const note = this.taskTodoCurrentNote(path, entry) || null;
    // `told` is what the views were last told, so a later answer that differs
    // repaints them. Whoever asks now learns that the note is unknown.
    if (!note) {
      entry.told = null;
      entry.toldRequests = entry.toldRequests ? TASK_TODO_REQUESTS_LOST : null;
      entry.toldReqs = entry.toldReqs ? TASK_TODO_REQUESTS_LOST : null;
    } else if (entry.told === undefined) {
      entry.told = note.signature;
      entry.toldRequests = note.requestSignature;
      entry.toldReqs = note.reqSignature;
    }
    return note;
  }

  // The index, null when there is none to have, or undefined while a read is
  // on its way.
  taskTodoCurrentNote(path, entry) {
    const doc = this.taskTodoLiveDoc(path);
    if (doc) return this.taskTodoNoteForDoc(doc, path);
    const revision = taskTodoRevision(this.taskTodoFile(path));
    if (revision === null || entry.failed === revision) return null;
    if (entry.note && entry.revision === revision) return entry.note;
    this.queueTaskTodoRead(path, entry);
    return undefined;
  }

  taskTodoFile(path) {
    const { vault } = this.app;
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path)
      : null;
    return file && typeof vault.cachedRead === "function" ? file : null;
  }

  // The note's text in the editor that last changed it.
  taskTodoLiveDoc(path) {
    let found = null;
    for (const [view, known] of this.taskTodoViews) {
      if (known === path && taskTodoViewIsLive(view, path)) found = view.state.doc;
    }
    return found;
  }

  taskTodoNoteForDoc(doc, path) {
    const known = this.taskTodoDocNotes.get(doc);
    if (known !== undefined) return known;
    let note = null;
    try {
      const model = this.taskLinkMarkDocModelFor(doc, path);
      note = taskTodoNoteIndex(
        taskTodoRecordsForDoc(doc), model, agentRequestsForDoc(doc), this.taskLinkReqIndexForDoc(doc, model),
      );
    } catch (error) {
      note = null;
    }
    this.taskTodoDocNotes.set(doc, note);
    return note;
  }

  // --- Reads -----------------------------------------------------------------

  queueTaskTodoRead(path, entry) {
    if (entry.reading) return;
    entry.reading = true;
    this.taskTodoReadQueue.push(path);
    if (this.taskTodoReadTimer !== null) return;
    this.taskTodoReadTimer = this.taskTodoTimerHost().set(() => {
      this.taskTodoReadTimer = null;
      this.startTaskTodoReads();
    }, 0);
  }

  startTaskTodoReads() {
    while (this.taskTodoReadsActive < TASK_TODO_STORE_READS && this.taskTodoReadQueue.length) {
      const path = this.taskTodoReadQueue.shift();
      this.taskTodoReadsActive += 1;
      void this.readTaskTodoNote(path).finally(() => {
        this.taskTodoReadsActive -= 1;
        this.startTaskTodoReads();
      });
    }
  }

  async readTaskTodoNote(path) {
    const entry = this.taskTodoEntries && this.taskTodoEntries.get(path);
    if (!entry) return;
    const file = this.taskTodoFile(path);
    const revision = taskTodoRevision(file);
    const { generation } = entry;
    let note = null;
    try {
      if (file) note = taskTodoNoteForText(await this.app.vault.cachedRead(file), path);
    } catch (error) {
      note = null;
    }
    entry.reading = false;
    if (!this.taskTodoEntries || this.taskTodoEntries.get(path) !== entry) return;
    // An edit, a save or a move since the read began makes its text old. The
    // flush asks again and starts a new read.
    if (entry.generation === generation && taskTodoRevision(file) === revision) {
      entry.note = note;
      entry.revision = revision;
      entry.failed = note ? null : revision;
    }
    this.scheduleTaskTodoFlush(path, TASK_TODO_STORE_READ_MS);
  }

  // --- Changes ---------------------------------------------------------------

  // Obsidian's index hands over the text it just read. An open editor may
  // hold newer, unsaved text, and stays the answer.
  taskTodoFileChanged(file, data) {
    const path = file && file.path;
    const entry = this.taskTodoEntries && this.taskTodoEntries.get(path);
    if (!entry) return;
    this.invalidateTaskTodoNote(path);
    if (typeof data !== "string" || this.taskTodoLiveDoc(path)) return;
    entry.note = taskTodoNoteForText(data, path);
    entry.revision = taskTodoRevision(file);
  }

  taskTodoFileRenamed(file, oldPath) {
    if (!this.taskTodoViews) return;
    const path = file && file.path;
    for (const [view, known] of this.taskTodoViews) {
      if (known === oldPath && taskTodoViewPath(view) === path) this.taskTodoViews.set(view, path);
    }
    this.invalidateTaskTodoNote(oldPath);
    this.invalidateTaskTodoNote(path);
  }

  // Forget the cached scan, and any read that has already started.
  invalidateTaskTodoNote(path, delay = TASK_TODO_STORE_READ_MS) {
    const entry = this.taskTodoEntries && this.taskTodoEntries.get(path);
    if (!entry) return;
    entry.note = null;
    entry.failed = null;
    entry.generation += 1;
    this.scheduleTaskTodoFlush(path, delay);
  }

  trackTaskTodoView(view) {
    if (!this.taskTodoViews) return;
    this.taskTodoViews.delete(view);
    this.taskTodoViews.set(view, taskTodoViewPath(view));
  }

  taskTodoViewEdited(view) {
    this.trackTaskTodoView(view);
    this.invalidateTaskTodoNote(taskTodoViewPath(view), TASK_TODO_STORE_EDIT_MS);
  }

  untrackTaskTodoView(view) {
    if (!this.taskTodoViews) return;
    const path = this.taskTodoViews.get(view);
    this.taskTodoViews.delete(view);
    this.invalidateTaskTodoNote(path);
  }

  // One timer for every reason to look again. A read may bring it forward.
  scheduleTaskTodoFlush(path, delay) {
    this.taskTodoChanged.add(path);
    const timers = this.taskTodoTimerHost();
    const at = timers.now() + delay;
    if (this.taskTodoFlushTimer !== null) {
      if (this.taskTodoFlushAt <= at) return;
      timers.clear(this.taskTodoFlushTimer);
    }
    this.taskTodoFlushAt = at;
    this.taskTodoFlushTimer = timers.set(() => {
      this.taskTodoFlushTimer = null;
      this.flushTaskTodoChanges();
    }, delay);
  }

  // Tell the views and the listeners about notes whose answer is not the one
  // they were told. A note that is being read is looked at when it is in.
  flushTaskTodoChanges() {
    const entries = this.taskTodoEntries;
    if (!entries) return;
    const paths = [];
    let repaint = false;
    let repaintAgents = false;
    let repaintReqs = false;
    for (const path of this.taskTodoChanged) {
      const entry = entries.get(path);
      const note = entry && this.taskTodoCurrentNote(path, entry);
      if (!entry || note === undefined) continue;
      const requests = note ? note.requestSignature : null;
      if ((requests || "") !== (entry.toldRequests || "")) repaintAgents = true;
      entry.toldRequests = requests;
      const reqs = note ? note.reqSignature : null;
      if ((reqs || "") !== (entry.toldReqs || "")) repaintReqs = true;
      entry.toldReqs = reqs;
      const signature = note ? note.signature : null;
      const told = entry.told;
      if (signature === told) continue;
      entry.told = signature;
      paths.push(path);
      // Unknown and "no TODO anywhere" both draw nothing.
      if ((signature || "") !== (told || "")) repaint = true;
    }
    this.taskTodoChanged.clear();
    if (repaint) this.scheduleTaskTodoLinksRefresh();
    if (repaintAgents) this.scheduleTaskLinkAgentMarksRefresh();
    if (repaintReqs) this.scheduleTaskLinkMarksRefresh();
    if (!paths.length) return;
    for (const listener of Array.from(this.taskTodoListeners)) {
      try {
        listener({ paths: paths.slice() });
      } catch (error) {
        // One listener never silences the others.
      }
    }
  }

  // --- `api.taskTodos` -------------------------------------------------------

  taskTodoCountFor(path, target) {
    try {
      const found = this.taskTodoFind(path, target);
      return found ? found.record.count : null;
    } catch (error) {
      return null;
    }
  }

  onTaskTodoChange(listener) {
    // Null once the plugin is unloaded.
    if (this.taskTodoListeners === undefined) this.taskTodoListeners = new Set();
    const listeners = this.taskTodoListeners;
    if (!listeners || typeof listener !== "function") return () => {};
    // Its own wrapper, so subscribing one function twice counts twice.
    const entry = (change) => listener(change);
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  }
}

function taskTodoViewInfo(view) {
  return (editorInfoField && view.state.field(editorInfoField, false)) || null;
}

function taskTodoViewPath(view) {
  const info = taskTodoViewInfo(view);
  return (info && info.file && info.file.path) || null;
}

// Whether an editor's text is its note's newest text. A pane that opens
// another file changes its file before its text, so the caller also compares
// the path seen with the text. The editor of a table cell names the note but
// holds one cell. A pane in Reading view keeps its editor, whose text is only
// current while it equals the pane's own.
function taskTodoViewIsLive(view, path) {
  if (taskTodoViewPath(view) !== path) return false;
  const outer = view.dom && view.dom.parentElement;
  if (outer && outer.closest(".cm-editor")) return false;
  const info = taskTodoViewInfo(view);
  if (typeof info.getMode !== "function" || info.getMode() !== "preview") return true;
  return typeof info.getViewData === "function" && info.getViewData() === taskTodoDocText(view.state.doc);
}
