// Source-backed task drawer rows shared by Live Preview and Reading view.
// Header recognition stays in the copied drawer twin; this model adds only
// the owner and direct-note count needed by the display layer.

const TASK_DRAWER_DOC_MODELS = new WeakMap();

function taskDrawerFencedLines(contents, preparedSpans) {
  try {
    const spans = Array.isArray(preparedSpans)
      ? preparedSpans
      : drawer_line_spans(String(contents == null ? "" : contents));
    return taskMarkdownIndex(spans.map((span) => span.text), null).fenced;
  } catch (error) {
    return new Set();
  }
}

function taskDrawerOwnerState(line) {
  try {
    const item = taskReqListItem(line);
    const checkbox = item && taskReqParseCheckbox(item.body);
    if (!checkbox) return null;
    if (checkbox.mark === "x" || checkbox.mark === "X") return "done";
    if (checkbox.mark === "-") return "cancelled";
    return "open";
  } catch (error) {
    return null;
  }
}

function taskDrawerDirectNoteCount(contents, headerIndex, fenced, preparedSpans, preparedIndex) {
  try {
    const spans = Array.isArray(preparedSpans)
      ? preparedSpans
      : drawer_line_spans(String(contents == null ? "" : contents));
    const children = (preparedIndex || drawer_index(spans)).children.get(headerIndex) || [];
    let count = 0;
    for (const index of children) {
      if (fenced && fenced.has(index)) continue;
      const line = spans[index] && spans[index].text;
      const item = taskReqListItem(line);
      if (!item) continue;
      if (taskReqParseCheckbox(item.body) || drawer_is_task_line(line)) continue;
      if (drawer_is_managed_line(line, item.body)) continue;
      count += 1;
    }
    return count;
  } catch (error) {
    return 0;
  }
}

// A drawer travels to the next occurrence when its owner is a recurring
// task and the drawer is a named (non-Notes) drawer: the recipe moves,
// the record stays. Display-only; the planner owns the move. Never throws.
function taskDrawerOwnerIsRecurring(ownerText) {
  try {
    if (typeof recurrenceMarkCanonicalField === "function") {
      return recurrenceMarkCanonicalField(ownerText) !== null;
    }
  } catch (error) {
    // Fall through to the syntactic check.
  }
  try {
    return /[\[(]\s*repeat\s*::/i.test(String(ownerText || ""));
  } catch (error) {
    return false;
  }
}

function taskDrawerIsTraveling(row) {
  try {
    if (!row || typeof row !== "object") return false;
    if (String(row.key || "").toLowerCase() === "notes") return false;
    return taskDrawerOwnerIsRecurring(row.ownerText);
  } catch (error) {
    return false;
  }
}

function taskDrawerForest(contents) {
  try {
    const text = String(contents == null ? "" : contents).replace(/\r\n?/g, "\n");
    const spans = drawer_line_spans(text);
    const lines = spans.map((span) => span.text);
    const index = drawer_index(spans);
    const rows = [];
    for (let ownerIndex = 0; ownerIndex < lines.length; ownerIndex += 1) {
      if (!index.markdown.live[ownerIndex]) continue;
      const ownerText = lines[ownerIndex];
      if (!drawer_is_task_line(ownerText)) continue;
      const ownerName = typeof taskReqOwnerName === "function" ? taskReqOwnerName(ownerText) : "Task";
      const owner = {
        lineIndex: ownerIndex,
        line: ownerIndex + 1,
        ownerText,
        ownerName: ownerName || "Task",
        ownerState: taskDrawerOwnerState(ownerText) || "open",
      };
      for (const headerIndex of drawer_direct_child_indexes(text, owner, index)) {
        const childLine = lines[headerIndex];
        const childItem = drawer_list_item(childLine);
        if (!childItem || !drawer_body_title(childItem.body)) continue;
        const header = recognize_drawer_header(text, owner, headerIndex, index);
        if (!header) continue;
        const count = taskDrawerDirectNoteCount(text, headerIndex, index.markdown.fenced, spans, index);
        const probe = {
          ...header,
          ownerText,
        };
        rows.push({
          ...header,
          lineIndex: headerIndex,
          lineText: lines[headerIndex],
          ownerLineIndex: ownerIndex,
          ownerText,
          ownerName: owner.ownerName,
          ownerState: owner.ownerState,
          count,
          empty: count === 0,
          repeat: taskDrawerIsTraveling(probe),
        });
      }
    }
    return rows;
  } catch (error) {
    return [];
  }
}

function taskDrawerModelForDoc(doc) {
  try {
    if (!doc || (typeof doc !== "object" && typeof doc !== "function")) {
      return { rows: [], byLine: new Map() };
    }
    const cached = TASK_DRAWER_DOC_MODELS.get(doc);
    if (cached && cached.byLine) return cached;
    if (typeof editorDocumentIndex === "function") {
      const indexed = editorDocumentIndex(doc, "taskDrawerForest", (facts) => {
        const source = facts && typeof facts.text === "function" ? facts.text() : "";
        const rows = taskDrawerForest(source);
        return { rows, byLine: new Map(rows.map((row) => [row.lineIndex, row])) };
      });
      if (indexed && indexed.byLine) {
        TASK_DRAWER_DOC_MODELS.set(doc, indexed);
        return indexed;
      }
    }
    const source = typeof doc.toString === "function" ? doc.toString() : "";
    const rows = Array.isArray(cached) ? cached : taskDrawerForest(source);
    const model = { rows, byLine: new Map(rows.map((row) => [row.lineIndex, row])) };
    TASK_DRAWER_DOC_MODELS.set(doc, model);
    return model;
  } catch (error) {
    return { rows: [], byLine: new Map() };
  }
}

function taskDrawerForestForDoc(doc) {
  try {
    return taskDrawerModelForDoc(doc).rows;
  } catch (error) {
    return [];
  }
}

try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      taskDrawerOwnerState,
      taskDrawerDirectNoteCount,
      taskDrawerFencedLines,
      taskDrawerForest,
      taskDrawerForestForDoc,
      taskDrawerModelForDoc,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
