// Agent-walk toasts: one landing card, `Agents clear`, and a reason whenever
// the queue cannot be walked. Agent names, reasons, and summaries are the
// agent's own words, so they are only ever set as text.
const AGENT_WALK_API_REQUIRED_NOTICE = "Bob Ledger Tools agent walk api required";
const AGENT_WALK_STALE_NOTICE = "Agents changed — try again";
const AGENT_WALK_JUMP_FAILURE_NOTICE = "Could not jump to task";
const AGENT_WALK_CARD_COMMAND_ID = "bob-navigation-hotkeys:task-card-agent";
const AGENT_WALK_NOTICE_TEXT_MAX = 160;

function agentWalkNoticeTrim(text) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length <= AGENT_WALK_NOTICE_TEXT_MAX
    ? value
    : `${value.slice(0, AGENT_WALK_NOTICE_TEXT_MAX - 1).trimEnd()}…`;
}

function agentWalkMessageModel(text) {
  return Object.freeze({ kind: "message", text });
}

// Why this queue has nothing to land on, or null when it has. Only a queue
// that read every linked note may say `Agents clear`.
function agentWalkQueueNoticeModel(queue) {
  if (!queue) return agentWalkMessageModel(AGENT_WALK_API_REQUIRED_NOTICE);
  if (queue.available === false) {
    const why = queue.reason === "tasks"
      ? "Tasks is still indexing"
      : queue.reason === "config"
        ? agentWalkNoticeTrim(queue.message) || "check bob/config.yml"
        : "try again";
    return agentWalkMessageModel(`Agent walk unavailable — ${why}`);
  }
  if (queue.entries.length) return null;
  const indexing = Number.isInteger(queue.indexing) ? queue.indexing : 0;
  if (indexing > 0) {
    const notes = indexing === 1 ? "1 agent note is" : `${indexing} agent notes are`;
    return agentWalkMessageModel(`Agent walk not ready — ${notes} still indexing`);
  }
  return Object.freeze({ kind: "clear", text: "🤖 Agents clear" });
}

function agentWalkAge(since, now) {
  const minutes = Math.floor((now - Date.parse(since)) / 60000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

// One landing. `context` is `{ wrapped, now, cardKey, chipClickable }`: the
// key bound to "Task card: Agent", and whether the landed line shows a chip
// that opens it.
function buildAgentWalkNoticeModel(entry, context = {}) {
  const group = AGENT_WALK_GROUPS.find((item) => item.key === entry.group);
  const model = {
    kind: "landing",
    group: entry.group,
    level: group ? `${group.shape} ${group.label}` : String(entry.groupLabel || "AGENT"),
    groupPosition: `${entry.groupRank}/${entry.groupTotal}`,
    position: `${entry.rank} of ${entry.total}`,
    title: cleanTaskDisplayText(
      stripAgentLinks(entry.originalMarkdown, agentWalkFolderOfLink(entry.linkPath)),
    ),
    who: [
      agentWalkNoticeTrim(entry.agent || entry.stem),
      agentWalkNoticeTrim(entry.machine),
      agentWalkAge(entry.stateSince, Number.isFinite(context.now) ? context.now : Date.now()),
      entry.state === "review_thin" ? "no evidence" : "",
    ].filter(Boolean).join(" · "),
    said: agentWalkNoticeTrim(entry.reason || entry.summary),
    // With a single stop every jump wraps, which says nothing.
    wrapped: context.wrapped === true && entry.total > 1,
    cardKey: String(context.cardKey || ""),
    cardHint: `Open agent card${context.chipClickable === true ? " · or click its chip" : ""}`,
  };
  model.text = [
    `${model.level} ${model.groupPosition} · ${model.position}${model.wrapped ? " · wrapped" : ""}`,
    model.title,
    model.said ? `${model.who} — ${model.said}` : model.who,
    model.cardKey ? `${model.cardKey} ${model.cardHint}` : model.cardHint,
  ].join("\n");
  return Object.freeze(model);
}

function renderAgentWalkNoticeFragment(model, root) {
  const clear = model.kind === "clear";
  const card = root.createDiv({
    cls: "bob-nh-notice bob-nh-agent-walk",
    attr: { "aria-label": model.text, "data-agent-group": clear ? "clear" : model.group },
  });
  const header = card.createDiv({ cls: "bob-nh-notice-header" });
  if (clear) {
    applyIcon(header.createSpan({ cls: "bob-nh-notice-icon" }), "check-circle-2");
    header.createSpan({ cls: "bob-nh-notice-level", text: "Agents clear" });
    card.createDiv({ cls: "bob-nh-agent-walk-detail", text: "No open task has an agent waiting on you" });
    return card;
  }
  header.createSpan({ cls: "bob-nh-notice-level", text: model.level });
  header.createSpan({ cls: "bob-nh-notice-count", text: model.groupPosition });
  if (model.wrapped) header.createSpan({ cls: "bob-nh-notice-chip is-info", text: "↻ wrapped" });
  header.createSpan({ cls: "bob-nh-notice-receipt", text: model.position });
  card.createDiv({ cls: "bob-nh-agent-walk-title", text: model.title });
  const detail = card.createDiv({ cls: "bob-nh-agent-walk-detail" });
  detail.createSpan({ cls: "bob-nh-agent-walk-who", text: model.who });
  if (model.said) detail.createSpan({ text: ` — ${model.said}` });
  const hint = card.createDiv({ cls: "bob-nh-agent-walk-hint" });
  if (model.cardKey) hint.createSpan({ cls: "bob-nh-agent-walk-key", text: model.cardKey });
  hint.createSpan({ text: model.cardKey ? ` ${model.cardHint}` : model.cardHint });
  return card;
}

function hideAgentWalkNotice(plugin) {
  const previous = plugin.agentWalkNotice;
  plugin.agentWalkNotice = null;
  try {
    if (previous && typeof previous.hide === "function") previous.hide();
  } catch (error) {
    // A toast that is already gone needs no hiding.
  }
}

// Shows one agent-walk toast in place of the last one, so rapid presses
// never stack. Falls back to plain text without a DOM.
function showAgentWalkNotice(plugin, model) {
  hideAgentWalkNotice(plugin);
  let content = model.text;
  try {
    if (model.kind !== "message" && typeof document !== "undefined") {
      const fragment = document.createDocumentFragment();
      if (typeof fragment.createDiv === "function") {
        renderAgentWalkNoticeFragment(model, fragment);
        content = fragment;
      }
    }
  } catch (error) {
    content = model.text;
  }
  plugin.agentWalkNotice = new Notice(content);
}
