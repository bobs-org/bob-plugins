// Pure o / O open-line planner (bob-cli-q4.2). Built on the RQ/RL twins;
// no Obsidian, no clock, no `this`. Headline `o` opens a req; `O` still
// opens a Ready task `{indent}- [ ] #task  [created::YYYY-MM-DD]` with the
// caret after `#task `. Given the gesture's witnessed minute on that day,
// the task is born as `{indent}- [ ] #task  [created_at:: M] [created::D]`
// (bob-cli-y6), so typed text lands left of both fields. Non-task lines
// keep getOpenLineBelowPrefix bytes.

const OPEN_LINE_GROUP_TITLES = Object.freeze([
  "Next & In Progress",
  "Blocked",
  "Done & Canceled",
]);
// Generated too, but people title their own sections with these words, so they
// count only somewhere below a Tasks heading, as in Bob.
const OPEN_LINE_LANE_TITLES = Object.freeze(["Review", "In Progress", "Next"]);
const OPEN_LINE_MANAGED_NOTICE = "Managed line · not a task";
const OPEN_LINE_PRJ_NO_TASKS_NOTICE = "No ## Tasks section — cannot open a task on ^prj";
const OPEN_LINE_TASKS_TITLE = "Tasks";

function openLineToday(today) {
  return typeof today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(today)
    ? today
    : formatLocalDate();
}

// A fixed template: `[created_at:: M] [created::D]` is canonical by
// construction, so it never routes through the resolver's `place` (which
// would collapse the two spaces the caret sits between).
function formatOpenLineTaskLine(indent, today, minute) {
  const date = openLineToday(today);
  const witnessed = taskInstantWitness(minute, date);
  const birth = witnessed ? `[created_at:: ${witnessed}] ` : "";
  return `${indent}- [ ] #task  ${birth}[created::${date}]`;
}

function openLineTaskCursorCh(indent) {
  return `${indent}- [ ] #task `.length;
}

function openLineReqLine(indent) {
  return `${indent}- [ ] `;
}

function openLineBulletLine(indent) {
  return `${indent}- `;
}

function openLineIsStatusGroupHeading(doc, lineIndex, fenced) {
  const heading = taskBlockAtxHeading(doc.texts[lineIndex]);
  if (!heading || heading.level < 3) return false;
  const title = taskReqTrim(heading.title);
  if (OPEN_LINE_GROUP_TITLES.includes(title)) return true;
  return OPEN_LINE_LANE_TITLES.includes(title) && openLineIsBelowTasks(doc, lineIndex, fenced);
}

// Whether a heading that contains the heading at `lineIndex` is titled Tasks.
function openLineIsBelowTasks(doc, lineIndex, fenced) {
  let { level } = taskBlockAtxHeading(doc.texts[lineIndex]);
  for (let index = lineIndex - 1; index >= 0 && level > 1; index -= 1) {
    if (fenced.has(index)) continue;
    const heading = taskBlockAtxHeading(doc.texts[index]);
    if (!heading || heading.level >= level) continue;
    if (taskReqTrim(heading.title).toLowerCase() === OPEN_LINE_TASKS_TITLE.toLowerCase()) return true;
    level = heading.level;
  }
  return false;
}

function openLineIsTasksHeading(line) {
  const heading = taskBlockAtxHeading(line);
  return Boolean(
    heading && heading.level === 2 && taskReqTrim(heading.title) === OPEN_LINE_TASKS_TITLE,
  );
}

function openLineFencedSet(doc) {
  return taskReqFencedLines(doc.texts, 0, doc.texts.length);
}

function openLineFrontmatterEnd(doc) {
  return taskReqFrontmatterEnd(doc.texts);
}

function openLineIsPlainContext(doc, lineIndex) {
  const frontmatterEnd = openLineFrontmatterEnd(doc);
  if (frontmatterEnd !== null && lineIndex <= frontmatterEnd) return true;
  if (openLineFencedSet(doc).has(lineIndex)) return true;
  const line = doc.texts[lineIndex] || "";
  if (taskBlockAtxHeading(line)) return true;
  if (doc.blank[lineIndex]) return true;
  return doc.bodies[lineIndex] === null;
}

function openLineSubtreeEnd(doc, lineIndex) {
  const indent = doc.indents[lineIndex];
  let end = lineIndex;
  for (let index = lineIndex + 1; index < doc.texts.length; index += 1) {
    if (doc.blank[index]) continue;
    if (doc.indents[index] > indent) {
      end = index;
      continue;
    }
    break;
  }
  return end;
}

function openLineTaskLastLine(doc, task) {
  return taskBlockLastLineIn(doc, task);
}

function openLineLineIndexAtOffset(doc, offset) {
  for (let index = 0; index <= doc.texts.length; index += 1) {
    if (taskBlockLineOffset(doc, index) >= offset) return index;
  }
  return doc.texts.length;
}

function openLineOwningTask(doc, tasks, lineIndex) {
  let owner = null;
  for (const task of tasks) {
    if (task.lineIndex > lineIndex) break;
    const last = openLineTaskLastLine(doc, task);
    if (lineIndex >= task.lineIndex && lineIndex <= last) owner = task;
  }
  return owner;
}

function openLineTaskAt(tasks, lineIndex) {
  return tasks.find((task) => task.lineIndex === lineIndex) || null;
}

function openLineParentTask(doc, tasks, task) {
  let parent = null;
  for (const candidate of tasks) {
    if (candidate.lineIndex >= task.lineIndex) break;
    const last = openLineTaskLastLine(doc, candidate);
    if (task.lineIndex <= last) parent = candidate;
  }
  return parent;
}

function openLineTasksSection(doc) {
  const fenced = openLineFencedSet(doc);
  let headingLine = null;
  for (let index = 0; index < doc.texts.length; index += 1) {
    if (fenced.has(index)) continue;
    if (openLineIsTasksHeading(doc.texts[index])) {
      headingLine = index;
      break;
    }
  }
  if (headingLine === null) return null;
  let endLine = doc.texts.length;
  const heading = taskBlockAtxHeading(doc.texts[headingLine]);
  const level = heading ? heading.level : 2;
  for (let index = headingLine + 1; index < doc.texts.length; index += 1) {
    if (fenced.has(index)) continue;
    const next = taskBlockAtxHeading(doc.texts[index]);
    if (next && next.level <= level) {
      endLine = index;
      break;
    }
  }
  let firstGroupLine = null;
  for (let index = headingLine + 1; index < endLine; index += 1) {
    if (fenced.has(index)) continue;
    if (openLineIsStatusGroupHeading(doc, index, fenced)) {
      firstGroupLine = index;
      break;
    }
  }
  return {
    headingLine,
    endLine,
    firstGroupLine,
    intakeEnd: firstGroupLine === null ? endLine : firstGroupLine,
  };
}

function openLineEnclosingGroup(doc, lineIndex) {
  const fenced = openLineFencedSet(doc);
  let groupLine = null;
  for (let index = lineIndex; index >= 0; index -= 1) {
    if (fenced.has(index)) continue;
    const heading = taskBlockAtxHeading(doc.texts[index]);
    if (!heading) continue;
    if (openLineIsStatusGroupHeading(doc, index, fenced)) {
      groupLine = index;
      break;
    }
    if (heading.level <= 2) break;
  }
  return groupLine;
}

function openLineChildCovering(block, lineIndex) {
  for (const child of block.children) {
    if (lineIndex >= child.lineIndex && lineIndex <= child.endIndex) return child;
  }
  return null;
}

function openLineIsReqLine(line, globalFilter) {
  return taskReqCheckboxMarkWithoutFilter(line, globalFilter) !== null;
}

function openLineManagedRefuse(contents, lineIndex) {
  const classified = openLineClassify(contents, lineIndex);
  if (!classified || classified.kind !== "managed") return null;
  return { mode: "refuse", message: OPEN_LINE_MANAGED_NOTICE };
}

function openLineClassify(contents, lineIndex) {
  const text = String(contents == null ? "" : contents);
  const doc = taskReqDocument(text);
  if (lineIndex < 0 || lineIndex >= doc.texts.length) return { kind: "plain", doc };
  if (openLineIsPlainContext(doc, lineIndex)) return { kind: "plain", doc };
  const tasks = taskReqNoteTasks(text);
  const headline = openLineTaskAt(tasks, lineIndex);
  if (headline) {
    if (taskBlockIsPrjParent(text, headline)) {
      return { kind: "prj", doc, task: headline, tasks };
    }
    if (openLineParentTask(doc, tasks, headline)) {
      return { kind: "nested-task", doc, task: headline, tasks };
    }
    if (openLineEnclosingGroup(doc, lineIndex) !== null) {
      return { kind: "grouped-task", doc, task: headline, tasks };
    }
    return { kind: "root-task", doc, task: headline, tasks };
  }
  const owner = openLineOwningTask(doc, tasks, lineIndex);
  if (owner) {
    const block = taskBlockRead(text, owner);
    const covering = openLineChildCovering(block, lineIndex);
    if (
      covering &&
      ((covering.lineIndex === lineIndex &&
        (covering.kind.type === "answer" || covering.kind.type === "warning")) ||
        covering.zone === "cancel-log" ||
        covering.zone === "managed-links" ||
        covering.zone === "logs")
    ) {
      return { kind: "managed", doc, task: owner, tasks, child: covering };
    }
    const line = doc.texts[lineIndex];
    if (openLineIsReqLine(line, TASK_BLOCK_DEFAULT_FILTER)) {
      return { kind: "req", doc, task: owner, tasks };
    }
    if (covering && covering.zone === "drawers" && covering.lineIndex === lineIndex) {
      return { kind: "drawer", doc, task: owner, tasks, child: covering };
    }
    return { kind: "note", doc, task: owner, tasks, child: covering };
  }
  return { kind: "item", doc, tasks };
}

function openLineShiftOrigin(originLine, insertBeforeLine, insertedCount) {
  return insertBeforeLine <= originLine ? originLine + insertedCount : originLine;
}

function openLineInsertPlan(options) {
  const {
    originLine,
    insertBeforeLine,
    lines,
    cursorCh,
    recordJump,
    scaffoldKind,
    createdDrawer,
    notice,
    scaffoldDrawerLineIndex,
    scaffoldDrawerEmptyText,
    trailingNewline,
  } = options;
  const inserted = Array.isArray(lines) ? lines.filter((line) => line !== null) : [lines];
  const cursorLine = insertBeforeLine + (inserted.length - 1);
  return {
    kind: "insert",
    insertBeforeLine,
    lines: inserted,
    cursorLine,
    cursorCh,
    originLine: openLineShiftOrigin(originLine, insertBeforeLine, inserted.length),
    originCh: 0,
    recordJump: Boolean(recordJump),
    notice: notice || null,
    createdDrawer: Boolean(createdDrawer),
    trailingNewline: Boolean(trailingNewline),
    scaffold: {
      kind: scaffoldKind,
      lineIndex: cursorLine,
      emptyText: inserted[inserted.length - 1],
      drawerLineIndex: createdDrawer
        ? (Number.isInteger(scaffoldDrawerLineIndex) ? scaffoldDrawerLineIndex : insertBeforeLine)
        : null,
      drawerEmptyText: createdDrawer
        ? (typeof scaffoldDrawerEmptyText === "string" ? scaffoldDrawerEmptyText : inserted[0])
        : null,
    },
  };
}

function openLineLegacyPlan(doc, originLine, direction) {
  const lineText = doc.texts[originLine] || "";
  const prefix = getOpenLineBelowPrefix(lineText);
  if (direction === "above") {
    return openLineInsertPlan({
      originLine,
      insertBeforeLine: originLine,
      lines: [prefix],
      cursorCh: prefix.length,
      scaffoldKind: "legacy",
    });
  }
  return openLineInsertPlan({
    originLine,
    insertBeforeLine: originLine + 1,
    lines: [prefix],
    cursorCh: prefix.length,
    scaffoldKind: "legacy",
  });
}

function openLineAfterSubtreePlan(doc, originLine, direction, lineText, cursorCh, scaffoldKind) {
  if (direction === "above") {
    return openLineInsertPlan({
      originLine,
      insertBeforeLine: originLine,
      lines: [lineText],
      cursorCh,
      scaffoldKind,
    });
  }
  return openLineInsertPlan({
    originLine,
    insertBeforeLine: openLineSubtreeEnd(doc, originLine) + 1,
    lines: [lineText],
    cursorCh,
    scaffoldKind,
  });
}

function openLineNewTaskPlan(originLine, insertBeforeLine, indent, today, recordJump, minute) {
  const line = formatOpenLineTaskLine(indent, today, minute);
  return openLineInsertPlan({
    originLine,
    insertBeforeLine,
    lines: [line],
    cursorCh: openLineTaskCursorCh(indent),
    recordJump,
    scaffoldKind: "task",
  });
}

function openLineNoteSlotPlan(contents, originLine, task) {
  const text = String(contents == null ? "" : contents);
  let working = text;
  let workingTask = task;
  let createdDrawer = false;
  let home = taskBlockNoteHome(working, workingTask);
  if (home.home === "loose") {
    const drawer = taskBlockNotesDrawer(working, workingTask);
    if (drawer) home = { home: "notes", drawer };
  }
  if (home.home === "new-notes") {
    const ensured = taskBlockEnsureNotesDrawer(working, workingTask);
    if (!ensured) {
      return { kind: "refuse", notice: OPEN_LINE_MANAGED_NOTICE };
    }
    working = ensured.updated;
    createdDrawer = Boolean(ensured.created);
    const shifted = task.lineIndex;
    workingTask = taskBlockFindTask(working, shifted) || Object.assign({}, task, {
      blockEnd: task.blockEnd + (working.length - text.length),
    });
    home = taskBlockNoteHome(working, workingTask);
  }
  const doc = taskReqDocument(working);
  let insertBeforeLine;
  let indent;
  if (home.home === "notes" && home.drawer) {
    if (taskBlockIsPrjParent(working, workingTask)) {
      const insertion = taskBlockH2InsertPosition(working, home.drawer);
      indent = "";
      insertBeforeLine = openLineLineIndexAtOffset(doc, insertion.offset);
    } else {
      const insertion = taskBlockDrawerInsertion(working, home.drawer);
      indent = insertion.indentation;
      insertBeforeLine = openLineLineIndexAtOffset(doc, insertion.offset);
    }
  } else if (home.home === "loose" && home.slot) {
    insertBeforeLine = home.slot.lineIndex;
    indent = home.slot.indent;
  } else {
    const slot = taskBlockInsertionSlot(working, workingTask, "authored");
    insertBeforeLine = slot.lineIndex;
    indent = slot.indent;
  }
  const noteLine = openLineBulletLine(indent);
  if (createdDrawer) {
    if (taskBlockIsPrjParent(working, workingTask) && home.drawer) {
      // The shared helper added a project H2 section at the end of `working`.
      // Insert its header and note as one scaffold in the original note,
      // keeping trailing blank lines and the final newline intact.
      const originalDoc = taskReqDocument(text);
      const sectionLine = home.drawer.lineIndex;
      const insertBeforeLine = Math.min(sectionLine, originalDoc.texts.length);
      const leadingBlanks = Math.max(0, sectionLine - originalDoc.texts.length);
      const lines = [
        ...Array(leadingBlanks).fill(""),
        doc.texts[sectionLine],
        noteLine,
      ];
      const appendsAtEnd = insertBeforeLine >= originalDoc.texts.length;
      const plan = openLineInsertPlan({
        originLine,
        insertBeforeLine,
        lines,
        cursorCh: noteLine.length,
        scaffoldKind: "note",
        createdDrawer: true,
        scaffoldDrawerLineIndex: insertBeforeLine + leadingBlanks,
        scaffoldDrawerEmptyText: doc.texts[sectionLine],
        trailingNewline: appendsAtEnd,
      });
      plan.scaffold.originalText = text;
      plan.scaffold.expectedEmptyText = applyOpenLinePlanToLines(
        originalDoc.texts,
        plan,
      ).join(taskBlockDocumentLineEnding(text));
      return plan;
    }
    const drawerDoc = taskReqDocument(working);
    const drawers = taskBlockDrawers(working, workingTask);
    const notes = drawers.find((entry) => entry.key === TASK_BLOCK_NOTES_KEY);
    if (notes) {
      // The header is already in `working`; inserting it again would duplicate
      // it. Rebuild from the original text instead, emitting header + note.
      const originalDoc = taskReqDocument(text);
      const headerOffset = taskBlockDrawerHeaderOffset(text, task, true);
      let headerLine = originalDoc.texts.length;
      for (let index = 0; index <= originalDoc.texts.length; index += 1) {
        if (taskBlockLineOffset(originalDoc, index) >= headerOffset) {
          headerLine = index;
          break;
        }
      }
      return openLineInsertPlan({
        originLine,
        insertBeforeLine: headerLine,
        lines: [drawerDoc.texts[notes.lineIndex], noteLine],
        cursorCh: noteLine.length,
        scaffoldKind: "note",
        createdDrawer: true,
      });
    }
  }
  return openLineInsertPlan({
    originLine,
    insertBeforeLine,
    lines: [noteLine],
    cursorCh: noteLine.length,
    scaffoldKind: "note",
    createdDrawer,
  });
}

function openLineHeadlineReqPlan(contents, originLine, task) {
  const text = String(contents == null ? "" : contents);
  const doc = taskReqDocument(text);
  const preimage = doc.texts[task.lineIndex];
  const result = taskReqInsert(text, { lineIndex: task.lineIndex, preimage }, ["- [ ] "]);
  if (!result || result.ok !== true) {
    return { kind: "refuse", notice: (result && result.message) || OPEN_LINE_MANAGED_NOTICE };
  }
  const updatedDoc = taskReqDocument(result.updated);
  const reqText = updatedDoc.texts[result.firstLine] || openLineReqLine(
    taskBlockChildIndentIn(doc, task),
  );
  const cursorCh = reqText.length;
  if ((result.scooped || 0) > 0) {
    return {
      kind: "replace",
      updated: result.updated,
      insertBeforeLine: result.firstLine,
      lines: [reqText],
      cursorLine: result.firstLine,
      cursorCh,
      originLine,
      originCh: 0,
      recordJump: false,
      notice: cyclerReqToggleFirstReqNotice(result.scooped),
      createdDrawer: Boolean(result.notesCreated),
      trailingNewline: false,
      scaffold: {
        kind: "req",
        lineIndex: result.firstLine,
        emptyText: reqText,
        originalText: text,
        expectedEmptyText: result.updated,
      },
    };
  }
  return openLineInsertPlan({
    originLine,
    insertBeforeLine: result.firstLine,
    lines: [reqText],
    cursorCh,
    recordJump: false,
    scaffoldKind: "req",
  });
}

function planOpenLine(contents, lineIndex, direction, today, minute) {
  const text = String(contents == null ? "" : contents);
  const dir = direction === "above" ? "above" : "below";
  const date = openLineToday(today);
  const classified = openLineClassify(text, lineIndex);
  const originLine = lineIndex;
  switch (classified.kind) {
    case "plain":
      return openLineLegacyPlan(classified.doc, originLine, dir);
    case "prj": {
      const section = openLineTasksSection(classified.doc);
      if (!section) {
        return { kind: "refuse", notice: OPEN_LINE_PRJ_NO_TASKS_NOTICE };
      }
      return openLineNewTaskPlan(originLine, section.intakeEnd, "", date, true, minute);
    }
    case "grouped-task": {
      if (dir === "below") {
        return openLineHeadlineReqPlan(text, originLine, classified.task);
      }
      const section = openLineTasksSection(classified.doc);
      const groupLine = openLineEnclosingGroup(classified.doc, originLine);
      const insertBefore = section
        ? section.intakeEnd
        : groupLine !== null
          ? groupLine
          : classified.task.lineIndex;
      return openLineNewTaskPlan(
        originLine,
        insertBefore,
        classified.task.indentation,
        date,
        true,
        minute,
      );
    }
    case "root-task": {
      if (dir === "above") {
        return openLineNewTaskPlan(
          originLine,
          originLine,
          classified.task.indentation,
          date,
          false,
          minute,
        );
      }
      return openLineHeadlineReqPlan(text, originLine, classified.task);
    }
    case "nested-task": {
      const indent = classified.task.indentation;
      const line = formatOpenLineTaskLine(indent, date, minute);
      if (dir === "above") {
        return openLineInsertPlan({
          originLine,
          insertBeforeLine: originLine,
          lines: [line],
          cursorCh: openLineTaskCursorCh(indent),
          scaffoldKind: "task",
        });
      }
      return openLineHeadlineReqPlan(text, originLine, classified.task);
    }
    case "req": {
      const indent = taskReqLeadingWhitespace(classified.doc.texts[originLine] || "");
      const line = openLineReqLine(indent);
      return openLineAfterSubtreePlan(
        classified.doc,
        originLine,
        dir,
        line,
        line.length,
        "req",
      );
    }
    case "drawer":
    case "note": {
      const indent = taskReqLeadingWhitespace(classified.doc.texts[originLine] || "");
      const line = openLineBulletLine(indent);
      return openLineAfterSubtreePlan(
        classified.doc,
        originLine,
        dir,
        line,
        line.length,
        "note",
      );
    }
    case "managed":
      return openLineNoteSlotPlan(text, originLine, classified.task);
    case "item": {
      const lineText = classified.doc.texts[originLine] || "";
      const prefix = getOpenLineBelowPrefix(lineText);
      return openLineAfterSubtreePlan(
        classified.doc,
        originLine,
        dir,
        prefix,
        prefix.length,
        openLineIsProjectSectionBullet(text, classified, originLine) ? "note" : "legacy",
      );
    }
    default:
      return openLineLegacyPlan(classified.doc, originLine, dir);
  }
}

// `taskReqDocument` has no line for the final ending, so rejoining its texts
// must put the original one back.
function openLineJoin(contents, lines) {
  const text = String(contents == null ? "" : contents);
  const joined = lines.join(taskBlockDocumentLineEnding(text));
  if (lines.length === 0) return joined;
  const finalEnding = text.match(/\r?\n$/);
  return finalEnding ? `${joined}${finalEnding[0]}` : joined;
}

function applyOpenLinePlanToLines(lines, plan) {
  if (plan && plan.kind === "replace") {
    const updated = String(plan.updated == null ? "" : plan.updated);
    const ending = updated.includes("\r\n") ? "\r\n" : "\n";
    const texts = updated.split(ending);
    if (texts.length && texts[texts.length - 1] === "") texts.pop();
    return texts;
  }
  if (!plan || plan.kind !== "insert") return lines.slice();
  const next = lines.slice();
  const insertAt = Math.max(0, Math.min(plan.insertBeforeLine, next.length));
  next.splice(insertAt, 0, ...plan.lines);
  if (plan.trailingNewline && insertAt + plan.lines.length >= lines.length) next.push("");
  return next;
}

function openLineScaffoldIsEmpty(lineText, emptyText) {
  return String(lineText || "") === String(emptyText || "");
}

function pruneOpenLineScaffold(contents, scaffold) {
  if (scaffold && scaffold.prune === false) return null;
  if (
    scaffold &&
    typeof scaffold.expectedEmptyText === "string" &&
    String(contents) === scaffold.expectedEmptyText
  ) {
    return scaffold.originalText;
  }
  if (!scaffold || typeof scaffold.lineIndex !== "number") return null;
  const doc = taskReqDocument(contents);
  const lineIndex = scaffold.lineIndex;
  if (lineIndex < 0 || lineIndex >= doc.texts.length) return null;
  if (!openLineScaffoldIsEmpty(doc.texts[lineIndex], scaffold.emptyText)) return null;
  const next = doc.texts.slice();
  next.splice(lineIndex, 1);
  let drawerIndex = scaffold.drawerLineIndex;
  if (typeof drawerIndex === "number" && drawerIndex >= 0) {
    if (lineIndex < drawerIndex) drawerIndex -= 1;
    if (
      drawerIndex < next.length &&
      openLineScaffoldIsEmpty(next[drawerIndex], scaffold.drawerEmptyText)
    ) {
      const indent = taskReqIndentLength(next[drawerIndex]);
      const nextLine = next[drawerIndex + 1];
      const hasChild =
        nextLine !== undefined &&
        !taskReqIsBlank(nextLine) &&
        taskReqIndentLength(nextLine) > indent;
      if (!hasChild) next.splice(drawerIndex, 1);
    }
  }
  return openLineJoin(contents, next);
}

function openLineSplitLines(text) {
  return String(text == null ? "" : text).split(/\r?\n/);
}

function openLineTextHunk(before, after) {
  const beforeText = String(before == null ? "" : before);
  const afterText = String(after == null ? "" : after);
  if (beforeText === afterText) return null;
  const oldAll = openLineSplitLines(beforeText);
  const newAll = openLineSplitLines(afterText);
  const oldCount = oldAll.length;
  const newCount = newAll.length;
  const shared = Math.min(oldCount, newCount);
  let prefix = 0;
  while (prefix < shared && oldAll[prefix] === newAll[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < shared - prefix &&
    oldAll[oldCount - 1 - suffix] === newAll[newCount - 1 - suffix]
  ) {
    suffix += 1;
  }
  const fromLine = prefix;
  const oldEndLine = oldCount - suffix;
  const newEndLine = newCount - suffix;
  if (fromLine === oldEndLine && fromLine === newEndLine) return null;
  return {
    fromLine,
    oldEndLine,
    newEndLine,
    oldLines: oldAll.slice(fromLine, oldEndLine),
    newLines: newAll.slice(fromLine, newEndLine),
    lineEnding: taskBlockDocumentLineEnding(beforeText),
  };
}

function openLineHunkReplacement(before, after) {
  const hunk = openLineTextHunk(before, after);
  if (!hunk) return null;
  const beforeLines = openLineSplitLines(before);
  const { fromLine, oldEndLine, newEndLine, newLines, lineEnding } = hunk;
  const text = newLines.join(lineEnding);
  const endOfLine = (line) => ({
    line,
    ch: String(beforeLines[line] || "").length,
  });
  if (fromLine < oldEndLine && fromLine < newEndLine) {
    return {
      text,
      from: { line: fromLine, ch: 0 },
      to: endOfLine(oldEndLine - 1),
    };
  }
  if (fromLine < newEndLine) {
    if (fromLine > 0) {
      return {
        text: `${lineEnding}${text}`,
        from: endOfLine(fromLine - 1),
        to: endOfLine(fromLine - 1),
      };
    }
    return {
      text: `${text}${lineEnding}`,
      from: { line: 0, ch: 0 },
      to: { line: 0, ch: 0 },
    };
  }
  if (fromLine < oldEndLine) {
    if (oldEndLine < beforeLines.length) {
      return {
        text: "",
        from: { line: fromLine, ch: 0 },
        to: { line: oldEndLine, ch: 0 },
      };
    }
    if (fromLine > 0) {
      return {
        text: "",
        from: endOfLine(fromLine - 1),
        to: endOfLine(oldEndLine - 1),
      };
    }
    return {
      text: "",
      from: { line: 0, ch: 0 },
      to: endOfLine(oldEndLine - 1),
    };
  }
  return null;
}

function openLineClampCursor(after, position) {
  const lines = openLineSplitLines(after);
  const last = Math.max(lines.length - 1, 0);
  const line = Math.max(0, Math.min(Number(position && position.line) || 0, last));
  const ch = Math.max(
    0,
    Math.min(Number(position && position.ch) || 0, String(lines[line] || "").length),
  );
  return { line, ch };
}

function openLinePrunedCursor(before, after, cursor, origin) {
  const hunk = openLineTextHunk(before, after);
  if (!hunk) return openLineClampCursor(after, cursor || { line: 0, ch: 0 });
  const line = cursor && typeof cursor.line === "number" ? cursor.line : 0;
  const ch = cursor && typeof cursor.ch === "number" ? cursor.ch : 0;
  if (line < hunk.fromLine) return openLineClampCursor(after, { line, ch });
  if (line >= hunk.oldEndLine) {
    return openLineClampCursor(after, {
      line: line + (hunk.newEndLine - hunk.oldEndLine),
      ch,
    });
  }
  if (origin && typeof origin.line === "number") {
    return openLineClampCursor(after, origin);
  }
  const afterLines = openLineSplitLines(after);
  const last = Math.max(afterLines.length - 1, 0);
  return { line: Math.min(hunk.fromLine, last), ch: 0 };
}

const OPEN_LINE_NOTE_STAMP_GMAIL_URL_RE = /^https?:\/\/mail\.google\.com\/\S+$/i;

function openLineCaptureNoteStampSurroundings(contents, lineIndex) {
  const doc = taskReqDocument(contents);
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= doc.texts.length) {
    return null;
  }
  return {
    prefix: doc.texts.slice(0, lineIndex),
    suffix: doc.texts.slice(lineIndex + 1),
    indent: taskReqLeadingWhitespace(doc.texts[lineIndex] || ""),
  };
}

// A cursor in the words stays on its character; one inside a replaced
// date-colon lead lands at the start of the words.
function openLineNoteStampCursorCh(change, ch) {
  const at = Math.max(0, Math.floor(Number(ch) || 0));
  if (at < change.from) return at;
  return change.from + change.insert.length + Math.max(0, at - change.to);
}

// True for an unindented list item that is a `^prj` task's note: the note
// owns a `^prj` task and the item sits under a `##` section that is not
// structural (`## Tasks`, `## Pomodoros`, ...).
function openLineInProjectSection(contents, classified, lineIndex) {
  if (!classified || classified.kind !== "item") return false;
  const { doc, tasks } = classified;
  if (doc.indents[lineIndex] !== 0) return false;
  if (!tasks.some((task) => taskBlockIsPrjParent(contents, task))) return false;
  const fenced = openLineFencedSet(doc);
  const frontmatterEnd = openLineFrontmatterEnd(doc);
  const firstLine = frontmatterEnd === null ? 0 : frontmatterEnd + 1;
  for (let index = lineIndex - 1; index >= firstLine; index -= 1) {
    if (fenced.has(index)) continue;
    const heading = taskBlockAtxHeading(doc.texts[index]);
    if (!heading || heading.level > 2) continue;
    const title = taskReqTrim(heading.title);
    return heading.level === 2 && title !== "" &&
      !drawer_is_structural_h2_key(taskReqDrawerKey(title));
  }
  return false;
}

function openLineIsProjectSectionBullet(contents, classified, lineIndex) {
  const line = classified.doc.texts[lineIndex] || "";
  return /^[-*+][ \t]/.test(line) && !TASK_CHECKBOX_MARKER_RE.test(line) &&
    openLineInProjectSection(contents, classified, lineIndex);
}

function openLineNoteStampLineEligible(contents, lineIndex, indent) {
  const doc = taskReqDocument(contents);
  if (lineIndex < 0 || lineIndex >= doc.texts.length) return false;
  const line = doc.texts[lineIndex] || "";
  if (taskReqLeadingWhitespace(line) !== indent) return false;
  if (typeof TASK_CHECKBOX_MARKER_RE !== "undefined" && TASK_CHECKBOX_MARKER_RE.test(line)) {
    return false;
  }
  const classified = openLineClassify(contents, lineIndex);
  if (
    classified.kind !== "note" &&
    !openLineInProjectSection(contents, classified, lineIndex)
  ) {
    return false;
  }
  const body = taskReqListItemBody(line);
  if (body === null || taskReqTrim(body) === "") return false;
  if (taskReqIsGmailWireBullet(line)) return false;
  if (OPEN_LINE_NOTE_STAMP_GMAIL_URL_RE.test(taskReqTrim(body))) return false;
  const lead = classifyNoteText(body);
  if (lead && lead.kind === "canonical") return false;
  const parentIndex = taskReqDocParent(doc, lineIndex);
  if (parentIndex !== null) {
    const parentKind = openLineClassify(contents, parentIndex).kind;
    if (parentKind === "note") return false;
    if (
      parentKind === "item" &&
      !(typeof TASK_CHECKBOX_MARKER_RE !== "undefined" &&
        TASK_CHECKBOX_MARKER_RE.test(doc.texts[parentIndex] || ""))
    ) {
      return false;
    }
  }
  return true;
}

// The line of the task a note line belongs to (the anatomy owner): the
// enclosing `#task`, also for a note under a requirement, or the `^prj`
// line for a note in a `^prj` note's section; null otherwise.
function openLineNoteOwnerLine(contents, lineIndex) {
  const classified = openLineClassify(contents, lineIndex);
  if (classified.kind === "note" && classified.task) return classified.task.lineIndex;
  if (!openLineInProjectSection(contents, classified, lineIndex)) return null;
  const prj = classified.tasks.find((task) => taskBlockIsPrjParent(contents, task));
  return prj ? prj.lineIndex : null;
}

// The owner's valid `created_at` minute through `resolveInstants` (the
// ledger-tools `taskInstants.resolve`), or null: no resolver means stamp.
function openLineNoteBirthMinute(contents, lineIndex, resolveInstants) {
  if (typeof resolveInstants !== "function") return null;
  const owner = openLineNoteOwnerLine(contents, lineIndex);
  if (owner === null) return null;
  try {
    const instants = resolveInstants(taskReqDocument(contents).texts[owner]);
    const minute = instants && instants.created ? instants.created.minute : null;
    return typeof minute === "string" ? minute : null;
  } catch (_error) {
    return null;
  }
}

// The edit that stamps one line, touching only its lead: `from`/`to` bound
// the typed date-colon text the stamp replaces, or an empty insertion point.
// A plain note in its task's birth minute gets none (bob-cli-y6 gate).
function openLineNoteStampChange(lineText, lineIndex, stamp, birthMinute = null) {
  const match = String(lineText || "").match(LIST_ITEM_MARKER_RE);
  if (!match) return null;
  const from = match[1].length;
  const body = match[2] || "";
  const stamped = stampTaskNoteText(body, stamp, null, birthMinute);
  if (stamped === body) return null;
  const lead = classifyNoteText(body);
  const words = lead && lead.kind === "date-colon" ? lead.body : body;
  return {
    line: lineIndex,
    from,
    to: from + body.length - words.length,
    insert: stamped.slice(0, stamped.length - words.length),
  };
}

function planOpenLineNoteStamp(contents, scaffold, stamp, options) {
  if (!scaffold || scaffold.kind !== "note" || scaffold.creationNote) return null;
  const surroundings = scaffold.surroundings;
  if (!surroundings || !Array.isArray(surroundings.prefix) || !Array.isArray(surroundings.suffix)) {
    return null;
  }
  const stampText = String(stamp == null ? "" : stamp);
  if (!parseNoteStampCalendar(stampText) || !parseNoteStampCalendar(stampText).time) {
    return null;
  }
  const doc = taskReqDocument(contents);
  const prefix = surroundings.prefix;
  const suffix = surroundings.suffix;
  if (doc.texts.length < prefix.length + suffix.length) return null;
  for (let index = 0; index < prefix.length; index += 1) {
    if (doc.texts[index] !== prefix[index]) return null;
  }
  const suffixStart = doc.texts.length - suffix.length;
  for (let index = 0; index < suffix.length; index += 1) {
    if (doc.texts[suffixStart + index] !== suffix[index]) return null;
  }
  const middleStart = prefix.length;
  const middleEnd = suffixStart;
  if (middleStart >= middleEnd) return null;
  const indent = surroundings.indent;
  const next = doc.texts.slice();
  const changes = [];
  const cursor = options && options.cursor ? options.cursor : { line: 0, ch: 0 };
  let cursorCh = cursor && typeof cursor.ch === "number" ? cursor.ch : 0;
  const cursorLine = cursor && typeof cursor.line === "number" ? cursor.line : 0;
  for (let index = middleStart; index < middleEnd; index += 1) {
    if (!openLineNoteStampLineEligible(contents, index, indent)) continue;
    const line = next[index];
    const birth = openLineNoteBirthMinute(contents, index, options && options.resolveInstants);
    const change = openLineNoteStampChange(line, index, stampText, birth);
    if (!change) continue;
    if (cursorLine === index) cursorCh = openLineNoteStampCursorCh(change, cursorCh);
    next[index] = `${line.slice(0, change.from)}${change.insert}${line.slice(change.to)}`;
    changes.push(change);
  }
  if (changes.length === 0) return null;
  const updated = openLineJoin(contents, next);
  const clamped = openLineClampCursor(updated, { line: cursorLine, ch: cursorCh });
  return {
    updated,
    changes,
    cursorLine: clamped.line,
    cursorCh: clamped.ch,
  };
}
