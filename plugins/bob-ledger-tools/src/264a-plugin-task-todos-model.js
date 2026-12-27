// --- Task TODOs: one record per task ---------------------------------------
// Pure twin of bob-cli `src/native/task_todos.rs`; the contract is
// `docs/task-todos.md` and every TT and TR vector runs against this fragment.
// It composes the note's existing readers through `taskAnatomyNoteModel`, so
// ownership, roles, requirements and fences are decided once.
//
// A failed scan is `null`, never an empty result: a wrong zero would tell the
// user a task is ready. Lines are one-based, like the task CLI. Spans are
// half-open UTF-16 offsets into the raw line, without its line ending.

const TASK_TODO_MAX_EXCERPT = 120;
const TASK_TODO_CLOSED = new Set(["x", "X", "-"]);

// How a row's own text and the rows beneath it count. A live scope is its
// kind's name; these three are the others.
const TASK_TODO_DRAWER = "(drawer)"; // Its rows count, its name does not.
const TASK_TODO_MET = "(met)"; // Only a pending requirement beneath counts.
const TASK_TODO_DEAD = "(dead)"; // Nothing here counts, at any depth.

function taskTodoLiveKind(scope) {
  return scope === TASK_TODO_DRAWER || scope === TASK_TODO_MET || scope === TASK_TODO_DEAD
    ? null
    : scope;
}

function taskTodoBeneath(scope, kind) {
  return scope === TASK_TODO_MET || scope === TASK_TODO_DEAD ? scope : kind;
}

function taskTodoReqScope(req) {
  if (!req) return "req";
  if (req.state === "dropped" || req.state === "carried" || req.state === "excluded") {
    return TASK_TODO_DEAD;
  }
  // Under a done owner every open requirement is met too; those markers
  // still draw faded. A tick is the requirement's own.
  return req.state === "met" && req.mark === "legacy-met" ? TASK_TODO_MET : "req";
}

function taskTodoRowScope(model, index, row, parentScope) {
  if (parentScope === TASK_TODO_DEAD) return TASK_TODO_DEAD;
  const line = model.texts[index];
  if (!row) {
    // A quote is somebody else's words. Any other line without a role is a
    // continuation line and reads as part of its row.
    return model.markdown.live[index] ? parentScope : TASK_TODO_DEAD;
  }
  const item = taskReqListItem(line);
  const body = item ? item.body : "";
  switch (row.role) {
    case "req":
      return taskTodoReqScope(model.reqByLine.get(index));
    case "drawer":
      return TASK_TODO_DRAWER;
    case "note":
      // Warning text in a drawer or under another row is Bob's words too.
      return taskAnatomyWarningKind(line) !== null
        ? TASK_TODO_DEAD
        : taskTodoBeneath(parentScope, "note");
    case "checklist": {
      const checkbox = taskReqParseCheckbox(body);
      return checkbox && TASK_TODO_CLOSED.has(checkbox.mark)
        ? TASK_TODO_DEAD
        : taskTodoBeneath(parentScope, "checklist");
    }
    default:
      // Answers, warnings, managed links, wires, and logs, with everything
      // under them.
      return TASK_TODO_DEAD;
  }
}

// Offset of a row's text: past its bullet, checkbox, and note stamp.
function taskTodoRowTextStart(line) {
  const item = taskReqListItem(line);
  const checkbox = item ? taskReqParseCheckbox(item.body) : null;
  const text = checkbox ? checkbox.rest : item ? item.body : line;
  return line.length - stripNoteStamp(text).length;
}

function taskTodoItem(masked, index, kind, header, end) {
  const bodySpan = Object.freeze(taskTodoTrim(masked, header[1], end));
  return Object.freeze({
    kind,
    line: index + 1,
    header: masked.line.slice(header[0], header[1]),
    headerSpan: Object.freeze(header),
    bodySpan,
    paintSpans: Object.freeze(taskTodoPaint(masked, bodySpan[0], bodySpan[1]).map(Object.freeze)),
    body: masked.line.slice(bodySpan[0], bodySpan[1]),
    excerpt: taskTodoClip(
      taskTodoPlainText(masked, bodySpan[0], bodySpan[1]),
      TASK_TODO_MAX_EXCERPT,
    ),
  });
}

// Every marker on one masked line. `stubFrom` is the start of the row's text
// when the whole row may be a stub, else null.
function taskTodoLineItems(masked, index, kind, stubFrom) {
  const headers = taskTodoHeaders(masked);
  if (!headers.length) {
    const stub = stubFrom === null ? null : taskTodoStub(masked, stubFrom);
    return stub ? [taskTodoItem(masked, index, kind, stub, stub[1])] : [];
  }
  return headers.map((header, at) => {
    const next = headers[at + 1];
    return taskTodoItem(masked, index, kind, header, next ? next[0] : masked.line.length);
  });
}

// The one valid recipe a task owns, or null. Duplicate, unclosed, or
// ambiguously indented candidates have no launch text to count.
function taskTodoRecipe(markdown, owner) {
  const candidates = markdown.saseByOwner.get(owner);
  if (!candidates || candidates.length !== 1) return null;
  const [fence] = candidates;
  return fence.invalid || fence.ambiguousIndent || fence.closeIndex === null ? null : fence;
}

// Markers in a valid recipe's payload. The payload is opaque text with its
// own comments; a code fence inside it is still a code sample. Raw lines keep
// their indentation, so spans need no mapping back.
function taskTodoRecipeItems(texts, fence) {
  const payload = texts.slice(fence.openIndex + 1, fence.closeIndex);
  if (!payload.some((line) => line.includes(TASK_TODO_WORD))) return [];
  const nested = taskMarkdownIndex(
    payload.map((line) => line.slice(taskFenceIndent(line, fence.contentColumn).offset)),
    null,
  ).fenced;
  const items = [];
  let comment = null;
  payload.forEach((line, at) => {
    if (nested.has(at)) return;
    const masked = taskTodoMaskLine(line, comment, false);
    comment = masked.comment;
    items.push(...taskTodoLineItems(masked, fence.openIndex + 1 + at, "sase-block", null));
  });
  return items;
}

// `agent_tags::line_tags`: a live `#agent` on the task's own line. Code spans,
// Markdown links, and wikilinks hide a tag, because a link's label can be the
// subject of a stranger's email. Near misses and retired spellings never arm.
function taskTodoHasAgentTag(line) {
  return /#agent/i.test(line) &&
    /(?:^|\p{White_Space})#agent(?=$|[\p{White_Space}\])}:.,;!?])/iu.test(taskTodoVisibleTagText(line));
}

// The line with everything that hides a tag blanked out.
function taskTodoVisibleTagText(line) {
  let shown = "";
  for (let at = 0; at < line.length; ) {
    let end = -1;
    let filler = " ";
    if (line[at] === "`") {
      const run = taskTodoRunLength(line, at, "`");
      end = taskTodoCodeClose(line, at + run, run);
    } else if (line.startsWith("[[", at) && line.includes("]]", at + 2)) {
      end = line.indexOf("]]", at + 2) + 2;
      // Not a space: a tag glued to the link stays glued, as bob reads it.
      filler = "x";
    } else if (line[at] === "[") {
      const link = /^\[[^\]]*\]\([^)]*\)/.exec(line.slice(at));
      if (link) end = at + link[0].length;
    }
    if (end === -1) {
      shown += line[at];
      at += 1;
    } else {
      shown += filler.repeat(end - at);
      at = end;
    }
  }
  return shown;
}

// Whether a write newly arms a task: it is armed afterwards, and before the
// write it was absent (`null`), closed, or untagged.
function taskTodoNewlyArms(before, after) {
  return after === true && before !== true;
}

function taskTodoRecords(texts, markdown) {
  const records = new Map();
  for (const [index, task] of markdown.tasks) {
    const block = taskTodoTrailingBlockId(texts[index]);
    const closed = TASK_TODO_CLOSED.has(task.statusSymbol);
    records.set(index, {
      line: index + 1,
      blockId: block ? block.id : null,
      count: 0,
      armed: !closed && taskTodoHasAgentTag(texts[index]),
      closed,
      items: [],
      faded: [],
    });
  }
  return records;
}

// One record per task, in document order, from a prepared note model.
function taskTodosFromModel(model) {
  const { texts, markdown } = model;
  const records = taskTodoRecords(texts, markdown);
  if (records.size && texts.some((line) => line.includes(TASK_TODO_WORD))) {
    taskTodoCollect(model, records);
  }
  return Object.freeze(
    Array.from(records.values(), (record) =>
      Object.freeze({
        ...record,
        count: record.items.length,
        items: Object.freeze(record.items),
        faded: Object.freeze(record.faded),
      }),
    ),
  );
}

function taskTodoCollect(note, records) {
  const { texts, markdown } = note;
  const model = {
    texts,
    markdown,
    reqByLine: new Map(note.reqs.map((req) => [req.lineIndex, req])),
  };
  const rowByLine = new Map(note.rows.map((row) => [row.lineIndex, row]));
  const resolved = new Map();
  const add = (owner, items) => {
    const record = records.get(owner);
    if (record) (record.closed ? record.faded : record.items).push(...items);
  };
  let comment = null;
  const frontmatterEnd = taskFenceFrontmatterEnd(texts);
  for (let index = frontmatterEnd === null ? 0 : frontmatterEnd + 1; index < texts.length; index += 1) {
    const line = texts[index];
    const parentIndex = markdown.parents[index];
    if (markdown.fenced.has(index)) {
      // Only an opener has a parent. A fence neither opens nor closes a
      // comment around it.
      const fence = parentIndex === null ? null : taskTodoRecipe(markdown, parentIndex);
      if (fence && fence.openIndex === index) {
        add(parentIndex, taskTodoRecipeItems(texts, fence));
      }
      continue;
    }
    let row = null;
    if (markdown.tasks.has(index)) {
      // Every task starts over: a nested task never inherits its parent's
      // state.
      row = { owner: index, scope: "title", role: false };
    } else {
      const parent = parentIndex === null ? null : resolved.get(parentIndex);
      if (parent) {
        const role = rowByLine.get(index) || null;
        row = {
          owner: parent.owner,
          scope: taskTodoRowScope(model, index, role, parent.scope),
          role: role !== null,
        };
      }
    }
    if (row) resolved.set(index, row);
    const kind = row ? taskTodoLiveKind(row.scope) : null;
    const wanted = kind !== null && line.includes(TASK_TODO_WORD);
    if (!wanted && !taskTodoCommentTouches(comment, line)) continue;
    const masked = taskTodoMaskLine(line, comment, true);
    comment = masked.comment;
    if (wanted) {
      add(
        row.owner,
        taskTodoLineItems(masked, index, kind, row.role ? taskTodoRowTextStart(line) : null),
      );
    }
  }
}

// What a scan reads: the note model, or only its lines and Markdown index when
// there is nothing to count and the tasks themselves are all that is wanted.
function taskTodoNoteModel(contents, options) {
  if (contents.includes(TASK_TODO_WORD)) return taskAnatomyNoteModel(contents, options);
  const texts = contents.split(/\r\n?|\n/);
  return { texts, markdown: taskMarkdownIndex(texts, taskAnatomyOptions(options).globalFilter) };
}

// The records of a whole note, or null when the scan failed.
function taskTodosScan(contents, options) {
  try {
    if (typeof contents !== "string") return null;
    return taskTodosFromModel(taskTodoNoteModel(contents, options));
  } catch (error) {
    return null;
  }
}

// The last text asked for. Reading view asks once per rendered section, and
// every section of a note passes the same whole text.
let taskTodosLastText = null;
let taskTodosLastRecords = null;

function taskTodosForText(text) {
  if (typeof text !== "string") return null;
  if (text !== taskTodosLastText) {
    taskTodosLastRecords = taskTodosScan(text);
    taskTodosLastText = taskTodosLastRecords ? text : null;
  }
  return taskTodosLastRecords;
}

// --- Document cache ---------------------------------------------------------

const TASK_TODOS_NONE = Object.freeze([]);
const TASK_TODOS_DOC_MODELS = new WeakMap();
const TASK_TODOS_DOC_RECORDS = new WeakMap();

function taskTodoDocText(doc) {
  if (typeof doc !== "object") return doc;
  return editorDocumentIndex(doc, "text", (facts) => (facts ? facts.text() : doc.toString()));
}

// Every task's record for one CodeMirror document, or null when the scan
// failed. Shares the note model that the anatomy marks and agent requests read.
function taskTodoRecordsForDoc(doc) {
  if (TASK_TODOS_DOC_RECORDS.has(doc)) return TASK_TODOS_DOC_RECORDS.get(doc);
  let records = null;
  try {
    const text = taskTodoDocText(doc);
    const shared = text.includes(TASK_TODO_WORD) || agentRequestsPossible(text);
    const note = shared ? taskAnatomyNoteModelForDoc(doc) : null;
    records = note ? taskTodosFromModel(note) : taskTodosScan(text);
  } catch (error) {
    records = null;
  }
  TASK_TODOS_DOC_RECORDS.set(doc, records);
  return records;
}

// What the marks draw: only tasks with a marker, or an empty list. A note
// without the word costs one text check per document version and never
// reaches the scanner; a failed scan draws nothing, because the marks make no
// promise that a task has none.
function taskTodosForDoc(doc) {
  try {
    if (doc === null || doc === undefined) return TASK_TODOS_NONE;
    const canCache = typeof doc === "object";
    if (canCache && TASK_TODOS_DOC_MODELS.has(doc)) return TASK_TODOS_DOC_MODELS.get(doc);
    let found = TASK_TODOS_NONE;
    if (taskTodoDocText(doc).includes(TASK_TODO_WORD)) {
      const records = canCache ? taskTodoRecordsForDoc(doc) : taskTodosScan(doc);
      if (records) {
        found = records.filter((record) => record.items.length || record.faded.length);
      }
    }
    if (canCache) TASK_TODOS_DOC_MODELS.set(doc, found);
    return found;
  } catch (error) {
    return TASK_TODOS_NONE;
  }
}
