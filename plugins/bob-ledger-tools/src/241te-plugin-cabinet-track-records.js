// Track Outline cabinet (bob-cli-tz track_card): the content cabinet for
// the track species. It reads like the Prose Card's Outline: quiet numbered
// rows, faint right-aligned measures, and muted italic section ledes. It
// lists only sections and records; each record's Notes sub-section becomes a
// faint "N notes" count. Rows jump to their headings, and the faint ↗ opens
// the source record. Never writes the vault, never spawns bob.
const TRACK_OUTLINE_CABINET_KIND = "outline";

// Last validated applies per track path: summary, count, and report
// generation, so `paintKey` and `buildBody` agree on one snapshot.
const trackOutlineLastApplies = new Map();

function trackOutlineReportState(plugin) {
  try {
    return typeof plugin?.albumReportState === "function" ? plugin.albumReportState() : null;
  } catch (_) {
    return null;
  }
}

function trackOutlineFrontmatter(plugin, path) {
  try {
    if (typeof plugin?.trackCardFrontmatterFor === "function") return plugin.trackCardFrontmatterFor(path) || {};
  } catch (_) {}
  try {
    const cache = plugin && plugin.app && plugin.app.metadataCache;
    const file = cache && typeof cache.getFileCache === "function"
      ? plugin.app.vault?.getAbstractFileByPath?.(path)
      : null;
    const entry = file && typeof cache.getFileCache === "function" ? cache.getFileCache(file) : null;
    const frontmatter = entry && entry.frontmatter;
    return frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
  } catch (_) {
    return {};
  }
}

// Raw metadata-cache snapshot for one track path: headings, links, and
// list items. Callers derive outline rows from these three arrays.
function trackOutlineCache(plugin, path) {
  try {
    const cache = plugin && plugin.app && plugin.app.metadataCache;
    const vault = plugin && plugin.app && plugin.app.vault;
    if (!cache || !vault || typeof vault.getAbstractFileByPath !== "function") {
      return { headings: [], links: [], listItems: [] };
    }
    const file = vault.getAbstractFileByPath(path);
    if (!file || typeof cache.getFileCache !== "function") return { headings: [], links: [], listItems: [] };
    const entry = cache.getFileCache(file);
    return {
      headings: entry && Array.isArray(entry.headings) ? entry.headings : [],
      links: entry && Array.isArray(entry.links) ? entry.links : [],
      listItems: entry && Array.isArray(entry.listItems) ? entry.listItems : [],
    };
  } catch (_) {
    return { headings: [], links: [], listItems: [] };
  }
}

function trackOutlineHeadingLine(heading) {
  try {
    const start = heading?.position?.start;
    if (start && Number.isInteger(start.line)) return start.line;
    if (Number.isInteger(heading?.line)) return heading.line;
  } catch (_) {}
  return null;
}

function trackOutlineItemLine(item) {
  try {
    const start = item?.position?.start;
    if (start && Number.isInteger(start.line)) return start.line;
    if (Number.isInteger(item?.line)) return item.line;
  } catch (_) {}
  return null;
}

function trackOutlineItemParent(item) {
  try {
    if (Number.isInteger(item?.parent)) return item.parent;
    const start = item?.position?.start;
    if (start && Number.isInteger(start.col)) void start;
  } catch (_) {}
  return null;
}

// Derive outline rows from cached metadata. Only strict sections and records
// become rows; every record-internal heading stays out (body_headings = hide).
// A body heading titled exactly `Notes`, one level below its record, feeds
// that record's note count instead of becoming a row. When the strict pass
// finds no section or record on a page that has member headings (a
// hand-edited or old-format page), fall back to today's loose member rows
// minus headings titled exactly `Notes`. Returns a frozen flat list in
// document order with outline depths (1 for top-level rows, +1 per enclosing
// section), record note counts, and section member counts.
function trackOutlineRows(headings, links, frontmatter, listItems) {
  try {
    if (typeof trackCardMemberRows !== "function") return Object.freeze([]);
    const base = trackCardMemberRows(headings, links, frontmatter) || [];
    const ordered = (Array.isArray(headings) ? headings : [])
      .filter((heading) => heading && Number.isInteger(Number(heading.level))
        && Number(heading.level) >= 2 && Number(heading.level) <= 6)
      .slice()
      .sort((left, right) => {
        const leftLine = trackOutlineHeadingLine(left);
        const rightLine = trackOutlineHeadingLine(right);
        const leftValue = leftLine === null ? Number.POSITIVE_INFINITY : leftLine;
        const rightValue = rightLine === null ? Number.POSITIVE_INFINITY : rightLine;
        return leftValue - rightValue;
      });
    const headingByLine = new Map();
    for (const heading of ordered) {
      const line = trackOutlineHeadingLine(heading);
      if (line === null || headingByLine.has(line)) continue;
      headingByLine.set(line, heading);
    }
    const strictOf = (row) => {
      try {
        if (typeof trackCardStrictHeadingKind !== "function") return "body";
        const heading = headingByLine.get(row.line);
        if (!heading) return "body";
        return trackCardStrictHeadingKind(heading, Array.isArray(headings) ? headings : [], links);
      } catch (_) {
        return "body";
      }
    };
    let candidates = [];
    for (const row of Array.isArray(base) ? base : []) {
      if (!row || !Number.isInteger(row.line)) continue;
      const strictKind = strictOf(row);
      if (strictKind !== "section" && strictKind !== "record") continue;
      candidates.push({ row, kind: strictKind });
    }
    if (candidates.length === 0 && Array.isArray(base) && base.length > 0) {
      for (const row of base) {
        if (!row || !Number.isInteger(row.line)) continue;
        if (String(row.title || "").trim() === "Notes") continue;
        const kind = row.kind === "section" ? "section" : "record";
        candidates.push({ row, kind });
      }
    }
    if (candidates.length === 0) return Object.freeze([]);
    // Notes ranges: for each record candidate, the first `Notes` heading one
    // level below it, up to the next heading of any level. One linear merge
    // over line-sorted headings and top-level list items counts every record.
    const notesByRecord = new Map();
    try {
      const allLines = ordered
        .map((heading) => trackOutlineHeadingLine(heading))
        .filter((line) => line !== null)
        .sort((a, b) => a - b);
      const notesHeadings = ordered.filter((heading) => {
        try {
          const text = typeof heading.heading === "string" ? heading.heading.trim() : "";
          return text === "Notes";
        } catch (_) {
          return false;
        }
      });
      const ranges = [];
      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        if (!candidate || candidate.kind !== "record") continue;
        const recordLine = candidate.row.line;
        const recordLevel = Number(candidate.row.level);
        const nextCandidateLine = index + 1 < candidates.length
          ? candidates[index + 1].row.line
          : Number.POSITIVE_INFINITY;
        let notesLine = null;
        let notesLevel = null;
        for (const notes of notesHeadings) {
          const line = trackOutlineHeadingLine(notes);
          if (line === null || line <= recordLine || line >= nextCandidateLine) continue;
          const level = Number(notes.level);
          if (level !== recordLevel + 1) continue;
          if (notesLine === null || line < notesLine) {
            notesLine = line;
            notesLevel = level;
          }
        }
        if (notesLine === null) {
          notesByRecord.set(index, 0);
          continue;
        }
        void notesLevel;
        let end = Number.POSITIVE_INFINITY;
        for (const line of allLines) {
          if (line > notesLine) {
            end = line;
            break;
          }
        }
        ranges.push({ index, start: notesLine, end });
      }
      ranges.sort((a, b) => a.start - b.start);
      const tops = (Array.isArray(listItems) ? listItems : [])
        .map((item) => ({ line: trackOutlineItemLine(item), parent: item?.parent }))
        .filter((item) => item.line !== null && item.parent < 0)
        .sort((a, b) => a.line - b.line);
      let cursor = 0;
      const counts = new Map();
      for (const range of ranges) counts.set(range.index, 0);
      const active = [];
      let rangeCursor = 0;
      // Both ranges and items are line-sorted: sweep once, keeping the open
      // ranges whose (start, end) window holds the current item line.
      const sortedRanges = ranges.slice().sort((a, b) => a.start - b.start);
      for (const item of tops) {
        while (rangeCursor < sortedRanges.length && sortedRanges[rangeCursor].start < item.line) {
          active.push(sortedRanges[rangeCursor]);
          rangeCursor += 1;
        }
        for (let activeIndex = active.length - 1; activeIndex >= 0; activeIndex -= 1) {
          if (active[activeIndex].end <= item.line) active.splice(activeIndex, 1);
        }
        for (const open of active) {
          if (item.line > open.start && item.line < open.end) {
            counts.set(open.index, (counts.get(open.index) || 0) + 1);
          }
        }
        void cursor;
      }
      for (const [index, count] of counts) notesByRecord.set(index, count);
      for (let index = 0; index < candidates.length; index += 1) {
        if (candidates[index] && candidates[index].kind === "record" && !notesByRecord.has(index)) {
          notesByRecord.set(index, 0);
        }
      }
    } catch (_) {}
    // Tree with a section stack, then a flat document-order list with outline
    // depths: 1 for top-level rows, +1 per enclosing section.
    const root = { children: [] };
    const stack = [];
    for (const candidate of candidates) {
      const row = candidate.row;
      const kind = candidate.kind;
      if (kind === "section") {
        while (stack.length && stack[stack.length - 1].row.level >= row.level) stack.pop();
        const node = { row, kind, children: [] };
        const parent = stack[stack.length - 1] || root;
        parent.children.push(node);
        stack.push(node);
      } else {
        while (stack.length && stack[stack.length - 1].row.level >= row.level) stack.pop();
        const parent = stack[stack.length - 1] || root;
        parent.children.push({ row, kind, children: [] });
      }
    }
    const flat = [];
    const emit = (nodes, depth) => {
      for (const node of nodes) {
        flat.push({ node, depth });
        if (node.kind === "section" && Array.isArray(node.children) && node.children.length) {
          emit(node.children, depth + 1);
        } else if (node.kind === "record" && Array.isArray(node.children) && node.children.length) {
          // Records never own children in the hide branch, but keep the walk
          // total in case a future branch nests under them.
          emit(node.children, depth + 1);
        }
      }
    };
    emit(root.children, 1);
    const recordCounts = new Map();
    const countRecords = (node) => {
      let total = 0;
      for (const child of Array.isArray(node.children) ? node.children : []) {
        if (child.kind === "record") total += 1;
        if (child.kind === "section") total += countRecords(child);
      }
      return total;
    };
    const sectionCounts = new Map();
    const walkSections = (nodes) => {
      for (const node of nodes) {
        if (node.kind === "section") {
          sectionCounts.set(node, countRecords(node));
          walkSections(node.children || []);
        }
      }
    };
    walkSections(root.children);
    const rows = flat.map(({ node, depth }, flatIndex) => {
      const row = node.row;
      const kind = node.kind;
      const candidateIndex = candidates.findIndex((candidate) => candidate.row === row);
      const noteCount = kind === "record" ? (notesByRecord.get(candidateIndex) || 0) : 0;
      const memberCount = kind === "section" ? (sectionCounts.get(node) || 0) : 0;
      return Object.freeze({
        title: row.title,
        number: row.number || null,
        line: row.line,
        level: row.level,
        depth,
        kind,
        occurrence: row.occurrence,
        headingIndex: row.headingIndex,
        linkText: row.linkText || "",
        noteCount,
        memberCount,
        flatIndex,
      });
    });
    return Object.freeze(rows);
  } catch (_) {
    return Object.freeze([]);
  }
}

function trackOutlineHeadings(plugin, path, frontmatter = null) {
  try {
    const cache = trackOutlineCache(plugin, path);
    if (typeof trackOutlineRows !== "function") return [];
    return trackOutlineRows(cache.headings, cache.links, frontmatter, cache.listItems);
  } catch (_) {
    return [];
  }
}

// The provider applies result for one track card, or null when no cabinet
// applies. Synchronous over confirmed model and cached reports only.
function trackOutlineAppliesFor(plugin, context = {}) {
  try {
    const path = typeof context.path === "string" ? context.path : "";
    if (!path) return null;
    if (String(context.species || "") !== "track") return null;
    const suppliedFrontmatter = context.frontmatter && typeof context.frontmatter === "object" && !Array.isArray(context.frontmatter)
      ? context.frontmatter
      : null;
    // The shared cabinet stack supplies `{}` when a card adapter has not
    // forwarded frontmatter. Treat that placeholder as absent so Track Card
    // identity comes from the metadata cache instead of rejecting the page.
    const frontmatter = suppliedFrontmatter && Object.keys(suppliedFrontmatter).length > 0
      ? suppliedFrontmatter
      : trackOutlineFrontmatter(plugin, path);
    const state = trackOutlineReportState(plugin);
    const report = state && state.report ? state.report : null;
    const sourceText = typeof context.source === "string" && context.source
      ? context.source
      : (() => {
        try {
          return plugin && plugin.trackCardSourceCache instanceof Map
            ? plugin.trackCardSourceCache.get(path) || ""
            : "";
        } catch (_) {
          return "";
        }
      })();
    const model = typeof trackCardModel === "function"
      ? trackCardModel({ path, frontmatter, report, sourceText })
      : null;
    if (!model) return null;
    // Empty tracks are valid pages with a teaching strip, not errors: an
    // empty catalog gets no cabinet.
    if (model.isEmpty === true) return null;
    const rows = trackOutlineHeadings(plugin, path, frontmatter);
    const recordRows = rows.filter((row) => row && row.kind === "record");
    const sectionRows = rows.filter((row) => row && row.kind === "section");
    const reportCount = Number.isInteger(model.count) && model.count > 0 ? model.count : 0;
    const count = reportCount || recordRows.length;
    if (rows.length === 0 && count === 0) return null;
    const plural = typeof model.plural === "string" && model.plural.trim() ? model.plural.trim() : "records";
    const singular = typeof model.singular === "string" && model.singular.trim()
      ? model.singular.trim().toLowerCase()
      : "record";
    const unit = count === 1 ? singular : plural;
    let summary = `${count} ${unit}`;
    if (sectionRows.length > 0) {
      const subtrackUnit = sectionRows.length === 1 ? "subtrack" : "subtracks";
      summary += ` · ${sectionRows.length} ${subtrackUnit}`;
    }
    const record = {
      summary,
      count,
      rows,
      plural,
      singular,
      state: model.state || "unknown",
      generation: state && state.reportGeneration != null ? String(state.reportGeneration) : "",
      stale: Boolean(state && state.stale),
    };
    trackOutlineLastApplies.set(path, record);
    const result = { summary: record.summary, count: record.count };
    if (record.state === "edited") {
      result.attention = {
        icon: "✎",
        word: "edited",
        title: "Edited by hand — bob will not overwrite this page; delete it to regenerate",
      };
    }
    return result;
  } catch (_) {
    return null;
  }
}

function trackOutlinePaintKeyFor(plugin, path) {
  try {
    const record = trackOutlineLastApplies.get(path);
    const state = trackOutlineReportState(plugin);
    const generation = (record && record.generation)
      || (state && state.reportGeneration != null ? String(state.reportGeneration) : "-");
    const stale = record ? record.stale === true : Boolean(state && state.stale);
    const rows = record && Array.isArray(record.rows)
      ? record.rows.map((row) => `${row.kind}:${row.line == null ? "-" : row.line}:${row.kind === "record" ? row.noteCount || 0 : row.memberCount || 0}`).join("|")
      : "pending";
    const digest = `s${record ? record.summary : "-"} c${record ? record.count : "-"} ${record ? record.state : "-"}`;
    return `${digest} rows:${rows} r${generation} ${stale ? "stale" : "fresh"}`;
  } catch (_) {
    return "pending";
  }
}

function trackOutlineRowDescription(plugin, row) {
  try {
    if (!row || row.kind !== "section") return "";
    const raw = String(row.linkText || "").trim();
    if (!raw) return "";
    const path = /\.md$/i.test(raw) ? raw : `${raw}.md`;
    const parsed = typeof trackCardParsePath === "function" ? trackCardParsePath(path) : null;
    if (!parsed) return "";
    const state = trackOutlineReportState(plugin);
    const report = state && state.report ? state.report : null;
    const entry = typeof trackCardAlbumEntry === "function" ? trackCardAlbumEntry(report, parsed.stem) : null;
    const albumFm = typeof trackCardAlbumFrontmatter === "function"
      ? trackCardAlbumFrontmatter({
        metadataCache: plugin?.app?.metadataCache,
        vault: plugin?.app?.vault,
      }, parsed.stem)
      : {};
    const isCurrent = Boolean(entry);
    if (typeof trackCardChoiceDescription === "function") {
      return trackCardChoiceDescription(albumFm, entry, parsed.field, parsed.value, isCurrent, null) || "";
    }
    if (typeof albumChoiceDescription === "function") {
      return albumChoiceDescription({
        frontmatter: albumFm,
        report: isCurrent ? entry : null,
        reportCurrent: isCurrent,
      }, parsed.field, parsed.value) || "";
    }
    return "";
  } catch (_) {
    return "";
  }
}

function trackOutlineMeasureText(row, plural, singular) {
  try {
    if (!row) return "";
    if (row.kind === "record") {
      const count = Number(row.noteCount) || 0;
      if (count <= 0) return "";
      return count === 1 ? "1 note" : `${count} notes`;
    }
    const members = Number(row.memberCount) || 0;
    if (members <= 0) return "";
    const unit = members === 1 ? (singular || "record") : (plural || "records");
    return `${members} ${unit}`;
  } catch (_) {
    return "";
  }
}

// One outline row: <a role="link" tabindex="0"> on the prose four-column
// grid (number · title · measure · ↗). Bound with propertyCardKitBindKeys
// (Enter/Space), exactly as proseNoteCardBindJump does, so Ctrl+L link hints
// label every row. No button chrome remains.
function trackOutlineRowEl(doc, row, plugin = null, numberedPage = false, plural = "", singular = "") {
  try {
    const item = doc.createElement("a");
    item.setAttribute("class", "bob-cabinet-row bob-track-outline-row");
    item.setAttribute("role", "link");
    item.setAttribute("tabindex", "0");
    item.setAttribute("data-kind", row.kind === "section" ? "section" : "record");
    item.setAttribute("data-depth", String(Number.isInteger(row.depth) ? row.depth : 1));
    item.setAttribute("data-heading-level", String(Number.isInteger(row.level) ? row.level : 2));
    if (Number.isInteger(row.line)) item.setAttribute("data-source-line", String(row.line));
    if (Number.isInteger(row.occurrence)) item.setAttribute("data-occurrence", String(row.occurrence));
    const labelNumber = numberedPage && row.number ? String(row.number) : "";
    const labelTitle = String(row.title || "");
    let aria = `Jump to ${labelNumber ? `${labelNumber} ` : ""}${labelTitle}`;
    if (row.kind === "record" && Number(row.noteCount) > 0) {
      aria += `, ${row.noteCount} note${row.noteCount === 1 ? "" : "s"}`;
    }
    item.setAttribute("aria-label", aria);
    if (numberedPage) {
      const number = doc.createElement("span");
      number.setAttribute("class", "bob-track-outline-number");
      if (row.number) {
        number.setAttribute("data-number", row.number);
        number.appendChild(doc.createTextNode(row.number));
      } else {
        number.setAttribute("aria-hidden", "true");
        number.setAttribute("class", "bob-track-outline-number is-empty");
      }
      item.appendChild(number);
    }
    const title = doc.createElement("span");
    title.setAttribute("class", "bob-track-outline-title");
    if (labelTitle) title.appendChild(doc.createTextNode(labelTitle));
    item.appendChild(title);
    const description = trackOutlineRowDescription(plugin, row);
    if (description) {
      const lede = doc.createElement("span");
      lede.setAttribute("class", "bob-track-outline-summary");
      lede.setAttribute("title", description);
      lede.appendChild(doc.createTextNode(description));
      item.appendChild(lede);
    }
    const measure = trackOutlineMeasureText(row, plural, singular);
    const measureEl = doc.createElement("span");
    measureEl.setAttribute("class", "bob-track-outline-measure");
    if (measure) {
      measureEl.appendChild(doc.createTextNode(measure));
      if (row.kind === "record") {
        measureEl.setAttribute("title", `${row.noteCount} note${row.noteCount === 1 ? "" : "s"} on this record`);
      }
    } else {
      measureEl.setAttribute("aria-hidden", "true");
    }
    item.appendChild(measureEl);
    let open = null;
    if (typeof row.linkText === "string" && row.linkText.trim()) {
      open = doc.createElement("a");
      open.setAttribute("class", "bob-track-outline-open internal-link");
      open.setAttribute("data-href", row.linkText);
      open.setAttribute("href", row.linkText);
      open.setAttribute("aria-label", `Open ${labelTitle || (row.kind === "section" ? "section" : "record")} in its source note`);
      open.setAttribute("title", `Open ${labelTitle || "record"}`);
      open.appendChild(doc.createTextNode("↗"));
      item.appendChild(open);
    }
    return { item, open };
  } catch (_) {
    return null;
  }
}

function trackOutlineScrollReading(container, row, readingScope = null) {
  try {
    const mountedScope = container && typeof container.closest === "function"
      ? container.closest(".markdown-preview-view")
      : null;
    const explicitScope = readingScope && typeof readingScope.querySelectorAll === "function"
      && readingScope.isConnected !== false
      ? readingScope
      : null;
    const want = String(row.title || "").trim().toLocaleLowerCase();
    if (!want) return false;
    const level = Number.isInteger(row.level) && row.level >= 2 && row.level <= 6 ? row.level : 2;
    const fallback = typeof document !== "undefined" ? document : null;
    const scopes = [mountedScope, explicitScope, fallback].filter((scope, index, all) =>
      scope && scope.isConnected !== false && typeof scope.querySelectorAll === "function" && all.indexOf(scope) === index);
    let heading = null;
    for (const scope of scopes) {
      const headings = Array.from(scope.querySelectorAll(`h${level}`) || []);
      const matches = headings.filter((candidate) => String(candidate.textContent || "").trim().toLocaleLowerCase() === want);
      const indexed = Number.isInteger(row.headingIndex) ? headings[row.headingIndex] : null;
      if (indexed && String(indexed.textContent || "").trim().toLocaleLowerCase() === want) {
        heading = indexed;
      } else {
        const occurrence = Number.isInteger(row.occurrence) && row.occurrence > 0 ? row.occurrence : 1;
        heading = matches[occurrence - 1] || null;
      }
      if (heading) break;
    }
    if (!heading) return false;
    if (typeof heading.scrollIntoView === "function") heading.scrollIntoView({ block: "start" });
    return true;
  } catch (_) {}
  return false;
}

// Rebuild the chapter's outline from source heading levels. A section owns
// the following deeper headings until a sibling or ancestor heading starts.
function trackOutlineMemberTree(rows) {
  try {
    const root = { children: [] };
    const sectionStack = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || !Number.isInteger(row.level)) continue;
      if (row.kind === "section") {
        while (sectionStack.length && sectionStack[sectionStack.length - 1].row.level >= row.level) sectionStack.pop();
        const node = { row, children: [] };
        const parent = sectionStack[sectionStack.length - 1] || root;
        parent.children.push(node);
        sectionStack.push(node);
      } else {
        while (sectionStack.length && sectionStack[sectionStack.length - 1].row.level >= row.level) sectionStack.pop();
        const parent = sectionStack[sectionStack.length - 1] || root;
        parent.children.push({ row, children: [] });
      }
    }
    return root.children;
  } catch (_) {
    return [];
  }
}

function trackOutlineBindJump(node, handler) {
  try {
    if (typeof propertyCardKitBindKeys === "function") {
      try { node.setAttribute?.("role", "link"); } catch (_) {}
      try { node.setAttribute?.("tabindex", "0"); } catch (_) {}
      node.addEventListener?.("click", (event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        try { handler(event); } catch (_) {}
      });
      propertyCardKitBindKeys(node, handler);
      return;
    }
  } catch (_) {}
  try {
    if (typeof proseNoteCardBindJump === "function") {
      proseNoteCardBindJump(node, handler);
      return;
    }
  } catch (_) {}
  try {
    node.addEventListener?.("click", (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      try { handler(event); } catch (_) {}
    });
  } catch (_) {}
}

function trackOutlineJumpLive(view, row) {
  try {
    if (!view || typeof view.dispatch !== "function" || !view.state) return false;
    if (!Number.isInteger(row.line) || row.line < 0) return false;
    const doc = view.state.doc;
    const line = doc && typeof doc.line === "function" ? doc.line(Math.min(row.line + 1, doc.lines)) : null;
    if (!line) return false;
    const pos = line.from;
    view.dispatch({ selection: { anchor: pos, head: pos }, scrollIntoView: true });
    return true;
  } catch (_) {
    return false;
  }
}

// Build the Outline cabinet as one flat prose-style list. Clicking a row
// scrolls to its heading in Reading; in Live Preview it moves the cursor.
function trackOutlineBuildBody(plugin, options = {}) {
  const doc = options.doc || null;
  const container = options.container || null;
  const path = typeof options.path === "string" ? options.path : "";
  const view = options.view || null;
  const readingScope = options.readingScope || null;
  try {
    if (!plugin || !doc || !container || !path) return;
    const record = trackOutlineLastApplies.get(path);
    const rows = (record && Array.isArray(record.rows) ? record.rows : null)
      || trackOutlineHeadings(plugin, path);
    const plural = (record && typeof record.plural === "string" && record.plural) || "records";
    const singular = (record && typeof record.singular === "string" && record.singular) || "record";
    const list = doc.createElement("div");
    const numberedPage = trackCardNumberingEnabled(trackOutlineFrontmatter(plugin, path));
    list.setAttribute("class", `bob-track-outline-list${numberedPage ? " is-numbered" : ""}`);
    list.setAttribute("role", "list");
    if (!rows.length) {
      const empty = doc.createElement("div");
      empty.setAttribute("class", "bob-track-outline-empty");
      empty.appendChild(doc.createTextNode("No record sections yet — sync the album to fill this track."));
      list.appendChild(empty);
    }
    const onJump = (row, event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        let reading = false;
        try {
          const activeView = plugin?.app?.workspace?.activeLeaf?.view || null;
          reading = view?.getMode?.() === "preview"
            || (activeView?.file?.path === path && activeView?.getMode?.() === "preview");
        } catch (_) {}
        const previewScope = readingScope || (reading ? view?.previewMode?.containerEl : null);
        const inReading = Boolean(
          reading
          || readingScope
          || previewScope?.matches?.(".markdown-preview-view")
          || previewScope?.closest?.(".markdown-preview-view")
          || container?.closest?.(".markdown-preview-view"),
        );
        const inLivePreview = Boolean(
          container?.closest?.(".markdown-source-view"),
        );
        try {
          if (!inReading && inLivePreview && view && typeof view.dispatch === "function"
            && trackOutlineJumpLive(view, row)) {
            return;
          }
        } catch (_) {}
        trackOutlineScrollReading(container, row, previewScope);
      };
    const onOpen = (row, event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        try { event?.stopPropagation?.(); } catch (_) {}
        try { void plugin.trackCardOpenTarget?.({ linkText: row.linkText }, path, event); } catch (_) {}
      };
    for (const row of rows) {
      const built = trackOutlineRowEl(doc, row, plugin, numberedPage, plural, singular);
      if (!built) continue;
      trackOutlineBindJump(built.item, (event) => onJump(row, event));
      built.open?.addEventListener?.("click", (event) => onOpen(row, event));
      list.appendChild(built.item);
    }
    container.appendChild(list);
  } catch (_) {}
}

// Release one track body snapshot. The rows hold no claims: the card host
// owns the `[!track]` absorption claim, so bodies release by dropping.
function trackOutlineReleaseBody(view, path) {
  try {
    if (typeof view !== "undefined" && view !== null) void view;
    return trackOutlineLastApplies.delete(path);
  } catch (_) {
    return false;
  }
}

function trackOutlineReleasePlugin(plugin) {
  let count = 0;
  try {
    for (const path of Array.from(trackOutlineLastApplies.keys())) {
      if (trackOutlineLastApplies.delete(path)) count += 1;
    }
  } catch (_) {}
  try {
    if (plugin && plugin.trackOutlineUnregister) {
      const unregister = plugin.trackOutlineUnregister;
      plugin.trackOutlineUnregister = null;
      if (typeof unregister === "function" && unregister() === true) count += 1;
    } else if (typeof propertyCardCabinetProvidersReleasePlugin === "function" && plugin) {
      count += propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
  return count;
}
