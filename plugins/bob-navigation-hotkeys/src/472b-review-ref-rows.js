// REF review rows (`docs/freshness.md` §4 in bob-cli). REF gathers due reading
// tasks from NEW, PENDING, NEXT, TICKLER and ROTTEN. It only moves the row:
// `baseTier` keeps the group it came from, and its keys act as they do there
// (`reviewEntryAnswerTier`). `references` is another, long retired group.

// Landing detail for a REF row: why it is due, then its base group's own
// words: `new`, `in WIP · confirmed yesterday`, `rotten 2d · every 7d`. Used
// only when Ledger Tools' `reviewEntryView` is missing or fails.
function reviewRefDetail(entry, options) {
  const base = reviewEntryAnswerTier(entry);
  if (base === "ref") return "";
  if (base === "new") return "new";
  const detail = reviewEntryTierDetail(entry, base, options);
  if (base === "pending") return `in WIP · ${detail}`;
  return base === "next" ? `in NEXT · ${detail}` : detail;
}

// Why a row is due, in the words of group `tier`; "" when it says nothing.
function reviewEntryTierDetail(entry, tier, options) {
  const { todayText, trackers } = options;
  let detail = "";
  if (tier === "gmail") {
    detail = reviewMailDetail(entry, todayText);
  } else if (tier === "ref") {
    detail = reviewRefDetail(entry, options);
  } else if (tier === "in_review") {
    detail = reviewAgentDetail(entry) || reviewLaneConfirmedDetail(entry, todayText);
  } else if ((tier === "projects" || tier === "references") && trackers) {
    const fresh =
      entry && typeof entry.fresh === "string" && entry.fresh
        ? entry.fresh
        : null;
    const interval =
      entry && Number.isInteger(entry.interval) ? entry.interval : null;
    const every = interval !== null ? ` · every ${interval}d` : "";
    const kind = tier === "projects" ? "Empty project" : "Reference";
    if (!fresh) {
      detail = `${kind} · never confirmed${every}`;
    } else {
      const overdue =
        entry && Number.isFinite(entry.daysOverdue)
          ? Math.max(0, Math.floor(entry.daysOverdue))
          : null;
      const lead =
        overdue === null
          ? entry && typeof entry.dueOn === "string" && entry.dueOn
            ? `due ${reviewShortDate(entry.dueOn)}`
            : "due"
          : overdue < 1
            ? "due today"
            : `${overdue}d overdue`;
      detail = `${kind} · ${lead} · confirmed ${reviewShortDate(fresh)}${every}`;
    }
  } else if (tier === "pending" || tier === "next") {
    detail = reviewLaneConfirmedDetail(entry, todayText);
  } else if (tier === "recurring") {
    const overdue =
      entry && Number.isFinite(entry.daysOverdue)
        ? Math.max(0, Math.floor(entry.daysOverdue))
        : null;
    detail =
      overdue === null || overdue < 1
        ? "due today"
        : `${overdue}d overdue`;
  } else if (tier === "tickler") {
    const since =
      entry && typeof entry.dueOn === "string" && entry.dueOn
        ? entry.dueOn
        : entry && typeof entry.fresh === "string"
          ? entry.fresh
          : "";
    if (since && entry && entry.returnedBy === "unblocked") {
      detail = `unblocked ${reviewShortDate(since)}`;
    } else {
      detail = since ? `back since ${reviewShortDate(since)}` : "tickler";
    }
  } else if (tier === "rotten") {
    const interval =
      entry && Number.isInteger(entry.interval) ? entry.interval : null;
    const every = interval !== null ? ` · every ${interval}d` : "";
    const overdue =
      entry && Number.isFinite(entry.daysOverdue)
        ? Math.max(0, Math.floor(entry.daysOverdue))
        : null;
    detail =
      overdue === null || overdue < 1
        ? `due today${every}`
        : `rotten ${overdue}d${every}`;
  } else if (tier === "pre") {
    detail = "checklist";
  } else if (tier === "post") {
    detail = "closeout";
  }
  return detail;
}
