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
const AGENT_GATEWAY_SCHEMA_VERSION = 6;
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
      ? (typeof requireOptionalNodeModule === "function" ? requireOptionalNodeModule("fs") : null)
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
    if (!option || typeof option.id !== "string" || !option.id) return null;
    return Object.freeze({
      schema_version: AGENT_GATEWAY_SCHEMA_VERSION,
      expected_gate_id: detail.gateId,
      expected_version: detail.gateVersion,
      idempotency_key: detail.idempotencyKey || agentGatewayNewIdempotencyKey(),
      selectedOptionIds: Object.freeze([option.id]),
      feedback: clean,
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
    if (!choice || typeof choice.questionIndex !== "number" || typeof choice.optionId !== "string" || !choice.optionId) return null;
    return Object.freeze({
      schema_version: AGENT_GATEWAY_SCHEMA_VERSION,
      expected_gate_id: detail.gateId,
      expected_version: detail.gateVersion,
      idempotency_key: detail.idempotencyKey || agentGatewayNewIdempotencyKey(),
      question_index: choice.questionIndex,
      selectedOptionIds: Object.freeze([choice.optionId]),
      feedback: clean,
    });
  } catch (_error) {
    return null;
  }
}

// Normalize one gate option/branch into an answerable button model, or null
// when the option must fail closed (`requires_tty`, structured `inputs`).
function agentGatewayAnswerableOption(raw) {
  try {
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw.id === "string" ? raw.id.trim() : (typeof raw.optionId === "string" ? raw.optionId.trim() : "");
    if (!id || id.length > AGENT_GATEWAY_ID_MAX) return null;
    if (raw.requires_tty === true || raw.requiresTty === true) return null;
    const inputs = raw.inputs;
    if (Array.isArray(inputs) ? inputs.length > 0 : (inputs && typeof inputs === "object" && Object.keys(inputs).length > 0)) return null;
    const label = typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim().slice(0, 160)
      : id;
    const feedback = raw.feedback === "required" ? "required" : (raw.feedback === "optional" ? "optional" : "none");
    return Object.freeze({ id, label, feedbackMode: feedback, kind: "gate" });
  } catch (_error) {
    return null;
  }
}

// Normalize one UserQuestion option into an answerable button model.
function agentGatewayAnswerableQuestionOption(raw, questionIndex) {
  try {
    const base = agentGatewayAnswerableOption(raw);
    if (!base) return null;
    if (!Number.isInteger(questionIndex) || questionIndex < 0) return null;
    return Object.freeze({ ...base, kind: "question", questionIndex });
  } catch (_error) {
    return null;
  }
}

// Classify a live gate-detail response into an explicit safe UI state.
// `status` is the HTTP status (0/null on network failure); `body` is the
// parsed JSON (or null); `context` carries `{ gateId, transport }` where
// `transport` is "paired" | "unpaired". Only `ready` enables buttons.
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
    if (typeof status === "number" && (status < 200 || status >= 300)) {
      return fail("disconnected", "Gateway disconnected", "Answer in SASE or Telegram.");
    }
    if (!body || typeof body !== "object") {
      return fail("disconnected", "Gateway disconnected", "Answer in SASE or Telegram.");
    }
    const action = body.action && typeof body.action === "object" ? body.action : null;
    const dismissed = body.notification && typeof body.notification === "object" && body.notification.dismissed === true;
    const state = action && typeof action.state === "string" ? action.state : "";
    if (state === "already_handled" || dismissed) {
      return fail("already_answered", "Already answered", "Waiting for harvest.");
    }
    if (state === "stale" || state === "missing_request" || state === "missing_target") {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (state !== "available") {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const gateId = typeof body.gate_id === "string" ? body.gate_id : (typeof body.gateId === "string" ? body.gateId : "");
    const gateVersion = typeof body.gate_version === "string" ? body.gate_version : (typeof body.gateVersion === "string" ? body.gateVersion : "");
    if (!agentGatewayValidId(gateId) || typeof gateVersion !== "string" || !gateVersion) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (wantId && gateId !== wantId) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    const kind = typeof body.kind === "string" ? body.kind : (Array.isArray(body.questions) ? "question" : "gate");
    if (kind !== "gate" && kind !== "question") {
      return fail("fallback", "This gate needs SASE or Telegram", "Answer in SASE or Telegram.");
    }
    if (body.requires_tty === true) {
      return fail("fallback", "This gate needs a terminal", "Answer in SASE or Telegram.", { reason: "requires_tty" });
    }
    const rawOptions = Array.isArray(body.options) ? body.options : (Array.isArray(body.branches) ? body.branches : []);
    if (kind === "question") {
      const questions = Array.isArray(body.questions) ? body.questions : [];
      if (questions.length !== 1) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "multi_question" });
      }
      if (questions[0] && questions[0].multi_select === true) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "multi_select" });
      }
      const options = rawOptions
        .map((raw) => agentGatewayAnswerableOption(raw))
        .filter(Boolean)
        .map((option) => Object.freeze({ ...option, kind: "question", questionIndex: 0 }));
      if (!options.length) {
        return fail("fallback", "This question needs SASE or Telegram", "Answer in SASE or Telegram.", { reason: "structured_inputs" });
      }
      return Object.freeze({
        state: "ready",
        headline: typeof body.header === "string" ? body.header.slice(0, 160) : "Needs you",
        detail: typeof body.question === "string" ? body.question.slice(0, 240) : "",
        options: Object.freeze(options),
        retry: false,
        gateId,
        gateVersion,
        kind: "question",
      });
    }
    const options = rawOptions.map((raw) => agentGatewayAnswerableOption(raw)).filter(Boolean);
    if (!options.length) {
      const reason = rawOptions.some((raw) => raw && (raw.requires_tty === true || raw.requiresTty === true))
        ? "requires_tty"
        : "structured_inputs";
      return fail("fallback", reason === "requires_tty" ? "This gate needs a terminal" : "This gate needs SASE or Telegram", "Answer in SASE or Telegram.", { reason });
    }
    return Object.freeze({
      state: "ready",
      headline: typeof body.header === "string" ? body.header.slice(0, 160) : "Needs you",
      detail: typeof body.short === "string" ? body.short.slice(0, 240) : "",
      options: Object.freeze(options),
      retry: false,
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
// is a `ready` view with a valid gate ID. Never throws.
function agentGatewayAnswerPath(view, option) {
  try {
    if (!view || view.state !== "ready" || !agentGatewayValidId(view.gateId)) return null;
    if (view.kind === "question") {
      if (!option || !Number.isInteger(option.questionIndex) || option.questionIndex < 0) return null;
      return "/api/v1/actions/question/" + view.gateId + "/answer";
    }
    return "/api/v1/actions/gate/" + view.gateId;
  } catch (_error) {
    return null;
  }
}
