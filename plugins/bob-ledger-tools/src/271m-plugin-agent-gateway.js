// --- Agent Card gateway answers: transport, pairing, and card wiring -------
// Epic 5 (`plugins-card-gateway`). RequestUrl transport with bounded timeouts,
// device-local-only credential storage (never `saveData`, never vault files),
// Pair/Clear SASE gateway commands (the pair modal is `271n`, the plan
// download is `271ma`, the plan reader is `271mc`), and the Agent
// Card gate section, which talks only to the gateway of the machine that owns
// the note, with all
// five safety cases, single-flight fetch, double-tap lock, and mobile
// fallback. Display names only, never `gh_*` keys. Never throws.

const AGENT_GATEWAY_SECTION_CLASS = "bob-agent-gateway";
const AGENT_GATEWAY_ACTION_ATTR = "data-bob-gateway-action";
const AGENT_GATEWAY_OPTION_ATTR = "data-bob-gateway-option";

// Typed feedback, kept in memory until its answer succeeds or the reviewer
// cancels it. Reading the box before every repaint is what keeps it.
function agentGatewayKeepDraft(modal) {
  const { gateFeedbackEl: input, gateFeedbackOption: option, gateFeedbackView: view } = modal;
  if (!input || !option || !view || typeof input.value !== "string") return;
  if (input.value) modal.gateDraft = { gateId: view.gateId, optionId: option.id, text: input.value };
  else if (modal.gateDraft && modal.gateDraft.optionId === option.id) modal.gateDraft = null;
}

// The draft for this gate, including one whose answer failed after its card
// was closed.
function agentGatewayDraftFor(modal, view) {
  const plugin = modal.agentCardPlugin;
  const unsent = plugin && plugin.agentGatewayUnsentDraft;
  if (!modal.gateDraft && unsent && unsent.gateId === view.gateId) {
    modal.gateDraft = unsent;
    plugin.agentGatewayUnsentDraft = null;
  }
  return modal.gateDraft && modal.gateDraft.gateId === view.gateId ? modal.gateDraft : null;
}

function agentGatewayClearFeedbackInput(modal) {
  agentGatewayKeepDraft(modal);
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

// One bounded request through `requestUrl` with clean timer cleanup. Resolves
// what `read(response, status)` returns; rejects on network failure or timeout
// (caller renders `disconnected`). Never logs the token: the Authorization
// header is built here and never surfaced.
function agentGatewayRequest(transport, request, read) {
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
    const headers = { Accept: request && request.accept || "application/json" };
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
        const result = read(response, response && Number.isFinite(response.status) ? response.status : 0);
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(result);
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const secrets = request && Array.isArray(request.secrets) ? request.secrets.slice() : [];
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

// A JSON request: resolves `{ status, body }` where body is parsed JSON or null.
function agentGatewayRequestJson(transport, request) {
  return agentGatewayRequest(transport, request, (response, status) => {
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
    return { status, body };
  });
}

class BobLedgerToolsAgentGatewayMixin {
  agentGatewayConfig() {
    try {
      return agentCardGatewayConfig();
    } catch (_error) {
      return Object.freeze({ answers: false, url: "" });
    }
  }

  // Every gateway the shared config names, the default machine's included.
  agentGatewayTargets() {
    return agentGatewayTargets(this.agentGatewayConfig());
  }

  // The pairing for one target (the default machine's without one), or null.
  agentGatewayCredential(target) {
    try {
      const targets = this.agentGatewayTargets();
      const store = agentGatewayLoadStore(agentGatewayStorageAdapter(this.app));
      return agentGatewayCredentialFor(store, target || agentGatewayTargetFor("", targets), targets);
    } catch (_error) {
      return null;
    }
  }

  agentGatewayPairRows() {
    try {
      return agentGatewayPairRows(this.agentGatewayTargets(), agentGatewayLoadStore(agentGatewayStorageAdapter(this.app)));
    } catch (_error) {
      return [];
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

  // Without a target, list every machine and its status; with one, or when no
  // machine is named, go straight to that gateway's form.
  agentGatewayOpenPairModal(options = {}) {
    try {
      const target = (options && options.target) || null;
      const modal = new AgentGatewayPairModal(this.app, {
        plugin: this,
        list: !target && this.agentGatewayPairRows().length > 0,
        target: target || agentGatewayTargetFor("", this.agentGatewayTargets()),
        onPaired: options && options.onPaired,
      });
      modal.open();
      return modal;
    } catch (_error) {
      return null;
    }
  }

  // Clear one target's pairing, or every pairing on this device.
  agentGatewayClearPairing(target) {
    try {
      const adapter = agentGatewayStorageAdapter(this.app);
      if (target) {
        const store = agentGatewayLoadStore(adapter);
        const key = agentGatewayPairedKey(store, target, this.agentGatewayTargets());
        store.gateways.delete(key);
        if (store.defaultKey === key) store.defaultKey = "";
        if (!agentGatewaySaveStore(adapter, store)) return false;
        try { new Notice(agentGatewayLabel(target) + " pairing cleared on this device."); } catch (_error) {}
        return true;
      }
      adapter.clear(AGENT_GATEWAY_STORAGE_KEY);
      adapter.clear(AGENT_GATEWAY_LEGACY_STORAGE_KEY);
      try { new Notice("SASE gateway pairing cleared on this device."); } catch (_error) {}
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Exchange a pairing ID + code for a device-local bearer token. The token
  // is stored ONLY via `saveLocalStorage` — never `saveData`, never vault —
  // under its own gateway, so pairing one machine leaves the others alone.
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
      const targets = this.agentGatewayTargets();
      const foreignKeys = agentGatewayForeignKeys(targets);
      const isDefault = !foreignKeys.includes(agentGatewayUrlKey(url));
      const target = targets.find((entry) => (isDefault ? entry.isDefault : agentGatewayUrlKey(entry.url) === agentGatewayUrlKey(url)));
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
      } catch (_error) {
        try { new Notice(agentGatewayLabel(target) + " disconnected. Check the URL and try again."); } catch (_error2) {}
        return false;
      }
      const body = response && typeof response.body === "object" && response.body ? response.body : {};
      // The gateway spends a pairing ID on its first use, even with a wrong
      // code, so every refusal needs a new pair rather than another try.
      const refuse = (reason) => {
        try {
          new Notice(reason + " Run “sase mobile gateway pair” again on " + agentGatewayPairHost(target) + " and paste the new output.");
        } catch (_error) {}
      };
      if (body.code === "pairing_expired") {
        refuse("Pairing code expired.");
        return false;
      }
      if (body.code === "pairing_rejected" || response.status === 401 || response.status === 403) {
        refuse("Pairing refused.");
        return false;
      }
      const token = typeof body.token === "string" && body.token
        ? body.token
        : (typeof body.bearer_token === "string" ? body.bearer_token : "");
      if (response.status < 200 || response.status >= 300 || !token) {
        refuse("Pairing failed.");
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
        refuse("Pairing failed.");
        return false;
      }
      const adapter = agentGatewayStorageAdapter(this.app);
      const store = agentGatewayStorePut(agentGatewayLoadStore(adapter), record, foreignKeys, isDefault);
      if (!agentGatewaySaveStore(adapter, store)) {
        try { new Notice("This device cannot store the pairing."); } catch (_error) {}
        return false;
      }
      try { new Notice((target && target.name ? target.name : "SASE") + " gateway paired on this device."); } catch (_error) {}
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Fetch live gate detail for one safe gate ID. Returns `{ status, body }`
  // from `options.target`'s gateway, or null when unpaired, unconfigured, or
  // transport-less (fail closed —
  // the caller renders `unpaired`/`disconnected` without throwing).
  async agentGatewayFetchDetail(gateId, options = {}) {
    try {
      const path = agentGatewayDetailPath(gateId);
      if (!path) return null;
      const credential = options.credential !== undefined ? options.credential : this.agentGatewayCredential(options.target);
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

  // Submit one answer to `options.target`'s gateway. `options.plan` is the plan
  // on screen and `options.values` its decision values (`{ id: value }`).
  // Returns `{ ok, view, problem }`. `view` is the next classifier state:
  // `answered` on success, or the caller's own `view` when the gate is still
  // answerable, with `problem` saying why this answer did not go through.
  // Buttons lock before this runs (double-tap guard). Never writes any vault
  // file. Never throws.
  async agentGatewaySubmitAnswer(view, option, feedback, options = {}) {
    try {
      if (!view || view.state !== "ready" || !option) return { ok: false, view };
      const path = agentGatewayAnswerPath(view, option);
      const credential = options.credential !== undefined ? options.credential : this.agentGatewayCredential(options.target);
      if (!path || !agentGatewayIsPairedCredential(credential)) return { ok: false, view };
      const transport = agentGatewayTransport(options);
      if (typeof transport !== "function") return { ok: false, view };
      const identity = { gateId: view.gateId, gateVersion: view.gateVersion, idempotencyKey: agentGatewayNewIdempotencyKey() };
      const planned = agentPlanOptionInputs(options.plan, view, option, options.values);
      if (planned.problem) return { ok: false, view, problem: planned.problem };
      const body = view.kind === "question"
        ? agentGatewayQuestionActionBody(identity, option, feedback)
        : agentGatewayGateActionBody(identity, option, feedback, planned.inputs);
      if (!body) return { ok: false, view };
      let response = null;
      try {
        response = await agentGatewayRequestJson(transport, {
          url: credential.url + path,
          method: "POST",
          token: credential.token,
          body,
          timeoutMs: options.timeoutMs || AGENT_GATEWAY_ANSWER_TIMEOUT_MS,
        });
      } catch (_error) {
        return await this.agentGatewayCheckAnswer(view, options);
      }
      if (response.status >= 200 && response.status < 300) return { ok: true, view: AGENT_GATEWAY_ANSWERED_VIEW };
      const refusal = agentGatewayRefusal(response.status, response.body, [credential.token]);
      if (refusal) return { ok: false, view, problem: refusal };
      return {
        ok: false,
        view: agentGatewayViewFromResponse(response.status, response.body, { gateId: view.notificationId || view.gateId, paired: true, target: options.target }),
      };
    } catch (_error) {
      return { ok: false, view };
    }
  }

  // An answer that ended without a reply may still have been accepted: SASE
  // marks the gate handled first and does the slow work after. So ask the gate,
  // once. A handled gate here never counts as success: the reply was lost, so
  // the card stays open with the locked view and a retry only when the same
  // gate version is still open.
  async agentGatewayCheckAnswer(view, options) {
    const gateId = view.notificationId || view.gateId;
    const response = await this.agentGatewayFetchDetail(gateId, { ...options, timeoutMs: undefined });
    if (!response) return { ok: false, view: agentGatewayDisconnectedView(options.target) };
    const now = agentGatewayViewFromResponse(response.status, response.body, { gateId, paired: true, target: options.target });
    if (now.state === "already_answered") return { ok: false, view: now, problem: "SASE didn't confirm your answer." };
    if (now.state !== "ready") return { ok: false, view: now };
    return now.gateId === view.gateId && now.gateVersion === view.gateVersion
      ? { ok: false, view, problem: "SASE sent no reply, and the gate is still open. Try again." }
      : { ok: false, view: agentGatewayViewFromResponse(410, null, { gateId, paired: true, target: options.target }) };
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
    try { if (typeof this.agentCardWatchMetadata === "function") this.agentCardWatchMetadata(); } catch (_error) {}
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
    // An answer in flight paints its own result, so a rebuilt card waits for it.
    if (this.gateSubmitInFlight) {
      this.agentGatewayPaintView(agentGatewaySubmittingView(this.gateSubmitSlow), "");
      return false;
    }
    agentGatewayDiscardPendingFeedback(this);
    this.agentGatewayPaintView({ state: "loading", headline: "Checking gate…", detail: "", options: [], retry: false }, "");
    const seq = (this.gateRequestSeq || 0) + 1;
    this.gateRequestSeq = seq;
    // This ends any plan download still on its way.
    if (this.gatePlan && this.gatePlan.state === "loading") this.gatePlan = null;
    // The view and its answer both use the gateway resolved here.
    const target = typeof plugin.agentGatewayTargets === "function"
      ? agentGatewayTargetFor(model.dispatchHost, plugin.agentGatewayTargets())
      : null;
    this.gateTarget = target;
    let response = null;
    try {
      response = await plugin.agentGatewayFetchDetail(model.gateId, { target });
    } catch (_error) {
      response = null;
    }
    if (this.closed || seq !== this.gateRequestSeq) return false;
    const section = this.agentGatewaySectionEl();
    if (!section) return false;
    if (response === null) {
      const paired = typeof plugin.agentGatewayCredential === "function" &&
        agentGatewayIsPairedCredential(plugin.agentGatewayCredential(target));
      this.agentGatewayPaintView(paired ? agentGatewayDisconnectedView(target) : agentGatewayUnpairedView(target), "");
      return true;
    }
    const view = agentGatewayViewFromResponse(response.status, response.body, { gateId: model.gateId, paired: true, target });
    const reads = this.agentPlanExpect(response, view);
    this.agentGatewayPaintView(view, "");
    this.gatePlanLoad = reads ? this.agentPlanRefresh(response, seq) : null;
    return true;
};

// Paint one classifier state. Only `ready` enables answer buttons; every
  // other state is text plus at most one safe button. `problem` says why the
  // last answer did not go through. Unsent feedback for the same gate comes
  // back with its form open, or waits in the plan reader. A plan or another
  // file to read gets a row. Never throws.
AgentCardModal.prototype.agentGatewayPaintView = function (view, feedback, problem) {    try {
      const section = this.agentGatewaySectionEl();
      if (!section) return false;
      const nextView = view && typeof view === "object" ? view : null;
      const previousView = this.gateView;
      const doc = this.agentCardDoc();
      const hadFocus = Boolean(doc.activeElement && typeof section.contains === "function" && section.contains(doc.activeElement));
      const pending = this.gatePendingOption;
      let preservePending = Boolean(
        nextView && nextView === previousView && nextView.state === "ready" &&
        pending && pending.view === nextView && Array.isArray(nextView.options) &&
        nextView.options.includes(pending.option)
      );
      if (!preservePending) agentGatewayDiscardPendingFeedback(this);
      else agentGatewayClearFeedbackInput(this);
      const draft = nextView && nextView.state === "ready" ? agentGatewayDraftFor(this, nextView) : null;
      const plan = nextView && nextView.state !== "loading" ? this.gatePlan : null;
      if (draft && !preservePending && !agentPlanTakesDraft(plan)) {
        const option = nextView.options.find((entry) => entry.id === draft.optionId && entry.feedbackMode === "required");
        if (option) this.gatePendingOption = { view: nextView, option };
        preservePending = Boolean(option);
      }
      this.gateView = nextView;
      this.gateRenderedSelections = new WeakMap();
      while (section.firstChild) section.removeChild(section.firstChild);
      section.appendChild(agentCardEl(doc, "h3", "bob-agent-gateway-title", "Gate"));
      const state = this.gateView ? this.gateView.state : "disconnected";
      const body = section.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-body"));
      body.setAttribute("data-bob-gateway-state", state);
      if (this.gateView && this.gateView.headline) {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-headline", agentPlanHeadline(plan, this.gateView.headline)));
      }
      if (this.gateView && this.gateView.detail) {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-detail", this.gateView.detail));
      }
      if (problem) body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-problem", problem));
      if (plan) body.appendChild(agentPlanRow(doc, plan, Boolean(draft) && agentPlanTakesDraft(plan)));
      if (plan && plan.isPlan) {
        // Reading comes first, so nothing else on the card is highlighted.
        const note = this.cardEl.querySelector("button[" + AGENT_CARD_ACTION_ATTR + '="open-note"]');
        if (note) note.setAttribute("class", "bob-agent-card-action");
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
          if (agentPlanCardOffers(plan, option)) addButton("gateway-option", option.label, !(plan && plan.isPlan), option, optionIndex);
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
            const text = feedback || (draft && draft.optionId === pendingOption.id ? draft.text : "");
            if (typeof text === "string" && text) area.value = text;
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
        if (!agentGatewayIsMobile()) addButton("gateway-pair", state === "unauthorized" ? "Pair again" : "Pair " + (this.gateTarget && this.gateTarget.name || "SASE") + " gateway", true);
        else body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-direction", "Answer in Telegram or SASE on desktop"));
      } else if (state === "fallback") {
        body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-direction",
          (this.gateView && this.gateView.direction) || "Answer in " + agentGatewayElsewhere(this.gateTarget)));
      } else {
        if (this.gateView && this.gateView.retry) addButton("gateway-retry", state === "stale" ? "Refresh to check" : "Retry", true);
      }
      const refId = this.gateView && (this.gateView.notificationId || this.gateView.gateId || this.gateView.gatePrefix);
      if (refId) {
        const meta = body.appendChild(agentCardEl(doc, "div", "bob-agent-gateway-meta",
          "gate " + String(refId).slice(0, 12) + "…" + (this.gateView.gateVersion ? " · " + String(this.gateView.gateVersion).slice(0, 24) : "")));
        meta.setAttribute("aria-label", "Gate reference");
      }
      // Removing the focused button drops the focus, and the card's keys with it.
      if (hadFocus) (this.gateFeedbackEl || this.cardEl).focus();
      if (this.planReader) this.planReader.sync(problem);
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
          plugin.agentGatewayOpenPairModal({ target: this.gateTarget, onPaired: () => { void this.agentGatewayRefresh(); } });
        }
        return true;
      }
      if (action === "gateway-cancel") {
        agentGatewayDiscardPendingFeedback(this);
        this.gateDraft = null;
        if (this.gateView) this.agentGatewayPaintView(this.gateView, "");
        return true;
      }
      if (action === AGENT_PLAN_READ_ACTION) {
        this.agentPlanOpenReader();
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
        // A plan's feedback is written beside its text.
        if (agentPlanTakesDraft(this.gatePlan)) return this.agentPlanOpenReader({ feedback: true });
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
    return this.agentGatewaySend(view, option, feedback);
};

// Send one chosen answer: lock, show progress, then close on confirmation.
// The plan's decisions go with it, at `values` or their defaults. Closing the
// card does not cancel the answer, so its outcome is then a notice. Never
// throws. After a confirmed answer the window closes by default with one
// notice; a conflict or handled gate keeps the window open.
AgentCardModal.prototype.agentGatewaySend = async function (view, option, feedback, values) {
    const plugin = this.agentCardPlugin;
    if (!plugin || this.gateSubmitInFlight || this.closed) return false;
    this.gateSubmitInFlight = true;
    this.gateSubmitSlow = false;
    this.agentGatewayPaintView(agentGatewaySubmittingView(false), "");
    const slow = setTimeout(() => {
      if (this.closed || !this.gateSubmitInFlight) return;
      this.gateSubmitSlow = true;
      this.agentGatewayPaintView(agentGatewaySubmittingView(true), "");
    }, AGENT_GATEWAY_SLOW_ANSWER_MS);
    let result = null;
    try {
      result = await plugin.agentGatewaySubmitAnswer(view, option, feedback, { target: this.gateTarget, plan: this.gatePlan, values });
    } catch (_error) {
      result = null;
    }
    clearTimeout(slow);
    const answered = Boolean(result && result.ok);
    const nextView = (result && result.view) || agentGatewayDisconnectedView(this.gateTarget);
    if (answered) this.gateDraft = null;
    const runName = this.model && this.model.name ? " " + this.model.name : "";
    const successText = "Answered" + runName + ". Its task updates in a few minutes.";
    if (this.closed) {
      this.gateSubmitInFlight = false;
      this.gateSubmitSlow = false;
      if (!answered) plugin.agentGatewayUnsentDraft = this.gateDraft;
      const reason = (result && result.problem) || nextView.headline + ".";
      try {
        new Notice(answered ? successText : "Your answer did not go through. " + reason + " Open the card to check.");
      } catch (_error) {}
      return answered;
    }
    this.gateSubmitInFlight = false;
    this.gateSubmitSlow = false;
    if (answered) {
      try { new Notice(successText); } catch (_error) {}
      const current = plugin.agentCardModal;
      if (!current || current === this) {
        try { this.close(); } catch (_error) {}
      }
      return true;
    }
    this.agentGatewayPaintView(nextView, "", result && result.problem);
    if (nextView.state === "already_answered") {
      try { if (typeof this.agentGatewayFollowNote === "function") this.agentGatewayFollowNote(); } catch (_error) {}
    }
    return false;
};

// Follow the agent note after a gateway answer. Only an open card still
// showing its gate in `answered` or `already_answered` moves: missing or
// damaged cache entries, sends in flight, and editable forms are ignored.
// While the note still says `needs_you` for the same notification ID the card
// stays; when the state moves on or the gate changes the card refreshes once
// from the cache. Old loads are invalidated so late replies cannot repaint.
// Never throws.
AgentCardModal.prototype.agentGatewayFollowNote = function () {
  try {
    if (this.closed) return false;
    if (this.gateSubmitInFlight) return false;
    const view = this.gateView;
    if (!view || (view.state !== "answered" && view.state !== "already_answered")) return false;
    if (this.gatePendingOption || this.gateFeedbackEl) return false;
    const plugin = this.agentCardPlugin;
    const model = this.model;
    const file = this.file;
    if (!plugin || !model || !file) return false;
    const metadata = this.app && this.app.metadataCache;
    if (!metadata || typeof metadata.getFileCache !== "function") return false;
    const cache = metadata.getFileCache(file);
    if (!cache) return false;
    let machines = null;
    try { machines = typeof plugin.agentMachines === "function" ? plugin.agentMachines() : null; } catch (_error) { machines = null; }
    let facts = null;
    try { facts = agentFactsWithMachine(agentCardFactsFromFrontmatter(cache.frontmatter), machines) || Object.freeze({ damaged: true }); } catch (_error) { return false; }
    if (!facts || facts.damaged || facts.unindexed) return false;
    const noteGateId = facts.gateId || "";
    const noteState = facts.state || "";
    const modelGateId = model.gateId || "";
    if (noteState === "needs_you" && noteGateId && noteGateId === modelGateId) return false;
    this.gateRequestSeq = (this.gateRequestSeq || 0) + 1;
    this.gateView = null;
    if (typeof this.agentCardRefreshFromCache === "function") return this.agentCardRefreshFromCache();
    return false;
  } catch (_error) {
    return false;
  }
};
