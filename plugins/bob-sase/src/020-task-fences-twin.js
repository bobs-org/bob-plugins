// Physical Markdown index, shared verbatim (scripts/test-task-fences-twin-copies.cjs).
// Mirrors bob-cli src/native/markdown/fences.rs and note_tasks/sase_blocks.rs.
// Standalone so editor plugins can copy this fragment without the req readers.
// All line indexes are zero-based, endIndex is exclusive. Columns are visual
// four-stop columns, string offsets (including stripped prefixes) are UTF-16.

const TASK_FENCE_LIST_RE = /^(?:[-*+]|\d+[.)])(?=[ \t\r\n\f])/;
const TASK_FENCE_RUN_RE = /^(?:`{3,}|~{3,})/;

function taskFenceIndent(line, limit = Infinity, start = 0, column = 0) {
  let offset = start;
  let outline = 0;
  while (line[offset] === " " || line[offset] === "\t") {
    const tab = line[offset] === "\t";
    const next = column + (tab ? 4 - column % 4 : 1);
    if (next > limit) break; // A tab crossing the boundary stays in the payload.
    column = next;
    outline += tab ? 2 : 1;
    offset += 1;
  }
  return { offset, column, outline };
}

function taskFencePrefix(line) {
  const indent = taskFenceIndent(line);
  const list = TASK_FENCE_LIST_RE.exec(line.slice(indent.offset));
  const body = list
    ? taskFenceIndent(line, Infinity, indent.offset + list[0].length, indent.column + list[0].length)
    : indent;
  return { indent, list: Boolean(list), body };
}

function taskFenceRun(rest) {
  const match = TASK_FENCE_RUN_RE.exec(rest);
  if (!match || (rest[0] === "`" && rest.includes("`", match[0].length))) return null;
  return match[0];
}

function taskFenceMarker(line, prefix = taskFencePrefix(line)) {
  const rest = line.slice(prefix.body.offset);
  const marker = taskFenceRun(rest);
  if (!marker) return null;
  return {
    marker,
    contentColumn: prefix.body.column,
    containerPrefix: line.slice(0, prefix.body.offset),
    list: prefix.list,
    info: rest.slice(marker.length),
  };
}

function taskFenceCloses(rest, column, open) {
  if (column !== open.contentColumn || !rest.startsWith(open.marker)) return false;
  let end = open.marker.length;
  while (rest[end] === open.marker[0]) end += 1;
  return !/[^\p{White_Space}]/u.test(rest.slice(end));
}

function taskFenceRange(lines, openIndex, prefix, open, parent) {
  const ownerIndex = parent ? parent.ownerIndex : null;
  const direct = ownerIndex !== null && parent.index === ownerIndex;
  const delta = direct ? prefix.indent.column - parent.column : 0;
  let closeIndex = null;
  let endIndex = openIndex + 1;
  while (endIndex < lines.length) {
    const line = lines[endIndex];
    const { offset, column } = taskFenceIndent(line);
    const rest = line.slice(offset);
    // A bullet owns a separate content column. A bare block may contain
    // unindented prose. Reprocess a structural sibling outside its parent.
    if (rest && open.list && column < open.contentColumn) break;
    if (parent && column <= parent.column &&
        (TASK_FENCE_LIST_RE.test(rest) || rest.startsWith(">") ||
         /^#{1,6}(?:[ \t\r\n\f]|$)/.test(rest) || taskFenceRun(rest))) break;
    endIndex += 1;
    // Never strip a list marker from a potential closer.
    if (taskFenceCloses(rest, column, open)) {
      closeIndex = endIndex - 1;
      break;
    }
  }
  return {
    ...open, openIndex, closeIndex, endIndex, ownerIndex, direct,
    ambiguousIndent: direct && (delta < 2 || delta > 4),
  };
}

function taskFenceFrontmatterEnd(lines) {
  const delimiter = /^---\p{White_Space}*$/u;
  if (lines.length && delimiter.test(lines[0])) {
    for (let i = 1; i < lines.length; i += 1) {
      if (delimiter.test(lines[i])) return i;
    }
  }
  return null;
}

function taskFenceTask(line, globalFilter) {
  const match = /^(\p{White_Space}*)- \[([\s\S])\] ([\s\S]*)$/u.exec(line);
  if (!match || (globalFilter && !match[3].split(/\p{White_Space}+/u).includes(globalFilter))) return null;
  return { indentation: match[1], statusSymbol: match[2], body: match[3] };
}

// Shared opener parser. Mirrors bob-cli `src/native/sase_opener.rs`: the
// first info word is `sase` in any ASCII case, followed by nothing or exactly
// one `@machine` token. Any other trailing text is an invalid SASE opener,
// never an ordinary fence. Writers emit the lowercase canonical form.
function taskSaseMachineSlug(name) {
  const trimmed = String(name == null ? "" : name).trim();
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function taskSaseOpenerInfo(info) {
  const words = String(info == null ? "" : info).split(/\s+/u).filter((word) => word.length > 0);
  if (words.length === 0 || !/^[sS][aA][sS][eE]$/.test(words[0])) {
    return { sase: false, machine: null, invalid: false };
  }
  if (words.length === 1) return { sase: true, machine: null, invalid: false };
  if (words.length === 2 && words[1].startsWith("@")) {
    const machine = taskSaseMachineSlug(words[1].slice(1));
    if (machine) return { sase: true, machine, invalid: false };
  }
  return { sase: true, machine: null, invalid: true };
}

function taskSaseInfoIsSase(info) {
  return taskSaseOpenerInfo(info).sase;
}

function taskSaseCanonicalOpener(machine) {
  return machine ? `sase @${machine}` : "sase";
}

// Supply physical lines without terminators. Pass a null filter for a mask
// alone. A custom start lets navigation retain its own YAML delimiter rules.
function taskMarkdownIndex(lines, globalFilter = "#task", start = (taskFenceFrontmatterEnd(lines) ?? -1) + 1) {
  const parents = new Array(lines.length).fill(null);
  const live = new Array(lines.length).fill(false);
  const tasks = new Map();
  const fenced = new Set();
  const fences = [];
  const saseByOwner = new Map();
  const stack = [];
  let lastIndex = -1;
  let row = 0;
  function finish(item) {
    if (item.task) {
      item.task.lastIndex = lastIndex;
      item.task.childCount = row - item.row;
    }
  }

  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!/[^\p{White_Space}]/u.test(line)) {
      i += 1;
      continue;
    }
    const prefix = taskFencePrefix(line);
    const open = taskFenceMarker(line, prefix);
    const { column, outline } = prefix.indent;
    // A tab and two spaces can be list siblings. Only physical columns
    // determine the container of a fence (including a bullet opener).
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.column < column && (!prefix.list || open || top.outline < outline)) break;
      finish(stack.pop());
    }
    const parent = stack[stack.length - 1];
    if (parent) parents[i] = parent.index;
    row += 1;
    if (open) {
      const fence = taskFenceRange(lines, i, prefix, open, parent);
      fences.push(fence);
      const opener = taskSaseOpenerInfo(fence.info);
      if (fence.direct && opener.sase) {
        if (!saseByOwner.has(fence.ownerIndex)) saseByOwner.set(fence.ownerIndex, []);
        saseByOwner.get(fence.ownerIndex).push({ ...fence, machine: opener.machine, invalid: opener.invalid });
      }
      while (i < fence.endIndex) fenced.add(i++);
      lastIndex = i - 1;
      continue;
    }
    live[i] = line[prefix.body.offset] !== ">";
    const task = live[i] && globalFilter !== null ? taskFenceTask(line, globalFilter) : null;
    if (task) tasks.set(i, task);
    if (prefix.list || task) {
      const ownerIndex = task ? i : parent ? parent.ownerIndex : null;
      stack.push({ index: i, column, outline, ownerIndex, task, row });
    }
    lastIndex = i;
    i += 1;
  }
  while (stack.length) finish(stack.pop());
  return { parents, live, tasks, fenced, fences, saseByOwner };
}

// Editor spans include empty skeletons for one well-formed fence. Writers
// and anatomy use the index's saseByOwner for *all* candidates, including
// invalid ones. Payload lines retain trailing whitespace and blank lines,
// without line terminators.
function taskSaseFences(contents, globalFilter = "#task") {
  const lines = Array.isArray(contents) ? contents : String(contents ?? "").split(/\r?\n/);
  const { saseByOwner } = taskMarkdownIndex(lines, globalFilter);
  const spans = [];
  for (const candidates of saseByOwner.values()) {
    const fence = candidates[0];
    if (candidates.length !== 1 || fence.invalid || fence.ambiguousIndent || fence.closeIndex === null) continue;
    const payloadLines = [];
    const payloadOffsets = [];
    for (let i = fence.openIndex + 1; i < fence.closeIndex; i += 1) {
      const { offset } = taskFenceIndent(lines[i], fence.contentColumn);
      payloadLines.push(lines[i].slice(offset));
      payloadOffsets.push(offset);
    }
    spans.push({ ...fence, payloadLines, payloadOffsets });
  }
  return spans;
}
