// --- Task date marks: Live Preview line plan with minute companions --------
// Owned by bob-cli `docs/date-marks.md` §Minutes and §Repair flag. Called by
// `buildDateMarkDecorations` once per visible line. A line without `::`
// yields nothing; a line without a valid companion yields exactly the
// per-field decorations it always did. A valid companion (decided only by
// `taskInstants`, through `dateMarkInstantSources`) folds into its
// partner's mark:
// - adjacent (only U+0020 between companion and partner): one replace from
//   the companion's folded space run through the partner, carrying the
//   partner's minute widget; any selection touching the span reveals both;
// - separated: the partner keeps its own minute widget and the companion
//   gets a widget-less replace over its own space run, pair-linked so a
//   selection on either piece reveals both.
// A line whose companion folds also gets a line attribute naming each
// folding companion and its partner, so the repair flag skips their
// Dataview pills while the caret reveals the pair. A requirement line whose
// forest row (`reqRow`) has a valid birth minute renders the req mark
// (§Requirement marks, `136c-date-mark-reqs.js`) in the field's place and
// gets `data-bob-req-birth`, so its revealed field is never flagged either.
// Synchronous; never throws.

// One Live Preview line's date-mark plan: a frozen
// `{ lineDecoration, ranges }`. `lineDecoration` is null or
// `{ from, to, decoration }` at `line.from`; `ranges` holds
// `{ from, to, decoration }` sorted by `from`. The caller adds the line
// decoration before the line's stamp ranges and the ranges after them.
function dateMarkLiveLinePlan(view, line, selectionRanges, today, updateToken, reqRow) {
  const ranges = [];
  let lineDecoration = null;
  try {
    const text = line && typeof line.text === "string" ? line.text : "";
    if (text.indexOf("::") === -1 || typeof line.from !== "number") {
      return Object.freeze({ lineDecoration, ranges });
    }
    const sources = dateFamilyMarkSources(text);
    const companions = dateMarkInstantSources(text);
    const inCode = (position) => {
      try {
        return Boolean(editorPositionExcludedBySyntax(view, updateToken, position));
      } catch (error) {
        return false;
      }
    };
    const push = (from, to, decoration) => {
      if (decoration && from <= to) {
        ranges.push({ from, to, decoration });
      }
    };
    // Pair each valid companion with its partner's mark source. A partner
    // with no mark source (the date-mark gate also counts occurrences in
    // code) or one in code leaves the companion undecorated.
    const pairs = new Map();
    const folding = [];
    for (const companion of companions) {
      try {
        const date = companion.minute.slice(0, 10);
        const partner = sources.find(
          (source) => source.field === companion.partner && source.date === date,
        );
        if (!partner) {
          continue;
        }
        if (inCode(line.from + partner.fieldStart) || inCode(line.from + companion.fieldStart)) {
          continue;
        }
        pairs.set(companion.partner, companion);
        folding.push(companion.key, companion.partner);
      } catch (error) {
        continue;
      }
    }
    const reqPlan = reqRow ? dateMarkReqLivePlan(line, reqRow, selectionRanges, today, inCode) : null;
    if (reqPlan && reqPlan.model) {
      push(reqPlan.from, reqPlan.to, Decoration.replace({ widget: new DateMarkWidget(reqPlan.model, reqPlan.fold) }));
    }
    const lineAttributes = {};
    if (folding.length > 0) {
      lineAttributes["data-bob-date-instants"] = folding.join(" ");
    }
    if (reqPlan) {
      lineAttributes["data-bob-req-birth"] = REQ_INSTANTS_KEY;
    }
    if (Object.keys(lineAttributes).length > 0 && Decoration && typeof Decoration.line === "function") {
      try {
        lineDecoration = Object.freeze({
          from: line.from,
          to: line.from,
          decoration: Decoration.line({ attributes: lineAttributes }),
        });
      } catch (error) {
        lineDecoration = null;
      }
    }
    let contentStart = null;
    for (const source of sources) {
      try {
        const absFrom = line.from + source.fieldStart;
        const absTo = line.from + source.fieldEnd;
        const companion = pairs.get(source.field) || null;
        if (companion === null) {
          // Reveal per field, and never hide a caret in the folded run
          // (see `dateMarkSelectionFold`).
          const fold = dateMarkSelectionFold(absFrom, absTo, source.foldLength, selectionRanges);
          if (fold === null || inCode(absFrom)) {
            continue;
          }
          const model = dateFamilyMarkModel(source, today);
          if (!model) {
            continue;
          }
          push(absFrom - fold, absTo, Decoration.replace({ widget: new DateMarkWidget(model, fold) }));
          continue;
        }
        const options = dateMarkInstantOptions(source.field, source.date, companions);
        const model = dateFamilyMarkModel(source, today, options || undefined);
        if (!model) {
          continue;
        }
        if (contentStart === null) {
          contentStart = dateMarkContentStart(text);
        }
        const companionFrom = line.from + companion.fieldStart;
        const companionTo = line.from + companion.fieldEnd;
        const companionRun = dateMarkFoldLength(text, companion.fieldStart, contentStart);
        const adjacent =
          companion.fieldEnd <= source.fieldStart &&
          /^ *$/.test(text.slice(companion.fieldEnd, source.fieldStart));
        if (adjacent) {
          // One span; the widget's mousedown lands the caret at the
          // companion start, which reveals both fields.
          const fold = dateMarkSelectionFold(companionFrom, absTo, companionRun, selectionRanges);
          if (fold === null) {
            continue;
          }
          push(
            companionFrom - fold,
            absTo,
            Decoration.replace({ widget: new DateMarkWidget(model, fold) }),
          );
          continue;
        }
        const fold = dateMarkSelectionFold(absFrom, absTo, source.foldLength, selectionRanges);
        const companionFold = dateMarkSelectionFold(
          companionFrom,
          companionTo,
          companionRun,
          selectionRanges,
        );
        if (fold === null || companionFold === null) {
          continue;
        }
        push(absFrom - fold, absTo, Decoration.replace({ widget: new DateMarkWidget(model, fold) }));
        push(companionFrom - companionFold, companionTo, Decoration.replace({}));
      } catch (error) {
        continue;
      }
    }
    ranges.sort((a, b) => a.from - b.from);
  } catch (error) {
    // One bad line never breaks the build; keep what was planned.
  }
  return Object.freeze({ lineDecoration, ranges });
}

// Add one planned range to the builder and, for the incremental path
// (`265b-task-marks-incremental.js`), to `additions`. Never throws.
function dateMarkAddPlannedRange(builder, additions, range) {
  try {
    if (!builder || !range || !range.decoration) {
      return;
    }
    builder.add(range.from, range.to, range.decoration);
    const added = editorDecorationRange(range.decoration, range.from, range.to);
    if (added && additions) {
      additions.push(added);
    }
  } catch (error) {
    // A range that cannot be added is dropped.
  }
}
