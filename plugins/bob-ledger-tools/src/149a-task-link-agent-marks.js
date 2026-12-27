// --- Task-link agent marks: pure state model and host -------------------
// The mark borrows `agentChipModel` for its words and tone, and the Agents
// Dash attention order for selecting one active link on the target task. After
// the robot comes `@apollo`, the machine that agent runs on. A target that is
// only waiting for dispatch shows the machine alone, in the `requested` state:
// no agent exists yet, so there is no robot, no pip and nothing to open.
// It is display-only: no disk reads, writes, or navigation happen here.

const TASK_LINK_AGENT_MARK_PIPS = Object.freeze({
  live: "dot",
  checking: "dashed",
  pending: "ring",
  asks: "ask",
  review: "check",
  thin: "check",
  failed: "cross",
});
const TASK_LINK_AGENT_MARK_PIP_VALUES = Object.freeze(Object.values(TASK_LINK_AGENT_MARK_PIPS));

function taskLinkAgentMarkPipIsValid(pip) {
  try {
    return TASK_LINK_AGENT_MARK_PIP_VALUES.includes(String(pip || ""));
  } catch (error) {
    return false;
  }
}

function taskLinkAgentMarkPip(tone) {
  try {
    const key = String(tone || "").trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(TASK_LINK_AGENT_MARK_PIPS, key)
      ? TASK_LINK_AGENT_MARK_PIPS[key] : null;
  } catch (error) {
    return null;
  }
}

function taskLinkAgentMarkRank(state) {
  try {
    const value = String(state || "").trim().toLowerCase();
    if (value === "needs_you") return 0;
    if (value === "failed") return 1;
    if (value === "review" || value === "review_thin") return 2;
    if (value === "held") return 3;
    if (value === "running" || value === "claimed" || value === "queued") return 4;
    return null;
  } catch (error) {
    return null;
  }
}

// The mark of a task with a request and no active agent.
function taskLinkAgentRequestedModel(tag) {
  const { machine } = tag;
  const tooltip = "Armed for SASE dispatch · " + agentRequestClause(tag);
  const state = "requested";
  return Object.freeze({
    pip: null, tone: state, state, tooltip, agent: null, more: 0, armed: false, machine,
    key: JSON.stringify([state, machine.name, machine.kind, machine.color, tooltip]),
  });
}

// `agents` are the target's agent links as `{ token, facts }`. `request` is its
// `agentRequestIndex` entry, or null, `machines` the list that names it, and
// `waits` what the target waits for, or null.
// An active agent always wins: its machine is a fact, the request only a plan.
function taskLinkAgentMarkModel(input) {
  try {
    const options = input && typeof input === "object" ? input : {};
    const candidates = [];
    for (const entry of Array.isArray(options.agents) ? options.agents : []) {
      try {
        const token = entry && entry.token;
        const facts = entry && entry.facts;
        if (!token || !facts || facts.damaged || (Array.isArray(facts.next) && facts.next.length > 0)) continue;
        const chip = typeof agentChipModel === "function"
          ? agentChipModel(facts, options.now, token.stem)
          : null;
        const pip = chip && taskLinkAgentMarkPip(chip.tone);
        const rank = chip && taskLinkAgentMarkRank(chip.state);
        if (!pip || rank === null || !chip || chip.neutral) continue;
        candidates.push({ token, facts, chip, pip, rank });
      } catch (error) {
        continue;
      }
    }
    const requested = agentRequestTag(options.request, options.machines, options.waits);
    if (candidates.length === 0) return requested ? taskLinkAgentRequestedModel(requested) : null;
    let winner = null;
    for (const candidate of candidates) {
      if (!winner || candidate.rank <= winner.rank) winner = candidate;
    }
    if (!winner) return null;
    const token = winner.token;
    const agent = Object.freeze({
      pathPart: String(token.pathPart || ""),
      stem: String(token.stem || ""),
      origin: String(winner.facts.origin || ""),
    });
    const clickPolicy = options.clickPolicy === undefined ? "every_run" : String(options.clickPolicy || "");
    const armed = clickPolicy === "every_run";
    const tooltipLines = [String(winner.chip.tooltip || token.stem || "Agent")
      .replace(/:{2,}/gu, ":")];
    const more = candidates.length - 1;
    if (more > 0) tooltipLines.push("+" + String(more) + " more agent" + (more === 1 ? "" : "s") + " on this task");
    if (requested) tooltipLines.push("Armed again · " + agentRequestClause(requested));
    if (armed) tooltipLines.push("Click to open the Agent Card");
    const state = String(winner.chip.state || winner.facts.state || "");
    const tone = String(winner.chip.tone || "");
    const tooltip = tooltipLines.join("\n");
    const machine = winner.facts.machine || null;
    const key = JSON.stringify([
      winner.pip, tone, state, agent.pathPart, agent.stem, agent.origin, more, armed, tooltip,
      machine && [machine.name, machine.kind, machine.color],
    ]);
    return Object.freeze({ pip: winner.pip, tone, state, tooltip, key, agent, more, armed, machine });
  } catch (error) {
    return null;
  }
}

// Only a request may go without a pip, and only while it names a machine.
function taskLinkAgentMarkIsDrawable(model) {
  return Boolean(model) &&
    (taskLinkAgentMarkPipIsValid(model.pip) || Boolean(model.state === "requested" && model.machine));
}

function buildTaskLinkAgentMarkElement(doc, model) {
  try {
    if (!doc || typeof doc.createElement !== "function" || !taskLinkAgentMarkIsDrawable(model)) return null;
    const host = doc.createElement("span");
    host.setAttribute("class", "bob-task-link-agent");
    host.textContent = "";
    return paintTaskLinkAgentMarkElement(host, model) ? host : null;
  } catch (error) {
    return null;
  }
}

// Reading view reuses its hosts, so every attribute and the machine tag are
// set or removed here, whichever state the host had before.
function paintTaskLinkAgentMarkElement(host, model) {
  try {
    if (!host || typeof host.setAttribute !== "function" || !taskLinkAgentMarkIsDrawable(model)) return false;
    const set = (name, value) => {
      if (value) host.setAttribute(name, value);
      else if (typeof host.removeAttribute === "function") host.removeAttribute(name);
    };
    host.setAttribute("data-bob-agent-state", String(model.state || ""));
    host.setAttribute("data-bob-agent-tone", String(model.tone || ""));
    set("data-bob-agent-pip", model.pip);
    host.setAttribute("aria-label", String(model.tooltip || "Agent mark"));
    host.setAttribute("data-tooltip-position", "top");
    host.setAttribute("role", model.armed ? "button" : "img");
    set("tabindex", model.armed ? "0" : "");
    paintAgentMachineTag(host, model.machine);
    return true;
  } catch (error) {
    return false;
  }
}

let TaskLinkAgentMarkWidget = null;
if (typeof WidgetType === "function") {
  TaskLinkAgentMarkWidget = class extends WidgetType {
    constructor(model, open) {
      super();
      this.model = model && typeof model === "object" ? model : null;
      this.key = String(this.model && this.model.key || "");
      this.armed = Boolean(this.model && this.model.armed);
      this.open = typeof open === "function" ? open : null;
    }

    eq(other) {
      return Boolean(other && other instanceof TaskLinkAgentMarkWidget &&
        other.key === this.key && other.armed === this.armed &&
        Boolean(other.open) === Boolean(this.open));
    }

    toDOM(view) {
      const doc = typeof document !== "undefined" ? document : null;
      const dom = buildTaskLinkAgentMarkElement(doc, this.model) ||
        (doc && typeof doc.createElement === "function" ? doc.createElement("span") : null);
      try {
        if (dom && this.model && this.model.armed && this.open && typeof armAgentChipCard === "function") {
          const open = this.open;
          armAgentChipCard(dom, (event) => open(view, dom, event));
        } else if (dom && typeof disarmAgentChipCard === "function") {
          // An unarmed mark stays a plain image role (set by the builder).
          disarmAgentChipCard(dom);
          dom.setAttribute("role", "img");
        }
      } catch (error) {
        // A listener-free mark still renders.
      }
      return dom;
    }
  };
}

function taskLinkAgentMarkReadingIsHost(node) {
  try {
    if (!node || node.nodeType === 3) return false;
    if (node.classList && typeof node.classList.contains === "function") {
      return node.classList.contains("bob-task-link-agent");
    }
    const raw = typeof node.getAttribute === "function"
      ? node.getAttribute("class") || ""
      : typeof node.className === "string" ? node.className : "";
    return String(raw).split(/\s+/).includes("bob-task-link-agent");
  } catch (error) {
    return false;
  }
}

// Classify a mark activation: "card" opens the Agent Card, "note" opens
// the agent note in a tab, and null is ignored. Extra modifiers never
// open a tab. An empty event object is a plain primary activation.
function taskLinkAgentMarkActivation(event, isMac) {
  try {
    if (!event || typeof event !== "object") return "card";
    const type = String(event.type || "");
    if (type === "keydown" || type === "keyup" || type === "keypress") {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
      const key = event.key;
      if (key === "Enter" || key === " " || key === "Spacebar" || key === "Space") return "card";
      return null;
    }
    if (type && type !== "click") return null;
    if (event.button !== undefined && event.button !== null && Number(event.button) !== 0) return null;
    if (event.shiftKey || event.altKey) return null;
    if (isMac) {
      if (event.ctrlKey) return null;
      return event.metaKey ? "note" : "card";
    }
    if (event.metaKey) return null;
    return event.ctrlKey ? "note" : "card";
  } catch (error) {
    return null;
  }
}
