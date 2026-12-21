// Pure Open / Closed scope helpers shared byte-for-byte with
// bob-navigation-hotkeys. The close order is the tie-break order from
// bob-cli's capture_dependency_tasks::order_closed_for_picker; matching
// scores are sorted before this comparator is applied.

const TASK_PICKER_CLOSE_FIELD_RE = /\[(completion|cancelled|closed_at)::\s*([^\[\]\n]*?)\]/g;

function taskPickerValidDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? match[0]
    : null;
}

function taskPickerCloseFields(lineText, status, statusType) {
  const line = String(lineText || "");
  const normalizedType = String(statusType || "").toUpperCase();
  const symbol = String(status || "");
  const dateKey = normalizedType === "DONE" || symbol === "x" || symbol === "X"
    ? "completion"
    : normalizedType === "CANCELLED" || symbol === "-"
      ? "cancelled"
      : null;
  if (!dateKey) return { closed: null, closed_at: null };
  let closed = null;
  let closedAt = null;
  for (const match of line.matchAll(TASK_PICKER_CLOSE_FIELD_RE)) {
    const value = match[2].trim();
    if (match[1] === dateKey && closed === null) closed = taskPickerValidDate(value);
    if (match[1] === "closed_at" && closedAt === null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
      closedAt = value;
    }
  }
  if (closedAt && (!closed || closedAt.slice(0, 10) !== closed ||
      Number(closedAt.slice(11, 13)) > 23 || Number(closedAt.slice(14, 16)) > 59)) {
    closedAt = null;
  }
  return { closed, closed_at: closedAt };
}

function taskPickerDoneArchivePath(path) {
  return /^done\//.test(String(path || ""));
}

function isClosedOrArchivedTask(task) {
  if (!task || typeof task !== "object") return false;
  const notePath = task.notePath || task.note_path || task.path || "";
  const status = String(task.status || task.status_symbol || task.statusSymbol || "").toLowerCase();
  const group = String(task.group || "").toLowerCase();
  return task.open === false || task.isOpen === false ||
    status === "x" || status === "done" || status === "cancelled" || status === "canceled" ||
    group === "history" || group === "completed" || taskPickerDoneArchivePath(notePath);
}

function compareClosedTasksNewestFirst(left, right) {
  const leftHidden = left && (left.hidden || left.hide) ? 1 : 0;
  const rightHidden = right && (right.hidden || right.hide) ? 1 : 0;
  if (leftHidden !== rightHidden) return leftHidden - rightHidden;
  const leftClosed = String(left && (left.closed ?? left.closedOn ?? left.closed_on) || "");
  const rightClosed = String(right && (right.closed ?? right.closedOn ?? right.closed_on) || "");
  if (Boolean(leftClosed) !== Boolean(rightClosed)) return leftClosed ? -1 : 1;
  if (leftClosed !== rightClosed) return leftClosed > rightClosed ? -1 : 1;
  const leftAt = String(left && (left.closed_at ?? left.closedAt) || "");
  const rightAt = String(right && (right.closed_at ?? right.closedAt) || "");
  if (Boolean(leftAt) !== Boolean(rightAt)) return leftAt ? -1 : 1;
  if (leftAt !== rightAt) return leftAt > rightAt ? -1 : 1;
  const leftPath = String(left && (left.notePath || left.note_path || left.path) || "");
  const rightPath = String(right && (right.notePath || right.note_path || right.path) || "");
  if (leftPath !== rightPath) return leftPath < rightPath ? -1 : 1;
  const leftLine = Number(left && left.line) || 0;
  const rightLine = Number(right && right.line) || 0;
  return leftLine - rightLine;
}

function formatCloseBadge(status, isoDate, now = new Date()) {
  const raw = String(status || "").toLowerCase();
  const label = raw === "-" || raw === "cancelled" || raw === "canceled"
    ? "Cancelled"
    : "Done";
  const date = taskPickerValidDate(isoDate);
  if (!date) return label;
  const [year, month, day] = date.split("-").map(Number);
  const clock = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const includeYear = year !== clock.getFullYear();
  const pretty = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(new Date(year, month - 1, day));
  return `${label} ${pretty}`;
}

function isClosedScopeToggleKeydown(event, inputEl) {
  if (!event || (event.key !== "x" && event.key !== "X") || event.repeat || event.isComposing || event.keyCode === 229 || event.shiftKey || event.altKey) {
    return false;
  }
  const platform = taskPickerIsMac();
  if (platform ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  if (inputEl && Number.isInteger(inputEl.selectionStart) && Number.isInteger(inputEl.selectionEnd) &&
      inputEl.selectionStart !== inputEl.selectionEnd) return false;
  return true;
}

function taskPickerIsMac() {
  return typeof Platform !== "undefined" && Platform && typeof Platform.isMacOS === "boolean"
    ? Platform.isMacOS
    : typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(String(navigator.platform || navigator.userAgent || ""));
}

function closedScopeToggleHint(showClosed, isMac = taskPickerIsMac()) {
  const key = isMac ? "⌘X" : "Ctrl+X";
  return `${key} show ${showClosed ? "open" : "closed"}`;
}
