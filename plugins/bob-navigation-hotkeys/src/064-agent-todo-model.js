// Ask before a write arms a task that still has TODOs: the pure half. No DOM,
// no vault, no clock. The contract is bob-cli `docs/task-todos.md`; card.json
// pins the wording and arming.json pins which writes newly arm a task.
//
// A request says what one gesture is about to write, in the shape of the
// arming fixtures. Lines are one-based, like the task CLI:
//   { gesture, before: { path: text }, after: { path: text },
//     targets: [{ before: { path, line } | null, after: { path, line } }] }
// The texts are whole notes: parents, fences and comments above a line decide
// whether it counts. A `null` before is a new task.

const AGENT_TODO_MAX_TITLE = 60;
const AGENT_TODO_MAX_EXCERPT = 120;
const AGENT_TODO_WORD = "TODO";
// The check used when Ledger Tools cannot count: the word on its own.
// Plurals, identifiers, tags and mentions stay quiet.
const AGENT_TODO_POSSIBLE_RE =
  /(?<![\p{Alphabetic}\p{N}_#@-])TODO(?![\p{Alphabetic}\p{N}_-])/u;
const AGENT_TODO_HEADER_RE = /^TODO(?:\([^()]+\))?:?/;

const AGENT_TODO_GESTURES = Object.freeze({
  arm: Object.freeze({
    one: "Arm #agent", many: (count) => `Arm #agent on ${count} tasks`,
    doing: "Arming", live: false, keep: "Keep untagged", confirm: "Arm anyway",
  }),
  reopen: Object.freeze({
    one: "Reopen #agent task", many: (count) => `Reopen ${count} #agent tasks`,
    doing: "Reopening", live: true, keep: "Keep closed", confirm: "Reopen anyway",
  }),
  split: Object.freeze({
    one: "Split into an #agent task", many: (count) => `Split into ${count} #agent tasks`,
    doing: "Splitting", live: true, keep: "Don't split", confirm: "Split anyway",
  }),
  carry: Object.freeze({
    one: "Carry into an #agent task", many: (count) => `Carry into ${count} #agent tasks`,
    doing: "Carrying", live: true, keep: "Don't carry", confirm: "Carry anyway",
  }),
  promote: Object.freeze({
    one: "Promote to an #agent task", many: (count) => `Promote to ${count} #agent tasks`,
    doing: "Promoting", live: true, keep: "Don't promote", confirm: "Promote anyway",
  }),
});

function agentTodoGesture(name) {
  return Object.hasOwn(AGENT_TODO_GESTURES, String(name)) ? String(name) : "arm";
}

function agentTodoClip(text, max) {
  const characters = Array.from(String(text || ""));
  if (characters.length <= max) return characters.join("");
  return `${characters.slice(0, max - 1).join("").replace(/\p{White_Space}+$/u, "")}…`;
}

function agentTodoCountLabel(count) {
  return count === 1 ? "1 TODO" : `${count} TODOs`;
}

// Twin of bob-cli `task_todos/card.rs`. `tasks` are the armed tasks that have
// TODOs; null when there is nothing to ask. A task whose `count` is null could
// not be counted, so the card says "possible" and prints no number.
function agentTodoCardCopy({ gesture, armedCount, tasks } = {}) {
  const asked = Array.isArray(tasks) ? tasks : [];
  if (asked.length === 0) return null;
  const spec = AGENT_TODO_GESTURES[agentTodoGesture(gesture)];
  const armed = Math.max(Number(armedCount) || 0, asked.length);
  const possible = asked.some((task) => task.count === null);
  const total = asked.reduce((sum, task) => sum + (task.count || 0), 0);
  const what = armed === 1 ? spec.one : spec.many(armed);
  const have = possible ? "may have TODOs" : "have TODOs";
  let subtitle;
  if (armed === 1) {
    subtitle = `${asked[0].path} · ${agentTodoClip(asked[0].title, AGENT_TODO_MAX_TITLE)}`;
  } else if (asked.length === armed) {
    subtitle = armed === 2 ? `Both tasks ${have}` : `All ${armed} tasks ${have}`;
  } else if (asked.length === 1 && !possible) {
    subtitle = `1 of ${armed} tasks has ${total === 1 ? "a TODO" : "TODOs"}`;
  } else {
    subtitle = `${asked.length} of ${armed} tasks ${have}`;
  }
  const kept = `keeps ${possible ? "any TODOs" : total === 1 ? "the TODO" : "the TODOs"}` +
    ` in the ${asked.length === 1 ? "task" : "tasks"}.`;
  const live = armed === 1 ? "makes a live agent request" : "makes live agent requests";
  return Object.freeze({
    title: `${what} with ${possible ? "possible TODOs" : agentTodoCountLabel(total)}?`,
    subtitle,
    consequence: spec.live ? `${spec.doing} ${live} and ${kept}` : `${spec.doing} ${kept}`,
    keep: spec.keep,
    confirm: spec.confirm,
  });
}

// Fields that Bob stamps and rolls, in either bracket form.
function agentTodoWithoutFields(text) {
  return String(text || "")
    .replace(/\[[A-Za-z][A-Za-z0-9_-]*::\s*[^\]]*\]/g, " ")
    .replace(/\([A-Za-z][A-Za-z0-9_-]*::\s*[^)]*\)/g, " ")
    .split(/\p{White_Space}+/u)
    .filter(Boolean)
    .join(" ");
}

// The authored title of a task line, as `bob agents requests` names it: no
// checkbox, block ID, fields, tags, or agent link.
function agentTodoTaskTitle(line) {
  const body = String(line || "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/u, "")
    .replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
  const title = agentTodoWithoutFields(stripAgentLinks(body))
    .split(" ")
    .filter((token) => !/^#(?=.*[^\d])[\p{Alphabetic}\p{N}_/-]+$/u.test(token))
    .join(" ");
  return title || "(untitled)";
}

// A live `#agent` on the line itself, in any case. Code, link text, near
// misses and retired spellings never arm.
function agentTodoLineHasTag(line) {
  return /#agent/i.test(String(line || "")) &&
    taskLineTagsRead(String(line), taskLineTagsBuiltinCatalog()).present
      .some((tag) => String(tag.name).toLowerCase() === "agent");
}

// One text check that spares every other write any more work: whether this
// line edit could newly arm its task.
function agentTodoLineArms(before, after) {
  return agentTodoLineHasTag(after) && !agentTodoLineHasTag(before);
}

function agentTodoLines(text) {
  return String(text == null ? "" : text).split(/\r\n?|\n/);
}

// The request for a write that makes tasks out of authored text. `tasks` are
// their `{ path, line }` in `after`. Null when none of them has a live tag, so
// an ordinary split, carry or promotion counts nothing.
function agentTodoMadeRequest(gesture, before, after, tasks) {
  const lines = new Map();
  const lineAt = ({ path, line }) => {
    if (!lines.has(path)) lines.set(path, agentTodoLines(after[path]));
    return lines.get(path)[line - 1];
  };
  const targets = (Array.isArray(tasks) ? tasks : [])
    .filter((task) => agentTodoLineHasTag(lineAt(task)))
    .map(({ path, line }) => ({ before: null, after: { path, line } }));
  return targets.length > 0 ? { gesture, before, after, targets } : null;
}

// Ledger Tools' records, in the shape the review reads.
function agentTodoCountedTasks(text, records) {
  const lines = agentTodoLines(text);
  return records.map((record) => ({
    line: record.line,
    blockId: record.blockId || null,
    text: lines[record.line - 1] || "",
    armed: record.armed === true,
    count: record.items.length,
    items: record.items.map((item) => ({
      kind: item.kind,
      header: item.header,
      // Fields on a task's own line are metadata, wherever they sit.
      body: item.kind === "title" ? agentTodoWithoutFields(item.body) : item.body,
      excerpt: item.excerpt,
    })),
  }));
}

// Without a count: every task, with the lines of its own block that hold the
// word. Those lines may be prose, so the result is "possible", never a number.
function agentTodoPossibleTasks(text) {
  const lines = agentTodoLines(text);
  const { tasks } = taskMarkdownIndex(lines);
  return Array.from(tasks, ([index, task]) => {
    const items = [];
    for (let at = index; at <= task.lastIndex; at += 1) {
      const nested = at > index ? tasks.get(at) : null;
      if (nested) {
        at = nested.lastIndex;
        continue;
      }
      if (!AGENT_TODO_POSSIBLE_RE.test(lines[at])) continue;
      const body = at === index ? agentTodoTaskTitle(lines[at]) : lines[at].trim();
      items.push({
        kind: "possible", header: "", body,
        excerpt: agentTodoClip(body, AGENT_TODO_MAX_EXCERPT),
      });
    }
    return {
      line: index + 1,
      blockId: taskReqTrailingBlockId(lines[index]) || null,
      text: lines[index],
      armed: !["x", "X", "-"].includes(task.statusSymbol) && agentTodoLineHasTag(lines[index]),
      count: items.length ? null : 0,
      items,
    };
  });
}

// Reads each note version once. `scan` is `api.taskTodos.scan`, or null when
// Ledger Tools is missing; a scan that fails answers like a missing one.
function agentTodoReader(scan) {
  const seen = new Map();
  return (text) => {
    if (typeof text !== "string") return [];
    if (seen.has(text)) return seen.get(text);
    let records = null;
    try {
      records = typeof scan === "function" ? scan(text) : null;
    } catch (_error) {
      records = null;
    }
    const tasks = Array.isArray(records)
      ? agentTodoCountedTasks(text, records)
      : agentTodoPossibleTasks(text);
    // A long-lived reader holds only the versions one gesture compares.
    if (seen.size >= 16) seen.delete(seen.keys().next().value);
    seen.set(text, tasks);
    return tasks;
  };
}

function agentTodoTaskAt(read, notes, at) {
  if (!at || !notes) return null;
  return read(notes[at.path]).find((task) => task.line === at.line) || null;
}

// What an approval calls this task. Block IDs and titles are note-local and
// can repeat, so an occurrence tells equal ones apart. Line numbers, stamps
// and rolled fields are left out.
function agentTodoIdentity(read, notes, target, before) {
  if (typeof target.source === "string" && target.source) return ["source", target.source];
  if (!before) return ["new"];
  const keyOf = (task) => (task.blockId ? `^${task.blockId}` : agentTodoTaskTitle(task.text));
  const key = keyOf(before);
  const occurrence = read(notes[target.before.path])
    .filter((task) => task.line < before.line && keyOf(task) === key).length;
  return ["task", target.before.path, key, occurrence];
}

// Every task the write newly arms, and what an approval of it covers.
// `evidence` maps each destination note to the canonical text of its rows,
// zero-count tasks included, so one note can be rechecked on its own.
function agentTodoReview(request, read) {
  const source = request && typeof request === "object" ? request : {};
  const gesture = agentTodoGesture(source.gesture);
  const armed = [];
  for (const target of Array.isArray(source.targets) ? source.targets : []) {
    if (!target || !target.after) continue;
    const after = agentTodoTaskAt(read, source.after, target.after);
    if (!after || !after.armed) continue;
    const before = agentTodoTaskAt(read, source.before, target.before);
    if (before && before.armed) continue;
    armed.push({
      path: target.after.path,
      line: after.line,
      blockId: after.blockId,
      title: agentTodoTaskTitle(after.text),
      count: after.count,
      items: after.items,
      identity: agentTodoIdentity(read, source.before, target, before),
    });
  }
  armed.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line);
  const rows = new Map();
  for (const task of armed) {
    if (!rows.has(task.path)) rows.set(task.path, []);
    rows.get(task.path).push([
      gesture, task.identity, task.title,
      task.items.map((item) => [item.kind, item.header, item.body]),
    ]);
  }
  const asked = armed.filter((task) => task.count !== 0);
  const possible = asked.some((task) => task.count === null);
  return Object.freeze({
    gesture,
    ask: asked.length > 0,
    possible,
    total: possible ? null : asked.reduce((sum, task) => sum + task.count, 0),
    armedCount: armed.length,
    copy: agentTodoCardCopy({ gesture, armedCount: armed.length, tasks: asked }),
    tasks: Object.freeze(asked.map((task) => Object.freeze({
      path: task.path,
      line: task.line,
      blockId: task.blockId,
      title: task.title,
      count: task.count,
      excerpts: Object.freeze(task.items.map((item) =>
        Object.freeze({ header: item.header, text: item.excerpt }))),
    }))),
    evidence: new Map(Array.from(rows, ([path, list]) => [path, JSON.stringify(list)])),
  });
}

// Whether an approval still covers a write, note by note. A new, changed or
// removed marker, another task, or a note nobody reviewed all say no. A gesture
// that writes its tasks one at a time checks a `partial` set: every task has to
// be one of the approved ones, and the others may still be waiting or done.
function agentTodoEvidenceHolds(approved, current, partial = false) {
  for (const [path, rows] of current) {
    if (approved.get(path) === rows) continue;
    if (!partial) return false;
    const covered = new Set(JSON.parse(approved.get(path) || "[]").map((row) => JSON.stringify(row)));
    if (!JSON.parse(rows).every((row) => covered.has(JSON.stringify(row)))) return false;
  }
  return true;
}

// bob's own `agent_todo` object, in the shape the card draws. The words are
// bob's; only the button labels come from the gesture. Null without a usable
// report.
function agentTodoReviewFromReport(report, gesture) {
  if (!report || typeof report !== "object" || typeof report.digest !== "string" ||
      !report.digest || typeof report.title !== "string" || !report.title) return null;
  const spec = AGENT_TODO_GESTURES[agentTodoGesture(gesture)];
  const text = (value) => (typeof value === "string" ? value : "");
  return Object.freeze({
    gesture: agentTodoGesture(gesture),
    ask: true,
    possible: false,
    total: Number(report.total) || 0,
    armedCount: Number(report.armed_count) || 0,
    digest: report.digest,
    copy: Object.freeze({
      title: report.title,
      subtitle: text(report.subtitle),
      consequence: text(report.consequence),
      keep: spec.keep,
      confirm: spec.confirm,
    }),
    tasks: Object.freeze((Array.isArray(report.tasks) ? report.tasks : [])
      .filter((task) => task && typeof task === "object")
      .map((task) => Object.freeze({
        path: text(task.path),
        line: Number(task.line) || null,
        blockId: text(task.block_id) || null,
        title: text(task.title),
        count: Number(task.count) || 0,
        excerpts: Object.freeze((Array.isArray(task.excerpts) ? task.excerpts : []).map((line) => {
          const header = (AGENT_TODO_HEADER_RE.exec(text(line)) || [""])[0];
          return Object.freeze({ header, text: text(line).slice(header.length).trim() });
        })),
      }))),
    evidence: new Map(),
  });
}

// One clause for a footer or banner that shows the count before anyone asks.
function agentTodoSummary(review) {
  if (!review || !review.ask) return "";
  if (review.armedCount > 1) return `⚠ ${review.copy.subtitle}`;
  return review.possible
    ? "⚠ This task may have TODOs"
    : `⚠ ${agentTodoCountLabel(review.total)} in this task`;
}
