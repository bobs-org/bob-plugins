// --- Agent Card gateway answers: transport, pairing, and card wiring -------
// Epic 5 (`plugins-card-gateway`). RequestUrl transport with bounded timeouts,
// device-local-only credential storage (never `saveData`, never vault files),
// Pair/Clear SASE gateway commands, and the Agent Card gate section with all
// five safety cases, single-flight fetch, double-tap lock, and mobile
// fallback. Display names only, never `gh_*` keys. Never throws.

const AGENT_GATEWAY_PAIR_MODAL_CLASS = "bob-agent-gateway-pair-modal";
const AGENT_GATEWAY_SECTION_CLASS = "bob-agent-gateway";
const AGENT_GATEWAY_ACTION_ATTR = "data-bob-gateway-action";
const AGENT_GATEWAY_OPTION_ATTR = "data-bob-gateway-option";

function agentGatewayClearFeedbackInput(modal) {
  try {
    if (modal.gateFeedbackEl && typeof modal.gateFeedbackEl.value === "string") {
      modal.gateFeedbackEl.value = "";
    }
  } catch (_error) {}
  modal.gateFeedbackEl = null;
  modal.gateFeedbackOption = null;
  modal.gateFeedbackView = null;
}

function agentGatewayDiscardPendingFeedback(modal) {
  agentGatewayClearFeedbackInput(modal);
  modal.gatePendingOption = null;
}

// Resolve the Obsidian `requestUrl` transport defensively: the real one in
// Obsidian, an injected stub in Node tests, else null (fail closed).
function agentGatewayTransport(options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    if (typeof opts.requestUrl === "function") return opts.requestUrl;
    if (typeof obsidianRequestUrl === "function") return obsidianRequestUrl;
    return null;
  } catch (_error) {
    return null;
  }
}

function agentGatewayIsPairedCredential(value) {
  try {
    return agentGatewayValidateCredential(value) !== null;
  } catch (_error) {
    return false;
  }
}

// Device-local storage adapter over `app.loadLocalStorage` /
// `app.saveLocalStorage`. Vault writes are never touched. Never throws.
function agentGatewayStorageAdapter(app) {
  const load = (key) => {
    try {
      if (app && typeof app.loadLocalStorage === "function") return app.loadLocalStorage(key);
    } catch (_error) {}
    return null;
  };
  const save = (key, value) => {
    try {
      if (app && typeof app.saveLocalStorage === "function") {
        app.saveLocalStorage(key, value);
        return true;
      }
    } catch (_error) {}
    return false;
  };
  const clear = (key) => {
    try {
      if (app && typeof app.saveLocalStorage === "function") {
        app.saveLocalStorage(key, null);
        return true;
      }
    } catch (_error) {}
    return false;
  };
  return Object.freeze({ load, save, clear });
}

// One bounded JSON request through `requestUrl` with clean timer cleanup.
// Resolves `{ status, body }` where body is parsed JSON or null; rejects on
// network failure or timeout (caller renders `disconnected`). Never logs the
// token: the Authorization header is built here and never surfaced.
function agentGatewayRequestJson(transport, request) {
  const timeoutMs = request && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
    ? request.timeoutMs
    : AGENT_GATEWAY_POST_TIMEOUT_MS;
  let timer = null;
  const attempt = new Promise((resolve, reject) => {
    let settled = false;
    try {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("gateway timeout"));
      }, timeoutMs);
      if (timer && typeof timer.unref === "function") {
        try { timer.unref(); } catch (_error) {}
      }
    } catch (_error) {}
    const headers = { Accept: "application/json" };
    if (request && request.token) headers.Authorization = "Bearer " + request.token;
    let payload;
    try {
      payload = {
        url: request.url,
        method: request.method || "GET",
        headers,
        contentType: request.body !== undefined ? "application/json" : undefined,
        body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
        throw: false,
      };
    } catch (_error) {
      if (timer) clearTimeout(timer);
      reject(new Error("gateway encode failed"));
      return;
    }
    Promise.resolve()
      .then(() => transport(payload))
      .then((response) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const status = response && Number.isFinite(response.status) ? response.status : 0;
        let body = null;
        try {
          if (response && response.json !== undefined && response.json !== null && typeof response.json === "object") {
            body = response.json;
          } else if (response && typeof response.text === "string" && response.text) {
            body = JSON.parse(response.text);
          } else if (typeof response === "object" && response !== null) {
            body = response;
          }
        } catch (_error) {
          body = null;
        }
        resolve({ status, body });
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const secrets = [];
        if (request && typeof request.token === "string") secrets.push(request.token);
        if (request && request.body && typeof request.body === "object" && typeof request.body.code === "string") {
          secrets.push(request.body.code);
        }
        const rawMessage = error instanceof Error ? error.message : String(error || "gateway request failed");
        const safeMessage = typeof agentGatewayRedact === "function"
          ? agentGatewayRedact(rawMessage, secrets)
          : "gateway request failed";
        reject(new Error(safeMessage));
      });
  });
  return attempt;
}

class AgentGatewayPairModal extends AgentCardModalBase {
  constructor(app, options = {}) {
    super(app);
    this.gatewayPlugin = options.plugin || null;
    this.gatewayUrl = String(options.url || "");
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
      const content = this.contentEl;
      const doc = this.gatewayPairDoc();
      if (!content || !doc || typeof doc.createElement !== "function") return;
      content.empty?.();
      const form = agentCardEl(doc, "div", "bob-agent-gateway-pair");
      form.appendChild(agentCardEl(doc, "h2", "bob-agent-gateway-pair-title", "Pair SASE gateway"));
      form.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-note",
        "Run “sase mobile gateway pair” on Athena first. The bearer token stays on this device only — never in synced notes."));
      const urlLabel = form.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-pair-label", "Gateway URL"));
      // bob-text: literal gateway pairing URL; never parsed as a Bob link.
      this.urlInput = doc.createElement("input");
      this.urlInput.setAttribute("type", "url");
      this.urlInput.setAttribute("aria-label", "Gateway URL");
      this.urlInput.value = this.gatewayUrl;
      urlLabel.appendChild(this.urlInput);
      const idLabel = form.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-pair-label", "Pairing ID"));
      // bob-text: literal gateway pairing ID; never parsed as a Bob link.
      this.pairIdInput = doc.createElement("input");
      this.pairIdInput.setAttribute("type", "text");
      this.pairIdInput.setAttribute("aria-label", "Pairing ID");
      this.pairIdInput.setAttribute("autocomplete", "off");
      idLabel.appendChild(this.pairIdInput);
      const codeLabel = form.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-pair-label", "Pairing code"));
      // bob-text: literal gateway pairing code; never parsed as a Bob link.
      this.codeInput = doc.createElement("input");
      this.codeInput.setAttribute("type", "password");
      this.codeInput.setAttribute("aria-label", "Pairing code");
      this.codeInput.setAttribute("autocomplete", "off");
      codeLabel.appendChild(this.codeInput);
      const actions = form.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-pair-actions"));
      this.pairButton = actions.appendChild(agentCardEl(doc, "button", "mod-cta", "Pair"));
      this.pairButton.setAttribute("type", "button");
      this.pairButton.setAttribute(AGENT_GATEWAY_ACTION_ATTR, "pair");
      const cancel = actions.appendChild(agentCardEl(doc, "button", "", "Cancel"));
      cancel.setAttribute("type", "button");
      cancel.setAttribute(AGENT_GATEWAY_ACTION_ATTR, "cancel");
      content.appendChild(form);
      this.pairClickListener = (event) => this.gatewayPairOnClick(event);
      content.addEventListener?.("click", this.pairClickListener);
      this.urlInput.focus?.();
    } catch (_error) {}
  }

  gatewayPairOnClick(event) {
    try {
      const target = event && event.target;
      const button = target && target.closest ? target.closest("[" + AGENT_GATEWAY_ACTION_ATTR + "]") : target;
      const action = button && button.getAttribute ? button.getAttribute(AGENT_GATEWAY_ACTION_ATTR) : "";
      if (action === "cancel" && !this.pending) this.close();
      else if (action === "pair") void this.gatewayPairSubmit();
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
    if (ok) {
      if (this.codeInput) this.codeInput.value = "";
      this.close();
      if (this.onPaired) {
        try { this.onPaired(); } catch (_error) {}
      }
    } else {
      this.pending = false;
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

class BobLedgerToolsAgentGatewayMixin {
  agentGatewayConfig() {
    try {
      return agentCardGatewayConfig();
    } catch (_error) {
      return Object.freeze({ answers: false, url: "" });
    }
  }

  agentGatewayCredential() {
    try {
      return agentGatewayLoadCredential(agentGatewayStorageAdapter(this.app));
    } catch (_error) {
      return null;
    }
  }

  setupAgentGateway() {
    try {
      if (typeof this.addCommand !== "function") return;
      this.addCommand({
        id: "pair-sase-gateway",
        name: "Pair SASE gateway",
        callback: () => this.agentGatewayOpenPairModal(),
      });
      this.addCommand({
        id: "clear-sase-gateway",
        name: "Clear SASE gateway pairing",
        callback: () => this.agentGatewayClearPairing(),
      });
    } catch (error) {
      // Pairing commands are best-effort.
    }
  }

  agentGatewayOpenPairModal(options = {}) {
    try {
      const config = this.agentGatewayConfig();
      const modal = new AgentGatewayPairModal(this.app, {
        plugin: this,
        url: (options && options.url) || config.url,
        onPaired: options && options.onPaired,
      });
      modal.open();
      return modal;
    } catch (_error) {
      return null;
    }
  }

  agentGatewayClearPairing() {
    try {
      const adapter = agentGatewayStorageAdapter(this.app);
      adapter.clear(AGENT_GATEWAY_STORAGE_KEY);
      try { new Notice("SASE gateway pairing cleared on this device."); } catch (_error) {}
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Exchange a pairing ID + code for a device-local bearer token. The token
  // is stored ONLY via `saveLocalStorage` — never `saveData`, never vault.
  async agentGatewayPairFinish(request, options = {}) {
    try {
      const url = request && agentGatewayNormalizeUrl(request.url);
      const pairingId = request && typeof request.pairingId === "string" ? request.pairingId.trim() : "";
      const code = request && typeof request.code === "string" ? request.code : "";
      if (!url || !pairingId || !code) {
        try { new Notice("Enter the gateway URL, pairing ID, and pairing code."); } catch (_error) {}
        return false;
      }
      const transport = agentGatewayTransport(options);
      if (typeof transport !== "function") {
        try { new Notice("Gateway transport is unavailable here."); } catch (_error) {}
        return false;
      }
      const platform = typeof agentGatewayIsMobile === "function" && agentGatewayIsMobile(options)
        ? "mobile"
        : "desktop";
      const displayName = request && typeof request.displayName === "string" && request.displayName.trim()
        ? request.displayName.trim().slice(0, 160)
        : "Obsidian (bob-ledger-tools)";
      let response;
      try {
        response = await agentGatewayRequestJson(transport, {
          url: url + "/api/v1/session/pair/finish",
          method: "POST",
          body: {
            schema_version: AGENT_GATEWAY_PAIR_SCHEMA_VERSION,
            pairing_id: pairingId,
            code,
            device: {
              display_name: displayName,
              platform,
              app_version: null,
            },
          },
          timeoutMs: AGENT_GATEWAY_POST_TIMEOUT_MS,
        });
      } catch (error) {
        const detail = typeof agentGatewayRedact === "function"
          ? agentGatewayRedact(error && error.message ? error.message : "", [code])
          : "";
        try {
          new Notice(detail ? "Gateway disconnected. Check the URL and try again." : "Gateway disconnected. Check the URL and try again.");
        } catch (_error2) {}
        return false;
      }
      const body = response && typeof response.body === "object" && response.body ? response.body : {};
      if (
        response.status === 401 ||
        response.status === 403 ||
        body.code === "pairing_rejected" ||
        body.code === "pairing_expired"
      ) {
        try { new Notice("Pairing refused. Check the pairing ID and code."); } catch (_error) {}
        return false;
      }
      const token = typeof body.token === "string" && body.token
        ? body.token
        : (typeof body.bearer_token === "string" ? body.bearer_token : "");
      if (response.status < 200 || response.status >= 300 || !token) {
        try { new Notice("Pairing failed. Try a fresh pairing code."); } catch (_error) {}
        return false;
      }
      const device = body.device && typeof body.device === "object" ? body.device : null;
      const deviceId = (device && typeof device.device_id === "string" && device.device_id)
        ? device.device_id
        : (typeof body.device_id === "string" && body.device_id
          ? body.device_id
          : (typeof body.deviceId === "string" && body.deviceId ? body.deviceId : pairingId));
      const deviceDisplayName = (device && typeof device.display_name === "string" && device.display_name)
        ? device.display_name
        : (typeof body.display_name === "string" && body.display_name
          ? body.display_name
          : (typeof body.displayName === "string" ? body.displayName : ""));
      const record = agentGatewayValidateCredential({
        version: 1,
        url,
        deviceId,
        displayName: deviceDisplayName,
        token,
        mobileOptIn: false,
      });
      if (!record) {
        try { new Notice("Pairing failed. Try a fresh pairing code."); } catch (_error) {}
        return false;
      }
      const adapter = agentGatewayStorageAdapter(this.app);
      if (!adapter.save(AGENT_GATEWAY_STORAGE_KEY, { ...record })) {
        try { new Notice("This device cannot store the pairing."); } catch (_error) {}
        return false;
      }
      try { new Notice("SASE gateway paired on this device."); } catch (_error) {}
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Fetch live gate detail for one safe gate ID. Returns `{ status, body }`
  // or null when unpaired, unconfigured, or transport-less (fail closed —
  // the caller renders `unpaired`/`disconnected` without throwing).
  async agentGatewayFetchDetail(gateId, options = {}) {
    try {
      const path = agentGatewayDetailPath(gateId);
      if (!path) return null;
      const credential = options.credential !== undefined ? options.credential : this.agentGatewayCredential();
      if (!agentGatewayIsPairedCredential(credential)) return null;
      const transport = agentGatewayTransport(options);
      if (typeof transport !== "function") return null;
      return await agentGatewayRequestJson(transport, {
        url: credential.url + path,
        method: "GET",
        token: credential.token,
        timeoutMs: options.timeoutMs || AGENT_GATEWAY_GET_TIMEOUT_MS,
      });
    } catch (_error) {
      return null;
    }
  }

  // Submit one gate answer. Returns `{ ok, view }` where `view` is the next
  // classifier state (`answered` on 2xx, `already_answered` on 409, `stale`
  // on 410). Buttons lock before this runs (double-tap guard). Never writes
  // any vault file. Never throws.
  async agentGatewaySubmitAnswer(view, option, feedback, options = {}) {
    try {
      if (!view || view.state !== "ready" || !option) return { ok: false, view };
      const path = agentGatewayAnswerPath(view, option);
      const credential = options.credential !== undefined ? options.credential : this.agentGatewayCredential();
      if (!path || !agentGatewayIsPairedCredential(credential)) return { ok: false, view };
      const transport = agentGatewayTransport(options);
      if (typeof transport !== "function") return { ok: false, view };
      const body = view.kind === "question"
        ? agentGatewayQuestionActionBody(
          { gateId: view.gateId, gateVersion: view.gateVersion, idempotencyKey: agentGatewayNewIdempotencyKey() },
          option,
          feedback,
        )
        : agentGatewayGateActionBody(
          { gateId: view.gateId, gateVersion: view.gateVersion, idempotencyKey: agentGatewayNewIdempotencyKey() },
          option,
          feedback,
        );
      if (!body) return { ok: false, view };
      const contextGateId = view.notificationId || view.gateId;
      let response = null;
      try {
        response = await agentGatewayRequestJson(transport, {
          url: credential.url + path,
          method: "POST",
          token: credential.token,
          body,
          timeoutMs: options.timeoutMs || AGENT_GATEWAY_POST_TIMEOUT_MS,
        });
      } catch (error) {
        const redacted = typeof agentGatewayRedact === "function"
          ? agentGatewayRedact(error && error.message ? error.message : "", [credential.token])
          : "";
        return {
          ok: false,
          view: agentGatewayViewFromResponse(0, redacted ? { detail: redacted } : null, { gateId: contextGateId, paired: true }),
        };
      }
      const status = response ? response.status : 0;
      if (status >= 200 && status < 300) {
        return {
          ok: true,
          view: Object.freeze({ state: "answered", headline: "Answered", detail: "Waiting for harvest.", options: Object.freeze([]), retry: false }),
        };
      }
      return {
        ok: false,
        view: agentGatewayViewFromResponse(status, response ? response.body : null, { gateId: contextGateId, paired: true }),
      };
    } catch (_error) {
      return { ok: false, view };
    }
  }
}

// --- AgentCardModal gate section (prototype wiring) ----------------------
// Kept here so `271l-plugin-agent-card.js` stays under the fragment cap.
  // --- Inline gateway gate answers (epic 5) ---------------------------------
  // Mounts the Gate section when the card shows a dispatch `needs_you` note
  // with a safe sparse `gate_id`. Desktop + `agent_card.gateway_answers`
  // fetches the live gate once; mobile always renders the calm fallback
  // panel with zero network traffic; `gateway_answers: false` (default)
  // renders nothing, exactly as before. Never throws.


AgentCardModal.prototype.agentGatewayMountSection = function () {    const plugin = this.agentCardPlugin;
    const model = this.model;
    if (!plugin || typeof plugin.agentGatewayConfig !== "function" || !model) return false;
    if (!model.dispatch || !model.gateReady || !model.gateId) return false;
    if (!this.cardEl || typeof this.cardEl.querySelector !== "function") return false;
    if (typeof agentGatewayIsMobile !== "function") return false;
    if (this.cardEl.querySelector("section.bob-agent-gateway")) return true;
    const mobile = agentGatewayIsMobile();
    let answers = false;
    if (!mobile) {
      try {
        const config = plugin.agentGatewayConfig();
        answers = Boolean(config && config.answers === true);
      } catch (_error) {
        answers = false;
      }
      // Inert default: no section at all, exactly as before.
      if (!answers) return false;
    }
    const doc = this.agentCardDoc();
    if (!doc || typeof doc.createElement !== "function") return false;
    const section = agentCardEl(doc, "section", AGENT_GATEWAY_SECTION_CLASS);
    section.setAttribute("aria-live", "polite");
    const actions = this.cardEl.querySelector("div.bob-agent-card-actions");
    if (actions && typeof this.cardEl.insertBefore === "function") {
      try {
        this.cardEl.insertBefore(section, actions);
      } catch (_error) {
        this.cardEl.appendChild(section);
      }
    } else {
      this.cardEl.appendChild(section);
    }
    if (mobile) {
      this.agentGatewayPaintView(agentGatewayMobileFallback({ reason: model.status, gateId: model.gateId }), "");
      return true;
    }
    this.agentGatewayPaintView({ state: "loading", headline: "Checking gate…", detail: "", options: [], retry: false }, "");
    void this.agentGatewayRefresh();
    return true;
};

AgentCardModal.prototype.agentGatewaySectionEl = function () {    try {
      if (!this.cardEl || typeof this.cardEl.querySelector !== "function") return null;
      return this.cardEl.querySelector("section.bob-agent-gateway");
    } catch (_error) {
      return null;
    }
};

// Single-flight live fetch. Late responses after close/refresh are
  // ignored via `gateRequestSeq`. Never throws.
AgentCardModal.prototype.agentGatewayRefresh = async function () {    const plugin = this.agentCardPlugin;
    const model = this.model;
    if (this.closed || !plugin || !model || !model.gateId) return false;
    agentGatewayDiscardPendingFeedback(this);
    this.agentGatewayPaintView({ state: "loading", headline: "Checking gate…", detail: "", options: [], retry: false }, "");
    const seq = (this.gateRequestSeq || 0) + 1;
    this.gateRequestSeq = seq;
    let response = null;
    try {
      response = await plugin.agentGatewayFetchDetail(model.gateId);
    } catch (_error) {
      response = null;
    }
    if (this.closed || seq !== this.gateRequestSeq) return false;
    const section = this.agentGatewaySectionEl();
    if (!section) return false;
    if (response === null) {
      const credential = typeof plugin.agentGatewayCredential === "function" ? plugin.agentGatewayCredential() : null;
      const paired = credential && typeof agentGatewayValidateCredential === "function"
        ? agentGatewayValidateCredential(credential) !== null
        : false;
      this.agentGatewayPaintView(paired
        ? { state: "disconnected", headline: "Gateway disconnected", detail: "Answer in SASE or Telegram.", options: [], retry: true }
        : { state: "unpaired", headline: "Gateway not paired", detail: "Pair this device to answer gates here.", options: [], retry: false },
      "");
      return true;
    }
    const view = agentGatewayViewFromResponse(response.status, response.body, { gateId: model.gateId, paired: true });
    this.agentGatewayPaintView(view, "");
    return true;
};

// Paint one classifier state. Only `ready` enables answer buttons; every
  // other state is text plus at most one safe button. Never throws.
AgentCardModal.prototype.agentGatewayPaintView = function (view, feedback) {    try {
      const section = this.agentGatewaySectionEl();
      if (!section) return false;
      const nextView = view && typeof view === "object" ? view : null;
      const previousView = this.gateView;
      const pending = this.gatePendingOption;
      const preservePending = Boolean(
        nextView && nextView === previousView && nextView.state === "ready" &&
        pending && pending.view === nextView && Array.isArray(nextView.options) &&
        nextView.options.includes(pending.option)
      );
      if (!preservePending) agentGatewayDiscardPendingFeedback(this);
      else agentGatewayClearFeedbackInput(this);
      this.gateView = nextView;
      this.gateRenderedSelections = new WeakMap();
      const doc = this.agentCardDoc();
      while (section.firstChild) section.removeChild(section.firstChild);
      section.appendChild(agentCardEl(doc, "h3", "bob-agent-gateway-title", "Gate"));
      const state = this.gateView ? this.gateView.state : "disconnected";
      const body = section.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-body"));
      body.setAttribute("data-bob-gateway-state", state);
      if (this.gateView && this.gateView.headline) {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-headline", this.gateView.headline));
      }
      if (this.gateView && this.gateView.detail) {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-detail", this.gateView.detail));
      }
      const buttons = body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-actions"));
      const addButton = (action, label, cta, option, optionIndex) => {
        const button = buttons.appendChild(agentCardEl(doc, "button", "bob-agent-gateway-button" + (cta ? " mod-cta" : ""), label));
        button.setAttribute("type", "button");
        button.setAttribute(AGENT_GATEWAY_ACTION_ATTR, action);
        if (Number.isInteger(optionIndex) && optionIndex >= 0) {
          // This is a per-render selector only. Wire IDs and labels stay off the DOM.
          button.setAttribute(AGENT_GATEWAY_OPTION_ATTR, String(optionIndex));
        }
        if (option) this.gateRenderedSelections.set(button, { view: this.gateView, option });
        if (this.gateSubmitInFlight) button.setAttribute("disabled", "true");
        return button;
      };
      if (state === "loading") {
        body.setAttribute("aria-busy", "true");
      } else if (state === "ready" && this.gateView.options && this.gateView.options.length) {
        for (let optionIndex = 0; optionIndex < this.gateView.options.length; optionIndex += 1) {
          const option = this.gateView.options[optionIndex];
          addButton("gateway-option", option.label, true, option, optionIndex);
        }
        if (preservePending) {
          const pendingOption = this.gatePendingOption.option;
          const pendingIndex = this.gateView.options.indexOf(pendingOption);
          if (pendingOption.feedbackMode === "required") {
            const label = body.appendChild(agentCardEl(doc, "label", "bob-agent-gateway-feedback-label", "Feedback (required)"));
            // bob-text: literal gate answer feedback; never parsed as a Bob link.
            const area = doc.createElement("textarea");
            area.setAttribute("rows", "3");
            area.setAttribute("maxlength", String(AGENT_GATEWAY_FEEDBACK_MAX));
            area.setAttribute("aria-label", "Feedback for selected answer");
            if (typeof feedback === "string" && feedback) area.value = feedback;
            label.appendChild(area);
            this.gateFeedbackEl = area;
            this.gateFeedbackOption = pendingOption;
            this.gateFeedbackView = this.gateView;
            addButton("gateway-confirm", "Send answer", true, pendingOption, pendingIndex);
            addButton("gateway-cancel", "Cancel", false);
          }
        }
      } else if (state === "submitting") {
        body.setAttribute("aria-busy", "true");
      } else if (state === "answered") {
        // Locked: no buttons until harvest updates the note.
      } else if (state === "unpaired" || state === "unauthorized") {
        if (!agentGatewayIsMobile()) addButton("gateway-pair", state === "unauthorized" ? "Pair again" : "Pair SASE gateway", true);
        else body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-direction", "Answer in Telegram or SASE on desktop"));
      } else if (state === "fallback") {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-direction",
          (this.gateView && this.gateView.direction) || "Answer in SASE or Telegram"));
      } else {
        if (this.gateView && this.gateView.retry) addButton("gateway-retry", state === "stale" ? "Refresh to check" : "Retry", true);
      }
      const refId = this.gateView && (this.gateView.notificationId || this.gateView.gateId || this.gateView.gatePrefix);
      if (refId) {
        const meta = body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-meta",
          "gate " + String(refId).slice(0, 12) + "…" + (this.gateView.gateVersion ? " · " + String(this.gateView.gateVersion).slice(0, 24) : "")));
        meta.setAttribute("aria-label", "Gate reference");
      }
      return true;
    } catch (_error) {
      return false;
    }
};

AgentCardModal.prototype.agentGatewayOnClick = function (event) {    try {
      if (this.closed) return false;
      const target = event && event.target;
      const button = target && typeof target.closest === "function"
        ? target.closest("[" + AGENT_GATEWAY_ACTION_ATTR + "]")
        : null;
      if (!button || typeof button.getAttribute !== "function") return false;
      const action = button.getAttribute(AGENT_GATEWAY_ACTION_ATTR);
      if (!action) return false;
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      if (action === "gateway-retry") {
        if (this.gateSubmitInFlight) return true;
        agentGatewayDiscardPendingFeedback(this);
        this.agentGatewayPaintView({ state: "loading", headline: "Checking gate…", detail: "", options: [], retry: false }, "");
        void this.agentGatewayRefresh();
        return true;
      }
      if (action === "gateway-pair") {
        const plugin = this.agentCardPlugin;
        if (plugin && typeof plugin.agentGatewayOpenPairModal === "function") {
          plugin.agentGatewayOpenPairModal({ onPaired: () => { void this.agentGatewayRefresh(); } });
        }
        return true;
      }
      if (action === "gateway-cancel") {
        agentGatewayDiscardPendingFeedback(this);
        if (this.gateView) this.agentGatewayPaintView(this.gateView, "");
        return true;
      }
      if (action === "gateway-option" || action === "gateway-confirm") {
        void this.agentGatewayAnswer(button, action);
        return true;
      }
      return false;
    } catch (_error) {
      return false;
    }
};

// Submit one answer with the double-tap lock: all buttons disable on the
  // first tap, and a second tap while in flight is ignored. Never throws.
AgentCardModal.prototype.agentGatewayAnswer = async function (button, action) {    const plugin = this.agentCardPlugin;
    const view = this.gateView;
    if (!plugin || !view || view.state !== "ready" || this.gateSubmitInFlight || this.closed) return false;
    const rendered = this.gateRenderedSelections && button ? this.gateRenderedSelections.get(button) : null;
    if (!rendered || rendered.view !== view || !Array.isArray(view.options) || !view.options.includes(rendered.option)) return false;
    const option = rendered.option;
    let feedback = "";
    if (action === "gateway-option") {
      if (option.feedbackMode === "required") {
        const current = this.gatePendingOption;
        if (!current || current.view !== view || current.option !== option) {
          agentGatewayDiscardPendingFeedback(this);
          this.gatePendingOption = { view, option };
        }
        this.agentGatewayPaintView(view, "");
        try { this.gateFeedbackEl && this.gateFeedbackEl.focus && this.gateFeedbackEl.focus(); } catch (_error) {}
        return true;
      }
      // A direct choice switches away from any pending feedback branch.
      agentGatewayDiscardPendingFeedback(this);
    } else if (action === "gateway-confirm") {
      const pending = this.gatePendingOption;
      if (!pending || pending.view !== view || pending.option !== option ||
          this.gateFeedbackView !== view || this.gateFeedbackOption !== option ||
          !this.gateFeedbackEl || typeof this.gateFeedbackEl.value !== "string") return false;
      feedback = this.gateFeedbackEl.value;
    } else {
      return false;
    }
    if (option.feedbackMode === "required" && !String(feedback).trim()) {
      try { new Notice("Feedback is required for this option."); } catch (_error) {}
      return false;
    }
    this.gateSubmitInFlight = true;
    this.agentGatewayPaintView({ state: "submitting", headline: "Answering…", detail: "", options: [], retry: false }, "");
    let result = null;
    try {
      result = await plugin.agentGatewaySubmitAnswer(view, option, feedback);
    } catch (_error) {
      result = null;
    }
    if (this.closed) return false;
    this.gateSubmitInFlight = false;
    agentGatewayDiscardPendingFeedback(this);
    if (result && result.ok) {
      this.agentGatewayPaintView(result.view, "");
      try { new Notice("Answered. Waiting for harvest."); } catch (_error) {}
      return true;
    }
    if (result && result.view) {
      this.agentGatewayPaintView(result.view, "");
      return false;
    }
    this.agentGatewayPaintView({ state: "disconnected", headline: "Gateway disconnected", detail: "Answer in SASE or Telegram.", options: [], retry: true }, "");
    return false;
};
