// GMAIL review rows (`docs/freshness.md` §4 in bob-cli). GMAIL only moves a
// due email task in the walk: its keys keep acting on the group it came
// from, which Ledger Tools reports as `baseTier`.

// The group that decides what a key does on this row: the base group when
// the entry carries one, else its walk group. Older ledgers send no base
// group, so their rows act as before. Returns "" for an unknown group.
function reviewEntryAnswerTier(entry) {
  const base = entry && typeof entry.baseTier === "string" ? entry.baseTier : "";
  return (
    (base && reviewEntryMachineTier({ ...entry, tier: base })) ||
    reviewEntryMachineTier(entry)
  );
}

// Time since `turnSince`, rounded like the reply badge: `now`, `5m`, `2h`,
// `9d`; "" when the date is missing or unreadable.
function reviewMailAge(turnSince, nowMs) {
  const then = Date.parse(String(turnSince || "").trim().replace(" ", "T"));
  if (!Number.isFinite(then)) {
    return "";
  }
  const minutes = Math.max(0, Math.round((nowMs - then) / 60000));
  if (minutes < 60) {
    return minutes < 1 ? "now" : `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

// Why a confirmed row with no newer reply is due again.
function reviewMailDueAgainText(entry, todayText) {
  if (reviewEntryAnswerTier(entry) === "tickler") {
    if (
      entry.returnedBy === "scheduled" &&
      /(?:^|\s)#awaiting_reply(?![\w/-])/.test(String(entry.originalMarkdown || ""))
    ) {
      return "Follow-up due";
    }
    const today = reviewParseDayNumber(todayText);
    const due = reviewParseDayNumber(entry.dueOn);
    const days = today !== null && due !== null ? today - due : 0;
    return days > 0 ? `Returned ${days}d ago` : "Returned today";
  }
  const overdue = Number.isFinite(entry.daysOverdue)
    ? Math.floor(entry.daysOverdue)
    : 0;
  return overdue > 0 ? `Stale ${overdue}d` : "Stale";
}

// Landing detail for a GMAIL row, in the envelope tooltip's words:
// `↩ Ada · 9d`, `New · Ada`, `Follow-up due · Ada`, `Stale 2d · Ada`. A lane
// row adds `in NEXT` or `in WIP`, because Alt+N applies there. Used only
// when Ledger Tools' `reviewEntryView` is missing or fails.
function reviewMailDetail(entry, todayText, nowMs = Date.now()) {
  const mail = entry && entry.mail && typeof entry.mail === "object" ? entry.mail : {};
  const who = typeof mail.who === "string"
    ? mail.who.split(/\r?\n/)[0].replace(/::/g, ":").trim()
    : "";
  const base = reviewEntryAnswerTier(entry);
  const parts = [];
  if (mail.reply === true) {
    const age = reviewMailAge(mail.turnSince, nowMs);
    parts.push(...(who ? [`↩ ${who}`, age] : [`↩ ${age}`.trim()]));
  } else {
    parts.push(base === "new" ? "New" : reviewMailDueAgainText(entry, todayText), who);
  }
  if (base === "next" || base === "pending") {
    parts.push(base === "next" ? "in NEXT" : "in WIP");
  }
  return parts.filter(Boolean).join(" · ");
}
