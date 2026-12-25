// --- Agent Card plan reader: decision controls and answer bar --------------
// `AgentPlanPanel` is the reader's side panel. It takes the plan a card holds
// (`gatePlan`) and the gate's answer options, and reports through callbacks.
// It makes no request and knows nothing of the card.
//
// Plan text goes into text nodes only, never into an attribute, so decisions
// and choices are numbered in `name`, `value`, and `id`.

let agentPlanPanelCount = 0;

function agentPlanApproves(option) {
  return (option.selectedOptionIds || [option.id]).some((id) => AGENT_PLAN_APPROVE_OPTIONS.includes(id));
}

function agentPlanTakesFeedback(option) {
  return option.feedbackMode === "required" || option.feedbackMode === "optional";
}

// Why this plan must not be approved from here, or "".
function agentPlanApproveProblem(plan) {
  if (!plan || !plan.isPlan) return "";
  if (plan.state === "ready") return plan.readable ? "" : AGENT_PLAN_PROBLEMS.unreadable;
  return plan.counts && plan.counts.total === 0 ? "" : "This plan's decisions aren't loaded. Approve in SASE.";
}

// The approve button's text, which says what it sends.
function agentPlanApproveLabel(label, decisions, values) {
  const total = decisions.length;
  if (!total) return label;
  const changed = decisions.filter((decision) => values[decision.id] !== decision.defaultValue).length;
  if (total === 1) return label + (changed ? " · 1 decision changed" : " · 1 decision at its default");
  return label + " · " + (changed ? `${changed} of ${total} decisions changed` : `${total} decisions at their defaults`);
}

function agentPlanDecisionChoices(decision) {
  return decision.kind === "choice"
    ? decision.choices.map(({ key, label }) => ({ value: key, label }))
    : [{ value: true, label: "Yes" }, { value: false, label: "No" }];
}

// Settings:
// - `plan`, `options`: the card's `gatePlan` and its ready view's `options`.
//   With no options the decisions show but cannot be changed.
// - `values` (`{ id: value }`) and `feedback`: what to start from. A value the
//   plan does not list falls back to that decision's default.
// - `onChange(values, id)`: the reviewer changed decision `id`.
// - `onFeedback(text)`: the reviewer typed, so the host can keep the draft.
// - `onAnswer(option, feedback, values)`: send this answer. The panel locks
//   first and stays locked if this resolves to true; anything else unlocks it
//   with the text and values kept. `AgentCardModal.agentGatewaySend` fits.
// - `restEl`: where the focus waits while an answer is in flight. Afterwards
//   only feedback gets it back: a button would take the next Space, meant to
//   scroll, as a second press.
//
// `el` holds `decisionsEl` (null without decisions) and `answerEl` (null
// without options), so a host can pin the answers while the rest scrolls.
class AgentPlanPanel {
  constructor(doc, settings) {
    const { plan, options, values, feedback, restEl, onChange, onFeedback, onAnswer } = settings;
    this.doc = doc;
    this.restEl = restEl || null;
    this.onChange = onChange || (() => {});
    this.onFeedback = onFeedback || (() => {});
    this.onAnswer = onAnswer || (() => false);
    this.decisions = (plan && plan.readable && plan.decisions) || [];
    const offered = options || [];
    const problem = agentPlanApproveProblem(plan);
    this.options = offered.filter((option) => !problem || !agentPlanApproves(option));
    // Ctrl+Enter means one thing: the only answer that needs feedback.
    const needsFeedback = this.options.filter((option) => option.feedbackMode === "required" && !agentPlanApproves(option));
    this.feedbackOption = needsFeedback.length === 1 ? needsFeedback[0] : null;

    this.selected = agentPlanDefaultValues(plan);
    for (const decision of this.decisions) {
      const start = values && values[decision.id];
      if (agentPlanDecisionChoices(decision).some((choice) => choice.value === start)) this.selected[decision.id] = start;
    }
    this.sending = false;
    this.sendingOption = null;
    this.confirmed = false;
    this.locked = false;
    this.missingFeedback = false;
    this.groups = [];
    this.radios = [];
    this.buttons = [];
    this.feedbackEl = null;

    this.id = "bob-agent-plan-panel-" + (agentPlanPanelCount += 1);
    this.el = agentCardEl(doc, "div", "bob-agent-plan-panel");
    this.decisionsEl = this.decisions.length ? this.addSection("Decisions", "bob-agent-plan-decisions") : null;
    this.decisions.forEach((decision, index) => this.addDecision(decision, index));
    this.answerEl = offered.length ? this.addSection("Answer", "bob-agent-plan-answers") : null;
    if (this.answerEl) this.addAnswers(offered.some(agentPlanApproves) ? problem : "", feedback);
    this.paint();
  }

  get values() {
    return { ...this.selected };
  }

  get feedback() {
    return this.feedbackEl ? this.feedbackEl.value : "";
  }

  // True while nothing in the panel may be used.
  get off() {
    return this.sending || this.confirmed || this.locked || !this.options.length;
  }

  // The host's own lock, such as for a plan that changed. It is separate from
  // the lock around an answer in flight, so neither can release the other.
  setLocked(locked) {
    this.locked = Boolean(locked);
    this.paint();
  }

  focusFeedback() {
    if (!this.feedbackEl || this.off) return false;
    this.feedbackEl.focus();
    return true;
  }

  addSection(title, className) {
    const section = this.el.appendChild(agentCardEl(this.doc, "section", className));
    const heading = section.appendChild(agentCardEl(this.doc, "h3", "bob-agent-plan-heading", title));
    heading.setAttribute("id", `${this.id}-${title.toLowerCase()}`);
    section.setAttribute("aria-labelledby", heading.getAttribute("id"));
    return section;
  }

  addDecision(decision, index) {
    const { doc } = this;
    const name = `${this.id}-decision-${index}`;
    const group = this.decisionsEl.appendChild(agentCardEl(doc, "fieldset", "bob-agent-plan-decision"));
    const legend = group.appendChild(agentCardEl(doc, "legend", "bob-agent-plan-ask"));
    if (decision.memory) legend.appendChild(agentCardEl(doc, "span", "bob-agent-plan-memory-mark", "🧠 ")).setAttribute("aria-hidden", "true");
    legend.appendChild(doc.createTextNode(decision.ask));
    if (decision.why || decision.memory) {
      const about = group.appendChild(agentCardEl(doc, "div", "bob-agent-plan-about", decision.why));
      about.setAttribute("id", name + "-about");
      group.setAttribute("aria-describedby", name + "-about");
      if (decision.memory) this.addMemory(about, decision);
    }
    agentPlanDecisionChoices(decision).forEach(({ value, label }, at) => {
      const row = group.appendChild(agentCardEl(doc, "label", "bob-agent-plan-choice"));
      // bob-text: none plan decision radio
      const radio = row.appendChild(agentCardEl(doc, "input"));
      radio.setAttribute("type", "radio");
      radio.setAttribute("name", name);
      radio.setAttribute("value", String(at));
      radio.addEventListener("change", () => {
        if (radio.checked) this.choose(decision, value);
      });
      const text = row.appendChild(agentCardEl(doc, "span", "bob-agent-plan-choice-label", label));
      if (value === decision.defaultValue) {
        // The comma is for screen readers: "No, default", not "No default".
        text.appendChild(agentCardEl(doc, "span", "bob-agent-plan-pause", ", "));
        text.appendChild(agentCardEl(doc, "span", "bob-agent-plan-default", "default"));
      }
      this.radios.push({ radio, decision, value });
    });
    this.groups.push({ group, decision });
  }

  // The card cannot check the quote, so it says whose claim it is.
  addMemory(about, decision) {
    const { doc } = this;
    const notes = about.appendChild(agentCardEl(doc, "div", "bob-agent-plan-memory-notes", "Changes memory: "));
    decision.memory.forEach((selector, at) => {
      if (at) notes.appendChild(doc.createTextNode(", "));
      notes.appendChild(agentCardEl(doc, "code", "", selector));
    });
    if (!decision.quote) return;
    about.appendChild(agentCardEl(doc, "div", "", decision.quote.kind === "requested" ? "The agent quotes your request:" : "The agent says this is wrong:"));
    about.appendChild(agentCardEl(doc, "blockquote", "bob-agent-plan-quote", decision.quote.text));
  }

  addAnswers(problem, feedback) {
    const { doc, options, answerEl } = this;
    if (problem) answerEl.appendChild(agentCardEl(doc, "div", "bob-agent-plan-problem", problem));
    const direct = options.filter((option) => option.feedbackMode !== "required");
    if (direct.length) this.addButtons(direct);
    const carriers = options.filter(agentPlanTakesFeedback);
    if (!carriers.length) return;

    const id = this.id + "-feedback";
    const head = answerEl.appendChild(agentCardEl(doc, "div", "bob-agent-plan-feedback-head"));
    head.appendChild(agentCardEl(doc, "label", "bob-agent-plan-feedback-label", "Feedback")).setAttribute("for", id);
    this.countEl = head.appendChild(agentCardEl(doc, "span", "bob-agent-plan-feedback-count"));
    this.countEl.setAttribute("id", id + "-count");
    // bob-text: literal plan answer feedback; never parsed as a Bob link.
    const area = doc.createElement("textarea");
    area.setAttribute("id", id);
    area.setAttribute("class", "bob-agent-plan-feedback");
    area.setAttribute("rows", "3");
    area.setAttribute("aria-describedby", `${id}-hint ${id}-count`);
    area.value = feedback || "";
    // No `maxlength`: it would cut a long paste short without a word.
    area.addEventListener("input", () => {
      this.missingFeedback = false;
      this.paint();
      this.onFeedback(this.feedback);
    });
    area.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.feedbackOption) void this.answer(this.feedbackOption);
    });
    this.feedbackEl = answerEl.appendChild(area);

    this.hintEl = answerEl.appendChild(agentCardEl(doc, "div", "bob-agent-plan-feedback-hint"));
    this.hintEl.setAttribute("id", id + "-hint");
    this.hint = (carriers.length === options.length
      ? "Sent with your answer"
      : "Sent only with " + carriers.map((option) => option.label).join(" or ")) +
      (this.decisions.length ? ", along with your decisions." : ".");
    const required = options.filter((option) => option.feedbackMode === "required");
    if (required.length) this.addButtons(required);
  }

  addButtons(options) {
    const row = this.answerEl.appendChild(agentCardEl(this.doc, "div", "bob-agent-plan-buttons"));
    for (const option of options) {
      const approves = agentPlanApproves(option);
      const button = row.appendChild(agentCardEl(this.doc, "button", "bob-agent-plan-button" + (approves ? " mod-cta" : ""), option.label));
      button.setAttribute("type", "button");
      if (option === this.feedbackOption) button.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
      button.addEventListener("click", () => { void this.answer(option); });
      this.buttons.push({ button, option, approves });
    }
  }

  choose(decision, value) {
    if (this.off || this.selected[decision.id] === value) return;
    this.selected[decision.id] = value;
    this.paint();
    this.onChange(this.values, decision.id);
  }

  // Lock, hand one answer to the host, and unlock unless it was accepted.
  async answer(option) {
    if (this.off || !this.options.includes(option)) return false;
    const feedback = agentPlanTakesFeedback(option) ? this.feedback : "";
    this.missingFeedback = option.feedbackMode === "required" && !feedback.trim();
    if (this.missingFeedback || Array.from(feedback).length > AGENT_GATEWAY_FEEDBACK_MAX) {
      this.paint();
      this.focusFeedback();
      return false;
    }
    const held = this.doc.activeElement;
    this.sending = true;
    this.sendingOption = option;
    this.paint();
    if (this.restEl) this.restEl.focus({ preventScroll: true });
    let answered = false;
    try {
      answered = (await this.onAnswer(option, feedback, this.values)) === true;
    } catch (_error) {
      // The host reports its own failures; the panel only unlocks.
    }
    this.sending = false;
    this.sendingOption = null;
    if (answered) {
      this.confirmed = true;
      this.paint();
      return true;
    }
    this.paint();
    // Disabling a focused control drops the focus. Give it back unless the
    // reviewer has moved on.
    const now = this.doc.activeElement;
    if (this.restEl) {
      if (held === this.feedbackEl && now === this.restEl) this.focusFeedback();
    } else if (held && this.el.contains(held) && (!now || now === this.doc.body)) held.focus();
    return false;
  }

  // Bring every control in line with the state.
  paint() {
    const { off } = this;
    this.el.setAttribute("aria-busy", String(this.sending));
    for (const { radio, decision, value } of this.radios) {
      radio.checked = this.selected[decision.id] === value;
      radio.disabled = off;
    }
    for (const { group, decision } of this.groups) {
      group.setAttribute("data-bob-agent-plan-changed", String(this.selected[decision.id] !== decision.defaultValue));
    }
    const length = Array.from(this.feedback).length;
    const tooLong = length > AGENT_GATEWAY_FEEDBACK_MAX;
    for (const { button, option, approves } of this.buttons) {
      button.disabled = off || (tooLong && agentPlanTakesFeedback(option));
      if (this.sending && option === this.sendingOption) button.textContent = "Sending…";
      else if (approves) button.textContent = agentPlanApproveLabel(option.label, this.decisions, this.selected);
      else button.textContent = option.label;
    }
    if (!this.feedbackEl) return;
    this.feedbackEl.disabled = off;
    this.feedbackEl.setAttribute("aria-invalid", String(tooLong || this.missingFeedback));
    this.hintEl.textContent = this.missingFeedback ? "Write your feedback first." : this.hint;
    this.hintEl.setAttribute("data-bob-agent-plan-problem", String(this.missingFeedback));
    this.countEl.textContent = `${length.toLocaleString("en-US")} / ${AGENT_GATEWAY_FEEDBACK_MAX.toLocaleString("en-US")} characters` + (tooLong ? " · too long to send" : "");
    this.countEl.setAttribute("data-bob-agent-plan-problem", String(tooLong));
  }
}
