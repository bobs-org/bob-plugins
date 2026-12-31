// --- Agent Card: model, History parser, and DOM --------------------------------
// The card reads cached facts, and one cached note read for Evidence and History. Optional
// dispatch actions are available only behind the shared-config switch; manual
// bind cards remain view-only. Agent-authored strings are always text.

const AGENT_CARD_CLASS = "bob-agent-card";
const AGENT_CARD_MODAL_CLASS = "bob-agent-card-modal";
// Set on a chip that opens the card (dispatch notes only).
const AGENT_CARD_CHIP_ATTR = "data-bob-agent-card";
const AGENT_CARD_ACTION_ATTR = "data-bob-agent-card-action";
// Which side of the trust boundary a section's facts come from.
const AGENT_CARD_SOURCE_ATTR = "data-bob-agent-card-source";
const AGENT_CARD_OUTCOME_MAX = 160;
const AGENT_CARD_CHECK_MAX = 240;
const AGENT_CARD_TASK_MAX = 160;
const AGENT_CARD_REPORT_ARTIFACT_MAX = 160;
const AGENT_CARD_HISTORY_MAX = 30;
const AGENT_CARD_HISTORY_TEXT_MAX = 160;
const AGENT_CARD_FEEDBACK_MAX = 2000;
const AGENT_CARD_REGION_BEGIN = "<!-- bob:agent:begin v1 -->";
const AGENT_CARD_REGION_END = "<!-- bob:agent:end -->";
const AGENT_CARD_REGION_PREFIX = "<!-- bob:agent:";
const AGENT_CARD_TIMELINE_HEAD = "**Timeline**";
const AGENT_CARD_TIMELINE_RE = /^\s*[-*+]\s+\*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\*\s+—\s+(.*)$/;

// Host-attested facts (bob-cli `docs/agents.md`: what the host's own records
// say) and the agent's claims. A card section only ever reads its own list.
const AGENT_CARD_HOST_KEYS = Object.freeze(["hostOutcome", "hostCommits", "hostArtifacts", "agentCount", "reportArtifact", "endedAt"]);
const AGENT_CARD_AGENT_KEYS = Object.freeze(["summary", "verify", "outcome", "evidence"]);
const AGENT_CARD_MODE_LABELS = Object.freeze({
  plan: "Plan",
  research: "Research",
});

const AGENT_CARD_HOST_OUTCOMES = Object.freeze({
  completed: Object.freeze({ shape: "✓", word: "completed" }),
  failed: Object.freeze({ shape: "✕", word: "failed" }),
  unknown: Object.freeze({ shape: "?", word: "unknown" }),
});

const AGENT_CARD_ACTIONS = Object.freeze([
  Object.freeze({ id: "accept", key: "↵", keyName: "Enter", label: "Accept & close" }),
  Object.freeze({ id: "request-changes", key: "r", keyName: "R", label: "Request changes" }),
  Object.freeze({ id: "drop", key: "d", keyName: "D", label: "Drop" }),
  Object.freeze({ id: "open-note", key: "o", label: "Open note" }),
  Object.freeze({ id: "close", key: "esc", label: "Close" }),
]);
const AGENT_CARD_ACCEPT_EMAIL_LABEL = "Accept";
const AGENT_CARD_HINT = "o open note · h history · esc close";
const AGENT_CARD_ACTION_STATES = Object.freeze({
  accept: Object.freeze(["review", "review_thin"]),
  "request-changes": Object.freeze(["review", "review_thin", "failed", "declined"]),
  drop: Object.freeze(["needs_you", "queued", "held", "review", "review_thin", "failed", "declined"]),
});

// Chip facts plus the run facts only the card shows. Null when the
// frontmatter is not an object, exactly like agentNoteFactsFromFrontmatter.
function agentCardFactsFromFrontmatter(frontmatter) {
  try {
    const base = agentNoteFactsFromFrontmatter(frontmatter);
    if (!base) return null;
    return Object.freeze({
      ...base,
      mode: agentChipString(frontmatter.mode).toLowerCase(),
      project: agentChipString(frontmatter.project),
      task: agentChipString(frontmatter.task),
      size: agentChipString(frontmatter.size),
      visibility: agentChipString(frontmatter.visibility),
      verify: agentChipString(frontmatter.verify),
      launchedAt: agentChipString(frontmatter.launched_at),
      endedAt: agentChipString(frontmatter.ended_at),
      // The swarm's size, written on the agent page (bob-cli). Sparse: null
      // when the field is missing or unreadable.
      agentCount: agentChipCount(frontmatter.agent_count),
      forBead: agentForBeadFromFrontmatter(frontmatter),
    });
  } catch (error) {
    return null;
  }
}

// The task title from its raw line: list marker, checkbox, tags, fields,
// the block ID, and every agent link dropped, as every other derived title.
function agentCardTaskTitle(lineText) {
  try {
    const raw = String(lineText || "");
    if (!raw.trim()) return "";
    const title = typeof keepMovingMarkRowTitle === "function"
      ? keepMovingMarkRowTitle(raw)
      : stripAgentLinks(raw);
    return agentChipTrim(title, AGENT_CARD_TASK_MAX);
  } catch (error) {
    return "";
  }
}

// A project display name, never a `gh_*` key
// (`decisions:project-labels-never-keys`).
function agentCardProjectLabel(project) {
  try {
    const value = agentChipTrim(project, 60);
    return /^gh_/i.test(value) ? "" : value;
  } catch (error) {
    return "";
  }
}

function agentCardVisibility(value) {
  const visibility = String(value || "").trim().toLowerCase();
  return visibility === "private" || visibility === "public" ? visibility : "";
}

function agentCardSize(value) {
  const size = String(value || "").trim().toLowerCase();
  return ["xsmall", "small", "medium", "large", "xlarge"].includes(size) ? size : "";
}

function agentCardModeLabel(mode) {
  const key = String(mode || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(AGENT_CARD_MODE_LABELS, key) ? AGENT_CARD_MODE_LABELS[key] : "";
}

function agentCardActionHint(actions) {
  const keys = (Array.isArray(actions) ? actions : [])
    .filter((action) => action && action.enabled && action.id !== "close")
    .map((action) => `${action.key.toLowerCase()} ${action.label.toLowerCase()}`);
  keys.push("h history", "esc close");
  return keys.join(" · ");
}

// `YYYY-MM-DD HH:MM` as the stamp's own wall clock (how bob writes the
// timeline), or empty when the instant is unreadable.
function agentCardStamp(instant) {
  try {
    const text = agentChipString(instant);
    const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(text);
    if (!match || !Number.isFinite(Date.parse(text))) return "";
    return match[1] + " " + match[2];
  } catch (error) {
    return "";
  }
}

// How long the worker ran: launch to end for a finished run, launch to now
// for a running one, and nothing for a run that never launched.
function agentCardDuration(facts, now) {
  try {
    if (!facts || facts.damaged || facts.unindexed) return "";
    if (facts.state === "running") {
      return agentChipElapsed(facts.launchedAt || facts.stateSince, now);
    }
    if (!facts.launchedAt || !facts.endedAt) return "";
    const ended = Date.parse(facts.endedAt);
    return Number.isFinite(ended) ? agentChipElapsed(facts.launchedAt, ended) : "";
  } catch (error) {
    return "";
  }
}

function agentCardPlural(count, one, many) {
  return String(count) + " " + (count === 1 ? one : many);
}

// What the pill cannot say in six words: the whole dispatch reason, when a
// running run was last seen, or why there is no status.
function agentCardStatusLine(facts, chip, now) {
  try {
    if (!chip) return "";
    if (chip.neutral) {
      const why = AGENT_CHIP_NEUTRAL_REASONS[chip.neutral] || AGENT_CHIP_NEUTRAL_REASONS.missing;
      const state = chip.neutral === "unrecognized" && facts && facts.state ? ": " + agentChipTrim(facts.state, 40) : "";
      return why + state;
    }
    const parts = [];
    if (facts.reason) parts.push(facts.reason);
    if (facts.progress && facts.progress !== facts.reason) parts.push(facts.progress);
    if (facts.state === "running" && facts.observedAt) {
      const seenMs = agentChipAgeMs(facts.observedAt, now);
      const seen = seenMs === null ? "" : agentChipElapsed(facts.observedAt, now);
      if (!seen) parts.push("last seen time unreadable");
      else parts.push((chip.checking ? "last seen running " : "seen ") + seen + " ago");
    }
    return parts.join(" · ");
  } catch (error) {
    return "";
  }
}

// Host-attested facts only. `ended_at` counts as attested only on a dispatch
// note, whose writer corrects it toward the host's records.
function agentCardHostFacts(facts) {
  try {
    const items = [];
    if (facts && !facts.damaged && !facts.unindexed) {
      const outcome = AGENT_CARD_HOST_OUTCOMES[facts.hostOutcome];
      if (outcome) items.push(Object.freeze({ key: "hostOutcome", text: outcome.shape + " " + outcome.word }));
      if (facts.hostCommits !== null && facts.hostCommits !== undefined) {
        items.push(Object.freeze({ key: "hostCommits", text: agentCardPlural(facts.hostCommits, "commit", "commits") }));
      }
      if (facts.hostArtifacts !== null && facts.hostArtifacts !== undefined) {
        items.push(Object.freeze({ key: "hostArtifacts", text: agentCardPlural(facts.hostArtifacts, "artifact", "artifacts") }));
      }
      // A swarm of one is the usual case, so only a larger one is named.
      if (Number.isInteger(facts.agentCount) && facts.agentCount >= 2) {
        items.push(Object.freeze({ key: "agentCount", text: agentCardPlural(facts.agentCount, "agent", "agents") }));
      }
      const reportArtifact = agentChipTrim(facts.reportArtifact, AGENT_CARD_REPORT_ARTIFACT_MAX);
      if (reportArtifact) items.push(Object.freeze({ key: "reportArtifact", text: "report " + reportArtifact }));
      const ended = facts.origin === "dispatch" ? agentCardStamp(facts.endedAt) : "";
      if (ended) items.push(Object.freeze({ key: "endedAt", text: "ended " + ended }));
    }
    const dispatch = Boolean(facts && facts.origin === "dispatch");
    return Object.freeze({
      source: "host",
      label: "Host-attested",
      items: Object.freeze(items),
      text: items.map((item) => item.text).join(" · ") || (dispatch ? "Nothing attested yet" : "No host record"),
      empty: items.length === 0,
    });
  } catch (error) {
    return Object.freeze({ source: "host", label: "Host-attested", items: Object.freeze([]), text: "No host record", empty: true });
  }
}

// The agent's verdict. Its summary and `verify` are the outcome line and Check
// it, and its evidence has a section of its own (`142z`), all marked as its words.
function agentCardAgentFacts(facts) {
  try {
    const items = [];
    if (facts && !facts.damaged && !facts.unindexed) {
      const outcome = agentChipTrim(facts.outcome, 40);
      if (outcome) items.push(Object.freeze({ key: "outcome", text: agentChipTitleWord(outcome) }));
    }
    return Object.freeze({
      source: "agent",
      label: "Agent says",
      items: Object.freeze(items),
      text: items.map((item) => item.text).join(" · ") || (facts && facts.evidence > 0 ? "No verdict given" : "Nothing returned yet"),
      empty: items.length === 0,
    });
  } catch (error) {
    return Object.freeze({ source: "agent", label: "Agent says", items: Object.freeze([]), text: "Nothing returned yet", empty: true });
  }
}

// One card model from facts (or null facts) and what the opener knows:
// `stem` (the link's note name), `lineText` (the raw task line), `canceled`
// (true when the opener saw a canceled task), `now`, and `hasNote` (false when
// the link resolves to no file). Never throws.
function agentCardModel(facts, context) {
  try {
    const ctx = context && typeof context === "object" ? context : {};
    const now = ctx.now === undefined ? new Date() : ctx.now;
    const stem = String(ctx.stem || "");
    const readable = Boolean(facts && !facts.damaged && !facts.unindexed);
    // A canceled task's pill reads as its chip does, until the run has ended.
    const canceled = ctx.canceled === true || agentChipLineCanceled(ctx.lineText);
    const chip = (canceled && agentStoppingChipModel(facts, now)) || agentChipModel(facts, now, stem);
    const name = readable ? facts.bead || facts.agent || stem : stem || (facts && facts.agent) || "Agent";
    const strip = [];
    const project = readable ? agentCardProjectLabel(facts.project) : "";
    const visibility = readable ? agentCardVisibility(facts.visibility) : "";
    const modeLabel = readable ? agentCardModeLabel(facts.mode) : "";
    const size = readable ? agentCardSize(facts.size) : "";
    if (readable) {
      if (project) strip.push(project + (visibility === "private" ? " 🔒" : visibility === "public" ? " 🌐" : ""));
      if (modeLabel) strip.push(modeLabel);
      if (size) strip.push(size);
      if (facts.host) {
        // The pill names the assigned machine, so a different observed host
        // says what it is.
        const seenOn = facts.seenOn || facts.host;
        const host = agentChipTrim(seenOn, 40);
        strip.push(facts.machine && agentMachineSlug(seenOn) !== facts.machine.name ? "seen on " + host : host);
      }
      const duration = agentCardDuration(facts, now);
      if (duration) strip.push(duration);
    }
    const outcome = readable ? agentChipTrim(facts.summary, AGENT_CARD_OUTCOME_MAX) : "";
    const checkIt = readable ? agentChipTrim(facts.verify, AGENT_CARD_CHECK_MAX) : "";
    const hasNote = ctx.hasNote !== false && Boolean(facts);
    const dispatch = Boolean(readable && facts.origin === "dispatch");
    const actionsEnabled = Boolean(ctx.cardActionsEnabled && dispatch);
    const logged = agentRunIsLogged(facts) ? agentRunLogCardFacts(facts) : null;
    // `filed` says that the task's line has let go of the run already.
    const logKind = ctx.filed ? "" : agentRunLogKind(facts, { ...ctx, stem, canceled });
    const offers = (id) => {
      if (id === "drop" && logKind) return true;
      if (logged || (id === "drop" && ctx.runLog && (canceled || agentChipLineClosed(ctx.lineText)))) return false;
      return AGENT_CARD_ACTION_STATES[id].includes(facts.state);
    };
    const actions = AGENT_CARD_ACTIONS.filter((action) => {
      if (action.id === "accept" || action.id === "request-changes" || action.id === "drop") {
        return actionsEnabled && offers(action.id);
      }
      return true;
    }).map((action) => Object.freeze({
      ...action,
      ...(action.id === "drop" && logKind ? { label: AGENT_RUN_LOG_LABELS[logKind], log: logKind } : {}),
      enabled: action.id === "open-note" ? hasNote : true,
    }));
    const gateId = readable && typeof facts.gateId === "string" ? facts.gateId : "";
    const gateReady = Boolean(dispatch && readable && facts.state === "needs_you" && gateId && !logged);
    return Object.freeze({
      name,
      gateId,
      gateReady,
      dispatchHost: readable ? agentChipString(facts.dispatchHost) : "",
      pill: logged ? logged.pill : Object.freeze({
        ...(chip && chip.machine ? { machine: chip.machine, textParts: chip.textParts } : {}),
        ...(chip && chip.mark ? { mark: chip.mark } : {}),
        text: chip ? chip.text : AGENT_CHIP_NEUTRAL_SHAPE + " no status",
        tone: chip ? chip.tone : "neutral",
        state: chip ? chip.state : "",
        label: chip ? chip.tooltip : "no status",
      }),
      status: logged ? logged.status : agentCardStatusLine(facts, chip, now),
      task: agentCardTaskTitle(ctx.lineText),
      context: Object.freeze(strip),
      contextText: strip.join(" · "),
      project,
      visibility,
      mode: readable ? facts.mode : "",
      modeLabel,
      progress: readable ? facts.progress : "",
      reportArtifact: readable ? facts.reportArtifact : "",
      size,
      agentStem: readable ? agentChipString(facts.agent) : "",
      feedbackDestination: project && visibility
        ? `→ ${project} ${visibility === "private" ? "🔒" : "🌐"}`
        : visibility ? "→ Checking project" : "→ Checking visibility",
      feedbackReady: Boolean(project && visibility),
      outcome: Object.freeze({ source: "agent", text: outcome, checkIt }),
      evidence: agentEvidenceFacts(facts),
      changes: agentTaskChangesRow(facts, now),
      forBead: agentForBeadRow(facts),
      host: agentCardHostFacts(facts),
      agent: agentCardAgentFacts(facts),
      actions: Object.freeze(actions),
      logKind,
      // The state Bob is asked to expect. The pill of a logged run has none.
      runState: readable ? facts.state : "",
      logNote: actionsEnabled ? agentRunLogNote(facts, logKind) : "",
      logQuestion: logKind === "stop" ? agentRunLogQuestion(facts, name) : null,
      hint: actionsEnabled ? agentCardActionHint(actions) : AGENT_CARD_HINT,
      dispatch,
      cardActionsEnabled: actionsEnabled,
    });
  } catch (error) {
    return null;
  }
}

// The same card once its task is known to be a Gmail Task. Accept leaves that
// task open, so the button and the hint stop promising to close it.
function agentCardEmailTaskModel(model) {
  const actions = Object.freeze(model.actions.map((action) =>
    action.id === "accept" ? Object.freeze({ ...action, label: AGENT_CARD_ACCEPT_EMAIL_LABEL }) : action));
  return Object.freeze({
    ...model,
    emailTask: true,
    actions,
    hint: model.cardActionsEnabled ? agentCardActionHint(actions) : model.hint,
  });
}

function agentCardHistoryResult(state, entries, earlier) {
  return Object.freeze({ state, entries: Object.freeze(entries || []), earlier: earlier || 0 });
}

// The managed region of an agent note's text, between its markers: `{ state,
// lines }`. `state` is `ok`, `none` (no region yet), `damaged` (markers
// duplicated, out of order, or unknown, which bob refuses too), or `unread` (no
// text). Markers inside a code fence do not count.
function agentCardRegion(text) {
  const region = (state, lines = []) => Object.freeze({ state, lines });
  try {
    if (typeof text !== "string") return region("unread");
    const lines = text.split(/\r?\n/);
    let fence = null;
    let begin = -1;
    let end = -1;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (fence) {
        if (planClosesFence(line, fence)) fence = null;
        continue;
      }
      const open = planFenceMarker(line);
      if (open) {
        fence = open;
        continue;
      }
      if (line.indexOf(AGENT_CARD_REGION_PREFIX) === -1) continue;
      const marker = line.trim();
      if (marker === AGENT_CARD_REGION_BEGIN && begin === -1 && end === -1) begin = index;
      else if (marker === AGENT_CARD_REGION_END && begin !== -1 && end === -1) end = index;
      else return region("damaged");
    }
    if ((begin === -1) !== (end === -1)) return region("damaged");
    return begin === -1 ? region("none") : region("ok", lines.slice(begin + 1, end));
  } catch (error) {
    return region("unread");
  }
}

// The region's timeline, oldest first, capped to the newest
// AGENT_CARD_HISTORY_MAX entries. `state` is the region's, or `empty` for a
// region with no entries.
function agentCardHistory(text) {
  try {
    const region = agentCardRegion(text);
    if (region.state !== "ok") return agentCardHistoryResult(region.state);
    const entries = [];
    let inTimeline = false;
    let fence = null;
    for (const line of region.lines) {
      if (fence) {
        if (planClosesFence(line, fence)) fence = null;
        continue;
      }
      const open = planFenceMarker(line);
      if (open) {
        fence = open;
        continue;
      }
      if (line.trim() === AGENT_CARD_TIMELINE_HEAD) {
        inTimeline = true;
        continue;
      }
      if (!inTimeline) continue;
      const match = AGENT_CARD_TIMELINE_RE.exec(line);
      if (match) {
        entries.push(Object.freeze({ at: match[1], text: agentChipTrim(match[2], AGENT_CARD_HISTORY_TEXT_MAX) }));
      }
    }
    if (!entries.length) return agentCardHistoryResult("empty");
    const shown = entries.slice(-AGENT_CARD_HISTORY_MAX);
    return agentCardHistoryResult("ok", shown, entries.length - shown.length);
  } catch (error) {
    return agentCardHistoryResult("unread");
  }
}

const AGENT_CARD_HISTORY_MESSAGES = Object.freeze({
  loading: "Reading History…",
  empty: "No events yet",
  none: "No events yet",
  damaged: "History unreadable: the managed region is damaged",
  unread: "History unreadable",
});

function agentCardEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.setAttribute("class", className);
  if (text !== undefined && text !== null && text !== "") el.textContent = String(text);
  return el;
}

// Fill (or refill) the History body. Each entry is plain text; nothing in it
// is ever a link or an action.
function paintAgentCardHistory(body, history, doc) {
  try {
    if (!body || !doc || typeof doc.createElement !== "function") return false;
    while (body.firstChild) body.removeChild(body.firstChild);
    const state = history && history.state ? history.state : "loading";
    body.setAttribute("data-bob-agent-card-history", state);
    if (state !== "ok") {
      body.appendChild(agentCardEl(doc, "div", "bob-agent-card-history-empty", AGENT_CARD_HISTORY_MESSAGES[state] || AGENT_CARD_HISTORY_MESSAGES.unread));
      return true;
    }
    if (history.earlier > 0) {
      body.appendChild(agentCardEl(doc, "div", "bob-agent-card-history-earlier", agentCardPlural(history.earlier, "earlier event", "earlier events")));
    }
    const list = body.appendChild(agentCardEl(doc, "ol", "bob-agent-card-history-list"));
    for (const entry of history.entries) {
      const row = list.appendChild(agentCardEl(doc, "li", "bob-agent-card-history-row"));
      row.appendChild(agentCardEl(doc, "span", "bob-agent-card-history-at", entry.at));
      row.appendChild(agentCardEl(doc, "span", "bob-agent-card-history-text", entry.text));
    }
    return true;
  } catch (error) {
    return false;
  }
}

// The card and its actions are already usable. Only the dry run's closed
// rows belong here, never held tasks or tasks waiting on another link.
async function agentCardPreviewCloseAfter(modal, api, task) {
  const card = modal.cardEl;
  try {
    if (!api?.mayClose([task])) return;
    const result = await api.preview(task);
    if (modal.closed || modal.cardEl !== card || modal.agentCardActionPending || !result.ok) return;
    const message = result.report.accept_message;
    if (typeof message === "string" && message) {
      card.querySelector(".bob-agent-card-close-after").textContent = message;
    }
  } catch (_) {
    // The accepted change has its own authoritative notice.
  }
}

function agentCardFactsSection(doc, facts, className) {
  const section = agentCardEl(doc, "section", "bob-agent-card-facts-group " + className);
  section.setAttribute(AGENT_CARD_SOURCE_ATTR, facts.source);
  section.setAttribute("data-bob-agent-card-empty", facts.empty ? "true" : "false");
  section.appendChild(agentCardEl(doc, "div", "bob-agent-card-facts-label", facts.label));
  section.appendChild(agentCardEl(doc, "div", "bob-agent-card-facts-text", facts.text));
  return section;
}

// The card's DOM, top to bottom: name and pill, status, task, context,
// outcome and Check it, Task changes when there were any, the other bead the
// run works on, Host-attested apart from Agent says, actions, and a collapsed
// History. The modal puts the Gate and Evidence sections in, and delegates
// clicks and keys: this is listener-free.
function buildAgentCardElement(doc, model) {
  try {
    if (!doc || typeof doc.createElement !== "function" || !model) return null;
    const card = agentCardEl(doc, "div", AGENT_CARD_CLASS);
    card.setAttribute("tabindex", "-1");
    card.setAttribute("data-bob-agent-state", String(model.pill.state || "none"));
    const head = card.appendChild(agentCardEl(doc, "div", "bob-agent-card-head"));
    const name = head.appendChild(agentCardEl(doc, "h2", "bob-agent-card-name", model.name));
    name.setAttribute("id", "bob-agent-card-name");
    const pill = head.appendChild(agentCardEl(doc, "span", "bob-agent-card-pill"));
    paintAgentChipText(pill, model.pill);
    pill.setAttribute("data-bob-agent-state", String(model.pill.state || "none"));
    pill.setAttribute("data-bob-agent-tone", String(model.pill.tone || "neutral"));
    pill.setAttribute("aria-label", String(model.pill.label || model.pill.text));
    if (model.status) card.appendChild(agentCardEl(doc, "div", "bob-agent-card-status", model.status));
    if (model.task) card.appendChild(agentCardEl(doc, "div", "bob-agent-card-task", model.task));
    if (model.contextText) card.appendChild(agentCardEl(doc, "div", "bob-agent-card-context", model.contextText));
    if (model.outcome.text || model.outcome.checkIt) {
      const outcome = card.appendChild(agentCardEl(doc, "div", "bob-agent-card-outcome"));
      outcome.setAttribute(AGENT_CARD_SOURCE_ATTR, model.outcome.source);
      if (model.outcome.text) outcome.appendChild(agentCardEl(doc, "div", "bob-agent-card-outcome-text", model.outcome.text));
      if (model.outcome.checkIt) {
        const check = outcome.appendChild(agentCardEl(doc, "div", "bob-agent-card-check"));
        check.appendChild(agentCardEl(doc, "span", "bob-agent-card-check-label", "Check it"));
        check.appendChild(agentCardEl(doc, "span", "bob-agent-card-check-text", model.outcome.checkIt));
      }
    }
    const facts = card.appendChild(agentCardEl(doc, "div", "bob-agent-card-facts"));
    if (model.changes) facts.appendChild(agentTaskChangesSection(doc, model.changes));
    if (model.forBead) facts.appendChild(agentCardFactsSection(doc, model.forBead, "bob-agent-card-attested bob-agent-card-for-bead"));
    facts.appendChild(agentCardFactsSection(doc, model.host, "bob-agent-card-attested"));
    facts.appendChild(agentCardFactsSection(doc, model.agent, "bob-agent-card-claims"));
    if (model.actions.some((action) => action.id === "accept" && action.enabled) && !model.emailTask) {
      const preview = card.appendChild(agentCardEl(doc, "div", "bob-agent-card-close-after"));
      preview.setAttribute("aria-live", "polite");
    }
    if (model.logNote) {
      card.appendChild(agentCardEl(doc, "div", "bob-agent-card-log-note", model.logNote)).setAttribute("id", "bob-agent-card-log-note");
    }
    const actions = card.appendChild(agentCardEl(doc, "div", "bob-agent-card-actions"));
    for (const action of model.actions) {
      const button = actions.appendChild(agentCardEl(doc, "button", "bob-agent-card-action" + (["accept", "open-note"].includes(action.id) ? " mod-cta" : "")));
      button.setAttribute("type", "button");
      button.setAttribute(AGENT_CARD_ACTION_ATTR, action.id);
      button.setAttribute("aria-keyshortcuts", action.keyName || (action.key === "esc" ? "Escape" : action.key.toUpperCase()));
      if (!action.enabled) button.setAttribute("disabled", "true");
      if (action.log && model.logNote) button.setAttribute("aria-describedby", "bob-agent-card-log-note");
      button.appendChild(agentCardEl(doc, "kbd", "bob-agent-card-key", action.key));
      button.appendChild(agentCardEl(doc, "span", "bob-agent-card-action-label", action.label));
    }
    const history = card.appendChild(agentCardEl(doc, "details", "bob-agent-card-history"));
    const summary = history.appendChild(agentCardEl(doc, "summary", "bob-agent-card-history-summary", "History"));
    summary.setAttribute(AGENT_CARD_ACTION_ATTR, "history");
    summary.setAttribute("aria-keyshortcuts", "H");
    paintAgentCardHistory(history.appendChild(agentCardEl(doc, "div", "bob-agent-card-history-body")), null, doc);
    card.appendChild(agentCardEl(doc, "div", "bob-agent-card-hint", model.hint));
    return card;
  } catch (error) {
    return null;
  }
}

function agentChipCardActivate(host, event) {
  try {
    const open = host && host.bobAgentCardOpen;
    if (typeof open !== "function") return false;
    try { if (event && typeof event.preventDefault === "function") event.preventDefault(); } catch (error) {}
    try { if (event && typeof event.stopPropagation === "function") event.stopPropagation(); } catch (error) {}
    open(event);
    return true;
  } catch (error) {
    return false;
  }
}

// Make a chip host open the card: focusable, announced as a button that
// opens a dialog, and listening for click, Enter, and Space. Re-arming swaps
// the opener without stacking listeners. A chip whose model is not a
// dispatch run is never armed, so a manual bind's chip stays a plain label.
function armAgentChipCard(host, open) {
  try {
    if (!host || typeof host.setAttribute !== "function") return false;
    if (typeof open !== "function") return disarmAgentChipCard(host);
    host.bobAgentCardOpen = open;
    host.setAttribute(AGENT_CARD_CHIP_ATTR, "true");
    host.setAttribute("role", "button");
    host.setAttribute("tabindex", "0");
    host.setAttribute("aria-haspopup", "dialog");
    if (!host.bobAgentCardArmed && typeof host.addEventListener === "function") {
      host.bobAgentCardArmed = true;
      host.addEventListener("mousedown", (event) => {
        // Keep the editor caret where it is.
        if (typeof host.bobAgentCardOpen === "function" && event && typeof event.preventDefault === "function") {
          event.preventDefault();
        }
      });
      host.addEventListener("click", (event) => agentChipCardActivate(host, event));
      host.addEventListener("keydown", (event) => {
        const key = event && event.key;
        if (event && (event.ctrlKey || event.metaKey || event.altKey)) return;
        if (key === "Enter" || key === " ") agentChipCardActivate(host, event);
      });
    }
    return true;
  } catch (error) {
    return false;
  }
}

function disarmAgentChipCard(host) {
  try {
    if (!host || typeof host.setAttribute !== "function") return false;
    host.bobAgentCardOpen = null;
    if (typeof host.getAttribute === "function" && host.getAttribute(AGENT_CARD_CHIP_ATTR) === null) return true;
    if (typeof host.removeAttribute === "function") {
      for (const name of [AGENT_CARD_CHIP_ATTR, "tabindex", "aria-haspopup"]) host.removeAttribute(name);
    }
    host.setAttribute("role", "img");
    return true;
  } catch (error) {
    return false;
  }
}
