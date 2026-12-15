// --- Task date marks: minute companion carriers (pure) ---------------------
// Owned by bob-cli `docs/date-marks.md` §Minutes and §Tasks query results.
// Rendered views (reading view, Tasks results) cannot fold a companion into
// its partner the way Live Preview does, so a companion's exact raw text
// (plus its leading U+0020 run) is wrapped in a carrier:
// `span.bob-date-instant[data-key][data-minute]`. A carrier is visible
// until it is confirmed (`data-valid="true"`, `aria-hidden="true"`); CSS
// hides only confirmed carriers, and only while marks are on. Validity is
// never decided here: callers confirm a carrier only after `taskInstants`
// (through `dateMarkInstantSources`) reports its key valid with the same
// minute. Dataview re-scans reading-view `innerHTML` for `[k:: v]` after
// order 50, so no attribute contains `::`, and the carrier puts the second
// colon of each `::` in its own child span: the HTML never holds `::`, so
// Dataview never pills a carrier, while `textContent` (and a copied
// selection) keeps the exact bytes. Dataview may still rebuild a carrier
// from that HTML, so callers find carriers by querying the DOM at use time
// and never hold references across passes. Every helper is synchronous and never
// throws; bad input yields null or `[]`.

const DATE_MARK_INSTANT_CARRIER_CLASS = "bob-date-instant";
// The child span holding the second colon of each `::` in a carrier.
const DATE_MARK_INSTANT_SEPARATOR_CLASS = "bob-date-instant-sep";

// A canonical companion field with any value: `[k:: v]` or `(k:: v)`, a
// lowercase key touching `::`, and ASCII-space padding only. Group 1 is the
// opener, 2 the key, 3 the value, and 4 the closer.
const DATE_MARK_INSTANT_FIELD_PATTERN =
  /([[(]) *(created_at|closed_at):: *([^ \])]*) *([\])])/g;

// The date-mark field a companion's minute can fold into. `closed_at`
// pairs with `completion` or `cancelled`, decided by the close status.
function dateMarkInstantPartnerFields(key) {
  if (key === "created_at") {
    return Object.freeze(["created"]);
  }
  if (key === "closed_at") {
    return Object.freeze(["completion", "cancelled"]);
  }
  return Object.freeze([]);
}

// Every canonical companion field in one rendered text, in text order: a
// frozen array of frozen `{ key, minute, fieldStart, fieldEnd, runStart }`.
// The value must be a strict `YYYY-MM-DDTHH:MM`. `runStart` is the start
// of the U+0020 run directly before the field, so a carrier from
// `runStart` leaves one visual gap when it hides. Occurrences are not
// counted here: a duplicate gets two entries and the resolver rejects
// both. Returns `[]` unless the text matches the companion gate.
function dateMarkInstantFieldsInText(text) {
  try {
    if (typeof text !== "string" || !DATE_MARK_INSTANT_GATE.test(text)) {
      return Object.freeze([]);
    }
    const out = [];
    const pattern = new RegExp(DATE_MARK_INSTANT_FIELD_PATTERN.source, "g");
    let match = pattern.exec(text);
    let guard = 0;
    while (match !== null && guard < 1000) {
      guard += 1;
      try {
        const close = match[1] === "[" ? "]" : ")";
        const minute =
          typeof taskInstantsParseMinute === "function"
            ? taskInstantsParseMinute(match[3])
            : null;
        if (match[4] === close && minute !== null) {
          let runStart = match.index;
          while (runStart > 0 && text[runStart - 1] === " ") {
            runStart -= 1;
          }
          out.push(
            Object.freeze({
              key: match[2],
              minute,
              fieldStart: match.index,
              fieldEnd: match.index + match[0].length,
              runStart,
            }),
          );
        }
      } catch (error) {
        // One unreadable match never hides the others.
      }
      match = pattern.exec(text);
    }
    return Object.freeze(out);
  } catch (error) {
    return Object.freeze([]);
  }
}

// A listener-free carrier holding `rawText` (the companion's exact bytes,
// leading spaces included): `span.bob-date-instant[data-key][data-minute]`,
// unconfirmed (visible). Each `::` is split as `:` plus
// `span.bob-date-instant-sep` holding `:`, so the carrier's HTML never
// contains `::`. `confirmed` adds `data-valid="true"` and
// `aria-hidden="true"`. Null for an unknown key or a non-strict minute.
function buildDateMarkInstantCarrier(doc, key, minute, rawText, confirmed) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    if (typeof doc.createTextNode !== "function") {
      return null;
    }
    if (dateMarkInstantPartnerFields(key).length === 0) {
      return null;
    }
    const strict =
      typeof taskInstantsParseMinute === "function"
        ? taskInstantsParseMinute(minute)
        : null;
    if (strict === null || typeof rawText !== "string" || rawText === "") {
      return null;
    }
    const span = doc.createElement("span");
    span.setAttribute("class", DATE_MARK_INSTANT_CARRIER_CLASS);
    span.setAttribute("data-key", key);
    span.setAttribute("data-minute", strict);
    const pieces = rawText.split("::");
    pieces.forEach((piece, index) => {
      const last = index === pieces.length - 1;
      const text = last ? piece : piece + ":";
      if (text !== "") {
        span.appendChild(doc.createTextNode(text));
      }
      if (!last) {
        const separator = doc.createElement("span");
        separator.setAttribute("class", DATE_MARK_INSTANT_SEPARATOR_CLASS);
        separator.appendChild(doc.createTextNode(":"));
        span.appendChild(separator);
      }
    });
    if (confirmed) {
      dateMarkConfirmInstantCarrier(span);
    }
    return span;
  } catch (error) {
    return null;
  }
}

// Confirm one carrier: the partner mark now names the minute, so the
// carrier hides (CSS) and leaves the accessibility tree. Idempotent.
// Returns true when the carrier is confirmed afterwards.
function dateMarkConfirmInstantCarrier(node) {
  try {
    if (!node || typeof node.setAttribute !== "function") {
      return false;
    }
    node.setAttribute("data-valid", "true");
    node.setAttribute("aria-hidden", "true");
    return true;
  } catch (error) {
    return false;
  }
}

function dateMarkHasClass(node, name) {
  try {
    if (!node || node.nodeType !== 1) {
      return false;
    }
    if (node.classList && typeof node.classList.contains === "function") {
      try {
        return node.classList.contains(name);
      } catch (error) {
        // Fall through to the className parse.
      }
    }
    const text =
      typeof node.className === "string"
        ? node.className
        : typeof node.getAttribute === "function"
          ? node.getAttribute("class") || ""
          : "";
    return String(text).split(/\s+/).indexOf(name) !== -1;
  } catch (error) {
    return false;
  }
}

function dateMarkReadAttribute(node, name) {
  try {
    if (!node || typeof node.getAttribute !== "function") {
      return null;
    }
    const value = node.getAttribute(name);
    return typeof value === "string" ? value : null;
  } catch (error) {
    return null;
  }
}

// A carrier's `{ key, minute }`, or null when `node` is not a carrier with
// a known key and a strict minute.
function dateMarkInstantCarrierInfo(node) {
  try {
    if (!dateMarkHasClass(node, DATE_MARK_INSTANT_CARRIER_CLASS)) {
      return null;
    }
    const key = dateMarkReadAttribute(node, "data-key");
    if (dateMarkInstantPartnerFields(key).length === 0) {
      return null;
    }
    const minute =
      typeof taskInstantsParseMinute === "function"
        ? taskInstantsParseMinute(dateMarkReadAttribute(node, "data-minute"))
        : null;
    if (minute === null) {
      return null;
    }
    return Object.freeze({ key, minute });
  } catch (error) {
    return null;
  }
}

// Every carrier under `root` (document order), found by walking the live
// DOM. Nested lists are skipped: they belong to child rows.
function dateMarkInstantCarriersUnder(root) {
  try {
    const out = [];
    if (!root) {
      return out;
    }
    const stack = [];
    const kids = root.childNodes || [];
    for (let index = kids.length - 1; index >= 0; index -= 1) {
      stack.push(kids[index]);
    }
    let guard = 0;
    while (stack.length > 0 && guard < 10000) {
      guard += 1;
      const node = stack.pop();
      if (!node || node.nodeType !== 1) {
        continue;
      }
      if (dateMarkHasClass(node, DATE_MARK_INSTANT_CARRIER_CLASS)) {
        out.push(node);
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
    return [];
  }
}

// Tasks' relative day bucket for `dateText` against `todayText`, exactly
// as Tasks writes `data-task-created` / `data-task-done` /
// `data-task-cancelled` on short-mode components: `today`, `past-Nd` or
// `future-Nd` (N ≤ 7), else `past-far` / `future-far`. Null on bad input.
function dateMarkDayBucket(dateText, todayText) {
  try {
    const date = parseFreshDateStrict(String(dateText || ""));
    const today = parseFreshDateStrict(String(todayText || ""));
    if (date === null || today === null) {
      return null;
    }
    const delta = freshDateDiffDays(today, date);
    if (!Number.isFinite(delta)) {
      return null;
    }
    if (delta === 0) {
      return "today";
    }
    const side = delta < 0 ? "past-" : "future-";
    const days = Math.abs(delta);
    return side + (days <= 7 ? days + "d" : "far");
  } catch (error) {
    return null;
  }
}

// Whether a short-mode component's relative attribute (`bucket`) accepts
// a companion dated `dateText`: the companion's own bucket must equal it.
// `past-far` / `future-far` accept any date beyond seven days on that
// side, which the computed bucket already encodes.
function dateMarkBucketAccepts(bucket, dateText, todayText) {
  try {
    if (typeof bucket !== "string" || bucket === "") {
      return false;
    }
    const own = dateMarkDayBucket(dateText, todayText);
    return own !== null && own === bucket;
  } catch (error) {
    return false;
  }
}
