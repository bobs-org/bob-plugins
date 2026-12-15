// Requirement birth minutes on o / O scaffolds (bob-cli-z1.6). Pure: no
// Obsidian, no clock, no `this`. When a req scaffold flushes, each new req
// *root* the session wrote (a req whose structural parent lies outside the
// written lines) is gated once with the flush minute through bob-ledger-tools'
// `reqInstants.gate` (bob-cli `docs/task-instants.md` §Requirements); its
// children inherit it and stay plain. Without that namespace nothing is
// stamped: a client that cannot render or validate the field never writes it.

// How long an `O → ⌃[ → o` creation session may idle before new reqs stamp.
const OPEN_LINE_REQ_SESSION_IDLE_MS = 2 * 60 * 1000;

const REQ_INSTANTS_API_MEMBERS = Object.freeze(["resolve", "gate"]);

// `api.reqInstants` (namespace v1) from bob-ledger-tools, or null when the
// plugin, the namespace, or a member is missing.
function reqInstantsApiOf(app) {
  try {
    const plugins = app && app.plugins;
    const byId = plugins && plugins.plugins ? plugins.plugins["bob-ledger-tools"] : null;
    const holder =
      byId ||
      (plugins && typeof plugins.getPlugin === "function"
        ? plugins.getPlugin("bob-ledger-tools")
        : null);
    const namespace = holder && holder.api ? holder.api.reqInstants : null;
    if (!namespace || !(Number(namespace.version) >= 1)) return null;
    return REQ_INSTANTS_API_MEMBERS.every((name) => typeof namespace[name] === "function")
      ? namespace
      : null;
  } catch (_error) {
    return null;
  }
}

// The minimal one-line edit from `before` to `after` on line `lineIndex`:
// `{ line, from, to, insert }`, or null when they are equal.
function openLineLineChange(before, after, lineIndex) {
  const left = String(before == null ? "" : before);
  const right = String(after == null ? "" : after);
  if (left === right) return null;
  let start = 0;
  const shared = Math.min(left.length, right.length);
  while (start < shared && left[start] === right[start]) start += 1;
  let end = 0;
  while (
    end < shared - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  ) {
    end += 1;
  }
  return {
    line: lineIndex,
    from: start,
    to: left.length - end,
    insert: right.slice(start, right.length - end),
  };
}

// A cursor before the edit keeps its character; one at or after its end
// shifts with it; one inside lands after the insert.
function openLineChangeCursorCh(change, ch) {
  const at = Math.max(0, Math.floor(Number(ch) || 0));
  if (at <= change.from) return at;
  if (at >= change.to) return at + change.insert.length - (change.to - change.from);
  return change.from + change.insert.length;
}

// The lines the scaffold session wrote: `[start, end)` between the armed
// surroundings, or null when the text around them changed.
function openLineScaffoldMiddle(texts, surroundings) {
  if (!surroundings || !Array.isArray(surroundings.prefix) || !Array.isArray(surroundings.suffix)) {
    return null;
  }
  const { prefix, suffix } = surroundings;
  if (texts.length < prefix.length + suffix.length) return null;
  for (let index = 0; index < prefix.length; index += 1) {
    if (texts[index] !== prefix[index]) return null;
  }
  const end = texts.length - suffix.length;
  for (let index = 0; index < suffix.length; index += 1) {
    if (texts[end + index] !== suffix[index]) return null;
  }
  return prefix.length < end ? { start: prefix.length, end } : null;
}

// The new req roots a scaffold session wrote, top-down: forest rows inside
// the written lines whose structural parent (a req, else the owner task)
// lies outside them, with a non-empty semantic text.
function openLineReqStampRoots(contents, middle) {
  const inside = (index) => index >= middle.start && index < middle.end;
  return taskReqForest(contents)
    .filter((row) => inside(row.lineIndex))
    .map((row) => ({
      lineIndex: row.lineIndex,
      parentIndex: Number.isInteger(row.parentIndex) ? row.parentIndex : row.ownerIndex,
      text: row.text,
    }))
    .filter((row) => Number.isInteger(row.parentIndex) && !inside(row.parentIndex))
    .filter((row) => taskReqTrim(taskReqKeyText(row.text)) !== "")
    .sort((left, right) => left.lineIndex - right.lineIndex);
}

// Gate every new req root of a req scaffold session with one flush
// `minute` (`YYYY-MM-DDTHH:MM`). `options.gate` is `reqInstants.gate`;
// `options.inCreationSession` keeps every head plain; `options.cursor` is
// the live cursor. Returns `{ updated, changes, cursorLine, cursorCh }` or
// null when nothing is stamped (no gate, drifted surroundings, plain heads).
function planOpenLineReqStamp(contents, scaffold, minute, options) {
  const settings = options && typeof options === "object" ? options : {};
  if (!scaffold || typeof settings.gate !== "function") return null;
  if (settings.inCreationSession === true) return null;
  if (typeof minute !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(minute)) return null;
  const text = String(contents == null ? "" : contents);
  const doc = taskReqDocument(text);
  const middle = openLineScaffoldMiddle(doc.texts, scaffold.surroundings);
  if (!middle) return null;
  const next = doc.texts.slice();
  const changes = [];
  const cursor = settings.cursor || { line: 0, ch: 0 };
  const cursorLine = typeof cursor.line === "number" ? cursor.line : 0;
  let cursorCh = typeof cursor.ch === "number" ? cursor.ch : 0;
  let current = text;
  for (const root of openLineReqStampRoots(text, middle)) {
    const line = next[root.lineIndex];
    let gated;
    try {
      gated = settings.gate(current, root.parentIndex, line, minute, { inCreationSession: false });
    } catch (_error) {
      gated = line;
    }
    if (typeof gated !== "string" || /[\r\n]/.test(gated)) continue;
    const change = openLineLineChange(line, gated, root.lineIndex);
    if (!change) continue;
    if (cursorLine === root.lineIndex) cursorCh = openLineChangeCursorCh(change, cursorCh);
    next[root.lineIndex] = gated;
    changes.push(change);
    current = openLineJoin(text, next);
  }
  if (changes.length === 0) return null;
  const clamped = openLineClampCursor(current, { line: cursorLine, ch: cursorCh });
  return { updated: current, changes, cursorLine: clamped.line, cursorCh: clamped.ch };
}

// One stamp plan from a note plan and a req plan computed on its result.
// Their edits touch different lines, so both stay line-local to the
// original document; the req plan already carries the final cursor.
function openLineMergeStampPlans(notes, reqs) {
  if (!reqs) return notes || null;
  if (!notes) return reqs;
  return {
    updated: reqs.updated,
    changes: notes.changes.concat(reqs.changes).sort((left, right) => left.line - right.line),
    cursorLine: reqs.cursorLine,
    cursorCh: reqs.cursorCh,
  };
}

// The owning task's line for `lineIndex` (the headline itself, or the task
// a req, note, drawer, or managed line belongs to), or null.
function openLineOwnerTaskIndex(contents, lineIndex) {
  const classified = openLineClassify(contents, lineIndex);
  return classified && classified.task && Number.isInteger(classified.task.lineIndex)
    ? classified.task.lineIndex
    : null;
}

// The trimmed text that names a creation session's owner task.
function openLineReqSessionOwnerText(contents, ownerIndex) {
  const texts = taskReqDocument(contents).texts;
  if (!Number.isInteger(ownerIndex) || ownerIndex < 0 || ownerIndex >= texts.length) return null;
  const owner = taskReqTrim(texts[ownerIndex]);
  return owner === "" ? null : owner;
}

// The session task's block as 0-based `{ ownerLine, lastLine }`: the task
// line whose trimmed text is `ownerText` (nearest `hintLine` when several
// match) through its last block line; null when it is gone.
function openLineReqSessionRange(contents, ownerText, hintLine) {
  if (typeof ownerText !== "string" || ownerText === "") return null;
  const text = String(contents == null ? "" : contents);
  const doc = taskReqDocument(text);
  const hint = Number.isInteger(hintLine) ? hintLine : 0;
  let owner = null;
  for (const task of taskReqNoteTasks(text)) {
    if (taskReqTrim(doc.texts[task.lineIndex] || "") !== ownerText) continue;
    if (owner === null || Math.abs(task.lineIndex - hint) < Math.abs(owner.lineIndex - hint)) {
      owner = task;
    }
  }
  if (!owner) return null;
  return { ownerLine: owner.lineIndex, lastLine: openLineTaskLastLine(doc, owner) };
}
