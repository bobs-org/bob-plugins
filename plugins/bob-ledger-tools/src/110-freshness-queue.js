// Walk order of two queue rows, or of two notes' places: tier first,
// then that tier's comparator from `docs/freshness.md` §4. Every arm ends
// in path and line, so rows in different notes never tie.
function freshnessCompareWalkOrder(left, right) {
  const tierOrder =
    (FRESHNESS_TIER_ORDER[left.tier] ?? 99) -
    (FRESHNESS_TIER_ORDER[right.tier] ?? 99);
  return tierOrder || freshnessCompareWithinTier(left.tier, left, right);
}

// Order of two rows, or of two notes' places, as members of `tier`. REF asks
// it again for its rows' base group.
function freshnessCompareWithinTier(tier, left, right) {
  if (tier === "pre" || tier === "post") {
    const leftIndex = left.stageIndex === null ? Number.POSITIVE_INFINITY : left.stageIndex;
    const rightIndex = right.stageIndex === null ? Number.POSITIVE_INFINITY : right.stageIndex;
    return leftIndex - rightIndex || freshnessComparePathLine(left, right);
  }
  if (tier === "gmail") {
    return freshnessCompareGmail(left, right);
  }
  if (tier === "in_review") {
    return freshnessCompareReview(left, right);
  }
  if (tier === "ref") {
    return freshnessCompareRef(left, right);
  }
  if (tier === "new") {
    return freshnessComparePathLine(left, right);
  }
  if (
    tier === "projects" ||
    tier === "pending" ||
    tier === "next"
  ) {
    return (
      freshnessCompareDueOn(left.dueOn, right.dueOn) ||
      freshnessCompareCreated(left.created, right.created, false) ||
      freshnessComparePathLine(left, right)
    );
  }
  if (tier === "recurring") {
    return (
      freshnessCompareDueOn(left.dueOn, right.dueOn) ||
      freshnessComparePathLine(left, right)
    );
  }
  if (tier === "tickler") {
    return (
      freshnessCompareDueOn(left.dueOn, right.dueOn) ||
      freshnessComparePathLine(left, right)
    );
  }
  return (
    left.interval - right.interval ||
    freshnessCompareDueOn(left.dueOn, right.dueOn) ||
    freshnessCompareCreated(left.created, right.created, true) ||
    freshnessComparePathLine(left, right)
  );
}

// The note's place in its tier: the fields `freshnessCompareWalkOrder`
// reads outside PRE and POST, detached from the live entry.
function freshnessNotePlaceFromEntry(entry) {
  return Object.freeze({
    tier: entry.tier,
    baseTier: entry.baseTier,
    mail: entry.mail,
    agent: entry.agent,
    interval: entry.interval,
    dueOn: entry.dueOn,
    created: entry.created,
    path: entry.path,
    line: entry.line,
  });
}

// Keeps each note's rows together inside its tier (NR1–NR8). `entries`
// arrive in comparator order, so a note's first row is its most urgent one
// and gives the note its place; its other rows follow in their existing
// order. PRE and POST rows stand alone: stage order wins over the note.
//
// `notePlaces` maps tier plus path to the place a note already took. A
// stored place wins and is never overwritten: the walk steps from the
// cursor's index in a rebuilt queue, so a note that moved when its most
// urgent row was answered would drag other notes past the cursor. Without
// the map this matches `group_by_note` in `src/native/freshness/state.rs`.
function freshnessGroupQueueByNote(entries, notePlaces) {
  const remembered = notePlaces instanceof Map ? notePlaces : new Map();
  const placed = entries.map((entry) => {
    if (entry.tier === "pre" || entry.tier === "post") {
      return { entry, place: entry };
    }
    const key = `${entry.tier}\u0000${entry.path}`;
    let place = remembered.get(key);
    if (!place) {
      place = freshnessNotePlaceFromEntry(entry);
      remembered.set(key, place);
    }
    return { entry, place };
  });
  placed.sort((left, right) =>
    left.place === right.place
      ? 0
      : freshnessCompareWalkOrder(left.place, right.place),
  );
  return placed.map((item) => item.entry);
}

// The tiered review queue PRE → GMAIL → NEW → PROJECTS → REVIEW →
// REF → PENDING → NEXT → RECURRING → TICKLER → ROTTEN → POST, with each tier's
// comparator from `docs/freshness.md` §4 and each note's rows kept
// together. `notePlaces` optionally remembers where each note walks; see
// `freshnessGroupQueueByNote`.
// Entries
// carry `{ key, path, line, lineNumber, text, originalMarkdown,
// blockId, state (null for lane rows), bucket, tier (machine),
// tierLabel, baseTier (the group the row's answers follow; differs from
// tier only in GMAIL, REVIEW and REF), mail ({ note, who, turnSince, reply } on
// GMAIL rows, else null), agent ({ note, name, group, since } on REVIEW
// rows, else null), linkCh (that agent's UTF-16 column in
// `originalMarkdown`, 0 for the line's first agent link, else null),
// lane, created, fresh, dueOn, daysOverdue, interval,
// intervalSource, keeps, decide, returnedBy, unblockedOn, rank,
// tierRank, tierTotal, stage, stageIndex, stageRank, stageTotal }` with
// 1-based `line` (Tasks' `lineNumber` is 0-based). `decide` means a
// choice is due, not permission to execute an action.
function freshnessQueue(rows, todayText, config, evaluatedRows, notePlaces) {
  const list = Array.isArray(rows) ? rows : [];
  const cached = Array.isArray(evaluatedRows) ? evaluatedRows : null;
  const entries = [];
  for (let index = 0; index < list.length; index += 1) {
    const row = list[index];
    if (!row || typeof row !== "object") {
      continue;
    }
    const evaluated = freshnessResolvedEvaluation(
      row,
      todayText,
      config,
      cached ? cached[index] : null,
    );
    if (evaluated.tier === null || evaluated.tier === undefined) {
      continue;
    }
    const checklistTier =
      evaluated.tier === "pre" || evaluated.tier === "post";
    if (
      !checklistTier &&
      (evaluated.lane === null || evaluated.lane === undefined)
    ) {
      continue;
    }
    const stage = checklistTier
      ? freshnessChecklistStage(row.tags, evaluated.tier, config)
      : { stage: null, stageIndex: null };
    entries.push({
      key: freshnessRowKey(row),
      path: String(row.path || ""),
      line: row.line,
      lineNumber:
        Number.isInteger(row.lineNumber) ? row.lineNumber : row.line - 1,
      text: typeof row.text === "string" ? row.text : "",
      originalMarkdown:
        typeof row.originalMarkdown === "string" ? row.originalMarkdown : "",
      blockId: row.blockId || null,
      state: evaluated.state,
      bucket: freshnessBucketForState(evaluated.state),
      tier: evaluated.tier,
      tierLabel: freshnessTierLabel(evaluated.tier),
      baseTier: evaluated.baseTier || evaluated.tier,
      mail: evaluated.mail || null,
      agent: evaluated.agent || null,
      linkCh: evaluated.agent ? evaluated.linkCh : null,
      lane: evaluated.lane,
      created:
        row.created === undefined || row.created === null
          ? null
          : String(row.created),
      fresh: evaluated.fresh,
      dueOn: evaluated.dueOn,
      daysOverdue: evaluated.daysOverdue,
      interval: evaluated.intervalDays,
      intervalSource: evaluated.intervalSource,
      keeps: evaluated.keeps,
      decide: evaluated.decide,
      returnedBy: evaluated.returnedBy,
      unblockedOn: evaluated.unblockedOn,
      stage: stage.stage,
      stageIndex: stage.stageIndex,
      stageRank: null,
      stageTotal: null,
      rank: 0,
      tierRank: 0,
      tierTotal: 0,
    });
  }

  entries.sort(freshnessCompareWalkOrder);
  const grouped = freshnessGroupQueueByNote(entries, notePlaces);

  freshnessAssignQueueRanks(grouped);
  return grouped;
}

// Shared numbering pass for `freshnessQueue` and the review-answer
// projection: assigns 1-based `rank` plus per-tier `tierRank`/`tierTotal`
// and per-stage `stageRank`/`stageTotal`. Mutates the given entries and
// returns the per-tier totals. Never throws.
function freshnessAssignQueueRanks(entries) {
  try {
    const list = Array.isArray(entries) ? entries : [];
    const totals = {};
    const stageTotals = {};
    for (const entry of list) {
      if (!entry || typeof entry !== "object") {
        continue;
      }
      totals[entry.tier] = (totals[entry.tier] || 0) + 1;
      if (entry.stage !== null && entry.stage !== undefined) {
        const key = `${entry.tier}\u0000${entry.stage}`;
        stageTotals[key] = (stageTotals[key] || 0) + 1;
      }
    }
    const seen = {};
    const stageSeen = {};
    for (let index = 0; index < list.length; index += 1) {
      const entry = list[index];
      if (!entry || typeof entry !== "object") {
        continue;
      }
      entry.rank = index + 1;
      seen[entry.tier] = (seen[entry.tier] || 0) + 1;
      entry.tierRank = seen[entry.tier];
      entry.tierTotal = totals[entry.tier] || 0;
      if (entry.stage !== null && entry.stage !== undefined) {
        const key = `${entry.tier}\u0000${entry.stage}`;
        stageSeen[key] = (stageSeen[key] || 0) + 1;
        entry.stageRank = stageSeen[key];
        entry.stageTotal = stageTotals[key] || 0;
      } else {
        entry.stageRank = null;
        entry.stageTotal = null;
      }
    }
    return totals;
  } catch (error) {
    return {};
  }
}

const FRESHNESS_PROJECTED_ANSWER_EXPIRY_MS = 10000;

// Pure projection of answered rows onto a memo. Drops queue entries whose
// `key` and `originalMarkdown` both equal an answered ref, then renumbers
// rank, tier and stage positions and lowers `walk`, `byTier` and the
// per-tier due counts. Shares the numbering pass with `freshnessQueue`.
// Returns the same memo object when nothing matches, and never mutates
// the memo. A ref settles once the memo no longer contains its key and
// text; an unsettled ref expires 10 s after `at`. Never throws.
function freshnessProjectAnswered(memo, refs, options = {}) {
  try {
    if (!memo || typeof memo !== "object" || !Array.isArray(memo.queue)) {
      return memo;
    }
    const list = Array.isArray(refs) ? refs : [];
    if (list.length === 0) {
      return memo;
    }
    let nowMs = null;
    try {
      nowMs = options && Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    } catch (error) {
      nowMs = Date.now();
    }
    const active = [];
    for (const ref of list) {
      try {
        if (!ref || typeof ref !== "object") {
          continue;
        }
        const key = typeof ref.key === "string" ? ref.key : "";
        const text = typeof ref.text === "string" ? ref.text : "";
        if (!key || !text) {
          continue;
        }
        const at = Number(ref.at);
        if (Number.isFinite(at) && Number.isFinite(nowMs) && nowMs - at > FRESHNESS_PROJECTED_ANSWER_EXPIRY_MS) {
          continue;
        }
        let stillPresent = false;
        for (const entry of memo.queue) {
          if (!entry || typeof entry !== "object") {
            continue;
          }
          if (entry.key !== key) {
            continue;
          }
          const markdown = typeof entry.originalMarkdown === "string" && entry.originalMarkdown
            ? entry.originalMarkdown
            : (typeof entry.text === "string" ? entry.text : "");
          if (markdown === text) {
            stillPresent = true;
            break;
          }
        }
        if (!stillPresent) {
          continue;
        }
        active.push({ key, text });
      } catch (error) {
        continue;
      }
    }
    if (active.length === 0) {
      return memo;
    }
    const remaining = [];
    for (const entry of memo.queue) {
      if (!entry || typeof entry !== "object") {
        continue;
      }
      const markdown = typeof entry.originalMarkdown === "string" && entry.originalMarkdown
        ? entry.originalMarkdown
        : (typeof entry.text === "string" ? entry.text : "");
      let dropped = false;
      for (const ref of active) {
        if (entry.key === ref.key && markdown === ref.text) {
          dropped = true;
          break;
        }
      }
      if (!dropped) {
        remaining.push({ ...entry });
      }
    }
    if (remaining.length === memo.queue.length) {
      return memo;
    }
    freshnessAssignQueueRanks(remaining);
    const byTier = freshnessEmptyTierCounts();
    const byState = { new: 0, resurfaced: 0, rotten: 0 };
    for (const entry of remaining) {
      if (entry && typeof entry.tier === "string" && Object.prototype.hasOwnProperty.call(byTier, entry.tier)) {
        byTier[entry.tier] += 1;
      }
      // State totals come from the rows themselves: a GMAIL or PROJECTS row
      // is still new, returned or rotten.
      if (entry && Object.prototype.hasOwnProperty.call(byState, entry.state)) {
        byState[entry.state] += 1;
      }
    }
    const previousCounts = memo.counts && typeof memo.counts === "object" ? memo.counts : memo;
    const walk = Object.values(byTier).reduce((sum, count) => sum + count, 0);
    const counts = {
      ...(previousCounts && typeof previousCounts === "object" ? previousCounts : {}),
      byTier: { ...byTier },
      walk,
      ...byState,
      due: byState.new + byState.resurfaced + byState.rotten,
      preDue: byTier.pre,
      gmailDue: byTier.gmail,
      postDue: byTier.post,
      inReviewDue: byTier.in_review,
      refDue: byTier.ref,
      pendingDue: byTier.pending,
      nextDue: byTier.next,
      projectsDue: byTier.projects,
      recurringDue: byTier.recurring,
    };
    if (memo.counts && typeof memo.counts === "object") {
      return { ...memo, queue: remaining, counts };
    }
    return { ...memo, queue: remaining, ...counts, counts };
  } catch (error) {
    return memo;
  }
}

function freshnessIsExcludedCountPath(path) {
  return String(path || "")
    .split("/")
    .some((segment) => segment === "_templates" || segment === "_conflicts");
}

// Whole-vault counts: `{ due, new, resurfaced, rotten, fresh,
// preDue, postDue, inReviewDue, refDue, pendingDue, nextDue, projectsDue,
// recurringDue, gmailDue, byTier, walk, decide,
// refreshedToday, upkeepToday, budget, budgetMet }`. State totals
// (`due = new + resurfaced + rotten`) count evaluated Ready states
// over the full review universe, including eligible Ready trackers
// once each; `byTier` counts the actual full queue and `walk` sums
// it. `decide` counts the rows where a choice is due (never
// permission to act). `refreshedToday` counts tasks of any status
// outside `_templates` / `_conflicts` whose `fresh` equals today;
// `upkeepToday` counts those whose status symbol is neither `/` nor
// `*`. `budgetMet` compares the budget against upkeep, with zero NEW.
// Mirrors `counts` in `src/native/freshness/state.rs`.
function freshnessCounts(rows, todayText, config, evaluatedRows) {
  const today = freshnessNormalizeDateText(todayText);
  const list = Array.isArray(rows) ? rows : [];
  const cached = Array.isArray(evaluatedRows) ? evaluatedRows : null;
  let due = 0;
  let freshNew = 0;
  let resurfaced = 0;
  let rotten = 0;
  let fresh = 0;
  const returnedBy = { scheduled: 0, unblocked: 0 };
  const byTier = freshnessEmptyTierCounts();
  let decide = 0;
  let refreshedToday = 0;
  let upkeepToday = 0;

  for (let index = 0; index < list.length; index += 1) {
    const row = list[index];
    if (!row || typeof row !== "object") {
      continue;
    }
    const evaluated = freshnessResolvedEvaluation(
      row,
      today,
      config,
      cached ? cached[index] : null,
    );
    if (
      evaluated.state === "resurfaced" &&
      (evaluated.returnedBy === "scheduled" ||
        evaluated.returnedBy === "unblocked")
    ) {
      returnedBy[evaluated.returnedBy] += 1;
    }
    if (evaluated.decide) {
      decide += 1;
    }
    if (
      !freshnessIsExcludedCountPath(row.path) &&
      evaluated.fresh === today
    ) {
      refreshedToday += 1;
      let symbol = null;
      try {
        if (
          row.statusSymbol !== undefined &&
          row.statusSymbol !== null &&
          String(row.statusSymbol) !== ""
        ) {
          symbol = String(row.statusSymbol)[0];
        } else {
          symbol = freshnessTaskStatus(row.rawLine || "");
        }
      } catch (error) {
        symbol = null;
      }
      if (symbol !== "/" && symbol !== "*") {
        upkeepToday += 1;
      }
    }
    if (evaluated.state === "new") {
      freshNew += 1;
      due += 1;
    } else if (evaluated.state === "resurfaced") {
      resurfaced += 1;
      due += 1;
    } else if (evaluated.state === "rotten") {
      rotten += 1;
      due += 1;
    } else if (evaluated.state === "fresh") {
      fresh += 1;
    }
    if (Object.prototype.hasOwnProperty.call(byTier, evaluated.tier)) {
      byTier[evaluated.tier] += 1;
    }
  }

  const rawBudget =
    config && config.rottenDailyBudget !== undefined
      ? config.rottenDailyBudget
      : null;
  const budget =
    Number.isInteger(rawBudget) && rawBudget >= 1 ? rawBudget : null;
  const budgetMet =
    budget !== null && upkeepToday >= budget && freshNew === 0;
  const walk = Object.values(byTier).reduce((sum, count) => sum + count, 0);

  return {
    due,
    new: freshNew,
    resurfaced,
    rotten,
    fresh,
    returnedBy,
    preDue: byTier.pre,
    postDue: byTier.post,
    inReviewDue: byTier.in_review,
    refDue: byTier.ref,
    pendingDue: byTier.pending,
    nextDue: byTier.next,
    projectsDue: byTier.projects,
    recurringDue: byTier.recurring,
    gmailDue: byTier.gmail,
    byTier: { ...byTier },
    walk,
    decide,
    refreshedToday,
    upkeepToday,
    budget,
    budgetMet,
  };
}

const FRESHNESS_LINT_MESSAGES = {
  fresh_malformed: "fresh date is not a YYYY-MM-DD calendar date",
  fresh_future: "fresh date is in the future",
  fresh_duplicate: "more than one fresh field; the latest valid date wins",
  fresh_misplaced:
    "fresh/refresh/keeps/unblocked sits inside the Tasks suffix; the next stamp repairs it",
  refresh_invalid: "refresh is not an integer 1-365",
  keeps_invalid: "keeps is not an integer 1-999",
  keeps_duplicate: "more than one keeps field; the first valid count wins",
  unblocked_malformed: "unblocked date is not a YYYY-MM-DD calendar date",
  unblocked_duplicate: "more than one unblocked field; the latest valid date wins",
  task_refresh_invalid: "task_refresh is not an integer 1-365",
  freshness_stale_daily_budget_deprecated:
    "freshness.stale_daily_budget is deprecated; use freshness.rotten_daily_budget",
};

// Per-occurrence lints in row order: `{ code, path, line, message }`.
function freshnessCollectLints(rows, todayText, config, evaluatedRows) {
  const today = freshnessNormalizeDateText(todayText);
  const list = Array.isArray(rows) ? rows : [];
  const cached = Array.isArray(evaluatedRows) ? evaluatedRows : null;
  const out = [];
  for (let index = 0; index < list.length; index += 1) {
    const row = list[index];
    if (!row || typeof row !== "object") {
      continue;
    }
    const evaluated = freshnessResolvedEvaluation(
      row,
      today,
      config,
      cached ? cached[index] : null,
    );
    const codes = Array.isArray(evaluated.lints) ? evaluated.lints : [];
    for (const code of codes) {
      out.push({
        code,
        path: String(row.path || ""),
        line: row.line,
        message: FRESHNESS_LINT_MESSAGES[code] || code,
      });
    }
  }
  return out;
}

// Pure view-model for the status bar counter. `counts` is a
// `freshnessCounts` result; `mostOverdue` is the queue's largest
// `daysOverdue` (or null when nothing is due). The meter shows
// upkeep (`upkeepToday`); ROTTEN includes TICKLER, as on the chip.
// Mirrors `docs/freshness.md` §4 (freshness namespace v5).
function freshnessStatusView(counts, options = {}) {
  const tasksAvailable = options.tasksAvailable !== false;
  if (!tasksAvailable) {
    return {
      text: "⟳ –",
      tooltip: "Tasks unavailable",
      mode: "unavailable",
    };
  }
  const safe = counts || {};
  // Tier counts drive the surfaces so the shown numbers sum to
  // `walk`. Without a `byTier` histogram fall back to the legacy
  // state counts. The rotten number keeps folding TICKLER in.
  const tierCount = (key, legacy) => {
    if (safe.byTier && typeof safe.byTier === "object") {
      const value = safe.byTier[key];
      if (Number.isInteger(value) && value >= 0) {
        return value;
      }
    }
    return Number.isInteger(legacy) && legacy >= 0 ? legacy : 0;
  };
  const tierPre = tierCount("pre", safe.preDue);
  const tierGmail = tierCount("gmail", safe.gmailDue);
  const tierNew = tierCount("new", safe.new);
  const tierProjects = tierCount("projects", safe.projectsDue);
  const tierInReview = tierCount("in_review", safe.inReviewDue);
  const tierRef = tierCount("ref", safe.refDue);
  const tierPending = tierCount("pending", safe.pendingDue);
  const tierNext = tierCount("next", safe.nextDue);
  const tierRecurring = tierCount("recurring", safe.recurringDue);
  const tierTickler = tierCount("tickler", safe.resurfaced);
  const tierRotten = tierCount("rotten", safe.rotten);
  const tierPost = tierCount("post", safe.postDue);
  const rotten = tierTickler + tierRotten;
  const walk =
    Number.isInteger(safe.walk) && safe.walk >= 0
      ? safe.walk
      : tierPre +
        tierGmail +
        tierNew +
        tierProjects +
        tierInReview +
        tierRef +
        tierPending +
        tierNext +
        tierRecurring +
        tierTickler +
        tierRotten +
        tierPost;
  const upkeep =
    Number.isInteger(safe.upkeepToday) && safe.upkeepToday >= 0
      ? safe.upkeepToday
      : Number.isInteger(safe.refreshedToday) && safe.refreshedToday >= 0
        ? safe.refreshedToday
        : 0;
  const budget =
    Number.isInteger(safe.budget) && safe.budget >= 1 ? safe.budget : null;
  const meter = budget !== null ? upkeep + "/" + budget : String(upkeep);
  const text =
    "⟳ " +
    tierPre +
    " pre · " +
    tierGmail +
    " gmail · " +
    tierNew +
    " new · " +
    tierProjects +
    " projects · " +
    tierInReview +
    " review · " +
    tierRef +
    " ref · " +
    tierPending +
    " pending · " +
    tierNext +
    " next · " +
    tierRecurring +
    " recurring · " +
    rotten +
    " rotten · " +
    tierPost +
    " post · ✓ " +
    meter +
    " today";
  const mostOverdue =
    Number.isInteger(options.mostOverdue) && options.mostOverdue >= 0
      ? options.mostOverdue
      : null;
  const tooltip =
    "Walk " +
    walk +
    " · PRE " +
    tierPre +
    " · GMAIL " +
    tierGmail +
    " · NEW " +
    tierNew +
    " · PROJECTS " +
    tierProjects +
    " · REVIEW " +
    tierInReview +
    " · REF " +
    tierRef +
    " · PENDING " +
    tierPending +
    " · NEXT " +
    tierNext +
    " · RECURRING " +
    tierRecurring +
    " · TICKLER " +
    tierTickler +
    " · ROTTEN " +
    tierRotten +
    " · POST " +
    tierPost +
    (mostOverdue === null
      ? " · nothing due"
      : " · oldest " + mostOverdue + "d overdue") +
    " · ✓ " +
    meter +
    " today";
  // Mode precedence: `new` (NEW > 0), then `due` while any
  // commitment tier (PRE, GMAIL, NEW, PROJECTS, REVIEW, REF, PENDING, NEXT,
  // RECURRING, TICKLER) remains, then `budget` (met), then `clear`
  // (walk empty), else `due`. The raw `budgetMet` formula is
  // unchanged; outstanding PROJECTS commitments take precedence in
  // this mode.
  let mode = "due";
  if (tierNew > 0) {
    mode = "new";
  } else if (
    tierPre > 0 ||
    tierGmail > 0 ||
    tierProjects > 0 ||
    tierInReview > 0 ||
    tierRef > 0 ||
    tierPending > 0 ||
    tierNext > 0 ||
    tierRecurring > 0 ||
    tierTickler > 0
  ) {
    mode = "due";
  } else if (safe.budgetMet) {
    mode = "budget";
  } else if (walk === 0) {
    mode = "clear";
  } else {
    mode = "due";
  }
  return { text, tooltip, mode };
}
