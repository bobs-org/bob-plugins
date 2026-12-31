// --- Agent Card: modal, openers, and the "Open agent card" command ----------
// `BobLedgerToolsAgentCardMixin`, installed in `310-install-methods.js`.
// Dispatch cards can expose the human accept, request-changes, and drop
// verbs behind `agent_card.actions` in shared Bob config. Manual binds stay
// view-only. Results wait for the metadata cache event before repainting.

// BLT fragments load in stub test environments without Obsidian's Modal; the
// album Schema Card base falls back to a test-safe stand-in there.
const AgentCardModalBase = typeof albumSchemaCardModalBase === "function"
  ? albumSchemaCardModalBase()
  : class AgentCardModalFallback {
    constructor(app) { this.app = app; }
    open() { if (typeof this.onOpen === "function") this.onOpen(); }
    close() { if (typeof this.onClose === "function") this.onClose(); }
  };

// True for a key with no modifier other than Shift.
function agentCardPlainKey(event, key) {
  try {
    if (!event || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return false;
    return String(event.key || "").toLowerCase() === key;
  } catch (error) {
    return false;
  }
}

const AGENT_CARD_ACTIONS_CONFIG_KEY = "agent_card.actions";

function agentCardActionsEnabled(options = {}) {
  return agentConfigSwitch(AGENT_CARD_ACTIONS_CONFIG_KEY, options);
}

function agentCardSafeStem(stem) {
  return typeof stem === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(stem) && !stem.includes("..")
    ? stem
    : "";
}

function agentCardVerbArgs(action, stem, state) {
  const safeStem = agentCardSafeStem(stem);
  if (!safeStem || !state) return null;
  if (!["accept", "request-changes", "drop"].includes(action)) return null;
  return ["agents", action === "request-changes" ? "redo" : action, "-a", safeStem,
    "--expect-state", state, ...(action === "request-changes" ? ["--feedback-file", "-"] : []), "-f", "json"];
}

function agentCardDecodeVerbResponse(stdout, stderr, exitCode) {
  let body = null;
  try { body = JSON.parse(String(stdout || "")); } catch (_error) {}
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "bad-json", message: "Bob returned an unreadable reply." };
  }
  if (body.ok === true && (!Number.isInteger(exitCode) || exitCode === 0)) {
    return { ok: true, report: body };
  }
  const error = body.error && typeof body.error === "object" ? body.error : body;
  return {
    ok: false,
    code: typeof error.code === "string" ? error.code : "bob-refused",
    message: typeof error.message === "string" ? error.message : "Bob could not complete that action.",
  };
}

// `emailTask` is true when the card knows the run's task is a Gmail Task.
function agentCardActionNotice(action, result, emailTask) {
  if (result && result.ok) {
    if (action === "accept") {
      if (result.report && result.report.task_left_open) return "Accepted. The email task is still open.";
      const message = result.report?.close_after?.message;
      if (typeof message === "string" && message) return "Accepted and closed.\n" + message;
      // A repeated accept leaves the task open too, but does not report it.
      return emailTask ? "Accepted." : "Accepted and closed.";
    }
    if (action === "request-changes") return "Changes requested.";
    if (action === "drop") return "Dropped.";
  }
  const code = result && result.code;
  if (code === "agent_refused") return "Ask Bryan to settle agent work.";
  if (code === "state_conflict") return "This run changed. Reopen the card and try again.";
  if (code === "question_answer_required") return "File this question's answer first: close it in its note.";
  if (code === "mail_close_confirmation_required") return "Close the email task under this one first, then accept again.";
  if (action === "request-changes" && code === "invalid_value") return "Feedback must be 1–2,000 characters.";
  const acceptLabel = emailTask ? AGENT_CARD_ACCEPT_EMAIL_LABEL : "Accept & close";
  const label = action === "accept" ? acceptLabel : action === "request-changes" ? "Request changes" : "Drop";
  return `${label} could not finish. Try again.`;
}

class AgentCardFeedbackModal extends AgentCardModalBase {
  constructor(app, options = {}) {
    super(app);
    this.model = options.model || null;
    this.caution = String(options.caution || "");
    this.onSubmit = options.onSubmit;
    this.onCloseCallback = options.onClose;
    this.parentCard = options.parentCard || null;
    this.pending = false;
    this.closed = false;
    this.textarea = null;
  }

  feedbackDoc() {
    const root = this.contentEl || this.modalEl;
    return (root && root.ownerDocument) || (this.app && this.app.document) || (typeof document !== "undefined" ? document : null);
  }

  onOpen() {
    try {
      if (this.modalEl) {
        this.modalEl.addClass?.("bob-agent-card-feedback-modal");
        this.modalEl.setAttribute?.("role", "dialog");
        this.modalEl.setAttribute?.("aria-modal", "true");
        this.modalEl.setAttribute?.("aria-label", "Request changes");
      }
      const content = this.contentEl;
      const doc = this.feedbackDoc();
      if (!content || !doc || typeof doc.createElement !== "function") return;
      content.empty?.();
      const form = agentCardEl(doc, "div", "bob-agent-card-feedback");
      form.appendChild(agentCardEl(doc, "h2", "bob-agent-card-feedback-title", "Request changes"));
      const destination = agentCardEl(doc, "div", "bob-agent-card-feedback-destination", this.model && this.model.feedbackDestination || "→ Checking visibility");
      destination.setAttribute("aria-live", "polite");
      form.appendChild(destination);
      if (this.caution) {
        const caution = form.appendChild(agentCardEl(doc, "div", "bob-agent-card-feedback-caution", this.caution));
        caution.setAttribute("id", "bob-agent-card-feedback-caution");
      }
      const label = form.appendChild(agentCardEl(doc, "label", "bob-agent-card-feedback-label", "Requested changes"));
      // bob-text: literal change-request feedback; never parsed as a Bob link.
      this.textarea = doc.createElement("textarea");
      this.textarea.setAttribute("rows", "6");
      this.textarea.setAttribute("maxlength", String(AGENT_CARD_FEEDBACK_MAX));
      this.textarea.setAttribute("aria-label", "Requested changes");
      if (this.caution) this.textarea.setAttribute("aria-describedby", "bob-agent-card-feedback-caution");
      label.appendChild(this.textarea);
      const actions = form.appendChild(agentCardEl(doc, "div", "bob-agent-card-feedback-actions"));
      this.sendButton = actions.appendChild(agentCardEl(doc, "button", "mod-cta", "Send request"));
      this.sendButton.setAttribute("type", "button");
      this.sendButton.setAttribute("data-bob-agent-card-feedback", "send");
      this.cancelButton = actions.appendChild(agentCardEl(doc, "button", "", "Cancel"));
      this.cancelButton.setAttribute("type", "button");
      this.cancelButton.setAttribute("data-bob-agent-card-feedback", "cancel");
      content.appendChild(form);
      this.feedbackInputListener = () => this.feedbackUpdateSendState();
      this.feedbackClickListener = (event) => this.feedbackOnClick(event);
      this.feedbackKeyListener = (event) => this.feedbackOnKeyDown(event);
      this.textarea.addEventListener?.("input", this.feedbackInputListener);
      content.addEventListener?.("click", this.feedbackClickListener);
      content.addEventListener?.("keydown", this.feedbackKeyListener);
      this.feedbackUpdateSendState();
      this.textarea.focus?.();
    } catch (_error) {}
  }

  feedbackUpdateSendState() {
    const text = this.textarea && typeof this.textarea.value === "string" ? this.textarea.value : "";
    const ready = Boolean(this.model && this.model.feedbackReady);
    const length = Array.from(text).length;
    if (this.sendButton) this.sendButton.disabled = this.pending || !ready || !text.trim() || length > AGENT_CARD_FEEDBACK_MAX;
  }

  feedbackOnClick(event) {
    try {
      const target = event && event.target;
      const button = target && target.closest ? target.closest("[data-bob-agent-card-feedback]") : target;
      const action = button && button.getAttribute ? button.getAttribute("data-bob-agent-card-feedback") : "";
      if (action === "cancel" && !this.pending) this.close();
      else if (action === "send") void this.feedbackSubmit();
    } catch (_error) {}
  }

  feedbackOnKeyDown(event) {
    try {
      if (!event || event.isComposing || event.repeat || !(event.ctrlKey || event.metaKey) || String(event.key || "").toLowerCase() !== "enter") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      void this.feedbackSubmit();
    } catch (_error) {}
  }

  async feedbackSubmit() {
    if (this.pending || !this.model || !this.model.feedbackReady) return false;
    const text = this.textarea && typeof this.textarea.value === "string" ? this.textarea.value : "";
    const length = Array.from(text).length;
    if (!text.trim() || length > AGENT_CARD_FEEDBACK_MAX || typeof this.onSubmit !== "function") return false;
    this.pending = true;
    this.feedbackUpdateSendState();
    if (this.cancelButton) this.cancelButton.disabled = true;
    let result = null;
    try { result = await this.onSubmit(text); } catch (_error) {}
    if (result && result.ok) this.close();
    else {
      this.pending = false;
      if (this.cancelButton) this.cancelButton.disabled = false;
      this.feedbackUpdateSendState();
      this.textarea?.focus?.();
    }
    return Boolean(result && result.ok);
  }

  onClose() {
    this.closed = true;
    try { this.textarea?.removeEventListener?.("input", this.feedbackInputListener); } catch (_error) {}
    try {
      this.contentEl?.removeEventListener?.("click", this.feedbackClickListener);
      this.contentEl?.removeEventListener?.("keydown", this.feedbackKeyListener);
      this.contentEl?.empty?.();
    } catch (_error) {}
    if (typeof this.onCloseCallback === "function") this.onCloseCallback(this);
  }
}

class AgentCardModal extends AgentCardModalBase {
  constructor(app, options = {}) {
    super(app);
    this.agentCardPlugin = options.plugin || null;
    this.model = options.model || null;
    this.file = options.file || null;
    this.sourcePath = String(options.sourcePath || "");
    this.stem = String(options.stem || "");
    this.lineText = String(options.lineText || "");
    this.canceled = options.canceled === true;
    this.runLog = options.runLog === true;
    // Set once this card has filed its run, and while it asks before that.
    this.filed = false;
    this.logQuestionEl = null;
    this.cardActionsEnabled = Boolean(options.cardActionsEnabled);
    this.onCloseCallback = options.onClose;
    this.history = null;
    this.cardEl = null;
    this.closed = false;
    this.agentCardActionPending = false;
    this.agentCardWaitingForMetadata = false;
    this.agentCardCacheRevision = 0;
    this.agentCardActionStartRevision = 0;
    this.feedbackModal = null;
    this.metadataChangeListener = null;
    this.metadataChangeRef = null;
    this.gateRequestSeq = 0;
    this.gateSubmitInFlight = false;
    this.gateSubmitSlow = false;
    this.gateView = null;
    this.gatePlan = null;
    this.gatePlanLoad = null;
    this.gateDraft = null;
    this.gateReading = null;
    this.planReader = null;
    this.gateTarget = null;
    this.gatePendingOption = null;
    this.gateFeedbackEl = null;
    this.gateFeedbackOption = null;
    this.gateFeedbackView = null;
    this.gateRenderedSelections = new WeakMap();
    this.gateClickListener = null;
  }

  agentCardDoc() {
    try {
      const root = this.contentEl || this.modalEl;
      if (root && root.ownerDocument) return root.ownerDocument;
    } catch (error) {}
    try {
      if (this.app && this.app.document) return this.app.document;
    } catch (error) {}
    return typeof document !== "undefined" ? document : null;
  }

  onOpen() {
    try {
      const modalEl = this.modalEl;
      if (modalEl) {
        if (typeof modalEl.addClass === "function") modalEl.addClass(AGENT_CARD_MODAL_CLASS);
        if (typeof modalEl.setAttribute === "function") {
          modalEl.setAttribute("role", "dialog");
          modalEl.setAttribute("aria-modal", "true");
          modalEl.setAttribute("aria-label", "Agent card · " + String(this.model && this.model.name || "agent"));
        }
      }
      const contentEl = this.contentEl;
      if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
      this.cardEl = buildAgentCardElement(this.agentCardDoc(), this.model);
      if (contentEl && this.cardEl && typeof contentEl.appendChild === "function") contentEl.appendChild(this.cardEl);
      if (this.cardActionsEnabled) this.agentCardWatchMetadata();
      if (this.history) this.setHistory(this.history);
      this.agentCardClickListener = (event) => this.agentCardOnClick(event);
      this.agentCardKeyListener = (event) => this.agentCardOnKeyDown(event);
      if (contentEl && typeof contentEl.addEventListener === "function") {
        contentEl.addEventListener("click", this.agentCardClickListener);
        contentEl.addEventListener("keydown", this.agentCardKeyListener);
      }
      try {
        if (typeof bobCardWireCloseKeys === "function") bobCardWireCloseKeys(this, { backOut: () => this.agentCardBackOut() });
      } catch (error) {}
      if (contentEl && typeof contentEl.addEventListener === "function" && !this.gateClickListener) {
        this.gateClickListener = (event) => this.agentGatewayOnClick(event);
        contentEl.addEventListener("click", this.gateClickListener);
      }
      try {
        if (typeof this.agentGatewayMountSection === "function") this.agentGatewayMountSection();
      } catch (error) {}
      this.agentCardFocus();
    } catch (error) {
      // A card that fails to paint still closes normally.
    }
  }

  // Obsidian binds Escape to this method.
  onEscapeKey(event) {
    if (!event || !event.isComposing) this.agentCardBackOut();
    return false;
  }

  // Focus the card itself so its single keys work at once.
  agentCardFocus() {
    try {
      if (this.planReader) return;
      const doc = this.agentCardDoc();
      const win = doc && doc.defaultView;
      const card = this.cardEl;
      if (!win || typeof win.setTimeout !== "function" || !card || typeof card.focus !== "function") return;
      win.setTimeout(() => {
        try { if (!this.closed) card.focus(); } catch (error) {}
      }, 0);
    } catch (error) {}
  }

  // Delegated clicks on the card's buttons. History is a native
  // `<details>`, so its summary toggles itself.
  agentCardOnClick(event) {
    try {
      const target = event && event.target;
      const button = target && typeof target.closest === "function"
        ? target.closest("[" + AGENT_CARD_ACTION_ATTR + "]")
        : target;
      const action = button && typeof button.getAttribute === "function"
        ? button.getAttribute(AGENT_CARD_ACTION_ATTR)
        : "";
      if (action === "open-note" || action === "close" || action === "accept" || action === "request-changes" || action === "drop") {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        this.agentCardAction(action);
      }
    } catch (error) {}
  }

  agentCardOnKeyDown(event) {
    try {
      if (!event || event.defaultPrevented) return;
      if (this.planReader) {
        this.planReader.onKey(event);
        return;
      }
      if (bobCardTypesText(event, this.contentEl)) return;
      if (this.logQuestionEl) {
        this.agentRunLogQuestionKey(event);
        return;
      }
      const read = agentCardPlainKey(event, "p") && this.cardEl.querySelector(".bob-agent-plan-read");
      if (read) {
        bobCardConsume(event);
        this.agentGatewayOnClick({ target: read });
        return;
      }
      let action = "";
      if (agentCardPlainKey(event, "o")) action = "open-note";
      else if (agentCardPlainKey(event, "h")) action = "history";
      else if (agentCardPlainKey(event, "enter") && this.agentCardHasAction("accept")) action = "accept";
      else if (agentCardPlainKey(event, "r") && this.agentCardHasAction("request-changes")) action = "request-changes";
      else if (agentCardPlainKey(event, "d") && this.agentCardHasAction("drop")) action = "drop";
      if (!action) return;
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.agentCardAction(action);
    } catch (error) {}
  }

  agentCardAction(action) {
    try {
      if (this.closed) return false;
      if (this.agentCardActionPending) return false;
      if (action === "close") {
        this.close();
        return true;
      }
      if (action === "history") return this.agentCardToggleHistory();
      if (action === "open-note") return this.agentCardOpenNote();
      if (action === "request-changes") return this.agentCardOpenFeedback();
      if (action === "accept" || action === "drop") {
        const plugin = this.agentCardPlugin;
        if (!plugin || typeof plugin.agentCardRunAction !== "function" || !this.agentCardHasAction(action)) return false;
        if (action === "drop" && this.model.logKind) {
          if (this.model.logKind === "stop") return this.agentRunLogAsk();
          void plugin.agentRunLogFromCard(this);
          return true;
        }
        void plugin.agentCardRunAction(this, action);
        return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  agentCardHistoryEl() {
    try {
      const card = this.cardEl;
      return card && typeof card.querySelector === "function" ? card.querySelector("details.bob-agent-card-history") : null;
    } catch (error) {
      return null;
    }
  }

  agentCardToggleHistory() {
    try {
      const details = this.agentCardHistoryEl();
      if (!details) return false;
      const open = typeof details.hasAttribute === "function"
        ? details.hasAttribute("open")
        : details.getAttribute("open") !== null;
      if (open) details.removeAttribute("open");
      else details.setAttribute("open", "");
      return true;
    } catch (error) {
      return false;
    }
  }

  agentCardHasAction(action) {
    return Boolean(this.model && Array.isArray(this.model.actions) && this.model.actions.some((item) => item.id === action && item.enabled));
  }

  agentCardOpenFeedback() {
    if (!this.agentCardHasAction("request-changes") || !this.model || this.feedbackModal) return Boolean(this.feedbackModal);
    const modal = new AgentCardFeedbackModal(this.app, {
      model: this.model,
      parentCard: this,
      caution: this.agentCardPlugin.agentCardRedoCaution(this.file),
      onSubmit: (text) => this.agentCardPlugin.agentCardRunAction(this, "request-changes", text),
      onClose: (closed) => { if (this.feedbackModal === closed) this.feedbackModal = null; },
    });
    this.feedbackModal = modal;
    modal.open();
    return true;
  }

  agentCardWatchMetadata() {
    try {
      const metadata = this.app && this.app.metadataCache;
      if (!metadata || typeof metadata.on !== "function" || this.metadataChangeRef) return;
      this.metadataChangeListener = (file) => {
        if (!file || !this.file || !agentCardSameLinkPath(file.path, this.file.path)) return;
        this.agentCardCacheRevision += 1;
        if (this.agentCardWaitingForMetadata) this.agentCardRefreshFromCache();
        try { if (typeof this.agentGatewayFollowNote === "function") this.agentGatewayFollowNote(); } catch (_error) {}
      };
      this.metadataChangeRef = metadata.on("changed", this.metadataChangeListener);
    } catch (_error) {}
  }

  agentCardSetBusy(busy) {
    this.agentCardActionPending = Boolean(busy);
    try {
      for (const button of this.cardEl.querySelectorAll("button[" + AGENT_CARD_ACTION_ATTR + "]")) {
        if (busy) button.setAttribute("disabled", "true");
        else {
          const action = this.model.actions.find((item) => item.id === button.getAttribute(AGENT_CARD_ACTION_ATTR));
          if (action && action.enabled) button.removeAttribute("disabled");
        }
      }
    } catch (_error) {}
  }

  agentCardActionStarted() {
    this.agentCardActionStartRevision = this.agentCardCacheRevision;
    this.agentCardWaitingForMetadata = false;
    this.agentCardSetBusy(true);
  }

  agentCardActionFinished(ok) {
    if (!ok) {
      this.agentCardWaitingForMetadata = false;
      this.agentCardSetBusy(false);
      return;
    }
    if (this.agentCardCacheRevision > this.agentCardActionStartRevision) this.agentCardRefreshFromCache();
    else this.agentCardWaitingForMetadata = true;
  }

  agentCardRefreshFromCache() {
    try {
      const metadata = this.app && this.app.metadataCache;
      const cache = metadata && typeof metadata.getFileCache === "function" ? metadata.getFileCache(this.file) : null;
      const plugin = this.agentCardPlugin;
      const machines = plugin && typeof plugin.agentMachines === "function" ? plugin.agentMachines() : null;
      const facts = cache
        ? agentFactsWithMachine(agentCardFactsFromFrontmatter(cache.frontmatter), machines) || Object.freeze({ damaged: true })
        : Object.freeze({ unindexed: true });
      const now = plugin && typeof plugin.agentChipsNow === "function" ? plugin.agentChipsNow() : new Date();
      const model = agentCardModel(facts, {
        stem: this.stem,
        lineText: this.lineText,
        canceled: this.canceled,
        now,
        hasNote: Boolean(this.file),
        cardActionsEnabled: this.cardActionsEnabled,
        runLog: this.runLog,
        folder: this.agentCardPlugin.agentWalkFolder(),
        filed: this.filed,
      });
      if (!model) return false;
      this.model = this.model && this.model.emailTask ? agentCardEmailTaskModel(model) : model;
      this.agentCardWaitingForMetadata = false;
      this.agentCardActionPending = false;
      this.logQuestionEl = null;
      const content = this.contentEl;
      const doc = this.agentCardDoc();
      // An open reader stays, with its text, scroll position, and focus.
      if (this.planReader && this.cardEl) content.removeChild(this.cardEl);
      else if (content && typeof content.empty === "function") content.empty();
      this.cardEl = buildAgentCardElement(doc, this.model);
      if (content && this.cardEl && typeof content.appendChild === "function") content.appendChild(this.cardEl);
      if (this.history) this.setHistory(this.history);
      try {
        if (typeof this.agentGatewayMountSection === "function" && !this.closed) this.agentGatewayMountSection();
        if (this.planReader && !this.agentGatewaySectionEl()) {
          this.gateView = null;
          this.planReader.sync();
        }
      } catch (_error) {}
      this.agentCardFocus();
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Open the agent note itself (never an agent-authored link), then close.
  agentCardOpenNote() {
    try {
      const file = this.file;
      const workspace = this.app && this.app.workspace;
      if (!file || !workspace || typeof workspace.openLinkText !== "function") return false;
      const path = String(file.path || "");
      if (!path) return false;
      this.close();
      void Promise.resolve(workspace.openLinkText(path, this.sourcePath, false)).catch(() => {});
      return true;
    } catch (error) {
      return false;
    }
  }

  // Relabel Accept in place, so focus and a pressed button keep their state.
  setEmailTask() {
    try {
      if (this.closed || !this.cardEl) return false;
      this.model = agentCardEmailTaskModel(this.model);
      const button = this.cardEl.querySelector(`button[${AGENT_CARD_ACTION_ATTR}="accept"]`);
      if (button) button.querySelector(".bob-agent-card-action-label").textContent = AGENT_CARD_ACCEPT_EMAIL_LABEL;
      this.cardEl.querySelector(".bob-agent-card-hint").textContent = this.model.hint;
      return true;
    } catch (error) {
      return false;
    }
  }

  setHistory(history) {
    try {
      this.history = history || null;
      if (this.closed || !this.cardEl || typeof this.cardEl.querySelector !== "function") return false;
      const body = this.cardEl.querySelector("div.bob-agent-card-history-body");
      return paintAgentCardHistory(body, this.history, this.agentCardDoc());
    } catch (error) {
      return false;
    }
  }

  onClose() {
    this.closed = true;
    this.gateRequestSeq = (this.gateRequestSeq || 0) + 1;
    this.gateSubmitInFlight = false;
    try { if (this.gateFeedbackEl) this.gateFeedbackEl.value = ""; } catch (_error) {}
    this.gateFeedbackEl = null;
    this.gateFeedbackOption = null;
    this.gateFeedbackView = null;
    this.gatePendingOption = null;
    this.gateRenderedSelections = new WeakMap();
    try { if (this.feedbackModal) this.feedbackModal.close(); } catch (_error) {}
    this.agentCardRemoveMetadataListener();
    try { if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this); } catch (error) {}
    try {
      const contentEl = this.contentEl;
      if (contentEl && typeof contentEl.removeEventListener === "function") {
        contentEl.removeEventListener("click", this.agentCardClickListener);
        contentEl.removeEventListener("keydown", this.agentCardKeyListener);
        if (this.gateClickListener) contentEl.removeEventListener("click", this.gateClickListener);
      }
      this.gateClickListener = null;
      if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
    } catch (error) {}
    this.cardEl = null;
    this.planReader = null;
    const plugin = this.agentCardPlugin;
    if (plugin && plugin.agentCardModal === this) plugin.agentCardModal = null;
    // Last, and once, so the opener finds the card already gone.
    const closed = this.onCloseCallback;
    this.onCloseCallback = null;
    try { if (typeof closed === "function") closed(); } catch (_error) {}
  }

  agentCardRemoveMetadataListener() {
    try {
      const metadata = this.app && this.app.metadataCache;
      if (this.metadataChangeRef && metadata && typeof metadata.offref === "function") metadata.offref(this.metadataChangeRef);
      else if (this.metadataChangeListener && metadata && typeof metadata.off === "function") metadata.off("changed", this.metadataChangeListener);
    } catch (_error) {}
    this.metadataChangeRef = null;
    this.metadataChangeListener = null;
  }
}

// Same vault path, ignoring case and a `.md` suffix.
function agentCardSameLinkPath(left, right) {
  const tidy = (value) => String(value || "").trim().replace(/\.md$/i, "").toLowerCase();
  return tidy(left) !== "" && tidy(left) === tidy(right);
}

class BobLedgerToolsAgentCardMixin {
  agentCardActionsEnabled() {
    return agentCardActionsEnabled();
  }

  setupAgentCard() {
    try {
      if (typeof this.addCommand !== "function") return;
      this.addCommand({
        id: "open-agent-card",
        name: "Open agent card",
        editorCheckCallback: (checking, editor, view) => this.agentCardCommand(checking, editor, view),
      });
    } catch (error) {
      // The command is best-effort.
    }
  }

  // The agent link under the caret (else the line's first one) opens.
  // When the caret line holds no agent link of its own, fall back to an
  // armed task-link agent mark under the caret (else the first armed one).
  agentCardCommand(checking, editor, view) {
    try {
      if (!editor || typeof editor.getCursor !== "function" || typeof editor.getLine !== "function") return false;
      const cursor = editor.getCursor();
      const lineText = String(editor.getLine(cursor && cursor.line) || "");
      // The configured agents folder first, as on the `]a` walk; the default
      // folder's links keep the cards their chips open.
      const configured = agentLinkTokens(lineText, this.agentWalkFolder());
      const tokens = configured.length ? configured : agentLinkTokens(lineText);
      const file = view && view.file;
      const sourcePath = file && typeof file.path === "string" ? file.path : "";
      if (tokens.length) {
        if (checking) return true;
        const ch = Number(cursor && cursor.ch);
        const token = tokens.find((entry) => ch >= entry.start && ch <= entry.end) || tokens[0];
        this.openAgentCard({ pathPart: token.pathPart, stem: token.stem, sourcePath, lineText });
        return true;
      }
      if (typeof this.taskLinkAgentMarkFallbackTarget !== "function") return false;
      const ch = Number(cursor && cursor.ch);
      let fallback = null;
      try {
        fallback = this.taskLinkAgentMarkFallbackTarget(sourcePath, lineText, ch, editor);
      } catch (error) {
        fallback = null;
      }
      if (!fallback) return false;
      if (checking) return true;
      this.openAgentCard(fallback);
      return true;
    } catch (error) {
      return false;
    }
  }

  // One stable opener for every Live Preview chip widget.
  agentCardEditorOpener() {
    if (typeof this.agentCardEditorOpenFn !== "function") {
      this.agentCardEditorOpenFn = (view, dom) => this.openAgentCardFromEditorChip(view, dom);
    }
    return this.agentCardEditorOpenFn;
  }

  // The chip widget sits right after its link's `]]`, so its position names
  // the link; the line is read at click time, never from a stale build.
  openAgentCardFromEditorChip(view, dom) {
    try {
      if (!view || !view.state || typeof view.posAtDOM !== "function") return null;
      const pos = view.posAtDOM(dom);
      const line = view.state.doc.lineAt(pos);
      const offset = pos - line.from;
      const tokens = agentLinkTokens(line.text);
      if (!tokens.length) return null;
      const before = tokens.filter((entry) => entry.end <= offset);
      const token = tokens.find((entry) => entry.end === offset) || before[before.length - 1] || tokens[0];
      const info = editorInfoField ? view.state.field(editorInfoField) : null;
      const sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      return this.openAgentCard({ pathPart: token.pathPart, stem: token.stem, sourcePath, lineText: line.text });
    } catch (error) {
      return null;
    }
  }

  // Arm (or disarm) a Reading-view chip host on every sweep.
  agentCardArmReadingChip(host, model, target) {
    try {
      if (model && model.card) {
        const canceled = model.state === AGENT_STOPPING.state ? { canceled: true } : {};
        return armAgentChipCard(host, () => this.openAgentCardFromReading({ ...target, ...canceled }));
      }
      return disarmAgentChipCard(host);
    } catch (error) {
      return false;
    }
  }

  openAgentCardFromReading(target) {
    try {
      const lineText = this.agentCardReadingLineText(target);
      return this.openAgentCard({
        pathPart: target && target.path,
        stem: target && target.stem,
        sourcePath: target && target.sourcePath,
        lineText,
        ...(target && target.canceled ? { canceled: true } : {}),
      });
    } catch (error) {
      return null;
    }
  }

  // The raw task line behind a Reading-view chip: the section's source line
  // that links the note, else the owning list item's own visible text.
  agentCardReadingLineText(target) {
    try {
      const record = target && target.record;
      const ctx = record && record.ctx;
      const info = ctx && typeof ctx.getSectionInfo === "function" ? ctx.getSectionInfo(record.el) : null;
      if (info && typeof info.text === "string") {
        const lines = info.text.split(/\r?\n/).slice(Number(info.lineStart) || 0, (Number(info.lineEnd) || 0) + 1);
        for (const line of lines) {
          if (agentLinkTokens(line).some((token) => agentCardSameLinkPath(token.pathPart, target.path))) return line;
        }
      }
      return this.agentCardReadingItemText(target);
    } catch (error) {
      return "";
    }
  }

  agentCardReadingItemText(target) {
    try {
      const anchor = target && target.anchor;
      const item = typeof this.agentChipReadingOwnerItem === "function"
        ? this.agentChipReadingOwnerItem(anchor)
        : null;
      if (!item) return "";
      let text = "";
      for (const node of Array.from(item.childNodes || [])) {
        if (!node) continue;
        if (node.nodeType === 3) {
          text += String(node.nodeValue || "");
          continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "UL" || tag === "OL") continue;
        const classes = String(typeof node.getAttribute === "function" ? node.getAttribute("class") || "" : "").split(/\s+/);
        if (classes.includes(AGENT_CHIP_CLASS)) continue;
        if (tag === "A" && typeof this.agentChipReadingLinkPath === "function" &&
          AGENT_LINK_PATH_RE.test(this.agentChipReadingLinkPath(node))) continue;
        text += String(node.textContent || "");
      }
      return text;
    } catch (error) {
      return "";
    }
  }

  // One agent link's note as the card reads it: `{ file, facts }`, from the
  // metadata cache only. Without a file both are null.
  agentCardNote(pathPart, sourcePath, machines) {
    const metadataCache = this.app && this.app.metadataCache;
    let file = null;
    let facts = null;
    if (pathPart && metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
      file = metadataCache.getFirstLinkpathDest(pathPart, sourcePath) || null;
    }
    if (file && typeof metadataCache.getFileCache === "function") {
      const cache = metadataCache.getFileCache(file);
      facts = cache
        ? agentFactsWithMachine(agentCardFactsFromFrontmatter(cache.frontmatter), machines) ||
          Object.freeze({ damaged: true })
        : Object.freeze({ unindexed: true });
    }
    return { file, facts };
  }

  // Open the card for one agent link. Reads the metadata cache now and the
  // note text once (History); writes nothing. `request.onClose` runs once, when
  // the card closes. Returns the modal.
  openAgentCard(request) {
    try {
      const pathPart = String(request && request.pathPart || "");
      const sourcePath = String(request && request.sourcePath || "");
      const { file, facts } = this.agentCardNote(pathPart, sourcePath, this.agentMachines());
      const now = typeof this.agentChipsNow === "function" ? this.agentChipsNow() : new Date();
      const cardActionsEnabled = typeof this.agentCardActionsEnabled === "function"
        ? this.agentCardActionsEnabled()
        : agentCardActionsEnabled();
      const runLog = this.agentRunLogEnabled();
      const model = agentCardModel(facts, {
        stem: request && request.stem,
        lineText: request && request.lineText,
        canceled: request && request.canceled,
        now,
        hasNote: Boolean(file),
        cardActionsEnabled,
        runLog,
        folder: this.agentWalkFolder(),
      });
      if (!model) return null;
      try {
        if (this.agentCardModal && typeof this.agentCardModal.close === "function") this.agentCardModal.close();
      } catch (error) {}
      const modal = new AgentCardModal(this.app, {
        plugin: this,
        model,
        file,
        sourcePath,
        stem: request && request.stem,
        lineText: request && request.lineText,
        canceled: request && request.canceled,
        cardActionsEnabled,
        runLog,
        onClose: request && request.onClose,
      });
      this.agentCardModal = modal;
      modal.open();
      modal.historyRead = this.agentCardReadHistory(modal, file);
      modal.emailTaskRead = this.agentCardReadEmailTask(modal, file);
      return modal;
    } catch (error) {
      return null;
    }
  }

  async agentCardRunAction(modal, action, feedback) {
    const model = modal && modal.model;
    if (!modal || modal.closed || modal.agentCardActionPending || !model || !model.cardActionsEnabled) {
      return { ok: false, code: "unavailable" };
    }
    if (!modal.agentCardHasAction(action)) return { ok: false, code: "state_conflict" };
    if (action === "request-changes") {
      const text = typeof feedback === "string" ? feedback : "";
      const length = Array.from(text).length;
      if (!model.feedbackReady || !text.trim() || length > AGENT_CARD_FEEDBACK_MAX) {
        return { ok: false, code: model.feedbackReady ? "invalid_value" : "visibility_unknown" };
      }
    }
    const stem = agentCardSafeStem(model.agentStem);
    if (!stem || stem !== agentCardSafeStem(modal.stem)) return { ok: false, code: "unavailable" };
    const args = agentCardVerbArgs(action, stem, model.pill.state);
    if (!args) return { ok: false, code: "unavailable" };
    modal.agentCardActionStarted();
    if (action === "accept" && this.questionTaskConfiguredKey() && !(await this.agentCardFileAnswer(modal.file))) {
      modal.agentCardActionFinished(false);
      return { ok: false, code: "answer_not_filed" };
    }
    let result;
    try {
      const spawn = typeof this.agentCardSpawnJson === "function"
        ? this.agentCardSpawnJson.bind(this)
        : bobSpawnJson;
      const verb = action === "request-changes" ? "redo" : action;
      result = await spawn(args, agentCardDecodeVerbResponse, {
        commandLabel: `bob agents ${verb}`,
        resolveBobPath: () => this.apiStatsBobPath?.() || { path: "bob", source: "path" },
        getVaultPath: () => {
          return typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null;
        },
        stdin: action === "request-changes" ? feedback : undefined,
      });
    } catch (_error) {
      result = { ok: false, code: "spawn-failed" };
    }
    try { new Notice(agentCardActionNotice(action, result, Boolean(modal.model.emailTask))); } catch (_error) {}
    modal.agentCardActionFinished(Boolean(result && result.ok));
    return result || { ok: false, code: "spawn-failed" };
  }

  // bob accepts a question only after it is settled, so the Answer Card comes
  // first, and the note has its change on disk. Resolves to whether bob may be
  // asked to accept.
  async agentCardFileAnswer(file) {
    const question = await this.agentCardQuestion(file);
    if (!question) return true;
    const asked = await this.answerCardOpen({ ...question, decline: true, leaveNote: true, openingKeys: ["Enter"] });
    const { ok, error } = asked.filing ? await this.answerCardSettle(asked.filing) : asked;
    if (error) new Notice(`Not accepted — ${error.message}`);
    return ok === true;
  }

  // The task an agent note names, as `{ note, blockId }`. Throws without one.
  agentCardTaskLink(file) {
    const { task } = agentCardFactsFromFrontmatter(this.app.metadataCache.getFileCache(file).frontmatter);
    const [, linkpath, blockId] = /^\[\[([^\][|#]+)#\^([A-Za-z0-9-]+)(?:\|[^\][]*)?\]\]$/.exec(task);
    return { note: this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path), blockId };
  }

  // What the request-changes step says about agents that already build on this
  // run's work, or "".
  agentCardRedoCaution(file) {
    try {
      const { note, blockId } = this.agentCardTaskLink(file);
      return agentWaitRedoCaution(this.agentWaitsStartedFrom({ path: note.path, blockId }));
    } catch (_error) {
      return "";
    }
  }

  // Where the run's task is now, as `{ path, text, line, blockId }` with a
  // 1-based line (0 when the note no longer holds it). Throws when unreadable.
  async agentCardBoundTask(file) {
    const { note, blockId } = this.agentCardTaskLink(file);
    const text = await this.app.vault.read(note);
    const line = text.split(/\r\n?|\n/).findIndex((row) => pomodoroThemeTrailingBlockId(row) === blockId) + 1;
    return { path: note.path, text, line, blockId };
  }

  // The run's task as the Answer Card opens it when it is a question, or null.
  // An unreadable task is left to bob, which refuses an unsettled question itself.
  async agentCardQuestion(file) {
    try {
      const { path, text, line, blockId } = await this.agentCardBoundTask(file);
      const question = this.answerCardQuestion({ path, text, line });
      return question && { locator: `${path}#^${blockId}`, title: question.title, note: path, text, line };
    } catch (_error) {
      return null;
    }
  }

  // Share one task read for the email label and the optional Accept preview.
  // A task that cannot be read keeps the usual label.
  async agentCardReadEmailTask(modal, file) {
    try {
      if (!modal.agentCardHasAction("accept")) return false;
      const card = modal.cardEl;
      const { path, text, line, blockId } = await this.agentCardBoundTask(file);
      if (!line || modal.closed || modal.cardEl !== card) return false;
      const lines = text.split(/\r\n?|\n/);
      const row = lines[line - 1];
      if (this.gmailTaskWiresForRow(row, lines, line - 1, path).length) return modal.setEmailTask();
      if (!agentChipLineClosed(row) && !modal.agentCardActionPending) {
        modal.closeAfterRead = agentCardPreviewCloseAfter(modal, this.api?.closeAfter, { path, blockId });
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  // The one `cachedRead` per open; the card paints History when it lands.
  agentCardReadHistory(modal, file) {
    try {
      const vault = this.app && this.app.vault;
      if (!file || !vault || typeof vault.cachedRead !== "function") {
        modal.setHistory(agentCardHistory(null));
        return Promise.resolve(false);
      }
      return Promise.resolve(vault.cachedRead(file)).then(
        (text) => modal.setHistory(agentCardHistory(text)),
        () => modal.setHistory(agentCardHistory(null)),
      );
    } catch (error) {
      return Promise.resolve(false);
    }
  }

  teardownAgentCard() {
    try {
      if (this.agentCardModal && typeof this.agentCardModal.close === "function") this.agentCardModal.close();
    } catch (error) {}
    this.agentCardModal = null;
  }
}
