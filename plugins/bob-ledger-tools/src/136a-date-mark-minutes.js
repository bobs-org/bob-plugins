// --- Task date marks: minutes (pure) ----------------------------------------
// Owned by bob-cli `docs/date-marks.md` §Minutes. A `created`, `completion`,
// or `cancelled` mark can carry the minute of its valid companion
// (`created_at`, or `closed_at`). Validity is never decided here: every
// helper defers to the one resolver, `taskInstants` in
// `081-task-instants.js`. Pure helpers only: the strict `HH:MM` time check,
// the lead-time text, and the companion locator. Every helper is
// synchronous and never throws; bad input yields null or `[]`.

// The date fields that can carry a minute, and the companion key each one
// pairs with. `scheduled` never gets a minute.
const DATE_MARK_MINUTE_FIELDS = Object.freeze(["created", "completion", "cancelled"]);

// The lead-time grammar `dateMarkLeadText` emits: `Nm`, `Nh`, `Nh Mm`,
// `Nd`, or `Nd Hh`. Model options are checked against it, so a lead can
// never smuggle `::` or a second line into a tooltip.
const DATE_MARK_LEAD_PATTERN = /^(?:\d+m|\d+h(?: \d+m)?|\d+d(?: \d+h)?)$/;

// The cheap companion pre-check: a line or text without it never reaches
// the resolver.
const DATE_MARK_INSTANT_GATE = /_at\s*::/i;

// How often the companion locator ran the resolver. Tests read it through
// `dateMarkInstantResolverCalls()` to prove the pre-check holds.
const dateMarkInstantCounters = { resolverCalls: 0 };

function dateMarkInstantResolverCalls() {
  return dateMarkInstantCounters.resolverCalls;
}

// A strict zero-padded 24-hour `HH:MM`, or null.
function dateMarkStrictTime(value) {
  try {
    if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      return null;
    }
    return value;
  } catch (error) {
    return null;
  }
}

// A lead-time string in `dateMarkLeadText` grammar, or null.
function dateMarkStrictLead(value) {
  try {
    if (typeof value !== "string" || !DATE_MARK_LEAD_PATTERN.test(value)) {
      return null;
    }
    return value;
  } catch (error) {
    return null;
  }
}

// Whole minutes since the epoch for a strict `YYYY-MM-DDTHH:MM`, read as
// UTC so a daylight-saving change never shifts a difference: the lead is
// naive wall-clock time. Null for anything else.
function dateMarkMinuteOrdinal(minute) {
  try {
    const value =
      typeof taskInstantsParseMinute === "function"
        ? taskInstantsParseMinute(minute)
        : null;
    if (value === null) {
      return null;
    }
    const ms = Date.UTC(
      Number(value.slice(0, 4)),
      Number(value.slice(5, 7)) - 1,
      Number(value.slice(8, 10)),
      Number(value.slice(11, 13)),
      Number(value.slice(14, 16)),
    );
    return Number.isFinite(ms) ? Math.round(ms / 60000) : null;
  } catch (error) {
    return null;
  }
}

// The lead time from `createdMinute` to `closedMinute` (both strict
// `YYYY-MM-DDTHH:MM`): `Nm` below 60 minutes, `Nh` or `Nh Mm` below 24
// hours, and `Nd` or `Nd Hh` from 24 hours on (smaller units dropped).
// Null when either minute is missing or the close is before the creation.
function dateMarkLeadText(createdMinute, closedMinute) {
  try {
    const created = dateMarkMinuteOrdinal(createdMinute);
    const closed = dateMarkMinuteOrdinal(closedMinute);
    if (created === null || closed === null || closed < created) {
      return null;
    }
    const minutes = closed - created;
    if (minutes < 60) {
      return minutes + "m";
    }
    if (minutes < 1440) {
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return rest === 0 ? hours + "h" : hours + "h " + rest + "m";
    }
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    return hours === 0 ? days + "d" : days + "d " + hours + "h";
  } catch (error) {
    return null;
  }
}

// The time and lead `dateMarkModel` applies for `field`, from its
// `options`: `{ time, lead }`, each null when absent or non-canonical. A
// time applies only to `created`, `completion`, and `cancelled`; a lead
// only to a `completion` or `cancelled` that carries a time, or to a
// requirement mark (`subject: "req"`, a `created` with a time).
function dateMarkMinuteOptions(field, options) {
  try {
    if (!options || typeof options !== "object") {
      return { time: null, lead: null };
    }
    if (!DATE_MARK_MINUTE_FIELDS.includes(field)) {
      return { time: null, lead: null };
    }
    const time = dateMarkStrictTime(options.time);
    if (time === null) {
      return { time: null, lead: null };
    }
    const lead =
      field === "created" && options.subject !== "req"
        ? null
        : dateMarkStrictLead(options.lead);
    return { time, lead };
  } catch (error) {
    return { time: null, lead: null };
  }
}

// The valid companions on one line, in line order: a frozen array of
// frozen `{ key, partner, minute, time, fieldStart, fieldEnd }`. `partner`
// is `created` for `created_at`, and `completion` or `cancelled` for
// `closed_at` (by the close status). The span runs from the opening
// bracket through its matching closer, located on the code-masked line by
// the resolver's own field grammar. Returns `[]` unless the line matches
// `/_at\s*::/i`, so other lines never run the resolver. Never throws.
function dateMarkInstantSources(lineText) {
  try {
    if (typeof lineText !== "string" || !DATE_MARK_INSTANT_GATE.test(lineText)) {
      return Object.freeze([]);
    }
    if (typeof taskInstants !== "function") {
      return Object.freeze([]);
    }
    dateMarkInstantCounters.resolverCalls += 1;
    const resolved = taskInstants(lineText);
    if (!resolved) {
      return Object.freeze([]);
    }
    const wanted = [];
    if (resolved.created && resolved.created.minute) {
      wanted.push({
        key: TASK_INSTANTS_CREATED_AT_KEY,
        partner: "created",
        minute: resolved.created.minute,
      });
    }
    if (resolved.closed && resolved.closed.minute) {
      wanted.push({
        key: TASK_INSTANTS_CLOSED_AT_KEY,
        partner: resolved.closed.status === "done" ? "completion" : "cancelled",
        minute: resolved.closed.minute,
      });
    }
    if (wanted.length === 0) {
      return Object.freeze([]);
    }
    const masked = taskInstantsMaskInlineCode(lineText);
    const out = [];
    for (const entry of wanted) {
      try {
        const field = taskInstantsCanonicalField(masked, entry.key);
        if (!field || typeof field.end !== "number" || field.end <= field.start) {
          continue;
        }
        out.push(
          Object.freeze({
            key: entry.key,
            partner: entry.partner,
            minute: entry.minute,
            time: entry.minute.slice(11, 16),
            fieldStart: field.start,
            fieldEnd: field.end,
          }),
        );
      } catch (error) {
        continue;
      }
    }
    out.sort((a, b) => a.fieldStart - b.fieldStart);
    return Object.freeze(out);
  } catch (error) {
    return Object.freeze([]);
  }
}

// The model options for one partner field given the line's companions:
// `{ time, lead }` for a field whose companion is listed (the lead only
// on a close whose line also has a valid created minute), else null.
// `companions` is `dateMarkInstantSources` output. Never throws.
function dateMarkInstantOptions(field, date, companions) {
  try {
    const list = Array.isArray(companions) ? companions : [];
    let own = null;
    let created = null;
    for (const companion of list) {
      if (companion.partner === field && companion.minute.slice(0, 10) === date) {
        own = companion;
      }
      if (companion.key === TASK_INSTANTS_CREATED_AT_KEY) {
        created = companion;
      }
    }
    if (own === null) {
      return null;
    }
    const lead =
      field !== "created" && created !== null
        ? dateMarkLeadText(created.minute, own.minute)
        : null;
    return Object.freeze({ time: own.time, lead });
  } catch (error) {
    return null;
  }
}
