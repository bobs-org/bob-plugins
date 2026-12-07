// Track Records cabinet (bob-cli-tz track_card): the content cabinet for
// the track species. Rows are the page's H2 member sections from the
// metadata cache, in document order; the header summary is the tally. Click
// a row to scroll to the section (and in Live Preview, move the cursor
// there). Never writes the vault, never spawns bob.
const TRACK_RECORDS_CABINET_KIND = "track-records";

// Last validated applies per track path: summary, count, and report
// generation, so `paintKey` and `buildBody` agree on one snapshot.
const trackRecordsLastApplies = new Map();

function trackRecordsReportState(plugin) {
  try {
    return typeof plugin?.albumReportState === "function" ? plugin.albumReportState() : null;
  } catch (_) {
    return null;
  }
}

function trackRecordsFrontmatter(plugin, path) {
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

function trackRecordsHeadings(plugin, path, frontmatter = null) {
  try {
    const cache = plugin && plugin.app && plugin.app.metadataCache;
    const vault = plugin && plugin.app && plugin.app.vault;
    if (!cache || !vault || typeof vault.getAbstractFileByPath !== "function") return [];
    const file = vault.getAbstractFileByPath(path);
    if (!file || typeof cache.getFileCache !== "function") return [];
    const entry = cache.getFileCache(file);
    const headings = entry && Array.isArray(entry.headings) ? entry.headings : [];
    const links = entry && Array.isArray(entry.links) ? entry.links : [];
    return typeof trackCardMemberRows === "function" ? trackCardMemberRows(headings, links, frontmatter) : [];
  } catch (_) {
    return [];
  }
}

// The provider applies result for one track card, or null when no cabinet
// applies. Synchronous over confirmed model and cached reports only.
function trackRecordsAppliesFor(plugin, context = {}) {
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
      : trackRecordsFrontmatter(plugin, path);
    const state = trackRecordsReportState(plugin);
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
    const rows = trackRecordsHeadings(plugin, path, frontmatter);
    const reportCount = Number.isInteger(model.count) && model.count > 0 ? model.count : 0;
    if (rows.length === 0 && reportCount === 0) return null;
    const record = {
      summary: model.dek || "Records",
      count: reportCount || rows.length,
      rows,
      state: model.state || "unknown",
      generation: state && state.reportGeneration != null ? String(state.reportGeneration) : "",
      stale: Boolean(state && state.stale),
    };
    trackRecordsLastApplies.set(path, record);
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

function trackRecordsPaintKeyFor(plugin, path) {
  try {
    const record = trackRecordsLastApplies.get(path);
    const state = trackRecordsReportState(plugin);
    const generation = (record && record.generation)
      || (state && state.reportGeneration != null ? String(state.reportGeneration) : "-");
    const stale = record ? record.stale === true : Boolean(state && state.stale);
    const rows = record && Array.isArray(record.rows)
      ? record.rows.map((row) => `${row.title}#${row.line == null ? "-" : row.line}`).join("|")
      : "pending";
    const digest = `s${record ? record.summary : "-"} c${record ? record.count : "-"} ${record ? record.state : "-"}`;
    return `${digest} rows:${rows} r${generation} ${stale ? "stale" : "fresh"}`;
  } catch (_) {
    return "pending";
  }
}

function trackRecordsRowDescription(plugin, row) {
  try {
    if (!row || row.kind !== "section") return "";
    const raw = String(row.linkText || "").trim();
    if (!raw) return "";
    const path = /\.md$/i.test(raw) ? raw : `${raw}.md`;
    const parsed = typeof trackCardParsePath === "function" ? trackCardParsePath(path) : null;
    if (!parsed) return "";
    const state = trackRecordsReportState(plugin);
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

function trackRecordsRowEl(doc, row, plugin = null, numberedPage = false) {
  try {
    const item = doc.createElement("div");
    item.setAttribute("class", "bob-cabinet-row bob-track-records-row");
    item.setAttribute("role", "listitem");
    item.setAttribute("data-kind", row.kind === "section" ? "section" : "record");
    item.setAttribute("data-depth", String(Number.isInteger(row.depth) ? row.depth : 0));
    item.setAttribute("data-heading-level", String(Number.isInteger(row.level) ? row.level : 2));
    if (Number.isInteger(row.line)) item.setAttribute("data-source-line", String(row.line));
    if (Number.isInteger(row.occurrence)) item.setAttribute("data-occurrence", String(row.occurrence));
    if (numberedPage) {
      const number = doc.createElement("span");
      number.setAttribute("class", "bob-track-records-number");
      if (row.number) {
        number.setAttribute("data-number", row.number);
        number.appendChild(doc.createTextNode(row.number));
      } else {
        number.setAttribute("aria-hidden", "true");
        number.setAttribute("class", "bob-track-records-number is-empty");
      }
      item.appendChild(number);
    }
    const button = doc.createElement("button");
    button.setAttribute("type", "button");
    button.setAttribute("class", "bob-track-records-link");
    if (row.title) button.setAttribute("title", row.title);
    if (row.title) button.appendChild(doc.createTextNode(row.title));
    const description = trackRecordsRowDescription(plugin, row);
    const copy = doc.createElement("div");
    copy.setAttribute("class", "bob-track-records-copy");
    copy.appendChild(button);
    if (description) {
      const lede = doc.createElement("span");
      lede.setAttribute("class", "bob-track-records-lede");
      lede.setAttribute("title", description);
      lede.appendChild(doc.createTextNode(description));
      copy.appendChild(lede);
      item.classList?.add?.("has-lede");
    }
    item.appendChild(copy);
    let open = null;
    if (typeof row.linkText === "string" && row.linkText.trim()) {
      open = doc.createElement("a");
      open.setAttribute("class", "bob-track-records-open internal-link");
      open.setAttribute("data-href", row.linkText);
      open.setAttribute("href", row.linkText);
      open.setAttribute("aria-label", `Open ${row.title || (row.kind === "section" ? "section" : "record")} in its source note`);
      open.setAttribute("title", `Open ${row.title || "record"}`);
      open.appendChild(doc.createTextNode("↗"));
      item.appendChild(open);
    }
    return { item, button, open };
  } catch (_) {
    return null;
  }
}

function trackRecordsScrollReading(container, row, readingScope = null) {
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
function trackRecordsMemberTree(rows) {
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

function trackRecordsAppendMemberNode(parent, doc, node, onJump, onOpen, plugin = null, numberedPage = false) {
  try {
    const row = node && node.row ? node.row : null;
    if (!row) return;
    if (row.kind === "section") {
      const group = doc.createElement("div");
      group.setAttribute("class", "bob-track-records-section");
      group.setAttribute("data-heading-level", String(row.level || 2));
      const built = trackRecordsRowEl(doc, row, plugin, numberedPage);
      if (built) {
        built.item.classList?.add?.("bob-track-records-section-row");
        built.button.addEventListener?.("click", (event) => onJump(row, event));
        built.open?.addEventListener?.("click", (event) => onOpen(row, event));
        group.appendChild(built.item);
      }
      const children = Array.isArray(node.children) ? node.children : [];
      if (children.length) {
        const nested = doc.createElement("div");
        nested.setAttribute("class", "bob-track-records-children");
        nested.setAttribute("role", "list");
        for (const child of children) trackRecordsAppendMemberNode(nested, doc, child, onJump, onOpen, plugin, numberedPage);
        group.appendChild(nested);
      }
      parent.appendChild(group);
      return;
    }
    const built = trackRecordsRowEl(doc, row, plugin, numberedPage);
    if (!built) return;
    built.button.addEventListener?.("click", (event) => onJump(row, event));
    built.open?.addEventListener?.("click", (event) => onOpen(row, event));
    parent.appendChild(built.item);
  } catch (_) {}
}

function trackRecordsJumpLive(view, row) {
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

// Build the Records cabinet as the same nested chapter outline. Clicking a
// row scrolls to its heading in Reading; in Live Preview it moves the cursor.
function trackRecordsBuildBody(plugin, options = {}) {
  const doc = options.doc || null;
  const container = options.container || null;
  const path = typeof options.path === "string" ? options.path : "";
  const view = options.view || null;
  const readingScope = options.readingScope || null;
  try {
    if (!plugin || !doc || !container || !path) return;
    const record = trackRecordsLastApplies.get(path);
    const rows = (record && Array.isArray(record.rows) ? record.rows : null)
      || trackRecordsHeadings(plugin, path);
    const list = doc.createElement("div");
    const numberedPage = trackCardNumberingEnabled(trackRecordsFrontmatter(plugin, path));
    list.setAttribute("class", `bob-track-records-list${numberedPage ? " is-numbered" : ""}`);
    list.setAttribute("role", "list");
    if (!rows.length) {
      const empty = doc.createElement("div");
      empty.setAttribute("class", "bob-track-records-empty");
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
            && trackRecordsJumpLive(view, row)) {
            return;
          }
        } catch (_) {}
        trackRecordsScrollReading(container, row, previewScope);
      };
    const onOpen = (row, event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        try { event?.stopPropagation?.(); } catch (_) {}
        try { void plugin.trackCardOpenTarget?.({ linkText: row.linkText }, path, event); } catch (_) {}
      };
    for (const node of trackRecordsMemberTree(rows)) trackRecordsAppendMemberNode(list, doc, node, onJump, onOpen, plugin, numberedPage);
    container.appendChild(list);
  } catch (_) {}
}

// Release one track body snapshot. The rows hold no claims: the card host
// owns the `[!track]` absorption claim, so bodies release by dropping.
function trackRecordsReleaseBody(view, path) {
  try {
    if (typeof view !== "undefined" && view !== null) void view;
    return trackRecordsLastApplies.delete(path);
  } catch (_) {
    return false;
  }
}

function trackRecordsReleasePlugin(plugin) {
  let count = 0;
  try {
    for (const path of Array.from(trackRecordsLastApplies.keys())) {
      if (trackRecordsLastApplies.delete(path)) count += 1;
    }
  } catch (_) {}
  try {
    if (plugin && plugin.trackRecordsUnregister) {
      const unregister = plugin.trackRecordsUnregister;
      plugin.trackRecordsUnregister = null;
      if (typeof unregister === "function" && unregister() === true) count += 1;
    } else if (typeof propertyCardCabinetProvidersReleasePlugin === "function" && plugin) {
      count += propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
  return count;
}
