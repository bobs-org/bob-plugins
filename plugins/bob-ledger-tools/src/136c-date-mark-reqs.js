// --- Task date marks: requirement birth minutes (pure) -----------------------
// Owned by bob-cli `docs/date-marks.md` §Requirement marks. A req's valid
// trailing `[created_at:: YYYY-MM-DDTHH:MM]` renders as an exact sibling of
// the task's own `+` mark: the `created` mark, verb `Added`,
// `data-subject="req"`. Validity is never decided here: the req-instants twin
// (`081a-req-instants-twin.js`) judges the line, and the field renders only
// when that judgement agrees with the req forest row (`createdAt`), so a
// checkbox outside any task block, in a fence, or in a quote never marks.
// Every helper is synchronous and never throws; bad input yields null.

// The valid req field on one source line whose forest row is `row`:
// `{ minute, fieldStart, fieldEnd }` (UTF-16 offsets into `lineText`), or
// null unless the line is req-shaped with a valid field whose minute equals
// `row.createdAt`. Lines without the cheap `created_at::` pre-check never
// reach the resolver.
function dateMarkReqSource(lineText, row) {
  try {
    if (!row || reqInstantsParseMinute(row.createdAt) === null) {
      return null;
    }
    if (typeof lineText !== "string" || !REQ_INSTANTS_PRECHECK_RE.test(lineText)) {
      return null;
    }
    const body = reqInstantsSplitEol(lineText).body;
    const rest = reqInstantsHeadRest(body);
    if (rest === null) {
      return null;
    }
    const judged = reqInstantsJudge(rest, true);
    if (!judged.found || judged.found.minute !== row.createdAt) {
      return null;
    }
    // The rest is always a suffix of the line.
    const offset = body.length - rest.length;
    return Object.freeze({
      minute: judged.found.minute,
      fieldStart: offset + judged.found.start,
      fieldEnd: offset + judged.found.end,
    });
  } catch (error) {
    return null;
  }
}

// The date-mark provider's `extraDirtyLines` hook (`265b-…`): every visible
// line whose own text carries a field that could render a req mark (the
// cheap pre-check, then `reqBirth`, which rejects task lines). A req mark's
// plan reads its forest row (req-ness, `createdAt`, the owner's minute), so
// an edit to the owner or a parent must re-plan these unchanged lines. A
// note with no such visible line re-plans nothing extra and never builds the
// forest. Never throws.
function dateMarkReqStampedLineNumbers(update, currentSet) {
  const numbers = [];
  try {
    const facts = editorDocumentFacts(update && update.view && update.view.state && update.view.state.doc);
    if (!facts || !currentSet) {
      return numbers;
    }
    for (const number of currentSet) {
      const line = facts.line(number);
      const text = line && typeof line.text === "string" ? line.text : "";
      if (REQ_INSTANTS_PRECHECK_RE.test(text) && reqBirth(text).minute !== null) {
        numbers.push(number);
      }
    }
    return numbers;
  } catch (error) {
    return numbers;
  }
}

// The model options for a req mark with birth `minute` under the owner task
// line `ownerText`: `{ time, lead, subject: "req" }`. The lead (tooltip line
// 2, `{lead} after the task`) is set only when the owner's valid
// `created_at` (decided by `taskInstants`) is strictly earlier.
function dateMarkReqOptions(minute, ownerText) {
  try {
    const strict = reqInstantsParseMinute(minute);
    if (strict === null) {
      return null;
    }
    let lead = null;
    try {
      const resolved = typeof ownerText === "string" ? taskInstants(ownerText) : null;
      const owner = resolved && resolved.created ? resolved.created.minute : null;
      if (reqInstantsParseMinute(owner) !== null && owner < strict) {
        lead = dateMarkLeadText(owner, strict);
      }
    } catch (error) {
      lead = null;
    }
    return Object.freeze({ time: strict.slice(11, 16), lead, subject: "req" });
  } catch (error) {
    return null;
  }
}

// The render model for a req mark (`dateMarkModel` with the req subject),
// or null.
function dateMarkReqModel(minute, ownerText, todayText) {
  try {
    const options = dateMarkReqOptions(minute, ownerText);
    if (options === null) {
      return null;
    }
    return dateMarkModel("created", minute.slice(0, 10), todayText, options);
  } catch (error) {
    return null;
  }
}

// The Live Preview replace range for one req line's mark, given its forest
// row: `{ from, to, model, fold }` (absolute offsets; `from` includes the
// folded space run) plus `planned: true`, or `{ planned: true }` with no
// range while a selection reveals the raw field, or null when the line has
// no valid req field. `inCode(position)` excludes code. A planned field
// is never flagged for repair, revealed or not.
function dateMarkReqLivePlan(line, row, selectionRanges, today, inCode) {
  try {
    const text = line && typeof line.text === "string" ? line.text : "";
    const source = dateMarkReqSource(text, row);
    if (source === null || typeof line.from !== "number") {
      return null;
    }
    const absFrom = line.from + source.fieldStart;
    const absTo = line.from + source.fieldEnd;
    if (typeof inCode === "function" && inCode(absFrom)) {
      return null;
    }
    const run = dateMarkFoldLength(text, source.fieldStart, dateMarkContentStart(text));
    const fold = dateMarkSelectionFold(absFrom, absTo, run, selectionRanges);
    if (fold === null) {
      return Object.freeze({ planned: true });
    }
    const model = dateMarkReqModel(source.minute, row.ownerText, today);
    if (!model) {
      return null;
    }
    return Object.freeze({ planned: true, from: absFrom - fold, to: absTo, model, fold });
  } catch (error) {
    return null;
  }
}
