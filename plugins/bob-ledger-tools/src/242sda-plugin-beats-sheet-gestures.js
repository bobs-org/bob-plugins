// Beats sheet gestures. A gesture is a short description of one key press:
// `{ kind, stem, ... }`. Nothing about it is settled until its turn comes.
// `beatsSheetResolveGesture` then turns it into a write against the plan of
// that moment, so fingerprints, neighbours, and carried folds are current.
// The same function drives the preview: a pending gesture is resolved against
// the plan as the gestures before it leave it. bob still owns the order; a
// preview lasts only until its own gesture settles.
function beatsSheetActiveStatus(status) {
  return status === "to_write" || status === "placed";
}

function beatsSheetCount(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function beatsSheetHostLink(plan, stem) {
  return `[[${plan.album.stem}/${stem}]]`;
}

function beatsSheetLinkStem(value) {
  return String(value || "").replace(/^\[\[|\]\]$/g, "").split("|")[0].split("#")[0].split("/").pop()
    .replace(/\.md$/i, "").trim() || null;
}

// The line a beat's `order` counts in. A beat that leaves its line loses its
// place, as it does in bob.
function beatsSheetLine(row) {
  if (row.role === "anchor") return `anchor:${row.section ?? ""}`;
  if (row.role === "fold") return row.host ? `fold:${row.host}` : `hostless:${row.section ?? ""}`;
  return "";
}

// What a list of record ops does to the facts a plan shows, by stem.
function beatsSheetPatchFromOps(plan, ops) {
  const facts = { status: "status", role: "role", host: "host", placement: "cue", [plan.sectionField]: "section" };
  const patch = new Map();
  for (const op of ops) {
    const fact = facts[op.field];
    if (!fact || !op.stem) continue;
    const value = op.op === "field.unset" ? "" : String(op.value ?? "");
    const row = patch.get(op.stem) || {};
    if (fact === "cue") Object.assign(row, { cue: beatsText(value), cueSource: value });
    else row[fact] = fact === "host" ? beatsSheetLinkStem(value) : value || null;
    patch.set(op.stem, row);
  }
  return patch;
}

// The facts a patch is about to change, so an undo can show them again.
function beatsSheetFactsBefore(plan, patch) {
  const before = new Map();
  for (const [stem, facts] of patch || []) {
    const beat = plan.byStem.get(stem);
    if (beat) before.set(stem, Object.fromEntries([...Object.keys(facts), "order"].map((fact) => [fact, beat[fact] ?? null])));
  }
  return before;
}

function beatsSheetTitleOrder(left, right) {
  const [first, second] = [left, right].map((row) => `${row.title.toLocaleLowerCase()}\u0000${row.path}`);
  return first < second ? -1 : first > second ? 1 : 0;
}

// The plan with some facts changed, laid out by bob's own rules. Setting a
// fact a beat already has changes nothing, so a preview can sit on top of the
// plan that already holds its write.
function beatsSheetProject(plan, patch) {
  if (!patch?.size) return plan;
  const rows = Array.from(plan.byStem.values(), (beat, rank) => {
    const { nested, carries, ...row } = beat;
    const facts = patch.get(beat.stem);
    if (!facts) return { row, rank, moved: false };
    const next = { ...row, ...facts };
    if (facts.order === undefined && beatsSheetLine(next) !== beatsSheetLine(row)) next.order = null;
    return { row: next, rank, moved: true };
  });
  const sectionRank = new Map(plan.sections.map((section, index) => [section.value, index]));
  const active = (item) => item.held === true || beatsSheetActiveStatus(item.row.status);
  // bob won't park an anchor out from under its folds. It stays where it is
  // until the stranded-folds sheet has an answer.
  const drafted = new Set(plan.sections.flatMap((section) => section.beats.map((beat) => beat.stem)));
  for (const item of rows) {
    item.held = item.row.role === "anchor" && !beatsSheetActiveStatus(item.row.status) && drafted.has(item.row.stem)
      && rows.some(({ row }) => row.role === "fold" && row.host === item.row.stem
        && row.section === item.row.section && beatsSheetActiveStatus(row.status));
  }
  const story = (left, right) => {
    const [first, second] = [left.row.order, right.row.order];
    if (first !== null && second !== null && first !== second) return first - second;
    if ((first === null) !== (second === null)) return first === null ? 1 : -1;
    return left.moved || right.moved ? beatsSheetTitleOrder(left.row, right.row) : left.rank - right.rank;
  };
  const parkedOrder = (left, right) => {
    if (!left.moved && !right.moved) return left.rank - right.rank;
    const [first, second] = [left, right].map((item) => sectionRank.get(item.row.section) ?? Infinity);
    return first === second ? beatsSheetTitleOrder(left.row, right.row) : first < second ? -1 : 1;
  };
  const plain = (item) => ({ ...item.row, nested: false, carries: [] });

  const sections = plan.sections.map((section) => {
    const here = rows.filter((item) => active(item) && item.row.section === section.value);
    const anchors = here.filter((item) => item.row.role === "anchor").sort(story);
    const stems = new Set(anchors.map((item) => item.row.stem));
    const nests = (item) => item.row.role === "fold" && stems.has(item.row.host);
    const beats = [];
    for (const anchor of anchors) {
      const folds = here.filter((item) => nests(item) && item.row.host === anchor.row.stem).sort(story)
        .map((item) => ({ ...item.row, nested: true }));
      beats.push({ ...anchor.row, nested: false, carries: folds }, ...folds);
    }
    beats.push(...here.filter((item) => item.row.role !== "anchor" && !nests(item)).sort(story).map(plain));
    const count = (list, test) => list.filter((beat) => test(beat.status)).length;
    const grown = (test) => count(beats, test) - count(section.beats, test);
    const placed = section.placed + grown((status) => status === "placed");
    const total = section.active + grown(beatsSheetActiveStatus);
    return { ...section, placed, active: total, finished: total > 0 && placed >= total, beats };
  });
  const unsectioned = rows.filter((item) => active(item) && !sectionRank.has(item.row.section)).sort(story).map(plain);
  const parked = Object.fromEntries(BEATS_PARKED.map((key) => [key, rows
    .filter((item) => !active(item) && (key === "other"
      ? !["seed", "later", "cut"].includes(item.row.status)
      : item.row.status === key))
    .sort(parkedOrder).map((item) => item.row)]));
  const byStem = new Map();
  for (const beat of [
    ...sections.flatMap((section) => section.beats), ...unsectioned, ...BEATS_PARKED.flatMap((key) => parked[key]),
  ]) byStem.set(beat.stem, beat);
  const total = (beats, test) => Array.from(beats).filter((beat) => test(beat.status)).length;
  const grown = (test) => total(byStem.values(), test) - total(plan.byStem.values(), test);
  return Object.freeze({
    ...plan,
    placed: plan.placed + grown((status) => status === "placed"),
    active: plan.active + grown(beatsSheetActiveStatus),
    sections, unsectioned, parked, byStem,
  });
}

// The beats `J` and `K` move among: same line, and in the draft. A parked
// beat is never a neighbour.
function beatsSheetOrderPeers(plan, beat) {
  if (!beat?.role || !beatsSheetActiveStatus(beat.status)) return [];
  return Array.from(plan.byStem.values()).filter((row) => beatsSheetActiveStatus(row.status)
    && row.section === beat.section && beatsSheetLine(row) === beatsSheetLine(beat));
}

// The whole beat a row belongs to: its anchor, when it has one in the draft.
function beatsSheetAnchorOf(plan, beat) {
  if (beat.role === "anchor") return beat;
  return beat.nested ? plan.byStem.get(beat.host) || null : null;
}

// Where `h` can put a beat: the other active anchors of its section. bob takes
// a fold without a host only where there is none, so "No host" shows only then.
function beatsSheetHostChoices(plan, beat, section = beat?.section) {
  if (!plan || !beat) return [];
  const anchors = recordCardHostChoices(plan, { ...beat, section }, "").filter((row) => row.sameSection);
  if (anchors.length) return anchors;
  const name = plan.sections.find((row) => row.value === section)?.name || "";
  return [{ stem: "", title: "No host", none: true, sameSection: true, sectionName: name, leadText: "" }];
}

function beatsSheetMoveSections(plan, beat) {
  return (plan?.sections || []).filter((section) => section.value !== beat?.section);
}

function beatsSheetCarried(beat) {
  return beat?.role === "anchor" && Array.isArray(beat.carries) ? beat.carries : [];
}

const beatsSheetSet = (beat, field, value) => ({ op: "field.set", stem: beat.stem, field, value });
const beatsSheetUnset = (beat, field) => ({ op: "field.unset", stem: beat.stem, field });

function beatsSheetHostOps(plan, beat, host) {
  if (host.stem) return [beatsSheetSet(beat, "host", beatsSheetHostLink(plan, host.stem))];
  return beat.host ? [beatsSheetUnset(beat, "host")] : [];
}

// Each builder returns `{ records, ops, done }` or `{ skip }` with the reason
// it does not apply to this plan.
const BEATS_SHEET_GESTURES = Object.freeze({
  status(plan, beat, gesture) {
    if (beat.status === gesture.status) {
      return { skip: `“${beat.title}” is already ${BEATS_STATUS[gesture.status]?.noun || gesture.status}` };
    }
    const done = CABINET_BEATS_DONE[gesture.status];
    return {
      single: true, records: [beat], ops: [beatsSheetSet(beat, "status", gesture.status)],
      done: done ? done(beat.title) : `${BEATS_STATUS[gesture.status]?.icon || "•"} Updated “${beat.title}”`,
    };
  },

  // The beat's anchor and every fold it still has to place.
  "place-all"(plan, beat) {
    const anchor = beatsSheetAnchorOf(plan, beat);
    const lead = anchor || beat;
    const folds = beatsSheetCarried(anchor).filter((row) => row.status === "to_write");
    const records = [...(lead.status === "placed" ? [] : [lead]), ...folds];
    if (!records.length) return { skip: `Nothing left to place in “${lead.title}”` };
    const counted = beatsSheetCount(folds.length, "fold");
    return {
      single: records.length === 1, records, ops: records.map((row) => beatsSheetSet(row, "status", "placed")),
      lead, folds,
      done: records.length === 1 ? `📌 Placed “${records[0].title}”`
        : records[0] === lead ? `📌 Placed “${lead.title}” and ${counted}`
          : `📌 Placed ${counted} under “${lead.title}”`,
    };
  },

  order(plan, beat, gesture) {
    if (!beatsSheetActiveStatus(beat.status)) return { skip: `“${beat.title}” is parked, so it has no place to move` };
    if (!beat.role) return { skip: `Give “${beat.title}” a role before moving it` };
    const peers = beatsSheetOrderPeers(plan, beat);
    const index = peers.findIndex((row) => row.stem === beat.stem);
    const down = gesture.delta > 0;
    const target = peers[index + (down ? 1 : -1)];
    if (!target) return { skip: `“${beat.title}” is already ${down ? "last" : "first"} among its siblings` };
    const sequence = peers.map((row) => row.stem).filter((stem) => stem !== beat.stem);
    sequence.splice(index + (down ? 1 : -1), 0, beat.stem);
    return {
      records: [beat],
      ops: [{ op: "order.move", stem: beat.stem, [down ? "after" : "before"]: target.stem }],
      patch: new Map(sequence.map((stem, at) => [stem, { order: (at + 1) * 10 }])),
      done: `${down ? "↓" : "↑"} Moved “${beat.title}” ${down ? "after" : "before"} “${target.title}”`,
    };
  },

  anchor(plan, beat) {
    const ops = [
      ...(beat.role === "anchor" ? [] : [beatsSheetSet(beat, "role", "anchor")]),
      ...(beat.host ? [beatsSheetUnset(beat, "host")] : []),
      ...(beat.status === "seed" ? [beatsSheetSet(beat, "status", "to_write")] : []),
    ];
    if (!ops.length) return { skip: `“${beat.title}” is already an anchor` };
    return { records: [beat], ops, done: `⚓ “${beat.title}” is now an anchor` };
  },

  // The beat becomes a fold under `gesture.host`, or a fold with no host. An
  // anchor brings its folds along.
  host(plan, beat, gesture) {
    const host = beatsSheetHostChoices(plan, beat).find((row) => row.stem === gesture.host);
    if (!host) {
      return { skip: gesture.host
        ? `“${plan.byStem.get(gesture.host)?.title || gesture.host}” can't host “${beat.title}” now`
        : `“${beat.title}” needs a host, because its section has an anchor` };
    }
    const folds = beatsSheetCarried(beat);
    const ops = [
      ...(beat.role === "fold" ? [] : [beatsSheetSet(beat, "role", "fold")]),
      ...((beat.host || "") === host.stem ? [] : beatsSheetHostOps(plan, beat, host)),
      ...(beat.status === "seed" ? [beatsSheetSet(beat, "status", "to_write")] : []),
      ...folds.flatMap((fold) => beatsSheetHostOps(plan, fold, host)),
    ];
    if (!ops.length) {
      return { skip: host.none ? `“${beat.title}” already has no host` : `“${beat.title}” is already under “${host.title}”` };
    }
    const along = folds.length ? ` and ${beatsSheetCount(folds.length, "fold")}` : "";
    return {
      records: [beat, ...folds], ops, host, folds,
      done: host.none
        ? `📎 “${beat.title}”${along} ${folds.length ? "have" : "has"} no host`
        : `📎 Put “${beat.title}”${along} under “${host.title}”`,
    };
  },

  move(plan, beat, gesture) {
    const section = plan.sections.find((row) => row.value === gesture.section);
    if (!section) return { skip: `That section is no longer in ${plan.album.title}` };
    if (section.value === beat.section) return { skip: `“${beat.title}” is already in ${section.name}` };
    const folds = beatsSheetCarried(beat);
    const records = [beat, ...folds];
    const ops = records.map((row) => beatsSheetSet(row, plan.sectionField, section.value));
    if (beat.role === "fold") {
      const host = beatsSheetHostChoices(plan, beat, section.value).find((row) => row.stem === (gesture.host || ""));
      if (!host) {
        return { skip: gesture.host
          ? `“${plan.byStem.get(gesture.host)?.title || gesture.host}” can't host “${beat.title}” in ${section.name} now`
          : `“${beat.title}” needs a host in ${section.name}` };
      }
      ops.push(...beatsSheetHostOps(plan, beat, host));
    }
    return {
      records, ops, section, folds,
      done: `→ Moved “${beat.title}”${folds.length ? ` and ${beatsSheetCount(folds.length, "fold")}` : ""} to ${section.name}`,
    };
  },

  cue(plan, beat, gesture) {
    const value = String(gesture.cue || "").trim();
    if (/[\r\n]/.test(value)) return { skip: "A placement cue must be one line" };
    if (value === String(beat.cueSource || "").trim()) return { skip: "", same: true };
    return {
      records: [beat],
      ops: [value ? beatsSheetSet(beat, "placement", value) : beatsSheetUnset(beat, "placement")],
      done: value ? `✏️ Updated the cue for “${beat.title}”` : `✏️ Cleared the cue for “${beat.title}”`,
    };
  },
});

function beatsSheetResolveGesture(plan, gesture) {
  const beat = plan?.byStem.get(gesture?.stem);
  if (!beat) return { skip: `“${gesture?.title || "That beat"}” is no longer in this album` };
  const write = BEATS_SHEET_GESTURES[gesture.kind](plan, beat, gesture);
  if (write.skip !== undefined) return write;
  const unreadable = write.records.find((row) => !row.fingerprint);
  if (unreadable) return { skip: `Bob can't read “${unreadable.title}”, so it can't be changed here` };
  return {
    ...write,
    title: beat.title,
    stems: write.records.map((row) => row.stem),
    patch: write.patch || beatsSheetPatchFromOps(plan, write.ops),
  };
}

// The question to ask first, or null. One record writes straight away: the
// picker named the destination, and `u` takes it back.
function beatsSheetConfirmFor(plan, gesture, write) {
  if (write.records.length < 2) return null;
  const beat = plan.byStem.get(gesture.stem);
  if (gesture.kind === "place-all") {
    const folds = beatsSheetCount(write.folds.length, "to-write fold");
    return {
      prompt: write.records[0] === write.lead ? `Place ⚓ ${write.lead.title} and ${folds}?` : `Place ${folds} under ⚓ ${write.lead.title}?`,
      actionLabel: "Place",
    };
  }
  const folds = beatsSheetCount(write.folds?.length || 0, "fold");
  const prompt = gesture.kind === "move"
    ? `Move ⚓ “${beat.title}” and its ${folds} to ${write.section.name}?`
    : write.host?.none
      ? `Make ⚓ “${beat.title}” a fold with no host?`
      : `Make ⚓ “${beat.title}” a fold under ⚓ “${write.host?.title}”?`;
  return {
    prompt,
    details: gesture.kind === "move" ? "" : write.host?.none
      ? `Its ${folds} lose${write.folds.length === 1 ? "s" : ""} ${write.folds.length === 1 ? "its" : "their"} host too:`
      : `Its ${folds} move${write.folds.length === 1 ? "s" : ""} there too:`,
    rows: (write.folds || []).map((fold) => `📎 ${fold.title}`),
    actionLabel: gesture.kind === "move" ? "Move together" : "Apply together",
  };
}

// What the Arrange menu can offer for this beat.
function beatsSheetArrangeMenu(plan, beat) {
  const applies = (gesture) => Boolean(beat)
    && beatsSheetResolveGesture(plan, { stem: beat.stem, ...gesture }).skip === undefined;
  return {
    canDown: applies({ kind: "order", delta: 1 }),
    canUp: applies({ kind: "order", delta: -1 }),
    canAnchor: applies({ kind: "anchor" }),
    canHost: Boolean(beat?.fingerprint)
      && beatsSheetHostChoices(plan, beat).some((host) => applies({ kind: "host", host: host.stem })),
    canMove: Boolean(beat?.fingerprint && beatsSheetMoveSections(plan, beat).length),
    canCue: Boolean(beat?.fingerprint),
  };
}
