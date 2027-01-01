// Scope-aware planning for the Task Wikilink Picker.

function taskWikilinkScopeEmptyMessage(query, showClosed, otherCount, totalTasks) {
  const shown = String(query || "").trim();
  const key = closedScopeToggleHint(showClosed).split(" ")[0];
  if (otherCount > 0) {
    const prefix = shown
      ? `No ${showClosed ? "closed" : "open"} tasks match “${shown}”`
      : `No ${showClosed ? "closed" : "open"} tasks`;
    return `${prefix} · ${key} shows ${formatTaskWikilinkCount(otherCount)} ${showClosed ? "open" : "closed"}`;
  }
  if (!shown && !totalTasks) return "No tasks in this vault yet";
  return shown ? `No tasks match “${shown}”` : `No ${showClosed ? "closed" : "open"} tasks in this vault yet`;
}


function buildTaskWikilinkPickerPlan(input) {
  const options = input || {};
  const query = String(options.query || "");
  const ownerPath = options.ownerPath || (options.source && options.source.sourcePath) || null;
  const allRows = Array.isArray(options.rows) ? options.rows : [];
  const pomodoroMode = Boolean(options.pomodoroContext);
  const scope = pomodoroMode ? "open" : options.scope === "open" || options.scope === "closed"
    ? options.scope
    : "mixed";
  const showClosed = scope === "closed";
  const poolRows = pomodoroMode
    ? allRows.filter((row) => row && row.open)
    : scope === "open"
      ? allRows.filter((row) => row && !isClosedOrArchivedTask(row))
      : showClosed
        ? allRows.filter(isClosedOrArchivedTask)
        : allRows;
  const ranked = showClosed
    ? orderClosedTaskWikilinks(poolRows, query)
    : taskWikilinkSelectableRows(poolRows, query, ownerPath);
  const otherRows = scope === "open"
    ? orderClosedTaskWikilinks(allRows, query)
    : scope === "closed"
      ? taskWikilinkSelectableRows(allRows.filter((row) => !isClosedOrArchivedTask(row)), query, ownerPath)
      : [];
  const raisedRows = pomodoroMode && options.pomodoroRaised && Array.isArray(options.pomodoroRaised.rows)
    ? options.pomodoroRaised.rows.filter((row) => row && row.open)
    : [];
  const raisedKeys = new Set(raisedRows.map(taskWikilinkRowKey));
  const requestedSelectedKey = options.selectedKey ||
    (raisedRows.length ? taskWikilinkRowKey(raisedRows[0]) : null);
  const selectedCandidate = ranked.find((row) => taskWikilinkRowKey(row) === requestedSelectedKey) ||
    raisedRows.find((row) => taskWikilinkRowKey(row) === requestedSelectedKey) ||
    ranked[0] || null;
  const previousDailyPath =
    options.previousDailyPath ||
    previousDailyNotePath(
      allRows.map((row) => row.notePath),
      options.now || new Date(),
    );
  const noteKind = {
    inboxPaths: options.inboxPaths || null,
    isInboxNote: options.isInboxNote || null,
    prjPaths: options.prjPaths || collectTaskWikilinkPrjPaths(allRows),
  };
  const context = {
    ownerPath,
    partnerPath: ideaNotePartnerPath(ownerPath),
    noteLabels: new Map(),
    query,
    narrow: Boolean(options.narrow),
    blockIdsByPath: options.blockIdsByPath || new Map(),
    noteKind,
    pomodoroMode,
    closedScope: showClosed,
    now: options.now || new Date(),
    pomodoroDetail: options.pomodoroDetail || null,
    selectedRowKey: selectedCandidate ? taskWikilinkRowKey(selectedCandidate) : null,
    guardOptions: {
      previousDailyPath,
      source: options.source || null,
      pomodoroGuards: options.pomodoroGuards || null,
    },
  };
  const filtered = Boolean(String(query).trim());
  // A filtered list is one flat ranking: completed history interleaves
  // by score (keeping its completed styling), so it gets no divider.
  let ordinaryItems = filtered
    ? ranked
        .filter((row) => !raisedKeys.has(taskWikilinkRowKey(row)))
        .map((row) => buildTaskWikilinkRowItem(row, context))
    : showClosed
      ? ranked
          .filter((row) => !raisedKeys.has(taskWikilinkRowKey(row)))
          .map((row) => buildTaskWikilinkRowItem(row, context))
    : buildTaskWikilinkGroupedItems(
        ranked.filter((row) => !raisedKeys.has(taskWikilinkRowKey(row))),
        context,
      );
  const pinnedItems = raisedRows.length
    ? [
        {
          kind: "section",
          id: "raised",
          label: `Raised for ${options.pomodoroRaised.taskTitle || "this task"}`,
          sticky: true,
          variant: "raised",
        },
        ...raisedRows.map((row) => buildTaskWikilinkRowItem(row, context)),
      ]
    : [];
  const plannedItems = [...pinnedItems, ...ordinaryItems];

  const selectedKey = requestedSelectedKey;
  const selectable = plannedItems.filter((item) => item.kind === "row");
  let selectedIndex = 0;
  if (selectedKey) {
    const found = selectable.findIndex((item) => item.key === selectedKey);
    if (found !== -1) {
      selectedIndex = found;
    }
  }
  if (selectable.length === 0) {
    selectedIndex = 0;
  } else {
    selectedIndex = Math.min(Math.max(selectedIndex, 0), selectable.length - 1);
  }
  const selected = selectable[selectedIndex] || null;
  let rowLimit =
    Number.isInteger(options.rowLimit) && options.rowLimit > 0
      ? options.rowLimit
      : TASK_WIKILINK_PICKER_WINDOW;
  if (options.renderAll) {
    rowLimit = selectable.length || TASK_WIKILINK_PICKER_WINDOW;
  } else if (selectedIndex + 1 > rowLimit) {
    rowLimit = Math.ceil((selectedIndex + 1) / TASK_WIKILINK_PICKER_WINDOW) * TASK_WIKILINK_PICKER_WINDOW;
  }
  const windowed = windowTaskWikilinkItems(plannedItems, rowLimit);
  const progress = options.progress || { ready: true, scanned: 0, total: 0 };
  const indexing = progress.ready
    ? null
    : {
        scanned: progress.scanned || 0,
        total: progress.total || 0,
        text: taskWikilinkIndexingText(progress.scanned || 0, progress.total || 0),
      };
  const sourcePath = (options.source && options.source.sourcePath) || ownerPath || "";
  const totalVaultRows = poolRows.length;
  const pomodoroContext = options.pomodoroContext;
  return {
    header: {
      iconText: pomodoroMode ? "🍅" : "((",
      title: pomodoroMode ? "Link a task to this Pomodoro" : TASK_WIKILINK_PICKER_TITLE,
      subtitle: pomodoroMode
        ? `${pomodoroContext.title} · ${pomodoroContext.range || "planned"} · Ready tasks become Next`
        : scope === "open"
          ? `searching ${formatTaskWikilinkCount(poolRows.length)} open tasks`
          : showClosed
            ? `searching ${formatTaskWikilinkCount(poolRows.length)} closed tasks · newest first`
            : `Inserts [[note#^id]] in ${taskWikilinkSourceBasename(sourcePath) || "this note"}`,
      scopePill: showClosed ? "✓ Closed" : null,
    },
    search: {
      placeholder: TASK_WIKILINK_PICKER_PLACEHOLDER,
      countText: indexing
        ? indexing.text
        : pomodoroMode
          ? `${formatTaskWikilinkCount(selectable.length)}${String(query).trim() ? ` of ${formatTaskWikilinkCount(totalVaultRows)}` : ""} open tasks`
          : taskWikilinkCountText(selectable.length, totalVaultRows, String(query).trim()),
      indexing,
    },
    items: windowed.items.map((item) => {
      if (item.kind !== "row") {
        return item;
      }
      return {
        ...item,
        selected: selected ? item.key === selected.key : false,
      };
    }),
    window: {
      rowLimit,
      renderedRows: windowed.renderedRows,
      totalRows: windowed.totalRows,
      canExtend: windowed.canExtend,
      exhausted: windowed.exhausted,
      windowSize: TASK_WIKILINK_PICKER_WINDOW,
    },
    empty:
      selectable.length === 0
      ? { message: pomodoroMode
          ? (String(query || "").trim() ? `No open tasks match "${String(query).trim()}" · try fewer words` : "No open tasks in this vault yet")
          : scope === "open" || scope === "closed"
            ? taskWikilinkScopeEmptyMessage(query, showClosed, otherRows.length, allRows.length)
            : taskWikilinkEmptyMessage(query, totalVaultRows),
        toggleScope: !pomodoroMode && (scope === "open" || scope === "closed") && otherRows.length > 0
          ? {
              label: `${closedScopeToggleHint(showClosed).split(" ")[0]} shows ${formatTaskWikilinkCount(otherRows.length)} ${showClosed ? "open" : "closed"}`,
              count: otherRows.length,
            }
          : null }
        : null,
    detail: taskWikilinkDetailPlan(selected, context),
    footer: {
      hints: [
        ...taskWikilinkFooterHints(!String(query).trim(), Boolean(options.narrow)),
        ...(!pomodoroMode && (scope === "open" || scope === "closed")
          ? [{
              keys: [closedScopeToggleHint(showClosed).split(" ")[0]],
              label: `show ${showClosed ? "open" : "closed"}`,
              action: "scope-toggle",
            }]
          : []),
      ],
      warningNote: options.warningNote || null,
    },
    live: {
      count: indexing
        ? indexing.text
        : `${formatTaskWikilinkCount(selectable.length)} of ${formatTaskWikilinkCount(totalVaultRows)} ${pomodoroMode ? "open " : ""}tasks`,
      selected: selected
        ? `${selected.displayText}${selected.agent ? `, agent ${selected.agent.id}` : ""}`
        : "",
    },
    banner: options.pomodoroRaised ? options.pomodoroRaised.banner || null : null,
    selected,
    selectedIndex,
    selectableKeys: selectable.map((item) => item.key),
    query,
    scope,
    narrow: Boolean(options.narrow),
    listId: TASK_WIKILINK_PICKER_LIST_ID,
  };
}

