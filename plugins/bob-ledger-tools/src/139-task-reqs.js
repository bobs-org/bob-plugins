// --- Task requirements (RQ mirror) ---------------------------------------
// Mirrors bob-cli `src/native/task_reqs.rs` for display only. The shared
// RQ fixture remains owned by bob-cli and is copied byte for byte into the
// plugin. Nothing in this fragment writes Markdown.

const TASK_REQ_MAX_DEPTH = 16;
const TASK_REQ_GLOBAL_FILTER = "#task";
const TASK_REQ_TEACHING_COPY =
  "Met when this task closes. Drop it or make it a task if the scope changes.";

// The first offset at or after `from` that is not a space or tab.
function taskReqBlanksEnd(text, from) {
  let at = from;
  while (text[at] === " " || text[at] === "\t") at += 1;
  return at;
}

function taskReqIndent(line) {
  try {
    return taskReqBlanksEnd(String(line || ""), 0);
  } catch (error) {
    return 0;
  }
}

// `list_item_body` twin: only list markers followed by whitespace count.
function taskReqListItem(line) {
  try {
    const text = String(line || "");
    const indent = taskReqIndent(text);
    let marker = indent;
    if (text[marker] !== "-" && text[marker] !== "*" && text[marker] !== "+") {
      while (text[marker] >= "0" && text[marker] <= "9") marker += 1;
      if (marker === indent || (text[marker] !== "." && text[marker] !== ")")) return null;
    }
    const cursor = taskReqBlanksEnd(text, marker + 1);
    if (cursor === marker + 1) return null;
    return { body: text.slice(cursor), bodyFrom: cursor, indent };
  } catch (error) {
    return null;
  }
}

function taskReqParseCheckbox(body) {
  try {
    const text = String(body || "");
    if (!text.startsWith("[")) return null;
    const afterOpen = text.slice(1);
    if (afterOpen === "") return null;
    const mark = String.fromCodePoint(afterOpen.codePointAt(0));
    const afterMark = afterOpen.slice(mark.length);
    if (!afterMark.startsWith("]")) return null;
    const afterClose = afterMark.slice(1);
    if (afterClose !== "" && !/^[ \t]/.test(afterClose)) return null;
    return {
      mark,
      rest: afterClose.replace(/^[ \t]+/, ""),
      markerLength: 1 + mark.length + 1,
    };
  } catch (error) {
    return null;
  }
}

function taskReqCarriesGlobalFilter(rest) {
  try {
    return String(rest || "").split(/\s+/).includes(TASK_REQ_GLOBAL_FILTER);
  } catch (error) {
    return false;
  }
}

function taskReqIsDrawerTitle(title) {
  try {
    return drawer_body_title(String(title || "").trim()) !== null;
  } catch (error) {
    return false;
  }
}

function taskReqLedgerLinkOnlyBullet(line) {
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

function taskReqLedgerIsGmailWire(line) {
  const inner = taskReqLedgerLinkOnlyBullet(line);
  if (inner === null) return false;
  const beforePipe = String(inner).split("|")[0];
  const unescaped = beforePipe.endsWith("\\") ? beforePipe.slice(0, -1) : beforePipe;
  const beforeHash = unescaped.split("#")[0];
  const trimmed = beforeHash.trim();
  const rooted = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  const target = rooted.trim();
  return target.startsWith("mail/");
}

function taskReqIsStructuralContainer(line) {
  try {
    const item = taskReqListItem(line);
    if (!item) return false;
    const body = item.body.trim();
    if (taskReqIsDrawerTitle(body)) return true;
    if (/^🧱\s*\*\*MOVED:\*\*/u.test(body)) return true;
    if (/^(?:⛓️\s*)?\*\*(?:DEPENDS ON|BLOCKS|SUB-PROJECTS|LINKS|LINKED FROM)(?::)?\*\*/i.test(body)) return true;
    if (body.startsWith("❌") && body.includes("CANCEL LOG")) return true;
    if (/^(?:📬\s*)?\*\*(?:REOPEN LOG|Reopen log)(?::)?\*\*$/.test(body)) return true;
    if (/^(?:🤖\s*)?\*\*(?:AGENT LOG|Agent log)(?::)?\*\*$/.test(body)) return true;
    if (/^(?:🗓️?\s*|🛠️\s*|🥀\uFE0F?\s*)?\*\*(?:SCHEDULE|WORK|ROTTEN) LOG(?::)?\*\*$/.test(body)) return true;
    if (taskReqLedgerIsGmailWire(line)) return true;
    return false;
  } catch (error) {
    return false;
  }
}

function taskReqStateFor(mark, ownerStatus) {
  if (mark === "-") return "dropped";
  if (mark === ">") return "carried";
  if (mark === "x" || mark === "X") return "met";
  if (ownerStatus === "done") return "met";
  if (ownerStatus === "cancelled") return "moot";
  return "pending";
}

function taskReqCleanText(rest) {
  try {
    const value = String(rest || "").trimEnd();
    const match = /(?:^|[ \t])\^([\p{L}\p{N}_-]+)$/u.exec(value);
    if (!match) return { text: value.trim(), anchor: null };
    const suffixStart = match.index + (match[0].startsWith(" ") || match[0].startsWith("\t") ? 1 : 0);
    return {
      text: value.slice(0, suffixStart).trimEnd(),
      anchor: match[1],
    };
  } catch (error) {
    return { text: String(rest || "").trim(), anchor: null };
  }
}

function taskReqOwnerName(line) {
  try {
    const item = taskReqListItem(line);
    const parsed = item && taskReqParseCheckbox(item.body);
    if (!parsed) return "Task";
    return parsed.rest
      .replace(/(?:^|\s)#task(?=\s|$)/g, " ")
      .replace(/\[(?:type|theme|created|priority|scheduled|due|completion|cancelled|repeat|onCompletion|id|dependsOn|fresh|refresh|keeps|unblocked|closed_at|created_at)\s*::[^\]]*\]/g, " ")
      .replace(/\([^)]*::[^)]*\)/g, " ")
      .replace(/(?:^|\s)\^[\p{L}\p{N}_-]+\s*$/u, " ")
      .replace(/[ \t]+/g, " ")
      .trim() || "Task";
  } catch (error) {
    return "Task";
  }
}

// Build the subset of the RQ forest needed by the display surfaces. Rows
// retain source line numbers and the owner line so the glyph can follow the
// owner's task type, and the req birth minute (`createdAt`) the date marks
// render. Fences, quotes, structural containers, and nested task
// boundaries follow the Rust recognizer.
function taskReqForest(contents, preparedIndex) {
  try {
    return taskReqForestRows(contents, preparedIndex);
  } catch (error) {
    return [];
  }
}

// `taskReqForest` for a caller that must see a failure instead of no rows.
function taskReqForestRows(contents, preparedIndex) {
  const lines = String(contents || "").split(/\r\n?|\n/);
  const markdown = preparedIndex || taskMarkdownIndex(lines);
  const owners = new Map();
  const reqs = new Map();
  const rows = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!markdown.live[index]) continue;
    const item = taskReqListItem(lines[index]);
    if (!item) continue;
    const checkbox = taskReqParseCheckbox(item.body);
    if (!checkbox) continue;
    if (markdown.tasks.has(index)) {
      owners.set(index, {
        line: index + 1,
        status: checkbox.mark === "x" || checkbox.mark === "X"
          ? "done"
          : checkbox.mark === "-"
            ? "cancelled"
            : "open",
        text: lines[index],
        name: null,
      });
      continue;
    }
    if (taskReqCarriesGlobalFilter(checkbox.rest) || taskReqIsStructuralContainer(lines[index])) continue;
    const parentLine = markdown.parents[index];
    if (parentLine === null) continue;
    const parentReq = reqs.get(parentLine);
    const owner = owners.get(parentLine) || (parentReq && owners.get(parentReq.ownerLine - 1));
    if (!owner) continue;
    let depth = 1;
    let state = taskReqStateFor(checkbox.mark, owner.status);
    let excludedBy = null;
    let excludedBecause = null;
    if (parentReq) {
      depth = parentReq.depth + 1;
      if (state !== "dropped" && state !== "carried") {
        if (parentReq.state === "dropped" || parentReq.state === "carried" || parentReq.state === "excluded") {
          state = "excluded";
          excludedBy = parentReq.line;
          excludedBecause = parentReq.state === "excluded" ? parentReq.excludedBecause : parentReq.state;
        }
      }
    }
    if (owner.name === null) owner.name = taskReqOwnerName(owner.text);
    const cleaned = taskReqCleanText(checkbox.rest);
    const req = {
      line: index + 1,
      lineIndex: index,
      depth,
      parent: parentReq ? parentReq.line : null,
      parentIndex: parentReq ? parentReq.lineIndex : null,
      owner: owner.line,
      ownerLine: owner.line,
      ownerText: owner.text,
      ownerName: owner.name,
      mark: checkbox.mark === " " ? "open" : checkbox.mark === "-" ? "dropped" : checkbox.mark === ">" ? "carried" : checkbox.mark === "x" || checkbox.mark === "X" ? "legacy-met" : "unknown",
      markChar: checkbox.mark,
      state,
      text: cleaned.text,
      anchor: cleaned.anchor,
      depth_exceeded: depth > TASK_REQ_MAX_DEPTH,
      excludedBy,
      excludedBecause,
      markerFrom: item.bodyFrom + item.body.indexOf("["),
      markerTo: item.bodyFrom + checkbox.markerLength,
      // The head line's valid req birth minute (`ReqNode::created_at`),
      // judged by the req-instants twin; `text` keeps the field.
      createdAt: reqBirthInText(checkbox.rest),
    };
    reqs.set(index, req);
    rows.push(req);
  }
  return rows;
}

function taskReqInfoAtLine(contents, lineIndex) {
  try {
    return taskReqForest(contents).find((row) => row.lineIndex === lineIndex) || null;
  } catch (error) {
    return null;
  }
}
