// REVIEW review rows (`docs/freshness.md` §4 in bob-cli). REVIEW moves a due
// PENDING task whose agent waits on Bryan, and nothing else: `baseTier` stays
// `pending`, so its keys act as they do in PENDING (`reviewEntryAnswerTier`).
// Ledger Tools names the waiting agent on the row: `agent` is `{ note, name,
// group, since }`, as in `bob freshness -f json`, and `linkCh` is the UTF-16
// column where "Open agent card" opens it, as on an agent-walk entry.
const REVIEW_AGENT_GROUP_WORDS = Object.freeze({
  needs_you: "needs you",
  failed: "failed",
  review: "to review",
});

function reviewEntryAgent(entry) {
  const agent = entry && entry.agent;
  return agent && typeof agent === "object" ? agent : {};
}

// Time since `since` as the agent chip prints it: `<1m`, `12m`, `2h 5m`,
// `3d 4h`; "" when it is missing, unreadable, or over five minutes ahead.
function reviewAgentAge(since, nowMs) {
  const minutes = Math.floor((nowMs - Date.parse(String(since || ""))) / 60000);
  if (!(minutes >= -5)) return "";
  if (minutes < 60) return minutes < 1 ? "<1m" : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const [whole, rest] = hours < 24
    ? [`${hours}h`, minutes % 60 ? `${minutes % 60}m` : ""]
    : [`${Math.floor(hours / 24)}d`, hours % 24 ? `${hours % 24}h` : ""];
  return rest ? `${whole} ${rest}` : whole;
}

// Landing detail for a REVIEW row: `bob-cli-16i · to review · 9h`, or "" for a
// row that names no agent. Used only when Ledger Tools' `reviewEntryView` is
// missing or fails.
function reviewAgentDetail(entry, nowMs = Date.now()) {
  const agent = reviewEntryAgent(entry);
  const name = agentWalkNoticeTrim(agent.name);
  if (!name) return "";
  return [name, REVIEW_AGENT_GROUP_WORDS[agent.group], reviewAgentAge(agent.since, nowMs)]
    .filter(Boolean)
    .join(" · ");
}

// Landing options for one review row. A REVIEW row lands where `]a` would, so
// "Open agent card" opens the agent that put it there. Unlike `]a`, it still
// lands when that link is gone, at column 0: the task itself is still due.
function reviewLandingOptions(entry, options) {
  if (reviewEntryMachineTier(entry) !== "in_review") return options;
  const link = {
    originalMarkdown: entry.originalMarkdown,
    linkCh: entry.linkCh,
    linkPath: String(reviewEntryAgent(entry).note || "").replace(/\.md$/, ""),
  };
  return {
    ...options,
    resolveLine: (content) => {
      const at = resolveReviewQueueLine(content, entry);
      if (!at.ok) return at;
      const line = splitMarkdownContent(content).lines[at.line];
      return { ok: true, line: at.line, ch: Math.max(0, agentWalkLinkColumn(line, link)) };
    },
  };
}
