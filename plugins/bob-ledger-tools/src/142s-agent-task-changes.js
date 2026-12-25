// --- Agent task changes: what became of an edit made during a run -----------
// Bryan can change a task while its agent works. The dispatch host sends the
// change to the run's bead and records on the agent note how far it got
// (bob-cli `docs/agents.md#task-changes`). The chip shows a pencil only while
// there is something to say, and the Agent Card has the whole story in one
// row. A state or a code this release does not know leaves the chip plain. The
// agent walk reads none of this. Pure and synchronous; never throws.

const AGENT_CHANGES_CLASS = "bob-agent-changes";
const AGENT_CHANGES_ATTR = "data-bob-agent-changes";
const AGENT_CHANGES_PENCIL = "✎";
const AGENT_CHANGES_STATES = Object.freeze(["sent", "read", "blocked", "missed"]);
const AGENT_CHANGES_BLOCKED_WORDS = "not sent";
// Run states that can still end with a change the agent never read.
const AGENT_CHANGES_MISSED_STATES = Object.freeze(["review", "review_thin", "failed", "declined"]);
// Why a change could not go to the bead and what to do about it, in one
// sentence per code. The note holds only the code, never the task's text.
const AGENT_CHANGES_REASONS = Object.freeze({
  attachment_not_found: "A picture or file in the task is not in the vault, so add it or remove the embed.",
  attachment_too_large: "A picture or file in the task is too large, so use a smaller one.",
  attachment_unsupported: "Agents cannot read one of the task's files, so convert it or remove the embed.",
  destination_changed: "The task now belongs to another project, so move it back, or drop this agent and ask again.",
  needs_update: "A tool on the agent's machine is too old, so update that machine.",
  other: "A check failed on the agent's machine, so look in its dispatch log.",
  private_link: "The task has a link that its bead must not show, so remove the link.",
  private_note: "The task is now in or under a private note, so move it back.",
  store_unavailable: "The bead store could not be read or written, and the agent's machine tries again by itself.",
  store_unknown: "The agent's machine cannot tell who can read the bead store, so fix the store's settings there.",
  task_unavailable: "The task is gone or its block ID is not unique, so restore the task or its ID.",
});
const AGENT_CHANGES_REASON_MISSING = "The agent note does not say why, so look in the dispatch log on the agent's machine.";
const AGENT_CHANGES_REASON_UNKNOWN = "This version of Bob Ledger Tools does not know why, so sync the plugins.";
const AGENT_CHANGES_REDO = "Request changes to start a new run that reads the task again.";
const AGENT_CHANGES_BLOCK_CHANGED = "Agent settings changed · applies to the next run";

function agentChangesReasonKnown(reason) {
  return Object.prototype.hasOwnProperty.call(AGENT_CHANGES_REASONS, reason);
}

// The sparse `task_*` keys, or null for a note that has none of them.
function agentTaskChangesFromFrontmatter(frontmatter) {
  try {
    const changes = {
      state: agentChipString(frontmatter.task_changes_state).toLowerCase(),
      sent: agentChipCount(frontmatter.task_changes_sent) || 0,
      at: agentChipString(frontmatter.task_changes_at),
      readAt: agentChipString(frontmatter.task_changes_read_at),
      missed: agentChipCount(frontmatter.task_changes_missed) || 0,
      reason: agentChipString(frontmatter.task_changes_reason),
      blockChanged: frontmatter.task_block_changed === true,
    };
    return changes.state || changes.sent || changes.blockChanged ? Object.freeze(changes) : null;
  } catch (error) {
    return null;
  }
}

// What the chip has to say: `sent` (on the bead, not read yet) or `blocked`
// (could not go there) while the run is unfinished, `missed` once it returned,
// or "" for the plain chip.
function agentTaskChangesKind(facts) {
  try {
    const changes = facts && facts.taskChanges;
    if (!changes) return "";
    if (changes.state === "sent") return AGENT_UNFINISHED_STATES.includes(facts.state) ? "sent" : "";
    if (changes.reason && !agentChangesReasonKnown(changes.reason)) return "";
    if (changes.state === "blocked") return AGENT_UNFINISHED_STATES.includes(facts.state) ? "blocked" : "";
    return changes.state === "missed" && AGENT_CHANGES_MISSED_STATES.includes(facts.state) ? "missed" : "";
  } catch (error) {
    return "";
  }
}

// The pencil that ends an unfinished run's chip, or null. `words` is what it
// takes from the chip's word limit; the pencil is a shape, not a word.
function agentTaskChangesMark(kind) {
  if (kind === "sent") return Object.freeze({ kind, text: AGENT_CHANGES_PENCIL, words: 0 });
  if (kind !== "blocked") return null;
  return Object.freeze({
    kind,
    text: AGENT_CHANGES_PENCIL + " " + AGENT_CHANGES_BLOCKED_WORDS,
    words: AGENT_CHANGES_BLOCKED_WORDS.split(" ").length,
  });
}

function agentTaskChangesMissedText(facts) {
  const { missed } = facts.taskChanges;
  return missed > 0 ? agentCardPlural(missed, "change", "changes") + " missed" : "changes missed";
}

// The chip's tooltip and accessible name say the same in words.
function agentTaskChangesTooltip(facts, kind) {
  if (kind === "sent") return "task changed, the agent has not read it yet";
  if (kind === "blocked") return "task changed, the change was not sent to the agent";
  return kind === "missed" ? agentTaskChangesMissedText(facts) + " by this run" : "";
}

function agentTaskChangesMarkEl(doc, mark) {
  const el = doc.createElement("span");
  el.setAttribute("class", AGENT_CHANGES_CLASS);
  el.setAttribute(AGENT_CHANGES_ATTR, mark.kind);
  el.textContent = mark.text;
  return el;
}

// An instant as the reader's own clock, because the dispatch host writes UTC:
// `10:19` on the same day as `reference`, else `2026-12-13 10:19`.
function agentTaskChangesClock(instant, reference) {
  try {
    const at = new Date(Date.parse(agentChipString(instant)));
    if (!Number.isFinite(at.getTime())) return "";
    const pad = (value) => String(value).padStart(2, "0");
    const day = (date) => date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
    const clock = pad(at.getHours()) + ":" + pad(at.getMinutes());
    return day(at) === day(new Date(reference)) ? clock : day(at) + " " + clock;
  } catch (error) {
    return "";
  }
}

// The Agent Card's `Task changes` row, or null when there is nothing to tell:
// one line of facts, then a plain sentence for each thing Bryan can act on.
function agentTaskChangesRow(facts, now) {
  try {
    const changes = facts && !facts.damaged && !facts.unindexed ? facts.taskChanges : null;
    if (!changes) return null;
    const { state, reason } = changes;
    const kind = AGENT_CHANGES_STATES.includes(state) ? state : "";
    const parts = [];
    if (changes.sent > 0) parts.push(String(changes.sent) + " sent");
    const last = agentTaskChangesClock(changes.at, now);
    if (last) parts.push("last " + last);
    if (kind === "sent") parts.push("not read yet");
    if (kind === "read") {
      parts.push(["read", agentTaskChangesClock(changes.readAt, last ? Date.parse(changes.at) : now)].filter(Boolean).join(" "));
    }
    if (kind === "blocked") parts.push(changes.sent > 0 ? "newest change not sent" : "not sent");
    if (kind === "missed") parts.push(changes.missed > 0 ? String(changes.missed) + " missed" : "some missed");
    const notes = [];
    if (kind === "blocked" || kind === "missed") {
      if (agentChangesReasonKnown(reason)) notes.push(AGENT_CHANGES_REASONS[reason]);
      else if (reason) notes.push(AGENT_CHANGES_REASON_UNKNOWN);
      else if (kind === "blocked") notes.push(AGENT_CHANGES_REASON_MISSING);
    }
    if (kind === "missed" && AGENT_CHANGES_MISSED_STATES.includes(facts.state)) notes.push(AGENT_CHANGES_REDO);
    if (changes.blockChanged) notes.push(AGENT_CHANGES_BLOCK_CHANGED);
    if (!parts.length && !notes.length) return null;
    return Object.freeze({ kind, label: "Task changes", text: parts.join(" · "), notes: Object.freeze(notes) });
  } catch (error) {
    return null;
  }
}

// The row's DOM. Its facts come from the host's records, so it wears the same
// solid box as Host-attested.
function agentTaskChangesSection(doc, row) {
  const section = agentCardEl(doc, "section", "bob-agent-card-facts-group bob-agent-card-attested bob-agent-card-changes");
  section.setAttribute(AGENT_CARD_SOURCE_ATTR, "host");
  section.setAttribute(AGENT_CHANGES_ATTR, row.kind || "none");
  section.appendChild(agentCardEl(doc, "div", "bob-agent-card-facts-label", row.label));
  const body = section.appendChild(agentCardEl(doc, "div", "bob-agent-card-facts-text"));
  if (row.text) body.appendChild(agentCardEl(doc, "div", "bob-agent-card-changes-text", row.text));
  for (const note of row.notes) body.appendChild(agentCardEl(doc, "div", "bob-agent-card-changes-note", note));
  return section;
}
