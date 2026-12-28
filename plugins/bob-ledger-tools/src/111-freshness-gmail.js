// --- Task freshness: GMAIL review group ------------------------------------
// Owned by bob-cli `docs/freshness.md` §4; twin of `freshness/mail.rs`. Due
// email tasks walk together between PRE and NEW. The group only regroups:
// `gmailTasksClassify`, the envelope's own rule, says which rows are email
// tasks that need a look, and `baseTier` keeps the group that each row's
// answers follow. No vault, no DOM.

// The groups that GMAIL and REF may take a row out of. The others resolve in
// their own ways, so their rows stay put.
const FRESHNESS_REGROUP_BASE_TIERS = Object.freeze(["new", "pending", "next", "tickler", "rotten"]);

function freshnessCanRegroup(tier) {
  return FRESHNESS_REGROUP_BASE_TIERS.includes(tier);
}

// The evaluation of one row with GMAIL applied, given the mail notes it is
// wired to. A row that stays put keeps its own evaluation object.
function freshnessApplyGmailOverlay(row, evaluated, wires, today) {
  if (!evaluated || !freshnessCanRegroup(evaluated.tier) || !gmailTasksRowEligible(row)) {
    return evaluated;
  }
  const classified = gmailTasksClassify(row.rawLine, evaluated.state, wires, today);
  if (!classified) return evaluated;
  const { path, facts } = classified.wire;
  return {
    ...evaluated,
    tier: "gmail",
    baseTier: evaluated.tier,
    mail: Object.freeze({
      note: path,
      who: blockMarkAwaitingWho(facts.who) || null,
      turnSince: facts.turnSince || null,
      reply: classified.reply,
    }),
  };
}

// The overlay over a whole snapshot. Returns `evaluated` itself when no row
// moves, and never writes to it: the per-note cache owns those objects. One
// failed lookup leaves every row in its base group, never a partial GMAIL.
function freshnessApplyGmailOverlays(rows, evaluated, wiresOf, today) {
  try {
    let moved = null;
    rows.forEach((row, index) => {
      const base = evaluated[index];
      if (!row || !base || !freshnessCanRegroup(base.tier)) return;
      const next = freshnessApplyGmailOverlay(row, base, wiresOf(row), today);
      if (next === base) return;
      moved = moved || evaluated.slice();
      moved[index] = next;
    });
    return moved || evaluated;
  } catch (error) {
    return evaluated;
  }
}

// True for a GMAIL row that is due again, not new and not replied.
function freshnessGmailDueAgain(entry) {
  return entry.baseTier !== "new" && !(entry.mail && entry.mail.reply);
}

// Order inside GMAIL, the same as the envelope's two lists: new and replied
// rows by oldest turn, then rows due again, TICKLER before ROTTEN.
function freshnessCompareGmail(left, right) {
  const dueAgain = freshnessGmailDueAgain(left);
  if (dueAgain !== freshnessGmailDueAgain(right)) return dueAgain ? 1 : -1;
  const inside = dueAgain
    ? FRESHNESS_TIER_ORDER[left.baseTier] - FRESHNESS_TIER_ORDER[right.baseTier] ||
      freshnessCompareDueOn(left.dueOn, right.dueOn)
    : gmailTasksCompareNumbers(gmailTasksTurnTime(left.mail), gmailTasksTurnTime(right.mail)) ||
      freshnessCompareCreated(left.created, right.created, false);
  return inside || freshnessComparePathLine(left, right);
}

// Why a GMAIL queue entry is there, in the envelope tooltip's words. A lane
// row names its lane, because Alt+N applies there.
function freshnessGmailDetail(entry, todayText, now) {
  const mail = entry.mail || {};
  const phrase = gmailTasksPhrase(
    { rawLine: String(entry.originalMarkdown || "") },
    entry,
    {
      wire: { facts: mail },
      kind: freshnessGmailDueAgain(entry) ? "due" : "news",
      reply: mail.reply === true,
    },
    freshnessNormalizeDateText(todayText),
    now instanceof Date ? now : new Date(),
  );
  const lane = { pending: " · in WIP", next: " · in NEXT" }[entry.baseTier] || "";
  return phrase + lane;
}
