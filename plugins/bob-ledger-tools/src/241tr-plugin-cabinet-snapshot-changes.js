// Changes since / Changes in: decode bob's prose_diff_v1 JSON, fold
// unchanged sections, and mark inserts/deletes with more than color.
const CABINET_SNAPSHOTS_DIFF_VIEWS = Object.freeze(["full", "since", "in"]);
const CABINET_SNAPSHOTS_DIFF_STATES = Object.freeze([
  "unchanged", "changed", "added", "deleted", "moved", "renamed", "split",
]);
const CABINET_SNAPSHOTS_DIFF_EQUAL_LIMIT = 120;
const CABINET_SNAPSHOTS_DIFF_CONTEXT = 48;

function cabinetSnapshotsPreviousVersion(data, version) {
  if (!data || !version) return null;
  const index = data.versions.findIndex((item) => item.id === version.id);
  if (index <= 0) return null;
  return data.versions[index - 1] || null;
}

function cabinetSnapshotsDiffUnavailable(view, version, previous) {
  if (!version || version.text === "damaged") return "Bob marked this saved text as damaged.";
  if (view !== "in") return "";
  if (!previous) return "This is the first version.";
  if (previous.text === "not_kept") return "The previous version's text was not kept.";
  if (previous.text === "damaged") return "The previous version's saved text is damaged.";
  return "";
}

function cabinetSnapshotsDiffEmptyMessage(view) {
  return view === "in" ? "No changes in this version." : "No changes since this version.";
}

async function cabinetSnapshotsLiveBuffer(plugin, path) {
  const notePath = cabinetSnapshotsPath(path);
  if (!notePath) return null;
  try {
    const leaves = plugin?.app?.workspace?.getLeavesOfType?.("markdown") || [];
    for (const leaf of leaves) {
      const view = leaf?.view;
      if (view?.file?.path !== notePath) continue;
      const text = typeof view.editor?.getValue === "function" ? view.editor.getValue() : null;
      if (typeof text === "string") return text;
    }
  } catch (_) {}
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(notePath);
    if (file && typeof plugin.app.vault.cachedRead === "function") {
      const text = await plugin.app.vault.cachedRead(file);
      if (typeof text === "string") return text;
    }
  } catch (_) {}
  return null;
}

// bob's `prose_diff_v1` sections (also the shape of `snapshot_diff_v1`'s
// prose and words engines), or null when any one is malformed.
function cabinetSnapshotsDecodeSections(items) {
  try {
    if (!Array.isArray(items)) return null;
    const sections = [];
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      if (!CABINET_SNAPSHOTS_DIFF_STATES.includes(item.state) || typeof item.title !== "string") return null;
      const words = item.words && typeof item.words === "object" && !Array.isArray(item.words) ? item.words : {};
      const runs = [];
      for (const run of Array.isArray(item.runs) ? item.runs : []) {
        if (!run || typeof run !== "object" || Array.isArray(run)) return null;
        if (!["equal", "insert", "delete"].includes(run.tag) || typeof run.text !== "string") return null;
        runs.push(Object.freeze({ tag: run.tag, text: run.text }));
      }
      const toTitles = [];
      for (const title of Array.isArray(item.to_titles) ? item.to_titles : []) {
        if (typeof title !== "string") return null;
        toTitles.push(title);
      }
      sections.push(Object.freeze({
        state: item.state,
        title: item.title,
        from_title: typeof item.from_title === "string" ? item.from_title : "",
        to_titles: Object.freeze(toTitles),
        words: Object.freeze({
          inserted: Number.isInteger(words.inserted) ? words.inserted : 0,
          deleted: Number.isInteger(words.deleted) ? words.deleted : 0,
        }),
        runs: Object.freeze(runs),
      }));
    }
    return Object.freeze(sections);
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsDecodeDiff(raw) {
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.schema_version !== 1 || raw.command !== "prose.diff") return null;
    if (!Array.isArray(raw.capabilities) || !raw.capabilities.includes("prose_diff_v1")) return null;
    if (!Array.isArray(raw.sections) || !Array.isArray(raw.unchanged)) return null;
    const sections = cabinetSnapshotsDecodeSections(raw.sections);
    if (!sections) return null;
    const unchanged = [];
    for (const title of raw.unchanged) {
      if (typeof title !== "string") return null;
      unchanged.push(title);
    }
    return Object.freeze({
      sections,
      unchanged: Object.freeze(unchanged),
    });
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsDiffExtra(section) {
  if (section.state === "moved") return "moved";
  if (section.state === "renamed") return section.from_title ? `was ${section.from_title}` : "renamed";
  if (section.state === "split") {
    return section.to_titles.length > 1 ? `split into ${section.to_titles.join(" · ")}` : "split";
  }
  if (section.state === "added") return "added";
  if (section.state === "deleted") return "deleted";
  return "";
}

// Unchanged text is only context: keep whole words on the side that touches a
// change, and fold the rest.
function cabinetSnapshotsDiffRunText(run, index, runs) {
  let text = run.text;
  if (index === 0) text = text.replace(/^\s+/, "");
  if (run.tag === "delete" && runs[index + 1]?.tag === "insert") text = text.replace(/\s+$/, "");
  if (index === runs.length - 1) text = text.replace(/\s+$/, "");
  if (run.tag !== "equal" || text.length <= CABINET_SNAPSHOTS_DIFF_EQUAL_LIMIT) return text;
  const head = text.slice(0, CABINET_SNAPSHOTS_DIFF_CONTEXT).replace(/\S+$/, "").trimEnd();
  const tail = text.slice(-CABINET_SNAPSHOTS_DIFF_CONTEXT).replace(/^\S+/, "").trimStart();
  if (index === 0) return `… ${tail}`;
  if (index === runs.length - 1) return `${head} …`;
  return `${head} … ${tail}`;
}

// bob's runs start with the section's heading, which is already shown above.
function cabinetSnapshotsDiffBody(section) {
  const [first, ...rest] = section.runs;
  const heading = section.title.replace(/^\d+(?:\.\d+)*\.?\s+/, "");
  if (first?.tag !== "equal" || !heading || !first.text.trimStart().startsWith(`${heading}\n`)) return section.runs;
  return [{ tag: "equal", text: first.text.trimStart().slice(heading.length) }, ...rest];
}

function cabinetSnapshotsDiffCounts(section) {
  const inserted = new Intl.NumberFormat().format(section.words.inserted);
  const deleted = new Intl.NumberFormat().format(section.words.deleted);
  return `+${inserted}  −${deleted}`;
}

function cabinetSnapshotsRenderDiffRuns(doc, parent, runs) {
  const line = cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-diff-runs");
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    const text = cabinetSnapshotsDiffRunText(run, index, runs);
    if (!text) continue;
    if (run.tag === "delete") {
      line.appendChild(cabinetSnapshotsSheetEl(doc, "del", "bob-prose-snapshot-diff-del", text));
    } else if (run.tag === "insert") {
      line.appendChild(cabinetSnapshotsSheetEl(doc, "ins", "bob-prose-snapshot-diff-ins", text));
    } else if (typeof doc.createTextNode === "function") {
      line.appendChild(doc.createTextNode(text));
    } else {
      line.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-diff-eq", text));
    }
  }
  parent.appendChild(line);
  return line;
}

function cabinetSnapshotsRenderDiffSection(doc, section) {
  const article = cabinetSnapshotsSheetEl(doc, "article", "bob-prose-snapshot-diff-section");
  article.setAttribute("data-snapshot-diff-state", section.state);
  const heading = cabinetSnapshotsSheetEl(doc, "header", "bob-prose-snapshot-diff-heading");
  // "Opening" is bob's name for the text above the first heading.
  const title = !section.title ? section.state : section.title === "Opening" ? section.title : `## ${section.title}`;
  heading.appendChild(cabinetSnapshotsSheetEl(doc, "h3", "bob-prose-snapshot-diff-title", title));
  const meta = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-diff-meta");
  const extra = cabinetSnapshotsDiffExtra(section);
  if (extra) meta.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-diff-state", extra));
  meta.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-diff-counts", cabinetSnapshotsDiffCounts(section)));
  heading.appendChild(meta);
  article.appendChild(heading);
  if (["added", "deleted"].includes(section.state)) {
    // The whole section is the change, so its label and rule mark it once.
    // Its first line is the heading, already shown above.
    const text = section.runs.map((run) => run.text).join("").replace(/^\s*[^\n]*\n?/, "").trim();
    if (text) article.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-diff-runs", text));
  } else if (section.runs.length) {
    cabinetSnapshotsRenderDiffRuns(doc, article, cabinetSnapshotsDiffBody(section));
  }
  return article;
}

function cabinetSnapshotsRenderDiff(doc, host, diff, emptyMessage) {
  if (!host || !doc || !diff) return false;
  host.empty?.();
  while (!host.empty && host.firstChild) host.removeChild(host.firstChild);
  const changed = diff.sections.filter((section) => section.state !== "unchanged");
  if (!changed.length) {
    host.appendChild(cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-diff-empty", emptyMessage));
    return true;
  }
  const root = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-diff");
  for (const section of changed) root.appendChild(cabinetSnapshotsRenderDiffSection(doc, section));
  if (diff.unchanged.length) {
    root.appendChild(cabinetSnapshotsSheetEl(
      doc, "p", "bob-prose-snapshot-diff-unchanged", `Unchanged: ${diff.unchanged.join(" · ")}`,
    ));
  }
  host.appendChild(root);
  return true;
}
