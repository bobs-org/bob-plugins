// --- Task requirement writers twin (RW) --------------------------------------
// Twin of bob-cli `src/native/task_block_layout/{writers,sase}.rs`
// (`docs/task-requirements.md` §2, §3, §5): drop, restore, the Ctrl+]
// note/req toggle, first-requirement insertion and SASE blocks. Rust is the authority;
// the shared RW vectors (`writes.json`) are copied byte for byte from
// bob-cli, and a behavior difference is a twin bug. Plugin-agnostic and
// copied byte for byte; update bob-cli first, then this file, then its
// copies. Reads the RQ twin and the RL twin (`task-block-layout-twin.js`,
// `task-block-tidy-twin.js`).
//
// Each req writer takes the whole note, a target `{lineIndex, preimage}` (the
// 0-based line and the exact text it expects there, without its ending),
// and the usual `{globalFilter, statusTypes}` options. It returns
// `{ok: true, updated, …}` with the whole updated note, or
// `{ok: false, code, message}` with bob-cli's stable code and the copy a
// client shows. A moved or edited line refuses as `req_stale` instead of
// writing elsewhere. No writer ever writes req completion: the only req
// edits are drop (`[ ]` to `[-]` plus a Cancel Log), restore (`[-]` to
// `[ ]`), and the toggle between a note and a req. Every write keeps each
// untouched line's own ending and the note's final-newline state.
//
// The toggle translates a dated note's lead into the req's birth minute and
// back (bob-cli `req_instants::req_line_from_note` / `note_line_from_req`),
// over the note-stamp and req-instants twins; it never mints a minute.
// Note to req needs the owner's birth minute, which only bob-ledger-tools
// resolves: `options.reqContext(contents, parentIndex)` is its
// `api.reqInstants.context`. Without it (JS only) a lead stays verbatim on
// the new req, so a client that cannot render the field never writes it.

// Written when a req that already keeps a Cancel Log is dropped with no
// reason: a kept history has no gaps.
const TASK_REQ_WRITE_NO_REASON_GIVEN = "🤷 no reason given";
const TASK_REQ_WRITE_CANCEL_LOG_MARKER = "❌ **CANCEL LOG**";
const TASK_REQ_WRITE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function taskReqWriteRefusal(code, message) {
  return { ok: false, code, message };
}

function taskReqWriteParentRefusal() {
  return taskReqWriteRefusal("req_parent", "A requirement needs a task or requirement directly above it");
}

function taskReqWriteDepthRefusal() {
  return taskReqWriteRefusal(
    "req_depth",
    `Requirements nest at most ${TASK_REQ_MAX_DEPTH} deep — carry this branch into its own task`,
  );
}

// `writers::stale`: null when the target line still reads `preimage`.
function taskReqWriteStale(contents, target) {
  const lineIndex = target && target.lineIndex;
  const spans = taskReqLineSpans(contents);
  if (Number.isInteger(lineIndex) && lineIndex >= 0 && lineIndex < spans.length
    && spans[lineIndex].text === String(target.preimage)) return null;
  return taskReqWriteRefusal("req_stale", "The line changed — try again");
}

// `writers::owner_text`: the owner's clean description.
function taskReqWriteOwnerText(contents, node, options) {
  const task = taskBlockFindTask(contents, node.ownerIndex, options);
  return task ? task.description : "the task";
}

// `writers::locate_req`: `{node, forest}` or a refusal.
function taskReqWriteLocate(contents, target, options) {
  const stale = taskReqWriteStale(contents, target);
  if (stale) return stale;
  const forest = taskReqForest(contents, options);
  const node = forest.find((row) => row.lineIndex === target.lineIndex);
  if (!node) return taskReqWriteRefusal("not_a_req", "This line is not a requirement");
  return { node, forest };
}

// `writers::descendant_count`: descendant reqs that go with `node`.
function taskReqWriteDescendantCount(forest, node) {
  return forest.filter((other) => other.ownerIndex === node.ownerIndex
    && other.lineIndex > node.lineIndex
    && other.lineIndex <= node.subtreeEndIndex).length;
}

// `writers::rewrite_checkbox`: `line` with its checkbox mark replaced
// (`null` drops the checkbox entirely), keeping everything else byte for
// byte. Null when the line has no checkbox.
function taskReqWriteRewriteCheckbox(line, mark) {
  const item = taskReqListItem(line);
  if (!item || !item.body.startsWith("[")) return null;
  const prefix = line.slice(0, item.bodyFrom);
  const rest = item.body.slice(1);
  const point = rest.codePointAt(0);
  if (point === undefined) return null;
  const markChar = String.fromCodePoint(point);
  const afterMark = rest.slice(markChar.length);
  if (!afterMark.startsWith("]")) return null;
  const after = afterMark.slice(1);
  if (mark === null) return `${prefix}${after.replace(/^[ \t]+/, "")}`;
  return `${prefix}[${mark}]${after}`;
}

// `writers::replace_line_text`: new text for one physical line, keeping its
// own ending.
function taskReqWriteReplaceLineText(physical, text) {
  return `${text}${physical.slice(taskBlockBare(physical).length)}`;
}

// `writers::nesting_unit`: one nesting unit for children of `lineIndex`:
// the line's own indent relative to its structural parent, else a tab.
function taskReqWriteNestingUnit(doc, lineIndex) {
  const text = doc.texts[lineIndex];
  const own = taskReqIndentLength(text);
  const parent = taskReqDocParent(doc, lineIndex);
  if (parent === null) return "\t";
  const parentIndent = taskReqIndentLength(doc.texts[parent]);
  return parentIndent < own ? text.slice(parentIndent, own) : "\t";
}

// `writers::direct_children`: list-item children of a req, in order.
function taskReqWriteDirectChildren(doc, node) {
  const children = [];
  for (let index = node.lineIndex + 1; index <= node.subtreeEndIndex; index += 1) {
    if (doc.bodies[index] !== null && taskReqDocParent(doc, index) === node.lineIndex) children.push(index);
  }
  return children;
}

function taskReqWriteLineIndent(text) {
  return text.slice(0, taskReqIndentLength(text));
}

// Physical lines joined back into the note, keeping its final-newline state.
function taskReqWriteJoin(contents, out) {
  return taskBlockRestoreFinalNewline(contents, out.join(""));
}

// `writers::drop_req`: drop a pending req. `[ ]` becomes `[-]` and the
// reason lands in a Cancel Log as the req's first child, written the way a
// task cancel writes it (`*YYYY-MM-DD HH:MM* — reason`, newest first). An
// empty reason writes no log unless the req already keeps one; then it gets
// `*YYYY-MM-DD HH:MM* — 🤷 no reason given`. The owner may already be
// closed. `date` is the gesture's field date (kept beside `stamp` for
// callers that split the two); `stamp` is the log lead. Success:
// `{ok: true, updated, lineIndex, log: "none" | "created" | "prepended",
// descendants}`.
function taskReqDrop(contents, target, date, stamp, reason, options) {
  if (!TASK_REQ_WRITE_DATE_RE.test(String(date))) {
    throw new TypeError(`taskReqDrop needs a YYYY-MM-DD date, got ${String(date)}`);
  }
  if (typeof isTaskLogStamp === "function" ? !isTaskLogStamp(String(stamp)) : !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(stamp))) {
    throw new TypeError(`taskReqDrop needs a YYYY-MM-DD HH:MM stamp, got ${String(stamp)}`);
  }
  const text = String(contents == null ? "" : contents);
  const resolved = taskReqOptions(options);
  const located = taskReqWriteLocate(text, target, resolved);
  if (located.ok === false) return located;
  const { node, forest } = located;
  if (node.state === "excluded") {
    return node.excludedBecause === "carried"
      ? taskReqWriteRefusal(
        "req_excluded",
        "Its parent requirement was carried into its own task — it goes with it",
      )
      : taskReqWriteRefusal("req_excluded", "Its parent requirement was dropped — restore it first");
  }
  if (node.mark === "dropped") return taskReqWriteRefusal("req_dropped", "Already dropped");
  if (node.mark === "carried") return taskReqWriteRefusal("req_carried", "Carried — open the linked task");
  if (node.mark === "legacy-met") return taskReqWriteRefusal("req_met", "Already met");

  const doc = taskReqDocument(text);
  const physical = taskBlockPhysicalLines(text);
  const ending = taskBlockDocumentLineEnding(text);
  const head = node.lineIndex;
  const dropped = taskReqWriteRewriteCheckbox(doc.texts[head], "-");
  if (dropped === null) return taskReqWriteRefusal("not_a_req", "Not a requirement");

  const children = taskReqWriteDirectChildren(doc, node);
  const log = children.find((index) => taskReqIsCancelLog(doc.texts[index]));
  const cleanReason = taskReqSplitWhitespace(String(reason == null ? "" : reason)).join(" ");
  let entry = null;
  if (cleanReason !== "") entry = cleanReason;
  else if (log !== undefined) entry = TASK_REQ_WRITE_NO_REASON_GIVEN;

  const unit = taskReqWriteNestingUnit(doc, head);
  const out = physical.slice();
  out[head] = taskReqWriteReplaceLineText(physical[head], dropped);
  let outcome = "none";
  if (log !== undefined && entry !== null) {
    const markerIndent = taskReqWriteLineIndent(doc.texts[log]);
    const next = doc.texts[log + 1];
    const entryIndent = next !== undefined && taskReqIndentLength(next) > markerIndent.length
      ? taskReqWriteLineIndent(next)
      : `${markerIndent}${unit}`;
    out[log] = taskBlockWithEnding(out[log], ending);
    out.splice(log + 1, 0, `${entryIndent}- *${stamp}* — ${entry}${ending}`);
    outcome = "prepended";
  } else if (entry !== null) {
    const headerIndent = children.length
      ? taskReqWriteLineIndent(doc.texts[children[0]])
      : `${taskReqWriteLineIndent(doc.texts[head])}${unit}`;
    const entryIndent = `${headerIndent}${unit}`;
    out[head] = taskBlockWithEnding(out[head], ending);
    out.splice(
      head + 1,
      0,
      `${headerIndent}- ${TASK_REQ_WRITE_CANCEL_LOG_MARKER}${ending}`,
      `${entryIndent}- *${stamp}* — ${entry}${ending}`,
    );
    outcome = "created";
  }
  return {
    ok: true,
    updated: taskReqWriteJoin(text, out),
    lineIndex: head,
    log: outcome,
    descendants: taskReqWriteDescendantCount(forest, node),
  };
}

// `writers::restore_req`: `[-]` becomes `[ ]` and the Cancel Log stays, the
// way reopening a task keeps its log. Success: `{ok: true, updated,
// lineIndex, log: "none", descendants}`.
function taskReqRestore(contents, target, options) {
  const text = String(contents == null ? "" : contents);
  const resolved = taskReqOptions(options);
  const located = taskReqWriteLocate(text, target, resolved);
  if (located.ok === false) return located;
  const { node, forest } = located;
  if (node.mark === "carried") return taskReqWriteRefusal("req_carried", "Carried — open the linked task");
  if (node.mark === "legacy-met") return taskReqWriteRefusal("req_met", "Already met");
  if (node.mark !== "dropped") {
    return taskReqWriteRefusal(
      "req_not_dropped",
      `Requirements are met when “${taskReqWriteOwnerText(text, node, resolved)}” closes — Ctrl+Enter on the task`,
    );
  }
  const doc = taskReqDocument(text);
  const physical = taskBlockPhysicalLines(text);
  const restored = taskReqWriteRewriteCheckbox(doc.texts[node.lineIndex], " ");
  if (restored === null) return taskReqWriteRefusal("not_a_req", "Not a requirement");
  const out = physical.slice();
  out[node.lineIndex] = taskReqWriteReplaceLineText(physical[node.lineIndex], restored);
  return {
    ok: true,
    updated: taskReqWriteJoin(text, out),
    lineIndex: node.lineIndex,
    log: "none",
    descendants: taskReqWriteDescendantCount(forest, node),
  };
}

// `writers::toggle_note_req`: Ctrl+] on a line.
//
// - Note to req. At depth 1 the line and its subtree move to the end of the
//   reqs zone, and the first req of a task runs the first-req scoop in the
//   same write. Deeper, the toggle happens in place. An entry of any
//   recognized task drawer lifts the same way, and a drawer it empties loses
//   its header. Anything else under another note, a managed line, or a
//   drawer-shaped bullet that is not a recognized task drawer refuses with
//   `req_parent`.
// - Req to note. A leaf converts in place at depth 2 or more; at depth 1 the
//   line and its subtree move into `NOTES`. A req with descendant reqs
//   refuses: carry it or toggle them first.
// - One of Bob's warnings refuses with `not_a_note`, as does a req that would
//   become one. So does a refusal row that was filed into `NOTES`.
//
// Success: `{ok: true, updated, lineIndex, direction: "note-to-req" |
// "req-to-note", depth, scooped, notesCreated, firstReq}`. `lineIndex` is the
// toggled item's head line after the write; `depth` is the req depth (after
// a note became a req, before a req became a note); `firstReq` (additive,
// not in bob-cli) is true when a note became its owner's first req.
// `options.reqContext` (JS only) is bob-ledger-tools'
// `api.reqInstants.context`; see the header.
function taskReqToggle(contents, target, options) {
  const text = String(contents == null ? "" : contents);
  const resolved = taskReqOptions(options);
  resolved.reqContext = options && typeof options.reqContext === "function" ? options.reqContext : null;
  const stale = taskReqWriteStale(text, target);
  if (stale) return stale;
  const forest = taskReqForest(text, resolved);
  const node = forest.find((row) => row.lineIndex === target.lineIndex);
  return node
    ? taskReqWriteReqToNote(text, node, forest, resolved)
    : taskReqWriteNoteToReq(text, target, forest, resolved);
}

// `req_instants::translatable_note_lead`: `{minute, rest}` for a plain,
// unsigned canonical lead `*YYYY-MM-DD HH:MM* — rest` whose time is not
// `00:00` (a date-only backdate), with `minute` as `YYYY-MM-DDTHH:MM`;
// null for anything else.
function taskReqWriteTranslatableLead(text) {
  const value = String(text == null ? "" : text);
  const lead = classifyNoteText(value);
  if (!lead || lead.kind !== "canonical" || lead.signer !== null) return null;
  if (value.slice(12, 17) === "00:00") return null;
  const minute = reqInstantsParseMinute(`${value.slice(1, 11)}T${value.slice(12, 17)}`);
  return minute === null ? null : { minute, rest: stripNoteStamp(value) };
}

// `req_instants::req_line_from_note`: the req line Ctrl+] writes for a note
// whose list-item `body` follows `prefix`, under the line `parentIndex`. A
// translatable lead goes and its minute passes the write gate
// (`reqBirthStamp`) against the new req's reference: in the reference
// minute the req stays plain, otherwise the minute becomes the trailing
// field. When the gate does neither (a recurring owner, a `created_at`
// already on the line, a refused placement), or without `reqContext`, the
// lead stays verbatim.
function taskReqWriteReqLineFromNote(contents, prefix, body, parentIndex, options) {
  const plain = `${prefix}[ ] ${body}`;
  const lead = taskReqWriteTranslatableLead(body);
  if (!lead || typeof options.reqContext !== "function") return plain;
  let context = null;
  try {
    context = options.reqContext(contents, parentIndex);
  } catch (_error) {
    context = null;
  }
  if (!context) return plain;
  const unled = `${prefix}[ ] ${lead.rest}`;
  const reference = context.reference === undefined ? null : context.reference;
  const gated = reqBirthStamp(unled, lead.minute, reference, context.ownerRecurring === true, false);
  return gated !== unled || reqBirthIsSameMinute(reference, lead.minute) ? gated : plain;
}

// `req_instants::note_line_from_req`: the note line for a req whose body
// (checkbox removed) follows `prefix`, with its valid birth minute `birth`
// written as the canonical lead `*YYYY-MM-DD HH:MM* — ` and the field
// removed. No valid field, a body that already opens with a lead, or a
// blank body keeps every byte.
function taskReqWriteNoteLineFromReq(prefix, body, birth) {
  const kept = `${prefix}${body}`;
  if (reqInstantsParseMinute(birth) === null || classifyNoteText(body)) return kept;
  const led = `*${birth.slice(0, 10)} ${birth.slice(11)}* — ${reqBirthRemove(body)}`;
  const lead = classifyNoteText(led);
  return lead && lead.kind === "canonical" && lead.signer === null ? `${prefix}${led}` : kept;
}

function taskReqWriteReqToNote(contents, node, forest, options) {
  if (node.mark === "dropped") return taskReqWriteRefusal("req_dropped", "Dropped — restore it first");
  if (node.mark === "carried") return taskReqWriteRefusal("req_carried", "Carried — open the linked task");
  const nested = taskReqWriteDescendantCount(forest, node);
  if (nested > 0) {
    return taskReqWriteRefusal(
      "req_has_nested",
      `“${taskReqKeyText(node.text)}” has ${nested} nested requirement${nested === 1 ? "" : "s"} — carry it or toggle them first`,
    );
  }
  const doc = taskReqDocument(contents);
  const physical = taskBlockPhysicalLines(contents);
  const unboxed = taskReqWriteRewriteCheckbox(doc.texts[node.lineIndex], null);
  if (unboxed === null) return taskReqWriteRefusal("not_a_req", "Not a requirement");
  const noteItem = taskReqListItem(unboxed);
  const note = noteItem
    ? taskReqWriteNoteLineFromReq(unboxed.slice(0, noteItem.bodyFrom), noteItem.body, node.createdAt)
    : unboxed;
  const result = (updated, lineIndex, notesCreated) => ({
    ok: true,
    updated: taskBlockRestoreFinalNewline(contents, updated),
    lineIndex,
    direction: "req-to-note",
    depth: node.depth,
    scooped: 0,
    notesCreated,
    firstReq: false,
  });
  if (node.depth >= 2) {
    const out = physical.slice();
    out[node.lineIndex] = taskReqWriteReplaceLineText(physical[node.lineIndex], note);
    return result(out.join(""), node.lineIndex, false);
  }
  if (!forest.some((other) => other.ownerIndex === node.ownerIndex && other.lineIndex !== node.lineIndex)) {
    const owner = taskBlockFindTask(contents, node.ownerIndex, options);
    if (!owner) return taskReqWriteRefusal("not_a_task", "No task owns this requirement");
    if (!taskBlockIsPrjParent(contents, owner) && !taskBlockNotesDrawer(contents, owner)) {
      const kind = taskBlockClassifyChild(note, true, options.globalFilter, options.gmailFolder);
      if (kind.type !== "authored") {
        const label = kind.type === "drawer" ? "drawer"
          : kind.type === "wire" ? "Gmail wire"
          : kind.type === "warning" ? "warning row"
          : kind.type === "answer" ? "answer"
          : kind.type === "nested-task" ? "nested task"
          : kind.type === "requirement" ? "requirement"
          : kind.type === "sase-block" ? "SASE block"
          : "managed line";
        return taskReqWriteRefusal("not_a_note", `“${taskReqKeyText(node.text)}” would be a ${label} as a note — leaving it as a requirement`);
      }
      const out = physical.slice();
      out[node.lineIndex] = taskReqWriteReplaceLineText(physical[node.lineIndex], note);
      return result(out.join(""), node.lineIndex, false);
    }
  }
  const { remaining, pulled } = taskBlockPullRanges(contents, [[node.lineIndex, node.subtreeEndIndex]]);
  pulled[0].lines[0] = taskReqWriteReplaceLineText(pulled[0].lines[0], note);
  const filed = taskBlockFileIntoNotes(remaining, node.ownerIndex, pulled, options);
  if (!filed) return taskReqWriteRefusal("not_a_task", "No task owns this requirement");
  if (taskWarningIsFiledRefusal(filed.updated, filed.firstLine, options)) {
    return taskReqWriteRefusal("not_a_note", `“${taskReqKeyText(node.text)}” would be a warning row as a note — leaving it as a requirement`);
  }
  return result(filed.updated, filed.firstLine, filed.created);
}

function taskReqWriteNoteToReq(contents, target, forest, options) {
  const doc = taskReqDocument(contents);
  const lineIndex = target.lineIndex;
  const text = doc.texts[lineIndex];
  const kind = taskBlockClassifyChild(text, true, options.globalFilter, options.gmailFolder);
  const item = taskReqListItem(text);
  if (!item) return taskReqWriteRefusal("not_a_note", "Only a note can become a requirement");
  // A checkbox that is no req by structure is an ordinary checklist.
  if (kind.type === "requirement") return taskReqWriteParentRefusal();
  const parent = taskReqDocParent(doc, lineIndex);
  const parentTask = parent === null ? null : taskBlockFindTask(contents, parent, options);
  // Answer or warning text below a requirement or in a drawer is a plain
  // note, unless it is a refusal row that was filed.
  const plainText = (kind.type === "answer" || kind.type === "warning")
    && parent !== null && !parentTask
    && !taskWarningIsFiledRefusal(contents, lineIndex, options);
  if (kind.type !== "authored" && !plainText) return taskReqWriteRefusal("not_a_note", "Only a note can become a requirement");
  if (parent === null) return taskReqWriteParentRefusal();
  let ownerLine;
  let depth;
  const parentReq = parentTask ? null : forest.find((row) => row.lineIndex === parent);
  if (parentTask) {
    ownerLine = parentTask.lineIndex;
    depth = 1;
  } else if (parentReq) {
    ownerLine = parentReq.ownerIndex;
    depth = parentReq.depth + 1;
  } else {
    // A drawer entry lifts into the reqs zone (drawer_scope = any). The
    // parent must be a recognized task drawer of the grandparent task;
    // anything else (a note child, a managed child, or a merely
    // drawer-shaped bullet) refuses as `req_parent`.
    const drawerOwnerLine = taskReqDocParent(doc, parent);
    const drawerOwner = drawerOwnerLine === null ? null : taskBlockFindTask(contents, drawerOwnerLine, options);
    if (drawerOwner) {
      const drawers = taskBlockDrawers(contents, drawerOwner);
      const drawer = drawers.find((entry) => entry.lineIndex === parent);
      if (drawer) return taskReqWriteLiftDrawerNote(contents, target, drawerOwner, drawer, drawer.entryCount === 0, forest, options);
    }
    return taskReqWriteParentRefusal();
  }
  if (depth > TASK_REQ_MAX_DEPTH) return taskReqWriteDepthRefusal();

  const converted = taskReqWriteReqLineFromNote(contents, text.slice(0, item.bodyFrom), item.body, parent, options);
  const physical = taskBlockPhysicalLines(contents);
  if (depth >= 2) {
    const out = physical.slice();
    out[lineIndex] = taskReqWriteReplaceLineText(physical[lineIndex], converted);
    return {
      ok: true,
      updated: taskReqWriteJoin(contents, out),
      lineIndex,
      direction: "note-to-req",
      depth,
      scooped: 0,
      notesCreated: false,
      firstReq: false,
    };
  }

  // Depth 1: the note and its subtree move to the end of the reqs zone.
  const owner = taskBlockFindTask(contents, ownerLine, options);
  if (!owner) return taskReqWriteParentRefusal();
  const block = taskBlockReadIn(doc, owner, options.globalFilter, options.gmailFolder);
  const hadReqs = taskBlockOwnsReqs(block);
  const child = block.children.find((entry) => entry.lineIndex === lineIndex);
  if (!child) return taskReqWriteParentRefusal();
  const { remaining, pulled } = taskBlockPullRanges(contents, [[child.lineIndex, taskBlockContentEnd(doc, child)]]);
  pulled[0].lines[0] = taskReqWriteReplaceLineText(pulled[0].lines[0], converted);
  const movedOwner = taskBlockFindTask(remaining, ownerLine, options);
  if (!movedOwner) return taskReqWriteParentRefusal();
  const slot = taskBlockInsertionSlot(remaining, movedOwner, "req", options);
  let updated = taskBlockInsertLines(remaining, slot.offset, taskBlockRebased(pulled[0], slot.indent));
  let scooped = 0;
  let notesCreated = false;
  if (!hadReqs) {
    const scoop = taskBlockScoopLooseNotes(updated, ownerLine, options);
    if (scoop) {
      scooped = scoop.filed;
      notesCreated = scoop.created;
      updated = scoop.updated;
    }
  }
  const last = taskReqWriteLastDepthOneReq(updated, ownerLine, options);
  return {
    ok: true,
    updated: taskBlockRestoreFinalNewline(contents, updated),
    lineIndex: last === null ? slot.lineIndex : last,
    direction: "note-to-req",
    depth,
    scooped,
    notesCreated,
    firstReq: !hadReqs,
  };
}

// `writers::drawer_entry_content_end`: the last nonblank line of a drawer
// entry's subtree, bounded by `drawerBlockEnd` and excluding trailing blank
// lines the way the depth-1 path uses `contentEnd`.
function taskReqWriteDrawerEntryContentEnd(doc, start, drawerBlockEnd) {
  const indent = doc.indents[start];
  let end = start;
  for (let index = start + 1; index < doc.texts.length; index += 1) {
    if (doc.spans[index - 1].end >= drawerBlockEnd) break;
    if (doc.blank[index]) continue;
    if (doc.indents[index] <= indent) break;
    end = index;
  }
  return end;
}

// `writers::lift_drawer_note`: lift a drawer entry into the reqs zone
// (drawer_scope = any): pull the entry and its nested subtree, rewrite its
// head to `- [ ] body`, rebase it to the task's child indent, insert it at
// the end of the reqs zone, run the first-req scoop when the task owned no
// req, then delete the source drawer header when this gesture emptied it.
// The scoop runs before the emptiness check so loose notes file into an
// existing `NOTES` header instead of deleting and recreating it. A drawer
// that was already empty before the gesture is never touched, and blank
// lines are never deleted.
function taskReqWriteLiftDrawerNote(contents, target, task, drawer, sourceEmptyBefore, forest, options) {
  const text = String(contents == null ? "" : contents);
  const resolved = taskReqOptions(options);
  const doc = taskReqDocument(text);
  const lineIndex = target.lineIndex;
  const item = taskReqListItem(doc.texts[lineIndex]);
  if (!item) return taskReqWriteRefusal("not_a_note", "Only a note can become a requirement");
  const converted = taskReqWriteReqLineFromNote(
    contents,
    doc.texts[lineIndex].slice(0, item.bodyFrom),
    item.body,
    task.lineIndex,
    options,
  );
  const entryEnd = taskReqWriteDrawerEntryContentEnd(doc, lineIndex, drawer.blockEnd);
  const block = taskBlockReadIn(doc, task, resolved.globalFilter, resolved.gmailFolder);
  const hadReqs = taskBlockOwnsReqs(block);
  const ownerLine = task.lineIndex;
  const sourceKey = drawer.key;
  const { remaining, pulled } = taskBlockPullRanges(text, [[lineIndex, entryEnd]]);
  pulled[0].lines[0] = taskReqWriteReplaceLineText(pulled[0].lines[0], converted);
  const movedOwner = taskBlockFindTask(remaining, ownerLine, resolved);
  if (!movedOwner) return taskReqWriteParentRefusal();
  const slot = taskBlockInsertionSlot(remaining, movedOwner, "req", resolved);
  let updated = taskBlockInsertLines(remaining, slot.offset, taskBlockRebased(pulled[0], slot.indent));
  let scooped = 0;
  let notesCreated = false;
  if (!hadReqs) {
    const scoop = taskBlockScoopLooseNotes(updated, ownerLine, resolved);
    if (scoop) {
      scooped = scoop.filed;
      notesCreated = scoop.created;
      updated = scoop.updated;
    }
  }
  if (!sourceEmptyBefore) {
    const taskAfter = taskBlockFindTask(updated, ownerLine, resolved);
    if (taskAfter) {
      const after = taskBlockDrawers(updated, taskAfter);
      const source = after.find((entry) => entry.key === sourceKey);
      if (source) {
        const afterDoc = taskReqDocument(updated);
        const header = source.lineIndex;
        let empty = true;
        for (let index = header + 1; index < afterDoc.texts.length; index += 1) {
          const start = afterDoc.spans[index - 1].end;
          if (start >= source.blockEnd) break;
          if (!afterDoc.blank[index]) { empty = false; break; }
        }
        // Blank lines never count: only a drawer with no nonblank line left
        // under its header loses the header.
        if (empty) {
          const physical = taskBlockPhysicalLines(updated);
          if (header < physical.length) {
            physical.splice(header, 1);
            updated = physical.join("");
          }
        }
      }
    }
  }
  const last = taskReqWriteLastDepthOneReq(updated, ownerLine, resolved);
  return {
    ok: true,
    updated: taskBlockRestoreFinalNewline(text, updated),
    lineIndex: last === null ? slot.lineIndex : last,
    direction: "note-to-req",
    depth: 1,
    scooped,
    notesCreated,
    firstReq: !hadReqs,
  };
}

// `writers::last_depth_one_req`: where a req inserted at the end of the reqs
// zone ends up, whatever the first-req scoop moved around it.
function taskReqWriteLastDepthOneReq(contents, ownerLine, options) {
  let last = null;
  for (const row of taskReqForest(contents, options)) {
    if (row.ownerIndex === ownerLine && row.depth === 1 && (last === null || row.lineIndex > last)) last = row.lineIndex;
  }
  return last;
}

// `writers::insert_reqs`: insert req blocks at the end of the task's reqs
// zone. Each block is the text of one depth-1 req and everything nested
// under it, with relative indentation: its first line is an open
// `- [ ] text` with no indent, and the task's child indentation is added to
// every line. A task that owned no req before runs the first-req scoop in
// the same write: its loose direct notes move into `NOTES`, which is created
// only when at least one note moves (`notes_drawer_birth =
// with_first_note`). `target` names the task line. Success: `{ok: true,
// updated, firstLine, lineCount, scooped, notesCreated}`.
function taskReqInsert(contents, target, blocks, options) {
  const text = String(contents == null ? "" : contents);
  const resolved = taskReqOptions(options);
  const stale = taskReqWriteStale(text, target);
  if (stale) return stale;
  const task = taskBlockFindTask(text, target.lineIndex, resolved);
  if (!task) return taskReqWriteRefusal("not_a_task", "This line is not a task");
  const list = Array.isArray(blocks) ? blocks.map((block) => String(block)) : [];
  if (!list.length) return taskReqWriteRefusal("req_empty", "Nothing to insert");
  for (const block of list) {
    let first = block.split("\n")[0];
    if (first.endsWith("\r")) first = first.slice(0, -1);
    const open = first[0] !== " " && first[0] !== "\t"
      && taskReqCheckboxMarkWithoutFilter(first, resolved.globalFilter) === "open";
    if (!open) return taskReqWriteRefusal("req_state", "Requirements start open — they're met when the task closes");
  }

  const doc = taskReqDocument(text);
  const hadReqs = taskBlockOwnsReqs(taskBlockReadIn(doc, task, resolved.globalFilter, resolved.gmailFolder));
  const slot = taskBlockInsertionSlotIn(doc, task, "req", resolved);
  const lines = list
    .flatMap((block) => block.split("\n"))
    .map((line) => (taskReqIsBlank(line) ? "" : `${slot.indent}${line}`));
  let updated = taskBlockInsertLines(text, slot.offset, lines);
  let scooped = 0;
  let notesCreated = false;
  if (!hadReqs) {
    const scoop = taskBlockScoopLooseNotes(updated, task.lineIndex, resolved);
    if (scoop) {
      scooped = scoop.filed;
      notesCreated = scoop.created;
      updated = scoop.updated;
    }
  }
  const forest = taskReqForest(updated, resolved);
  if (forest.some((row) => row.ownerIndex === task.lineIndex && row.depth_exceeded)) return taskReqWriteDepthRefusal();
  const ownedBefore = taskReqForest(text, resolved)
    .filter((row) => row.ownerIndex === task.lineIndex).length;
  const ownedAfter = forest
    .filter((row) => row.ownerIndex === task.lineIndex).length;
  const topLevel = forest
    .filter((row) => row.ownerIndex === task.lineIndex && row.depth === 1)
    .map((row) => row.lineIndex)
    .sort((left, right) => left - right);
  const from = topLevel.length - list.length;
  return {
    ok: true,
    updated: taskBlockRestoreFinalNewline(text, updated),
    firstLine: from >= 0 && from < topLevel.length ? topLevel[from] : slot.lineIndex,
    lineCount: lines.length,
    added: Math.max(0, ownedAfter - ownedBefore),
    scooped,
    notesCreated,
  };
}

// --- Task-owned SASE blocks (sase.rs) --------------------------------------

// taskLine is the zero-based owner line. Use all direct candidates, even
// empty or malformed ones, so a refusal can never turn into a second recipe.
function taskSaseBlockTarget(contents, taskLine, options) {
  const doc = taskReqDocument(contents);
  const resolved = taskReqOptions(options);
  const task = taskReqScanIn(doc, resolved).find((row) => row.lineIndex === taskLine);
  if (!task) return taskReqWriteRefusal("not_a_task", "This line is not a task");
  const candidates = taskReqMarkdown(doc, resolved.globalFilter).saseByOwner.get(taskLine) || [];
  const fence = candidates[0];
  if (candidates.length > 1 || (fence && (fence.invalid || fence.ambiguousIndent || fence.closeIndex === null))) {
    return taskReqWriteRefusal("sase_invalid", "The SASE block is invalid — leaving it unchanged");
  }
  return { ok: true, doc, task, fence, resolved };
}

// Resolve a writer `machine` argument the way Rust's `canonical_machine`
// does: absent stays hostless, a bare slug or `@slug` canonicalizes to
// lowercase, and anything else refuses instead of guessing a rewrite.
function taskSaseResolveMachine(machine) {
  if (machine === undefined || machine === null) return { ok: true, machine: null };
  const text = String(machine);
  if (!text.trim()) return { ok: true, machine: null };
  const slug = taskSaseMachineSlug(text.startsWith("@") ? text.slice(1) : text);
  if (!slug) return { ok: false, machine: null };
  return { ok: true, machine: slug };
}

// Preserve the payload's own line endings. The last body line gets an
// envelope ending, even when a trailing newline made that last line empty.
// An empty payload omits a hostless fence and keeps a fence that names a
// machine, with the lowercase canonical opener in both cases.
function taskSaseBlockLines(indent, machine, payload) {
  const pieces = payload ? taskBlockPhysicalLines(payload) : [];
  if (payload && payload.endsWith("\n")) pieces.push("");
  let length = 3;
  for (const piece of pieces) {
    const closer = /^(`+)\p{White_Space}*$/u.exec(piece);
    if (closer) length = Math.max(length, closer[1].length + 1);
  }
  const marker = indent + "`".repeat(length);
  return [marker + taskSaseCanonicalOpener(machine), ...pieces.map((piece) => indent + piece), marker];
}

function taskSaseBlockWrite({ doc, task, fence, resolved }, machine, payload) {
  const { contents, spans } = doc;
  if (!fence && payload === "" && !machine) return contents;
  const slot = fence
    ? { offset: spans[fence.openIndex].start, indent: taskBlockChildIndentIn(doc, task) }
    : taskBlockInsertionSlotIn(doc, task, "sase-block", resolved);
  const remaining = fence
    ? contents.slice(0, slot.offset) + contents.slice(spans[fence.closeIndex].end)
    : contents;
  const lines = (payload === "" && !machine) ? [] : taskSaseBlockLines(slot.indent, machine, payload);
  return taskBlockRestoreFinalNewline(contents, taskBlockInsertLines(remaining, slot.offset, lines));
}

// Insert at Zone 4, replace in place, or clear with the empty string.
// `options.machine` names the fence's machine independently of the payload:
// an empty payload with a machine keeps a machine-only fence, while an
// invalid machine refuses like any other invalid block.
function taskSaseBlockSet(contents, taskLine, payload, options) {
  const target = taskSaseBlockTarget(contents, taskLine, options);
  if (!target.ok) return target;
  if (typeof payload !== "string") return taskReqWriteRefusal("sase_invalid", "Expected SASE block text");
  const machine = taskSaseResolveMachine(options && options.machine);
  if (!machine.ok) return taskReqWriteRefusal("sase_invalid", "The SASE block is invalid — leaving it unchanged");
  return { ok: true, updated: taskSaseBlockWrite(target, machine.machine, payload) };
}

// Delegate's empty editing skeleton is distinct from setting an empty
// payload. Insert `insert` at `offset`, then place the caret at `caret`
// (absolute UTF-16 offsets). Focus an existing fence via taskSaseFences.
function taskSaseBlockSlot(contents, taskLine, options) {
  const target = taskSaseBlockTarget(contents, taskLine, options);
  if (!target.ok) return target;
  const { doc, task, fence, resolved } = target;
  if (fence) return taskReqWriteRefusal("sase_exists", "This task already has a SASE block");
  const machine = taskSaseResolveMachine(options && options.machine);
  if (!machine.ok) return taskReqWriteRefusal("sase_invalid", "The SASE block is invalid — leaving it unchanged");
  const slot = taskBlockInsertionSlotIn(doc, task, "sase-block", resolved);
  const ending = taskBlockDocumentLineEnding(doc.contents);
  const leading = slot.offset && doc.contents[slot.offset - 1] !== "\n" ? ending : "";
  const [open, close] = taskSaseBlockLines(slot.indent, machine.machine, "");
  const body = slot.indent;
  const before = leading + open + ending + body;
  const insert = before + ending + close + (leading ? "" : ending);
  return { ok: true, ...slot, insert, caret: slot.offset + before.length };
}

// Strip up to the visual content column, keeping interior endings and
// discarding only the ending just before the closer. A machine-only empty
// fence is kept and the opener is canonicalized, like `tidy`.
function taskSaseBlockNormalize(contents, taskLine, options) {
  const target = taskSaseBlockTarget(contents, taskLine, options);
  if (!target.ok || !target.fence) return contents;
  const { doc, fence } = target;
  let payload = "";
  for (let i = fence.openIndex + 1; i < fence.closeIndex; i += 1) {
    const { start, end, text } = doc.spans[i];
    const { offset } = taskFenceIndent(text, fence.contentColumn);
    payload += i + 1 === fence.closeIndex ? text.slice(offset) : contents.slice(start + offset, end);
  }
  return taskSaseBlockWrite(target, fence.machine || null, payload);
}
