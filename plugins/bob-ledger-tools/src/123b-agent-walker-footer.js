// Agent-walk footer panel and attention mark for family `a`. Both read the
// one queue snapshot the paint was given, so they can never disagree. Agent
// names, reasons, and summaries are the agent's own words: the queue has
// already bounded them, and the footer paints them only as text.
const AGENT_WALKER_FOOTER_DETAIL_MAX = 90;
// Navigation accepts `a` from walkMode v10 on.
const AGENT_WALKER_FOOTER_NAV_VERSION = 10;

// Push the walk's mark through nav `api.walkMode` v10: the first occupied
// group as the tier, Bob's label, and the task count. A mark that navigation
// already accepted is not sent again; a reloaded navigation plugin brings a
// new `walkMode` object and gets it afresh. Never throws.
function walkerFooterPushAgentAttention(plugin, route, snapshot) {
  try {
    const api = typeof plugin.dependencyNavApi === "function" ? plugin.dependencyNavApi() : null;
    const walkMode = api && api.walkMode;
    if (
      !walkMode ||
      !(Number(walkMode.version) >= AGENT_WALKER_FOOTER_NAV_VERSION) ||
      typeof walkMode.setAttention !== "function"
    ) {
      plugin.agentWalkAttentionSent = null;
      return;
    }
    const lit = Boolean(route) && !route.legacy && Boolean(snapshot) &&
      snapshot.available === true && Boolean(snapshot.label);
    const value = lit
      ? {
        tier: snapshot.tier,
        label: route.mode === "a" ? snapshot.label : `${snapshot.label} — click to show`,
        count: snapshot.counts.tasks,
      }
      : null;
    const key = JSON.stringify(value);
    const sent = plugin.agentWalkAttentionSent;
    if (sent && sent.walkMode === walkMode && sent.key === key) return;
    plugin.agentWalkAttentionSent = null;
    const result = walkMode.setAttention("a", value);
    if (result && result.ok === true) plugin.agentWalkAttentionSent = { walkMode, key };
  } catch (_error) {
    // A stale or throwing nav listener never blocks footer painting.
  }
}

// `<name> · <machine> · <elapsed>`, then what the agent last said.
function agentWalkerFooterDetail(entry, now) {
  const who = freshnessFooterJoin([
    entry.agent || entry.stem,
    entry.machine,
    agentChipElapsed(entry.stateSince, now),
  ]);
  const said = agentChipTrim(entry.reason || entry.summary, AGENT_WALKER_FOOTER_DETAIL_MAX);
  return { who, text: said ? `${who} — ${said}` : who };
}

// The panel for one queue snapshot. `options` is `{ cursor, now }`. Every
// state paints, so a selected family never looks like a missing one: waiting
// tasks, clear, still indexing, and a config that Bob refuses.
function agentWalkerFooterView(snapshot, options = {}) {
  try {
    const available = Boolean(snapshot) && snapshot.available === true;
    const entries = available && Array.isArray(snapshot.entries) ? snapshot.entries : [];
    const counts = available ? snapshot.counts : {};
    const indexing = available ? snapshot.indexing : 0;
    const current = entries.length ? freshnessMatchQueueCursor(entries, options.cursor) : null;
    const currentIndex = current ? AGENT_WALK_GROUPS.findIndex((group) => group.key === current.group) : -1;
    const groups = AGENT_WALK_GROUPS
      .filter((group, index) => index > currentIndex && counts[group.key] > 0)
      .map((group) => ({ key: group.key, label: group.label, count: counts[group.key] }));
    const groupsText = groups.map((group) => `${group.label} ${group.count}`).join(" · ");
    let mode = "agents";
    let dueText = "";
    let contextText = "";
    let detail = { who: "", text: "" };
    let hintText = "";
    // The start hint follows the groups, so it uses the last slot.
    let meterText = "";
    let explain = "";
    if (current) {
      dueText = `Agents ${current.rank}/${current.total}`;
      contextText = `${current.groupLabel} ${current.groupRank}/${current.groupTotal}`;
      detail = agentWalkerFooterDetail(current, options.now);
      hintText = WALKER_FOOTER_REPEAT_HINT;
    } else if (entries.length) {
      dueText = `Agents ${entries.length}`;
      meterText = "]a start";
    } else if (available && !indexing) {
      mode = "clear";
      dueText = "Agents clear";
      explain = "No open task has an agent waiting on you";
    } else if (available || (snapshot && snapshot.reason === "tasks")) {
      mode = "unavailable";
      dueText = "Agents indexing…";
      explain = available ? "" : "Tasks is still loading";
    } else {
      mode = "unavailable";
      dueText = "Agents unavailable";
      if (snapshot && snapshot.reason === "config") {
        detail = { who: "", text: "check bob/config.yml" };
        explain = agentChipTrim(snapshot.message, AGENT_WALK_TEXT_MAX);
      }
    }
    if (indexing > 0) {
      explain = `${indexing} agent ${indexing === 1 ? "note is" : "notes are"} still indexing`;
    }
    const tooltip = [
      freshnessFooterJoin([dueText, contextText, detail.text, groupsText]),
      current && current.reason && current.summary ? current.summary : "",
      explain,
      entries.length ? "]] / [[ step · ]} / [{ jump groups" : "",
    ].filter(Boolean).join("\n");
    return {
      visible: true,
      panel: "agents",
      mode,
      glyph: "🤖",
      glyphGroup: current ? current.group : available ? snapshot.tier : null,
      walk: entries.length,
      commitments: 0,
      dueText,
      contextText,
      detailText: detail.text,
      detailCompactText: detail.who || detail.text,
      hintText,
      groups,
      groupsText,
      meterText,
      tooltip,
      ariaLabel: freshnessFooterJoin([
        dueText, contextText, detail.text, explain, groupsText, hintText, meterText,
      ]),
      current: current
        ? { key: current.key, group: current.group, rank: current.rank, total: current.total }
        : null,
      action: "jump",
      answer: null,
    };
  } catch (_error) {
    return freshnessFooterHiddenView();
  }
}

// The robot is a monochrome mask, so its group is a color cue only; the
// label beside it says the same in words.
function freshnessFooterPaintAgentAttributes(parts, view) {
  const group = view && view.visible && view.panel === "agents" ? view.glyphGroup : null;
  if (group) freshnessFooterSetAttr(parts.icon, "data-review-tier", group);
  else freshnessFooterRemoveAttr(parts.icon, "data-review-tier");
}

function agentWalkerFooterRequest(plugin, snapshot) {
  const view = agentWalkerFooterView(snapshot, {
    cursor: plugin.freshnessFooterCursor(false),
    now: plugin.agentChipsNow(),
  });
  const paintKey = [
    "walker:a", view.visible ? "1" : "0", view.mode, view.glyphGroup || "",
    view.dueText, view.contextText, view.detailText, view.hintText,
    view.groupsText, view.meterText, view.tooltip, view.current ? view.current.key : "",
  ].join("\0");
  if (paintKey === plugin.freshnessFooterPaintKey && plugin.freshnessFooterParts) return;
  plugin.freshnessFooterLastView = view;
  plugin.freshnessFooterPaintKey = paintKey;
  plugin.freshnessFooterParts = freshnessFooterPaint(plugin.freshnessStatusEl, view);
}
