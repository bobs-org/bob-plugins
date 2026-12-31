// --- Agent Card: the Evidence section on the card -----------------------------
// `AgentCardModal` methods, here so that `271l` stays under the fragment cap.
// What the section says is `142z`. The items come from the one read that History
// uses, and stay on the card when it repaints. A row opens an address in the
// browser or copies something. It never runs a command.

// The agent note's text, or null when it can't be read.
AgentCardModal.prototype.agentCardSetNote = function (text) {
  this.evidence = agentCardEvidence(text);
  this.agentEvidencePaint();
  return this.setHistory(agentCardHistory(text));
};

// What was read of the note, on a card that was just built.
AgentCardModal.prototype.agentCardPaintNote = function () {
  if (this.history) this.setHistory(this.history);
  this.agentEvidencePaint();
};

AgentCardModal.prototype.agentEvidencePaint = function () {
  try {
    const card = this.cardEl;
    if (this.closed || !card || !this.model) return false;
    const hosts = agentEvidenceHostsLive();
    const view = agentEvidenceView(this.model.evidence, this.evidence, { hosts });
    const section = buildAgentEvidenceSection(this.agentCardDoc(), view, (row) => { void this.agentEvidenceCopy(row); });
    const old = card.querySelector(".bob-agent-evidence");
    if (old) old.parentNode.removeChild(old);
    // Under the summary and "Check it", above every other fact.
    if (section) card.insertBefore(section, card.querySelector(".bob-agent-card-facts"));
    if (!this.logQuestionEl) this.agentCardPaintHint();
    return Boolean(section);
  } catch (_error) {
    return false;
  }
};

AgentCardModal.prototype.agentEvidenceRows = function () {
  return this.cardEl ? Array.from(this.cardEl.querySelectorAll(".bob-agent-evidence-row")) : [];
};

// The card's keys, and the evidence digits while there are rows for them.
AgentCardModal.prototype.agentCardPaintHint = function () {
  const last = Math.min(this.agentEvidenceRows().length, AGENT_EVIDENCE_KEYS_MAX);
  const digits = last ? `${last > 1 ? `1–${last}` : "1"} evidence · ` : "";
  this.cardEl.querySelector(".bob-agent-card-hint").textContent = digits + this.model.hint;
};

// Whether a key belongs to the evidence. Enter and Space on a focused row are
// the row's own: the card would take that Enter for Accept, and an open question
// for its answer. A held key does not repeat the click.
AgentCardModal.prototype.agentEvidenceKey = function (event) {
  const { key, target } = event;
  if ((key === "Enter" || key === " ") && target && target.closest && target.closest(".bob-agent-evidence-row")) {
    if (event.repeat) bobCardConsume(event);
    return true;
  }
  if (this.logQuestionEl || !/^[1-9]$/.test(key) || !agentCardPlainKey(event, key)) return false;
  const row = this.agentEvidenceRows()[Number(key) - 1];
  if (!row) return false;
  bobCardConsume(event);
  row.click();
  return true;
};

AgentCardModal.prototype.agentEvidenceCopy = async function ({ copy, kind }) {
  let copied = false;
  try {
    await this.agentCardDoc().defaultView.navigator.clipboard.writeText(copy);
    copied = true;
  } catch (_error) {
    copied = false;
  }
  const isCommand = kind === "File" && copy.startsWith("sase artifact open ");
  const { host } = this.model.evidence;
  const done = isCommand ? `Copied the command. Run it ${host ? `on ${host}` : "in a terminal"}.` : "Copied.";
  try { new Notice(copied ? done : "Could not copy. The clipboard is not available."); } catch (_error) {}
  return copied;
};
