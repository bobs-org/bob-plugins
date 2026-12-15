// Align sheet model (bob-cli-y7 align-sheet). `bob prose align` plans every
// edit that lines an album's section choices up with its post's headings; this
// fragment decodes that plan, keeps the action the sheet chose for each item,
// and builds the argv that previews or applies them. bob decides what each
// action writes. The plugin only names the choice (`-a ID=ACTION`,
// `-d ID=TEXT`) and never composes album ops itself. The post is never written.
const ALIGN_SHEET_CAPABILITY = "prose_align_v1";
const ALIGN_SHEET_SCHEMA_VERSION = 1;
const ALIGN_SHEET_STRUCTURE_ID = "s:structure";
const ALIGN_SHEET_AGREE_NOTICE = "Outline and album agree ✓";
const ALIGN_SHEET_MISSING_NOTICE = "Open a bound post, one of its records, or its album to align its outline.";
const ALIGN_SHEET_UPGRADE_NOTICE = "Align needs a newer bob: this one has no `bob prose align` yet.";
const ALIGN_SHEET_MOBILE_NOTICE = "Align runs bob, so it is desktop only.";

function alignSheetObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function alignSheetText(value) {
  return typeof value === "string" ? value : "";
}

function alignSheetCapable(report) {
  const capabilities = Array.isArray(report?.capabilities) ? report.capabilities : [];
  return capabilities.includes(ALIGN_SHEET_CAPABILITY);
}

// `bob prose align NOTE -f json`, plus each changed row's `-a`, each edited
// description's `-d`, and on Enter the preview's token and `-w`.
function alignSheetArgs(note, options = {}) {
  const args = ["prose", "align", String(note || ""), "-f", "json"];
  for (const [id, action] of options.actions || []) args.push("-a", `${id}=${action}`);
  for (const [id, text] of options.describe || []) args.push("-d", `${id}=${text ?? ""}`);
  if (options.expect) args.push("-e", String(options.expect));
  if (options.write === true) args.push("-w");
  return args;
}

function alignSheetDecodeItem(raw) {
  if (!alignSheetObject(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.kind !== "string"
    || typeof raw.action !== "string" || !Array.isArray(raw.actions)) throw new Error("malformed item");
  const actions = raw.actions.filter((name) => typeof name === "string" && name);
  const heading = alignSheetObject(raw.heading) && Number.isInteger(raw.heading.line)
    ? { line: raw.heading.line, text: alignSheetText(raw.heading.text), level: Number.isInteger(raw.heading.level) ? raw.heading.level : null }
    : null;
  const choice = alignSheetObject(raw.choice) && typeof raw.choice.value === "string"
    ? { value: raw.choice.value, label: alignSheetText(raw.choice.label) || raw.choice.value }
    : null;
  return Object.freeze({
    id: raw.id,
    kind: raw.kind,
    action: raw.action,
    default: typeof raw.default === "string" && raw.default ? raw.default : actions[0] || raw.action,
    actions: Object.freeze(actions.length ? actions : [raw.action]),
    writes: raw.writes === true,
    summary: alignSheetText(raw.summary),
    heading,
    parent: typeof raw.parent === "string" ? raw.parent : null,
    depth: Number.isInteger(raw.depth) ? raw.depth : null,
    choice,
    // Only an item that can add a section has a key, and only it takes `-d`.
    key: typeof raw.key === "string" && raw.key ? raw.key : null,
    description: typeof raw.description === "string" ? raw.description : null,
    position: Number.isInteger(raw.position) ? raw.position : null,
    insertLine: Number.isInteger(raw.insert_line) ? raw.insert_line : null,
  });
}

function alignSheetDecodeDisclosure(raw) {
  if (!alignSheetObject(raw) || typeof raw.code !== "string") throw new Error("malformed disclosure");
  return Object.freeze({
    code: raw.code,
    message: alignSheetText(raw.message),
    fix: alignSheetText(raw.fix),
    line: Number.isInteger(raw.line) ? raw.line : null,
  });
}

// The track pages a reorder moves, from the update preview bob ran.
function alignSheetMoves(update) {
  const moves = [];
  for (const field of Array.isArray(update?.tracks) ? update.tracks : []) {
    for (const moved of Array.isArray(field?.moves) ? field.moves : []) {
      if (typeof moved?.from === "string" && typeof moved?.to === "string") moves.push({ key: alignSheetText(moved.key), from: moved.from, to: moved.to });
    }
  }
  return moves;
}

// One decoded run: a preview, an applied write, or a refusal. The structure
// item always comes last, so the sheet shows it behind the others.
function alignSheetDecodePlan(body) {
  const items = body.items.map(alignSheetDecodeItem);
  items.sort((left, right) => (left.id === ALIGN_SHEET_STRUCTURE_ID) - (right.id === ALIGN_SHEET_STRUCTURE_ID));
  const update = alignSheetObject(body.update) ? body.update : null;
  const error = alignSheetObject(body.error)
    ? { code: alignSheetText(body.error.code), message: alignSheetText(body.error.message), hint: alignSheetText(body.error.hint) }
    : null;
  return Object.freeze({
    ok: body.ok === true,
    state: body.state,
    album: alignSheetObject(body.album)
      ? { stem: alignSheetText(body.album.stem), path: alignSheetText(body.album.path), title: alignSheetText(body.album.title) || alignSheetText(body.album.stem) }
      : null,
    note: alignSheetObject(body.note) ? { path: alignSheetText(body.note.path), title: alignSheetText(body.note.title) } : null,
    expect: typeof body.expect === "string" ? body.expect : "",
    pending: Number.isInteger(body.pending) ? body.pending : 0,
    items: Object.freeze(items),
    disclosures: Object.freeze((Array.isArray(body.disclosures) ? body.disclosures : []).map(alignSheetDecodeDisclosure)),
    ops: Array.isArray(body.ops) ? body.ops : [],
    update,
    moves: alignSheetMoves(update),
    inverseOps: Array.isArray(update?.inverse_ops) ? update.inverse_ops : [],
    afterFingerprint: typeof update?.after_fingerprint === "string" ? update.after_fingerprint : "",
    error,
  });
}

// bob prints one JSON document for every state, including a refusal, so a
// refusal decodes as a report whose `ok` is false.
function alignSheetDecodeReport(stdout, stderr = "", exitCode = null) {
  let body;
  try {
    body = JSON.parse(String(stdout ?? ""));
  } catch (_) {
    return { ok: false, code: "bad-json", message: "bob prose align returned invalid JSON.", detail: statsFirstLine(stderr), exitCode };
  }
  if (!alignSheetObject(body) || body.command !== "prose.align") {
    return { ok: false, code: "bad-shape", message: "bob prose align returned an unexpected report.", detail: statsFirstLine(stderr), exitCode };
  }
  if (body.schema_version !== ALIGN_SHEET_SCHEMA_VERSION) {
    return { ok: false, code: "schema-mismatch", message: "bob prose align uses a different schema.", detail: statsFirstLine(stderr), exitCode };
  }
  if (typeof body.ok !== "boolean" || typeof body.state !== "string" || !Array.isArray(body.items)) {
    return { ok: false, code: "bad-shape", message: "bob prose align returned an incomplete report.", detail: statsFirstLine(stderr), exitCode };
  }
  try {
    return { ok: true, report: alignSheetDecodePlan(body), exitCode };
  } catch (_) {
    return { ok: false, code: "bad-shape", message: "bob prose align returned a malformed item.", detail: statsFirstLine(stderr), exitCode };
  }
}

// What the sheet chose: one action per item, plus edited descriptions.
function alignSheetChoices(plan) {
  return {
    chosen: new Map((plan?.items || []).map((item) => [item.id, item.action])),
    described: new Map(),
  };
}

function alignSheetItem(plan, id) {
  return (plan?.items || []).find((item) => item.id === id) || null;
}

// A fresh plan keeps every choice it still offers; the rest fall back to bob's.
function alignSheetAdopt(plan, choices) {
  const next = alignSheetChoices(plan);
  for (const item of plan?.items || []) {
    const action = choices?.chosen?.get(item.id);
    if (action && item.actions.includes(action)) next.chosen.set(item.id, action);
    if (item.key && choices?.described?.has(item.id)) next.described.set(item.id, choices.described.get(item.id));
  }
  return next;
}

// The `-a` and `-d` pairs: only rows whose action differs from the default,
// and only descriptions edited here.
function alignSheetOverrides(plan, choices) {
  const actions = [];
  const describe = [];
  for (const item of plan?.items || []) {
    const action = choices?.chosen?.get(item.id) || item.default;
    if (action !== item.default) actions.push([item.id, action]);
    if (item.key && choices?.described?.has(item.id)) describe.push([item.id, choices.described.get(item.id)]);
  }
  return { actions, describe };
}

// Space and Tab walk the plain actions. Pointing a heading at one album
// choice (`map:c:<key>`, `relabel:c:<key>`) is the match picker's job.
function alignSheetIsMatch(action) {
  return /^(map|relabel):c:/.test(String(action || ""));
}

function alignSheetCycleActions(item) {
  return (item?.actions || []).filter((action) => !alignSheetIsMatch(action));
}

function alignSheetNextAction(item, current, delta = 1) {
  const cycle = alignSheetCycleActions(item);
  if (!cycle.length) return current;
  const at = cycle.indexOf(current);
  if (at < 0) return delta < 0 ? cycle[cycle.length - 1] : cycle[0];
  return cycle[(at + delta + cycle.length) % cycle.length];
}

// `x`: the item's no-op, when it has one. A rename pair always writes.
function alignSheetSkipAction(item) {
  const actions = item?.actions || [];
  if (actions.includes("skip")) return "skip";
  if (actions.includes("leave")) return "leave";
  return null;
}

function alignSheetWrites(action) {
  return Boolean(action) && action !== "skip" && action !== "leave";
}

function alignSheetPending(plan, choices) {
  return (plan?.items || []).filter((item) => alignSheetWrites(choices?.chosen?.get(item.id) || item.default)).length;
}

// The album choice an action claims, if any: what bob's conflict check counts.
function alignSheetClaim(item, action) {
  const match = /^(?:map|relabel):c:(.+)$/.exec(String(action || ""));
  if (match) return match[1];
  if (["relabel", "map", "preamble", "remove"].includes(action)) return item?.choice?.value || null;
  return null;
}

// The album choices a heading can stand for, and from an album-only row the
// headings that can stand for it. `taken` names another row that claims it.
function alignSheetMatchChoices(plan, choices, id) {
  const item = alignSheetItem(plan, id);
  if (!item) return [];
  const labelOf = (key) => plan.items.find((row) => row.choice?.value === key)?.choice?.label || key;
  const takenBy = (key, except) => {
    for (const row of plan.items) {
      if (row.id === except) continue;
      if (alignSheetClaim(row, choices.chosen.get(row.id) || row.default) === key) return row;
    }
    return null;
  };
  const rows = [];
  if (item.heading) {
    for (const action of item.actions.filter(alignSheetIsMatch)) {
      const key = action.replace(/^(?:map|relabel):c:/, "");
      const map = action.startsWith("map:");
      const words = item.heading.text;
      rows.push({
        id: item.id, action, key, label: labelOf(key),
        text: map ? `Point “${labelOf(key)}” at “${words}”` : `Rename “${labelOf(key)}” to “${words}”`,
        taken: takenBy(key, item.id),
        current: (choices.chosen.get(item.id) || item.default) === action,
      });
    }
    return rows;
  }
  const key = item.choice?.value;
  if (!key) return [];
  for (const row of plan.items) {
    if (!row.heading) continue;
    for (const action of row.actions.filter((name) => alignSheetIsMatch(name) && name.endsWith(`:c:${key}`))) {
      const map = action.startsWith("map:");
      rows.push({
        id: row.id, action, key, label: row.heading.text,
        text: map ? `Point it at “${row.heading.text}” (line ${row.heading.line})` : `Rename it to “${row.heading.text}” (line ${row.heading.line})`,
        taken: takenBy(key, row.id),
        current: (choices.chosen.get(row.id) || row.default) === action,
      });
    }
  }
  return rows;
}

// Choosing one row's action. A row that claimed the same album choice lets
// go of it, so bob never sees two rows claim one choice.
function alignSheetChoose(plan, choices, id, action) {
  const item = alignSheetItem(plan, id);
  if (!item || !item.actions.includes(action)) return false;
  choices.chosen.set(id, action);
  const claim = alignSheetClaim(item, action);
  if (!claim) return true;
  for (const row of plan.items) {
    if (row.id === id) continue;
    const current = choices.chosen.get(row.id) || row.default;
    if (alignSheetClaim(row, current) !== claim) continue;
    // A rename pair has no no-op: splitting keeps its choice and adds the
    // heading, so it stops claiming the choice.
    const release = alignSheetSkipAction(row)
      || (row.actions.includes("split") ? "split" : null)
      || (alignSheetClaim(row, row.default) === claim ? null : row.default);
    if (release) choices.chosen.set(row.id, release);
  }
  return true;
}

// The row's one-line summary. bob words the action it planned; an action
// chosen since then reads from the action itself until the next preview.
function alignSheetSummary(item, action) {
  if (action === item.action && item.summary) return item.summary;
  const words = item.heading?.text ? `“${item.heading.text}”` : "the heading";
  const label = item.choice?.label ? `“${item.choice.label}”` : "the section";
  const match = /^(map|relabel):c:(.+)$/.exec(action);
  if (match) return match[1] === "map" ? `point section ${match[2]} at ${words}` : `rename section ${match[2]} to ${words}`;
  switch (action) {
    case "add": return `add ${words} as a new section`;
    case "skip": return item.id === ALIGN_SHEET_STRUCTURE_ID ? "keep the album's order and nesting" : `leave ${words} out of the album`;
    case "relabel": return `rename ${label} to ${words}`;
    case "map": return `point ${label} at ${words}; its label stays`;
    case "split": return `add ${words} as a new section; ${label} stays`;
    case "leave": return `leave ${label} as it is`;
    case "preamble": return `let ${label} stand for the opening`;
    case "remove": return `remove ${label} from the album`;
    case "clean": return `drop the prose.sections entry for ${label}`;
    case "reorder": return "reorder and renest the album's sections to follow the headings";
    default: return action;
  }
}

// `+` adds, `~` changes, `−` removes, `·` leaves alone (as `bob prose align`).
function alignSheetSign(action) {
  if (action === "add" || action === "split") return "+";
  if (action === "remove") return "−";
  if (!alignSheetWrites(action)) return "·";
  return "~";
}

// j/k walk the rows in order and wrap.
function alignSheetMove(plan, focused, delta) {
  const ids = (plan?.items || []).map((item) => item.id);
  if (!ids.length) return "";
  let at = ids.indexOf(focused);
  if (at < 0) at = 0;
  return ids[(at + delta + ids.length) % ids.length];
}

// A reorder waits behind one confirm line that names what moves.
function alignSheetConfirmFor(plan, choices) {
  const structure = alignSheetItem(plan, ALIGN_SHEET_STRUCTURE_ID);
  if (!structure || choices?.chosen?.get(structure.id) !== "reorder") return null;
  const moves = plan.moves || [];
  const pages = moves.length === 1 ? "1 track page moves" : `${moves.length} track pages move`;
  return {
    prompt: moves.length
      ? `Reorder the album's sections to follow the headings? ${pages} on the next albums sync.`
      : "Reorder the album's sections to follow the headings?",
    rows: moves.slice(0, 12).map((moved) => `${moved.from} → ${moved.to}`),
    more: Math.max(0, moves.length - 12),
  };
}

// Where Align opens: the same post, album, or record `gb` resolves.
function alignSheetResolve(plugin, options = {}) {
  const target = typeof beatsSheetResolve === "function" ? beatsSheetResolve(plugin, options) : null;
  if (!target?.plan) return null;
  return {
    plan: target.plan,
    notePath: target.notePath || target.plan.note,
    sourcePath: target.sourcePath || target.notePath,
    albumPath: target.plan.album.path,
    stem: target.plan.album.stem,
    kind: target.kind,
  };
}
