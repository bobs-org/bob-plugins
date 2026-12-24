// --- Agent Card plan under review: pure model ------------------------------
// Finds the one plan a gate reply carries, parses its decisions with SASE's
// own rules, and builds the decision values an answer sends. Pure: no network,
// no vault. The download and the card wiring live in
// `271ma-plugin-agent-plan-load.js`.
//
// Plan text and tokens stay in memory: never in a DOM attribute, notice, log,
// saved setting, or vault file.

const AGENT_PLAN_KINDS = Object.freeze(["plan_approval", "epic_approval"]);
const AGENT_PLAN_MAX_BYTES = 1024 * 1024;
const AGENT_PLAN_DECISION_PREFIX = "decision_";
// The options SASE accepts decision values on. Reject must carry none.
const AGENT_PLAN_VALUE_OPTIONS = Object.freeze(["approve", "commit", "feedback"]);
const AGENT_PLAN_APPROVE_OPTIONS = Object.freeze(["approve", "commit"]);

const AGENT_PLAN_PROBLEMS = Object.freeze({
  changed: "This plan changed. Reload it before you answer.",
  unreadable: "This plan's decisions can't be read here. Approve in SASE.",
  invalid: "Pick a listed value for every decision.",
});

// SASE's decision grammar (`sase_core::plan::decisions::grammar`).
const AGENT_PLAN_DECISION_LIMIT = 5;
const AGENT_PLAN_RESERVED_IDS = Object.freeze([
  "approve", "commit", "reject", "feedback", "coder_prompt", "coder_model", "wait", "epic_launch_mode", "capacity",
]);
const AGENT_PLAN_YAML_WORDS = Object.freeze(["y", "n", "yes", "no", "on", "off", "true", "false", "null"]);
const AGENT_PLAN_DECISION_FIELDS = Object.freeze([
  "ask", "choices", "default", "why", "memory", "requested", "corrects", "answer",
]);

function agentPlanBaseName(value) {
  return typeof value === "string" ? value.trim().split(/[\\/]/).pop() : "";
}

// The gate's own "2 decisions · 🧠 1" note as `{ total, memory }`. No such note
// means no decisions; one written another way is null, which matches no plan.
function agentPlanCounts(notes) {
  const rest = (Array.isArray(notes) ? notes.slice(1) : []).filter((note) => typeof note === "string");
  for (const note of rest) {
    const match = /^(\d{1,3}) decisions? · 🧠 (\d{1,3})$/u.exec(note.trim());
    if (match) return Object.freeze({ total: Number(match[1]), memory: Number(match[2]) });
  }
  return rest.some((note) => /\bdecisions?\b/i.test(note)) ? null : Object.freeze({ total: 0, memory: 0 });
}

// What one gate reply offers to read, whether or not the gate can be answered
// here. Null means the gate has nothing for the reader. `state` is `ready`,
// `too_large`, or `unavailable` (a plan to read in SASE).
//
// A plan or epic gate needs exactly one downloadable Markdown file named
// `plan.md`; its display name comes from the first note, because the
// attachment's own name is a path on the agent's machine. Any other gate needs
// exactly one downloadable Markdown file, and never has decisions.
function agentPlanSource(body, gateId) {
  const action = body && typeof body === "object" && body.action && typeof body.action === "object" ? body.action : null;
  const kind = action && typeof action.kind === "string" ? action.kind.trim() : "";
  if (!AGENT_GATEWAY_GATE_KINDS.includes(kind)) return null;
  const notificationId = (action.identity && action.identity.notification_id) || (body.notification && body.notification.id) || "";
  if (gateId && notificationId && notificationId !== gateId) return null;
  const isPlan = AGENT_PLAN_KINDS.includes(kind);
  const files = (Array.isArray(body.attachments) ? body.attachments : []).filter((file) =>
    file && file.kind === "markdown" && file.downloadable === true && typeof file.token === "string" && file.token &&
    (!isPlan || agentPlanBaseName(file.display_name) === "plan.md"));
  if (!isPlan && files.length !== 1) return null;
  const file = files.length === 1 ? files[0] : null;
  const ready = isPlan && Array.isArray(body.notes) ? /^(Tale|Epic|Legend) ready for review: (.+)$/.exec(String(body.notes[0] || "").trim()) : null;
  const rawName = isPlan ? (ready ? ready[2] : "") : agentPlanBaseName(file.display_name);
  const byteSize = file && Number.isSafeInteger(file.byte_size) && file.byte_size >= 0 ? file.byte_size : null;
  return Object.freeze({
    state: !file ? "unavailable" : byteSize !== null && byteSize > AGENT_PLAN_MAX_BYTES ? "too_large" : "ready",
    isPlan,
    name: agentGatewaySafeText(agentPlanBaseName(rawName), 160) || (isPlan ? "plan.md" : "attachment.md"),
    tier: ready ? ready[1].toLowerCase() : "",
    counts: isPlan ? agentPlanCounts(body.notes) : Object.freeze({ total: 0, memory: 0 }),
    byteSize,
    gateId: typeof action.gate_id === "string" ? action.gate_id : "",
    gateVersion: typeof action.gate_version === "string" ? action.gate_version : "",
    token: file ? file.token : "",
  });
}

// SASE's frontmatter rule: `---` alone on the first line and again to close.
// `properties` is null when the text has no closed block.
function agentPlanSplit(text) {
  const source = String(text ?? "");
  const match = /^---\r?\n(?:([\s\S]*?)\n)??---\r?(?:\n|$)/.exec(source);
  return match
    ? { properties: match[1] || "", body: source.slice(match[0].length) }
    : { properties: null, body: source };
}

function agentPlanIsMapping(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function agentPlanIdOk(id, max) {
  return /^[a-z][a-z0-9_]*$/.test(id) && id.length <= max && !AGENT_PLAN_YAML_WORDS.includes(id);
}

// One trimmed line of `min` to `max` characters, or null.
function agentPlanLine(value, max, min = 1) {
  if (typeof value !== "string") return null;
  const line = value.trim();
  const length = Array.from(line).length;
  return length >= min && length <= max && !/[\r\n]/.test(line) ? line : null;
}

function agentPlanSelectorOk(value) {
  const selector = agentPlanLine(value, Infinity);
  if (selector === null) return false;
  const cut = selector.indexOf(":");
  if (cut !== -1 && (!selector.slice(0, cut).trim() || !selector.slice(cut + 1).trim())) return false;
  return !/^\/|\/$|\/\//.test(selector);
}

// One decision, or null when any of SASE's rules fails.
function agentPlanDecision(id, entry) {
  if (!agentPlanIdOk(id, 32) || AGENT_PLAN_RESERVED_IDS.includes(id) || !agentPlanIsMapping(entry)) return null;
  const has = (field) => Object.prototype.hasOwnProperty.call(entry, field);
  if (Object.keys(entry).some((field) => !AGENT_PLAN_DECISION_FIELDS.includes(field))) return null;
  const ask = agentPlanLine(entry.ask, 120);
  if (ask === null) return null;

  const isChoice = has("choices");
  const choices = [];
  if (isChoice) {
    if (!agentPlanIsMapping(entry.choices)) return null;
    for (const [key, value] of Object.entries(entry.choices)) {
      const label = agentPlanLine(value, 100);
      if (!agentPlanIdOk(key, 24) || label === null) return null;
      choices.push(Object.freeze({ key, label }));
    }
    if (choices.length < 2 || choices.length > 5) return null;
  }
  const valueOk = (value) => (isChoice ? choices.some((choice) => choice.key === value) : typeof value === "boolean");
  if (!valueOk(entry.default) || (has("answer") && !valueOk(entry.answer))) return null;

  const isMemory = has("memory");
  const why = has("why") ? agentPlanLine(entry.why, 100) : "";
  if (why === null || (isMemory && has("why"))) return null;
  if (isMemory && (isChoice || !Array.isArray(entry.memory) || !entry.memory.length || !entry.memory.every(agentPlanSelectorOk))) return null;

  // A memory change quotes the user's request or the claim it corrects.
  const quoteField = has("requested") ? "requested" : has("corrects") ? "corrects" : "";
  const quote = quoteField ? agentPlanLine(entry[quoteField], 300, 3) : "";
  if (quote === null || (quoteField && !isMemory) || (has("requested") && has("corrects"))) return null;
  if (isMemory && entry.default === true && !quoteField) return null;

  return Object.freeze({
    id,
    kind: isChoice ? "choice" : "toggle",
    ask,
    why,
    choices: Object.freeze(choices),
    defaultValue: entry.default,
    memory: isMemory ? Object.freeze(entry.memory.map((selector) => selector.trim())) : null,
    quote: quoteField ? Object.freeze({ kind: quoteField, text: quote }) : null,
  });
}

// A plan's decisions in author order, or null when any part does not parse.
function agentPlanDecisions(data) {
  if (!agentPlanIsMapping(data)) return null;
  if (!Object.prototype.hasOwnProperty.call(data, "decisions")) return Object.freeze([]);
  if (!agentPlanIsMapping(data.decisions)) return null;
  const decisions = Object.entries(data.decisions).map(([id, entry]) => agentPlanDecision(id, entry));
  return decisions.length <= AGENT_PLAN_DECISION_LIMIT && decisions.every(Boolean) ? Object.freeze(decisions) : null;
}

// The plan a card holds. The download token stops here. `readable` is false
// when the decisions do not parse or do not match the gate's own count.
function agentPlanFrom(source, state, details) {
  const { token: _token, ...facts } = source;
  return Object.freeze({
    ...facts,
    reason: "",
    text: "",
    properties: null,
    body: "",
    data: null,
    decisions: Object.freeze([]),
    readable: false,
    ...details,
    state,
  });
}

function agentPlanParse(source, text, parser) {
  const { properties, body } = agentPlanSplit(text);
  let data = null;
  try {
    const parsed = properties !== null && typeof parser === "function" ? parser(properties) : null;
    if (agentPlanIsMapping(parsed)) data = parsed;
  } catch (_error) {
    // Properties that are not YAML leave the plan readable but not approvable.
  }
  const parts = { text, properties, body, data };
  if (!source.isPlan) return agentPlanFrom(source, "ready", { ...parts, readable: true });
  const decisions = agentPlanDecisions(data);
  const matches = Boolean(decisions && source.counts && decisions.length === source.counts.total &&
    decisions.filter((decision) => decision.memory).length === source.counts.memory);
  return agentPlanFrom(source, "ready", { ...parts, readable: matches, decisions: matches ? decisions : Object.freeze([]) });
}

function agentPlanDefaultValues(plan) {
  return Object.fromEntries(((plan && plan.decisions) || []).map((decision) => [decision.id, decision.defaultValue]));
}

// The decision values one answer sends: `{ inputs, problem }`. `inputs` is the
// request's `option_inputs`, or null when the answer carries none. `values`
// (`{ id: value }`) fills in over the defaults, and every value is sent even
// when all are defaults. `problem` says why the answer must not be sent.
function agentPlanOptionInputs(plan, view, option, values) {
  const refuse = (key) => Object.freeze({ inputs: null, problem: AGENT_PLAN_PROBLEMS[key] });
  const none = Object.freeze({ inputs: null, problem: "" });
  if (!plan) return none;
  if (plan.gateId !== view.gateId || plan.gateVersion !== view.gateVersion) return refuse("changed");
  if (!plan.isPlan) return none;
  const selected = option.selectedOptionIds || [option.id];
  if (plan.state !== "ready" || !plan.readable) {
    // Never approve decisions that were not on screen.
    const problem = agentPlanApproves(option) ? agentPlanApproveProblem(plan) : "";
    return problem ? Object.freeze({ inputs: null, problem }) : none;
  }
  const targets = selected.filter((id) => AGENT_PLAN_VALUE_OPTIONS.includes(id));
  if (!plan.decisions.length || !targets.length) return none;
  const chosen = { ...agentPlanDefaultValues(plan), ...(values || {}) };
  const fields = {};
  for (const decision of plan.decisions) {
    const value = chosen[decision.id];
    const ok = decision.kind === "choice" ? decision.choices.some((choice) => choice.key === value) : typeof value === "boolean";
    if (!ok) return refuse("invalid");
    fields[AGENT_PLAN_DECISION_PREFIX + decision.id] = value;
  }
  return Object.freeze({ inputs: Object.fromEntries(targets.map((id) => [id, { ...fields }])), problem: "" });
}
