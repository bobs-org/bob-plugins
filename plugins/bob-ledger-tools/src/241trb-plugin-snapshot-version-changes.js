// Version sheet views for every kind but Prose's own sheet: bob's
// `snapshot_diff_v1` decoded per engine, and the album family's Contents.
// Words and prose engines reuse the prose section renderer; projects and areas
// get bob's labelled line diff; the album family gets a record-level summary
// whose edited records expand into their word diff. Every glyph also has a
// word, so no change reads by color alone.
const SNAPSHOT_VERSION_RECORD_STATES = Object.freeze(["added", "edited", "moved", "removed", "unchanged"]);
const SNAPSHOT_VERSION_RECORD_MARKS = Object.freeze({
  added: ["＋", "added"],
  edited: ["✎", "edited"],
  moved: ["⇄", "moved"],
  removed: ["−", "removed"],
  unchanged: ["=", "unchanged"],
});
const SNAPSHOT_VERSION_FILE_STATES = Object.freeze(["added", "edited", "removed", "unchanged"]);

function snapshotVersionObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function snapshotVersionCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

// bob names a section `renamed` even when its title held; read that as changed.
function snapshotVersionSections(items) {
  const sections = cabinetSnapshotsDecodeSections(Array.isArray(items) ? items : []);
  if (!sections) return null;
  return Object.freeze(sections.map((section) => (section.state === "renamed" && section.from_title === section.title
    ? Object.freeze({ ...section, state: "changed" }) : section)));
}

function snapshotVersionDecodeRecord(item) {
  if (!snapshotVersionObject(item) || !SNAPSHOT_VERSION_RECORD_STATES.includes(item.state)) return null;
  if (typeof item.path !== "string" || !item.path || typeof item.title !== "string") return null;
  const sections = snapshotVersionSections(item.sections);
  if (!sections) return null;
  return Object.freeze({
    state: item.state,
    path: item.path,
    fromPath: typeof item.from_path === "string" ? item.from_path : "",
    title: item.title || item.path,
    group: Object.freeze((Array.isArray(item.group) ? item.group : []).filter((label) => typeof label === "string" && label)),
    words: snapshotVersionObject(item.words)
      ? Object.freeze({ inserted: snapshotVersionCount(item.words.inserted), deleted: snapshotVersionCount(item.words.deleted) })
      : null,
    sections,
  });
}

function snapshotVersionDecodeFiles(items) {
  const files = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!snapshotVersionObject(item) || typeof item.path !== "string" || !SNAPSHOT_VERSION_FILE_STATES.includes(item.state)) return null;
    const sections = snapshotVersionSections(item.sections);
    if (!sections) return null;
    files.push(Object.freeze({ path: item.path, role: typeof item.role === "string" ? item.role : "", state: item.state, sections }));
  }
  return Object.freeze(files);
}

// One `snapshot_diff_v1` report, decoded for the sheet, or null.
function snapshotVersionDecodeDiff(raw) {
  try {
    if (!snapshotVersionObject(raw) || raw.command !== "snapshots.diff" || raw.schema_version !== 1) return null;
    const files = snapshotVersionDecodeFiles(raw.files);
    if (!files) return null;
    const base = { engine: raw.engine, changed: raw.changed === true, files };
    if (raw.engine === "prose" || raw.engine === "words") {
      const sections = snapshotVersionSections(raw.sections);
      if (!sections || !Array.isArray(raw.unchanged)) return null;
      return Object.freeze({ ...base, sections, unchanged: Object.freeze(raw.unchanged.filter((title) => typeof title === "string")) });
    }
    if (raw.engine === "text") {
      if (!Array.isArray(raw.hunks)) return null;
      const hunks = [];
      for (const hunk of raw.hunks) {
        if (!snapshotVersionObject(hunk) || !Array.isArray(hunk.lines)) return null;
        const lines = [];
        for (const line of hunk.lines) {
          if (!snapshotVersionObject(line) || !["equal", "insert", "delete"].includes(line.tag) || typeof line.text !== "string") return null;
          lines.push(Object.freeze({ tag: line.tag, text: line.text }));
        }
        hunks.push(Object.freeze({
          fromStart: snapshotVersionCount(hunk.from_start),
          fromCount: snapshotVersionCount(hunk.from_count),
          toStart: snapshotVersionCount(hunk.to_start),
          toCount: snapshotVersionCount(hunk.to_count),
          lines: Object.freeze(lines),
        }));
      }
      const counts = snapshotVersionObject(raw.lines) ? raw.lines : {};
      return Object.freeze({
        ...base,
        label: typeof raw.label === "string" && raw.label ? raw.label : "Text diff",
        lines: Object.freeze({ inserted: snapshotVersionCount(counts.inserted), deleted: snapshotVersionCount(counts.deleted) }),
        hunks: Object.freeze(hunks),
      });
    }
    if (raw.engine === "records") {
      if (!Array.isArray(raw.records) || !snapshotVersionObject(raw.album)) return null;
      const records = [];
      for (const item of raw.records) {
        const record = snapshotVersionDecodeRecord(item);
        if (!record) return null;
        records.push(record);
      }
      const albumSections = snapshotVersionSections(raw.album.sections);
      if (!albumSections) return null;
      const summary = snapshotVersionObject(raw.summary) ? raw.summary : {};
      return Object.freeze({
        ...base,
        scope: ["album", "track", "record"].includes(raw.scope) ? raw.scope : "album",
        summary: Object.freeze(Object.fromEntries(["from", "to", "added", "edited", "moved", "removed", "unchanged"]
          .map((key) => [key, snapshotVersionCount(summary[key])]))),
        album: Object.freeze({
          path: typeof raw.album.path === "string" ? raw.album.path : "",
          title: typeof raw.album.title === "string" ? raw.album.title : "",
          state: raw.album.state === "edited" ? "edited" : "unchanged",
          sections: albumSections,
        }),
        records: Object.freeze(records),
      });
    }
    return null;
  } catch (_) {
    return null;
  }
}

function snapshotVersionClear(host) {
  host.empty?.();
  while (!host.empty && host.firstChild) host.removeChild(host.firstChild);
}

function snapshotVersionPlural(count, singular, plural) {
  return `${new Intl.NumberFormat().format(count)} ${count === 1 ? singular : plural}`;
}

function snapshotVersionWordCounts(words) {
  if (!words) return "";
  const format = (value) => new Intl.NumberFormat().format(value);
  return `+${format(words.inserted)}  −${format(words.deleted)}`;
}

// The changed sections of one note, rendered like the prose sheet's.
function snapshotVersionAppendSections(doc, parent, sections) {
  const changed = (sections || []).filter((section) => section.state !== "unchanged");
  for (const section of changed) parent.appendChild(cabinetSnapshotsRenderDiffSection(doc, section));
  return changed.length;
}

function snapshotVersionRenderText(doc, host, diff) {
  const root = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-text-diff");
  const head = cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-diff-label");
  head.appendChild(cabinetSnapshotsSheetEl(doc, "strong", "", diff.label));
  head.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-diff-counts",
    `+${snapshotVersionPlural(diff.lines.inserted, "line", "lines")}  −${snapshotVersionPlural(diff.lines.deleted, "line", "lines")}`));
  root.appendChild(head);
  for (const hunk of diff.hunks) {
    const block = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-text-hunk");
    block.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-text-hunk-head",
      `@@ −${hunk.fromStart},${hunk.fromCount} +${hunk.toStart},${hunk.toCount} @@`));
    for (const line of hunk.lines) {
      const tag = line.tag === "insert" ? "ins" : line.tag === "delete" ? "del" : "span";
      const sign = line.tag === "insert" ? "+" : line.tag === "delete" ? "−" : " ";
      const row = cabinetSnapshotsSheetEl(doc, tag, `bob-snapshot-text-line is-${line.tag}`, `${sign} ${line.text}`);
      row.setAttribute("data-line-tag", line.tag);
      block.appendChild(row);
    }
    root.appendChild(block);
  }
  host.appendChild(root);
  return root;
}

function snapshotVersionCrumb(group) {
  return (group || []).join(" › ");
}

// A disclosure row: a button that shows or hides its body. `onOpen` fills the
// body the first time it opens (a lazy record body).
function snapshotVersionDisclosure(doc, label, { open = false, onOpen = null, className = "" } = {}) {
  const item = cabinetSnapshotsSheetEl(doc, "li", `bob-snapshot-record ${className}`.trim());
  const toggle = cabinetSnapshotsSheetEl(doc, "button", "bob-snapshot-record-toggle");
  toggle.type = "button";
  const body = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-record-body");
  let filled = false;
  const set = (next) => {
    toggle.setAttribute("aria-expanded", next ? "true" : "false");
    if (next) body.removeAttribute?.("hidden");
    else body.setAttribute("hidden", "hidden");
    if (next && !filled && typeof onOpen === "function") {
      filled = true;
      try { onOpen(body); } catch (_) {}
    }
  };
  for (const part of label) toggle.appendChild(part);
  toggle.addEventListener("click", (event) => {
    event?.preventDefault?.();
    set(toggle.getAttribute("aria-expanded") !== "true");
  });
  item.appendChild(toggle);
  item.appendChild(body);
  set(open);
  return { item, toggle, body };
}

function snapshotVersionRecordLabel(doc, record) {
  const [glyph, word] = SNAPSHOT_VERSION_RECORD_MARKS[record.state];
  const parts = [];
  const mark = cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-mark", glyph);
  mark.setAttribute("aria-label", word);
  mark.title = word;
  parts.push(mark);
  parts.push(cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-title", record.title));
  const crumb = snapshotVersionCrumb(record.group);
  if (crumb) parts.push(cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-crumb", crumb));
  if (record.state === "moved" && record.fromPath) parts.push(cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-crumb", `was ${record.fromPath}`));
  const counts = snapshotVersionWordCounts(record.words);
  if (counts) parts.push(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-diff-counts", counts));
  return parts;
}

function snapshotVersionSummaryLine(diff) {
  const summary = diff.summary;
  const parts = [snapshotVersionPlural(summary.to, "record", "records")];
  for (const key of ["added", "edited", "moved", "removed", "unchanged"]) {
    if (summary[key] > 0) parts.push(`${SNAPSHOT_VERSION_RECORD_MARKS[key][0]} ${summary[key]} ${SNAPSHOT_VERSION_RECORD_MARKS[key][1]}`);
  }
  return parts.join(" · ");
}

// Changes since / in for the album family: the record-level summary in
// edition order. Unchanged records fold into the summary's count.
function snapshotVersionRenderRecords(doc, host, diff) {
  const root = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-records");
  root.setAttribute("data-scope", diff.scope);
  root.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-records-summary", snapshotVersionSummaryLine(diff)));
  if (diff.album.state === "edited") {
    const note = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-album-note");
    note.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-records-heading", `✎ Album note · ${diff.album.title || diff.album.path}`));
    snapshotVersionAppendSections(doc, note, diff.album.sections);
    root.appendChild(note);
  }
  const list = cabinetSnapshotsSheetEl(doc, "ol", "bob-snapshot-record-list");
  const single = diff.scope === "record";
  for (const record of diff.records) {
    if (record.state === "unchanged") continue;
    const expandable = record.state === "edited" && record.sections.some((section) => section.state !== "unchanged");
    if (!expandable) {
      const item = cabinetSnapshotsSheetEl(doc, "li", "bob-snapshot-record");
      const line = cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-record-line");
      for (const part of snapshotVersionRecordLabel(doc, record)) line.appendChild(part);
      item.appendChild(line);
      item.setAttribute("data-record-state", record.state);
      item.setAttribute("data-record-path", record.path);
      list.appendChild(item);
      continue;
    }
    const { item, body } = snapshotVersionDisclosure(doc, snapshotVersionRecordLabel(doc, record), { open: single });
    snapshotVersionAppendSections(doc, body, record.sections);
    item.setAttribute("data-record-state", record.state);
    item.setAttribute("data-record-path", record.path);
    list.appendChild(item);
  }
  if (list.firstChild) root.appendChild(list);
  host.appendChild(root);
  return root;
}

function snapshotVersionRenderFiles(doc, host, files) {
  const changed = (files || []).filter((file) => file.state !== "unchanged");
  if (!changed.length) return null;
  const root = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-other-files");
  root.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-records-heading", "Other kept files"));
  for (const file of changed) {
    const block = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-other-file");
    block.setAttribute("data-file-state", file.state);
    block.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-record-line", `${file.path} · ${file.role || "file"} · ${file.state}`));
    snapshotVersionAppendSections(doc, block, file.sections);
    root.appendChild(block);
  }
  host.appendChild(root);
  return root;
}

// Changes since / in, any engine.
function snapshotVersionRenderChanges(doc, host, diff, emptyMessage) {
  if (!host || !doc || !diff) return false;
  snapshotVersionClear(host);
  if (!diff.changed) {
    host.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-diff-empty", emptyMessage));
    return true;
  }
  if (diff.engine === "prose" || diff.engine === "words") {
    const sections = cabinetSnapshotsSheetEl(doc, "div", "");
    cabinetSnapshotsRenderDiff(doc, sections, diff, emptyMessage);
    host.appendChild(sections);
  } else if (diff.engine === "text") {
    snapshotVersionRenderText(doc, host, diff);
  } else if (diff.engine === "records") {
    snapshotVersionRenderRecords(doc, host, diff);
  }
  snapshotVersionRenderFiles(doc, host, diff.files);
  return true;
}

// Contents of one album-family version: its records' titles grouped as the
// edition groups them, each body fetched only when opened. `openMember(path,
// body)` fills one body.
function snapshotVersionRenderContents(doc, host, diff, { openMember = null, title = "" } = {}) {
  if (!host || !doc || !diff || diff.engine !== "records") return false;
  snapshotVersionClear(host);
  const root = cabinetSnapshotsSheetEl(doc, "div", "bob-snapshot-contents");
  root.setAttribute("data-scope", diff.scope);
  const count = snapshotVersionPlural(diff.records.length, "record", "records");
  root.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-snapshot-records-summary", title ? `${title} · ${count}` : count));
  const list = cabinetSnapshotsSheetEl(doc, "ol", "bob-snapshot-record-list");
  if (diff.album.path) {
    const label = [cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-title", diff.album.title || diff.album.path),
      cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-crumb", "album note")];
    const { item } = snapshotVersionDisclosure(doc, label, {
      className: "is-album-note",
      onOpen: (body) => openMember?.(diff.album.path, body),
    });
    item.setAttribute("data-record-path", diff.album.path);
    list.appendChild(item);
  }
  let previous = [];
  for (const record of diff.records) {
    const shared = previous.findIndex((label, index) => record.group[index] !== label);
    const from = shared < 0 ? Math.min(previous.length, record.group.length) : shared;
    for (let depth = from; depth < record.group.length; depth += 1) {
      const group = cabinetSnapshotsSheetEl(doc, "li", "bob-snapshot-contents-group", record.group[depth]);
      group.setAttribute("data-depth", String(depth));
      group.setAttribute("style", `--bob-snapshot-inert-depth: ${depth}`);
      group.setAttribute("role", "presentation");
      list.appendChild(group);
    }
    previous = record.group;
    const label = [cabinetSnapshotsSheetEl(doc, "span", "bob-snapshot-record-title", record.title)];
    const { item } = snapshotVersionDisclosure(doc, label, { onOpen: (body) => openMember?.(record.path, body) });
    item.setAttribute("data-record-path", record.path);
    item.setAttribute("style", `--bob-snapshot-inert-depth: ${record.group.length}`);
    list.appendChild(item);
  }
  root.appendChild(list);
  host.appendChild(root);
  return true;
}
