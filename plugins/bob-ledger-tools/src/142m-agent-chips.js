// --- Agent chips: pure core -------------------------------------------------
// A display-only chip after an agent link (`[[agents/<YYYY>/<stem>|🤖 …]]`)
// and the inline glyph that stands in for the link's `🤖 ` alias prefix.
// The chip reads agent-note frontmatter (bob-cli `docs/agents.md`, v1) only
// through Obsidian's metadata cache: it runs no subprocess and never writes.
// Identity is shape plus a state word, never color alone. Every helper is
// synchronous and never throws. Queued, Needs you, Held, Checking, and a
// `· reason` render only from states and keys that only the dispatch loop
// writes, so a manual bind's chip never shows them. It can name the machine it
// was seen on (`142p`). Only a dispatch run's chip (`origin: dispatch`) is
// armed to open the view-only Agent Card (`142n`, `271l`). A change made to the
// task during the run adds a pencil or `1 change missed` (`142s`).

const AGENT_CHIP_SIDE = 1;
const AGENT_CHIP_CLASS = "bob-agent-chip";
const AGENT_CHIP_GATE_CLASS = "bob-agent-chips";
const AGENT_GLYPH_CLASS = "bob-agent-glyph";
const AGENT_GLYPH_ATTR = "data-bob-agent-glyph";
// Cheap per-line prefilter before the tokenizer runs.
const AGENT_CHIP_LINE_PREFILTER = /\[\[agents\//i;
// Agent notes live at `agents/<YYYY>/<stem>.md` (bob-cli `agents.folder`
// default). Only that shape is an agent link.
const AGENT_LINK_PATH_RE = /^agents\/(\d{4})\/([^\/]+)$/i;
// The last configured folder's `{ folder, prefilter, path }`; a session has one.
let agentLinkFolderMatchers = null;
// The robot emoji (optionally with VS16) that opens an agent link alias,
// followed by whitespace and a name.
const AGENT_LINK_ROBOT_RE = /^\u{1F916}️?(?=[ \t]+\S)/u;
const AGENT_CHIP_SUMMARY_MAX = 160;
// A running note stamped slightly in the future (clock skew between hosts)
// still reads as just started; anything further ahead hides the elapsed time.
const AGENT_CHIP_SKEW_MS = 5 * 60 * 1000;
// A dispatch run whose host last saw it alive within this window reads as
// Running; past it, as Checking (the bridge cannot confirm it right now). The
// bridge writes a sighting on its own only every ten minutes, so the window
// leaves room for a late one.
const AGENT_CHIP_CHECKING_AFTER_MS = 25 * 60 * 1000;
// Chip text holds at most this many words, not counting the shape, the pencil,
// or the `·` separators; a reason gets what the state word leaves and ends in
// `…`.
const AGENT_CHIP_MAX_WORDS = 6;
const AGENT_CHIP_REASON_MAX = 32;
const AGENT_CHIP_PROGRESS_MAX = 40;
// Sparse dispatch gate pointer (bob-cli sparse `gate_id`, epic 5): the opaque
// SASE notification ID for a `needs_you` run, or "" when absent/unreadable.
// Never a URL, path, option payload, or credential.
const AGENT_GATE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function agentGateIdString(value) {
  try {
    // Only a real string counts: the sparse key holds the opaque SASE
    // notification ID, never a coerced number or any other shape.
    if (typeof value !== "string") return "";
    const text = value.trim();
    if (!text) return "";
    return AGENT_GATE_ID_RE.test(text) ? text : "";
  } catch (error) {
    return "";
  }
}

// State → shape, word, and tone. `tone` only tints; the shape and the word
// always carry the state. `claimed`, `queued`, `held`, `needs_you`, and
// `dropped` have only the dispatch writer; `accepted` has none yet.
const AGENT_CHIP_STATES = Object.freeze({
  claimed: Object.freeze({ shape: "◌", word: "Queued", tone: "pending" }),
  queued: Object.freeze({ shape: "◌", word: "Queued", tone: "pending" }),
  held: Object.freeze({ shape: "◌", word: "Held", tone: "pending" }),
  running: Object.freeze({ shape: "●", word: "running", tone: "live" }),
  needs_you: Object.freeze({ shape: "?", word: "Needs you", tone: "asks" }),
  review: Object.freeze({ shape: "✓", word: "review", tone: "review" }),
  review_thin: Object.freeze({ shape: "✓", word: "review", tone: "thin" }),
  declined: Object.freeze({ shape: "⊘", word: "declined", tone: "settled" }),
  failed: Object.freeze({ shape: "✕", word: "failed", tone: "failed" }),
  unknown: Object.freeze({ shape: "?", word: "unknown", tone: "settled" }),
  accepted: Object.freeze({ shape: "✓", word: "accepted", tone: "settled" }),
  dropped: Object.freeze({ shape: "⊘", word: "dropped", tone: "settled" }),
});

// A dispatch `reason` joins the chip text for these states, as
// `<Word> · <reason>`; every state keeps the full reason in its tooltip.
const AGENT_CHIP_REASON_STATES = Object.freeze(["held", "failed", "declined", "dropped"]);
// Checking borrows the pending shape: the run may be alive, but no host has
// confirmed it within AGENT_CHIP_CHECKING_AFTER_MS.
const AGENT_CHIP_CHECKING = Object.freeze({ shape: "◌", word: "Checking", tone: "checking" });

const AGENT_CHIP_NEUTRAL_SHAPE = "⋯";
const AGENT_CHIP_NEUTRAL_REASONS = Object.freeze({
  missing: "Agent note not found",
  unindexed: "Agent note not indexed yet",
  damaged: "Agent note is missing its status keys",
  unrecognized: "Agent note has an unrecognized state",
});

// The prefilter and path pattern for one agents folder. Without a folder (or
// with the default one) these are the constants the chips use.
function agentLinkMatchersFor(folder) {
  const root = typeof folder === "string" ? folder.replace(/\/+$/, "") : "";
  if (!root || root === "agents") {
    return { prefilter: AGENT_CHIP_LINE_PREFILTER, path: AGENT_LINK_PATH_RE };
  }
  if (!agentLinkFolderMatchers || agentLinkFolderMatchers.folder !== root) {
    const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    agentLinkFolderMatchers = {
      folder: root,
      prefilter: new RegExp("\\[\\[" + escaped + "\\/", "i"),
      path: new RegExp("^" + escaped + "\\/(\\d{4})\\/([^\\/]+)$", "i"),
    };
  }
  return agentLinkFolderMatchers;
}

// Wikilinks into the agents folder, in source order. Inline code is masked
// first so offsets stay aligned, and embeds (`![[…]]`) are skipped. Each
// token carries the link span, its stem, and the line-relative range of a
// leading robot emoji in the alias (null without one). `folder` is the
// configured `agents.folder`; without it the default `agents` applies.
function agentLinkTokens(lineText, folder) {
  try {
    const text = String(lineText || "");
    const matchers = agentLinkMatchersFor(folder);
    if (!matchers.prefilter.test(text)) return Object.freeze([]);
    const visible = typeof blockMarkMaskInlineCode === "function"
      ? blockMarkMaskInlineCode(text)
      : text;
    const tokens = [];
    const matcher = /\[\[([^\[\]|#^\r\n]+)((?:[#^][^\[\]|\r\n]*)?)(?:\|([^\[\]\r\n]*))?\]\]/g;
    let match = matcher.exec(visible);
    while (match !== null) {
      try {
        const start = match.index;
        const end = start + match[0].length;
        if (start > 0 && text[start - 1] === "!") {
          match = matcher.exec(visible);
          continue;
        }
        let pathPart = String(match[1] || "").trim();
        if (/\.md$/i.test(pathPart)) pathPart = pathPart.slice(0, -3);
        const shape = matchers.path.exec(pathPart);
        if (shape) {
          let glyph = null;
          if (match[3] !== undefined) {
            const aliasStart = start + 2 + match[1].length + String(match[2] || "").length + 1;
            const alias = text.slice(aliasStart, end - 2);
            const robot = AGENT_LINK_ROBOT_RE.exec(alias);
            if (robot) glyph = Object.freeze({ from: aliasStart, to: aliasStart + robot[0].length });
          }
          tokens.push(Object.freeze({ start, end, pathPart, stem: shape[2], glyph }));
        }
      } catch (error) {
        // One bad token never breaks the scan.
      }
      match = matcher.exec(visible);
    }
    return Object.freeze(tokens);
  } catch (error) {
    return Object.freeze([]);
  }
}

// The checkbox character of a list item, or null when it has none.
function agentChipLineStatus(lineText) {
  try {
    if (typeof freshnessTaskStatus === "function") return freshnessTaskStatus(String(lineText || ""));
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]/.exec(String(lineText || ""));
    return match ? match[1] : null;
  } catch (error) {
    return null;
  }
}

// True when the line is a checkbox item closed as done (`x`) or cancelled
// (`-`). An agent link on a closed task fades with its owner: no chip, except
// `◌ stopping` on a cancelled one (`142r`).
function agentChipLineClosed(lineText) {
  const status = agentChipLineStatus(lineText);
  return status === "x" || status === "X" || status === "-";
}

function agentChipLineCanceled(lineText) {
  return agentChipLineStatus(lineText) === "-";
}

function agentChipString(value) {
  try {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
    return "";
  } catch (error) {
    return "";
  }
}

function agentChipCount(value) {
  try {
    const number = typeof value === "number"
      ? value
      : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    return Number.isInteger(number) && number >= 0 ? number : null;
  } catch (error) {
    return null;
  }
}

// Frontmatter → facts. `agent`, `run`, `state`, and `evidence` must parse,
// matching bob-cli's own damaged-note rule; anything less is `damaged`, which
// renders the neutral chip rather than a guess. `host` is the observed machine
// and `dispatch_host` the assigned one (`142p`). The dispatch keys are
// sparse: a missing or unreadable one is unknown (empty, or null for a
// count), never damage. Never throws.
function agentNoteFactsFromFrontmatter(frontmatter) {
  try {
    if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) return null;
    const agent = agentChipString(frontmatter.agent);
    const run = agentChipString(frontmatter.run);
    const state = agentChipString(frontmatter.state).toLowerCase();
    const evidence = agentChipCount(frontmatter.evidence);
    const damaged = !agent || !run || !state || evidence === null;
    return Object.freeze({
      damaged,
      agent,
      run,
      state,
      stateSince: agentChipString(frontmatter.state_since),
      evidence: evidence === null ? 0 : evidence,
      outcome: agentChipString(frontmatter.outcome),
      summary: agentChipString(frontmatter.summary),
      host: agentChipString(frontmatter.host),
      dispatchHost: agentChipString(frontmatter.dispatch_host),
      origin: agentChipString(frontmatter.origin).toLowerCase(),
      next: typeof agentsDashParseNext === "function" ? agentsDashParseNext(frontmatter) : Object.freeze([]),
      request: agentChipString(frontmatter.request),
      bead: agentChipString(frontmatter.bead),
      reason: agentChipString(frontmatter.reason).replace(/\s+/g, " "),
      observedAt: agentChipString(frontmatter.observed_at),
      progress: agentChipString(frontmatter.progress).replace(/\s+/g, " "),
      reportArtifact: agentChipString(frontmatter.report_artifact),
      gateId: agentGateIdString(frontmatter.gate_id),
      hostOutcome: agentChipString(frontmatter.host_outcome).toLowerCase(),
      hostCommits: agentChipCount(frontmatter.host_commits),
      hostArtifacts: agentChipCount(frontmatter.host_artifacts),
      // Redo stamps this on a returned run without changing its state, so a
      // nonempty value means Bryan already answered it.
      changeRequest: agentChipString(frontmatter.change_request),
      taskChanges: agentTaskChangesFromFrontmatter(frontmatter),
      // A person filed the run in its task's Agent Log, and the owner has
      // confirmed that nothing of it is left.
      loggedAt: agentChipString(frontmatter.logged_at),
      loggedState: agentChipString(frontmatter.logged_state).toLowerCase(),
      logSettledAt: agentChipString(frontmatter.log_settled_at),
    });
  } catch (error) {
    return null;
  }
}

// Milliseconds since `since` (RFC 3339), with small clock skew read as 0.
// Null when the instant is unparseable or further ahead than clock skew.
function agentChipAgeMs(since, now) {
  try {
    const text = agentChipString(since);
    if (!text) return null;
    const then = Date.parse(text);
    if (!Number.isFinite(then)) return null;
    const stamp = now instanceof Date ? now.getTime() : Number.isFinite(now) ? Number(now) : Date.now();
    if (!Number.isFinite(stamp)) return null;
    const ms = stamp - then;
    if (ms >= 0) return ms;
    return -ms > AGENT_CHIP_SKEW_MS ? null : 0;
  } catch (error) {
    return null;
  }
}

// Elapsed time since `since` (RFC 3339) as `<1m`, `12m`, `2h 5m`, or `3d 4h`.
// Empty when the instant is unparseable or further ahead than clock skew.
function agentChipElapsed(since, now) {
  try {
    const ms = agentChipAgeMs(since, now);
    if (ms === null) return "";
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return "<1m";
    if (minutes < 60) return String(minutes) + "m";
    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
      const rest = minutes % 60;
      return String(hours) + "h" + (rest ? " " + String(rest) + "m" : "");
    }
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    return String(days) + "d" + (restHours ? " " + String(restHours) + "h" : "");
  } catch (error) {
    return "";
  }
}

function agentChipTrim(text, max) {
  try {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    if (value.length <= max) return value;
    return value.slice(0, Math.max(0, max - 1)).trimEnd() + "…";
  } catch (error) {
    return "";
  }
}

// A dispatch reason for chip text: at most `words` whole words and
// AGENT_CHIP_REASON_MAX characters, cut with `…` (a lone over-long word is
// cut mid-word). The tooltip keeps the reason whole.
function agentChipReasonText(reason, words) {
  try {
    const value = String(reason || "").replace(/\s+/g, " ").trim();
    if (!value || !(words > 0)) return "";
    const parts = value.split(" ");
    if (parts.length <= words && value.length <= AGENT_CHIP_REASON_MAX) return value;
    let kept = "";
    for (const part of parts.slice(0, words)) {
      const next = kept ? kept + " " + part : part;
      if (next.length + 1 > AGENT_CHIP_REASON_MAX) break;
      kept = next;
    }
    return kept ? kept + "…" : agentChipTrim(parts[0], AGENT_CHIP_REASON_MAX);
  } catch (error) {
    return "";
  }
}

// Words in chip text, not counting the shape, the pencil, or the `·`
// separators.
function agentChipWordCount(text) {
  try {
    const parts = String(text || "").trim().split(/\s+/)
      .filter((part) => part && part !== "·" && part !== AGENT_CHANGES_PENCIL);
    return Math.max(0, parts.length - 1);
  } catch (error) {
    return 0;
  }
}

function agentChipTitleWord(word) {
  const value = String(word || "");
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

// Compact live progress for a fresh Running chip: at most `maxWords` non-`·`
// words and AGENT_CHIP_PROGRESS_MAX characters, cut cleanly with `…`.
function agentChipProgressText(progress, maxWords) {
  try {
    const value = String(progress || "").replace(/\s+/g, " ").trim();
    if (!value || !(maxWords > 0)) return "";
    const tokens = value.split(" ");
    const wordTokens = tokens.filter((part) => part !== "·");
    if (wordTokens.length <= maxWords && value.length <= AGENT_CHIP_PROGRESS_MAX) return value;
    const kept = [];
    let words = 0;
    let firstWord = "";
    for (const token of tokens) {
      if (token !== "·") {
        if (!firstWord) firstWord = token;
        if (words + 1 > maxWords) break;
      }
      const next = kept.length ? kept.join(" ") + " " + token : token;
      if (next.length + 1 > AGENT_CHIP_PROGRESS_MAX) break;
      kept.push(token);
      if (token !== "·") words += 1;
    }
    while (kept.length && kept[kept.length - 1] === "·") kept.pop();
    return kept.length ? kept.join(" ") + "…" : agentChipTrim(firstWord || value, AGENT_CHIP_PROGRESS_MAX);
  } catch (error) {
    return "";
  }
}

// An elapsed time in at most `words` words. A pencil's `not sent` can leave
// room for the larger unit only (`2h 5m` → `2h`), which still rounds down.
function agentChipElapsedText(elapsed, words) {
  const units = String(elapsed || "").split(" ");
  return units.length <= words ? units.join(" ") : units[0];
}

// `seen 1h 5m ago` in at most `words` words: the smaller unit goes first, then
// `seen`.
function agentChipSeenText(seen, words) {
  if (!seen) return "";
  const text = "seen " + agentChipElapsedText(seen, words - 2) + " ago";
  return text.split(" ").length <= words ? text : text.slice("seen ".length);
}

// A running dispatch note with `observed_at`: Running (or compact progress)
// while the host saw it within AGENT_CHIP_CHECKING_AFTER_MS, else Checking
// with the time since it was last seen. An unreadable or far-future
// `observed_at` proves nothing, so it reads as Checking without a time.
// `maxWords` is what a pencil leaves of the chip's word limit.
function agentChipRunningDispatch(facts, now, maxWords = AGENT_CHIP_MAX_WORDS) {
  const elapsed = agentChipElapsed(facts.stateSince, now);
  const seenMs = agentChipAgeMs(facts.observedAt, now);
  const seen = seenMs === null ? "" : agentChipElapsed(facts.observedAt, now);
  const progress = facts.progress || "";
  if (seenMs !== null && seenMs <= AGENT_CHIP_CHECKING_AFTER_MS) {
    const spec = AGENT_CHIP_STATES.running;
    const shown = progress ? agentChipProgressText(progress, maxWords) : "";
    return {
      shape: spec.shape,
      tone: spec.tone,
      text: shown ? spec.shape + " " + shown : spec.shape + " Running" + (elapsed ? " · " + elapsed : ""),
      headline: "Running" + (elapsed ? " for " + elapsed : ""),
      detail: [progress, "seen " + seen + " ago"].filter(Boolean).join(" · "),
      checking: false,
    };
  }
  return {
    shape: AGENT_CHIP_CHECKING.shape,
    tone: AGENT_CHIP_CHECKING.tone,
    text: AGENT_CHIP_CHECKING.shape + " " + AGENT_CHIP_CHECKING.word +
      (seen ? " · " + agentChipSeenText(seen, maxWords - 1) : ""),
    headline: AGENT_CHIP_CHECKING.word,
    detail: progress
      ? [
        elapsed ? "running for " + elapsed : "",
        progress,
        seen ? "last seen running " + seen + " ago" : "last seen time unreadable",
      ].filter(Boolean).join(" · ")
      : seen ? "last seen running " + seen + " ago" : "last seen time unreadable",
    checking: true,
  };
}

// How each state word joins the assigned machine's name; every other state
// uses ` · `.
const AGENT_CHIP_MACHINE_JOINS = Object.freeze({
  claimed: " for ",
  queued: " for ",
  running: " on ",
  checking: " ",
});

// The chip wording of a run with an assigned machine (`facts.machine`): the
// name follows the state word, so a clipped chip still shows it. Live progress
// replaces the state word, and the live dot then sits right before the name.
// Returns `{ parts: [lead, name, tail], headline }`; the parts join into the
// chip text and only the name takes the machine's hue. `missed` replaces a
// returned run's tail, and `maxWords` is what a pencil leaves of the limit.
function agentChipMachineWording(facts, spec, checking, now, missed = "", maxWords = AGENT_CHIP_MAX_WORDS) {
  const name = facts.machine.name;
  const running = facts.state === "running";
  const word = checking ? AGENT_CHIP_CHECKING.word : agentChipTitleWord(spec.word);
  const joins = AGENT_CHIP_MACHINE_JOINS;
  const key = checking ? "checking" : facts.state;
  const phrase = word + (Object.prototype.hasOwnProperty.call(joins, key) ? joins[key] : " · ");
  const shape = checking ? AGENT_CHIP_CHECKING.shape : spec.shape;
  let lead = shape + " " + phrase;
  let tail = "";
  let headline = phrase + name;
  const room = maxWords - agentChipWordCount(lead + name);
  if (checking) {
    tail = agentChipSeenText(agentChipElapsed(facts.observedAt, now), room);
  } else if (running) {
    const elapsed = agentChipElapsed(facts.stateSince, now);
    if (elapsed) headline += " for " + elapsed;
    const shown = facts.observedAt ? agentChipProgressText(facts.progress, maxWords - 1) : "";
    if (shown) lead = shape + " ";
    tail = shown || agentChipElapsedText(elapsed, room);
  } else if (missed) {
    tail = missed;
  } else if (facts.state === "review_thin") {
    tail = "no evidence";
  } else if (facts.state === "review") {
    tail = facts.evidence > 0 ? String(facts.evidence) : "";
  } else if (AGENT_CHIP_REASON_STATES.indexOf(facts.state) !== -1) {
    tail = agentChipReasonText(facts.reason, room);
  }
  return { parts: Object.freeze([lead, name, tail ? " · " + tail : ""]), headline };
}

function agentChipNeutralModel(reason, detail, name) {
  try {
    const why = AGENT_CHIP_NEUTRAL_REASONS[reason] || AGENT_CHIP_NEUTRAL_REASONS.missing;
    const extra = detail ? ": " + agentChipTrim(detail, 40) : "";
    const who = name ? String(name) + " · " : "";
    const text = AGENT_CHIP_NEUTRAL_SHAPE + " no status";
    const tooltip = who + "no status · " + why + extra;
    return Object.freeze({
      text,
      tooltip,
      state: "",
      tone: "neutral",
      neutral: reason || "missing",
      card: false,
      key: ["neutral", reason, text, tooltip].join("\u0000"),
    });
  } catch (error) {
    return null;
  }
}

// One chip model from facts (or null facts) and a clock. `name` labels the
// tooltip when the note cannot (missing or damaged notes). Never throws;
// returns null only on an internal failure.
function agentChipModel(facts, now, name) {
  try {
    const label = facts && facts.agent ? facts.agent : String(name || "");
    if (!facts) return agentChipNeutralModel("missing", "", label);
    if (facts.unindexed) return agentChipNeutralModel("unindexed", "", label);
    if (facts.damaged) return agentChipNeutralModel("damaged", "", label);
    const spec = Object.prototype.hasOwnProperty.call(AGENT_CHIP_STATES, facts.state)
      ? AGENT_CHIP_STATES[facts.state]
      : null;
    if (!spec) return agentChipNeutralModel("unrecognized", facts.state, label);
    let text = spec.shape + " " + spec.word;
    let detail = "";
    let headline = spec.word;
    let tone = spec.tone;
    let checking = false;
    const reason = typeof facts.reason === "string" ? facts.reason.trim() : "";
    const changes = agentTaskChangesKind(facts);
    const mark = agentTaskChangesMark(changes);
    const maxWords = AGENT_CHIP_MAX_WORDS - (mark ? mark.words : 0);
    // Only a Review chip has room to say it; Failed and Declined give their
    // reason there, so their tooltip and the Agent Card say it instead.
    const missed = changes === "missed" && (tone === "review" || tone === "thin")
      ? agentTaskChangesMissedText(facts)
      : "";
    if (facts.state === "running" && facts.observedAt) {
      const live = agentChipRunningDispatch(facts, now, maxWords);
      text = live.text;
      headline = live.headline;
      detail = live.detail;
      tone = live.tone;
      checking = live.checking;
    } else if (facts.state === "running") {
      const elapsed = agentChipElapsed(facts.stateSince, now);
      if (elapsed) {
        text = spec.shape + " " + elapsed;
        headline = spec.word + " for " + elapsed;
      }
    } else if (facts.state === "review") {
      if (facts.evidence > 0) {
        text = spec.shape + " review · " + String(facts.evidence);
        detail = String(facts.evidence) + (facts.evidence === 1 ? " evidence item" : " evidence items");
      }
    } else if (facts.state === "review_thin") {
      text = spec.shape + " review · no evidence";
      detail = "no evidence";
    }
    if (reason && AGENT_CHIP_REASON_STATES.indexOf(facts.state) !== -1) {
      const word = agentChipTitleWord(spec.word);
      const room = maxWords - agentChipWordCount(spec.shape + " " + word);
      const shown = agentChipReasonText(reason, room);
      text = spec.shape + " " + word + (shown ? " · " + shown : "");
      headline = word;
    }
    if (missed) {
      headline = agentChipTitleWord(spec.word);
      text = spec.shape + " " + headline + " · " + missed;
      tone = "thin";
    }
    const machine = facts.machine || null;
    let textParts = null;
    if (machine) {
      const named = agentChipMachineWording(facts, spec, checking, now, missed, maxWords);
      textParts = named.parts;
      text = textParts.join("");
      headline = named.headline;
    }
    if (mark) text += " " + mark.text;
    const parts = [];
    if (label) parts.push(label);
    parts.push(headline);
    if (reason) parts.push(reason);
    if (facts.progress && !(facts.state === "running" && facts.observedAt)) parts.push(facts.progress);
    if (detail) parts.push(detail);
    if (changes) parts.push(agentTaskChangesTooltip(facts, changes));
    if (machine && machine.kind === "unknown") parts.push(machine.name + " is not a configured machine");
    const summary = agentChipTrim(facts.summary, AGENT_CHIP_SUMMARY_MAX);
    if (summary && facts.state !== "running") parts.push(summary);
    const tooltip = parts.join(" · ");
    return Object.freeze({
      text,
      tooltip,
      state: facts.state,
      tone,
      neutral: "",
      checking,
      // A dispatch run's chip opens the Agent Card (`271l`); a manual
      // bind's chip stays a plain label.
      card: facts.origin === "dispatch",
      key: [facts.state, text, tooltip].concat(machine ? [machine.color || machine.kind] : []).join("\u0000"),
      ...(machine ? { machine, textParts } : {}),
      ...(changes ? { changes } : {}),
      ...(mark ? { mark } : {}),
    });
  } catch (error) {
    return null;
  }
}

// Paint chip text, with a named machine in its own hue and a pencil in the ink
// of what it says. The host remembers what it shows, so an unchanged repaint
// touches no DOM.
function paintAgentChipText(host, model) {
  const text = String(model.text);
  const doc = host.ownerDocument || (typeof document !== "undefined" ? document : null);
  const canSplit = Boolean(doc) && typeof doc.createTextNode === "function" && typeof host.appendChild === "function";
  const parts = canSplit && model.machine && Array.isArray(model.textParts) ? model.textParts : null;
  const mark = canSplit && model.mark ? model.mark : null;
  const tint = (parts ? String(model.machine.color || model.machine.kind) : "") + (mark ? " " + mark.kind : "");
  if (host.textContent === text && String(host.bobAgentChipTint || "") === tint) return;
  host.bobAgentChipTint = tint;
  if (!parts && !mark) {
    host.textContent = text;
    return;
  }
  host.textContent = "";
  if (parts) {
    host.appendChild(doc.createTextNode(parts[0]));
    host.appendChild(agentMachineEl(doc, model.machine, parts[1]));
    if (parts[2]) host.appendChild(doc.createTextNode(parts[2]));
  } else {
    host.appendChild(doc.createTextNode(text.slice(0, -mark.text.length - 1)));
  }
  if (!mark) return;
  host.appendChild(doc.createTextNode(" "));
  host.appendChild(agentTaskChangesMarkEl(doc, mark));
}

function buildAgentChipElement(doc, model) {
  try {
    if (!doc || typeof doc.createElement !== "function" || !model || !model.text) return null;
    const host = doc.createElement("span");
    host.setAttribute("class", AGENT_CHIP_CLASS);
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", String(model.tooltip || model.text));
    host.setAttribute("data-tooltip-position", "top");
    host.setAttribute("data-bob-agent-state", String(model.state || "none"));
    host.setAttribute("data-bob-agent-tone", String(model.tone || "neutral"));
    paintAgentChipText(host, model);
    return host;
  } catch (error) {
    return null;
  }
}

// Repaint an existing chip host in place (Reading view reuses hosts).
function paintAgentChipElement(host, model) {
  try {
    if (!host || !model || typeof host.setAttribute !== "function") return false;
    host.setAttribute("aria-label", String(model.tooltip || model.text));
    host.setAttribute("data-bob-agent-state", String(model.state || "none"));
    host.setAttribute("data-bob-agent-tone", String(model.tone || "neutral"));
    paintAgentChipText(host, model);
    return true;
  } catch (error) {
    return false;
  }
}

let AgentChipWidget = null;
if (typeof WidgetType === "function") {
  AgentChipWidget = class extends WidgetType {
    // `open(view, dom, event)` opens the Agent Card; only a dispatch chip
    // (`model.card`) is armed with it.
    constructor(model, open) {
      super();
      this.model = model && typeof model === "object" ? { ...model } : {};
      this.key = String(this.model.key || this.model.text || "");
      this.open = typeof open === "function" ? open : null;
    }

    eq(other) {
      return Boolean(
        other && other instanceof AgentChipWidget && other.key === this.key &&
        Boolean(other.model.card && other.open) === Boolean(this.model.card && this.open),
      );
    }

    toDOM(view) {
      const doc = typeof document !== "undefined" ? document : null;
      const dom = buildAgentChipElement(doc, this.model);
      if (dom && this.model.card && this.open && typeof armAgentChipCard === "function") {
        const open = this.open;
        armAgentChipCard(dom, (event) => open(view, dom, event));
      }
      if (dom) return dom;
      try {
        return doc && typeof doc.createElement === "function" ? doc.createElement("span") : null;
      } catch (error) {
        return null;
      }
    }
  };
}
