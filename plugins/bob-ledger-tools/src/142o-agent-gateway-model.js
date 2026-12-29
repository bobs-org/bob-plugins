// --- Agent Card gateway answers: pure model & safety classifier ------------
// Epic 5 (`plugins-card-gateway`): inline gate answering from the Agent Card
// through the authenticated SASE gateway. This fragment is pure and never
// throws: no Obsidian imports, no network, no vault writes. Transport,
// pairing storage, and modal wiring live in `271m-plugin-agent-gateway.js`.
//
// Config (shared bob `config.yml`, both inert by default):
// - `agent_card.gateway_answers` (boolean, default false)
// - `agent_card.gateway_url` (validated `https://` or loopback `http://`,
//   trailing slash stripped, default ""): the default machine's gateway when
//   its `agents.machines` row names none
// - `agents.machines[].gateway_url` (same validation): each machine's gateway
//
// A gate lives on the machine that launched the run, so its answer goes to
// that machine's gateway and never to another one.
//
// Credentials live ONLY in Obsidian device-local storage
// (`app.loadLocalStorage` / `app.saveLocalStorage`), one per gateway URL under
// `bob-ledger-tools:sase-gateway-auth:v2` — never vault notes, Agent Notes,
// `.obsidian/*/data.json`, `~/.config/bob/config.yml`, the ledger, or audit
// logs. `agentGatewayRedact` guarantees tokens and pairing codes never reach
// errors, notices, tooltips, or DOM attributes.

const AGENT_GATEWAY_CONFIG_SECTION = "agent_card";
const AGENT_GATEWAY_ANSWERS_KEY = "gateway_answers";
const AGENT_GATEWAY_URL_KEY = "gateway_url";
const AGENT_GATEWAY_STORAGE_KEY = "bob-ledger-tools:sase-gateway-auth:v2";
// The single credential of earlier builds; folded into the store on read.
const AGENT_GATEWAY_LEGACY_STORAGE_KEY = "bob-ledger-tools:sase-gateway-auth:v1";
const AGENT_GATEWAY_STORE_VERSION = 2;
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
// SASE replies only after the approval's own work, which often takes longer
// than ten seconds. The card says so after `SLOW` and waits up to `ANSWER`.
const AGENT_GATEWAY_ANSWER_TIMEOUT_MS = 180000;
const AGENT_GATEWAY_SLOW_ANSWER_MS = 10000;
const AGENT_GATEWAY_FEEDBACK_MAX = 2000;
const AGENT_GATEWAY_ID_MAX = 128;
const AGENT_GATEWAY_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

// Gate detail UI states. Only `ready` enables answer buttons; `submitting`
// and `answered` lock them. Never throws.
const AGENT_GATEWAY_VIEW_STATES = Object.freeze([
  "loading",
  "disconnected",
  "problem",
  "unconfigured",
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

// Shared-config reader for the gateway switch, the default gateway URL, and
// the machines that carry their own. Defaults off/empty so the card stays
// identical to epic 4 when unconfigured. Never throws.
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
    const agents = parsed && parsed.agents && typeof parsed.agents === "object" ? parsed.agents : null;
    return Object.freeze({
      answers,
      url,
      machines: taskSaseMachinesNormalize(agents),
      writer: agentMachineSlug(agents && agents.writer),
    });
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

// One key per gateway: scheme and host in lower case, no default port, no
// trailing slash. "" when the URL is not an allowed gateway.
function agentGatewayUrlKey(value) {
  const url = agentGatewayNormalizeUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return parsed.protocol + "//" + parsed.host + parsed.pathname.replace(/\/+$/, "");
  } catch (_error) {
    return url;
  }
}

// The gateways this config knows, in config order. Exactly one is the default
// machine's; only that one may use `agent_card.gateway_url`. `host` and `hosts`
// match a note's machine, and `name` is what messages say: empty without a usable
// machines list, so a single-gateway setup reads as it always has.
function agentGatewayTargets(config) {
  const cfg = config && typeof config === "object" ? config : {};
  const defaultUrl = agentGatewayNormalizeUrl(cfg.url);
  const list = cfg.machines && !cfg.machines.invalid ? cfg.machines : null;
  const targets = (list ? list.machines : []).map((machine) => {
    const isDefault = machine.name === list.defaultName;
    return {
      name: machine.name,
      host: machine.name,
      hosts: machine.hosts,
      label: machine.label,
      color: machine.color,
      isDefault,
      known: true,
      url: agentGatewayNormalizeUrl(machine.gateway_url) || (isDefault ? defaultUrl : ""),
    };
  });
  if (!targets.some((target) => target.isDefault)) {
    const host = typeof cfg.writer === "string" ? cfg.writer : "";
    targets.unshift({ name: "", host, hosts: [], label: "", color: null, isDefault: true, known: true, url: defaultUrl });
  }
  return Object.freeze(targets.map((target) => Object.freeze(target)));
}

// The gateway that owns one note's gates, from its `dispatch_host`, which may
// be a machine's old name. A note without one belongs to the default machine. A
// configured row wins over the unnamed default. A machine the config does not
// know gets a target with no URL, never the default's.
function agentGatewayTargetFor(dispatchHost, targets) {
  const host = agentMachineSlug(dispatchHost);
  const hit = host
    ? taskSaseMachineRow(host, { machines: targets }) || targets.find((target) => target.host === host)
    : targets.find((target) => target.isDefault);
  return hit || Object.freeze({ name: host, host, hosts: [], label: "", color: null, isDefault: false, known: false, url: "" });
}

function agentGatewayForeignKeys(targets) {
  return targets.filter((target) => !target.isDefault && target.url).map((target) => agentGatewayUrlKey(target.url));
}

// The device-local pairings: `{ gateways: Map<urlKey, credential>, defaultKey }`.
// `defaultKey` is the gateway paired for the default machine, which keeps
// working when the config names no URL or spells it another way.
function agentGatewayStoreFrom(value) {
  const gateways = new Map();
  try {
    const rows = value && value.version === AGENT_GATEWAY_STORE_VERSION && Array.isArray(value.gateways) ? value.gateways : [];
    for (const row of rows) {
      const credential = agentGatewayValidateCredential(row);
      if (credential) gateways.set(agentGatewayUrlKey(credential.url), credential);
    }
  } catch (_error) {}
  const defaultKey = value && typeof value.defaultKey === "string" && gateways.has(value.defaultKey) ? value.defaultKey : "";
  return { gateways, defaultKey };
}

// Write the store, or remove it once no pairing is left.
function agentGatewaySaveStore(adapter, store) {
  try {
    if (!store.gateways.size) return adapter.clear(AGENT_GATEWAY_STORAGE_KEY);
    return adapter.save(AGENT_GATEWAY_STORAGE_KEY, {
      version: AGENT_GATEWAY_STORE_VERSION,
      gateways: Array.from(store.gateways.values(), (credential) => ({ ...credential })),
      defaultKey: store.defaultKey,
    });
  } catch (_error) {
    return false;
  }
}

// Add one pairing. A default-machine pairing replaces the previous one unless
// that gateway belongs to another machine (`foreignKeys`).
function agentGatewayStorePut(store, credential, foreignKeys, isDefault) {
  const key = agentGatewayUrlKey(credential.url);
  const old = store.defaultKey;
  if (isDefault) {
    if (old && old !== key && !foreignKeys.includes(old)) store.gateways.delete(old);
    store.defaultKey = key;
  }
  store.gateways.set(key, credential);
  return store;
}

// Load every pairing through an injected storage adapter (`{ load(), save(),
// clear() }`). An earlier build's single credential belongs to the default
// machine: it joins the store, and its old record goes only once the new one
// reads back, so no pairing is lost.
function agentGatewayLoadStore(adapter) {
  let store = agentGatewayStoreFrom(null);
  try {
    store = agentGatewayStoreFrom(adapter.load(AGENT_GATEWAY_STORAGE_KEY));
    const legacy = agentGatewayValidateCredential(adapter.load(AGENT_GATEWAY_LEGACY_STORAGE_KEY));
    if (!legacy) return store;
    agentGatewayStorePut(store, legacy, Array.from(store.gateways.keys()), true);
    const kept = agentGatewaySaveStore(adapter, store) &&
      agentGatewayStoreFrom(adapter.load(AGENT_GATEWAY_STORAGE_KEY)).gateways.get(store.defaultKey);
    if (kept && kept.token === legacy.token) adapter.clear(AGENT_GATEWAY_LEGACY_STORAGE_KEY);
  } catch (_error) {}
  return store;
}

// The store key of one target's pairing, or "". Only the default machine may
// use `defaultKey`, and never when that gateway is another machine's.
function agentGatewayPairedKey(store, target, targets) {
  if (!target || !target.known) return "";
  const key = agentGatewayUrlKey(target.url);
  if (key && store.gateways.has(key)) return key;
  if (!target.isDefault || agentGatewayForeignKeys(targets).includes(store.defaultKey)) return "";
  return store.defaultKey;
}

function agentGatewayCredentialFor(store, target, targets) {
  return store.gateways.get(agentGatewayPairedKey(store, target, targets)) || null;
}

const AGENT_GATEWAY_PAIR_STATUS = Object.freeze({
  paired: "Paired",
  unpaired: "Not paired",
  unconfigured: "No gateway URL",
});

// One Pair-list row per named machine.
function agentGatewayPairRows(targets, store) {
  return targets.filter((target) => target.name).map((target) => {
    const status = agentGatewayCredentialFor(store, target, targets) ? "paired" : target.url ? "unpaired" : "unconfigured";
    return Object.freeze({ target, status, statusText: AGENT_GATEWAY_PAIR_STATUS[status] });
  });
}

function agentGatewayLabel(target) {
  return target && target.name ? target.name + " gateway" : "Gateway";
}

// Where to run `sase mobile gateway pair` for one target.
function agentGatewayPairHost(target) {
  return target && target.host || "the gateway's machine";
}

// Read the pairing ID and code out of whatever `sase mobile gateway pair`
// printed, or the two bare values in either order. Both come back as strings
// only when the text holds exactly one of each; `message` says what is missing
// and never repeats a value. Codes keep their leading zeros.
function agentGatewayPairingFrom(text) {
  const source = typeof text === "string" ? text : "";
  const result = (message, pairingId = "", code = "") => Object.freeze({ pairingId, code, message });
  if (!source.trim()) return result("");
  const ids = new Set();
  const codes = new Set();
  // The whole hex run goes, so digits inside an ID never count as a code. A
  // code pasted right after its ID extends that run by exactly six digits.
  const rest = source.replace(/pair_([0-9a-f]*)/g, (_run, hex) => {
    const match = /^([0-9a-f]{32})(\d{6})?$/.exec(hex);
    if (match) ids.add("pair_" + match[1]);
    if (match && match[2]) codes.add(match[2]);
    return " ";
  });
  for (const digits of rest.match(/\d+/g) || []) {
    if (digits.length === 6) codes.add(digits);
  }
  if (ids.size > 1 || codes.size > 1) return result("Found multiple IDs or codes. Paste only the newest output.");
  if (ids.size && codes.size) return result("Pairing ID and code found. Press Enter to pair.", ...ids, ...codes);
  if (ids.size) return result("Pairing ID found. The six-digit code is missing.");
  if (codes.size) return result("Code found. The pairing ID (pair_…) is missing.");
  return result("No pairing ID or code here. Paste everything the command prints.");
}

// Where else to answer. Telegram carries only the default machine's gates.
function agentGatewayElsewhere(target) {
  return target && target.name && !target.isDefault ? "SASE on " + target.name : "SASE or Telegram";
}

function agentGatewayAnswerIn(target) {
  return "Answer in " + agentGatewayElsewhere(target) + ".";
}

// The view for a target with no usable pairing: one that can be paired, or a
// machine whose gateway the config does not name.
function agentGatewayUnpairedView(target) {
  const label = agentGatewayLabel(target);
  if (!target || !target.name || target.url) {
    return { state: "unpaired", headline: label + " not paired", detail: "Pair this device to answer gates here.", options: [], retry: false };
  }
  return {
    state: "unconfigured",
    headline: "No gateway for " + target.name,
    detail: (target.known
      ? "Set gateway_url for " + target.name + " in bob/config.yml. "
      : target.name + " is not in agents.machines. ") + agentGatewayAnswerIn(target),
    options: [],
    retry: false,
  };
}

function agentGatewayDisconnectedView(target) {
  return { state: "disconnected", headline: agentGatewayLabel(target) + " disconnected", detail: agentGatewayAnswerIn(target), options: [], retry: true };
}

const AGENT_GATEWAY_ANSWERED_VIEW = Object.freeze({
  state: "answered",
  headline: "Answered",
  detail: "Its task updates in a few minutes.",
  options: Object.freeze([]),
  retry: false,
});

function agentGatewaySubmittingView(slow) {
  return {
    state: "submitting",
    headline: "Answering…",
    detail: slow ? "SASE is still working. You can close this card." : "",
    options: [],
    retry: false,
  };
}

// SASE's own words when it refuses an answer but leaves the gate open (`400`),
// without the wire prefix. "" for every other reply.
function agentGatewayRefusal(status, body, secrets) {
  if (status !== 400 || (body && body.code === "unsupported_action")) return "";
  const message = body && typeof body.message === "string" ? body.message.replace(/^invalid action request:\s*/i, "") : "";
  return agentGatewaySafeText(agentGatewayRedact(message, secrets), 300) || "SASE refused this answer.";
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

// Deterministic POST body for `POST /api/v1/actions/gate/{id}`. `optionInputs`
// (`{ optionId: { field: value } }`) joins the body only when there is one.
function agentGatewayGateActionBody(detail, option, feedback, optionInputs) {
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
      ...(optionInputs ? { option_inputs: optionInputs } : {}),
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
// `{ gateId, paired, target }`. Only `ready` enables buttons.
function agentGatewayViewFromResponse(status, body, context) {
  try {
    const ctx = context && typeof context === "object" ? context : {};
    const label = agentGatewayLabel(ctx.target);
    const answerIn = agentGatewayAnswerIn(ctx.target);
    const needs = " needs " + agentGatewayElsewhere(ctx.target);
    const wantId = typeof ctx.gateId === "string" ? ctx.gateId : "";
    const fail = (state, headline, detail, extra) => Object.freeze({
      state,
      headline: String(headline || ""),
      detail: String(detail || ""),
      options: Object.freeze([]),
      retry: state === "disconnected" || state === "problem" || state === "stale",
      ...(extra && typeof extra === "object" ? extra : {}),
    });
    if (ctx.paired !== true) {
      return fail("unpaired", label + " not paired", "Pair this device to answer gates here.", { mobile: true });
    }
    if (status === null || status === undefined || status === 0) {
      return fail("disconnected", label + " disconnected", answerIn);
    }
    if (status === 401 || status === 403) {
      return fail("unauthorized", label + " session expired — pair again", "Pair again to keep answering here.");
    }
    if (status === 404) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 409) {
      const detail = body && typeof body === "object" ? String(body.detail || body.code || "") : "";
      if (/already_handled|conflict_already_handled/i.test(detail)) {
        return fail("already_answered", "Already handled", "Its task updates in a few minutes.");
      }
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 410) {
      return fail("stale", "Gate changed or expired", "Refresh to check.");
    }
    if (status === 400 && body && typeof body === "object" && body.code === "unsupported_action") {
      return fail("fallback", "This gate" + needs, answerIn);
    }
    if (typeof status === "number" && (status < 200 || status >= 300)) {
      return fail("problem", label + " had a problem", "Retry checks the gate first, or answer in " + agentGatewayElsewhere(ctx.target) + ".");
    }
    if (!body || typeof body !== "object") {
      return fail("disconnected", label + " disconnected", answerIn);
    }
    const action = body.action && typeof body.action === "object" ? body.action : null;
    const notification = body.notification && typeof body.notification === "object" ? body.notification : null;
    const dismissed = Boolean(notification && notification.dismissed === true);
    const state = action && typeof action.state === "string" ? action.state : "";
    if (state === "already_handled" || dismissed) {
      return fail("already_answered", "Already handled", "Its task updates in a few minutes.");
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
      return fail("fallback", "This gate" + needs, answerIn);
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
        return fail("fallback", "This question" + needs, answerIn, { reason: "multi_question" });
      }
      const q0 = questions[0];
      if (!q0 || typeof q0 !== "object" || q0.multi_select === true || q0.multiSelect === true) {
        return fail("fallback", "This question" + needs, answerIn, { reason: "multi_select" });
      }
      if (agentGatewayContainsProjectKey(q0.header) || agentGatewayContainsProjectKey(q0.question)) {
        return fail("fallback", "This question" + needs, answerIn, { reason: "unsafe_label" });
      }
      const qIndex = Number.isInteger(q0.index) && q0.index >= 0 ? q0.index : 0;
      const rawOptions = Array.isArray(q0.options) ? q0.options : [];
      const options = rawOptions.map((raw, idx) => agentGatewayAnswerableQuestionOption(raw, qIndex, idx));
      if (!options.length || options.some((option) => !option)) {
        return fail("fallback", "This question" + needs, answerIn, { reason: "structured_inputs" });
      }
      if (new Set(options.map((option) => option.label)).size !== options.length) {
        return fail("fallback", "This question" + needs, answerIn, { reason: "ambiguous_options" });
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
      return fail("fallback", "This gate" + needs, answerIn, { reason: "unsafe_or_ambiguous_options" });
    }
    if (!options.length) {
      const reason = sawRequiresTty ? "requires_tty" : "structured_inputs";
      return fail(
        "fallback",
        reason === "requires_tty" ? "This gate needs a terminal" : "This gate" + needs,
        answerIn,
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
    return Object.freeze({ ...agentGatewayDisconnectedView(context && context.target), options: Object.freeze([]) });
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
