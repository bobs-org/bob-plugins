// A small stand-in for `bob records update` and `bob albums list` over one
// prose album. It keeps each record's facts, lays the plan out by bob's rules
// (src/native/albums/prose_plan.rs), refuses a stale fingerprint, and returns
// the new plan with every answer. The sheet's own preview code is not used
// here, so a test that compares the two compares two implementations.
"use strict";

const { createHash } = require("node:crypto");

const ACTIVE = new Set(["to_write", "placed"]);
const FACTS = ["status", "role", "host", "section", "cue", "order"];
const FIELDS = { status: "status", role: "role", host: "host", placement: "cue", section: "section", order: "order" };
const PARKED = ["seed", "later", "cut", "other"];
const active = (row) => ACTIVE.has(row.status);
const line = (row) => (row.role === "anchor" ? `anchor:${row.section}`
  : row.role === "fold" ? (row.host ? `fold:${row.host}` : `hostless:${row.section}`) : "");
const byTitle = (left, right) => {
  const [first, second] = [left, right].map((row) => `${row.title.toLowerCase()}\u0000${row.path}`);
  return first < second ? -1 : first > second ? 1 : 0;
};
const story = (left, right) => {
  if (left.order !== null && right.order !== null && left.order !== right.order) return left.order - right.order;
  if ((left.order === null) !== (right.order === null)) return left.order === null ? 1 : -1;
  return byTitle(left, right);
};

class FakeBob {
  // `report` is a raw list report; its first album is the bound one.
  constructor(report, { prose = true } = {}) {
    this.report = report;
    this.returnsProse = prose;
    this.album = report.albums[0];
    this.calls = [];
    this.records = new Map();
    const plan = this.album.prose;
    const keep = (row, section, host) => {
      const facts = {
        ...row, section: row.section === undefined ? section : row.section, host: row.host === undefined ? host : row.host,
      };
      this.records.set(row.stem, { ...facts, first: JSON.stringify(FACTS.map((fact) => facts[fact] ?? null)), print: row.fingerprint });
    };
    for (const section of plan.sections) {
      for (const anchor of section.anchors) {
        keep(anchor, section.value, null);
        for (const fold of anchor.folds) keep(fold, section.value, anchor.stem);
      }
      for (const loose of section.loose) keep(loose, section.value, null);
    }
    for (const row of [...plan.unsectioned, ...PARKED.flatMap((key) => plan.parked[key])]) keep(row, null, null);
  }

  fingerprint(stem) {
    const row = this.records.get(stem);
    if (row.print === null) return null;
    const facts = JSON.stringify(FACTS.map((fact) => row[fact] ?? null));
    return facts === row.first ? row.print : `sha256:${createHash("sha256").update(stem + facts).digest("hex")}`;
  }

  prose() {
    const plan = this.album.prose;
    const rows = Array.from(this.records.values());
    const brief = (row, extra = {}) => ({
      stem: row.stem, path: row.path, title: row.title, role: row.role, status: row.status, cue: row.cue,
      lead: row.lead, order: row.order, fingerprint: this.fingerprint(row.stem), ...extra,
    });
    const full = (row) => brief(row, { section: row.section, host: row.host });
    const ranks = new Map(plan.sections.map((section, index) => [section.value, index]));
    const sections = plan.sections.map((section) => {
      const here = rows.filter((row) => active(row) && row.section === section.value);
      const anchors = here.filter((row) => row.role === "anchor").sort(story);
      const nests = (row) => row.role === "fold" && anchors.some((anchor) => anchor.stem === row.host);
      return {
        ...section,
        active: here.length,
        placed: here.filter((row) => row.status === "placed").length,
        anchors: anchors.map((anchor) => brief(anchor, {
          folds: here.filter((row) => nests(row) && row.host === anchor.stem).sort(story).map((row) => brief(row)),
        })),
        loose: here.filter((row) => row.role !== "anchor" && !nests(row)).sort(story).map(full),
      };
    });
    const parkedKey = (row) => (PARKED.slice(0, 3).includes(row.status) ? row.status : "other");
    const rank = (row) => ranks.get(row.section) ?? Infinity;
    const parked = Object.fromEntries(PARKED.map((key) => [key, rows.filter((row) => !active(row) && parkedKey(row) === key)
      .sort((left, right) => (rank(left) === rank(right) ? byTitle(left, right) : rank(left) < rank(right) ? -1 : 1))
      .map(full)]));
    return {
      ...plan,
      sections,
      unsectioned: rows.filter((row) => active(row) && !ranks.has(row.section)).sort(story).map(full),
      parked,
      attention: plan.attention.filter((notice) => this.fingerprint(notice.stem) === this.records.get(notice.stem)?.print),
      counts: { ...plan.counts, active: rows.filter(active).length, placed: rows.filter((row) => row.status === "placed").length },
    };
  }

  list() {
    return JSON.stringify({ ...this.report, albums: [{ ...this.album, prose: this.prose() }, ...this.report.albums.slice(1)] });
  }

  // Someone else edits a record: no envelope, and no answer to the sheet.
  edit(stem, facts) {
    Object.assign(this.records.get(stem), facts);
  }

  move(op) {
    const row = this.records.get(op.stem);
    const peers = Array.from(this.records.values())
      .filter((item) => line(item) === line(row) && (active(item) || item.order !== null || item === row)).sort(story);
    const rest = peers.filter((item) => item !== row);
    const target = op.before || op.after;
    const at = rest.findIndex((item) => item.stem === target);
    if (target && at < 0) return { code: "order_move_not_sibling", message: `${op.stem} and ${target} are not siblings` };
    rest.splice(target ? at + (op.after ? 1 : 0) : op.first ? 0 : rest.length, 0, row);
    rest.forEach((item, index) => { item.order = (index + 1) * 10; });
    return null;
  }

  broken(before, touched) {
    const rows = Array.from(this.records.values());
    for (const stem of touched) {
      const row = this.records.get(stem);
      if (active(row) && !row.role) return { code: "prose_role_required", message: `“${row.title}” needs a role before it can be a beat` };
      const was = before.get(stem);
      if (was.role === "anchor" && active(was) && !(row.role === "anchor" && active(row))) {
        const left = rows.filter((fold) => active(fold) && fold.role === "fold" && fold.host === stem);
        if (left.length) return this.hasFolds(row, left, "keep it, or say what happens to its folds");
      }
      const apart = rows.filter((fold) => row.role === "anchor" && active(fold) && fold.role === "fold"
        && fold.host === stem && fold.section !== row.section && before.get(fold.stem).section === was.section);
      if (apart.length) return this.hasFolds(row, apart, "move its folds in the same write");
      if (active(row) && row.role === "fold" && !row.host && row.section !== null
          && rows.some((anchor) => anchor !== row && active(anchor) && anchor.role === "anchor" && anchor.section === row.section)) {
        return { code: "prose_host_required", message: `“${row.title}” would be a fold with no host` };
      }
    }
    return null;
  }

  hasFolds(anchor, folds, hint) {
    return {
      code: "prose_anchor_has_folds", hint,
      message: `“${anchor.title}” still has ${folds.length} active fold${folds.length === 1 ? "" : "s"}`,
      affected: folds.map((fold) => ({
        stem: fold.stem, path: fold.path, title: fold.title, lead: fold.lead, section: fold.section,
        fingerprint: this.fingerprint(fold.stem),
      })),
    };
  }

  update(type, stem, text) {
    const envelope = JSON.parse(text);
    const call = { type, stem, ...envelope };
    this.calls.push(call);
    const expects = envelope.expect_records || { [stem]: envelope.expect };
    const answer = (extra) => ({
      schema_version: 1, command: "update", dry_run: false, ok: true, error: null, changed: [], stem: stem || null, path: null,
      fingerprint_before: null, fingerprint_after: null, consequence: "", inverse_ops: [], properties: [], changes: [], ...extra,
    });
    const refuse = (error) => {
      call.refused = error.code;
      return answer({ ok: false, error: { field: null, hint: null, ...error } });
    };
    for (const [name, print] of Object.entries(expects)) {
      if (this.fingerprint(name) !== print) {
        return refuse({ code: "stale_record", message: `record ${type}/${name}.md changed on disk; nothing was written`, hint: "re-read it" });
      }
    }
    const before = new Map(Array.from(this.records, ([name, row]) => [name, { ...row }]));
    const prints = new Map(Array.from(this.records.keys(), (name) => [name, this.fingerprint(name)]));
    const undo = () => { this.records = before; };
    const placed = new Set();
    for (const raw of envelope.ops) {
      const op = { ...raw, stem: raw.stem || stem };
      const row = this.records.get(op.stem);
      if (!row || !(op.stem in expects)) { undo(); return refuse({ code: "bad_op", message: `no fingerprint for ${op.stem}` }); }
      if (op.op === "order.move") {
        const error = this.move(op);
        if (error) { undo(); return refuse(error); }
        continue;
      }
      const fact = FIELDS[op.field];
      if (!fact) { undo(); return refuse({ code: "unknown_field", message: op.field }); }
      if (fact === "order") placed.add(op.stem);
      const value = op.op === "field.unset" ? null : op.value;
      row[fact] = fact === "host" && value ? value.replace(/^\[\[|\]\]$/g, "").split("/").pop() : value;
    }
    const touched = envelope.ops.map((op) => op.stem || stem);
    for (const name of touched) {
      if (!placed.has(name) && line(this.records.get(name)) !== line(before.get(name))) this.records.get(name).order = null;
    }
    const error = placed.size ? null : this.broken(before, touched);
    if (error) { undo(); return refuse(error); }

    const changed = Array.from(this.records.keys()).filter((name) => this.fingerprint(name) !== prints.get(name));
    const inverse = changed.flatMap((name) => Object.entries(FIELDS)
      .filter(([, fact]) => (before.get(name)[fact] ?? null) !== (this.records.get(name)[fact] ?? null))
      .map(([field, fact]) => {
        const value = before.get(name)[fact] ?? null;
        return value === null ? { op: "field.unset", stem: name, field }
          : { op: "field.set", stem: name, field, value: fact === "host" ? `[[${type}/${value}]]` : value };
      }));
    const batch = Boolean(envelope.expect_records);
    const after = Object.fromEntries(changed.map((name) => [name, this.fingerprint(name)]));
    return answer({
      changed: batch ? [] : changed.length ? envelope.ops.map((op) => op.field) : [],
      fingerprint_before: batch ? null : expects[stem],
      fingerprint_after: batch ? null : this.fingerprint(stem),
      inverse_ops: batch ? [] : inverse.map(({ stem: name, ...op }) => op),
      ...(batch ? {
        records: Array.from(new Set([...Object.keys(expects), ...changed]), (name) => ({
          stem: name, changed: changed.includes(name) ? ["facts"] : [],
          fingerprint_before: prints.get(name), fingerprint_after: this.fingerprint(name),
        })),
        inverse: { schema_version: 1, expect_records: after, ops: inverse },
      } : {}),
      ...(this.returnsProse ? { prose: this.prose() } : {}),
    });
  }
}

module.exports = { FakeBob };
