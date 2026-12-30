// The draft is a snapshot of the same task as I and K. Only bob knows how
// to turn it back into capture text.
function copyCardDraftApi(app, task) {
  if (!task || !["ready", "no-id"].includes(task.state) ||
      !Number.isInteger(task.line) || task.line < 0) return null;
  const platform = typeof Platform !== "undefined" ? Platform : obsidian.Platform;
  if (platform?.isDesktopApp !== true) return null;
  const api = app?.plugins?.plugins?.["bob-ledger-tools"]?.api?.captureDraft;
  return api?.version === 1 && typeof api.render === "function" ? api : null;
}

const COPY_CARD_DRAFT_NOUN = Object.freeze({
  subtask: "subtask",
  dropped_req: "dropped requirement",
  carried_req: "carried requirement",
  code_block: "code block",
  empty_drawer: "empty drawer",
});

function copyCardDraftCount(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function copyCardDraftRow(result) {
  const spec = COPY_CARD_BUILTIN_ROWS.find((row) => row.id === "capture-draft");
  const base = { ...spec, group: "task", value: null, reason: null };
  if (result === undefined) {
    return freezeCopyCardValue({ ...base, state: "pending", preview: "Preparing draft…" });
  }
  if (result?.ok !== true || typeof result.text !== "string" || !result.text.trim()) {
    const reason = result?.message || "could not prepare a capture draft";
    return freezeCopyCardValue({ ...base, state: "unavailable", reason, preview: reason });
  }
  const lines = result.text.split("\n");
  const count = copyCardDraftCount(lines.length, "line");
  const omissions = (result.left_out || []).map(({ kind, count }) =>
    copyCardDraftCount(count, COPY_CARD_DRAFT_NOUN[kind])).join(", ");
  const moved = result.raised ? `${copyCardDraftCount(result.raised, "bullet")} moved up` : "";
  const caption = [
    lines.length > 4 && `+${copyCardDraftCount(lines.length - 4, "line")}`,
    omissions && `leaves out ${omissions}`,
    moved,
  ].filter(Boolean).join(" · ");
  const notice = [
    `Copied capture draft · ${count}`,
    omissions && `left out ${omissions}`,
    moved,
  ].filter(Boolean).join(" · ");
  return freezeCopyCardValue({
    ...base, state: "ready", value: result.text, preview: lines.slice(0, 4),
    ariaLabel: `Capture draft · ${lines[0]} · ${count}`, notice, caption,
  });
}

function renderCopyCardDraft(valueEl, row) {
  for (const line of row.preview) {
    valueEl.createDiv({ cls: "bob-copy-card-draft-line", text: line });
  }
  if (row.caption) valueEl.createDiv({ cls: "bob-copy-card-draft-caption", text: row.caption });
}

async function requestCopyCardDraft(api, snapshot, modal, isCurrent) {
  let result;
  try {
    result = await api.render(snapshot);
  } catch {
    result = null;
  }
  if (modal.settled || !isCurrent()) return;
  modal.settleDraft(copyCardDraftRow(result || null));
}
