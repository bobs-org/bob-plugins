// The agent ID that matched a search, in every picker of this plugin: one
// index per open picker (014e), and one mark after a row's title.

// Read the agent IDs as a picker opens and repaint it when they change. A
// picker that moves between stages opens them once.
function openPickerAgentIds(modal, plugin, repaint) {
  if (modal.agentIds) return;
  modal.agentIds = openTaskAgentIdIndex(plugin);
  modal.closeAgentIds = modal.agentIds.subscribe(repaint);
}

function closePickerAgentIds(modal) {
  if (modal.closeAgentIds) modal.closeAgentIds();
  modal.closeAgentIds = null;
  modal.agentIds = null;
}

// Repaint with the highlight kept on its row, wherever that row now is.
function repaintPickerRows(modal, keyOf) {
  if (!modal.resultsEl) return;
  const selected = modal.visibleItems && modal.visibleItems[modal.selectedIndex];
  const key = selected ? keyOf(selected) : null;
  modal.renderResults();
  const index = key === null ? -1 : modal.visibleItems.findIndex((item) => keyOf(item) === key);
  if (index !== -1 && index !== modal.selectedIndex) {
    modal.selectedIndex = index;
    modal.renderResults();
  }
}

// A row's title element. With a matched agent ID it shares its line with the
// mark: a robot (drawn by the stylesheet), then the ID with its matched part
// highlighted. Without one the row is as it always was.
function createPickerTitle(parentEl, cls, agent) {
  if (!agent) return parentEl.createDiv({ cls });
  const lineEl = parentEl.createDiv({ cls: "bob-picker-title-line" });
  const titleEl = lineEl.createDiv({ cls });
  const agentEl = lineEl.createSpan({
    cls: "bob-picker-agent",
    attr: { role: "img", "aria-label": `agent ${agent.id}` },
  });
  for (const part of taskAgentIdParts(agent)) {
    agentEl.createSpan({ cls: part.match ? "bob-cnp-hl" : "", text: part.text });
  }
  return titleEl;
}

// The rest is for the Task Card's task stages: Depends on, Blocks, Links to,
// Linked from, and the current note's own list when the vault can't be read.

function openTaskStageAgentIds(modal) {
  openPickerAgentIds(modal, modal.plugin, () => {
    if (modal.isLocalTaskStage()) repaintPickerRows(modal, bulletPropertyTaskMarkKey);
  });
}

function taskStageItemAgentIds(modal, item) {
  return modal.agentIds
    ? modal.agentIds.agentIdsForTask({
        path: item.path || modal.filePath,
        blockId: item.blockId || item.existingBlockId,
        rawLine: item.rawLine,
      })
    : [];
}

function matchLocalTaskItem(modal, item, query) {
  const text = modal.agentIds ? modal.agentIds.searchText(item.searchText) : item.searchText;
  return matchTaskAgentQuery(taskStageItemAgentIds(modal, item), query, (typed) =>
    fuzzyMatchesText(text, typed) ? 0 : null);
}

// The current note's tasks for a query: a strong agent-ID match first, then
// the note's order.
function filterLocalTaskItems(modal, query) {
  return modal.items
    .map((item) => ({ item, match: matchLocalTaskItem(modal, item, query) }))
    .filter(({ match }) => match !== null)
    .sort((left, right) => compareTaskAgentMatches(left.match, right.match))
    .map(({ item }) => item);
}

// The agent ID a listed row shows for the query, or null.
function matchedTaskStageAgent(modal, item, query) {
  const ids = query ? taskStageItemAgentIds(modal, item) : [];
  if (ids.length === 0) return null;
  const match = modal.vaultStage
    ? matchTaskAgentTerms(ids, taskAgentIdTerms(query), (term) =>
        dependencyStageTermTier(item, term, modal.agentIds))
    : matchLocalTaskItem(modal, item, query);
  return match ? match.agent : null;
}
