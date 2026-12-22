// --- Pair SASE gateway: machine list and pairing form ----------------------
// `Pair SASE gateway` lists every machine in `agents.machines` with its status
// on this device, and pairs or clears one at a time. The Agent Card opens the
// form of the one machine it needs. Status comes from device-local storage
// only, so opening the list sends nothing. The form takes one paste of the
// command's whole output; `agentGatewayPairingFrom` finds the ID and the code.
// The transport and the store stay in `271m` and `142o`; no token is ever
// painted here.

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
    this.outputInput = null;
    this.hintEl = null;
    this.pairButton = null;
    this.pairListeners = {
      click: (event) => this.gatewayPairOnClick(event),
      input: () => this.gatewayPairUpdate(),
      keydown: (event) => this.gatewayPairOnKeyDown(event),
    };
  }

  gatewayPairDoc() {
    const root = this.contentEl || this.modalEl;
    return (root && root.ownerDocument) || (this.app && this.app.document) || (typeof document !== "undefined" ? document : null);
  }

  gatewayPairUnlisten() {
    for (const [type, listener] of Object.entries(this.pairListeners)) {
      this.contentEl?.removeEventListener?.(type, listener);
    }
  }

  onOpen() {
    this.closed = false;
    try {
      if (this.modalEl) {
        this.modalEl.addClass?.(AGENT_GATEWAY_PAIR_MODAL_CLASS);
        this.modalEl.setAttribute?.("role", "dialog");
        this.modalEl.setAttribute?.("aria-modal", "true");
        this.modalEl.setAttribute?.("aria-label", "Pair SASE gateway");
      }
      this.gatewayPairUnlisten();
      for (const [type, listener] of Object.entries(this.pairListeners)) {
        this.contentEl?.addEventListener?.(type, listener);
      }
      if (this.listMode) this.gatewayPairPaintList();
      else this.gatewayPairPaintForm();
    } catch (_error) {}
  }

  // Forget the form, and the pairing values with it.
  gatewayPairDropForm() {
    if (this.outputInput) this.outputInput.value = "";
    this.urlInput = this.outputInput = this.hintEl = this.pairButton = null;
  }

  // An emptied content element with the modal's title, or null.
  gatewayPairStage(title) {
    const content = this.contentEl;
    const doc = this.gatewayPairDoc();
    if (!content || !doc || typeof doc.createElement !== "function") return null;
    this.gatewayPairDropForm();
    content.empty?.();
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
      "Run “sase mobile gateway pair” on " + agentGatewayPairHost(target) + ", then paste everything it prints. " +
      "The bearer token stays on this device only — never in synced notes."));
    const field = (label, control, attributes) => {
      control.setAttribute("aria-label", label);
      for (const [name, value] of Object.entries(attributes)) control.setAttribute(name, value);
      return root.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-pair-label", label)).appendChild(control);
    };
    // bob-text: literal gateway URL; never parsed as a Bob link.
    this.urlInput = field("Gateway URL", doc.createElement("input"), { type: "url", autocomplete: "off" });
    this.urlInput.value = target && target.url || "";
    // A named machine's URL comes from the config: a pairing under any other
    // URL would never be used.
    const fixedUrl = Boolean(name && target.url);
    if (fixedUrl) {
      this.urlInput.readOnly = true;
      this.urlInput.setAttribute("readonly", "true");
    }
    // The code shows as typed: it works once and expires in five minutes.
    // bob-text: literal gateway pairing output
    this.outputInput = field("Pairing output", doc.createElement("textarea"), {
      rows: "3", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    });
    this.hintEl = root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-note"));
    this.hintEl.setAttribute("aria-live", "polite");
    const actions = root.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-actions"));
    this.pairButton = this.gatewayPairButton(doc, actions, "pair", "Pair", "mod-cta");
    this.gatewayPairButton(doc, actions, "cancel", this.listMode ? "Back" : "Cancel", "");
    this.gatewayPairUpdate();
    (fixedUrl ? this.outputInput : this.urlInput).focus?.();
  }

  // What the form holds now: the request it would send, whether it may be
  // sent, and the line to show under the box.
  gatewayPairRead() {
    const url = agentGatewayNormalizeUrl(this.urlInput && this.urlInput.value);
    const { pairingId, code, message } = agentGatewayPairingFrom(this.outputInput && this.outputInput.value);
    const found = Boolean(pairingId && code);
    return {
      request: { url, pairingId, code },
      ready: found && Boolean(url) && !this.pending,
      hint: this.pending ? "Pairing…" : found && !url ? "Enter a valid gateway URL." : message,
    };
  }

  gatewayPairUpdate() {
    if (!this.pairButton || !this.hintEl) return;
    const { ready, hint } = this.gatewayPairRead();
    this.pairButton.disabled = !ready;
    // Rewriting the same line would make a screen reader repeat it.
    if (this.hintEl.textContent !== hint) this.hintEl.textContent = hint;
  }

  // Plain Enter in either field sends a complete pair. Anything else keeps its
  // usual meaning: a newline, an IME choice, or one of the modal's close keys.
  gatewayPairOnKeyDown(event) {
    try {
      if (!agentCardPlainKey(event, "enter") || event.shiftKey) return;
      if (!event.target || (event.target !== this.urlInput && event.target !== this.outputInput)) return;
      if (!this.gatewayPairRead().ready) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      void this.gatewayPairSubmit();
    } catch (_error) {}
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
    const { request, ready } = this.gatewayPairRead();
    if (!ready) return false;
    this.pending = true;
    this.gatewayPairUpdate();
    let ok = false;
    try {
      ok = await plugin.agentGatewayPairFinish(request);
    } catch (_error) {
      ok = false;
    }
    this.pending = false;
    if (ok) {
      // From the list, go back to it: another machine may still need pairing.
      if (!this.closed) {
        if (this.listMode) this.gatewayPairPaintList();
        else this.close();
      }
      if (this.onPaired) {
        try { this.onPaired(); } catch (_error) {}
      }
    } else {
      // A refused pair is spent, so the next paste replaces it.
      this.gatewayPairUpdate();
      this.outputInput?.focus?.();
      this.outputInput?.select?.();
    }
    return ok;
  }

  onClose() {
    this.closed = true;
    try {
      this.gatewayPairDropForm();
      this.gatewayPairUnlisten();
      this.contentEl?.empty?.();
    } catch (_error) {}
  }
}
