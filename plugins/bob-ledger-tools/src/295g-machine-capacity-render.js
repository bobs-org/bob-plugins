// --- Machine capacity: footer item DOM and popover -----------------------------
// Paints the `bob-capacity` status-bar item and the small panel a click opens.
// Machine hues come from the shared machine helper (`142p`). The tiny node
// helpers are the Keep item's (`293-keep-inbox-render.js`).

const MACHINE_CAPACITY_NAME_ID = "bob-capacity-label";
const MACHINE_CAPACITY_AGE_MS = 1000;
let MachineCapacitySetTooltip = null;
try {
  MachineCapacitySetTooltip = require("obsidian").setTooltip || null;
} catch (error) {
  MachineCapacitySetTooltip = null;
}

function machineCapacityCreateDom(el) {
  const button = keepInboxCreateChild(el, "button", "bob-capacity-button");
  if (!button) return null;
  keepInboxSetAttr(button, "type", "button");
  keepInboxSetAttr(button, "aria-haspopup", "dialog");
  const face = keepInboxCreateChild(button, "span", "bob-capacity-face");
  keepInboxSetAttr(face, "aria-hidden", "true");
  // Obsidian shows `aria-label` as the hover text, so the short name a screen
  // reader should say lives in a hidden label that outranks it.
  const label = keepInboxCreateChild(button, "span", "bob-capacity-label");
  keepInboxSetAttr(label, "id", MACHINE_CAPACITY_NAME_ID);
  keepInboxSetAttr(label, "hidden", "hidden");
  keepInboxSetAttr(button, "aria-labelledby", MACHINE_CAPACITY_NAME_ID);
  return { button, face, label, paintKey: null, tooltip: null };
}

function machineCapacityHue(node, hue) {
  const style = agentMachineStyle({ color: hue });
  if (style) keepInboxSetAttr(node, "style", style);
}

// Returns true when the DOM changed; an unchanged view costs nothing.
function machineCapacityPaint(el, parts, view) {
  const paintKey = JSON.stringify(view);
  if (!el || !parts || parts.paintKey === paintKey) return false;
  parts.paintKey = paintKey;
  keepInboxToggleClass(el, "bob-capacity-hidden", !view.visible);
  keepInboxSetAttr(el, "aria-hidden", view.visible ? "false" : "true");
  keepInboxSetText(parts.label, view.label);
  keepInboxSetText(parts.face, "");
  view.segments.forEach((segment, index) => {
    if (index) keepInboxSetText(keepInboxCreateChild(parts.face, "span", "bob-capacity-separator"), "·");
    const node = keepInboxCreateChild(parts.face, "span", "bob-capacity-machine");
    keepInboxSetAttr(node, "data-tone", segment.tone);
    machineCapacityHue(node, segment.hue);
    // A narrow window shows the dot in place of the name.
    keepInboxCreateChild(node, "span", "bob-capacity-dot");
    keepInboxSetText(keepInboxCreateChild(node, "span", "bob-capacity-name"), segment.name);
    keepInboxSetText(keepInboxCreateChild(node, "span", "bob-capacity-glance"), segment.glance);
  });
  if (view.suffix) keepInboxSetText(keepInboxCreateChild(parts.face, "span", "bob-capacity-suffix"), view.suffix);
  return true;
}

function machineCapacityPaintTooltip(parts, text) {
  if (!parts || !text || parts.tooltip === text) return;
  parts.tooltip = text;
  if (MachineCapacitySetTooltip) {
    MachineCapacitySetTooltip(parts.button, text, { placement: "top", classes: ["bob-capacity-tooltip"] });
  } else {
    keepInboxSetAttr(parts.button, "title", text);
  }
}

// The machines as the Mac app's menu lists them: name, room, gauge, detail,
// and what to do about a machine that needs something.
function machineCapacityPaintRows(list, rows, nowMs) {
  const doc = list.ownerDocument;
  list.replaceChildren(...rows.map((row) => {
    const item = agentCardEl(doc, "div", "bob-capacity-row");
    item.setAttribute("role", "listitem");
    item.setAttribute("data-tone", row.tone);
    machineCapacityHue(item, row.hue);
    const dot = item.appendChild(agentCardEl(doc, "span", "bob-capacity-dot"));
    dot.setAttribute("aria-hidden", "true");
    const name = item.appendChild(agentCardEl(doc, "span", "bob-capacity-name", row.name));
    if (row.label) name.setAttribute("title", row.label);
    item.appendChild(agentCardEl(doc, "span", "bob-capacity-headline", row.headline));
    const gauge = item.appendChild(agentCardEl(doc, "span", "bob-capacity-gauge"));
    gauge.setAttribute("aria-hidden", "true");
    if (row.fill !== null) {
      const fill = gauge.appendChild(agentCardEl(doc, "span", "bob-capacity-gauge-fill"));
      fill.setAttribute("style", `inline-size: ${Math.round(row.fill * 100)}%`);
    } else {
      gauge.setAttribute("data-empty", "true");
    }
    item.appendChild(agentCardEl(doc, "span", "bob-capacity-detail", machineCapacityDetail(row, nowMs)));
    if (row.note) item.appendChild(agentCardEl(doc, "span", "bob-capacity-note", row.note));
    return item;
  }));
}

// The popover is a modal, so it closes on Escape, `q` and an outside click, and
// hands focus back. It holds no control of its own and never starts a request.
class MachineCapacityPopover extends AgentCardModalBase {
  // `read` returns `{ rows, checking, message, now }`.
  constructor(app, { read, onClosed }) {
    super(app);
    this.capacityRead = read;
    this.capacityOnClosed = onClosed;
    this.capacityList = null;
    this.capacityFoot = null;
    this.capacityTimer = null;
    this.capacityKey = null;
  }

  onOpen() {
    const { containerEl, modalEl, contentEl } = this;
    containerEl?.classList?.add("bob-capacity-popover-host");
    modalEl.classList?.add("bob-capacity-popover");
    modalEl.setAttribute("role", "dialog");
    modalEl.setAttribute("aria-label", "Machine capacity");
    bobCardWireCloseKeys(this, { backOut: () => this.close() });
    const doc = contentEl.ownerDocument;
    this.capacityList = agentCardEl(doc, "div", "bob-capacity-rows");
    this.capacityList.setAttribute("role", "list");
    this.capacityFoot = agentCardEl(doc, "div", "bob-capacity-foot");
    contentEl.replaceChildren(this.capacityList, this.capacityFoot);
    contentEl.setAttribute("tabindex", "-1");
    this.capacityPaint();
    contentEl.focus?.({ preventScroll: true });
    // Only the ages move between two answers.
    this.capacityTimer = setInterval(() => this.capacityPaint(), MACHINE_CAPACITY_AGE_MS);
  }

  capacityPaint() {
    if (!this.capacityList) return;
    const { rows, checking, message, now } = this.capacityRead();
    const foot = [message, machineCapacityUpdated(rows, now), checking ? "Checking…" : ""].filter(Boolean).join(" · ");
    const key = JSON.stringify([rows, rows.map((row) => machineCapacityDetail(row, now)), foot]);
    if (key === this.capacityKey) return;
    this.capacityKey = key;
    machineCapacityPaintRows(this.capacityList, rows, now);
    this.capacityFoot.textContent = foot;
  }

  onClose() {
    clearInterval(this.capacityTimer);
    this.capacityTimer = this.capacityList = this.capacityFoot = null;
    bobCardUnwireCloseKeys(this);
    this.contentEl.replaceChildren();
    this.capacityOnClosed();
  }
}
