// --- Gmail task indicator: status-bar DOM ----------------------------------
// Builds and paints the `bob-gmail-tasks` item. No listeners, no vault. The
// tiny node helpers are the Keep item's (`293-keep-inbox-render.js`).

const GMAIL_TASKS_ICONS = Object.freeze({ news: "mail", due: "mail-open" });

function gmailTasksCreateSegment(el, kind) {
  const button = keepInboxCreateChild(el, "button", "bob-gmail-tasks-pill");
  if (!button) return null;
  keepInboxSetAttr(button, "type", "button");
  keepInboxSetAttr(button, "data-kind", kind);
  keepInboxSetAttr(button, "data-tooltip-position", "top");
  const icon = keepInboxCreateChild(button, "span", "bob-gmail-tasks-icon");
  keepInboxSetAttr(icon, "aria-hidden", "true");
  keepInboxSetIcon(icon, GMAIL_TASKS_ICONS[kind]);
  const count = keepInboxCreateChild(button, "span", "bob-gmail-tasks-count");
  // Obsidian shows `aria-label` as the hover tooltip, so the short name a
  // screen reader should say lives in a hidden label that outranks it.
  const name = keepInboxCreateChild(button, "span", "bob-gmail-tasks-name");
  keepInboxSetAttr(name, "id", `bob-gmail-tasks-${kind}-name`);
  keepInboxSetAttr(name, "hidden", "hidden");
  keepInboxSetAttr(button, "aria-labelledby", `bob-gmail-tasks-${kind}-name`);
  return { button, count, name, text: "", fade: "b" };
}

function gmailTasksCreateDom(el) {
  const news = gmailTasksCreateSegment(el, "news");
  const connector = keepInboxCreateChild(el, "span", "bob-gmail-tasks-connector");
  keepInboxSetAttr(connector, "aria-hidden", "true");
  keepInboxSetIcon(connector, "chevron-right");
  const due = gmailTasksCreateSegment(el, "due");
  return news && due ? { news, connector, due, paintKey: null } : null;
}

function gmailTasksPaintSegment(part, segment) {
  keepInboxSetOmitted(part.button, !segment);
  if (!segment) {
    part.text = "";
    return;
  }
  keepInboxSetAttr(part.button, "aria-label", segment.tooltip);
  keepInboxSetAttr(part.button, "data-muted", segment.muted ? "true" : "false");
  keepInboxSetText(part.name, segment.label);
  if (part.text === segment.text) return;
  // Swapping between two identical animations restarts the fade, so no
  // timer is needed to clear it.
  if (part.text) {
    part.fade = part.fade === "a" ? "b" : "a";
    keepInboxSetAttr(part.count, "data-fade", part.fade);
  }
  part.text = segment.text;
  keepInboxSetText(part.count, segment.text);
}

// Returns true when the DOM changed; an unchanged paint key costs nothing.
function gmailTasksPaint(el, parts, view) {
  if (!el || !parts || parts.paintKey === view.paintKey) return false;
  parts.paintKey = view.paintKey;
  keepInboxToggleClass(el, "bob-gmail-tasks-hidden", !view.visible);
  keepInboxSetAttr(el, "aria-hidden", view.visible ? "false" : "true");
  gmailTasksPaintSegment(parts.news, view.news);
  gmailTasksPaintSegment(parts.due, view.due);
  keepInboxSetOmitted(parts.connector, !(view.news && view.due));
  return true;
}
