// --- Note stamp shorthands: pure mark-core ---------------------------------
// Owned by the `docs/date-marks.md` "Stamps" display contract in bob-cli.
// Pure helpers only: lead detection for dated note and task-log leads,
// the shorthand label grammar, tooltips, a listener-free DOM builder,
// and the Live Preview widget. Every helper is synchronous and never
// throws; bad input yields null. Mirrors the date-mark code paths in
// `136-date-marks.js` and reuses `parseNoteStampCalendar` and
// `isNoteStampAgentName` from the shared note-stamp twin
// (`136-note-stamp-twin.js`, loaded before this fragment), plus
// `parseFreshDateStrict`, `freshDateDiffDays`, `freshnessShortDate`,
// `dateMarkLabel`, `dateMarkRelativePhrase`, `dateMarkContentStart`,
// `freshnessStripBlockquotePrefix`, `freshnessAfterListMarker`, and
// `freshnessNormalizeDateText` from the sibling fragments. There is
// deliberately no writer: stored bytes never change.

// A stamp lead is one italic span at the very start of a list item's
// content, then ` — `, then a nonblank body. Both `*…*` and `_…_`
// match (Prettier writes underscores; Reading view cannot tell them
// apart). The inside is exactly one of `STAMP`, `STAMP · 🤖 NAME`,
// `DATE`, `STAMP · DATE`, `STAMP · DATE → DATE`, or `DATE → DATE`,
// where STAMP is `YYYY-MM-DD HH:MM` and DATE is `YYYY-MM-DD`. One
// invalid date rejects the whole lead.

const STAMP_MARK_FIELD = "stamp";
const STAMP_MARK_MIDDLE_DOT = " · ";
const STAMP_MARK_ARROW = " → ";
const STAMP_MARK_DASH = " — ";

// Parse the inside of a stamp italic span. Returns a frozen
// `{ tokens, signer }` where each token is a frozen
// `{ date, time, start, end }` (UTF-16 offsets within `inside`), or
// null when the inside is not exactly one valid shape. Never throws.
function stampParseInside(inside) {
  try {
    const text = String(inside || "");
    if (text === "") {
      return null;
    }
    const hasCalendar =
      typeof parseNoteStampCalendar === "function";
    const hasAgent = typeof isNoteStampAgentName === "function";
    if (!hasCalendar || !hasAgent) {
      return null;
    }
    const stampAt = (value) => {
      try {
        const parsed = parseNoteStampCalendar(value);
        if (!parsed || !parsed.time) {
          return null;
        }
        return parsed;
      } catch (error) {
        return null;
      }
    };
    const dateAt = (value) => {
      try {
        const parsed = parseNoteStampCalendar(value);
        if (!parsed || parsed.time) {
          return null;
        }
        return parsed;
      } catch (error) {
        return null;
      }
    };
    const token = (date, time, start, end) =>
      Object.freeze({ date, time, start, end });
    // `STAMP`
    if (text.length === 16) {
      const parsed = stampAt(text);
      if (parsed) {
        return Object.freeze({
          tokens: Object.freeze([token(parsed.date, parsed.time, 0, 16)]),
          signer: null,
        });
      }
      return null;
    }
    // `DATE`
    if (text.length === 10) {
      const parsed = dateAt(text);
      if (parsed) {
        return Object.freeze({
          tokens: Object.freeze([token(parsed.date, null, 0, 10)]),
          signer: null,
        });
      }
      return null;
    }
    // `STAMP · 🤖 NAME`. The separator is six UTF-16 units: the
    // robot emoji is a surrogate pair.
    if (text.length > 16) {
      const head = stampAt(text.slice(0, 16));
      if (head && text.slice(16, 22) === " · 🤖 ") {
        const name = text.slice(22);
        if (name !== "" && isNoteStampAgentName(name)) {
          return Object.freeze({
            tokens: Object.freeze([token(head.date, head.time, 0, 16)]),
            signer: String(name),
          });
        }
        return null;
      }
    }
    // `STAMP · DATE[ → DATE]`
    if (text.length >= 16 + 3 + 10) {
      const head = stampAt(text.slice(0, 16));
      if (head && text.slice(16, 19) === STAMP_MARK_MIDDLE_DOT) {
        const first = dateAt(text.slice(19, 29));
        if (first) {
          if (text.length === 29) {
            return Object.freeze({
              tokens: Object.freeze([
                token(head.date, head.time, 0, 16),
                token(first.date, null, 19, 29),
              ]),
              signer: null,
            });
          }
          if (
            text.length === 29 + 3 + 10 &&
            text.slice(29, 32) === STAMP_MARK_ARROW
          ) {
            const second = dateAt(text.slice(32, 42));
            if (second) {
              return Object.freeze({
                tokens: Object.freeze([
                  token(head.date, head.time, 0, 16),
                  token(first.date, null, 19, 29),
                  token(second.date, null, 32, 42),
                ]),
                signer: null,
              });
            }
          }
          return null;
        }
        return null;
      }
    }
    // `DATE → DATE`
    if (text.length === 10 + 3 + 10) {
      const first = dateAt(text.slice(0, 10));
      if (first && text.slice(10, 13) === STAMP_MARK_ARROW) {
        const second = dateAt(text.slice(13, 23));
        if (second) {
          return Object.freeze({
            tokens: Object.freeze([
              token(first.date, null, 0, 10),
              token(second.date, null, 13, 23),
            ]),
            signer: null,
          });
        }
      }
      return null;
    }
    return null;
  } catch (error) {
    return null;
  }
}

// Parse a stamp lead at the very start of a list item's content.
// Returns a frozen `{ italicEnd, dashStart, dashEnd, bodyStart,
// body, tokens, signer }` with token offsets relative to `content`,
// or null. `italicEnd` is the index just after the closing
// delimiter; the reveal zone is `[0, italicEnd]`. Never throws.
function stampLeadParse(content) {
  try {
    const text = String(content || "");
    if (text === "") {
      return null;
    }
    const delimiter = text.charAt(0);
    if (delimiter !== "*" && delimiter !== "_") {
      return null;
    }
    const closer = text.indexOf(delimiter, 1);
    if (closer === -1) {
      return null;
    }
    const inside = text.slice(1, closer);
    if (inside === "") {
      return null;
    }
    let parsed = null;
    try {
      parsed = stampParseInside(inside);
    } catch (error) {
      parsed = null;
    }
    if (!parsed) {
      return null;
    }
    const rest = text.slice(closer + 1);
    if (!rest.startsWith(STAMP_MARK_DASH)) {
      return null;
    }
    const body = rest.slice(STAMP_MARK_DASH.length);
    if (body.trim() === "") {
      return null;
    }
    const italicEnd = closer + 1;
    const shifted = [];
    for (const entry of parsed.tokens) {
      shifted.push(
        Object.freeze({
          date: entry.date,
          time: entry.time,
          start: 1 + entry.start,
          end: 1 + entry.end,
        }),
      );
    }
    return Object.freeze({
      italicEnd,
      dashStart: italicEnd,
      dashEnd: italicEnd + STAMP_MARK_DASH.length,
      bodyStart: italicEnd + STAMP_MARK_DASH.length,
      body,
      tokens: Object.freeze(shifted),
      signer: parsed.signer,
    });
  } catch (error) {
    return null;
  }
}

// The offset where a stamp-eligible list line's content begins, or -1
// when the line is not a list line. Plain paragraphs never qualify
// (a stamped-looking lead there stays untouched). Never throws.
function stampListContentStart(lineText) {
  try {
    const text = String(lineText || "");
    if (text === "") {
      return -1;
    }
    if (
      typeof freshnessStripBlockquotePrefix === "function" &&
      typeof freshnessAfterListMarker === "function"
    ) {
      try {
        const stripped = freshnessStripBlockquotePrefix(text);
        const offset = text.length - stripped.length;
        let index = 0;
        while (
          stripped[index] === " " ||
          stripped[index] === "\t"
        ) {
          index += 1;
        }
        if (freshnessAfterListMarker(stripped, index) === null) {
          return -1;
        }
      } catch (error) {
        return -1;
      }
      try {
        if (typeof dateMarkContentStart === "function") {
          return dateMarkContentStart(text);
        }
      } catch (error) {
        // Fall through to the marker regex.
      }
    }
    const match = text.match(/^\s*(?:>\s*)*([-*+]|\d{1,9}[.)])\s+/);
    if (!match) {
      return -1;
    }
    return match[0].length;
  } catch (error) {
    return -1;
  }
}

// A Live Preview line's stamp leads, in line order: usually zero or
// one. Each source is a frozen `{ field, leadStart, leadEnd,
// dashStart, dashEnd, tokens, signer }` with absolute UTF-16 offsets.
// Never throws.
function stampLeadSources(lineText) {
  try {
    if (typeof lineText !== "string" || lineText === "") {
      return Object.freeze([]);
    }
    const start = stampListContentStart(lineText);
    if (start < 0) {
      return Object.freeze([]);
    }
    let lead = null;
    try {
      lead = stampLeadParse(lineText.slice(start));
    } catch (error) {
      lead = null;
    }
    if (!lead) {
      return Object.freeze([]);
    }
    const tokens = [];
    for (const entry of lead.tokens) {
      tokens.push(
        Object.freeze({
          date: entry.date,
          time: entry.time,
          start: start + entry.start,
          end: start + entry.end,
        }),
      );
    }
    return Object.freeze([
      Object.freeze({
        field: STAMP_MARK_FIELD,
        leadStart: start,
        leadEnd: start + lead.italicEnd,
        dashStart: start + lead.dashStart,
        dashEnd: start + lead.dashEnd,
        tokens: Object.freeze(tokens),
        signer: lead.signer,
      }),
    ]);
  } catch (error) {
    return Object.freeze([]);
  }
}

// True when a selection touches a stamp lead's reveal zone: from its
// first delimiter through its last (`[leadStart, leadEnd]`). A cursor
// on the stamp shows the full source text; a cursor in the dash, at
// the body start, or at the line end keeps the shorthand. Never
// throws.
function stampLeadRevealed(leadStart, leadEnd, selectionRanges) {
  try {
    const start = Number(leadStart);
    const end = Number(leadEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return false;
    }
    const ranges = Array.isArray(selectionRanges) ? selectionRanges : [];
    for (const selection of ranges) {
      try {
        if (
          !selection ||
          typeof selection.from !== "number" ||
          typeof selection.to !== "number"
        ) {
          continue;
        }
        if (selection.from <= end && selection.to >= start) {
          return true;
        }
      } catch (error) {
        continue;
      }
    }
    return false;
  } catch (error) {
    return false;
  }
}

// The shorthand label for one stamp token against `todayText`:
// the clock time when the token is stamped today with a real time,
// else the shared date-mark day label. `00:00` means "no time
// given", so it always reads as a day. Returns null for bad input.
// Never throws.
function stampTokenLabel(token, todayText) {
  try {
    if (!token || typeof token !== "object") {
      return null;
    }
    const date = String(token.date || "");
    const time =
      token.time === null || token.time === undefined
        ? null
        : String(token.time);
    if (typeof parseFreshDateStrict !== "function") {
      return null;
    }
    if (parseFreshDateStrict(date) === null) {
      return null;
    }
    let today = null;
    try {
      today =
        parseFreshDateStrict(String(todayText || "")) ||
        (typeof freshnessNormalizeDateText === "function"
          ? freshnessNormalizeDateText(todayText)
          : null);
    } catch (error) {
      today = null;
    }
    if (today === null) {
      return null;
    }
    if (time !== null && time !== "00:00" && date === today) {
      return time;
    }
    if (typeof dateMarkLabel !== "function") {
      return null;
    }
    return dateMarkLabel(date, today);
  } catch (error) {
    return null;
  }
}

// The tooltip for one stamp token: `{short date}[ at HH:MM] ·
// {relative}`, with no verb (a backdated stamp is not when the note
// was written). `00:00` leaves the time out. Never contains `::`.
// Returns null for bad input. Never throws.
function stampTokenTooltip(token, todayText) {
  try {
    if (!token || typeof token !== "object") {
      return null;
    }
    const date = String(token.date || "");
    const time =
      token.time === null || token.time === undefined
        ? null
        : String(token.time);
    if (
      typeof parseFreshDateStrict !== "function" ||
      typeof freshDateDiffDays !== "function" ||
      typeof dateMarkRelativePhrase !== "function"
    ) {
      return null;
    }
    if (parseFreshDateStrict(date) === null) {
      return null;
    }
    let today = null;
    try {
      today =
        parseFreshDateStrict(String(todayText || "")) ||
        (typeof freshnessNormalizeDateText === "function"
          ? freshnessNormalizeDateText(todayText)
          : null);
    } catch (error) {
      today = null;
    }
    if (today === null) {
      return null;
    }
    let short = null;
    try {
      short =
        typeof freshnessShortDate === "function"
          ? freshnessShortDate(date, today)
          : null;
    } catch (error) {
      short = null;
    }
    if (typeof short !== "string" || short === "") {
      short = date;
    }
    const delta = freshDateDiffDays(today, date);
    const relative = dateMarkRelativePhrase(delta);
    const timed =
      time !== null && time !== "00:00" ? short + " at " + time : short;
    const tooltip = timed + " · " + relative;
    if (tooltip.indexOf("::") !== -1) {
      return null;
    }
    return tooltip;
  } catch (error) {
    return null;
  }
}

// The render model for one stamp token: a frozen
// `{ field, date, time, label, tooltip, key }`, or null for a bad
// token. `time` is null for date-only tokens. `key` covers the label
// and tooltip, so a new day redraws the widget and an unchanged
// stamp never flickers. Never throws.
function stampTokenModel(token, todayText) {
  try {
    if (!token || typeof token !== "object") {
      return null;
    }
    const date = String(token.date || "");
    const time =
      token.time === null || token.time === undefined
        ? null
        : String(token.time);
    let label = null;
    let tooltip = null;
    try {
      label = stampTokenLabel({ date, time }, todayText);
    } catch (error) {
      label = null;
    }
    try {
      tooltip = stampTokenTooltip({ date, time }, todayText);
    } catch (error) {
      tooltip = null;
    }
    if (typeof label !== "string" || label === "") {
      return null;
    }
    if (typeof tooltip !== "string" || tooltip === "") {
      return null;
    }
    let key = "";
    try {
      key = JSON.stringify(["stamp", date, time, label, tooltip]);
    } catch (error) {
      key = "stamp|" + date + "|" + String(time);
    }
    return Object.freeze({
      field: STAMP_MARK_FIELD,
      date,
      time,
      label,
      tooltip,
      key,
    });
  } catch (error) {
    return null;
  }
}

// Listener-free stamp mark element, so it survives Dataview's
// innerHTML round-trip. Produces
// `span.bob-date-mark[data-field="stamp"]` with `data-date`,
// `data-time` when the token has one, `role="img"`, `aria-label`,
// and `data-tooltip-position="top"`. The visible label is CSS
// generated content from `data-label` on the
// `span.bob-date-mark-label` child, so the DOM text never changes.
// A rendered-view mark (`options.rendered` with `options.source`)
// also gets `data-rendered="true"` and a `.bob-date-mark-source`
// child holding the original token text, so `textContent` stays
// identical before and after. There is deliberately no glyph child
// and no `data-when`: the row already has a marker, position says
// what the label is, and the closed-task rules never match. `doc`
// provides `createElement` and `createTextNode` so tests can pass a
// fake document. Never throws: bad input yields null.
function buildStampMarkElement(doc, model, options) {
  try {
    if (!doc || !model || typeof model !== "object") {
      return null;
    }
    if (model.field !== STAMP_MARK_FIELD) {
      return null;
    }
    if (
      typeof parseFreshDateStrict === "function" &&
      parseFreshDateStrict(String(model.date || "")) === null
    ) {
      return null;
    }
    if (typeof model.label !== "string" || model.label === "") {
      return null;
    }
    if (typeof model.tooltip !== "string" || model.tooltip === "") {
      return null;
    }
    if (typeof doc.createElement !== "function") {
      return null;
    }
    if (typeof doc.createTextNode !== "function") {
      return null;
    }
    const settings =
      options && typeof options === "object" ? options : {};
    const rendered = Boolean(settings.rendered);
    const source =
      typeof settings.source === "string" ? settings.source : null;
    const span = doc.createElement("span");
    span.setAttribute("class", "bob-date-mark");
    span.setAttribute("data-field", STAMP_MARK_FIELD);
    span.setAttribute("data-date", String(model.date));
    if (model.time !== null && model.time !== undefined) {
      span.setAttribute("data-time", String(model.time));
    }
    if (rendered) {
      span.setAttribute("data-rendered", "true");
    }
    span.setAttribute("role", "img");
    span.setAttribute("aria-label", String(model.tooltip || ""));
    span.setAttribute("data-tooltip-position", "top");
    const label = doc.createElement("span");
    label.setAttribute("class", "bob-date-mark-label");
    label.setAttribute("data-label", String(model.label));
    label.setAttribute("aria-hidden", "true");
    if (rendered && source !== null) {
      const hidden = doc.createElement("span");
      hidden.setAttribute("class", "bob-date-mark-source");
      hidden.appendChild(doc.createTextNode(source));
      label.appendChild(hidden);
    }
    span.appendChild(label);
    return span;
  } catch (error) {
    return null;
  }
}

// A rendered-view stamp lead: the `em` holds exactly one text node
// (the inside) and the next sibling text starts with ` — ` plus a
// nonblank body. Returns a frozen `{ tokens, dashStart, dashEnd }`
// with token offsets relative to the `em` text and dash offsets
// relative to the next text, or null. Never throws.
function stampReadingLead(emText, nextText) {
  try {
    const inside = String(emText || "");
    const after = String(nextText || "");
    if (inside === "" || after === "") {
      return null;
    }
    let parsed = null;
    try {
      parsed = stampParseInside(inside);
    } catch (error) {
      parsed = null;
    }
    if (!parsed) {
      return null;
    }
    if (!after.startsWith(STAMP_MARK_DASH)) {
      return null;
    }
    const body = after.slice(STAMP_MARK_DASH.length);
    if (body.trim() === "") {
      return null;
    }
    return Object.freeze({
      tokens: parsed.tokens,
      signer: parsed.signer,
      dashStart: 1,
      dashEnd: 2,
    });
  } catch (error) {
    return null;
  }
}

// True when every previous sibling of `node` is skippable for the
// "first real content" rule: blank text, checkbox/bullet/fold
// controls, or already-drawn stamp chrome. Never throws.
function stampPreviousSiblingsSkippable(node) {
  try {
    let current = node ? node.previousSibling : null;
    let guard = 0;
    while (current && guard < 100) {
      guard += 1;
      try {
        const nodeType = current.nodeType;
        if (nodeType === 3) {
          const value =
            typeof current.nodeValue === "string"
              ? current.nodeValue
              : typeof current.textContent === "string"
                ? current.textContent
                : "";
          if (value.trim() !== "") {
            return false;
          }
        } else if (nodeType === 1) {
          const tag = String(
            current.tagName || current.nodeName || "",
          ).toUpperCase();
          if (tag === "INPUT") {
            // Checkbox and fold controls stay.
          } else {
            let classText = "";
            try {
              if (typeof current.className === "string") {
                classText = current.className;
              } else if (typeof current.getAttribute === "function") {
                classText = current.getAttribute("class") || "";
              }
            } catch (error) {
              classText = "";
            }
            const classes = String(classText || "")
              .split(/\s+/)
              .filter((part) => part !== "");
            const skippable = classes.some((name) =>
              /bullet|fold|collapse|checkbox|indicator|fold-gutter|list-item/.test(
                name,
              ),
            );
            const stampChrome =
              classes.indexOf("bob-date-mark") !== -1 ||
              classes.indexOf("bob-stamp-lead") !== -1 ||
              classes.indexOf("bob-stamp-dash") !== -1;
            if (!skippable && !stampChrome) {
              return false;
            }
          }
        } else {
          return false;
        }
      } catch (error) {
        return false;
      }
      current = current.previousSibling;
    }
    return true;
  } catch (error) {
    return false;
  }
}

// True when `em` is the first real content of a list item or its
// paragraph: every previous sibling is skippable, and the parent is
// an `LI`, or a `P` that is itself the first real content of an
// `LI`. A second pass over an already-wrapped `em` answers false.
// Never throws.
function stampReadingEmQualifies(em) {
  try {
    if (!em || typeof em !== "object") {
      return false;
    }
    const tag = String(em.tagName || em.nodeName || "").toUpperCase();
    if (tag !== "EM" && tag !== "I") {
      return false;
    }
    try {
      const children = em.childNodes || [];
      if (children.length !== 1) {
        return false;
      }
      if (children[0].nodeType !== 3) {
        return false;
      }
    } catch (error) {
      return false;
    }
    try {
      const nested =
        typeof em.querySelector === "function"
          ? em.querySelector(".bob-date-mark")
          : null;
      if (nested) {
        return false;
      }
    } catch (error) {
      // A host without querySelector simply has no nested marks.
    }
    if (!stampPreviousSiblingsSkippable(em)) {
      return false;
    }
    const parent = em.parentNode || null;
    if (!parent) {
      return false;
    }
    const parentTag = String(
      parent.tagName || parent.nodeName || "",
    ).toUpperCase();
    if (parentTag === "LI") {
      return true;
    }
    if (parentTag === "P" || parentTag === "DIV") {
      if (!stampPreviousSiblingsSkippable(parent)) {
        return false;
      }
      const grandparent = parent.parentNode || null;
      if (!grandparent) {
        return false;
      }
      const grandTag = String(
        grandparent.tagName || grandparent.nodeName || "",
      ).toUpperCase();
      return grandTag === "LI";
    }
    return false;
  } catch (error) {
    return false;
  }
}

// Live Preview widget for one stamp token. `eq` compares the model
// key, so a new day redraws it and an unchanged stamp never
// flickers. `toDOM` builds the listener-free element and adds the
// reveal-on-mousedown listener only. Defined only when `WidgetType`
// exists; otherwise null and the surface never registers. Never
// throws.
let StampWidget = null;
if (typeof WidgetType === "function") {
  StampWidget = class extends WidgetType {
    constructor(model) {
      super();
      this.model = model;
      let key = "";
      try {
        key = String(
          (model && model.key) || JSON.stringify(model),
        );
      } catch (error) {
        key =
          String((model && model.field) || "") +
          "|" +
          String((model && model.date) || "");
      }
      this.key = key;
    }

    eq(other) {
      return (
        Boolean(other) &&
        other instanceof StampWidget &&
        other.key === this.key
      );
    }

    toDOM(view) {
      const dom = buildStampMarkElement(
        typeof document !== "undefined" ? document : null,
        this.model,
        {},
      );
      if (!dom) {
        const fallback =
          typeof document !== "undefined" && document
            ? document.createElement("span")
            : null;
        return fallback;
      }
      try {
        dom.addEventListener("mousedown", (event) => {
          try {
            if (event && typeof event.preventDefault === "function") {
              event.preventDefault();
            }
            let anchor = null;
            try {
              anchor =
                view && typeof view.posAtDOM === "function"
                  ? view.posAtDOM(dom)
                  : null;
            } catch (error) {
              anchor = null;
            }
            if (typeof anchor === "number") {
              view.dispatch({
                selection: { anchor },
              });
            }
            if (view && typeof view.focus === "function") {
              view.focus();
            }
          } catch (error) {
            // Reveal is best-effort; the mark itself still renders.
          }
        });
      } catch (error) {
        // A listener-free mark still renders.
      }
      return dom;
    }
  };
}
