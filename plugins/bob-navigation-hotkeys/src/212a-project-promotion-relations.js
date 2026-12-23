// Forward twin of splitProjectLifecycleChildren: classify the source task's
// managed-link direct children before promotion seeds the new note. Generated
// mirrors and a legacy Sub-projects row are dropped; authored LINKS and frozen
// MOVED records are carried with their subtrees.

function splitProjectPromotionManagedLinks(parentLine, childLines) {
  const children = Array.isArray(childLines) ? childLines.map(String) : [];
  const synthetic = [String(parentLine || ""), ...children];
  const direct = [];
  for (let index = 1; index < synthetic.length; index += 1) {
    if (findNearestParentListItem(synthetic, index) === 0) {
      direct.push(index);
    }
  }

  const skipped = new Set();
  const carried = [];
  for (let at = 0; at < direct.length; at += 1) {
    const start = direct[at];
    const end = at + 1 < direct.length ? direct[at + 1] : synthetic.length;
    const kind = taskBlockClassifyChild(synthetic[start], null);
    if (!kind || kind.type !== "managed-link") {
      continue;
    }
    for (let index = start; index < end; index += 1) skipped.add(index);
    if (kind.link === "links" || kind.link === "moved") {
      carried.push(
        Object.freeze({
          kind: kind.link,
          lines: Object.freeze(synthetic.slice(start, end).map(String)),
        }),
      );
    }
  }

  const seedChildLines = [];
  for (let index = 1; index < synthetic.length; index += 1) {
    if (!skipped.has(index)) seedChildLines.push(synthetic[index]);
  }
  return Object.freeze({
    seedChildLines: Object.freeze(seedChildLines),
    carried: Object.freeze(carried),
  });
}

// `task_answer::answer_as_note` for the bullet's own line: a promoted
// question's answer becomes a `## Notes` bullet. The marker goes; the stamp,
// the text and the record link stay. Any other line comes back unchanged, and
// so does an answer whose text would not read as a note by itself: an empty
// one, a checkbox, a drawer title, or a managed row.
function projectPromotionAnswerAsNote(line) {
  const source = String(line == null ? "" : line);
  const marker = taskAnswerMarkerRange(source);
  if (!marker) return source;
  const text = source.slice(marker.to);
  const note = `${source.slice(0, marker.from)}${text}`;
  const checkbox = /^\[.\]/u.test(text);
  return text.trim() === "" || checkbox || taskBlockClassifyChild(note, null).type !== "authored"
    ? source
    : note;
}

function rebaseProjectPromotionManagedLinkLines(carried, options = {}) {
  const groups = Array.isArray(carried) ? carried : [];
  const rebased = [];
  for (const group of groups) {
    const lines = group && Array.isArray(group.lines) ? group.lines.map(String) : [];
    if (lines.length === 0) {
      continue;
    }
    const markerIndent = getBulletIndent(lines[0]);
    for (const line of lines) {
      const rewritten = rewriteProjectDependencyLineForDestination(line, options);
      rebased.push(normalizeProjectManagedLogLine(rewritten, markerIndent));
    }
  }
  return Object.freeze(rebased);
}

// Insert carried LINKS / MOVED lines directly under `^prj`. Callers that have
// already inserted managed logs still land these first: inserting at
// lifecycleIndex+1 puts them before any existing children. planDependencyEdit
// later inserts Depends-On as the first child.
function insertProjectManagedLinkLines(content, managedLinkLines) {
  const text = String(content || "");
  const linkLines = Array.isArray(managedLinkLines)
    ? managedLinkLines.map((line) =>
        String(line === null || line === undefined ? "" : line),
      )
    : [];
  if (linkLines.length === 0) {
    return Object.freeze({ content: text, inserted: false });
  }

  const { lines, lineEnding } = splitMarkdownContent(text);
  const lifecycleIndex = findProjectLifecycleTaskIndex(lines);
  if (lifecycleIndex === -1) {
    return Object.freeze({ content: text, inserted: false });
  }

  return Object.freeze({
    content: lines
      .slice(0, lifecycleIndex + 1)
      .concat(linkLines, lines.slice(lifecycleIndex + 1))
      .join(lineEnding),
    inserted: true,
  });
}
