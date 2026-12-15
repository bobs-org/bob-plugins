// --- Agent chips: pure core -------------------------------------------------
// A display-only chip after an agent link (`[[agents/<YYYY>/<stem>|🤖 …]]`)
// and the inline glyph that stands in for the link's `🤖 ` alias prefix.
// The chip reads agent-note frontmatter (bob-cli `docs/agents.md`, v1) only
// through Obsidian's metadata cache: it runs no subprocess and never writes.
// Identity is shape plus a state word, never color alone. Every helper is
// synchronous and never throws.

const AGENT_CHIP_SIDE = 1;
const AGENT_CHIP_CLASS = "bob-agent-chip";
const AGENT_CHIP_GATE_CLASS = "bob-agent-chips";
const AGENT_GLYPH_CLASS = "bob-agent-glyph";
const AGENT_GLYPH_ATTR = "data-bob-agent-glyph";
// Cheap per-line prefilter before the tokenizer runs.
const AGENT_CHIP_LINE_PREFILTER = /\[\[agents\//i;
// Agent notes live at `agents/<YYYY>/<stem>.md` (bob-cli `agents.folder`
// default). Only that shape is an agent link.
const AGENT_LINK_PATH_RE = /^agents\/(\d{4})\/([^\/]+)$/i;
// The robot emoji (optionally with VS16) that opens an agent link alias,
// followed by whitespace and a name.
const AGENT_LINK_ROBOT_RE = /^\u{1F916}️?(?=[ \t]+\S)/u;
const AGENT_CHIP_SUMMARY_MAX = 160;
// A running note stamped slightly in the future (clock skew between hosts)
// still reads as just started; anything further ahead hides the elapsed time.
const AGENT_CHIP_SKEW_MS = 5 * 60 * 1000;

// State → shape, word, and tone. `tone` only tints; the shape and the word
// always carry the state. States without a v1 writer are reserved for the
// dispatch epics but still render truthfully.
const AGENT_CHIP_STATES = Object.freeze({
  claimed: Object.freeze({ shape: "◌", word: "claimed", tone: "pending" }),
  queued: Object.freeze({ shape: "◌", word: "queued", tone: "pending" }),
  held: Object.freeze({ shape: "◌", word: "held", tone: "pending" }),
  running: Object.freeze({ shape: "●", word: "running", tone: "live" }),
  needs_you: Object.freeze({ shape: "?", word: "asks you", tone: "asks" }),
  review: Object.freeze({ shape: "✓", word: "review", tone: "review" }),
  review_thin: Object.freeze({ shape: "✓", word: "review", tone: "thin" }),
  declined: Object.freeze({ shape: "⊘", word: "declined", tone: "settled" }),
  failed: Object.freeze({ shape: "✕", word: "failed", tone: "failed" }),
  unknown: Object.freeze({ shape: "?", word: "unknown", tone: "settled" }),
  accepted: Object.freeze({ shape: "✓", word: "accepted", tone: "settled" }),
  dropped: Object.freeze({ shape: "⊘", word: "dropped", tone: "settled" }),
});

const AGENT_CHIP_NEUTRAL_SHAPE = "⋯";
const AGENT_CHIP_NEUTRAL_REASONS = Object.freeze({
  missing: "Agent note not found",
  unindexed: "Agent note not indexed yet",
  damaged: "Agent note is missing its status keys",
  unrecognized: "Agent note has an unrecognized state",
});

// Wikilinks into the agents folder, in source order. Inline code is masked
// first so offsets stay aligned, and embeds (`![[…]]`) are skipped. Each
// token carries the link span, its stem, and the line-relative range of a
// leading robot emoji in the alias (null without one).
function agentLinkTokens(lineText) {
  try {
    const text = String(lineText || "");
    if (!AGENT_CHIP_LINE_PREFILTER.test(text)) return Object.freeze([]);
    const visible = typeof blockMarkMaskInlineCode === "function"
      ? blockMarkMaskInlineCode(text)
      : text;
    const tokens = [];
    const matcher = /\[\[([^\[\]|#^\r\n]+)((?:[#^][^\[\]|\r\n]*)?)(?:\|([^\[\]\r\n]*))?\]\]/g;
    let match = matcher.exec(visible);
    while (match !== null) {
      try {
        const start = match.index;
        const end = start + match[0].length;
        if (start > 0 && text[start - 1] === "!") {
          match = matcher.exec(visible);
          continue;
        }
        let pathPart = String(match[1] || "").trim();
        if (/\.md$/i.test(pathPart)) pathPart = pathPart.slice(0, -3);
        const shape = AGENT_LINK_PATH_RE.exec(pathPart);
        if (shape) {
          let glyph = null;
          if (match[3] !== undefined) {
            const aliasStart = start + 2 + match[1].length + String(match[2] || "").length + 1;
            const alias = text.slice(aliasStart, end - 2);
            const robot = AGENT_LINK_ROBOT_RE.exec(alias);
            if (robot) glyph = Object.freeze({ from: aliasStart, to: aliasStart + robot[0].length });
          }
          tokens.push(Object.freeze({ start, end, pathPart, stem: shape[2], glyph }));
        }
      } catch (error) {
        // One bad token never breaks the scan.
      }
      match = matcher.exec(visible);
    }
    return Object.freeze(tokens);
  } catch (error) {
    return Object.freeze([]);
  }
}

// True when the line is a checkbox item closed as done (`x`) or cancelled
// (`-`). An agent link on a closed task fades with its owner: no chip.
function agentChipLineClosed(lineText) {
  try {
    let status = null;
    if (typeof freshnessTaskStatus === "function") {
      status = freshnessTaskStatus(String(lineText || ""));
    } else {
      const match = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]/.exec(String(lineText || ""));
      status = match ? match[1] : null;
    }
    return status === "x" || status === "X" || status === "-";
  } catch (error) {
    return false;
  }
}

function agentChipString(value) {
  try {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
    return "";
  } catch (error) {
    return "";
  }
}

function agentChipCount(value) {
  try {
    const number = typeof value === "number"
      ? value
      : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    return Number.isInteger(number) && number >= 0 ? number : null;
  } catch (error) {
    return null;
  }
}

// Frontmatter → facts. `agent`, `run`, `state`, and `evidence` must parse,
// matching bob-cli's own damaged-note rule; anything less is `damaged`, which
// renders the neutral chip rather than a guess. Never throws.
function agentNoteFactsFromFrontmatter(frontmatter) {
  try {
    if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) return null;
    const agent = agentChipString(frontmatter.agent);
    const run = agentChipString(frontmatter.run);
    const state = agentChipString(frontmatter.state).toLowerCase();
    const evidence = agentChipCount(frontmatter.evidence);
    const damaged = !agent || !run || !state || evidence === null;
    return Object.freeze({
      damaged,
      agent,
      run,
      state,
      stateSince: agentChipString(frontmatter.state_since),
      evidence: evidence === null ? 0 : evidence,
      outcome: agentChipString(frontmatter.outcome),
      summary: agentChipString(frontmatter.summary),
      host: agentChipString(frontmatter.host),
    });
  } catch (error) {
    return null;
  }
}

// Elapsed time since `since` (RFC 3339) as `<1m`, `12m`, `2h 5m`, or `3d 4h`.
// Empty when the instant is unparseable or further ahead than clock skew.
function agentChipElapsed(since, now) {
  try {
    const text = agentChipString(since);
    if (!text) return "";
    const then = Date.parse(text);
    if (!Number.isFinite(then)) return "";
    const stamp = now instanceof Date ? now.getTime() : Number.isFinite(now) ? Number(now) : Date.now();
    if (!Number.isFinite(stamp)) return "";
    let ms = stamp - then;
    if (ms < 0) {
      if (-ms > AGENT_CHIP_SKEW_MS) return "";
      ms = 0;
    }
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return "<1m";
    if (minutes < 60) return String(minutes) + "m";
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
      const rest = minutes % 60;
      return String(hours) + "h" + (rest ? " " + String(rest) + "m" : "");
    }
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    return String(days) + "d" + (restHours ? " " + String(restHours) + "h" : "");
  } catch (error) {
    return "";
  }
}

function agentChipTrim(text, max) {
  try {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    if (value.length <= max) return value;
    return value.slice(0, Math.max(0, max - 1)).trimEnd() + "…";
  } catch (error) {
    return "";
  }
}

function agentChipNeutralModel(reason, detail, name) {
  try {
    const why = AGENT_CHIP_NEUTRAL_REASONS[reason] || AGENT_CHIP_NEUTRAL_REASONS.missing;
    const extra = detail ? ": " + agentChipTrim(detail, 40) : "";
    const who = name ? String(name) + " · " : "";
    const text = AGENT_CHIP_NEUTRAL_SHAPE + " no status";
    const tooltip = who + "no status · " + why + extra;
    return Object.freeze({
      text,
      tooltip,
      state: "",
      tone: "neutral",
      neutral: reason || "missing",
      key: ["neutral", reason, text, tooltip].join("\u0000"),
    });
  } catch (error) {
    return null;
  }
}

// One chip model from facts (or null facts) and a clock. `name` labels the
// tooltip when the note cannot (missing or damaged notes). Never throws;
// returns null only on an internal failure.
function agentChipModel(facts, now, name) {
  try {
    const label = facts && facts.agent ? facts.agent : String(name || "");
    if (!facts) return agentChipNeutralModel("missing", "", label);
    if (facts.unindexed) return agentChipNeutralModel("unindexed", "", label);
    if (facts.damaged) return agentChipNeutralModel("damaged", "", label);
    const spec = Object.prototype.hasOwnProperty.call(AGENT_CHIP_STATES, facts.state)
      ? AGENT_CHIP_STATES[facts.state]
      : null;
    if (!spec) return agentChipNeutralModel("unrecognized", facts.state, label);
    let text = spec.shape + " " + spec.word;
    let detail = "";
    if (facts.state === "running") {
      const elapsed = agentChipElapsed(facts.stateSince, now);
      if (elapsed) {
        text = spec.shape + " " + elapsed;
        detail = "for " + elapsed;
      }
    } else if (facts.state === "review") {
      if (facts.evidence > 0) {
        text = spec.shape + " review · " + String(facts.evidence);
        detail = String(facts.evidence) + (facts.evidence === 1 ? " evidence item" : " evidence items");
      }
    } else if (facts.state === "review_thin") {
      text = spec.shape + " review · no evidence";
      detail = "no evidence";
    }
    const parts = [];
    if (label) parts.push(label);
    parts.push(spec.word + (detail && facts.state === "running" ? " " + detail : ""));
    if (detail && facts.state !== "running") parts.push(detail);
    const summary = agentChipTrim(facts.summary, AGENT_CHIP_SUMMARY_MAX);
    if (summary && facts.state !== "running") parts.push(summary);
    const tooltip = parts.join(" · ");
    return Object.freeze({
      text,
      tooltip,
      state: facts.state,
      tone: spec.tone,
      neutral: "",
      key: [facts.state, text, tooltip].join("\u0000"),
    });
  } catch (error) {
    return null;
  }
}

function buildAgentChipElement(doc, model) {
  try {
    if (!doc || typeof doc.createElement !== "function" || !model || !model.text) return null;
    const host = doc.createElement("span");
    host.setAttribute("class", AGENT_CHIP_CLASS);
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", String(model.tooltip || model.text));
    host.setAttribute("data-tooltip-position", "top");
    host.setAttribute("data-bob-agent-state", String(model.state || "none"));
    host.setAttribute("data-bob-agent-tone", String(model.tone || "neutral"));
    host.textContent = String(model.text);
    return host;
  } catch (error) {
    return null;
  }
}

// Repaint an existing chip host in place (Reading view reuses hosts).
function paintAgentChipElement(host, model) {
  try {
    if (!host || !model || typeof host.setAttribute !== "function") return false;
    host.setAttribute("aria-label", String(model.tooltip || model.text));
    host.setAttribute("data-bob-agent-state", String(model.state || "none"));
    host.setAttribute("data-bob-agent-tone", String(model.tone || "neutral"));
    if (host.textContent !== String(model.text)) host.textContent = String(model.text);
    return true;
  } catch (error) {
    return false;
  }
}

let AgentChipWidget = null;
if (typeof WidgetType === "function") {
  AgentChipWidget = class extends WidgetType {
    constructor(model) {
      super();
      this.model = model && typeof model === "object" ? { ...model } : {};
      this.key = String(this.model.key || this.model.text || "");
    }

    eq(other) {
      return Boolean(other && other instanceof AgentChipWidget && other.key === this.key);
    }

    toDOM() {
      const doc = typeof document !== "undefined" ? document : null;
      const dom = buildAgentChipElement(doc, this.model);
      if (dom) return dom;
      try {
        return doc && typeof doc.createElement === "function" ? doc.createElement("span") : null;
      } catch (error) {
        return null;
      }
    }
  };
}
