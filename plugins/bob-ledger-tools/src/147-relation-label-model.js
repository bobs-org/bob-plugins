// Pure mirror of bob-cli `src/native/relation_labels/`: relation-label
// keys, catalog spelling/order, preference journal fold, query rank, each
// label's sentence, its standing, and the closest existing label.
// The shared vectors in `scripts/fixtures/relation_labels/` are copied from
// bob-cli and are the parity contract for this mirror.
const RELATION_LABELS_SCHEMA_VERSION = 1;
const RELATION_LABELS_JOURNAL_DIR = ".bob/relations";
const RELATION_LABELS_VIA = "bob-ledger-tools";
// Labels only bob writes. Nobody picks them, so their sentences ship here.
const RELATION_LABEL_FIXED_DESCRIPTIONS = new Map([
  ["recurred from", "The other task is its previous occurrence."],
  ["recurred to", "The other task is its next occurrence."],
]);
function relationLabelCollapseText(value) {
  return String(value || "").trim().split(/\s+/u).filter(Boolean).join(" ");
}

// Mirrors `relation_label_key`: writer normalization followed by Unicode
// lowercase. Do not add NFC or any other equivalence.
function relationLabelKey(value) {
  return relationLabelCollapseText(value).replace(/:$/u, "").trim().toLowerCase();
}

function relationLabelInversePhrase(value) {
  return relationInverseForLabel(value);
}

function relationLabelCodepointCompare(left, right) {
  const a = Array.from(String(left), (char) => char.codePointAt(0));
  const b = Array.from(String(right), (char) => char.codePointAt(0));
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

function relationLabelPathIncluded(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  const directories = parts.slice(0, -1);
  return !directories.some((part) =>
    part.startsWith(".") || part === "_conflicts" || part === "_templates",
  );
}

function relationLabelCatalogRows(edges, prefs = {}) {
  const orderedEdges = (Array.isArray(edges) ? edges : [])
    .filter((edge) => relationLabelPathIncluded(edge && edge.source && edge.source.path))
    // §19: mention entries never enter the catalog; the reserved 💬 spelling
    // never surfaces as a label (MN15).
    .filter((edge) => edge && edge.kind !== "mention")
    .filter((edge) => {
      const label = String((edge && edge.label) || "");
      if (!label) return true;
      try {
        const first = Array.from(label)[0];
        return first !== "💬";
      } catch (error) {
        return label.codePointAt(0) !== 0x1F4AC;
      }
    })
    .map((edge, index) => ({ edge, index }))
    .sort((left, right) => {
      const leftPath = String(left.edge && left.edge.source && left.edge.source.path || "");
      const rightPath = String(right.edge && right.edge.source && right.edge.source.path || "");
      return relationLabelCodepointCompare(leftPath, rightPath) ||
        Number(left.edge && left.edge.relationLine || 0) - Number(right.edge && right.edge.relationLine || 0) ||
        left.index - right.index;
    });
  const byKey = new Map();
  let seen = 0;
  for (const { edge } of orderedEdges) {
    const name = relationLabelCollapseText(edge && edge.label);
    const key = relationLabelKey(name);
    if (!key) continue;
    let row = byKey.get(key);
    if (!row) {
      row = { key, count: 0, spellings: new Map() };
      byKey.set(key, row);
    }
    row.count += 1;
    const spelling = row.spellings.get(name);
    if (spelling) spelling.count += 1;
    else row.spellings.set(name, { name, count: 1, firstSeen: seen });
    seen += 1;
  }

  // An unused label is listed when it is hidden or described: a hidden one
  // can then be unhidden, and a described one picked for its first link.
  for (const [key, pref] of Object.entries(prefs || {})) {
    if (!pref || !(pref.hidden === true || pref.description) || byKey.has(key)) continue;
    byKey.set(key, {
      key,
      count: 0,
      spellings: new Map(),
      journalName: typeof pref.name === "string" ? pref.name : "",
    });
  }

  const rows = [];
  for (const row of byKey.values()) {
    const spellings = [...row.spellings.values()];
    const display = spellings.slice().sort((left, right) =>
      right.count - left.count || left.firstSeen - right.firstSeen,
    )[0];
    const name = display ? display.name : row.journalName;
    const hidden = Boolean(prefs && prefs[row.key] && prefs[row.key].hidden === true);
    const description = relationLabelDescription(prefs, row.key);
    rows.push({
      key: row.key,
      name,
      count: row.count,
      hidden,
      description,
      // Every visible row without a sentence has a link, so it is Known.
      undescribed: !hidden && !description,
      inverse: relationLabelInversePhrase(name),
      spellings: spellings
        .sort((left, right) => right.count - left.count || relationLabelCodepointCompare(left.name, right.name))
        .map(({ name: spellingName, count }) => ({ name: spellingName, count })),
    });
  }
  rows.sort((left, right) =>
    right.count - left.count ||
    relationLabelCodepointCompare(left.key, right.key) ||
    relationLabelCodepointCompare(left.name, right.name),
  );
  return rows;
}

// The label's sentence: fixed text for the labels bob writes, else the
// journal's, else null.
function relationLabelDescription(prefs, key) {
  const pref = prefs && prefs[key];
  return RELATION_LABEL_FIXED_DESCRIPTIONS.get(key) || (pref && pref.description) || null;
}

function relationLabelParseJournalLine(text, path, lineNumber) {
  try {
    const value = JSON.parse(String(text || ""));
    if (!value || typeof value !== "object" || Array.isArray(value) || value.v !== 1) return null;
    const tsRaw = typeof value.ts === "string" ? value.ts : "";
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/u.test(tsRaw)) return null;
    const tsMs = Date.parse(tsRaw);
    const host = typeof value.host === "string" ? value.host : "";
    if (!Number.isFinite(tsMs) || !host) return null;
    const keyOf = (field) => typeof value[field] === "string" ? relationLabelKey(value[field]) : "";
    const nameOf = (field) => typeof value[field] === "string" ? value[field] : "";
    const kind = value.kind;
    if (kind === "relation_label.hide" || kind === "relation_label.unhide") {
      const key = keyOf("key");
      if (!key) return null;
      return {
        tsMs, host, path: String(path || ""), line: Number.isInteger(lineNumber) ? lineNumber : 0,
        kind, key, name: nameOf("name"),
      };
    }
    if (kind === "relation_label.rename") {
      const from = keyOf("from");
      const to = keyOf("to");
      if (!from || !to) return null;
      return {
        tsMs, host, path: String(path || ""), line: Number.isInteger(lineNumber) ? lineNumber : 0,
        kind, from, to, from_name: nameOf("from_name"), to_name: nameOf("to_name"),
        reversed: value.reversed === true,
      };
    }
    if (kind === "relation_label.describe") {
      const key = keyOf("key");
      // Any length is accepted: only bob's writer enforces the limit.
      const description = nameOf("description");
      if (!key || !description.trim()) return null;
      return {
        tsMs, host, path: String(path || ""), line: Number.isInteger(lineNumber) ? lineNumber : 0,
        kind, key, name: nameOf("name"), description,
      };
    }
    return null;
  } catch (_error) {
    return null;
  }
}

function relationLabelFoldEvents(events) {
  const ordered = (Array.isArray(events) ? events : []).slice().sort((left, right) =>
    left.tsMs - right.tsMs ||
    relationLabelCodepointCompare(left.host, right.host) ||
    relationLabelCodepointCompare(left.path, right.path) ||
    (left.line || 0) - (right.line || 0),
  );
  // No prototype, so a label named `constructor` is an ordinary key.
  const byKey = Object.create(null);
  const slot = (event) => {
    const pref = byKey[event.key] || (byKey[event.key] = relationLabelEmptyPref());
    if (event.name) pref.name = event.name;
    return pref;
  };
  for (const event of ordered) {
    if (!event || typeof event.kind !== "string") continue;
    if (event.kind === "relation_label.hide") slot(event).hidden = true;
    else if (event.kind === "relation_label.unhide") slot(event).hidden = false;
    else if (event.kind === "relation_label.describe") slot(event).description = event.description;
    else if (event.kind === "relation_label.rename") relationLabelFoldRename(byKey, event);
  }
  return { byKey };
}

// `hidden` stays null until the label is hidden or unhidden on purpose. A
// sentence alone never sets it, so describing a label never stops a rename
// from moving its hidden state.
function relationLabelEmptyPref() {
  return { hidden: null, description: null, name: "" };
}

// Hidden state moves to the new label unless that one has its own. The old
// label always gives up its sentence. The new one receives it unless it has
// one, or the rename was reversed and the sentence describes the wrong
// direction. A rename onto the same key only updates the spelling.
function relationLabelFoldRename(byKey, event) {
  const source = byKey[event.from];
  if (!source) return;
  if (event.from === event.to) {
    if (event.to_name) source.name = event.to_name;
    return;
  }
  const target = byKey[event.to] || relationLabelEmptyPref();
  const targetHasState = target.hidden !== null;
  const movesState = source.hidden !== null && !targetHasState;
  const movesSentence = Boolean(source.description) && !target.description && !event.reversed;
  if (movesState || movesSentence) {
    // A target with its own state keeps its stored name.
    if (!targetHasState && event.to_name) target.name = event.to_name;
    else if (!target.name) target.name = source.name;
    if (movesState) target.hidden = source.hidden;
    if (movesSentence) target.description = source.description;
    byKey[event.to] = target;
  }
  source.description = null;
  if (movesState) source.hidden = null;
  if (source.hidden === null) delete byKey[event.from];
}

function relationLabelRankRows(rows, query, hidden = "exclude") {
  const filter = hidden === "only" || hidden === "include" ? hidden : "exclude";
  const needle = relationLabelKey(query);
  const catalog = (Array.isArray(rows) ? rows : [])
    .filter((row) => filter === "include" || (filter === "only" ? row.hidden === true : row.hidden !== true))
    .slice()
    .sort((left, right) =>
      Math.max(0, Number(right.count) || 0) - Math.max(0, Number(left.count) || 0) ||
      relationLabelCodepointCompare(left.key || relationLabelKey(left.name), right.key || relationLabelKey(right.name)) ||
      relationLabelCodepointCompare(left.name, right.name),
    );
  if (!needle) return catalog;
  const matching = catalog.filter((row) =>
    relationLabelKey(row.name).includes(needle),
  );
  return [
    ...matching.filter((row) => relationLabelKey(row.name).startsWith(needle)),
    ...matching.filter((row) => !relationLabelKey(row.name).startsWith(needle)),
  ];
}

function relationLabelApiRows(edges, prefs, query, options = {}) {
  const hidden = options && typeof options.hidden === "string" ? options.hidden : "exclude";
  return relationLabelRankRows(relationLabelCatalogRows(edges, prefs), query, hidden)
    .filter((row) => !RELATION_LABEL_FIXED_DESCRIPTIONS.has(row.key))
    .map((row) => ({
    key: row.key,
    name: row.name,
    count: row.count,
    hidden: row.hidden,
    inverse: row.inverse,
    description: row.description,
    undescribed: row.undescribed,
    }));
}

// How much is known about a label, cheapest fact first: "fixed",
// "described", "known" (hidden, has a configured effect, or already on a
// link), or "new". `effects` lists the labels config.yml gives an effect.
// `links(key)` counts the label's links and runs only when nothing cheaper
// settles it. Whether the label has a row is not a fact here: a described
// label has one before its first link.
function relationLabelStanding(label, { prefs, effects, links }) {
  const key = relationLabelKey(label);
  if (RELATION_LABEL_FIXED_DESCRIPTIONS.has(key)) return "fixed";
  if (relationLabelDescription(prefs, key)) return "described";
  const pref = prefs && prefs[key];
  if (pref && pref.hidden === true) return "known";
  if (Array.from(effects || []).some((effect) => relationLabelKey(effect) === key)) return "known";
  return links(key) > 0 ? "known" : "new";
}

const RELATION_LABEL_START_MIN = 3;

// The one listed label a new label most likely meant: its inverse, then a
// label it begins, then a near spelling. Hidden and fixed labels are never
// offered. Ties go to the most-used label, then key order.
function relationLabelClosest(typed, rows) {
  const key = relationLabelKey(typed);
  if (!key) return null;
  const offered = relationLabelRankRows(rows, "", "exclude")
    .filter((row) => row.key !== key && !RELATION_LABEL_FIXED_DESCRIPTIONS.has(row.key));
  const match = (row, reason) => ({
    label: row.name,
    key: row.key,
    reason,
    // Swapping only the word would point the link the wrong way.
    flips_direction: reason === "inverse",
  });

  // Pairs like `implements` / `implemented by` derive only one way, so check
  // from both ends.
  const inverseKey = (label) => relationLabelKey(relationLabelInversePhrase(label));
  const typedInverse = inverseKey(key);
  const inverse = offered.find((row) => row.key === typedInverse || inverseKey(row.name) === key);
  if (inverse) return match(inverse, "inverse");

  // Characters, not UTF-16 units, as bob counts them.
  const length = Array.from(key).length;
  if (length < RELATION_LABEL_START_MIN) return null;
  const start = offered.find((row) => row.key.startsWith(key));
  if (start) return match(start, "start");

  if (length < 4) return null;
  let near = null;
  let best = length < 6 ? 2 : 3;
  for (const row of offered) {
    const distance = relationLabelEditDistance(key, row.key);
    if (distance < best) {
      best = distance;
      near = row;
    }
  }
  return near ? match(near, "near") : null;
}

// Single-character inserts, deletes, and substitutions between two keys.
function relationLabelEditDistance(left, right) {
  const target = Array.from(right);
  let previous = Array.from({ length: target.length + 1 }, (_unused, index) => index);
  for (const [row, a] of Array.from(left).entries()) {
    const current = [row + 1];
    for (const [column, b] of target.entries()) {
      current.push(Math.min(
        previous[column + 1] + 1,
        current[column] + 1,
        previous[column] + (a === b ? 0 : 1),
      ));
    }
    previous = current;
  }
  return previous[target.length];
}

function relationLabelsDecodeWrite(stdout, stderr) {
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_error) {
    return {
      ok: false,
      code: "unsupported",
      message: "Update bob to manage relation labels.",
      detail: statsFirstLine(stderr),
    };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "bad-shape", message: "bob relations returned an unexpected JSON shape.", detail: statsFirstLine(stderr) };
  }
  if (body.ok === true) return { ok: true, report: body };
  return {
    ok: false,
    code: typeof body.code === "string" && body.code ? body.code : "bob-error",
    message: typeof body.message === "string" && body.message ? body.message : "bob relations reported an error.",
    detail: statsFirstLine(stderr),
  };
}
