// --- Task anatomy forest (TA vectors) --------------------------------------
// Pure reader twin of bob-cli `src/native/task_anatomy.rs`: one role per
// live list item or direct SASE opener inside a `#task` block.
// bob-cli owns the model and the shared `tests/fixtures/task_anatomy/`
// vectors. The plugin runs every TA case from its byte-identical copy.
//
// Composition (all ledger-tools-local, no navigation copy: fragments share
// one script scope, so a copied navigation twin would collide on global
// names):
// - task ownership, parents and fence spans come from `080b-task-fences-twin.js`;
// - req rows come from the ledger req forest (`139-task-reqs.js`);
// - drawer headers come from the contextual drawer twin (`138a-...`);
// - managed-link, log-marker, and wire grammars are ported here from the
//   same Rust authorities the cycler lines-twin ports (`task_children`,
//   `capture::parse_managed_task_log_marker`, `gmail::sync::scan`), with
//   `taskAnatomy` names so nothing collides.
// Like the drawer model, this forest never throws: every entry point catches
// and answers with an empty forest.

const TASK_ANATOMY_DEFAULT_FILTER = "#task";
const TASK_ANATOMY_DEFAULT_GMAIL_FOLDER = "mail";
const TASK_ANATOMY_DEPENDENCY_EMOJI = ["⛓️", "⛓", "🔗"];
const TASK_ANATOMY_DEPENDENCY_LABELS = ["DEPENDS ON", "DEPENDENCIES"];
const TASK_ANATOMY_BLOCKS_EMOJI = ["🧱", "🚧", "⛓️", "⛓"];
const TASK_ANATOMY_BLOCKS_LABELS = ["BLOCKS", "BLOCKING"];
const TASK_ANATOMY_MOVED_EMOJI = "🧱";
const TASK_ANATOMY_RELATION_EMOJI = ["🪢", "🔗"];
const TASK_ANATOMY_LINKS_LABELS = ["LINKS", "LINKS TO"];
const TASK_ANATOMY_LINKED_FROM_LABELS = ["LINKED FROM", "BACKLINKS"];
const TASK_ANATOMY_SCHEDULE_LOG_EMOJI = "🗓️";
const TASK_ANATOMY_WORK_LOG_EMOJI = "🛠️";
const TASK_ANATOMY_ROTTEN_LOG_EMOJI = "🥀";
const TASK_ANATOMY_REOPEN_LOG_EMOJI = "📬";
const TASK_ANATOMY_AGENT_LOG_EMOJI = "🤖";
const TASK_ANATOMY_MANAGED_LOG_LABELS = [
  ["SCHEDULE LOG", "schedule"],
  ["Schedule log", "schedule"],
  ["WORK LOG", "work"],
  ["Work log", "work"],
  ["ROTTEN LOG", "rotten"],
  ["Rotten log", "rotten"],
  ["REOPEN LOG", "reopen"],
  ["Reopen log", "reopen"],
  ["AGENT LOG", "agent"],
  ["Agent log", "agent"],
];

const TASK_ANATOMY_DOC_MODELS = new WeakMap();

function taskAnatomyOptions(options) {
  try {
    const source =
      options && typeof options === "object" ? options : {};
    const globalFilter =
      typeof source.globalFilter === "string"
        ? source.globalFilter
        : typeof source.global_filter === "string"
          ? source.global_filter
          : TASK_ANATOMY_DEFAULT_FILTER;
    const gmailFolder =
      typeof source.gmailFolder === "string"
        ? source.gmailFolder
        : typeof source.gmail_folder === "string"
          ? source.gmail_folder
          : TASK_ANATOMY_DEFAULT_GMAIL_FOLDER;
    return { globalFilter, gmailFolder };
  } catch (error) {
    return {
      globalFilter: TASK_ANATOMY_DEFAULT_FILTER,
      gmailFolder: TASK_ANATOMY_DEFAULT_GMAIL_FOLDER,
    };
  }
}

function taskAnatomySplitWhitespace(text) {
  return text.split(/\p{White_Space}+/u);
}

// The shared head of the Depends-On, Blocks, and relation parsers: list
// marker, optional tolerated emoji, `**LABEL**` with an optional colon. Every
// recognized label is a managed line, malformed or not.
function taskAnatomyManagedHeader(line, emojis, labels) {
  const item = taskReqListItem(line);
  if (!item) return null;
  let rest = item.body.replace(/^[ \t]+/, "");
  for (const emoji of emojis) {
    if (rest.startsWith(emoji)) {
      rest = rest.slice(emoji.length).replace(/^[ \t]+/, "");
      break;
    }
  }
  if (!rest.startsWith("**")) return null;
  const body = rest.slice(2);
  const close = body.indexOf("**");
  if (close === -1) return null;
  const raw = body.slice(0, close);
  const label = raw.endsWith(":") ? raw.slice(0, -1) : raw;
  if (!labels.includes(label)) return null;
  const after = body.slice(close + 2);
  const tail = after.startsWith(":") ? after.slice(1) : after;
  return {
    label,
    malformed: tail !== "" && tail[0] !== " " && tail[0] !== "\t",
  };
}

function taskAnatomyIsDependencyLine(line) {
  return (
    taskAnatomyManagedHeader(
      line,
      TASK_ANATOMY_DEPENDENCY_EMOJI,
      TASK_ANATOMY_DEPENDENCY_LABELS,
    ) !== null
  );
}

function taskAnatomyIsBlocksLine(line) {
  return (
    taskAnatomyManagedHeader(
      line,
      TASK_ANATOMY_BLOCKS_EMOJI,
      TASK_ANATOMY_BLOCKS_LABELS,
    ) !== null
  );
}

// MOVED is a managed frozen record only in its writer glyph-and-label form:
// a bare 🧱 (no VS16), spaces, then `**MOVED:**`.
function taskAnatomyIsMovedLine(line) {
  const item = taskReqListItem(line);
  if (!item) return false;
  const rest = item.body.replace(/^[ \t]+/, "");
  if (!rest.startsWith(TASK_ANATOMY_MOVED_EMOJI)) return false;
  const after = rest
    .slice(TASK_ANATOMY_MOVED_EMOJI.length)
    .replace(/^[ \t]+/, "");
  return after.startsWith("**MOVED:**");
}

// A malformed relation header reads as both a LINKS and a LINKED FROM line,
// as `task_relations::parse_header` returns `Err` before the kind check.
function taskAnatomyRelationHeader(line) {
  return taskAnatomyManagedHeader(
    line,
    TASK_ANATOMY_RELATION_EMOJI,
    TASK_ANATOMY_LINKS_LABELS.concat(TASK_ANATOMY_LINKED_FROM_LABELS),
  );
}

function taskAnatomyIsLinksLine(line) {
  const header = taskAnatomyRelationHeader(line);
  return (
    header !== null &&
    (header.malformed || TASK_ANATOMY_LINKS_LABELS.includes(header.label))
  );
}

function taskAnatomyIsSubprojectsLine(line) {
  const item = taskReqListItem(line);
  if (!item) return false;
  let rest = item.body.replace(/^[ \t]+/, "");
  if (rest.startsWith("🧩")) {
    rest = rest.slice("🧩".length).replace(/^[ \t]+/, "");
  }
  return (
    rest.includes("**Sub-projects:**") || rest.includes("**Sub-projects**")
  );
}

// `task_dependencies::is_managed_link_line`.
function taskAnatomyIsManagedLinkLine(line) {
  return (
    taskAnatomyIsDependencyLine(line) ||
    taskAnatomyIsBlocksLine(line) ||
    taskAnatomyIsMovedLine(line) ||
    taskAnatomyRelationHeader(line) !== null
  );
}

// `task_dependencies::blocks::is_cancel_log`.
function taskAnatomyIsCancelLog(line) {
  const item = taskReqListItem(line);
  if (!item) return false;
  const body = item.body.replace(/^[ \t]+/, "");
  return body.startsWith("❌") && body.includes("CANCEL LOG");
}

const TASK_ANATOMY_ANSWER_RE = /^\u{1f170}\ufe0f?[ \t]*\*\*ANSWER:\*\*[ \t]*/u;

// `task_answer::marker_range`: the answer marker's UTF-16 range in `line`,
// `{from, to}`, from the emoji through the label and the blanks after it.
// Only a direct child of a task is an answer; deeper it is a note.
function taskAnatomyAnswerRange(line) {
  const text = String(line == null ? "" : line);
  const item = taskReqListItem(text);
  const marker = item ? TASK_ANATOMY_ANSWER_RE.exec(item.body) : null;
  if (!marker) return null;
  const from = text.length - item.body.length;
  return { from, to: from + marker[0].length };
}

function taskAnatomyManagedLogLabel(rest) {
  if (!rest.startsWith("**")) return null;
  const afterOpen = rest.slice(2);
  for (const [label, kind] of TASK_ANATOMY_MANAGED_LOG_LABELS) {
    if (!afterOpen.startsWith(label)) continue;
    let afterLabel = afterOpen.slice(label.length);
    if (afterLabel.startsWith(":")) afterLabel = afterLabel.slice(1);
    if (!afterLabel.startsWith("**")) continue;
    if (/^[ \t]*$/.test(afterLabel.slice(2))) return kind;
  }
  return null;
}

function taskAnatomyStripLogEmoji(rest, emoji, optionalVariation) {
  if (!rest.startsWith(emoji)) return null;
  let after = rest.slice(emoji.length);
  if (optionalVariation && after.startsWith("️")) after = after.slice(1);
  const gap = (after.match(/^[ \t]+/) || [""])[0].length;
  return gap > 0 ? after.slice(gap) : null;
}

// `capture::parse_managed_task_log_marker`: `schedule`, `work`, `rotten`,
// `reopen`, `agent`, or null. A present emoji must agree with the label (so a 🗓️
// emoji on a Rotten label is no marker at all). Cancel Log is separate.
function taskAnatomyManagedLogKind(line) {
  const item = taskReqListItem(line);
  if (!item) return null;
  const rest = item.body;
  const pairs = [
    [TASK_ANATOMY_SCHEDULE_LOG_EMOJI, "schedule", false],
    [TASK_ANATOMY_WORK_LOG_EMOJI, "work", false],
    [TASK_ANATOMY_ROTTEN_LOG_EMOJI, "rotten", true],
    [TASK_ANATOMY_REOPEN_LOG_EMOJI, "reopen", false],
    [TASK_ANATOMY_AGENT_LOG_EMOJI, "agent", false],
  ];
  for (const [emoji, expected, optionalVariation] of pairs) {
    const after = taskAnatomyStripLogEmoji(rest, emoji, optionalVariation);
    if (after !== null) {
      const kind = taskAnatomyManagedLogLabel(after);
      return kind === expected ? kind : null;
    }
  }
  return taskAnatomyManagedLogLabel(rest);
}

// `gmail::sync::scan::link_only_bullet`: the inner text of a bullet that
// holds exactly one wikilink. Only `-`, `*`, `+` bullets count, and the
// marker must be followed by a space or tab.
function taskAnatomyLinkOnlyBullet(line) {
  const text = String(line == null ? "" : line);
  const trimmed = text.replace(/^[ \t]+/, "");
  const marker = trimmed[0];
  if (marker !== "-" && marker !== "*" && marker !== "+") return null;
  const after = trimmed.slice(1);
  if (after === "" || (after[0] !== " " && after[0] !== "\t")) return null;
  const content = after.trim();
  if (!content.startsWith("[[") || !content.endsWith("]]")) return null;
  const inner = content.slice(2, -2);
  return !inner.includes("[[") && !inner.includes("]]") ? inner : null;
}

// `gmail::sync::scan::link_target`: the note a wikilink's inner text points
// at. The alias, any `#heading` or `#^block` subpath, a table-escaped pipe,
// and a vault-root `/` are dropped. Same-note links name no other note.
function taskAnatomyWikilinkTarget(inner) {
  const beforePipe = String(inner).split("|")[0];
  const unescaped = beforePipe.endsWith("\\")
    ? beforePipe.slice(0, -1)
    : beforePipe;
  const beforeHash = unescaped.split("#")[0];
  const trimmed = beforeHash.trim();
  const rooted = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  const target = rooted.trim();
  return target === "" ? null : target;
}

// `task_children::is_gmail_wire_bullet_in_folder`: a direct link-only child
// whose single wikilink target sits under the Gmail folder. The pure rule
// knows the canonical writer form; a hand-written basename link the folder
// cannot see stays an honest note.
function taskAnatomyIsGmailWireBullet(line, gmailFolder) {
  const folder =
    typeof gmailFolder === "string"
      ? gmailFolder
      : TASK_ANATOMY_DEFAULT_GMAIL_FOLDER;
  if (folder === "") return false;
  const inner = taskAnatomyLinkOnlyBullet(line);
  if (inner === null) return false;
  const target = taskAnatomyWikilinkTarget(inner);
  if (target === null) return false;
  return target.startsWith(`${folder}/`);
}

// `task_reqs::checkbox_mark_without_filter` over this fragment's list items:
// a checkbox list item that does not carry the global filter token.
function taskAnatomyCheckboxMarkWithoutFilter(line, globalFilter) {
  const item = taskReqListItem(line);
  if (!item) return null;
  const parsed = taskReqParseCheckbox(item.body);
  if (!parsed) return null;
  if (taskAnatomyHasFilter(parsed.rest, globalFilter)) return null;
  return parsed.mark;
}

// Bob's own warning rows (`task_warning_row::WarningKind`), each told by the
// text it starts with. Only a direct child of a task is one; the same text
// anywhere deeper is a note.
const TASK_ANATOMY_WARNING_MARKERS = Object.freeze([
  ["agent", "⚠️ AGENT:"],
  ["gmail-route", "⚠️ **GMAIL ROUTE:**"],
  ["keep-route", "⚠️ **KEEP ROUTE:**"],
]);

function taskAnatomyWarningKind(line) {
  const item = taskReqListItem(line);
  const found = item === null
    ? null
    : TASK_ANATOMY_WARNING_MARKERS.find(([, marker]) => item.body.startsWith(marker));
  return found ? found[0] : null;
}

function taskAnatomyHasFilter(text, globalFilter) {
  return (
    globalFilter !== "" &&
    text.includes(globalFilter) &&
    taskAnatomySplitWhitespace(text).includes(globalFilter)
  );
}

// The rows Bob writes under a task, told by their label or emoji, or null.
function taskAnatomyClassifyManagedRow(text) {
  if (taskAnatomyIsSubprojectsLine(text)) {
    return { type: "managed-link", link: "subprojects" };
  }
  if (taskAnatomyIsManagedLinkLine(text)) {
    const link = taskAnatomyIsDependencyLine(text)
      ? "depends-on"
      : taskAnatomyIsBlocksLine(text)
        ? "blocks"
        : taskAnatomyIsMovedLine(text)
          ? "moved"
          : taskAnatomyIsLinksLine(text)
            ? "links"
            : "linked-from";
    return { type: "managed-link", link };
  }
  if (taskAnatomyIsCancelLog(text)) {
    return { type: "managed-log", log: "cancel" };
  }
  const log = taskAnatomyManagedLogKind(text);
  if (log !== null) return { type: "managed-log", log };
  if (taskAnatomyAnswerRange(text)) return { type: "answer" };
  const warning = taskAnatomyWarningKind(text);
  if (warning !== null) return { type: "warning", warning };
  return null;
}

// `task_children::classify_task_child_with_filter_and_gmail_folder`.
// The index already identified nested task boundaries.
function taskAnatomyClassifyChild(line, globalFilter, gmailFolder) {
  try {
    const text = String(line == null ? "" : line);
    const item = taskReqListItem(text);
    if (item === null) return { type: "authored" };
    // Every row Bob writes starts with its emoji or `**LABEL**`, or names the
    // sub-projects. Plain text, which most lines are, needs none of those tests.
    const first = item.body.charCodeAt(0);
    const plain = first < 128 && first !== 42 && !item.body.includes("**Sub-projects");
    if (!plain) {
      const managed = taskAnatomyClassifyManagedRow(text);
      if (managed) return managed;
    }
    if (taskAnatomyIsGmailWireBullet(text, gmailFolder)) {
      return { type: "wire" };
    }
    if (taskAnatomyHasFilter(item.body, globalFilter)) return { type: "authored" };
    if (taskAnatomyCheckboxMarkWithoutFilter(text, globalFilter) !== null) {
      return { type: "requirement" };
    }
    const titled = drawer_body_title(item.body);
    if (titled) {
      const key = drawer_key(titled.title);
      if (
        !drawer_is_reserved_key(key) &&
        !drawer_is_structural_h2_key(key)
      ) {
        return { type: "drawer", title: titled.title };
      }
    }
    return { type: "authored" };
  } catch (error) {
    return { type: "authored" };
  }
}

function taskAnatomyLinkOrigin(link) {
  if (link === "depends-on" || link === "links") return "authored";
  if (link === "blocks" || link === "linked-from") return "generated";
  if (link === "moved") return "frozen";
  return "legacy";
}

// One line's kind, read once per note: every row below a line asks for it.
function taskAnatomyChildKind(doc, lineIndex) {
  const { texts, kinds, globalFilter, gmailFolder } = doc;
  if (!kinds.has(lineIndex)) {
    kinds.set(lineIndex, taskAnatomyClassifyChild(texts[lineIndex], globalFilter, gmailFolder));
  }
  return kinds.get(lineIndex);
}

// Walk only indexed parents. A bullet inside a fence can never become
// the owner of the next live line, even when its indentation is shallower.
function taskAnatomyClassifyLine(doc, lineIndex, fence) {
  const { texts, markdown, reqLines } = doc;
  const { parents, tasks } = markdown;
  let ownerLine = parents[lineIndex];
  let depth = 1;
  while (ownerLine !== null && !tasks.has(ownerLine)) {
    ownerLine = parents[ownerLine];
    depth += 1;
  }
  if (ownerLine === null) return null;
  const { statusSymbol } = tasks.get(ownerLine);
  const ownerState = statusSymbol === "x" || statusSymbol === "X"
    ? "done" : statusSymbol === "-" ? "cancelled" : "open";
  const make = (role, kind = null, origin = null) => ({
    line: lineIndex + 1,
    lineIndex,
    owner: ownerLine + 1,
    ownerLine,
    ownerState,
    role,
    kind,
    origin,
    depth,
  });
  if (fence) return { ...make("sase-block"), fence };
  if (tasks.has(lineIndex)) return make("subtask");
  const text = texts[lineIndex];
  if (depth === 1) {
    const kind = taskAnatomyChildKind(doc, lineIndex);
    if (kind.type === "requirement") return make("req");
    if (kind.type === "drawer") return make("drawer");
    if (kind.type === "answer") return make("answer");
    if (kind.type === "warning") return make("warning", kind.warning);
    if (kind.type === "wire") return make("wire");
    if (kind.type === "managed-link") {
      return make("link", kind.link, taskAnatomyLinkOrigin(kind.link));
    }
    if (kind.type === "managed-log") return make("log-header", kind.log);
    return make("note");
  }
  if (reqLines.has(lineIndex)) return make("req");
  for (let i = lineIndex; i !== ownerLine; i = parents[i]) {
    const kind = taskAnatomyChildKind(doc, i);
    if (kind.type === "managed-log") {
      return make(i === lineIndex ? "log-header" : "log-entry", kind.log);
    }
  }
  if (taskAnatomyCheckboxMarkWithoutFilter(text, doc.globalFilter) !== null) {
    return make("checklist");
  }
  return make("note");
}

// Share the physical Markdown index with the req forest. Anatomy marks
// every direct candidate (even duplicate, empty or unclosed), whereas
// taskSaseFences only exposes unambiguous, closed editor documents.
function taskAnatomyForest(contents, options) {
  try {
    return taskAnatomyNoteModel(contents, options).rows;
  } catch (error) {
    return [];
  }
}

// The forest beside the readers it was built from: the physical lines, their
// Markdown index and the req forest. Unlike the forest this one throws, so a
// reader that must tell "failed" from "nothing" (task TODOs) can.
function taskAnatomyNoteModel(contents, options) {
  const { globalFilter, gmailFolder } = taskAnatomyOptions(options);
  const source = String(contents == null ? "" : contents);
  const texts = source.split(/\r\n?|\n/);
  const markdown = taskMarkdownIndex(texts, globalFilter);
  if (!markdown.tasks.size) return { texts, markdown, reqs: [], rows: [] };
  const openers = new Map();
  for (const candidates of markdown.saseByOwner.values()) {
    for (const fence of candidates) openers.set(fence.openIndex, fence);
  }
  const reqs = taskReqForestRows(source, markdown);
  const reqLines = new Set(reqs.map((node) => node.lineIndex));
  const doc = { texts, markdown, reqLines, kinds: new Map(), globalFilter, gmailFolder };
  const rows = [];
  for (let i = 0; i < texts.length; i += 1) {
    // The opener itself is masked, and the bare form has no list marker.
    const fence = openers.get(i);
    if (!fence && (!markdown.live[i] || !taskReqListItem(texts[i]))) continue;
    const row = taskAnatomyClassifyLine(doc, i, fence);
    if (row) rows.push(row);
  }
  return { texts, markdown, reqs, rows };
}

// One note model per CodeMirror document, shared by the anatomy marks and the
// TODO marks. Null when the note could not be read.
function taskAnatomyNoteModelForDoc(doc, options) {
  const { globalFilter, gmailFolder } = taskAnatomyOptions(options);
  return editorDocumentIndex(doc, `taskAnatomyNote:${globalFilter}\n${gmailFolder}`, (facts) => {
    try {
      const source = facts && typeof facts.text === "function" ? facts.text() : doc.toString();
      return taskAnatomyNoteModel(source, { globalFilter, gmailFolder });
    } catch (error) {
      return null;
    }
  });
}

// Cached per CodeMirror document, behind a cheap task-filter prefilter like
// the req and drawer forests. `doc` is a CodeMirror document (or a plain
// string in tests); `options` matches `taskAnatomyForest`.
function taskAnatomyForestForDoc(doc, options) {
  try {
    if (doc === null || doc === undefined) return [];
    const { globalFilter, gmailFolder } = taskAnatomyOptions(options);
    const key = `${globalFilter}\n${gmailFolder}`;
    if (typeof doc === "string") {
      if (globalFilter !== "" && !doc.includes(globalFilter)) return [];
      return taskAnatomyForest(doc, { globalFilter, gmailFolder });
    }
    const canCache =
      (typeof doc === "object" && doc !== null) ||
      typeof doc === "function";
    if (canCache) {
      const cached = TASK_ANATOMY_DOC_MODELS.get(doc);
      if (cached && cached.key === key) return cached.rows;
      if (typeof editorDocumentIndex === "function") {
        const indexed = editorDocumentIndex(doc, `taskAnatomyForest:${key}`, (facts) => {
          const source = facts && typeof facts.text === "function" ? facts.text() : "";
          if (globalFilter !== "" && !source.includes(globalFilter)) return [];
          const note = taskAnatomyNoteModelForDoc(doc, { globalFilter, gmailFolder });
          return note ? note.rows : [];
        });
        if (Array.isArray(indexed)) {
          TASK_ANATOMY_DOC_MODELS.set(doc, { key, rows: indexed });
          return indexed;
        }
      }
    }
    const source = typeof doc.toString === "function" ? String(doc.toString()) : "";
    if (globalFilter !== "" && !source.includes(globalFilter)) {
      if (canCache) TASK_ANATOMY_DOC_MODELS.set(doc, { key, rows: [] });
      return [];
    }
    const rows = taskAnatomyForest(source, { globalFilter, gmailFolder });
    if (canCache) TASK_ANATOMY_DOC_MODELS.set(doc, { key, rows });
    return rows;
  } catch (error) {
    return [];
  }
}
