// --- Agent Card gateway answers: pure model & safety classifier ------------
// Epic 5 (`plugins-card-gateway`): inline gate answering from the Agent Card
// through the authenticated SASE gateway. This fragment is pure and never
// throws: no Obsidian imports, no network, no vault writes. Transport,
// pairing storage, and modal wiring live in `271m-plugin-agent-gateway.js`.
//
// Config (shared bob `config.yml`, both inert by default):
// - `agent_card.gateway_answers` (boolean, default false)
// - `agent_card.gateway_url` (validated `https://` or loopback `http://`,
//   trailing slash stripped, default "")
//
// Credentials live ONLY in Obsidian device-local storage
// (`app.loadLocalStorage` / `app.saveLocalStorage`) under
// `bob-ledger-tools:sase-gateway-auth:v1` — never vault notes, Agent Notes,
// `.obsidian/*/data.json`, `~/.config/bob/config.yml`, the ledger, or audit
// logs. `agentGatewayRedact` guarantees tokens and pairing codes never reach
// errors, notices, tooltips, or DOM attributes.

const AGENT_GATEWAY_CONFIG_SECTION = "agent_card";
const AGENT_GATEWAY_ANSWERS_KEY = "gateway_answers";
const AGENT_GATEWAY_URL_KEY = "gateway_url";
const AGENT_GATEWAY_STORAGE_KEY = "bob-ledger-tools:sase-gateway-auth:v1";
const AGENT_GATEWAY_PAIR_SCHEMA_VERSION = 1;
const AGENT_GATEWAY_SCHEMA_VERSION = 6;
const AGENT_GATEWAY_GATE_KINDS = Object.freeze([
  "plan_approval",
  "epic_approval",
  "hitl",
  "launch_approval",
  "custom_gate",
]);
const AGENT_GATEWAY_QUESTION_KINDS = Object.freeze([
  "user_question",
]);
const AGENT_GATEWAY_GET_TIMEOUT_MS = 5000;
const AGENT_GATEWAY_POST_TIMEOUT_MS = 10000;
const AGENT_GATEWAY_FEEDBACK_MAX = 2000;
const AGENT_GATEWAY_ID_MAX = 128;
const AGENT_GATEWAY_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

// Gate detail UI states. Only `ready` enables answer buttons; `submitting`
// and `answered` lock them. Never throws.
const AGENT_GATEWAY_VIEW_STATES = Object.freeze([
  "loading",
  "disconnected",
  "unpaired",
  "unauthorized",
  "already_answered",
  "stale",
  "fallback",
  "ready",
  "submitting",
  "answered",
]);

function agentGatewayIsMobile(options) {
  try {
    const platform = options && options.platform !== undefined
      ? options.platform
      : (typeof Platform !== "undefined" ? Platform : null);
    return Boolean(platform && platform.isMobile === true);
  } catch (_error) {
    return false;
  }
}

function agentGatewayTrimUrl(value) {
  try {
    return String(value || "").trim().replace(/\/+$/, "");
  } catch (_error) {
    return "";
  }
}

// Validated gateway URL: `https://` anywhere, or `http://` only for loopback
// (`localhost`, `127.*`, `[::1]`). Anything else is "".
function agentGatewayNormalizeUrl(value) {
  try {
    const url = agentGatewayTrimUrl(value);
    if (!url) return "";
    if (/^https:\/\//i.test(url)) return url;
    const loopback = /^http:\/\/(localhost|\[::1\]|127(?:\.\d{1,3}){3})(:\d+)?(\/.*)?$/i;
    return loopback.test(url) ? url : "";
  } catch (_error) {
    return "";
  }
}

// Shared-config reader for the gateway switch and URL. Defaults off/empty so
// the card stays identical to epic 4 when unconfigured. Never throws.
function agentCardGatewayConfig(options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule = opts.fsModule === undefined
      ? (typeof sharedConfigRequireOptionalNodeModule === "function"
        ? sharedConfigRequireOptionalNodeModule("fs")
        : (typeof planRequireOptionalNodeModule === "function" ? planRequireOptionalNodeModule("fs") : null))
      : opts.fsModule;
    if (!fsModule) return Object.freeze({ answers: false, url: "" });
    const parser = opts.parseYaml === undefined
      ? (typeof parseYaml !== "undefined" ? parseYaml : null)
      : opts.parseYaml;
    if (typeof parser !== "function" || typeof sharedConfigSnapshotSafe !== "function") {
      return Object.freeze({ answers: false, url: "" });
    }
    const configPath = opts.configPath || (typeof sharedConfigPath === "function" ? sharedConfigPath(opts) : "");
    const base = { configPath, env: opts.env, osModule: opts.osModule, fsModule, parseYaml: parser };
    const snapshot = sharedConfigSnapshotSafe(base);
    const parsed = snapshot && snapshot.status === "ok" && snapshot.parsed && typeof snapshot.parsed === "object"
      ? snapshot.parsed
      : null;
    const section = parsed && parsed[AGENT_GATEWAY_CONFIG_SECTION] && typeof parsed[AGENT_GATEWAY_CONFIG_SECTION] === "object"
      ? parsed[AGENT_GATEWAY_CONFIG_SECTION]
      : null;
    const answers = Boolean(section && section[AGENT_GATEWAY_ANSWERS_KEY] === true);
    const url = section ? agentGatewayNormalizeUrl(section[AGENT_GATEWAY_URL_KEY]) : "";
    return Object.freeze({ answers, url });
  } catch (_error) {
    return Object.freeze({ answers: false, url: "" });
  }
}

// Validate a stored device-local credential record. Shape:
// `{ version: 1, url, deviceId, displayName, token, mobileOptIn }`.
// Returns the frozen record or null. Never throws; never logs the token.
function agentGatewayValidateCredential(value) {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.version !== 1) return null;
    const url = agentGatewayNormalizeUrl(value.url);
    const deviceId = typeof value.deviceId === "string" ? value.deviceId.trim() : "";
    const token = typeof value.token === "string" ? value.token : "";
    if (!url || !deviceId || !token) return null;
    if (deviceId.length > AGENT_GATEWAY_ID_MAX || token.length > 4096) return null;
    const displayName = typeof value.displayName === "string" ? value.displayName.slice(0, 160) : "";
    return Object.freeze({
      version: 1,
      url,
      deviceId,
      displayName,
      token,
      mobileOptIn: value.mobileOptIn === true,
    });
  } catch (_error) {
    return null;
  }
}

// Load the device-local credential through an injected storage adapter
// (`{ load(), save(), clear() }`). Returns the validated record or null.
function agentGatewayLoadCredential(adapter) {
  try {
    if (!adapter || typeof adapter.load !== "function") return null;
    return agentGatewayValidateCredential(adapter.load(AGENT_GATEWAY_STORAGE_KEY));
  } catch (_error) {
    return null;
  }
}

// Redact bearer tokens and pairing codes from any message before it reaches
// a Notice, error, tooltip, or DOM attribute. `secrets` is an array of
// strings to scrub; over-long or empty entries are ignored. Never throws.
function agentGatewayRedact(message, secrets) {
  try {
    let text = String(message || "");
    const list = Array.isArray(secrets) ? secrets : [secrets];
    for (const secret of list) {
      if (typeof secret !== "string" || secret.length < 4 || secret.length > 8192) continue;
      text = text.split(secret).join("‹redacted›");
    }
    return text;
  } catch (_error) {
    return String(message || "").slice(0, 500);
  }
}

// Validate one opaque gate identifier (`gate_id`, `expected_gate_id`,
// `expected_version`, `idempotency_key` charset). Empty is invalid.
function agentGatewayValidId(value) {
  try {
    return typeof value === "string" && AGENT_GATEWAY_ID_RE.test(value);
  } catch (_error) {
    return false;
  }
}

// A per-attempt idempotency key (`[A-Za-z0-9._:-]`, <= 128 chars).
// `random` is injectable (`() => string`) for tests.
function agentGatewayNewIdempotencyKey(random) {
  try {
    if (typeof random === "function") {
      const candidate = String(random() || "");
      if (agentGatewayValidId(candidate)) return candidate;
    }
    const hex = "0123456789abcdef";
    let tail = "";
    try {
      const bytes = typeof require === "function" ? require("crypto").randomBytes(16) : null;
      tail = bytes ? bytes.toString("hex") : "";
    } catch (_error) {
      tail = "";
    }
    if (!tail) {
      tail = "";
      for (let index = 0; index < 32; index += 1) {
        tail += hex[Math.floor(Math.random() * 16)];
      }
    }
    return "card-" + String(Date.now().toString(36)) + "-" + tail.slice(0, 32);
  } catch (_error) {
    return "card-" + String(Date.now().toString(36));
  }
}

// True when an option (raw gateway JSON `feedback` or a normalized
// `feedbackMode`) demands free-text feedback. Never throws.
function agentGatewayFeedbackRequired(option) {
  try {
    return Boolean(option && (option.feedback === "required" || option.feedbackMode === "required"));
  } catch (_error) {
    return false;
  }
}

// Deterministic POST body for `POST /api/v1/actions/gate/{id}`.
function agentGatewayGateActionBody(detail, option, feedback) {
  try {
    const clean = typeof feedback === "string" ? feedback : "";
    const length = Array.from(clean).length;
    if (length > AGENT_GATEWAY_FEEDBACK_MAX) return null;
    if (agentGatewayFeedbackRequired(option) && !clean.trim()) return null;
    if (!detail || !agentGatewayValidId(detail.gateId) || !detail.gateVersion) return null;
    const rawIds = option && Array.isArray(option.selectedOptionIds) && option.selectedOptionIds.length
      ? option.selectedOptionIds
      : (option && typeof option.id === "string" && option.id ? [option.id] : []);
    const selectedOptionIds = rawIds.slice();
    if (selectedOptionIds.some((entry) => typeof entry !== "string" || !entry.trim())) return null;
    return Object.freeze({
      schema_version: AGENT_GATEWAY_SCHEMA_VERSION,
      selected_option_ids: Object.freeze(selectedOptionIds),
      feedback: clean ? clean : null,
      expected_gate_id: detail.gateId,
      expected_version: detail.gateVersion,
      idempotency_key: detail.idempotencyKey || agentGatewayNewIdempotencyKey(),
    });
  } catch (_error) {
    return null;
  }
}

// Deterministic POST body for `POST /api/v1/actions/question/{id}/answer`.
function agentGatewayQuestionActionBody(detail, choice, feedback) {
  try {
    const clean = typeof feedback === "string" ? feedback : "";
    if (Array.from(clean).length > AGENT_GATEWAY_FEEDBACK_MAX) return null;
    if (!detail || !agentGatewayValidId(detail.gateId) || !detail.gateVersion) return null;
    if (agentGatewayFeedbackRequired(choice) && !clean.trim()) return null;
    if (!choice || !Number.isInteger(choice.questionIndex) || choice.questionIndex < 0) return null;
    const optionId = typeof choice.optionId === "string" && choice.optionId.trim()
      ? choice.optionId
      : "";
    const optionLabel = typeof choice.optionLabel === "string" && choice.optionLabel.trim()
      ? choice.optionLabel
      : "";
    const optionIndex = Number.isInteger(choice.optionIndex) && choice.optionIndex >= 0
      ? choice.optionIndex
      : null;
    if (!optionId && !optionLabel && optionIndex === null) return null;
    const body = {
      schema_version: AGENT_GATEWAY_SCHEMA_VERSION,
      question_index: choice.questionIndex,
      global_note: clean ? clean : null,
      expected_gate_id: detail.gateId,
      expected_version: detail.gateVersion,
      idempotency_key: detail.idempotencyKey || agentGatewayNewIdempotencyKey(),
    };
    if (optionId) body.selected_option_id = optionId;
    if (optionLabel) body.selected_option_label = optionLabel;
    if (optionIndex !== null) body.selected_option_index = optionIndex;
    return Object.freeze(body);
  } catch (_error) {
    return null;
  }
}

function agentGatewayOptionHasInputs(raw) {
  const inputs = raw && raw.inputs;
  if (Array.isArray(inputs)) return inputs.length > 0;
  return Boolean(inputs && typeof inputs === "object" && Object.keys(inputs).length > 0);
}

function agentGatewaySafeText(value, maxLen) {
  try {
    let text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    if (!text) return "";
    text = text.replace(/\bgh_[A-Za-z0-9_.-]+\b/gi, "").replace(/\s+/g, " ").trim();
    if (!text) return "";
    const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 240;
    return text.length > limit ? text.slice(0, limit) : text;
  } catch (_error) {
    return "";
  }
}

function agentGatewayContainsProjectKey(value) {
  return typeof value === "string" && /\bgh_[A-Za-z0-9_.-]+\b/i.test(value);
}

// Normalize one gate option into an answerable button model, or null when
// the option must fail closed (`requires_tty`, structured `inputs`).
function agentGatewayAnswerableOption(raw) {
  try {
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw.id === "string" ? raw.id.trim() : (typeof raw.optionId === "string" ? raw.optionId.trim() : "");
    if (!id || id.length > AGENT_GATEWAY_ID_MAX) return null;
    if (raw.requires_tty === true || raw.requiresTty === true) return null;
    if (agentGatewayOptionHasInputs(raw)) return null;
    const label = typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim().slice(0, 160)
      : id;
    const feedback = raw.feedback === "required" ? "required" : (raw.feedback === "optional" ? "optional" : "none");
    return Object.freeze({
      id,
      selectedOptionIds: Object.freeze([id]),
      label,
      feedbackMode: feedback,
      kind: "gate",
    });
  } catch (_error) {
    return null;
  }
}

// Normalize one `GateBranchWire` (`{ options, submit }`) into a single
// button, or fail closed if any option requires TTY or structured inputs.
function agentGatewayAnswerableBranch(rawBranch) {
  try {
    if (!rawBranch || typeof rawBranch !== "object" || Array.isArray(rawBranch)) {
      return { button: null, requiresTty: false };
    }
    const branchOptions = Array.isArray(rawBranch.options) ? rawBranch.options : [];
    if (!branchOptions.length) return { button: null, requiresTty: false };
    let requiresTty = false;
    let hasStructured = false;
    const optionIds = [];
    let feedbackMode = "none";
    for (const rawOpt of branchOptions) {
      if (!rawOpt || typeof rawOpt !== "object") return { button: null, requiresTty: false };
      if (rawOpt.requires_tty === true || rawOpt.requiresTty === true) requiresTty = true;
      if (agentGatewayOptionHasInputs(rawOpt)) hasStructured = true;
      const optId = typeof rawOpt.id === "string" ? rawOpt.id : "";
      if (!optId.trim() || optId.length > AGENT_GATEWAY_ID_MAX) return { button: null, requiresTty };
      optionIds.push(optId);
      if (rawOpt.feedback === "required") feedbackMode = "required";
      else if (rawOpt.feedback === "optional" && feedbackMode !== "required") feedbackMode = "optional";
    }
    if (requiresTty || hasStructured) {
      return { button: null, requiresTty };
    }
    const submitLabel = rawBranch.submit && typeof rawBranch.submit.label === "string"
      ? rawBranch.submit.label
      : "";
    const firstLabel = typeof branchOptions[0].label === "string"
      ? branchOptions[0].label
      : "";
    const label = submitLabel || firstLabel || optionIds[0];
    if (agentGatewayContainsProjectKey(label)) {
      return { button: null, requiresTty: false, unsafeLabel: true };
    }
    if (!label.trim()) return { button: null, requiresTty: false };
    return {
      button: Object.freeze({
        id: optionIds.join("+"),
        selectedOptionIds: Object.freeze(optionIds),
        label,
        feedbackMode,
        kind: "gate",
      }),
      requiresTty: false,
    };
  } catch (_error) {
    return { button: null, requiresTty: false };
  }
}

// Normalize one `MobileQuestionOptionWire` (`{ id, label, description }`) into
// an answerable button model. `id` may be null/absent for UserQuestion options.
function agentGatewayAnswerableQuestionOption(raw, questionIndex, optionIndex) {
  try {
    if (!raw || typeof raw !== "object") return null;
    if (!Number.isInteger(questionIndex) || questionIndex < 0) return null;
    if (raw.requires_tty === true || raw.requiresTty === true) return null;
    if (agentGatewayOptionHasInputs(raw)) return null;
    const rawId = typeof raw.id === "string"
      ? raw.id
      : (typeof raw.optionId === "string" ? raw.optionId : "");
    const rawLabel = typeof raw.label === "string" ? raw.label : "";
    if (!rawLabel.trim() && !rawId.trim()) return null;
    if (rawId && rawId.length > AGENT_GATEWAY_ID_MAX) return null;
    const displayLabel = rawLabel || rawId;
    if (!displayLabel.trim() || agentGatewayContainsProjectKey(displayLabel)) return null;
    const optionLabel = rawLabel;
    const id = rawId || optionLabel;
    const idx = Number.isInteger(optionIndex) && optionIndex >= 0 ? optionIndex : 0;
    return Object.freeze({
      id,
      optionId: rawId || null,
      optionLabel,
      optionIndex: idx,
      label: displayLabel,
      feedbackMode: "none",
      kind: "question",
      questionIndex,
    });
  } catch (_error) {
    return null;
  }
}

// Classify a live gate-detail response (`MobileNotificationDetailResponseWire`)
// into an explicit safe UI state. `status` is the HTTP status (0/null on
// network failure); `body` is the parsed JSON (or null); `context` carries
// `{ gateId, paired }`. Only `ready` enables buttons.
function agentGatewayViewFromResponse(status, body, context) {
  try {
    const ctx = context && typeof context === "object" ? context : {};
    const wantId = typeof ctx.gateId === "string" ? ctx.gateId : "";
    const fail = (state, headline, detail, extra) => Object.freeze({
      state,
      headline: String(headline || ""),
      detail: String(detail || ""),
      options: Object.freeze([]),
      retry: state === "disconnected" || state === "stale",
      ...(extra && typeof extra === "object" ? extra : {}),
    });
    if (ctx.paired !== true) {
      return fail("unpaired", "Gateway not paired", "Pair this device to answer gates here.", { mobile: true });
    }
    if (status === null || status === undefined || status === 0) {
      return fail("disconnected", "Gateway disconnected", "Answer in SASE or Telegram.");
    }
    if (status === 401 || status === 403) {
      return fail("unauthorized", "Gateway session expired — pair again", "Pair again to keep answering here.");
    }
    if (status === 404) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 409) {
      const detail = body && typeof body === "object" ? String(body.detail || body.code || "") : "";
      if (/already_handled|conflict_already_handled/i.test(detail)) {
        return fail("already_answered", "Already answered", "Waiting for harvest.");
      }
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 410) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 400 && body && typeof body === "object" && body.code === "unsupported_action") {
      return fail("fallback", "This gate needs SASE or Telegram", "Answer in SASE or Telegram.");
    }
    if (typeof status === "number" && (status < 200 || status >= 300)) {
      return fail("disconnected", "Gateway disconnected", "Answer in SASE or Telegram.");
    }
    if (!body || typeof body !== "object") {
      return fail("disconnected", "Gateway disconnected", "Answer in SASE or Telegram.");
    }
    const action = body.action && typeof body.action === "object" ? body.action : null;
    const notification = body.notification && typeof body.notification === "object" ? body.notification : null;
    const dismissed = Boolean(notification && notification.dismissed === true);
    const state = action && typeof action.state === "string" ? action.state : "";
    if (state === "already_handled" || dismissed) {
      return fail("already_answered", "Already answered", "Waiting for harvest.");
    }
    if (state === "stale" || state === "missing_request" || state === "missing_target") {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const identity = action && action.identity && typeof action.identity === "object" ? action.identity : null;
    const notificationId = identity && typeof identity.notification_id === "string" && identity.notification_id
      ? identity.notification_id
      : (notification && typeof notification.id === "string" && notification.id ? notification.id : wantId);
    if (wantId && notificationId && notificationId !== wantId) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (!agentGatewayValidId(notificationId)) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const rawKind = action && typeof action.kind === "string" ? action.kind.trim() : "";
    const isGate = AGENT_GATEWAY_GATE_KINDS.includes(rawKind);
    const isQuestion = AGENT_GATEWAY_QUESTION_KINDS.includes(rawKind);
    if (state === "unsupported" || (!isGate && !isQuestion)) {
      return fail("fallback", "This gate needs SASE or Telegram", "Answer in SASE or Telegram.");
    }
    if (state !== "available") {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const gateId = typeof action.gate_id === "string" ? action.gate_id : "";
    const gateVersion = typeof action.gate_version === "string" ? action.gate_version : "";
    if (!agentGatewayValidId(gateId) || !gateVersion) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const noteSummary = agentGatewaySafeText(notification && notification.notes_summary, 240);
    const firstNote = agentGatewaySafeText(Array.isArray(body.notes) ? body.notes[0] : "", 240);
    const noteText = noteSummary || firstNote;
    const actionLabel = agentGatewaySafeText(
      notification && notification.action_summary && notification.action_summary.label,
      160,
    );
    if (isQuestion) {
      const questions = Array.isArray(action.questions) ? action.questions : [];
      if (questions.length !== 1) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "multi_question" });
      }
      const q0 = questions[0];
      if (!q0 || typeof q0 !== "object" || q0.multi_select === true || q0.multiSelect === true) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "multi_select" });
      }
      if (agentGatewayContainsProjectKey(q0.header) || agentGatewayContainsProjectKey(q0.question)) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "unsafe_label" });
      }
      const qIndex = Number.isInteger(q0.index) && q0.index >= 0 ? q0.index : 0;
      const rawOptions = Array.isArray(q0.options) ? q0.options : [];
      const options = rawOptions.map((raw, idx) => agentGatewayAnswerableQuestionOption(raw, qIndex, idx));
      if (!options.length || options.some((option) => !option)) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "structured_inputs" });
      }
      if (new Set(options.map((option) => option.label)).size !== options.length) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "ambiguous_options" });
      }
      const qHeader = agentGatewaySafeText(q0.header, 160);
      const qText = agentGatewaySafeText(q0.question, 240);
      const headline = qHeader || (noteText ? noteText.slice(0, 160) : "") || actionLabel || "Needs you";
      const detail = qText || (noteText && noteText !== headline ? noteText : "");
      return Object.freeze({
        state: "ready",
        headline,
        detail,
        options: Object.freeze(options),
        retry: false,
        notificationId,
        gateId,
        gateVersion,
        kind: "question",
      });
    }
    const rawBranches = Array.isArray(action.branches) ? action.branches : [];
    const options = [];
    let sawRequiresTty = false;
    let sawUnsafeLabel = false;
    for (const rawBranch of rawBranches) {
      const parsed = agentGatewayAnswerableBranch(rawBranch);
      if (parsed && parsed.requiresTty) sawRequiresTty = true;
      if (parsed && parsed.unsafeLabel) sawUnsafeLabel = true;
      if (parsed && parsed.button) options.push(parsed.button);
    }
    if (sawUnsafeLabel || new Set(options.map((option) => option.label)).size !== options.length) {
      return fail("fallback", "This gate needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "unsafe_or_ambiguous_options" });
    }
    if (!options.length) {
      const reason = sawRequiresTty ? "requires_tty" : "structured_inputs";
      return fail(
        "fallback",
        reason === "requires_tty" ? "This gate needs a terminal" : "This gate needs SASE or Telegram",
        "Answer in SASE or Telegram.",
        { reason },
      );
    }
    const headline = (noteText ? noteText.slice(0, 160) : "") || actionLabel || "Needs you";
    const detail = noteText && noteText !== headline
      ? noteText
      : (actionLabel && headline !== actionLabel ? actionLabel : "");
    return Object.freeze({
      state: "ready",
      headline,
      detail,
      options: Object.freeze(options),
      retry: false,
      notificationId,
      gateId,
      gateVersion,
      kind: "gate",
    });
  } catch (_error) {
    return Object.freeze({
      state: "disconnected",
      headline: "Gateway disconnected",
      detail: "Answer in SASE or Telegram.",
      options: Object.freeze([]),
      retry: true,
    });
  }
}

// Calm mobile fallback panel model: waiting state, short gate prefix, and a
// clear direction. Zero network requests, zero subprocesses. Never throws.
function agentGatewayMobileFallback(facts) {
  try {
    const reason = facts && typeof facts.reason === "string" ? facts.reason.trim().replace(/\s+/g, " ") : "";
    const gateId = facts && typeof facts.gateId === "string" ? facts.gateId : "";
    const prefix = gateId ? String(gateId).slice(0, 12) : "";
    return Object.freeze({
      state: "fallback",
      headline: reason ? "Needs you · " + reason.slice(0, 120) : "Needs you",
      gatePrefix: prefix,
      direction: "Answer in Telegram or SASE on desktop",
      mobile: true,
    });
  } catch (_error) {
    return Object.freeze({
      state: "fallback",
      headline: "Needs you",
      gatePrefix: "",
      direction: "Answer in Telegram or SASE on desktop",
      mobile: true,
    });
  }
}

// Build the `GET /api/v1/notifications/{gate_id}` path. Null when the gate
// ID is not a safe opaque ID (fail closed, no request). Never throws.
function agentGatewayDetailPath(gateId) {
  try {
    if (!agentGatewayValidId(gateId)) return null;
    return "/api/v1/notifications/" + gateId;
  } catch (_error) {
    return null;
  }
}

// Build the POST action path for a ready gate detail. Null unless the detail
// is a `ready` view with a valid notification/gate ID. Never throws.
function agentGatewayAnswerPath(view, option) {
  try {
    if (!view || view.state !== "ready") return null;
    const prefix = typeof view.notificationId === "string" && view.notificationId
      ? view.notificationId
      : view.gateId;
    if (!agentGatewayValidId(prefix)) return null;
    if (view.kind === "question") {
      if (!option || !Number.isInteger(option.questionIndex) || option.questionIndex < 0) return null;
      return "/api/v1/actions/question/" + prefix + "/answer";
    }
    return "/api/v1/actions/gate/" + prefix;
  } catch (_error) {
    return null;
  }
}
