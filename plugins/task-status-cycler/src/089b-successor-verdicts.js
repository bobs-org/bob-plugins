// Offer-aware verdict applier (docs/task-dependencies.md §12.2 SELECTION,
// §12.4 PICK, §12.5 reporting). Pure code: no vault reads, no editor writes.
// Extracted from 089 so both fragments stay ≤1000 lines. Shared scope.

function successorRenamePomodoroEntryLine(lineText, name) {
  const line = String(lineText || "");
  const parsed = parsePomodoroEntryLineParts(line);
  if (!parsed || typeof name !== "string" || !name.trim()) return null;
  const marker = line.match(/[ \t]*—[ \t]*/);
  return marker
    ? `${line.slice(0, marker.index)}${marker[0]}${name}`
    : `${line.replace(/[ \t]+$/, "")} — ${name}`;
}

function coalesceSuccessorLandingNames(placements, rows, themesApi) {
  if (!Array.isArray(placements) || !themesApi || typeof themesApi.mergeNames !== "function") {
    return;
  }
  const groups = new Map();
  for (const placement of placements) {
    const override = placement && placement.override;
    const mergeName = placement && placement.mergeName;
    if (!override || typeof mergeName !== "string" || !mergeName) continue;
    const key = override.kind === "existing"
      ? `existing:${override.entryLine}`
      : `new:${String(placement.mergeBaseName || override.name || "").toLowerCase()}`;
    let group = groups.get(key);
    if (!group) {
      group = { placements: [], names: [] };
      groups.set(key, group);
    }
    group.placements.push(placement);
    group.names.push(mergeName);
  }
  for (const group of groups.values()) {
    let mergedName = group.names[0];
    try {
      mergedName = themesApi.mergeNames(mergedName, group.names.slice(1));
    } catch (_error) {
      continue;
    }
    if (typeof mergedName !== "string" || !mergedName) continue;
    for (const placement of group.placements) {
      placement.mergeName = mergedName;
      if (placement.override.kind === "existing") {
        placement.override = { ...placement.override, mergedName };
      } else {
        placement.override = { ...placement.override, name: mergedName };
      }
      const row = rows[placement.rowIndex];
      if (row && row.link) row.link.entry_name = mergedName;
    }
  }
}

function applySuccessorVerdicts(context) {
  const recovers = Array.isArray(context.recovers) ? context.recovers : [];
  const successorMarks = Array.isArray(context.successorMarks) ? context.successorMarks : [];
  const stillBlocked = Array.isArray(context.stillBlocked) ? context.stillBlocked : [];
  const edits = Array.isArray(context.projectTagStripEdits) ? context.projectTagStripEdits.slice() : [];
  const dailyPath = context.dailyPath || "";
  const dailyBefore = context.dailyBefore != null ? context.dailyBefore : [];
  const dailyAfter = context.dailyAfter != null ? context.dailyAfter : dailyBefore;
  const successorTheme = context.successorTheme && typeof context.successorTheme === "object" ? context.successorTheme : null;
  const successorThemesApi = successorTheme ? successorTheme.themesApi : null;
  const successorLedgerApi = successorTheme ? successorTheme.ledgerApi : null;
  const successorDailyLines = Array.isArray(dailyAfter) ? dailyAfter : dailyBefore;
  const today = context.today;
  const markUnblockedLine = context.markUnblockedLine;
  const stampLine = typeof context.stampLine === "function" ? context.stampLine : null;
  const rawSelection = context.selection;
  const selection = rawSelection && typeof rawSelection === "object" && rawSelection.mode
    ? rawSelection
    : normalizeSuccessorSelection(rawSelection);
  const destinations = context.destinations instanceof Map
    ? context.destinations
    : (context.destinations && typeof context.destinations === "object"
      ? new Map(Object.entries(context.destinations))
      : new Map());
  const isInbox = context.isInbox;
  const basenameCounts = context.basenameCounts;
  const noteTexts = context.noteTexts || {};
  const hasLiveLink = context.hasLiveLink;
  const isSnoozedToday = typeof context.isSnoozedToday === "function"
    ? context.isSnoozedToday
    : () => false;
  const foldedByProject = context.foldedByProject instanceof Map ? context.foldedByProject : new Map();
  const projectHeaders = context.projectHeaders instanceof Map ? context.projectHeaders : new Map();

  const unblocked = [];
  const keep_moving = [];
  const relation_successors = [];
  const rows = [];
  let placements = [];
  const relationHeldInput = Array.isArray(context.relationHeld) ? context.relationHeld : [];
  const relationCheckInput = typeof context.relationCheck === "string" ? context.relationCheck : null;
  const relationScanInput = context.relationScan === true;

  // DEDUP (§12.2): one row per task identity with hand_off > relation >
  // project > project_finished > keep_moving. Surviving rows keep every
  // offered reason, recovery flag, and triggering identity (SA14/SA15).
  const deduped = new Map();
  const priorityOf = (mark) => {
    const group = mark.group || (mark.pullIn ? "project_finished" : "hand_off");
    if (group === "hand_off") return 0;
    if (group === "relation") return 1;
    if (group === "project") return 2;
    if (group === "project_finished") return 3;
    if (group === "keep_moving") return 4;
    return 3;
  };
  const mergePredecessorRows = (left, right) => {
    const merged = [...(left || [])];
    for (const row of right || []) {
      if (!row || typeof row !== "object") continue;
      if (!merged.some((candidate) => candidate.note_path === row.note_path && candidate.block_id === row.block_id)) {
        merged.push(row);
      }
    }
    return merged;
  };
  const mergeRelationMarks = (winner, loser) => {
    const mergedPredecessors = mergePredecessorRows(
      winner.predecessorRows || winner.unblocked_by,
      loser.predecessorRows || loser.unblocked_by,
    );
    const merged = { ...winner, predecessorRows: mergedPredecessors };
    if (loser.unblocked_by && !winner.unblocked_by) merged.unblocked_by = loser.unblocked_by;
    else if (winner.unblocked_by && loser.unblocked_by) {
      merged.unblocked_by = mergePredecessorRows(winner.unblocked_by, loser.unblocked_by);
    } else if (winner.predecessorRows && !merged.unblocked_by && winner.group === "relation") {
      merged.unblocked_by = winner.predecessorRows;
    }
    // Second reasons survive in both directions (SA14 hand_off keeps relation).
    if (!merged.relation && loser.relation) merged.relation = loser.relation;
    if (!merged.relation && winner.relation) merged.relation = winner.relation;
    if (loser.recovered === true) merged.recovered = true;
    if (winner.recovered === true) merged.recovered = true;
    if (!merged.suffix && loser.suffix) merged.suffix = loser.suffix;
    if (!merged.after && loser.after) merged.after = loser.after;
    if (!merged.label && loser.label) merged.label = loser.label;
    if (!merged.key && loser.key) merged.key = loser.key;
    if (!merged.event && loser.event) merged.event = loser.event;
    return merged;
  };
  for (const mark of successorMarks) {
    if (!mark || !mark.task || !mark.task.path) {
      continue;
    }
    const location = `${mark.task.path}\0${mark.task.line}`;
    const existing = deduped.get(location);
    if (!existing) {
      deduped.set(location, mark);
      continue;
    }
    if (priorityOf(mark) < priorityOf(existing)) {
      deduped.set(location, mergeRelationMarks(mark, existing));
    } else {
      deduped.set(location, mergeRelationMarks(existing, mark));
    }
  }
  const uniqueMarks = [...deduped.values()];
  for (const mark of uniqueMarks) {
    if (!mark.group) {
      mark.group = mark.pullIn ? "project_finished" : "hand_off";
    }
  }

  // Stable keys (§12.2 KEYS). Ordinals derive from the note's full task rows.
  let digestTable = null;
  try {
    digestTable = buildSuccessorNoteDigestTable(noteTexts);
  } catch (error) {
    digestTable = new Map();
  }
  const keyByTask = assignSuccessorOfferKeys(uniqueMarks.map((mark) => mark.task), digestTable);
  // Fallback for cache tasks whose note rows lack the line: assign by digest.
  for (const mark of uniqueMarks) {
    if (!keyByTask.has(mark.task)) {
      if (mark.task.blockId) {
        keyByTask.set(mark.task, `${mark.task.path}#^${String(mark.task.blockId)}`);
      } else {
        keyByTask.set(mark.task, `${mark.task.path}@${successorDigestForTask(mark.task)}`);
      }
    }
  }

  // ORDER (§12.2): group, anchor ledger position, note path, line.
  uniqueMarks.sort(successorOfferOrderCompare);
  const offerNumberByKey = new Map();
  uniqueMarks.forEach((mark, index) => {
    offerNumberByKey.set(keyByTask.get(mark.task), index + 1);
  });

  const appendRow = (row, group) => {
    rows.push(row);
    if (group === "keep_moving") keep_moving.push(row);
    else if (group === "relation") relation_successors.push(row);
    else unblocked.push(row);
    return rows.length - 1;
  };
  const pushRow = (task, rank, extra) => {
    const pullIn = extra.pullIn === true;
    const before = task.rawLine != null ? String(task.rawLine) : null;
    let after = before;
    if (before != null) {
      if (extra.linked) {
        after = extra.after;
      } else if (pullIn) {
        after = projectPullInRewriteLine(before, rank, {
          recoverRank: extra.recoverRank === true,
          markUnblockedLine,
          today,
          isDailyNote: isDailyNotePath(task.path),
          isToday: typeof hasLiveLink === "function" ? hasLiveLink(task) : false,
          isSnoozedToday: () => isSnoozedToday(task) === true,
        });
      } else {
        after = rewriteRecoveredTaskLine(before, rank, {
          markUnblockedLine,
          today,
          isDailyNote: isDailyNotePath(task.path),
          isToday: typeof hasLiveLink === "function" ? hasLiveLink(task) : false,
          isSnoozedToday: () => isSnoozedToday(task) === true,
        });
      }
    }
    const hideRemoved = pullIn && before != null && removeProjectHideTags(before) !== before;
    const isOffer = extra.offer != null;
    if (!isOffer && rank === task.status && !extra.always && !hideRemoved && !extra.linked) {
      return null;
    }
    if (before !== after && after != null) {
      edits.push({ path: task.path, line: task.line, before, after });
    }
    const text = pullIn
      ? projectPullInDisplayText(task, after != null ? after : before)
      : successorDisplayText(task);
    const isRelation = extra.group === "relation" || (extra.offer && extra.offer.group === "relation");
    const row = {
      note_path: task.path,
      block_id: extra.blockId || task.blockId || "",
      line: task.line,
      text,
      previous_status_symbol: task.status,
      previous_status_name: successorStatusName(task.status),
      status_symbol: rank,
      status_name: successorStatusName(rank),
      inbox: typeof isInbox === "function" ? isInbox(task.path) === true : false,
      unblocked_by: extra.predecessorRows || extra.unblocked_by || [],
      link: extra.link || null,
      not_linked: extra.not_linked == null ? null : extra.not_linked,
      trigger: extra.trigger || (pullIn ? "project_empty" : (isRelation ? "relation" : "dependency")),
      hide_removed: hideRemoved,
    };
    if (isOffer) {
      row.offer = extra.offer;
    }
    if (extra.relation) row.relation = extra.relation;
    if (extra.relationAfter && isRelation) row.after = extra.relationAfter;
    else if (extra.after && isRelation && typeof extra.after === "string" && extra.after.includes("#^")) row.after = extra.after;
    if (extra.suffix) row.suffix = extra.suffix;
    if (extra.lane) row.lane = extra.lane;
    if (extra.recovered === true) row.recovered = true;
    return appendRow(row, extra.group || (extra.offer && extra.offer.group));
  };

  const pushRecover = (recover, alwaysReason) => {
    const task = recover.task;
    const pullIn = recover.pullIn === true;
    const rank = recover.raiseToNext
      ? (task.status === "?" || task.status === " " ? "*" : task.status)
      : (task.status === "?" ? (typeof hasLiveLink === "function" && hasLiveLink(task) ? "*" : " ") : task.status);
    const reason = alwaysReason || recover.reason;
    pushRow(task, rank, {
      pullIn,
      recoverRank: pullIn && !recover.raiseToNext,
      always: recover.hideRemoved === true,
      predecessorRows: recover.predecessorRows,
      not_linked: reason,
    });
  };

  // Relation recovery merge (SA15): a project/dependency recovery for a task
  // also offered via relation collapses into the relation offer with
  // recovered:true so no behavior is lost and no duplicate row appears.
  const offeredLocations = new Set(
    uniqueMarks.map((mark) => mark && mark.task && `${mark.task.path}\0${mark.task.line}`),
  );
  for (const recover of recovers) {
    const location = recover && recover.task && `${recover.task.path}\0${recover.task.line}`;
    const offered = uniqueMarks.find((mark) => mark && mark.task && `${mark.task.path}\0${mark.task.line}` === location);
    if (offered && offered.group === "relation") {
      offered.recovered = true;
      if (recover.foldedProject && !offered.foldedProject) offered.foldedProject = recover.foldedProject;
      const extraPredecessors = recover.predecessorRows || [];
      const base = offered.predecessorRows || offered.unblocked_by || [];
      const merged = [...base];
      for (const row of extraPredecessors) {
        if (!merged.some((candidate) => candidate.note_path === row.note_path && candidate.block_id === row.block_id)) {
          merged.push(row);
        }
      }
      offered.predecessorRows = merged;
      continue;
    }
    if (offered) continue;
    pushRecover(recover, false);
  }

  const mintedByNote = new Map();
  const offers = [];
  const typedDefaultDestinations = new Map();
  for (const mark of uniqueMarks) {
    const task = mark.task;
    const key = keyByTask.get(task);
    const group = mark.group || (mark.pullIn ? "project_finished" : "hand_off");
    const requested = successorSelectionPicks(selection, key);
    const noteText = projectNoteTextFor(noteTexts, task.path);
    const placement = successorOfferTypedDestination({
      anchor: mark.anchor,
      implicit: mark.implicit,
      dailyLines: dailyBefore,
      dailyPath,
      task,
      noteText,
      themesApi: successorThemesApi,
      explicitOverride: destinations.get(String(key)),
    });
    const destination = placement.destination;
    const selected = requested && !placement.refusal;
    if (placement.placementOverride && !destinations.has(String(key))) {
      typedDefaultDestinations.set(String(key), placement.placementOverride);
    }
    const needsBlockId = !task.blockId;
    const isRelationMark = group === "relation";
    const relationAfterText = isRelationMark
      ? (mark.afterText || (mark.relation && mark.relation.after && mark.relation.after[0] && mark.relation.after[0].text) || (mark.unblocked_by && mark.unblocked_by[0] && mark.unblocked_by[0].text) || "")
      : null;
    const relationAfter = isRelationMark
      ? (mark.after || (mark.relation && mark.relation.after && mark.relation.after[0]
        ? `${mark.relation.after[0].path}#^${mark.relation.after[0].blockId}`
        : (mark.unblocked_by && mark.unblocked_by[0]
          ? `${mark.unblocked_by[0].note_path}#^${mark.unblocked_by[0].block_id}`
          : null)))
      : null;
    const offer = {
      key: String(key),
      n: offerNumberByKey.get(key) || 0,
      group,
      ...(mark.project || group === "project" ? { project: String(mark.project || task.path) } : {}),
      destination,
      selected,
      block_id_needed: needsBlockId,
      ...(isRelationMark && relationAfter ? { after: relationAfter } : {}),
      ...(isRelationMark && mark.event ? { event: mark.event } : {}),
      ...(isRelationMark && (mark.label || (mark.relation && mark.relation.label)) ? { label: mark.label || mark.relation.label } : {}),
      ...(isRelationMark && mark.key ? { labelKey: mark.key } : {}),
      ...(isRelationMark && relationAfterText ? { afterText: relationAfterText } : {}),
      ...(!isRelationMark && mark.relation && (mark.relation.label || mark.label) ? {
        reason: (() => {
          try {
            const label = mark.relation.label || mark.label || "";
            const target = mark.afterText || (mark.relation.after && mark.relation.after[0] && mark.relation.after[0].text) || (mark.unblocked_by && mark.unblocked_by[0] && mark.unblocked_by[0].text) || "";
            if (typeof relationCopyReason === "function" && label && target) return relationCopyReason(label, target);
            return label && target ? `· ${label} \u201c${target}\u201d` : null;
          } catch (_error) { return null; }
        })(),
      } : {}),
    };
    offers.push({
      key: offer.key, text: successorDisplayText(task), notePath: task.path, status: task.status,
      destination, needsBlockId, group, project: offer.project || null,
      anchor: mark.anchor, implicit: mark.implicit || null, predecessorRows: mark.predecessorRows || mark.unblocked_by || [],
      task, line: task.line,
      placementRefusal: placement.refusal,
      ...(noteText ? { noteText } : {}),
      ...(isRelationMark ? {
        after: relationAfter,
        afterText: relationAfterText,
        event: mark.event || (mark.relation && mark.relation.event) || null,
        label: mark.label || (mark.relation && mark.relation.label) || null,
        labelKey: mark.key || (mark.relation && mark.relation.key) || null,
        suffix: mark.suffix || null,
        lane: mark.lane || (task.status === "*" ? "Next" : "Ready"),
        reason: mark.relation ? `· ${mark.relation.label || mark.label || ""} \u201c${mark.afterText || relationAfterText || ""}\u201d` : (mark.label && relationAfterText ? `· ${mark.label} \u201c${relationAfterText}\u201d` : null),
        relation: mark.relation || null,
      } : {}),
      ...(mark.recovered === true ? { recovered: true } : {}),
      ...(mark.suffix ? { suffix: mark.suffix } : {}),
      ...(!isRelationMark && mark.relation ? {
        reason: (() => {
          try {
            const label = mark.relation.label || mark.label || "";
            const target = mark.afterText || (mark.relation.after && mark.relation.after[0] && mark.relation.after[0].text) || "";
            if (typeof relationCopyReason === "function" && label && target) return relationCopyReason(label, target);
            return null;
          } catch (_error) { return null; }
        })(),
        relation: mark.relation,
      } : {}),
    });
    if (!selected) {
      if (group === "keep_moving") {
        appendRow({
          note_path: task.path,
          block_id: task.blockId || "",
          line: task.line,
          text: successorDisplayText(task),
          previous_status_symbol: task.status,
          previous_status_name: successorStatusName(task.status),
          status_symbol: task.status,
          status_name: successorStatusName(task.status),
          inbox: typeof isInbox === "function" ? isInbox(task.path) === true : false,
          unblocked_by: mark.predecessorRows || [],
          link: null,
          not_linked: "not_selected",
          trigger: "last_planned",
          hide_removed: false,
          offer: { ...offer, selected: false },
        }, "keep_moving");
        continue;
      }
      // Unpicked: recover exactly as today's recover rule (WRITE rule kept),
      // no mint, no link, no stamp. Emitted even when unchanged (SO8).
      const rank = mark.pullIn && mark.raiseToNext
        ? (task.status === "?" || task.status === " " ? "*" : task.status)
        : (task.status === "?" ? (typeof hasLiveLink === "function" && hasLiveLink(task) ? "*" : " ") : task.status);
      const before = task.rawLine != null ? String(task.rawLine) : null;
      let after = before;
      if (before != null) {
        if (mark.pullIn) {
          after = projectPullInRewriteLine(before, rank, {
            recoverRank: true,
            markUnblockedLine,
            today,
            isDailyNote: isDailyNotePath(task.path),
            isToday: typeof hasLiveLink === "function" ? hasLiveLink(task) : false,
            isSnoozedToday: () => isSnoozedToday(task) === true,
          });
        } else {
          after = rewriteRecoveredTaskLine(before, rank, {
            markUnblockedLine,
            today,
            isDailyNote: isDailyNotePath(task.path),
            isToday: typeof hasLiveLink === "function" ? hasLiveLink(task) : false,
            isSnoozedToday: () => isSnoozedToday(task) === true,
          });
        }
      }
      const hideRemoved = mark.pullIn === true && before != null && removeProjectHideTags(before) !== before;
      if (before !== after && after != null) {
        edits.push({ path: task.path, line: task.line, before, after });
      }
      const text = mark.pullIn ? projectPullInDisplayText(task, after != null ? after : before) : successorDisplayText(task);
      const isRelationUnpicked = group === "relation";
      const unpickedRow = {
        note_path: task.path,
        block_id: task.blockId || "",
        line: task.line,
        text,
        previous_status_symbol: task.status,
        previous_status_name: successorStatusName(task.status),
        status_symbol: rank,
        status_name: successorStatusName(rank),
        inbox: typeof isInbox === "function" ? isInbox(task.path) === true : false,
        unblocked_by: mark.predecessorRows || mark.unblocked_by || [],
        link: null,
        not_linked: requested && placement.refusal ? placement.refusal : "not_selected",
        trigger: mark.pullIn ? "project_empty" : (isRelationUnpicked ? "relation" : (mark.trigger || "dependency")),
        hide_removed: hideRemoved,
        offer: { ...offer, selected: false },
      };
      // Relation-only unselected rows write no mint/link/stamp; recovery
      // edits above are retained (SA15) and the row lives in
      // relation_successors with its relation identity for the picker.
      if (isRelationUnpicked) {
        if (mark.relation) unpickedRow.relation = mark.relation;
        else if (mark.label || mark.key || mark.event || mark.after) {
          unpickedRow.relation = {
            label: mark.label || "",
            key: mark.key || "",
            event: mark.event || "",
            after: mark.relation && mark.relation.after ? mark.relation.after : (mark.after ? [{ path: String(mark.after).split("#^")[0] || "", blockId: String(mark.after).split("#^")[1] || "", text: mark.afterText || "" }] : []),
          };
        }
        if (offer.after) unpickedRow.after = offer.after;
        else if (mark.after) unpickedRow.after = mark.after;
        if (mark.suffix) unpickedRow.suffix = mark.suffix;
        if (mark.lane) unpickedRow.lane = mark.lane;
        else unpickedRow.lane = task.status === "*" ? "Next" : "Ready";
        if (mark.recovered === true) unpickedRow.recovered = true;
        // Relation unselected never mints: drop any recovery edit that
        // would create a block ID (SA26 idless sources stay idless).
        for (let index = edits.length - 1; index >= 0; index -= 1) {
          const edit = edits[index];
          if (edit && edit.path === task.path && edit.line === task.line && typeof edit.after === "string" && /\^[A-Za-z0-9_-]+\s*$/.test(edit.after) && !/\^[A-Za-z0-9_-]+\s*$/.test(task.rawLine || "")) {
            // Keep project-tag recovery but drop minted IDs on unpicked relation rows.
            const stripped = String(edit.after).replace(/\s*\^[A-Za-z0-9_-]+\s*$/, "");
            if (stripped !== String(task.rawLine || "")) edit.after = stripped;
            else edits.splice(index, 1);
          }
        }
      } else if (mark.relation) {
        // Second reason survives on non-relation rows (SA14 hand_off keeps relation).
        unpickedRow.relation = mark.relation;
      }
      appendRow(unpickedRow, group);
      continue;
    }
    // Picked (§12.4 PICK): raise Ready/Blocked to Next without demoting
    // Next/Pending, mint only when necessary, strip the project tag, apply
    // an eligible guarded retarget theme, then stamp freshness through
    // ledger-tools. One guarded edit per task line.
    const rank = task.status === "?" || task.status === " " ? "*" : task.status;
    let blockId = task.blockId || "";
    let blockIdCreated = false;
    const before = task.rawLine != null ? String(task.rawLine) : null;
    let sourceNoteText = "";
    try {
      if (task.path === dailyPath && Array.isArray(successorDailyLines)) {
        sourceNoteText = successorDailyLines.join("\n");
      } else {
        sourceNoteText = noteTexts instanceof Map
          ? String(noteTexts.get(task.path) ?? "")
          : String(noteTexts[task.path] ?? "");
      }
    } catch (error) {
      sourceNoteText = "";
    }
    let successorThemeChanged = false;
    let successorThemeAction = null;
    let successorThemeName = null;
    let successorThemeSuggestionChanged = false;
    let successorThemeDestinationName = null;
    let successorThemeMergeName = null;
    let successorThemeMergeBaseName = null;
    const successorEarlyOverride = (() => {
      try {
        return normalizeSuccessorPickDestination(destinations.get(String(key)));
      } catch (_error) {
        return null;
      }
    })();
    const applySuccessorThemeToRaised = (raised) => {
      if (raised == null || typeof raised !== "string") {
        return raised;
      }
      if (!successorEarlyOverride || !successorThemesApi) {
        return raised;
      }
      let write = null;
      try {
        write = resolveSuccessorThemeWrite({
          override: successorEarlyOverride,
          task,
          noteTexts,
          dailyLines: successorDailyLines,
          dailyPath,
          themesApi: successorThemesApi,
          ledgerApi: successorLedgerApi,
        });
      } catch (_error) {
        return raised;
      }
      if (!write) {
        return raised;
      }
      if (write.suggestionChanged === true) {
        successorThemeSuggestionChanged = true;
        return raised;
      }
      if (typeof write.mergeName === "string" && write.mergeName) {
        successorThemeMergeName = write.mergeName;
        successorThemeMergeBaseName = write.mergeBaseName || null;
        successorThemeDestinationName = write.destinationThemeName || write.mergeName;
        return raised;
      }
      if (write.themeEdit && typeof write.themeEdit.apply === "function") {
        try {
          const next = write.themeEdit.apply(raised);
          if (typeof next === "string" && next !== raised) {
            successorThemeChanged = true;
            successorThemeAction = write.themeEdit.action === "clear" ? "clear" : "set";
            successorThemeName = typeof write.themeEdit.name === "string" && write.themeEdit.name
              ? write.themeEdit.name
              : null;
            successorThemeDestinationName = typeof write.destinationThemeName === "string" && write.destinationThemeName
              ? write.destinationThemeName
              : null;
            return next;
          }
        } catch (_error) {
          return raised;
        }
      }
      return raised;
    };
    let after = before;
    if (before != null) {
      if (mark.pullIn) {
        let raised = projectPullInRewriteLine(before, rank, {
          recoverRank: false,
          markUnblockedLine,
          today,
          isDailyNote: isDailyNotePath(task.path),
          isToday: true,
          isSnoozedToday: () => isSnoozedToday(task) === true,
        });
        if (raised == null) {
          raised = before;
        }
        raised = applySuccessorThemeToRaised(raised);
        after = applyFreshStampLine(
          raised != null ? raised : before,
          stampLine,
          today,
          { content: sourceNoteText, line: task.line },
        );
      } else {
        if (!blockId) {
          if (!mintedByNote.has(task.path)) {
            let stagedText = "";
            try {
              stagedText = noteTexts instanceof Map ? noteTexts.get(task.path) : noteTexts[task.path];
            } catch (error) {
              stagedText = "";
            }
            mintedByNote.set(task.path, collectSuccessorUsedIds(stagedText ?? ""));
          }
          const used = mintedByNote.get(task.path);
          blockId = mintBlockId(cleanDescription(successorBodyAfterStatusBox(task.rawLine || ""), task.globalFilter || "#task"), used);
          used.add(blockId);
          blockIdCreated = true;
        }
        let raised = replaceTaskStatusSymbol(before, rank);
        // Strip the inherited project tag per PDC3 without touching own
        // reasons (schedules/IDs/dependency fields never change here).
        raised = stripProjectBlockedResidentTag(raised);
        raised = applySuccessorThemeToRaised(raised);
        if (blockIdCreated) {
          raised = `${raised.replace(/\s+$/, "")} ^${blockId}`;
        }
        after = applyFreshStampLine(raised, stampLine, today, {
          content: sourceNoteText,
          line: task.line,
        });
      }
    } else if (!blockId && !mark.pullIn) {
      if (!mintedByNote.has(task.path)) {
        mintedByNote.set(task.path, collectSuccessorUsedIds(""));
      }
      const used = mintedByNote.get(task.path);
      blockId = mintBlockId(cleanDescription(successorBodyAfterStatusBox(task.rawLine || ""), task.globalFilter || "#task"), used);
      used.add(blockId);
      blockIdCreated = true;
    }
    const rowIndex = pushRow(task, rank, {
      pullIn: mark.pullIn === true,
      group,
      trigger: mark.trigger || (group === "relation" ? "relation" : undefined),
      linked: true,
      after,
      blockId,
      predecessorRows: mark.predecessorRows || mark.unblocked_by,
      unblocked_by: mark.unblocked_by || mark.predecessorRows,
      relation: mark.relation || undefined,
      relationAfter: mark.after,
      suffix: mark.suffix,
      lane: mark.lane,
      recovered: mark.recovered,
      not_linked: null,
      link: {
        day_file: dailyPath,
        entry_name: destination.entry_name || "",
        entry_line: null,
        entry_created: false,
        next_up: false,
        line: null,
        block_link: successorLinkText(task.path, blockId, dailyPath, basenameCounts),
        block_id_created: blockIdCreated,
      },
      offer: { ...offer, selected: true },
    });
    // Fix the queued edit to the consolidated pick line (pushRow queued the
    // pre-stamp line for non-pullIn picks via extra.after pre-mint? No: we
    // passed the stamped line, so the edit is already consolidated. For
    // pullIn picks the rewrite+stamp line is likewise consolidated.)
    if (rowIndex != null) {
      if (mark.relation && !rows[rowIndex].relation) rows[rowIndex].relation = mark.relation;
      if (group === "relation") {
        if (offer.after && !rows[rowIndex].after) rows[rowIndex].after = offer.after;
        else if (mark.after && !rows[rowIndex].after) rows[rowIndex].after = mark.after;
        if (mark.suffix && !rows[rowIndex].suffix) rows[rowIndex].suffix = mark.suffix;
        if (!rows[rowIndex].lane) rows[rowIndex].lane = task.status === "*" ? "Next" : "Ready";
        if (mark.recovered === true) rows[rowIndex].recovered = true;
      }
      if (successorThemeMergeName && rows[rowIndex].link) {
        rows[rowIndex].link.entry_name = successorThemeMergeName;
      }
      if (successorThemeChanged || successorThemeSuggestionChanged) {
        rows[rowIndex].theme_changed = successorThemeChanged === true;
        rows[rowIndex].theme_action = successorThemeAction;
        rows[rowIndex].theme_name = successorThemeName;
        rows[rowIndex].theme_destination_name = successorThemeDestinationName;
        rows[rowIndex].theme_suggestion_changed = successorThemeSuggestionChanged === true;
      }
      const placement = {
        key: String(key),
        rowIndex,
        anchor: mark.anchor,
        implicit: mark.implicit || null,
        blockLink: rows[rowIndex].link.block_link,
      };
      // Per-row destination override (§12.13): validated here so a stale
      // shape from an older picker falls back to the planned anchor.
      // Reuse the early override already used for the theme decision so the
      // insertion planner consumes the same resolved name.
      const override = successorEarlyOverride
        || normalizeSuccessorPickDestination(destinations.get(String(key)))
        || typedDefaultDestinations.get(String(key));
      if (override) {
        placement.override = successorThemeMergeName
          ? (override.kind === "existing"
            ? { ...override, mergedName: successorThemeMergeName }
            : { ...override, mergedName: successorThemeMergeName })
          : override;
      }
      if (successorThemeMergeName) {
        placement.mergeName = successorThemeMergeName;
        placement.mergeBaseName = successorThemeMergeBaseName;
      }
      placements.push(placement);
    }
  }

  // Placements already in ORDER (offers sorted); keep that order for the
  // insertion planner.
  coalesceSuccessorLandingNames(placements, rows, successorThemesApi);
  const result = {
    unblocked,
    keep_moving,
    rows,
    still_blocked: stillBlocked,
    edits,
    placements,
    unblocked_check: "checked",
    offers,
    foldedByProject,
    projectHeaders,
  };
  // Relation fields are additive and omitted when the gate did not run or
  // no relation row applies (§12.5). Unavailable is reported even with no rows.
  if (relationScanInput || relationCheckInput === "unavailable") {
    // Expand projected held (key/reason/label/after/event) into full
    // relation_held rows with task identity and relation objects for the
    // v3 picker and notice layers (§12.5, §12.18). already_planned stays
    // display:false (JSON-only, silent in UI).
    const buildRelationHeldRows = (projected) => {
      const out = [];
      for (const entry of Array.isArray(projected) ? projected : []) {
        if (!entry || !entry.key) continue;
        let parsed = null;
        try {
          parsed = typeof relationParseIdentityKey === "function"
            ? relationParseIdentityKey(entry.key)
            : null;
        } catch (_error) { parsed = null; }
        const notePath = (parsed && parsed.path) || String(entry.key).split("#")[0] || "";
        const blockId = (parsed && parsed.blockId) || "";
        const line = parsed && Number.isInteger(parsed.line) ? parsed.line : null;
        let targetPath = "";
        let targetBlockId = "";
        let targetText = "";
        if (typeof entry.after === "string" && entry.after) {
          try {
            const target = typeof relationParseIdentityKey === "function"
              ? relationParseIdentityKey(entry.after)
              : null;
            if (target) {
              targetPath = target.path || "";
              targetBlockId = target.blockId || "";
            }
          } catch (_error) {}
          if (!targetPath) {
            const hash = String(entry.after).indexOf("#^");
            if (hash >= 0) {
              targetPath = String(entry.after).slice(0, hash);
              targetBlockId = String(entry.after).slice(hash + 2);
            } else {
              targetPath = String(entry.after);
            }
          }
          // Resolve target display text from the staged notes when possible.
          try {
            if (typeof relationLookupTask === "function" && targetPath) {
              const found = relationLookupTask(targetPath, targetBlockId, null, noteTexts);
              if (found && found.lineText) {
                targetText = typeof successorDisplayText === "function"
                  ? successorDisplayText(found)
                  : String(found.lineText || "");
              }
            }
          } catch (_error) {}
          if (!targetText) {
            for (const mark of uniqueMarks) {
              if (mark && mark.group === "relation" && mark.after === entry.after && mark.afterText) {
                targetText = String(mark.afterText);
                break;
              }
            }
          }
        }
        const waitsForText = Array.isArray(entry.waits_for_text)
          ? entry.waits_for_text.slice()
          : (Array.isArray(entry.waits_for) ? entry.waits_for.map((key) => {
            try {
              const identity = relationParseIdentityKey(String(key));
              const target = identity && relationLookupTask(identity.path, identity.blockId, identity.line, noteTexts);
              const text = target && target.lineText
                ? successorDisplayText(target)
                : "";
              return text || String(identity && identity.path || key).split("/").pop().replace(/\.md$/i, "") || "task";
            } catch (_error) {
              return String(key || "task").split("/").pop().replace(/\.md$/i, "") || "task";
            }
          }) : []);
        const row = {
          note_path: notePath,
          block_id: blockId,
          ...(Number.isInteger(line) ? { line } : {}),
          text: String(entry.text || ""),
          reason: String(entry.reason || ""),
          ...(entry.display === false ? { display: false } : {}),
          ...(entry.waits_on != null ? { waits_on: entry.waits_on } : {}),
          ...(entry.scheduled ? { scheduled: entry.scheduled } : {}),
          ...(entry.project ? { project: entry.project } : {}),
          ...(Array.isArray(entry.waits_for) ? { waits_for: entry.waits_for.slice() } : {}),
          ...(waitsForText.length > 0 ? { waits_for_text: waitsForText } : {}),
          ...relationHeldAgentFields(entry),
          relation: {
            label: String(entry.label || ""),
            key: String(entry.labelKey || entry.label || "").toLowerCase(),
            event: String(entry.event || ""),
            after: targetPath ? [{ note_path: targetPath, block_id: targetBlockId, text: targetText }] : [],
          },
        };
        out.push(row);
      }
      return out;
    };
    const fullHeld = buildRelationHeldRows(relationHeldInput);
    if (relation_successors.length > 0) result.relation_successors = relation_successors;
    else if (relationCheckInput === "unavailable") result.relation_successors = [];
    if (fullHeld.length > 0) result.relation_held = fullHeld;
    else if (relationCheckInput === "unavailable") result.relation_held = [];
    else if (relation_successors.length === 0 && fullHeld.length === 0) {
      // Edge-free gestures omit relation fields entirely.
    } else {
      result.relation_held = fullHeld;
    }
    if (relationCheckInput === "unavailable") result.relation_check = "unavailable";
    else if (relation_successors.length > 0 || fullHeld.length > 0) result.relation_check = "checked";
    if (relationCheckInput === "unavailable" && Array.isArray(context.relationLabels) && context.relationLabels.length > 0) {
      result.relation_labels = context.relationLabels.map((label) => String(label));
    }
    if (result.relation_check && !result.relation_successors && !result.relation_held && relation_successors.length === 0 && relationCheckInput !== "unavailable") {
      delete result.relation_held;
      delete result.relation_check;
    }
  }
  return result;
}
