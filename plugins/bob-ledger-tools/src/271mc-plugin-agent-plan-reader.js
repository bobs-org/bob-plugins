// --- Agent Card plan reader -----------------------------------------------
// A gate with something to read gets a row on its card. Read plan (`p`) widens
// the same window into the reader: the plan as inert text on the left; its
// decisions, the answers, and an outline on the right.
//
// The reader sits beside the card, not in the gate section, which is repainted
// on every change and read out by screen readers. It holds no gate state: the
// card calls `sync` after each change, and answers go through the card.
// Plan text goes into text nodes only, never into an attribute or a notice.

const AGENT_PLAN_READ_ACTION = "plan-read";
const AGENT_PLAN_READING_CLASS = "is-reading";
const AGENT_PLAN_SCROLL_STEP = 80;

function agentPlanSameVersion(left, right) {
  return Boolean(left && right) && left.gateId === right.gateId && left.gateVersion === right.gateVersion;
}

// True when the reader can open: there is a file, and it is small enough.
function agentPlanOpens(plan) {
  return Boolean(plan) && ["loading", "ready", "failed"].includes(plan.state);
}

// True when a plan's feedback is typed in the reader, not on the card.
function agentPlanTakesDraft(plan) {
  return agentPlanOpens(plan) && plan.isPlan;
}

// Whether the card itself may offer this answer. It cannot show a plan's
// decisions, so a plan that has any is approved only from the reader.
function agentPlanCardOffers(plan, option) {
  if (!plan || !plan.isPlan || !agentPlanApproves(option)) return true;
  return Boolean(plan.counts) && plan.counts.total === 0 && !agentPlanApproveProblem(plan);
}

// The row names the file, so the gate's headline need not.
function agentPlanHeadline(plan, headline) {
  return plan && plan.isPlan ? headline.replace(/^((?:Tale|Epic|Legend) ready for review): .+$/, "$1") : headline;
}

function agentPlanSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  return bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + " KB" : (bytes / 1024 / 1024).toFixed(1) + " MB";
}

function agentPlanNoun(plan) {
  return plan && !plan.isPlan ? "file" : "plan";
}

// What stands in for text that is not there.
function agentPlanMissing(plan) {
  const noun = agentPlanNoun(plan);
  if (!plan || plan.state === "failed") return `Couldn't load the ${noun}`;
  return plan.state === "loading" ? `Loading the ${noun}…` : `Read this ${noun} in SASE`;
}

function agentPlanRowFacts(plan, hasDraft) {
  const facts = [];
  if (plan.isPlan && plan.counts) {
    facts.push(plan.counts.total ? agentCardPlural(plan.counts.total, "decision", "decisions") + " to review" : "no decisions");
  }
  if (plan.byteSize !== null) facts.push(agentPlanSize(plan.byteSize));
  if (!["loading", "ready"].includes(plan.state)) facts.push(agentPlanMissing(plan));
  else if (plan.state === "ready" && !plan.readable) facts.push("approve in SASE");
  if (hasDraft) facts.push("unsent feedback");
  return facts.join(" · ");
}

// The card's row for what its gate offers to read. Its one button is Read
// plan, or Retry after a failed download; `p` presses whichever it is.
function agentPlanRow(doc, plan, hasDraft) {
  const row = agentCardEl(doc, "div", "bob-agent-plan-row");
  const about = row.appendChild(agentCardEl(doc, "div", "bob-agent-plan-row-about"));
  about.appendChild(agentCardEl(doc, "div", "bob-agent-plan-row-name", plan.name));
  about.appendChild(agentCardEl(doc, "div", "bob-agent-plan-row-facts", agentPlanRowFacts(plan, hasDraft)));
  if (!agentPlanOpens(plan)) return row;
  const failed = plan.state === "failed";
  const button = row.appendChild(agentCardEl(doc, "button", "bob-agent-plan-read" + (plan.isPlan ? " mod-cta" : "")));
  button.setAttribute("type", "button");
  button.setAttribute(AGENT_GATEWAY_ACTION_ATTR, failed ? "gateway-retry" : AGENT_PLAN_READ_ACTION);
  button.setAttribute("aria-keyshortcuts", "P");
  button.appendChild(agentCardEl(doc, "kbd", "bob-agent-card-key", "p"));
  button.appendChild(agentCardEl(doc, "span", "", failed ? "Retry" : "Read " + agentPlanNoun(plan)));
  return row;
}

// The reader's status line as `{ text, action, label, error }`. `asked` is true
// when the last request was an answer, so a stale gate means an edited plan.
function agentPlanNotice(view, plan, problem, asked) {
  if (!view) return { text: "This run no longer waits for an answer." };
  if (problem) return { text: problem, error: true };
  const { state } = view;
  if (state === "ready") {
    if (!plan || plan.state === "ready") return { text: "" };
    if (plan.state !== "failed") return { text: agentPlanMissing(plan) };
    return { text: agentPlanMissing(plan) + ".", error: true, action: "gateway-retry", label: "Retry" };
  }
  if (state === "loading") return { text: view.headline };
  if (state === "submitting") return { text: view.detail || view.headline };
  if (state === "stale") {
    return { text: asked ? `This ${agentPlanNoun(plan)} changed.` : view.headline + ".", error: true, action: "gateway-retry", label: "Reload" };
  }
  const text = [view.headline, view.detail].filter(Boolean).join(". ");
  if (state === "unpaired" || state === "unauthorized") return { text, error: true, action: "gateway-pair", label: "Pair" };
  return view.retry ? { text, error: true, action: "gateway-retry", label: "Retry" } : { text };
}

class AgentPlanReader {
  constructor(modal) {
    this.modal = modal;
    this.doc = modal.agentCardDoc();
    this.plan = null; // The last plan that finished loading, or failed to.
    this.drawn = null; // The plan whose text is on the page.
    this.inertPage = null;
    this.headings = [];
    this.panel = null;
    this.panelView = null;
    this.panelPlan = null;
    this.asked = false;
    this.problem = "";
    this.said = "";
    this.wantsFeedback = false;
    this.noticeButton = null;
    this.build();
  }

  add(parent, tag, className, text) {
    return parent.appendChild(agentCardEl(this.doc, tag, className, text));
  }

  addButton(parent, className, label, key, run) {
    const button = this.add(parent, "button", className);
    button.setAttribute("type", "button");
    if (key) {
      button.setAttribute("aria-keyshortcuts", key.toUpperCase());
      this.add(button, "kbd", "bob-agent-card-key", key);
    }
    this.add(button, "span", "", label);
    if (run) button.addEventListener("click", run);
    return button;
  }

  build() {
    const { model } = this.modal;
    this.el = agentCardEl(this.doc, "div", "bob-agent-plan-reader");
    this.el.setAttribute("tabindex", "-1"); // A click on plain text keeps the keys working.
    this.pageEl = this.add(this.el, "div", "bob-agent-plan-page");
    this.pageEl.setAttribute("role", "region");
    this.pageEl.setAttribute("tabindex", "0");
    this.pageEl.setAttribute("aria-label", "Text to review");

    this.sideEl = this.add(this.el, "aside", "bob-agent-plan-side");
    this.sideEl.setAttribute("aria-label", "Review");
    const head = this.add(this.sideEl, "div", "bob-agent-plan-side-head");
    this.add(head, "h2", "bob-agent-plan-side-name", model.name);
    if (model.task) this.add(head, "div", "bob-agent-plan-side-task", model.task);
    this.noticeEl = this.add(this.sideEl, "div", "bob-agent-plan-notice");
    this.statusEl = this.add(this.noticeEl, "div", "bob-agent-plan-status");
    this.statusEl.setAttribute("role", "status");
    this.reviewEl = this.add(this.sideEl, "div", "bob-agent-plan-review");
    this.reviewEl.addEventListener("focusin", (event) => this.uncover(event.target));
    this.outlineEl = this.add(this.reviewEl, "nav", "bob-agent-plan-outline");
    const foot = this.add(this.sideEl, "div", "bob-agent-plan-foot");
    this.addButton(foot, "bob-agent-plan-foot-button", "Back to card", "p", () => this.modal.agentPlanCloseReader());
    this.copyButton = this.addButton(foot, "bob-agent-plan-foot-button", "Copy", "y", () => { void this.copy(); });
    const keys = this.add(foot, "span", "bob-agent-plan-foot-keys");
    for (const key of ["j", "k"]) this.add(keys, "kbd", "bob-agent-card-key", key);
    keys.appendChild(this.doc.createTextNode("scroll"));

    const track = () => this.trackHeading();
    this.pageEl.addEventListener("scroll", track);
    this.el.addEventListener("scroll", track); // One column scrolls as a whole.
  }

  // ------------------------------------------------------------------ state

  // Bring the reader in line with the card's gate and plan. `problem` is why
  // the last answer did not go through.
  sync(problem) {
    const { gateView: view, gatePlan: plan } = this.modal;
    const state = view ? view.state : "";
    if (state === "submitting") this.asked = true;
    if (state === "loading") this.asked = false;
    this.problem = problem || "";
    this.said = "";
    const settled = Boolean(plan) && plan.state !== "loading";
    if (settled && plan !== this.plan) this.take(plan);
    if (!this.drawn) this.drawMissing(plan, state === "loading" ? "Loading…" : agentPlanMissing(plan));
    this.copyButton.disabled = !this.drawn;

    const answerable = settled && state === "ready" && agentPlanSameVersion(plan, view);
    if (answerable && (this.panelView !== view || this.panelPlan !== plan)) this.mountPanel(view);
    // A gate that cannot be answered here can still show what it asks.
    else if (settled && state === "fallback" && !this.panel) this.mountPanel(view);
    if (this.panel) this.panel.setLocked(!answerable);
    this.paintNotice();
    this.keepFocus();
  }

  // Take a plan that finished loading. One that failed leaves the last text up.
  take(plan) {
    const before = this.drawn;
    this.plan = plan;
    if (plan.state !== "ready") return;
    this.drawn = plan;
    if (!before || before.text !== plan.text) this.draw(plan);
    if (before && !agentPlanSameVersion(before, plan)) {
      this.said = "This is the new version." + (plan.decisions.length ? " Its decisions are back at their defaults." : "");
    }
  }

  // What the reviewer set on this version of the plan, if anything.
  reading() {
    const { gateReading } = this.modal;
    return agentPlanSameVersion(gateReading, this.plan) ? gateReading : null;
  }

  remember(facts) {
    if (!this.plan) return;
    const { gateId, gateVersion } = this.plan;
    this.modal.gateReading = { values: null, top: 0, ...this.reading(), gateId, gateVersion, ...facts };
  }

  mountPanel(view) {
    const { modal, plan } = this;
    const draft = view.state === "ready" ? agentGatewayDraftFor(modal, view) : null;
    const reading = this.reading();
    const panel = new AgentPlanPanel(this.doc, {
      plan,
      options: view.options,
      values: reading && reading.values,
      feedback: draft ? draft.text : "",
      restEl: this.pageEl,
      onChange: (values) => {
        this.remember({ values });
        this.mark();
      },
      onFeedback: (text) => this.keepDraft(view, text),
      onAnswer: (option, feedback, values) =>
        modal.gateView === view && modal.planReader === this && modal.agentGatewaySend(view, option, feedback, values),
    });
    if (this.panel) this.reviewEl.removeChild(this.panel.el);
    this.reviewEl.insertBefore(panel.el, this.outlineEl);
    Object.assign(this, { panel, panelView: view, panelPlan: plan });
    this.mark();
  }

  // The card's own draft, so it outlives this panel, the reader, and an error.
  keepDraft(view, text) {
    const option = this.panel.feedbackOption || view.options.find(agentPlanTakesFeedback);
    this.modal.gateDraft = text && option ? { gateId: view.gateId, optionId: option.id, text } : null;
  }

  mark() {
    if (this.inertPage) snapshotInertMarkDecisions(this.inertPage, this.plan.readable ? this.panel.values : null);
  }

  // --------------------------------------------------------------- the page

  addInline(parent, tag, className, text) {
    return snapshotInertAppendInline(this.doc, this.add(parent, tag, className), text, SNAPSHOT_INERT_DOCUMENT);
  }

  clearPage() {
    while (this.pageEl.firstChild) this.pageEl.removeChild(this.pageEl.firstChild);
  }

  drawMissing(plan, text) {
    this.clearPage();
    const box = this.add(this.pageEl, "div", "bob-agent-plan-missing");
    this.add(box, "p", "", text);
    if (plan && plan.state === "failed") {
      this.addButton(box, "", "Retry").setAttribute(AGENT_GATEWAY_ACTION_ATTR, "gateway-retry");
    }
  }

  draw(plan) {
    const { doc, pageEl } = this;
    const reading = this.reading();
    // An edited plan is mostly the same text, so keep the place.
    const top = this.inertPage ? this.scroller().scrollTop : reading ? reading.top : 0;
    this.clearPage();
    const { page, headings } = snapshotInertDocument(doc, plan.body);
    const data = plan.data || {};
    const line = (value) => (typeof value === "string" ? value.trim() : "");

    const head = this.add(pageEl, "header", "bob-agent-plan-head");
    const title = this.addInline(head, "h2", "bob-agent-plan-title", (plan.isPlan && line(data.title)) || plan.name);
    if (plan.isPlan && line(data.goal)) this.addInline(head, "p", "bob-agent-plan-goal", line(data.goal));
    const tier = plan.isPlan ? line(data.tier) || plan.tier : "";
    const facts = [tier && tier[0].toUpperCase() + tier.slice(1), plan.isPlan && line(data.size), plan.name].filter(Boolean);
    this.add(head, "div", "bob-agent-plan-facts", facts.join(" · "));
    // Many plans open with their title again.
    if (headings.length && headings[0].el === page.firstChild && headings[0].text === title.textContent) {
      page.removeChild(headings.shift().el);
    }
    if (plan.isPlan) this.drawPhases(Array.isArray(data.phases) ? data.phases : []);
    pageEl.appendChild(page);
    if (plan.properties) {
      const details = this.add(pageEl, "details", "bob-snapshot-inert-properties");
      this.add(details, "summary", "", "Properties");
      this.add(details, "pre", "bob-snapshot-inert-pre", plan.properties);
    }
    this.inertPage = page;
    this.drawOutline(headings);
    this.scroller().scrollTop = top;
    this.trackHeading();
  }

  drawPhases(phases) {
    const named = phases.filter((phase) => agentPlanIsMapping(phase) && typeof phase.title === "string");
    if (!named.length) return;
    const section = this.add(this.pageEl, "section", "bob-agent-plan-phases");
    this.add(section, "h3", "bob-agent-plan-heading", agentCardPlural(named.length, "phase", "phases"));
    const list = this.add(section, "ol", "");
    for (const phase of named) {
      const item = this.addInline(list, "li", "", phase.title);
      if (typeof phase.size === "string") this.add(item, "span", "bob-agent-plan-phase-size", " · " + phase.size);
    }
  }

  drawOutline(headings) {
    const { outlineEl } = this;
    while (outlineEl.firstChild) outlineEl.removeChild(outlineEl.firstChild);
    const shown = headings.filter(({ level }) => level <= 3);
    this.headings = [];
    if (shown.length < 2) return;
    this.add(outlineEl, "h3", "bob-agent-plan-heading", "In this " + agentPlanNoun(this.plan)).setAttribute("id", "bob-agent-plan-outline-title");
    outlineEl.setAttribute("aria-labelledby", "bob-agent-plan-outline-title");
    const base = Math.min(...shown.map(({ level }) => level));
    this.headings = shown.map(({ level, text, el }) => {
      const button = this.addButton(outlineEl, "bob-agent-plan-outline-item", text, "", () => {
        const scroller = this.scroller();
        scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
      });
      button.setAttribute("data-depth", String(level - base));
      return { el, button };
    });
  }

  // Mark the section being read.
  trackHeading() {
    if (!this.headings.length) return;
    const edge = this.scroller().getBoundingClientRect().top + 48;
    const passed = this.headings.filter(({ el }) => el.getBoundingClientRect().top <= edge);
    const current = passed[passed.length - 1] || this.headings[0];
    for (const heading of this.headings) {
      if (heading === current) heading.button.setAttribute("aria-current", "true");
      else heading.button.removeAttribute("aria-current");
    }
  }

  // ------------------------------------------------------- status and focus

  paintNotice() {
    const { gateView: view, gatePlan: plan } = this.modal;
    const { text, action, label, error } = agentPlanNotice(view, plan, this.problem, this.asked);
    const words = [text, this.said].filter(Boolean).join(" ");
    // Set only on a change, so nothing is read out twice.
    if (this.statusEl.textContent !== words) this.statusEl.textContent = words;
    // An empty page already shows this, with the Retry button. Only read it out.
    const quiet = !words || (!this.drawn && !this.problem && !this.said && Boolean(view) && view.state === "ready");
    this.noticeEl.setAttribute("data-bob-agent-plan-quiet", String(quiet));
    this.noticeEl.setAttribute("data-bob-agent-plan-error", String(Boolean(error)));
    if (this.noticeButton) this.noticeEl.removeChild(this.noticeButton);
    this.noticeButton = null;
    if (!action || quiet) return;
    this.noticeButton = this.addButton(this.noticeEl, "bob-agent-plan-notice-button", label);
    this.noticeButton.setAttribute(AGENT_GATEWAY_ACTION_ATTR, action);
  }

  say(text) {
    this.said = text;
    this.paintNotice();
  }

  focusPage() {
    this.pageEl.focus({ preventScroll: true });
  }

  // A control that was removed or turned off drops the focus, and the keys
  // with it. Focus in another window stays there.
  keepFocus() {
    if (this.wantsFeedback && this.panel && this.panel.focusFeedback()) this.wantsFeedback = false;
    const { activeElement, body } = this.doc;
    if (!activeElement || activeElement === body) this.focusPage();
  }

  // The answers stay in view while the rest scrolls past them. Keep a control
  // that gets the focus out from under them.
  uncover(target) {
    const { answerEl } = this.panel || {};
    if (!answerEl || answerEl.contains(target)) return;
    const [box, pinned] = [target, answerEl].map((el) => el.getBoundingClientRect());
    if (box.bottom <= pinned.top || box.top >= pinned.bottom) return;
    this.reviewEl.scrollTop += this.outlineEl.contains(target) ? box.top - pinned.bottom - 8 : box.bottom - pinned.top + 8;
  }

  focusFeedback() {
    this.wantsFeedback = true;
    this.focusPage();
    this.keepFocus();
  }

  // Step out of the feedback box. False when the focus is not in it.
  leaveFeedback() {
    this.wantsFeedback = false;
    if (!this.panel || !this.panel.feedbackEl || this.doc.activeElement !== this.panel.feedbackEl) return false;
    this.focusPage();
    return true;
  }

  // ------------------------------------------------------------------- keys

  // The page scrolls alone beside the panel, and with it in one column.
  scroller() {
    return this.pageEl.scrollHeight > this.pageEl.clientHeight ? this.pageEl : this.el;
  }

  onKey(event) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const on = (selector) => Boolean(event.target && event.target.closest && event.target.closest(selector));
    if (on("textarea")) return;
    const key = String(event.key || "").toLowerCase();
    const scroller = this.scroller();
    if (key === "j" || key === "k") {
      scroller.scrollTop += key === "j" ? AGENT_PLAN_SCROLL_STEP : -AGENT_PLAN_SCROLL_STEP;
    } else if (key === " ") {
      if (on("button,input,summary")) return; // Space works the control.
      scroller.scrollTop += (event.shiftKey ? -0.9 : 0.9) * scroller.clientHeight;
    } else if (event.repeat) {
      return;
    } else if (key === "y") {
      void this.copy();
    } else if (key === "p" || key === "q") {
      // The shared close keys leave `q` alone on any input, radios included.
      this.modal.agentPlanCloseReader();
    } else {
      return;
    }
    bobCardConsume(event);
  }

  async copy() {
    if (!this.drawn) return false;
    let copied = false;
    try {
      await this.doc.defaultView.navigator.clipboard.writeText(this.drawn.text);
      copied = true;
    } catch (_error) {}
    this.say(copied ? "Markdown copied." : "Could not copy the Markdown.");
    return copied;
  }

  close() {
    this.remember({ top: this.inertPage ? this.scroller().scrollTop : 0 });
    if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
  }
}

// --- Card wiring ----------------------------------------------------------

// Take in a fresh gate reply before its plan is downloaded. True when there is
// one to download. What was already read stays readable once the gate is gone.
AgentCardModal.prototype.agentPlanExpect = function (response, view) {
  const gone = response.status < 200 || response.status >= 300 || ["already_answered", "stale"].includes(view.state);
  if (gone && this.gatePlan && this.gatePlan.state === "ready") return false;
  const plugin = this.agentCardPlugin;
  const source = plugin && typeof plugin.agentPlanLoad === "function" ? agentPlanSource(response.body, this.model.gateId) : null;
  const ready = Boolean(source) && source.state === "ready";
  const kept = ready && this.gatePlan && this.gatePlan.state === "ready" && agentPlanSameVersion(this.gatePlan, source);
  if (!kept) this.gatePlan = source && agentPlanFrom(source, ready ? "loading" : source.state);
  return ready;
};

AgentCardModal.prototype.agentPlanOpenReader = function (options) {
  if (this.closed || !this.contentEl || !agentPlanOpens(this.gatePlan)) return false;
  if (!this.planReader) {
    // Close the card's own feedback form; its text moves to the reader.
    agentGatewayDiscardPendingFeedback(this);
    this.planReader = new AgentPlanReader(this);
    this.contentEl.appendChild(this.planReader.el);
    this.modalEl.classList.add(AGENT_PLAN_READING_CLASS);
    this.planReader.focusPage();
    this.planReader.sync();
  }
  if (options && options.feedback) this.planReader.focusFeedback();
  return true;
};

// Back to the card, with the focus on the button that opened the reader.
AgentCardModal.prototype.agentPlanCloseReader = function () {
  const reader = this.planReader;
  if (!reader) return false;
  this.planReader = null;
  reader.close();
  this.agentGatewayPaintView(this.gateView, "");
  this.modalEl.classList.remove(AGENT_PLAN_READING_CLASS);
  (this.cardEl.querySelector(".bob-agent-plan-read") || this.cardEl).focus();
  return true;
};

// Esc, `q`, and Ctrl+[ leave one layer: the feedback box, the reader, the
// question before a run is stopped, the card.
AgentCardModal.prototype.agentCardBackOut = function () {
  if (!this.planReader && this.logQuestionEl) this.agentRunLogCancel();
  else if (!this.planReader) this.close();
  else if (!this.planReader.leaveFeedback()) this.agentPlanCloseReader();
};
