// --- Task freshness: the trailing run --------------------------------------
// The end-of-line scan shared by freshness placement (`080`) and the
// task-instants resolver (`081`): the scan floor, the trailing `^id` /
// tag / field readers, the trailing run with its Tasks suffix, companion
// peeling, and the collapsing range remover. Owned by `docs/freshness.md`
// §3 and `docs/task-instants.md` in bob-cli; the Rust half is
// `src/native/freshness/placement.rs`.

// The scan floor: the start of the task body, or the end of a leading
// `#task` global-filter token. The suffix scan never moves left of it.
// Quote markers are detection-only: the floor is shifted back into the
// original line's coordinates.
function freshnessScanFloor(line) {
  const text = String(line || "");
  const stripped = freshnessStripBlockquotePrefix(text);
  const offset = text.length - stripped.length;
  let index = 0;
  while (stripped[index] === " " || stripped[index] === "\t") {
    index += 1;
  }
  const after = freshnessAfterListMarker(stripped, index);
  if (after === null) {
    return null;
  }
  index = after;
  while (stripped[index] !== undefined && /\s/.test(stripped[index])) {
    index += 1;
  }
  const close = stripped.indexOf("]", index);
  if (close === -1) {
    return null;
  }
  let bodyStart = close + 1;
  while (stripped[bodyStart] === " " || stripped[bodyStart] === "\t") {
    bodyStart += 1;
  }
  const body = stripped.slice(bodyStart);
  if (
    body === "#task" ||
    body.startsWith("#task ") ||
    body.startsWith("#task\t")
  ) {
    return offset + bodyStart + "#task".length;
  }
  return offset + bodyStart;
}

function freshnessTrimEndTo(text, cursor) {
  let end = Math.min(cursor, text.length);
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) {
    end -= 1;
  }
  return end;
}

// Start of a trailing ` ^id` block link, if `text` ends with one.
function freshnessTrailingBlockStart(text) {
  const trimmed = text.replace(/[ \t]+$/, "");
  const tokenStart = (() => {
    const last = Math.max(trimmed.lastIndexOf(" "), trimmed.lastIndexOf("\t"));
    return last === -1 ? 0 : last + 1;
  })();
  const token = trimmed.slice(tokenStart);
  if (!token.startsWith("^")) {
    return null;
  }
  const id = token.slice(1);
  if (!id || !/^[A-Za-z0-9-]+$/.test(id)) {
    return null;
  }
  if (tokenStart > 0) {
    const before = trimmed[tokenStart - 1];
    if (before !== " " && before !== "\t") {
      return null;
    }
  }
  return text.replace(/[ \t]+$/, "").length - token.length;
}

// Start of a trailing `#tag`, if `trimmed` (already right-trimmed) ends
// with one starting at or after `floor`.
function freshnessTrailingTagStart(trimmed, floor) {
  const last = Math.max(trimmed.lastIndexOf(" "), trimmed.lastIndexOf("\t"));
  const tokenStart = last === -1 ? 0 : last + 1;
  const start = Math.max(tokenStart, floor);
  const token = trimmed.slice(start);
  if (!token.startsWith("#")) {
    return null;
  }
  if (start > floor) {
    const before = trimmed[start - 1];
    if (before !== " " && before !== "\t") {
      return null;
    }
  }
  const value = token.slice(1);
  if (!value || /[\s!@#$%^&*(),.?":{}|<>]/.test(value)) {
    return null;
  }
  return start;
}

// The trailing `[k:: v]` / `(k:: v)` field of `trimmed` as
// `{ start, end, key }`: the key must equal its trim, and `end` is just
// past the closing bracket (before any trailing comma). Mirrors the Rust
// `trailing_field`.
function freshnessTrailingFieldKey(trimmed) {
  let end = trimmed.length;
  if (trimmed.endsWith(",")) {
    end -= 1;
    end = trimmed.slice(0, end).replace(/[ \t]+$/, "").length;
  }
  const head = trimmed.slice(0, end);
  const close = head[head.length - 1];
  const open = close === "]" ? "[" : close === ")" ? "(" : null;
  if (open === null) {
    return null;
  }
  const withoutClose = head.slice(0, -1);
  const start = withoutClose.lastIndexOf(open);
  if (start === -1) {
    return null;
  }
  const inner = withoutClose.slice(start + 1).trim();
  const separator = inner.indexOf("::");
  if (separator === -1) {
    return null;
  }
  const key = inner.slice(0, separator);
  if (key !== key.trim() || !key.trim()) {
    return null;
  }
  return { start, end, key: key.trim() };
}

// The freshness-group keys: they extend the trailing run but are not
// Tasks suffix elements.
const FRESHNESS_RUN_KEYS = ["fresh", "refresh", "keeps", "unblocked"];

// The minute companions (`docs/task-instants.md` in bob-cli), in
// canonical writer order. They extend the trailing run after the
// freshness group without joining the Tasks suffix.
const FRESHNESS_COMPANION_KEYS = ["closed_at", "created_at"];

function freshnessIsCompanionKey(key) {
  return FRESHNESS_COMPANION_KEYS.includes(key);
}

// Whether `key` extends the trailing run without being a Tasks suffix
// element: the freshness group plus the minute companions. Never add
// these to `FRESHNESS_TASKS_KEYS`.
function freshnessIsRunExtendingKey(key) {
  return FRESHNESS_RUN_KEYS.includes(key) || freshnessIsCompanionKey(key);
}

// Scan the trailing run of `line` from its end (`docs/freshness.md` §3),
// the one scan freshness placement and `taskInstants` share. Mirrors the
// Rust `trailing_run`. Returns null when `line` has no list-item scan
// floor, else `{ runStart, suffixStart, fields }`:
// - `runStart` (R): the start of the leftmost run element, or the
//   trimmed length when the run is empty;
// - `suffixStart` (S): the start of the leftmost Tasks element (a
//   Tasks-key field, a trailing tag, or `^id`), or null when there is no
//   Tasks suffix;
// - `fields`: every run-extending non-Tasks field (`{ start, end, key }`)
//   in line order; fields at or after S sit inside the suffix.
// `options.midRunBlock` also accepts a `^id` inside the run as a suffix
// element, the freshness writers' repair for `^id [unblocked::]`; the
// task-instants resolver leaves it off so it reads lines exactly as the
// Rust resolver does.
function freshnessTrailingRun(line, options) {
  const text = String(line || "");
  const floor = freshnessScanFloor(text);
  if (floor === null) {
    return null;
  }
  const midRunBlock = Boolean(options && options.midRunBlock);
  const trimmedLen = text.replace(/[ \t\n\r]+$/, "").length;
  let cursor = trimmedLen;
  let leftmost = null;
  let runStart = trimmedLen;
  const fields = [];

  // An optional trailing ` ^id` block link opens the run.
  const blockStart = freshnessTrailingBlockStart(text.slice(0, cursor));
  if (blockStart !== null && blockStart >= floor) {
    leftmost = blockStart;
    runStart = blockStart;
    cursor = freshnessTrimEndTo(text.slice(0, blockStart), blockStart);
  }

  for (;;) {
    if (cursor <= floor) {
      break;
    }
    const slice = text.slice(0, cursor);
    const trimmed = slice.replace(/[ \t\n\r]+$/, "");
    const end = trimmed.length;
    if (end <= floor) {
      break;
    }
    // A trailing tag continues the run and is a suffix element.
    const tagStart = freshnessTrailingTagStart(trimmed, floor);
    if (tagStart !== null) {
      leftmost = tagStart;
      runStart = tagStart;
      cursor = freshnessTrimEndTo(text.slice(0, tagStart), tagStart);
      continue;
    }
    if (midRunBlock) {
      const trailingBlock = freshnessTrailingBlockStart(trimmed);
      if (trailingBlock !== null && trailingBlock >= floor) {
        leftmost = trailingBlock;
        runStart = trailingBlock;
        cursor = freshnessTrimEndTo(text.slice(0, trailingBlock), trailingBlock);
        continue;
      }
    }
    // A trailing inline field continues the run. Tasks keys are suffix
    // elements; the freshness group and the companions only extend it.
    const field = freshnessTrailingFieldKey(trimmed);
    if (!field) {
      break;
    }
    if (field.start < floor) {
      break;
    }
    if (FRESHNESS_TASKS_KEYS.includes(field.key)) {
      leftmost = field.start;
    } else if (freshnessIsRunExtendingKey(field.key)) {
      fields.push(field);
    } else {
      break;
    }
    runStart = field.start;
    cursor = freshnessTrimEndTo(text.slice(0, field.start), field.start);
  }

  fields.reverse();
  return { runStart, suffixStart: leftmost, fields };
}

// Byte offset where the trailing Tasks suffix starts. The suffix starts
// at the leftmost Tasks element (a Tasks-key field, a trailing tag, or
// `^id`) of the run scanned from the end of the line. `fresh` /
// `refresh` / `keeps` / `unblocked` fields and the minute companions
// `closed_at` / `created_at` extend the run but are not part of the
// suffix. They are run-extending non-Tasks keys: never add them to the
// Tasks key registry. Returns the trimmed length when there is no
// suffix.
function freshnessTasksSuffixStart(line) {
  const text = String(line || "");
  const run = freshnessTrailingRun(text, { midRunBlock: true });
  if (run === null || run.suffixStart === null) {
    return text.replace(/[ \t\n\r]+$/, "").length;
  }
  return run.suffixStart;
}

// Split the trailing minute companions (`closed_at` / `created_at`) off
// the end of `head`, which must already be right-trimmed and free of
// freshness-group fields. Returns `{ head, companions }`: the remaining
// head (right-trimmed) and the companion fields' text in their original
// relative order. The scan never moves left of the task's scan floor.
// Mirrors the Rust `peel_trailing_companions`.
function freshnessPeelTrailingCompanions(head) {
  const floor = freshnessScanFloor(head);
  if (floor === null) {
    return { head, companions: [] };
  }
  let rest = head;
  const companions = [];
  for (;;) {
    const field = freshnessTrailingFieldKey(rest);
    if (!field || field.start < floor || !freshnessIsCompanionKey(field.key)) {
      break;
    }
    companions.push(rest.slice(field.start, field.end));
    rest = rest.slice(0, field.start).replace(/[ \t\n\r]+$/, "");
  }
  companions.reverse();
  return { head: rest, companions };
}

// Remove each `[start, end]` range from `text`, collapsing the whitespace
// each removal leaves to a single space (adjacent removals keep one gap,
// not two) and dropping trailing whitespace a final removal leaves.
// Ranges must not overlap. Mirrors the Rust `remove_ranges_collapsing`.
function freshnessRemoveRangesCollapsing(text, ranges) {
  if (!ranges || ranges.length === 0) {
    return text;
  }
  const sorted = ranges
    .slice()
    .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let output = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    output = (output + text.slice(cursor, start)).replace(/[ \t]+$/, "");
    let next = end;
    while (text[next] === " " || text[next] === "\t") {
      next += 1;
    }
    if (output !== "" && next < text.length) {
      output += " ";
    }
    cursor = next;
  }
  output += text.slice(cursor);
  if (/^[ \t]*$/.test(text.slice(cursor))) {
    output = output.replace(/[ \t]+$/, "");
  }
  return output;
}
