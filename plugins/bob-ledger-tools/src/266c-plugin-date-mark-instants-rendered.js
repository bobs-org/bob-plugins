// --- Task date marks: minute companions in rendered views ------------------
// `BobLedgerToolsDateMarkInstantsMixin` (see `310-install-methods.js`).
// Owned by bob-cli `docs/date-marks.md` §Minutes, §Surfaces and
// interaction, and §Tasks query results. `renderDateMarksIn` (order 50)
// asks `dateMarkRenderedInstants` about each text node:
// - inside a reading-view task row (`li.task-list-item[data-task]`, not a
//   Tasks row) whose own text matches the companion gate, the row's exact
//   source line is resolved once per row per pass (`ctx.getSectionInfo`,
//   the row's `data-line`, then the checkbox-status check, as task
//   requirements do). Each companion the resolver reports valid with the
//   same minute is wrapped in a confirmed carrier, and the partner's mark
//   gets the minute. No section info or a status mismatch writes no minute
//   and leaves the companion alone. A requirement row whose section forest
//   row has a valid birth minute (§Requirement marks) gets the req mark in
//   the field's place, followed by the field in a confirmed carrier;
// - inside a Tasks row, or in a still-detached render outside any list
//   item (Tasks renders a description before it joins its row, which is
//   also when `scheduleTasksResultDateMarks` queues it), every companion
//   matching the grammar is wrapped in an unconfirmed, visible carrier.
//   The Tasks frame pass (`267a-…`) confirms it later;
// - anywhere else (a plain bullet, connected text outside a list) nothing
//   changes.
// A text whose row has no companion gate match never reaches the resolver.
// The mixin also makes rendered minute marks inspectable from keyboard and
// touch. Synchronous throughout; never throws.

// The nearest `li` ancestor of `node` and how the date marks treat it:
// `{ li, kind }` with kind `tasks`, `reading`, or `other`; `{ li: null,
// kind: "none" }` outside any list item.
function dateMarkInstantRowOf(node) {
  try {
    let current = node && node.parentNode ? node.parentNode : null;
    let guard = 0;
    while (current && guard < 200) {
      guard += 1;
      const tag = String(current.tagName || current.nodeName || "").toUpperCase();
      if (tag === "LI") {
        if (dateMarkHasClass(current, "plugin-tasks-list-item")) {
          return { li: current, kind: "tasks" };
        }
        const status = dateMarkReadAttribute(current, "data-task");
        if (dateMarkHasClass(current, "task-list-item") && status !== null) {
          return { li: current, kind: "reading" };
        }
        return { li: current, kind: "other" };
      }
      current = current.parentNode || null;
    }
    return { li: null, kind: "none" };
  } catch (error) {
    return { li: null, kind: "other" };
  }
}

// A list item's own text: its text nodes outside nested lists.
function dateMarkInstantOwnText(li) {
  try {
    let out = "";
    const stack = [];
    const kids = (li && li.childNodes) || [];
    for (let index = kids.length - 1; index >= 0; index -= 1) {
      stack.push(kids[index]);
    }
    let guard = 0;
    while (stack.length > 0 && guard < 10000) {
      guard += 1;
      const node = stack.pop();
      if (!node) {
        continue;
      }
      if (node.nodeType === 3) {
        out += typeof node.nodeValue === "string" ? node.nodeValue : "";
        continue;
      }
      const tag = String(node.tagName || node.nodeName || "").toUpperCase();
      if (tag === "UL" || tag === "OL") {
        continue;
      }
      const children = node.childNodes || [];
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push(children[index]);
      }
    }
    return out;
  } catch (error) {
    return "";
  }
}

// The `obsidian` module, read once at load for its tooltip exports.
let dateMarkObsidianModule = null;
try {
  dateMarkObsidianModule = require("obsidian");
} catch (error) {
  dateMarkObsidianModule = null;
}

// The Obsidian tooltip functions, feature-detected the way
// `293-keep-inbox-render.js` does: the `obsidian` module export, then a
// global, then `window`. Either may be null.
function dateMarkTooltipFunctions() {
  const pick = (name) => {
    try {
      const mod = dateMarkObsidianModule;
      if (mod && typeof mod[name] === "function") {
        return mod[name];
      }
    } catch (error) {
      // Fall through to the globals.
    }
    try {
      const scope = typeof globalThis !== "undefined" ? globalThis : null;
      if (scope && typeof scope[name] === "function") {
        return scope[name];
      }
      if (typeof window !== "undefined" && window && typeof window[name] === "function") {
        return window[name];
      }
    } catch (error) {
      // No tooltip function.
    }
    return null;
  };
  return { display: pick("displayTooltip"), set: pick("setTooltip") };
}

// The rendered minute mark an event targets: the nearest
// `.bob-date-mark[data-rendered="true"][data-time]` at or above `target`,
// else null. Live Preview widgets carry no `data-rendered`, so their
// inspection stays the caret or tap reveal.
function dateMarkInspectTarget(target) {
  try {
    let current = target || null;
    let guard = 0;
    while (current && guard < 20) {
      guard += 1;
      if (current.nodeType === 1 && dateMarkHasClass(current, "bob-date-mark")) {
        const rendered = dateMarkReadAttribute(current, "data-rendered") === "true";
        const time = dateMarkStrictTime(dateMarkReadAttribute(current, "data-time"));
        return rendered && time !== null ? current : null;
      }
      current = current.parentNode || null;
    }
    return null;
  } catch (error) {
    return null;
  }
}

class BobLedgerToolsDateMarkInstantsMixin {
  // One pass's caches: per row (gate, source line, companions) and per
  // section (split lines).
  dateMarkInstantPassCache() {
    return { rows: new Map(), sections: new Map(), reqRows: new Map(), forests: new Map() };
  }

  // The Live Preview forest row of a visible req-shaped `line` with a valid
  // field, or null. `state` (`{ doc, updateToken }`, one per build) caches
  // the req forest model (`264-plugin-task-reqs.js`): after an edit, the
  // requirement marks' carried model is reused when this build runs first,
  // so a keystroke never reparses the whole note.
  dateMarkReqRowFor(line, state) {
    try {
      if (!line || typeof line.text !== "string" || !REQ_INSTANTS_PRECHECK_RE.test(line.text)) {
        return null;
      }
      if (reqBirth(line.text).minute === null || !state || typeof this.taskReqModelForDoc !== "function") {
        return null;
      }
      if (state.model === undefined) {
        state.model = null;
        const update = state.updateToken;
        if (update && update.docChanged && typeof this.taskReqCarryModel === "function" &&
            !TASK_REQ_DOC_FORESTS.has(state.doc)) {
          this.taskReqCarryModel(update);
        }
        state.model = this.taskReqModelForDoc(state.doc);
      }
      const byLine = state.model && state.model.byLine;
      return (byLine && byLine.get(line.number - 1)) || null;
    } catch (error) {
      return null;
    }
  }

  // The rendered req mark for `req` (`dateMarkReadingRowReq`), or null.
  dateMarkBuildReqMark(docNode, req, today) {
    try {
      const model = dateMarkReqModel(req.minute, req.ownerText, today);
      return model ? buildDateMarkElement(docNode, model, { foldSpace: false, rendered: true }) : null;
    } catch (error) {
      return null;
    }
  }

  // A reading-view row's requirement birth: `{ minute, ownerText }` when the
  // row's exact source line is req-shaped with a valid field and the
  // section's req forest agrees (`createdAt`), else null. The forest is
  // built at most once per section per pass, and only for such a line.
  dateMarkReadingRowReq(li, ctx, cache) {
    try {
      const reqRows = cache && cache.reqRows instanceof Map ? cache.reqRows : new Map();
      if (reqRows.has(li)) {
        return reqRows.get(li);
      }
      reqRows.set(li, null);
      if (!REQ_INSTANTS_PRECHECK_RE.test(dateMarkInstantOwnText(li))) {
        return null;
      }
      if (!ctx || typeof ctx.getSectionInfo !== "function" || typeof this.taskReqReadingSectionLine !== "function") {
        return null;
      }
      let info = null;
      try {
        info = ctx.getSectionInfo(li) || null;
      } catch (error) {
        info = null;
      }
      if (!info || typeof info.text !== "string") {
        return null;
      }
      const sections = cache && cache.sections instanceof Map ? cache.sections : new Map();
      const key = `${info.lineStart || 0}\0${info.lineEnd || ""}\0${info.text}`;
      let lines = sections.get(key);
      if (!lines) {
        lines = info.text.split(/\r?\n/);
        sections.set(key, lines);
      }
      const mapped = this.taskReqReadingSectionLine(li, info, lines);
      if (!mapped || typeof mapped.sourceLine !== "string") {
        return null;
      }
      const minute = reqBirth(mapped.sourceLine).minute;
      if (minute === null) {
        return null;
      }
      const forests = cache && cache.forests instanceof Map ? cache.forests : new Map();
      let byLine = forests.get(key);
      if (!byLine) {
        byLine = new Map(taskReqForest(info.text).map((row) => [row.lineIndex, row]));
        forests.set(key, byLine);
      }
      const row = byLine.get(mapped.lineIndex);
      if (!row || row.createdAt !== minute) {
        return null;
      }
      const found = Object.freeze({ minute, ownerText: row.ownerText });
      reqRows.set(li, found);
      return found;
    } catch (error) {
      return null;
    }
  }

  // A reading-view row's valid companions: `dateMarkInstantSources` of its
  // exact source line, or `[]` when the row has no section info, no source
  // line, or a status that differs from the source checkbox. Cached per
  // row per pass, so the resolver runs at most once per row.
  dateMarkReadingRowCompanions(li, ctx, cache) {
    try {
      const rows = cache && cache.rows instanceof Map ? cache.rows : new Map();
      if (rows.has(li)) {
        return rows.get(li);
      }
      let companions = Object.freeze([]);
      rows.set(li, companions);
      if (!DATE_MARK_INSTANT_GATE.test(dateMarkInstantOwnText(li))) {
        return companions;
      }
      if (!ctx || typeof ctx.getSectionInfo !== "function") {
        return companions;
      }
      if (typeof this.taskReqReadingSectionLine !== "function") {
        return companions;
      }
      let info = null;
      try {
        info = ctx.getSectionInfo(li) || null;
      } catch (error) {
        info = null;
      }
      if (!info || typeof info.text !== "string") {
        return companions;
      }
      const sections = cache && cache.sections instanceof Map ? cache.sections : new Map();
      const key = `${info.lineStart || 0}\0${info.lineEnd || ""}\0${info.text}`;
      let lines = sections.get(key);
      if (!lines) {
        lines = info.text.split(/\r?\n/);
        sections.set(key, lines);
      }
      const mapped = this.taskReqReadingSectionLine(li, info, lines);
      if (!mapped || typeof mapped.sourceLine !== "string") {
        return companions;
      }
      companions = dateMarkInstantSources(mapped.sourceLine);
      rows.set(li, companions);
      return companions;
    } catch (error) {
      return Object.freeze([]);
    }
  }

  // The minute plan for one rendered text node of the render root `el`, or
  // null to render it exactly as before: `{ companions, carriers }`.
  // `companions` feed partner options (`dateMarkInstantOptions`); each
  // carrier is `{ key, minute, fieldStart, fieldEnd, runStart, confirmed }`.
  dateMarkRenderedInstants(textNode, value, ctx, cache, el) {
    try {
      const row = dateMarkInstantRowOf(textNode);
      if (row.kind === "reading") {
        const companions = this.dateMarkReadingRowCompanions(row.li, ctx, cache) || [];
        const req = this.dateMarkReadingRowReq(row.li, ctx, cache);
        if (companions.length === 0 && req === null) {
          return null;
        }
        const carriers = [];
        for (const field of dateMarkInstantFieldsInText(value)) {
          const valid = companions.some(
            (companion) => companion.key === field.key && companion.minute === field.minute,
          );
          if (valid) {
            carriers.push(Object.assign({}, field, { confirmed: true }));
          } else if (req !== null && field.key === REQ_INSTANTS_KEY && field.minute === req.minute) {
            // The req mark replaces the field; its spaces stay visible text.
            carriers.push(Object.assign({}, field, {
              runStart: field.fieldStart,
              confirmed: true,
              req,
            }));
          }
        }
        return { companions, carriers };
      }
      let detached = false;
      try {
        detached = Boolean(el) && el.isConnected === false;
      } catch (error) {
        detached = false;
      }
      if (row.kind === "tasks" || (row.kind === "none" && detached)) {
        const fields = dateMarkInstantFieldsInText(value);
        if (fields.length === 0) {
          return null;
        }
        return {
          companions: Object.freeze([]),
          carriers: fields.map((field) => Object.assign({}, field, { confirmed: false })),
        };
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  // The listener-free carrier element for one planned carrier in `value`.
  dateMarkBuildPlannedCarrier(docNode, value, carrier) {
    try {
      return buildDateMarkInstantCarrier(
        docNode,
        carrier.key,
        carrier.minute,
        value.slice(carrier.runStart, carrier.fieldEnd),
        carrier.confirmed,
      );
    } catch (error) {
      return null;
    }
  }

  // Keyboard and touch inspection: one delegated `focusin` and `pointerup`
  // listener per document (the main one, plus popouts as they open),
  // registered through `registerDomEvent` so unload removes them.
  setupDateMarkInspection() {
    try {
      if (this.dateMarkInspectionDocs) {
        return;
      }
      this.dateMarkInspectionDocs = new Set();
      if (typeof document !== "undefined" && document) {
        this.registerDateMarkInspection(document);
      }
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
        this.registerEvent(
          workspace.on("window-open", (win, openedWindow) => {
            try {
              const doc =
                typeof this.markGatePopoutDocument === "function"
                  ? this.markGatePopoutDocument(win, openedWindow)
                  : null;
              this.registerDateMarkInspection(doc);
            } catch (error) {
              // A popout without inspection keeps focusable, named marks.
            }
          }),
        );
      }
    } catch (error) {
      // Inspection is best-effort; marks stay focusable and named.
    }
  }

  registerDateMarkInspection(doc) {
    try {
      if (!doc || typeof this.registerDomEvent !== "function") {
        return false;
      }
      const seen = this.dateMarkInspectionDocs;
      if (seen && seen.has(doc)) {
        return false;
      }
      if (seen) {
        seen.add(doc);
      }
      this.registerDomEvent(doc, "focusin", (event) => this.dateMarkInspect(event));
      this.registerDomEvent(doc, "pointerup", (event) => this.dateMarkInspect(event));
      return true;
    } catch (error) {
      return false;
    }
  }

  // Overridable for tests: the tooltip functions in use.
  dateMarkTooltipApi() {
    return dateMarkTooltipFunctions();
  }

  // Show a rendered minute mark's tooltip (its `aria-label`) on keyboard
  // focus or a touch tap. Never prevents default, so Tasks' own click
  // still opens its date editor. Returns true when a tooltip was shown.
  dateMarkInspect(event) {
    try {
      if (!this.dateMarksEnabled || !event) {
        return false;
      }
      if (event.type === "pointerup" && event.pointerType !== "touch") {
        return false;
      }
      if (event.type !== "pointerup" && event.type !== "focusin") {
        return false;
      }
      const mark = dateMarkInspectTarget(event.target);
      if (!mark) {
        return false;
      }
      const text = dateMarkReadAttribute(mark, "aria-label");
      if (!text) {
        return false;
      }
      const api = this.dateMarkTooltipApi() || {};
      const options = { placement: "top" };
      if (typeof api.display === "function") {
        api.display(mark, text, options);
        return true;
      }
      if (typeof api.set === "function") {
        api.set(mark, text, options);
        return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }
}
