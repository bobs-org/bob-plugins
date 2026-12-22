// --- Pair SASE gateway: machine list and pairing form ----------------------
// `Pair SASE gateway` lists every machine in `agents.machines` with its status
// on this device, and pairs or clears one at a time. The Agent Card opens the
// form of the one machine it needs. Status comes from device-local storage
// only, so opening the list sends nothing. The transport and the store stay in
// `271m` and `142o`; no token is ever painted here.

const AGENT_GATEWAY_PAIR_MODAL_CLASS = "bob-agent-gateway-pair-modal";
const AGENT_GATEWAY_MACHINE_ATTR = "data-bob-gateway-machine";

class AgentGatewayPairModal extends AgentCardModalBase {
  constructor(app, options = {}) {
    super(app);
    this.gatewayPlugin = options.plugin || null;
    this.target = options.target || null;
    this.listMode = options.list === true;
    this.onPaired = typeof options.onPaired === "function" ? options.onPaired : null;
    this.pending = false;
    this.closed = false;
    this.urlInput = null;
    this.pairIdInput = null;
    this.codeInput = null;
    this.pairButton = null;
  }

  gatewayPairDoc() {
    const root = this.contentEl || this.modalEl;
    return (root && root.ownerDocument) || (this.app && this.app.document) || (typeof document !== "undefined" ? document : null);
  }

  onOpen() {
    try {
      if (this.modalEl) {
        this.modalEl.addClass?.(AGENT_GATEWAY_PAIR_MODAL_CLASS);
        this.modalEl.setAttribute?.("role", "dialog");
        this.modalEl.setAttribute?.("aria-modal", "true");
        this.modalEl.setAttribute?.("aria-label", "Pair SASE gateway");
      }
      this.pairClickListener = (event) => this.gatewayPairOnClick(event);
      this.contentEl?.addEventListener?.("click", this.pairClickListener);
      if (this.listMode) this.gatewayPairPaintList();
      else this.gatewayPairPaintForm();
    } catch (_error) {}
  }

  // An emptied content element with the modal's title, or null.
  gatewayPairStage(title) {
    const content = this.contentEl;
    const doc = this.gatewayPairDoc();
    if (!content || !doc || typeof doc.createElement !== "function") return null;
    content.empty?.();
    this.urlInput = this.pairIdInput = this.codeInput = this.pairButton = null;
    const root = content.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair"));
    root.appendChild(agentCardEl(doc, "h2", "bob-agent-gateway-pair-title", title));
    return { doc, root };
  }

  gatewayPairButton(doc, parent, action, label, className, machine) {
    const button = parent.appendChild(agentCardEl(doc, "button", className, label));
    button.setAttribute("type", "button");
    button.setAttribute(AGENT_GATEWAY_ACTION_ATTR, action);
    if (machine) {
      button.setAttribute(AGENT_GATEWAY_MACHINE_ATTR, machine);
      button.setAttribute("aria-label", label + " · " + machine);
    }
    return button;
  }

  gatewayPairPaintList() {
    const stage = this.gatewayPairStage("Pair SASE gateways");
    if (!stage) return;
    const { doc, root } = stage;
    root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-note",
      "Each machine's gates are answered through its own gateway. Pairings stay on this device only."));
    const list = root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-machines"));
    list.setAttribute("role", "list");
    let focus = null;
    for (const { target, status, statusText } of this.gatewayPlugin.agentGatewayPairRows()) {
      const row = list.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-machine"));
      row.setAttribute("role", "listitem");
      row.setAttribute("data-bob-gateway-pairing", status);
      row.appendChild(agentMachineEl(doc, { name: target.name, kind: "named", color: target.color }, "● " + target.name));
      row.appendChild(agentCardEl(doc, "span", "bob-agent-gateway-machine-label",
        [target.isDefault ? "default" : "", target.label].filter(Boolean).join(" · ")));
      row.appendChild(agentCardEl(doc, "span", "bob-agent-gateway-machine-status", statusText));
      const actions = row.appendChild(agentCardEl(doc, "span", "bob-agent-gateway-pair-actions"));
      if (status === "paired") this.gatewayPairButton(doc, actions, "clear-machine", "Clear", "", target.name);
      if (status === "unconfigured") {
        row.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-note",
          "Set gateway_url for " + target.name + " in bob/config.yml, then reopen this list."));
        continue;
      }
      const pair = this.gatewayPairButton(doc, actions, "pair-machine",
        status === "paired" ? "Pair again" : "Pair", status === "paired" ? "" : "mod-cta", target.name);
      if (!focus || (status === "unpaired" && focus.status !== "unpaired")) focus = { status, pair };
    }
    const actions = root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-actions"));
    const close = this.gatewayPairButton(doc, actions, "cancel", "Close", "");
    (focus ? focus.pair : close).focus?.();
  }

  gatewayPairPaintForm() {
    const target = this.target;
    const name = target && target.name || "";
    const stage = this.gatewayPairStage("Pair " + (name || "SASE") + " gateway");
    if (!stage) return;
    const { doc, root } = stage;
    root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-note",
      "Run “sase mobile gateway pair” on " + (target && target.host || "the gateway's machine") +
      " first. The bearer token stays on this device only — never in synced notes."));
    const field = (label, type, value) => {
      const wrap = root.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-pair-label", label));
      // bob-text: literal gateway pairing value; never parsed as a Bob link.
      const input = doc.createElement("input");
      input.setAttribute("type", type);
      input.setAttribute("aria-label", label);
      input.setAttribute("autocomplete", "off");
      input.value = value;
      wrap.appendChild(input);
      return input;
    };
    this.urlInput = field("Gateway URL", "url", target && target.url || "");
    // A named machine's URL comes from the config: a pairing under any other
    // URL would never be used.
    const fixedUrl = Boolean(name && target.url);
    if (fixedUrl) {
      this.urlInput.readOnly = true;
      this.urlInput.setAttribute("readonly", "true");
    }
    this.pairIdInput = field("Pairing ID", "text", "");
    this.codeInput = field("Pairing code", "password", "");
    const actions = root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-actions"));
    this.pairButton = this.gatewayPairButton(doc, actions, "pair", "Pair", "mod-cta");
    this.gatewayPairButton(doc, actions, "cancel", this.listMode ? "Back" : "Cancel", "");
    (fixedUrl ? this.pairIdInput : this.urlInput).focus?.();
  }

  gatewayPairOnClick(event) {
    try {
      const target = event && event.target;
      const button = target && target.closest ? target.closest("[" + AGENT_GATEWAY_ACTION_ATTR + "]") : target;
      const action = button && button.getAttribute ? button.getAttribute(AGENT_GATEWAY_ACTION_ATTR) : "";
      if (!action || this.pending) return;
      if (action === "cancel") {
        if (this.listMode && this.pairButton) this.gatewayPairPaintList();
        else this.close();
      } else if (action === "pair") {
        void this.gatewayPairSubmit();
      } else if (action === "pair-machine" || action === "clear-machine") {
        const name = button.getAttribute(AGENT_GATEWAY_MACHINE_ATTR);
        const row = this.gatewayPlugin.agentGatewayPairRows().find((entry) => entry.target.name === name);
        if (!row) return;
        if (action === "clear-machine") {
          this.gatewayPlugin.agentGatewayClearPairing(row.target);
          this.gatewayPairPaintList();
        } else {
          this.target = row.target;
          this.gatewayPairPaintForm();
        }
      }
    } catch (_error) {}
  }

  async gatewayPairSubmit() {
    if (this.pending || this.closed) return false;
    const plugin = this.gatewayPlugin;
    if (!plugin || typeof plugin.agentGatewayPairFinish !== "function") return false;
    const url = agentGatewayNormalizeUrl(this.urlInput && this.urlInput.value);
    const pairingId = this.pairIdInput && typeof this.pairIdInput.value === "string" ? this.pairIdInput.value.trim() : "";
    const code = this.codeInput && typeof this.codeInput.value === "string" ? this.codeInput.value : "";
    if (!url || !pairingId || !code) {
      try { new Notice("Enter the gateway URL, pairing ID, and pairing code."); } catch (_error) {}
      return false;
    }
    this.pending = true;
    if (this.pairButton) this.pairButton.disabled = true;
    let ok = false;
    try {
      ok = await plugin.agentGatewayPairFinish({ url, pairingId, code });
    } catch (_error) {
      ok = false;
    }
    this.pending = false;
    if (ok) {
      if (this.codeInput) this.codeInput.value = "";
      // From the list, go back to it: another machine may still need pairing.
      if (this.listMode && !this.closed) this.gatewayPairPaintList();
      else this.close();
      if (this.onPaired) {
        try { this.onPaired(); } catch (_error) {}
      }
    } else {
      if (this.pairButton) this.pairButton.disabled = false;
      this.codeInput?.focus?.();
    }
    return ok;
  }

  onClose() {
    this.closed = true;
    try {
      if (this.codeInput) this.codeInput.value = "";
      this.contentEl?.removeEventListener?.("click", this.pairClickListener);
      this.contentEl?.empty?.();
    } catch (_error) {}
  }
}
