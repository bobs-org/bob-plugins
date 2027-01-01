// Task-split planner, part 2: owner resolution, candidate collection,
// selection, placement, and `planSplitBullets` / `listTaskSplitCandidates`.
// Companions `256-task-split-plan.js` (mint pipeline, line helpers,
// classifier); all fragments share one bundle scope.

function taskSplitError(code, message) {
  return { ok: false, code, message: String(message || "") };
}

function taskSplitSectionOwnerForBullet(lines, bulletLine) {
  const bullet = lines[bulletLine];
  if (!bullet) {
    return null;
  }
  if (
    taskSplitIndentOf(taskSplitStripEnding(bullet)) !== "" ||
    taskSplitListBody(bullet) === null
  ) {
    return null;
  }
  let headingLine = -1;
  for (let index = bulletLine - 1; index >= 0; index -= 1) {
    if (taskSplitHeading(lines[index]) !== null) {
      headingLine = index;
      break;
    }
  }
  if (headingLine === -1) {
    return null;
  }
  const title = taskSplitHeading(lines[headingLine]);
  let end = lines.length - 1;
  for (let index = headingLine + 1; index < lines.length; index += 1) {
    if (taskSplitHeading(lines[index]) !== null) {
      end = index - 1;
      break;
    }
  }
  return { kind: "section", line: headingLine, end, title, blockId: null };
}

function taskSplitResolveOwner(lines, stripped, fenced, ownerPath, request) {
  const selection = request.selection || {};
  if (selection.kind === "section") {
    const wanted = String(selection.title || "");
    let found = -1;
    for (let index = 0; index < lines.length; index += 1) {
      const heading = taskSplitHeading(lines[index]);
      if (heading !== null && heading.toLowerCase() === wanted.toLowerCase()) {
        found = index;
        break;
      }
    }
    if (found === -1) {
      return {
        owner: null,
        error: taskSplitError(
          "split_section_missing",
          `no ## ${wanted} section in ${ownerPath}`,
        ),
      };
    }
    let end = lines.length - 1;
    for (let index = found + 1; index < lines.length; index += 1) {
      if (taskSplitHeading(lines[index]) !== null) {
        end = index - 1;
        break;
      }
    }
    return {
      owner: { kind: "section", line: found, end, title: wanted, blockId: null },
      error: null,
    };
  }
  const requested = Math.max(0, (request.ownerLine || 1) - 1);
  // A requirement line names its root owner: the real task its req chain
  // hangs off (mirrors `plan::resolve_owner`).
  const reqOwner = taskSplitReqOwnerForLine(lines.join(""), requested);
  const line = reqOwner === null ? requested : reqOwner;
  const parsed = !fenced.has(line) ? taskSplitParseTaskLine(lines[line]) : null;
  if (parsed) {
    const blockId =
      taskSplitTrailingBlockId(taskSplitStripEnding(lines[line] || "")) ||
      taskSplitBlockIdBeforeInlineFields(lines[line] || "");
    return {
      owner: {
        kind: "task",
        line,
        end: taskSplitBlockEnd(stripped, line, parsed.indentation.length),
        title: taskSplitCleanDescription(parsed.body, blockId),
        blockId,
      },
      error: null,
    };
  }
  const text = lines[line] == null ? "" : taskSplitStripEnding(lines[line]).trim();
  if (text.startsWith("- [") && text.includes("#task")) {
    return {
      owner: null,
      error: taskSplitError(
        "split_already_task",
        "Already a task — split one of its notes or drawer entries instead",
      ),
    };
  }
  const sectionOwner = taskSplitSectionOwnerForBullet(lines, line);
  if (sectionOwner) {
    return { owner: sectionOwner, error: null };
  }
  return {
    owner: null,
    error: taskSplitError(
      "split_owner_missing",
      `no task owner at ${ownerPath}:${request.ownerLine || 1}`,
    ),
  };
}

function taskSplitCollectCandidates(lines, ownerLine, ownerEnd, kind) {
  const stripped = lines.map((line) => taskSplitStripEnding(line));
  const source = lines.join("");
  const knownTask = taskBlockFindTask(source, ownerLine);
  const drawerOwner = knownTask || {
    lineIndex: ownerLine,
    blockEnd: ownerEnd + 1 < lines.length
      ? lines.slice(0, ownerEnd + 1).join("").length
      : source.length,
  };
  const result = [];
  if (kind === "task") {
    const ownerIndent = taskSplitIndentOf(stripped[ownerLine] || "");
    // Requirement lines are never plain notes; each req is collected with
    // its whole branch below.
    const reqLines = new Set(
      taskSplitReqNodesFor(source, ownerLine, ownerEnd).map(
        (node) => node.lineIndex,
      ),
    );
    const last = Math.min(ownerEnd, stripped.length - 1);
    const drawerLines = new Set();
    for (let index = ownerLine + 1; index <= last; index += 1) {
      if (
        taskSplitListBody(lines[index]) === null ||
        taskSplitIndentOf(stripped[index]).length <= ownerIndent.length
      ) {
        continue;
      }
      const header = recognize_drawer_header(source, drawerOwner, index);
      if (!header) {
        continue;
      }
      const drawerIndent = taskSplitIndentOf(stripped[index]).length;
      for (let entry = index + 1; entry <= last; entry += 1) {
        if (
          stripped[entry].trim() !== "" &&
          taskSplitIndentOf(stripped[entry]).length <= drawerIndent
        ) {
          break;
        }
        if (
          taskSplitListBody(lines[entry]) !== null &&
          taskSplitIndentOf(stripped[entry]).length > drawerIndent &&
          taskSplitParentListLine(stripped, entry, ownerLine) === index
        ) {
          drawerLines.add(entry);
        }
      }
    }
    for (let index = ownerLine + 1; index <= last; index += 1) {
      const body = taskSplitListBody(lines[index]);
      if (body === null) {
        continue;
      }
      if (
        taskSplitIndentOf(stripped[index]).length <= ownerIndent.length ||
        reqLines.has(index)
      ) {
        continue;
      }
      const direct = taskSplitParentListLine(stripped, index, ownerLine);
      const isDirect = direct === ownerLine;
      if (!isDirect && !drawerLines.has(index)) {
        continue;
      }
      const drawerHeader = isDirect ? recognize_drawer_header(source, drawerOwner, index) : null;
      const classified = taskSplitClassifyChild(stripped[index], drawerHeader);
      // Only a direct child is the answer; it stays with its question.
      if (isDirect && taskAnswerIsLine(stripped[index])) {
        continue;
      }
      const drawerTitle =
        classified.kind === "drawer" ? classified.title : null;
      if (
        drawerTitle !== null ||
        classified.kind === "managed" ||
        classified.kind === "nested"
      ) {
        continue;
      }
      const parsed = taskSplitParseBullet(body);
      const title = taskSplitCleanTitle(parsed.title);
      const end = taskSplitListSubtreeEnd(stripped, index, ownerEnd);
      const childLines =
        end > index ? lines.slice(index + 1, Math.min(end, lines.length - 1) + 1) : [];
      if (
        body.trimStart().startsWith("(**)") ||
        body.trimStart().startsWith("(**")
      ) {
        continue;
      }
      const parentDrawer = isDirect
        ? null
        : taskSplitParentListLine(stripped, index, ownerLine) === null
          ? null
          : (() => {
              const parentLine = taskSplitParentListLine(stripped, index, ownerLine);
              const header = recognize_drawer_header(source, drawerOwner, parentLine);
              return header ? header.title : null;
            })();
      result.push({
        line: index,
        end,
        indent: taskSplitIndentOf(stripped[index]),
        rawBody: body,
        title,
        childLines,
        drawerTitle: parentDrawer,
        parent:
          direct === null || direct === undefined ? ownerLine : direct,
      });
    }
  } else {
    const last = Math.min(ownerEnd, stripped.length - 1);
    for (let index = ownerLine + 1; index <= last; index += 1) {
      const body = taskSplitListBody(lines[index]);
      if (body === null) {
        continue;
      }
      if (taskSplitIndentOf(stripped[index]) !== "") {
        continue;
      }
      const parsed = taskSplitParseBullet(body);
      const title = taskSplitCleanTitle(parsed.title);
      const end = taskSplitListSubtreeEnd(stripped, index, ownerEnd);
      const childLines =
        end > index ? lines.slice(index + 1, Math.min(end, lines.length - 1) + 1) : [];
      result.push({
        line: index,
        end,
        indent: "",
        rawBody: body,
        title,
        childLines,
        drawerTitle: null,
        parent: ownerLine,
      });
    }
  }
  if (kind === "task") {
    // Requirements at any depth, each with its whole branch, in document
    // order (mirrors `plan::collect_candidates`).
    for (const candidate of taskSplitCollectReqCandidates(
      source,
      ownerLine,
      ownerEnd,
    )) {
      result.push(candidate);
    }
    result.sort((left, right) => left.line - right.line);
  }
  return result;
}

function taskSplitChoosePlacement(ownerPath, lines, owner, inboxRoute) {
  if (owner.kind === "section") {
    return { kind: "tasks_section", path: ownerPath };
  }
  const taskLine = taskSplitStripEnding(lines[owner.line] || "");
  const parent = ownerPath.includes("/")
    ? ownerPath.slice(0, ownerPath.lastIndexOf("/"))
    : "";
  const dailyOwner =
    (ownerPath.includes("/") && parent.startsWith("20")) ||
    taskLine.includes("#gtd");
  if (dailyOwner) {
    const root = taskSplitInlineField(taskLine, "root");
    if (root) {
      return { kind: "root_note", path: taskSplitPathWithMd(root) };
    }
    return { kind: "inbox", path: taskSplitPathWithMd(inboxRoute) };
  }
  return { kind: "below_owner", path: ownerPath };
}

function taskSplitInsertAfterBlock(contents, end, generated) {
  if (!generated.length) {
    return String(contents || "");
  }
  const lines = taskSplitLines(contents);
  const position = Math.min(end + 1, lines.length);
  const insertion = generated.slice();
  if (position > 0 && !lines[position - 1].endsWith("\n")) {
    lines[position - 1] += "\n";
  }
  lines.splice(position, 0, ...insertion);
  return lines.join("");
}

function taskSplitInsertTasksSectionString(contents, generated) {
  const lines = taskSplitLines(contents);
  const headingLine = lines.findIndex(
    (line) =>
      taskSplitHeading(line) !== null &&
      taskSplitHeading(line).toLowerCase() === "tasks",
  );
  if (headingLine !== -1) {
    let end = lines.length;
    for (let index = headingLine + 1; index < lines.length; index += 1) {
      if (taskSplitHeading(lines[index]) !== null) {
        end = index;
        break;
      }
    }
    let at = end;
    while (at > headingLine + 1 && lines[at - 1].trim() === "") {
      at -= 1;
    }
    if (at > 0 && !lines[at - 1].endsWith("\n")) {
      lines[at - 1] += "\n";
    }
    lines.splice(at, 0, ...generated.map(String));
    return lines.join("");
  }
  if (
    lines.length > 0 &&
    lines[lines.length - 1].trim() !== "" &&
    !lines[lines.length - 1].endsWith("\n")
  ) {
    lines[lines.length - 1] += "\n";
  }
  if (lines.length > 0 && lines[lines.length - 1].trim() !== "") {
    lines.push("\n");
  }
  lines.push("## Tasks\n");
  for (const line of generated) {
    lines.push(String(line));
  }
  return lines.join("");
}

function taskSplitRebaseChildren(childLines, sourceIndent, destIndent) {
  return (childLines || []).map((raw) => {
    const line = String(raw || "");
    if (line.trim() === "") {
      return line;
    }
    const content = taskSplitStripEnding(line);
    const indent = taskSplitIndentOf(content);
    const rel = indent.startsWith(sourceIndent)
      ? indent.slice(sourceIndent.length)
      : "";
    const suffix = line.startsWith(indent) ? line.slice(indent.length) : line;
    return `${destIndent}${rel}${suffix}`;
  });
}

// The line of the row that ends in `^id`. An example in a fence is no row.
function taskSplitLocateLine(contents, id) {
  const lines = blockIdsLines(contents);
  const fenced = taskMarkdownIndex(lines, null).fenced;
  return lines.findIndex((line, index) => !fenced.has(index) && blockIdsTrailing(line) === id);
}

// A split task line, born with `[created_at:: M]` when the witnessed
// minute resolves there; titles are already field-free.
function taskSplitBornTaskLine(baseIndent, title, today, id, minute, api) {
  const dateOnly = `${baseIndent}- [ ] #task ${title} [created:: ${today}] ^${id}`;
  if (minute && api && typeof api.resolve === "function") {
    const born = `${baseIndent}- [ ] #task ${title} [created_at:: ${minute}] [created:: ${today}] ^${id}`;
    const resolved = api.resolve(born);
    if (resolved && resolved.created && resolved.created.minute === minute) {
      return `${born}\n`;
    }
  }
  return `${dateOnly}\n`;
}

// `files` holds the owner's note, the destination, and every note whose links
// must follow a moved row. `options.notePaths` lists the vault's notes when
// `files` does not, so a link by file name is only followed when one note has
// that name.
function planSplitBullets(files, request, options) {
  const sourceFiles = files && typeof files === "object" ? files : {};
  const ownerPath = String((request || {}).ownerPath || "");
  const source = Object.prototype.hasOwnProperty.call(sourceFiles, ownerPath)
    ? String(sourceFiles[ownerPath])
    : null;
  if (source === null) {
    return taskSplitError(
      "split_owner_missing",
      `${ownerPath} does not exist in the vault`,
    );
  }
  const settings = (request || {}).settings || {};
  const linkedFromLines = settings.linked_from_lines !== false;
  const linkedFromMentions = settings.linked_from_mentions !== false;
  const inboxRoute = settings.inbox_route || "inbox.md";
  const today = String((request || {}).today || "");
  const selection = (request || {}).selection || {};
  // The gesture's witnessed birth minute (bob-cli-y6): with `options.
  // taskInstants` (the ledger-tools resolver) it joins `created` on each new
  // task the resolver accepts; without either, bytes are unchanged.
  const birthMinute = taskInstantWitness((request || {}).minute, today);
  const instantsApi = options && options.taskInstants;

  const lines = taskSplitLines(source);
  const stripped = lines.map((line) => taskSplitStripEnding(line));
  const frontmatterEnd = taskSplitFrontmatterEnd(stripped);
  const fenced = taskSplitFencedLines(
    stripped,
    frontmatterEnd === -1 ? 0 : frontmatterEnd + 1,
  );
  const resolved = taskSplitResolveOwner(
    lines,
    stripped,
    fenced,
    ownerPath,
    request || {},
  );
  if (resolved.error) {
    return resolved.error;
  }
  const owner = resolved.owner;
  const candidates = taskSplitCollectCandidates(
    lines,
    owner.line,
    owner.end,
    owner.kind,
  );
  const picked = taskSplitSelectCandidates(
    candidates,
    lines,
    selection,
    owner,
    options,
  );
  if (picked.error) {
    return picked.error;
  }
  let selected = picked.selected.slice().sort((left, right) => left - right);
  selected = selected.filter(
    (value, index) => index === 0 || value !== selected[index - 1],
  );
  if (selected.length === 0) {
    return taskSplitError("split_no_selection", "no splittable bullets selected");
  }

  const placement = taskSplitChoosePlacement(ownerPath, lines, owner, inboxRoute);
  let destinationPath = placement.path;
  if (placement.kind !== "below_owner" && placement.kind !== "tasks_section") {
    if (!Object.prototype.hasOwnProperty.call(sourceFiles, destinationPath)) {
      const withExt = taskSplitPathWithMd(destinationPath);
      destinationPath = withExt;
    }
  }
  const destinationBefore = Object.prototype.hasOwnProperty.call(
    sourceFiles,
    destinationPath,
  )
    ? String(sourceFiles[destinationPath])
    : "";
  const destinationIsSource = destinationPath === ownerPath;
  const sourceInUse = BlockIdsInUse.inNote(source);
  // Bob also reads an ID that stands before inline fields. The owner's stays,
  // and a bullet's is about to become a real one.
  const anchors = selected.map((candidateIndex) =>
    blockIdsTrailing(taskSplitWithoutInlineFields(
      taskSplitStripEnding(candidates[candidateIndex].rawBody),
    )),
  );
  if (owner.blockId) {
    sourceInUse.addRow(owner.blockId, owner.line);
  }
  selected.forEach((candidateIndex, position) => {
    if (anchors[position] !== null) {
      sourceInUse.addRow(anchors[position], candidates[candidateIndex].line);
    }
  });
  const branches = selected.map((candidateIndex) => ({
    start: candidates[candidateIndex].line,
    end: candidates[candidateIndex].end,
  }));
  const duplicate = duplicateBlockIdRefusal(sourceInUse, branches);
  if (duplicate) {
    return taskSplitError("split_duplicate_id", duplicate);
  }
  const destinationInUse = destinationIsSource
    ? sourceInUse
    : BlockIdsInUse.inNote(destinationBefore);
  // The other note of an idea note pair shares the destination's names, except
  // when the tasks only cross from it.
  const partner = ideaNotePartnerIds(destinationPath);
  const partnerIds = partner && partner.path !== ownerPath ? [...partner.ids] : [];
  if (!destinationIsSource) {
    for (const id of partnerIds) destinationInUse.claim(id);
  }
  // A minted ID must be free where it lands, and must not take the name of a
  // row that travels there with it.
  const used = destinationInUse.clone();
  for (const id of partnerIds) used.claim(id);
  for (const row of sourceInUse.rowsIn(branches)) {
    used.claim(row.id);
  }
  if (owner.blockId) {
    used.claim(owner.blockId);
  }
  let ownerMintedId = null;
  if (
    owner.kind === "task" &&
    !owner.blockId &&
    linkedFromLines &&
    linkedFromMentions
  ) {
    // The owner stays in its own note, so its ID must be free there too.
    ownerMintedId = taskSplitMintBlockId(
      owner.title,
      new Set([...used.foldedIds(), ...sourceInUse.foldedIds()]),
    );
    used.claim(ownerMintedId);
  }
  const mentionId = owner.blockId || ownerMintedId;

  const sourceLines = taskSplitLines(source);
  const transformedSource = sourceLines.slice();
  if (ownerMintedId) {
    transformedSource[owner.line] = taskSplitSetTrailingBlockId(
      transformedSource[owner.line],
      ownerMintedId,
    );
  }
  const baseIndent = taskSplitOwnerIndent(sourceLines[owner.line] || "");
  const drafts = selected.map((candidateIndex, position) => {
    const candidate = candidates[candidateIndex];
    const title = candidate.title.trim();
    const anchorReused = anchors[position] !== null;
    const id = anchorReused
      ? anchors[position]
      : taskSplitMintBlockId(taskSplitFlattenLinks(title), new Set(used.foldedIds()));
    used.claim(id);
    return {
      title,
      id,
      anchorReused,
      taskLine: taskSplitBornTaskLine(baseIndent, title, today, id, birthMinute, instantsApi),
      children: taskSplitRebaseChildren(candidate.childLines, candidate.indent, baseIndent),
    };
  });
  // Every row that enters another note takes a free name there, before the
  // stub, the back-link, or any repaired link spells it.
  const incoming = destinationIsSource
    ? { renames: [], finalIds: new Map() }
    : renameIncomingBlockIds(
      drafts.map((draft) => [draft.taskLine, ...draft.children]),
      destinationInUse,
    );
  if (!destinationIsSource) {
    drafts.forEach((draft, position) => {
      [draft.taskLine, ...draft.children] = incoming.blocks[position];
      draft.id = incoming.finalIds.get(draft.id) || draft.id;
    });
  }

  // One text per new task, with its children.
  const generatedBlocks = [];
  const plannedTasks = [];
  // Per planned task: the carried req's head line and its in-block moves.
  const plannedMoves = [];
  const stubs = [];
  for (const [position, candidateIndex] of selected.entries()) {
    const candidate = candidates[candidateIndex];
    const { title, id, anchorReused, taskLine, children } = drafts[position];
    const alias = taskSplitAliasFor(title);
    const link =
      destinationPath === ownerPath
        ? `[[#^${id}|${alias}]]`
        : `[[${taskSplitNoteTarget(destinationPath)}#^${id}|${alias}]]`;
    const originalLine = String(transformedSource[candidate.line] || "");
    const [, ending] = taskSplitSplitEnding(originalLine);
    // A carried requirement keeps its place as a `[>]` stub; any other
    // bullet keeps today's plain stub. The stub is still a req row, so it
    // keeps the req's valid birth minute (bob-cli decision
    // `carry_stub_keeps_field = yes`).
    const marker = candidate.req ? "[>] " : "";
    let stub = `${candidate.indent}- ${marker}${link}${ending}`;
    if (candidate.req && candidate.req.createdAt) {
      stub = reqBirthPlace(stub, candidate.req.createdAt).line;
    }
    transformedSource[candidate.line] = stub;
    for (let row = candidate.line + 1; row <= candidate.end; row += 1) {
      transformedSource[row] = "";
    }
    stubs.push({
      path: ownerPath,
      line: candidate.line + 1,
      text: stub.trim(),
    });
    let backLink = null;
    if (
      linkedFromLines &&
      linkedFromMentions &&
      mentionId &&
      owner.kind === "task"
    ) {
      const parentTarget =
        destinationPath === ownerPath
          ? `#^${mentionId}`
          : `${taskSplitNoteTarget(ownerPath)}#^${mentionId}`;
      backLink = `[[${parentTarget}]]`;
    }
    const childCount = candidate.childLines.length;
    const planned = {
      path: destinationPath,
      line: 0,
      block_id: id,
      title,
      anchor_reused: anchorReused,
      child_lines: childCount,
    };
    if (candidate.req) {
      // The branch becomes a canonical task block: the back-link in the
      // managed zone and the req's notes filed by the NOTES rule.
      planned.req_depth = candidate.req.depth;
      planned.moves = [];
      const unit = taskSplitNestingUnit(sourceLines, candidate);
      const carried = taskSplitCarriedBlock(
        taskLine,
        children,
        backLink,
        `${baseIndent}${unit}`,
      );
      plannedMoves.push({ head: candidate.line, moves: carried.moves });
      plannedTasks.push(planned);
      generatedBlocks.push(carried.lines.join(""));
      continue;
    }
    if (backLink) {
      // A plain split's back-link lands in the managed-link zone, as the
      // req-carry path does, so the fresh block is already tidy-clean.
      const unit = taskSplitNestingUnit(sourceLines, candidate);
      generatedBlocks.push(taskSplitInsertManagedBackLink(
        `${taskLine}${children.join("")}`,
        backLink,
        `${baseIndent}${unit}`,
      ));
    } else {
      generatedBlocks.push(`${taskLine}${children.join("")}`);
    }
    plannedMoves.push(null);
    plannedTasks.push(planned);
  }

  let sourceAfter = transformedSource.join("");
  let relocatedIds = [];
  const nextFiles = {};
  for (const key of Object.keys(sourceFiles)) {
    nextFiles[key] = String(sourceFiles[key]);
  }
  if (destinationIsSource) {
    if (owner.kind === "task") {
      // The moved branches' rows were cleared out of the owner's block, so
      // its last line moved up by that many rows.
      const removed = selected.reduce(
        (sum, candidateIndex) =>
          sum + (candidates[candidateIndex].end - candidates[candidateIndex].line),
        0,
      );
      sourceAfter = taskSplitInsertAfterBlock(
        sourceAfter,
        owner.end - removed,
        generatedBlocks.flatMap(taskSplitLines),
      );
    } else {
      sourceAfter = taskSplitInsertTasksSectionString(
        sourceAfter,
        generatedBlocks.flatMap(taskSplitLines),
      );
    }
    nextFiles[ownerPath] = sourceAfter;
  } else {
    const { repair, relocated } = taskSplitReferenceRepair({
      source,
      sourceAfter,
      ownerPath,
      destinationPath,
      finalIds: incoming.finalIds,
      notePaths: [
        ...(options && options.notePaths || []),
        ...Object.keys(sourceFiles),
        destinationPath,
      ],
    });
    relocatedIds = relocated;
    for (const path of Object.keys(sourceFiles)) {
      if (path !== ownerPath && path !== destinationPath) {
        nextFiles[path] = repair(nextFiles[path], "external", path);
      }
    }
    nextFiles[ownerPath] = repair(sourceAfter, "source", ownerPath);
    nextFiles[destinationPath] = taskSplitInsertTasksSectionString(
      repair(destinationBefore, "destination", destinationPath),
      generatedBlocks.flatMap((block) => taskSplitLines(repair(block, "moved", ownerPath))),
    );
  }
  if (ownerMintedId && nextFiles[ownerPath] !== undefined) {
    const minted = taskSplitLines(nextFiles[ownerPath]);
    if (owner.line < minted.length) {
      minted[owner.line] = taskSplitSetTrailingBlockId(
        minted[owner.line],
        ownerMintedId,
      );
      nextFiles[ownerPath] = minted.join("");
    }
  }

  const postimages = {};
  for (const key of Object.keys(nextFiles)) {
    if (
      !Object.prototype.hasOwnProperty.call(sourceFiles, key) ||
      sourceFiles[key] !== nextFiles[key]
    ) {
      postimages[key] = nextFiles[key];
    }
  }
  for (let taskIndex = 0; taskIndex < plannedTasks.length; taskIndex += 1) {
    const task = plannedTasks[taskIndex];
    const located = taskSplitLocateLine(nextFiles[destinationPath], task.block_id);
    task.line = (located === -1 ? 0 : located) + 1;
    // Link repair rewrites text inside lines and never adds or removes one,
    // so block offsets still land on the final bytes.
    const carried = plannedMoves[taskIndex];
    if (carried) {
      task.moves = carried.moves
        .filter((pair) => pair[0] > 0)
        .map((pair) => ({
          from: carried.head + pair[0] + 1,
          to: task.line + pair[1],
        }));
    }
  }
  const first = plannedTasks[0];
  const notice = taskSplitNoticeFor(plannedTasks, incoming.renames);
  let cursorLine = taskSplitLocateLine(nextFiles[destinationPath], first.block_id);
  cursorLine = (cursorLine === -1 ? 0 : cursorLine) + 1;
  let clamped = null;
  if (selection.kind === "count" && (selection.count || 0) > plannedTasks.length) {
    clamped = { requested: selection.count, split: plannedTasks.length };
  }
  const result = {
    ok: true,
    files: postimages,
    tasks: plannedTasks,
    stubs,
    placement: { kind: placement.kind, path: placement.path },
    notice,
    cursor: { path: destinationPath, line: cursorLine },
    // IDs the destination already used, with the names their rows took there.
    renamed_block_ids: incoming.renames.map((rename) => ({ destination_path: destinationPath, ...rename })),
    // IDs that left the owner's note, by their old names. Links to them may
    // stand in notes that `files` did not hold.
    relocated_block_ids: relocatedIds,
  };
  if (clamped) {
    result.clamped = clamped;
  }
  if (ownerMintedId) {
    result.owner_minted_id = ownerMintedId;
  }
  result.owner_path = ownerPath;
  result.owner_line = owner.line + 1;
  return result;
}

function listTaskSplitCandidates(files, request) {
  const sourceFiles = files && typeof files === "object" ? files : {};
  const ownerPath = String((request || {}).ownerPath || "");
  const source = Object.prototype.hasOwnProperty.call(sourceFiles, ownerPath)
    ? String(sourceFiles[ownerPath])
    : null;
  if (source === null) {
    return taskSplitError(
      "split_owner_missing",
      `${ownerPath} does not exist in the vault`,
    );
  }
  const lines = taskSplitLines(source);
  const stripped = lines.map((line) => taskSplitStripEnding(line));
  const frontmatterEnd = taskSplitFrontmatterEnd(stripped);
  const fenced = taskSplitFencedLines(
    stripped,
    frontmatterEnd === -1 ? 0 : frontmatterEnd + 1,
  );
  const resolved = taskSplitResolveOwner(
    lines,
    stripped,
    fenced,
    ownerPath,
    request || {},
  );
  if (resolved.error) {
    return resolved.error;
  }
  const owner = resolved.owner;
  const candidates = taskSplitCollectCandidates(
    lines,
    owner.line,
    owner.end,
    owner.kind,
  );
  return {
    ok: true,
    owner_path: ownerPath,
    owner_line: owner.line + 1,
    candidates: candidates.map((item, index) => ({
      ordinal: index + 1,
      line: item.line + 1,
      title: item.title,
      drawer: item.drawerTitle,
      child_lines: item.childLines.length,
      ...(item.req
        ? {
            req: {
              depth: item.req.depth,
              mark: item.req.mark,
              state: item.req.state,
              carriable: item.req.carriable,
              // bob-cli `SplitCandidateReq.created_at`: only when valid.
              ...(item.req.createdAt ? { created_at: item.req.createdAt } : {}),
            },
          }
        : {}),
    })),
  };
}
