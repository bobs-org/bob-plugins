// --- Agents status bar: pure model (plugins-status-bar) ---------------------
// Desktop-only status-bar delegation counts gated behind BOTH
// `agents_dash.enabled` and `agents_dash.status_bar` (both default false).
// Computes counts solely from `agentsDashModelFromEntries` output — zero
// polling, zero subprocesses, hidden completely when disabled or all
// displayed counts are zero. Never throws.

const AGENTS_STATUS_BAR_CONFIG_KEY = "status_bar";
const AGENTS_STATUS_BAR_CLASS = "bob-agents-status";
const AGENTS_STATUS_BAR_HIDDEN_CLASS = "bob-agents-status-hidden";
const AGENTS_STATUS_BAR_DEBOUNCE_MS = 150;

const AGENTS_STATUS_BAR_SEGMENTS = Object.freeze([
  Object.freeze({
    section: "running",
    glyph: "🤖",
    label: "Running",
    tone: "live",
    singular: "running delegation",
    plural: "running delegations",
  }),
  Object.freeze({
    section: "needs_you",
    glyph: "?",
    label: "Needs you",
    tone: "asks",
    singular: "delegation needs you",
    plural: "delegations need you",
  }),
  Object.freeze({
    section: "failed",
    glyph: "✕",
    label: "Failed",
    tone: "failed",
    singular: "failed delegation",
    plural: "failed delegations",
  }),
  Object.freeze({
    section: "review",
    glyph: "✓",
    label: "Ready to review",
    tone: "review",
    singular: "delegation ready to review",
    plural: "delegations ready to review",
  }),
]);

// Gate behind shared Bob config `agents_dash.enabled` AND
// `agents_dash.status_bar` (both default false). Never throws.
function agentsStatusBarEnabled(options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule = opts.fsModule === undefined
      ? (typeof sharedConfigRequireOptionalNodeModule === "function"
        ? sharedConfigRequireOptionalNodeModule("fs")
        : (typeof planRequireOptionalNodeModule === "function" ? planRequireOptionalNodeModule("fs") : null))
      : opts.fsModule;
    if (!fsModule) return false;
    const parser = opts.parseYaml === undefined
      ? (typeof parseYaml !== "undefined" ? parseYaml : null)
      : opts.parseYaml;
    if (typeof parser !== "function" || typeof sharedConfigBooleanViaSnapshot !== "function") return false;
    const configPath = opts.configPath || (typeof sharedConfigPath === "function" ? sharedConfigPath(opts) : "");
    const result = sharedConfigBooleanViaSnapshot(
      { configPath, env: opts.env, osModule: opts.osModule, fsModule, parseYaml: parser },
      (parsed) => {
        const section = parsed && parsed[AGENTS_DASH_CONFIG_SECTION];
        return Boolean(
          section &&
          typeof section === "object" &&
          section[AGENTS_DASH_CONFIG_KEY] === true &&
          section[AGENTS_STATUS_BAR_CONFIG_KEY] === true
        );
      },
      false,
    );
    return Boolean(result && result.handled && result.value === true);
  } catch (_error) {
    return false;
  }
}

function agentsStatusBarSectionCount(dashModel, sectionId) {
  try {
    if (!dashModel || !Array.isArray(dashModel.sections)) return 0;
    const section = dashModel.sections.find((entry) => entry && entry.id === sectionId);
    if (!section || !Array.isArray(section.rows)) return 0;
    return section.rows.length;
  } catch (_error) {
    return 0;
  }
}

// Pure status-bar view model from an `agentsDashModelFromEntries` result.
// Non-zero segments appear in order Running (`🤖`), Needs you (`?`), Failed
// (`✕`), Ready to review (`✓`); zero segments are omitted and an all-zero or
// disabled bar returns `visible: false` with empty segments. Never throws.
function agentsStatusBarModel(dashModel, options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    if (opts.enabled !== true) {
      return Object.freeze({
        visible: false,
        enabled: false,
        total: 0,
        text: "",
        ariaLabel: "",
        segments: Object.freeze([]),
        paintKey: "disabled",
      });
    }
    const segments = [];
    let total = 0;
    for (const spec of AGENTS_STATUS_BAR_SEGMENTS) {
      const count = agentsStatusBarSectionCount(dashModel, spec.section);
      if (count <= 0) continue;
      total += count;
      const noun = count === 1 ? spec.singular : spec.plural;
      segments.push(Object.freeze({
        id: spec.section,
        section: spec.section,
        glyph: spec.glyph,
        label: spec.label,
        tone: spec.tone,
        count,
        text: spec.glyph + " " + String(count),
        ariaLabel: String(count) + " " + noun + " · Open " + spec.label + " queue",
      }));
    }
    if (segments.length === 0) {
      return Object.freeze({
        visible: false,
        enabled: true,
        total: 0,
        text: "",
        ariaLabel: "",
        segments: Object.freeze([]),
        paintKey: "empty",
      });
    }
    const text = segments.map((seg) => seg.text).join(" · ");
    const ariaLabel = "Delegations: " + segments.map((seg) => seg.label + " " + String(seg.count)).join(", ");
    const paintKey = segments.map((seg) => seg.section + ":" + String(seg.count)).join("|");
    return Object.freeze({
      visible: true,
      enabled: true,
      total,
      text,
      ariaLabel,
      segments: Object.freeze(segments),
      paintKey,
    });
  } catch (_error) {
    return Object.freeze({
      visible: false,
      enabled: false,
      total: 0,
      text: "",
      ariaLabel: "",
      segments: Object.freeze([]),
      paintKey: "error",
    });
  }
}
