// --- Task requirements twin (RQ), part 2: the recognizer -------------------
// Twin of bob-cli `src/native/task_reqs.rs` (`docs/task-requirements.md`
// §1–§2) over the part-1 line helpers (`task-reqs-lines-twin.js`). A req is
// a checkbox list item without the global filter whose structural parent is
// a real task or another req, outside fences, quotes, and frontmatter.
// State is derived, never written. Plugin-agnostic and copied byte for byte;
// update bob-cli first, then this file, then its copies.
//
// Row fields keep bob-ledger-tools' display subset names (`line`,
// `lineIndex`, `depth`, `parent`, `owner`, `ownerLine`, `ownerText`,
// `ownerName`, `mark`, `markChar`, `state`, `text`, `anchor`,
// `depth_exceeded`, `excludedBy`, `excludedBecause`, `markerFrom`,
// `markerTo`, `createdAt`). Fields ending in `Index` / `Indexes` are 0-based;
// `line`, `parent`, `owner`, `ownerLine`, and `excludedBy` are 1-based.
// `createdAt` is the head line's valid req birth minute (`ReqNode::created_at`,
// through the req-instants twin's `reqBirthInText`) or null; `text` keeps
// the field, and `taskReqKeyText` peels it.

// --- Requirement recognizer ----------------------------------------------

function taskReqMarkName(markChar) {
  if (markChar === " ") return "open";
  if (markChar === "-") return "dropped";
  if (markChar === ">") return "carried";
  if (markChar === "x" || markChar === "X") return "legacy-met";
  return "unknown";
}

// A req checkbox head: `[` + one mark + `]` + whitespace (or the end).
// `mark` is the raw mark character (bob-ledger-tools' shape); `markName` is
// its stable name (`open`, `dropped`, `carried`, `legacy-met`, `unknown`).
function taskReqParseCheckbox(body) {
  const text = String(body == null ? "" : body);
  if (!text.startsWith("[")) return null;
  const point = text.codePointAt(1);
  if (point === undefined) return null;
  const markChar = String.fromCodePoint(point);
  const afterMark = text.slice(1 + markChar.length);
  if (!afterMark.startsWith("]")) return null;
  const afterClose = afterMark.slice(1);
  const parsed = {
    mark: markChar,
    markChar,
    markName: taskReqMarkName(markChar),
    rest: "",
    markerLength: 2 + markChar.length,
  };
  if (afterClose === "") return parsed;
  if (afterClose[0] !== " " && afterClose[0] !== "\t") return null;
  parsed.rest = afterClose.replace(/^[ \t]+/, "");
  return parsed;
}

function taskReqCarriesGlobalFilter(rest, globalFilter) {
  const filter = globalFilter === undefined ? TASK_REQ_GLOBAL_FILTER : globalFilter;
  return filter !== "" && taskReqSplitWhitespace(rest).includes(filter);
}

// Line-shape check: a checkbox list item without the global filter token.
// Position (parent chain, fences, quotes) is decided by the forest.
function taskReqHeadMark(line, globalFilter) {
  const item = taskReqListItem(line);
  if (!item) return null;
  const parsed = taskReqParseCheckbox(item.body);
  if (!parsed || taskReqCarriesGlobalFilter(parsed.rest, globalFilter)) return null;
  parsed.bodyFrom = item.bodyFrom;
  return parsed;
}

// `task_reqs::checkbox_mark_without_filter`: the cheap single-line prefilter
// (`open`, `dropped`, …) or null. Only such a line can be a req.
function taskReqCheckboxMarkWithoutFilter(line, globalFilter) {
  const head = taskReqHeadMark(line, globalFilter);
  return head ? head.markName : null;
}

// Clean text: the trailing `^anchor` removed, trailing whitespace trimmed.
function taskReqCleanText(rest) {
  const trimmed = taskReqTrimEnd(rest);
  const anchor = taskReqTrailingBlockId(trimmed);
  if (anchor === null) return { text: trimmed, anchor: null };
  const suffix = `^${anchor}`;
  const without = trimmed.endsWith(suffix) ? trimmed.slice(0, trimmed.length - suffix.length) : trimmed;
  return { text: taskReqTrimEnd(without), anchor };
}

function taskReqOwnerStatus(task) {
  if (task.statusType === "DONE") return "done";
  if (task.statusType === "CANCELLED") return "cancelled";
  return "open";
}

function taskReqBaseState(mark, ownerStatus) {
  if (mark === "dropped") return "dropped";
  if (mark === "carried") return "carried";
  if (mark === "legacy-met") return "met";
  if (ownerStatus === "done") return "met";
  if (ownerStatus === "cancelled") return "moot";
  return "pending";
}

function taskReqBlockLastLine(doc, task) {
  return taskReqMarkdown(doc).tasks.get(task.lineIndex)?.lastIndex ?? task.lineIndex;
}

// `task_reqs::forest_for_note`. A parent always precedes its children, so
// every line needs just one parent lookup. Only tasks and req heads can
// start branches. Other descendants travel with their nearest requirement.
function taskReqForestIn(doc, options) {
  const markdown = taskReqMarkdown(doc, options.globalFilter);
  const owners = new Map(taskReqScanIn(doc, options).map((task) => [task.lineIndex, task]));
  const byOwner = new Map();
  const heads = [];
  const attached = [];
  const siblings = [];
  const nodes = [];
  let fenceIndex = 0;
  for (let lineIndex = 0; lineIndex < doc.texts.length; lineIndex += 1) {
    const parentLine = markdown.parents[lineIndex];
    const fence = markdown.fences[fenceIndex];
    if (fence && fence.openIndex === lineIndex) {
      // An opaque child extends the subtree through its last physical
      // line, but contributes no note, even if it starts with a bullet.
      const parent = attached[parentLine];
      if (parent) parent.node.subtreeEndIndex = fence.endIndex - 1;
      lineIndex = fence.endIndex - 1;
      fenceIndex += 1;
      continue;
    }
    if (parentLine === null || owners.has(lineIndex)) continue;
    const line = doc.texts[lineIndex];
    const live = markdown.live[lineIndex];
    const parentNode = heads[parentLine];
    const owner = owners.get(parentNode ? parentNode.ownerIndex : parentLine);
    const head = live && doc.bodies[lineIndex] !== null && taskReqHeadMark(line, options.globalFilter);
    if (head && owner && !taskReqIsStructuralContainer(line, options.gmailFolder)) {
      const parentIndex = parentNode ? parentLine : null;
      const depth = parentNode ? parentNode.depth + 1 : 1;
      const ordinal = (siblings[parentLine] || 0) + 1;
      siblings[parentLine] = ordinal;
      const cleaned = taskReqCleanText(head.rest);
      let state = taskReqBaseState(head.markName, taskReqOwnerStatus(owner));
      let excludedByIndex = null;
      let excludedBecause = null;
      if (parentNode && state !== "dropped" && state !== "carried" &&
          ["dropped", "carried", "excluded"].includes(parentNode.state)) {
        state = "excluded";
        excludedByIndex = parentIndex;
        excludedBecause = parentNode.excludedBecause || parentNode.state;
      }
      const node = {
        line: lineIndex + 1,
        lineIndex,
        depth,
        parent: parentIndex === null ? null : parentIndex + 1,
        parentIndex,
        owner: owner.lineIndex + 1,
        ownerLine: owner.lineIndex + 1,
        ownerIndex: owner.lineIndex,
        ownerText: doc.texts[owner.lineIndex],
        ownerName: owner.description,
        mark: head.markName,
        markChar: head.markChar,
        state,
        text: cleaned.text,
        anchor: cleaned.anchor,
        excludedBy: excludedByIndex === null ? null : excludedByIndex + 1,
        excludedByIndex,
        excludedBecause,
        path: parentNode ? parentNode.path.concat(ordinal) : [ordinal],
        subtreeEndIndex: lineIndex,
        noteRangeIndexes: [],
        depth_exceeded: depth > TASK_REQ_MAX_DEPTH,
        markerFrom: head.bodyFrom,
        markerTo: head.bodyFrom + head.markerLength,
        createdAt: reqBirthInText(head.rest),
      };
      heads[lineIndex] = node;
      attached[lineIndex] = { node, authored: true };
      nodes.push(node);
      if (!byOwner.has(owner.lineIndex)) byOwner.set(owner.lineIndex, []);
      byOwner.get(owner.lineIndex).push(node);
      continue;
    }

    const parent = attached[parentLine];
    if (!parent) continue;
    const { node } = parent;
    node.subtreeEndIndex = lineIndex;
    const authored = parent.authored && !taskReqIsStructuralContainer(line, options.gmailFolder);
    attached[lineIndex] = { node, authored };
    if (live && authored && doc.bodies[lineIndex] !== null && !head) {
      const ranges = node.noteRangeIndexes;
      const last = ranges[ranges.length - 1];
      if (last && last[1] + 1 === lineIndex) last[1] = lineIndex;
      else ranges.push([lineIndex, lineIndex]);
    }
  }

  // Propagate extents only. A child req keeps its own notes.
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (node.parentIndex === null) continue;
    const parent = heads[node.parentIndex];
    parent.subtreeEndIndex = Math.max(parent.subtreeEndIndex, node.subtreeEndIndex);
  }
  return Array.from(owners.keys()).flatMap((line) => byOwner.get(line) || []);
}

function taskReqForest(contents, options) {
  return taskReqForestIn(taskReqDocument(contents), taskReqOptions(options));
}

// The reqs one owner task owns (`task_reqs::req_forest`).
function taskReqForestForOwner(contents, ownerIndex, options) {
  return taskReqForest(contents, options).filter((node) => node.ownerIndex === ownerIndex);
}

function taskReqInfoAtLine(contents, lineIndex, options) {
  return taskReqForest(contents, options).find((node) => node.lineIndex === lineIndex) || null;
}

// `task_reqs::owner_of_line`: the 0-based owning task line for a task line
// or a req, else null.
function taskReqOwnerOfLine(contents, lineIndex, options) {
  const doc = taskReqDocument(contents);
  const resolved = taskReqOptions(options);
  if (taskReqScanIn(doc, resolved).some((task) => task.lineIndex === lineIndex)) return lineIndex;
  const node = taskReqForestIn(doc, resolved).find((row) => row.lineIndex === lineIndex);
  return node ? node.ownerIndex : null;
}

function taskReqIsReqLine(contents, lineIndex, options) {
  return taskReqInfoAtLine(contents, lineIndex, options) !== null;
}

// `task_reqs::req_path`: dotted 1-based sibling ordinals (`2.1.3`).
function taskReqPathText(row) {
  return (row && Array.isArray(row.path) ? row.path : []).join(".");
}

// `task_reqs::req_key_text`: the semantic req text every row key and row
// match reads, so the close card, its writes, its landing, and a carry agree
// on which row a key names. Takes a row's `text` (the recognizer already
// peeled its trailing `^anchor`), peels a valid req birth minute through the
// req-instants twin (`reqBirthPeel`), then a canonical note-stamp lead
// through the note-stamp twin (`stripNoteStamp`). The order is pinned:
// anchor, field, lead. Invalid fields, date-colon leads, and malformed leads
// stay: they are what the line says.
function taskReqKeyText(text) {
  return stripNoteStamp(reqBirthPeel(String(text == null ? "" : text)));
}

// `task_reqs::req_row_key`: the owner key, the sibling path, and the first 8
// hex digits of the SHA-256 of the row's semantic text (`taskReqKeyText`).
// `digest8(text)` is injected to keep this fragment pure and synchronous.
function taskReqRowKey(ownerKey, row, digest8) {
  const keyText = taskReqKeyText(row && row.text);
  return `${ownerKey}/req/${taskReqPathText(row)}~${String(digest8(keyText)).slice(0, 8)}`;
}

// `task_reqs::req_glyph`: one text glyph per state, never per depth.
// Depth takes no part, so the same state reads the same at every depth.
function taskReqGlyph(state) {
  if (state === "met") return "◆";
  if (state === "dropped") return "⊘";
  if (state === "carried") return "→";
  return "◇";
}
