// How the Send task to… picker looks. The rows come from 252, and the state
// they show (`place`, `work`, `armed`, `message`) belongs to the modal in 253.
// The strip between the rows and the status line is in 252b. The rows inside a
// note's tasks are in 252c.
const SEND_TASK_DRAWER_RE = /^[-*+][ \t]+(?:[^\s*]+[ \t]+)?\*\*[A-Z][A-Z -]*:\*\*/u;

// The task's own notes: its direct bullets, without drawers such as
// DEPENDS ON, which stay behind.
function countSendTaskNotes(ranges) {
  let count = 0;
  for (const range of Array.isArray(ranges) ? ranges : []) {
    const bullets = (Array.isArray(range.lines) ? range.lines.slice(1) : [])
      .map((line) => /^([ \t]*)([-*+][ \t]+\S.*)$/.exec(line))
      .filter(Boolean);
    if (bullets.length === 0) continue;
    const indent = Math.min(...bullets.map((match) => match[1].length));
    count += bullets.filter((match) =>
      match[1].length === indent && !SEND_TASK_DRAWER_RE.test(match[2])).length;
  }
  return count;
}

function formatSendTaskTitle(session) {
  const count = session.discovery.actualCount;
  return count > 1 ? `Send ${count} tasks to…` : "Send task to…";
}

// Links read as their text: `[[ref/paper|Paper]]` is Paper.
function sendTaskPlainText(rawLine) {
  return cleanTaskDisplayText(rawLine)
    .replace(/\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g, (_link, target, alias) =>
      alias || target.replace(/^.*\//, ""))
    .replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, "$1");
}

// `Try the noodle place · 2 notes`. A reading that moves takes its reference
// along; filing leaves both where they are, so only a move says that.
function formatSendTaskSubtitle(session, options = {}) {
  const { discovery } = session;
  const first = discovery.targets && discovery.targets[0];
  const parts = [];
  if (first) {
    const more = discovery.actualCount - 1;
    const title = sendTaskPlainText(first.rawLine).replace(PROJECT_LIFECYCLE_TAG_GLOBAL_RE, "$1");
    parts.push(title.trim() + (more > 0 ? ` and ${more} more` : ""));
  }
  const notes = countSendTaskNotes(session.ranges);
  if (notes > 0) parts.push(formatCountLabel(notes, "note"));
  if (discovery.clamped === true) {
    parts.push(`requested ${discovery.requestedCount}; reached end of note`);
  }
  if (session.referenceFollows === true && options.place !== true && !discovery.moveRefusal) {
    parts.push("📖 reference follows");
  }
  if (discovery.moveRefusal && options.place !== true) {
    parts.push("a project's own task can't move");
  }
  return parts.join(" · ");
}

function appendSendTaskOutcome(rowEl, group, text) {
  rowEl.createDiv({ cls: `bob-cnp-send-outcome is-${group}`, text });
}

function appendSendTaskText(rowEl, title, path, query, agent = null) {
  const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
  appendHighlighted(createPickerTitle(textEl, "bob-cnp-row-title", agent), title, query);
  if (path) {
    appendHighlighted(textEl.createDiv({ cls: "bob-cnp-row-path" }), path, query);
  }
}

function renderSendTaskNoteRow(row, rowEl, query) {
  const { noteInfo } = row.note;
  const variant = noteInfo && noteInfo.decorated ? noteInfo.variant : "muted";
  const iconEl = rowEl.createDiv({ cls: `bob-cnp-row-icon is-status-${variant}` });
  applyIcon(iconEl, (noteInfo && noteInfo.icon) || "file-text");
  appendSendTaskText(rowEl, row.name, row.path, query);
  if (row.detail) {
    const badges = rowEl.createDiv({ cls: "bob-cnp-row-badges" });
    const badge = badges.createDiv({
      cls: `bob-cnp-row-status is-status-${row.note.thisNote ? "muted" : variant}`,
    });
    appendHighlighted(badge, row.detail, query);
  }
  appendSendTaskOutcome(rowEl, "note", row.action === "open" ? `${row.outcome} ›` : row.outcome);
}

// A section, a task, a drawer, or a new block ID.
function renderSendTaskPlaceRow(row, rowEl, query) {
  const iconEl = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
  applyIcon(iconEl, row.creates ? "plus" : row.icon || "heading-2");
  appendSendTaskText(rowEl, row.title, row.reason || row.detail, query, row.agent);
  appendSendTaskOutcome(rowEl, "note", row.outcome);
}

function renderSendTaskRow(row, rowEl, query) {
  if (row.action === "move") {
    renderTypedNotePickerRow(row.entry.file, row.entry.noteInfo, rowEl, query);
    appendSendTaskOutcome(rowEl, "task", row.outcome);
  } else if (row.note) {
    renderSendTaskNoteRow(row, rowEl, query);
  } else {
    renderSendTaskPlaceRow(row, rowEl, query);
  }
}

// Draw `modal.visibleItems` under their group titles and keep each row's
// element, so an arrow key can move the highlight without drawing them again.
function renderSendTaskRows(modal, screen) {
  const { resultsEl } = modal;
  const query = modal.getQuery();
  resultsEl.empty();
  resultsEl.classList.toggle("is-stale", screen.stale === true);
  modal.rowEls = [];
  if (modal.visibleItems.length === 0) {
    const emptyEl = resultsEl.createDiv({ cls: "bob-cnp-empty" });
    applyIcon(emptyEl.createDiv({ cls: "bob-cnp-empty-icon" }), screen.icon || "file-question");
    emptyEl.createDiv({ cls: "bob-cnp-empty-text", text: screen.empty });
    return;
  }
  let group = null;
  modal.visibleItems.forEach((row, index) => {
    if (row.group && row.group !== group) {
      group = row.group;
      const titleEl = resultsEl.createDiv({
        cls: `bob-cnp-send-group is-${group}`,
        attr: { role: "presentation" },
      });
      titleEl.createSpan({ text: SEND_TASK_GROUP_TITLES[group] });
      const missing = group === "note" ? modal.filingRefusal() : "";
      if (missing) titleEl.createSpan({ cls: "bob-cnp-send-missing", text: missing });
    }
    const refusal = modal.rowRefusal(row);
    const rowEl = resultsEl.createDiv({
      cls: `bob-cnp-row bob-cnp-send-row${refusal ? " is-disabled" : ""}`,
      attr: { role: "option", "aria-selected": "false" },
    });
    if (refusal) {
      rowEl.setAttribute("aria-disabled", "true");
      rowEl.setAttribute("title", refusal);
    }
    renderSendTaskRow(row, rowEl, query);
    applyIcon(rowEl.createDiv({ cls: "bob-cnp-row-enter" }), "corner-down-left");
    rowEl.addEventListener("mousedown", (event) => event.preventDefault());
    rowEl.addEventListener("click", () => void modal.openItemAtIndex(index));
    modal.rowEls.push(rowEl);
  });
  if (screen.moreRecords > 0) {
    resultsEl.createDiv({
      cls: "bob-cnp-send-more",
      text: `${formatCountLabel(screen.moreRecords, "more record")}. Type more of the name.`,
    });
  }
  markSendTaskRow(modal);
}

function markSendTaskRow(modal) {
  (modal.rowEls || []).forEach((rowEl, index) => {
    const selected = index === modal.selectedIndex;
    rowEl.classList.toggle("is-selected", selected);
    rowEl.setAttribute("aria-selected", selected ? "true" : "false");
    if (selected) modal.scrollRowIntoView(rowEl);
  });
}

// `dev › section`, in front of the box while the picker looks inside a note, or
// `Buy a disk › drawer` inside a task.
function renderSendTaskChip(modal) {
  const { chipEl, inputEl, place } = modal;
  if (!chipEl || !inputEl) return;
  chipEl.empty();
  chipEl.classList.toggle("is-hidden", !place);
  if (!place) {
    const inside = modal.notes.some((note) => note.thisNote) ? "this note" : "one";
    inputEl.setAttribute("placeholder", `Filter notes, or type # or + to look inside ${inside}`);
    inputEl.setAttribute("aria-label", "Where this task goes");
    return;
  }
  const { one, placeholder } = sendTaskPlaceWords(place);
  const name = place.kind === "drawer" ? place.task.title : place.note.name;
  const step = place.kind === "id" && place.requests.length > 1
    ? ` ${place.index + 1} of ${place.requests.length}` : "";
  chipEl.createSpan({ cls: "bob-cnp-send-chip-note", text: name });
  chipEl.createSpan({ cls: "bob-cnp-send-chip-kind", text: ` › ${one}${step}` });
  chipEl.setAttribute("aria-label", `Looking in ${name}. Back`);
  inputEl.setAttribute("placeholder", placeholder);
  inputEl.setAttribute("aria-label", `${one[0].toUpperCase()}${one.slice(1)} of ${name}`);
}

// The line above the footer: what bob is doing, why it refused, or what
// pressing Enter again agrees to.
function renderSendTaskStatus(modal) {
  const { statusEl, work, armed, screen } = modal;
  if (!statusEl) return;
  const confirm = armed?.demote ? "Check the changes, then press Alt+Enter to make it a requirement."
    : armed ? formatSendTaskConfirm(armed.reasons, modal.verb) : "";
  // With no rows, their place already says why.
  const said = screen.rows.length > 0 || modal.message !== screen.empty ? modal.message : "";
  const note = said || (screen.rows.length > 0 && screen.message) || "";
  let text = [note, confirm].filter(Boolean).join(" ");
  let tone = confirm ? "confirm" : "refused";
  if (work) {
    text = work.step === "filing" ? "Filing…" : "Checking…";
    tone = "busy";
  } else if (modal.enterWaits) {
    text = `Looking for ${sendTaskPlaceWords(modal.place).many}…`;
    tone = "busy";
  }
  statusEl.setText(text);
  for (const name of ["confirm", "refused", "busy"]) {
    statusEl.classList.toggle(`is-${name}`, Boolean(text) && name === tone);
  }
  statusEl.classList.toggle("is-hidden", !text);
}

function sendTaskFooterHints(modal) {
  const { work, armed, place } = modal;
  if (work) {
    return work.step === "filing" ? [] : [{ keys: ["esc"], label: "Stop" }];
  }
  const commit = modal.verb === "merge" ? "Merge it" : "File it";
  if (armed?.demote) {
    return [{ keys: ["⌥↵"], label: "Make it a requirement" }, { keys: ["esc"], label: "Don't" }];
  }
  if (armed) {
    return [{ keys: ["↵"], label: commit }, { keys: ["esc"], label: "Don't" }];
  }
  const row = modal.visibleItems[modal.selectedIndex];
  const enter = {
    move: "Move",
    open: "Pick a section",
    file: commit,
    name: place && place.kind === "id" && place.index + 1 < place.requests.length
      ? "Next ID" : "Add it and check",
  }[row && !modal.rowRefusal(row) ? row.action : ""];
  const drawers = place && place.kind === "task" && place.note.kind !== "notebook";
  return [
    ...(enter ? [{ keys: ["↵"], label: enter }] : []),
    ...(drawers ? [{ keys: ["#", "tab"], label: "Drawers" }] : []),
    ...(place
      ? [{ keys: ["⌫"], label: "Back" }, { keys: ["esc"], label: "Back" }]
      : [
          { keys: ["#", "tab"], label: "Sections" },
          { keys: ["+"], label: "Tasks" },
          { keys: ["esc"], label: "Close" },
        ]),
  ];
}
