// Stored `[!chapters]` catalog model for the Ref Card Chapters cabinet.
// Parse the writer's rows, join cached bob detail by project path + block
// id, and derive header copy and spine geometry. Never writes, never
// spawns, never invents a second chapter list from JSON.
const CABINET_CHAPTERS_KIND = "chapters";
const CABINET_CHAPTERS_EMPTY = "No confident chapter source yet.";
const CABINET_CHAPTERS_WIKI = /^[-*+]\s+\[\[([^\]|#]+)(?:#\^([^\]|#]+))?(?:\|([^\]]*))?\]\]\s*$/;
const CABINET_CHAPTERS_KNOWN_STATES = Object.freeze([
  "ready", "next", "in-progress", "blocked", "done", "cancelled",
]);

function cabinetChaptersPath(value) {
  try {
    if (typeof propertyCardCabinetPath === "function") return propertyCardCabinetPath(value);
  } catch (_) {}
  return typeof value === "string" ? value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "") : "";
}

function cabinetChaptersQuoteContent(line) {
  return String(line == null ? "" : line).replace(/^\s{0,3}>\s?/, "").trim();
}

function cabinetChaptersRingState(symbol) {
  try {
    const s = String(symbol || "")[0] || "";
    if (s === " ") return "ready";
    if (s === "*") return "next";
    if (s === "/") return "in-progress";
    if (s === "?") return "blocked";
    if (s === "x" || s === "X") return "done";
    if (s === "-") return "cancelled";
    return null;
  } catch (_) {
    return null;
  }
}

function cabinetChaptersStateLabel(ringState, statusName) {
  try {
    if (ringState === "cancelled") return "Skipped";
    if (ringState === "done") return "Done";
    if (ringState && CABINET_CHAPTERS_KNOWN_STATES.includes(ringState)) {
      if (typeof taskLinkMarkStateLabel === "function") return taskLinkMarkStateLabel(ringState);
      if (ringState === "ready") return "Ready";
      if (ringState === "next") return "Next";
      if (ringState === "in-progress") return "In Progress";
      if (ringState === "blocked") return "Blocked";
    }
    const named = typeof statusName === "string" ? statusName.trim() : "";
    return named || "Unknown";
  } catch (_) {
    return "Unknown";
  }
}

function cabinetChaptersParseWiki(content) {
  try {
    const match = CABINET_CHAPTERS_WIKI.exec(String(content || "").trim());
    if (!match) return null;
    const target = String(match[1] || "").trim();
    const blockId = String(match[2] || "").trim();
    const label = match[3] != null ? String(match[3]) : target;
    if (!target) return null;
    const href = blockId ? `${target}#^${blockId}` : target;
    return { target, blockId, label, href };
  } catch (_) {
    return null;
  }
}

function cabinetChaptersParseRegion(region) {
  try {
    const lines = Array.isArray(region?.lines) ? region.lines : [];
    const items = [];
    let empty = false;
    let tally = "";
    let part = "";
    let headSeen = false;
    const ids = [];
    for (const raw of lines) {
      const line = String(raw);
      if (!headSeen && typeof propertyCardCabinetIsCalloutHead === "function"
        && propertyCardCabinetIsCalloutHead(line, "chapters")) {
        headSeen = true;
        continue;
      }
      const content = cabinetChaptersQuoteContent(line);
      if (!content) continue;
      if (content === CABINET_CHAPTERS_EMPTY) {
        empty = true;
        items.push({ kind: "empty", text: content });
        continue;
      }
      if (PROPERTY_CARD_CABINET_CHAPTERS_TALLY && PROPERTY_CARD_CABINET_CHAPTERS_TALLY.test(content)) {
        tally = content;
        continue;
      }
      const heading = typeof propertyCardCabinetAtxHeading === "function"
        ? propertyCardCabinetAtxHeading(content) : null;
      if (heading && heading.level === 6 && heading.title) {
        part = heading.title;
        items.push({ kind: "part", title: heading.title });
        continue;
      }
      const wiki = cabinetChaptersParseWiki(content);
      if (!wiki || !wiki.blockId) return null;
      ids.push(wiki.blockId);
      items.push({
        kind: "chapter",
        part,
        target: wiki.target,
        blockId: wiki.blockId,
        label: wiki.label,
        href: wiki.href,
        source: content,
      });
    }
    if (!headSeen) return null;
    return { items, empty, tally, ids };
  } catch (_) {
    return null;
  }
}

function cabinetChaptersBookFromRow(row) {
  try {
    if (!row || row.book_status !== "valid" || !row.book || !row.book.chapters) return null;
    return row.book;
  } catch (_) {
    return null;
  }
}

function cabinetChaptersCachedDetail(plugin, path) {
  try {
    if (plugin && typeof plugin.apiRefLibraryDetailCached === "function") {
      return plugin.apiRefLibraryDetailCached(path) || null;
    }
  } catch (_) {}
  return null;
}

function cabinetChaptersBookFor(plugin, path) {
  try {
    const key = cabinetChaptersPath(path);
    if (!key || !plugin) return null;
    let row = null;
    try {
      if (typeof plugin.refLibraryReportRow === "function") row = plugin.refLibraryReportRow(key);
    } catch (_) { row = null; }
    const fromRow = cabinetChaptersBookFromRow(row);
    if (fromRow) return fromRow;
    const cached = cabinetChaptersCachedDetail(plugin, key);
    if (cached && cached.summary && cached.summary.chapters) return cached.summary;
    if (cached && cached.book && cached.book.chapters) return cached.book;
  } catch (_) {}
  return null;
}

function cabinetChaptersDetailRows(detail) {
  try {
    const book = detail && detail.book && detail.book.chapters ? detail.book : null;
    if (!book) return null;
    if (Array.isArray(book.chapters.rows)) return book.chapters.rows;
    return book.chapters.total === 0 ? [] : null;
  } catch (_) {
    return null;
  }
}

function cabinetChaptersLinkIdentity(value) {
  try {
    let raw = String(value || "").trim();
    if (raw.startsWith("[[") && raw.endsWith("]]")) raw = raw.slice(2, -2);
    const match = /^([^|#]+)#\^([^|#]+)(?:\|.*)?$/.exec(raw);
    if (!match) return null;
    const target = String(match[1] || "").trim();
    const blockId = String(match[2] || "").trim();
    return target && blockId ? { target, blockId } : null;
  } catch (_) {
    return null;
  }
}

// Resolve the catalog/detail link through Obsidian so extensionless links use
// the vault's real path rules. A guessed target is never ownership evidence.
function cabinetChaptersResolvedLink(plugin, value, sourcePath) {
  try {
    const identity = cabinetChaptersLinkIdentity(value);
    const cache = plugin?.app?.metadataCache;
    if (!identity || typeof cache?.getFirstLinkpathDest !== "function") return null;
    const destination = cache.getFirstLinkpathDest(identity.target, sourcePath);
    const path = cabinetChaptersPath(destination && destination.path);
    return path ? { path, blockId: identity.blockId } : null;
  } catch (_) {
    return null;
  }
}

function cabinetChaptersJoin(parsed, detail, book, plugin = null) {
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  const storedIds = [];
  const seenStored = new Set();
  let duplicateStored = false;
  let badStoredIdentity = false;
  const project = cabinetChaptersPath(book && book.project);
  for (const item of items) {
    if (!item || item.kind !== "chapter") continue;
    const id = String(item.blockId || "");
    if (!id) {
      duplicateStored = true;
      continue;
    }
    if (seenStored.has(id)) duplicateStored = true;
    seenStored.add(id);
    storedIds.push(id);
    const resolved = cabinetChaptersResolvedLink(plugin, item.href, project);
    if (!project || !resolved || resolved.path !== project || resolved.blockId !== id) badStoredIdentity = true;
  }
  const status = detail && typeof detail.status === "string" ? detail.status : "";
  const rows = cabinetChaptersDetailRows(detail);
  const identityInvalid = detail?.error?.code === "identity-changed";
  const ready = status === "ready" && Array.isArray(rows) && !identityInvalid;
  const byId = new Map();
  let duplicateDetail = false;
  let badDetailIdentity = false;
  const detailBook = detail && detail.book && detail.book.chapters ? detail.book : null;
  const detailProject = cabinetChaptersPath(detailBook && detailBook.project);
  const detailTotal = detailBook && detailBook.chapters && detailBook.chapters.total;
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const id = row && typeof row.block_id === "string" ? row.block_id : "";
      if (!id) {
        badDetailIdentity = true;
        continue;
      }
      if (byId.has(id)) duplicateDetail = true;
      else byId.set(id, row);
      const resolved = cabinetChaptersResolvedLink(plugin, row && row.link, project);
      if (!resolved || resolved.path !== project || resolved.blockId !== id) badDetailIdentity = true;
    }
  }
  const storedProject = cabinetChaptersPath(book && book.project);
  const storedCurrent = book?.chapters?.current;
  const currentId = book && book.chapters && book.chapters.current && typeof book.chapters.current.block_id === "string"
    ? book.chapters.current.block_id : "";
  const detailCurrent = detailBook?.chapters?.current;
  const detailCurrentId = detailCurrent && typeof detailCurrent.block_id === "string" ? detailCurrent.block_id : "";
  const resolvedCurrent = storedCurrent
    ? cabinetChaptersResolvedLink(plugin, storedCurrent.link, storedProject)
    : null;
  if (storedCurrent && (!resolvedCurrent || resolvedCurrent.path !== storedProject
    || resolvedCurrent.blockId !== currentId)) badStoredIdentity = true;
  const projectMismatch = Boolean(!project || !detailProject || project !== detailProject);
  const cardinalityMismatch = Boolean(ready && (
    !Number.isSafeInteger(detailTotal) || detailTotal !== book?.chapters?.total
    || rows.length !== detailTotal || storedIds.length !== rows.length
    || storedIds.some((id) => !byId.has(id))
    || Array.from(byId.keys()).some((id) => !seenStored.has(id))
    || detailCurrentId !== currentId
  ));
  const invalid = identityInvalid || (ready && (
    duplicateStored || duplicateDetail || badStoredIdentity || badDetailIdentity
    || projectMismatch || cardinalityMismatch
  ));
  const match = invalid ? "invalid" : ready ? "valid" : "incomplete";
  const joined = [];
  for (const item of items) {
    if (!item) continue;
    if (item.kind !== "chapter") {
      joined.push({ ...item });
      continue;
    }
    const row = item.blockId && byId.has(item.blockId) ? byId.get(item.blockId) : null;
    const symbol = row && typeof row.status_symbol === "string" ? row.status_symbol : "";
    const statusName = row && typeof row.status_name === "string" ? row.status_name : "";
    const ringState = cabinetChaptersRingState(symbol);
    joined.push({
      kind: "chapter",
      part: item.part || "",
      target: item.target,
      blockId: item.blockId,
      label: item.label,
      href: item.href,
      source: item.source,
      length: row && row.length && typeof row.length === "object" ? row.length : null,
      locator: row && row.locator && typeof row.locator === "object" ? row.locator : null,
      statusSymbol: symbol,
      statusName,
      ringState,
      stateLabel: cabinetChaptersStateLabel(ringState, statusName),
      current: Boolean(currentId && item.blockId === currentId),
      enriched: Boolean(row),
    });
  }
  return {
    match,
    ready,
    empty: parsed?.empty === true,
    tally: parsed?.tally || "",
    currentId,
    items: joined,
    stale: Boolean(detail && detail.stale && !identityInvalid),
    unavailable: Boolean(detail && detail.stale && !identityInvalid),
    status,
  };
}

function cabinetChaptersFormatLength(length) {
  try {
    if (!length || typeof length !== "object") return "";
    const value = Number(length.value);
    if (!Number.isFinite(value) || value < 0) return "";
    if (length.kind === "pages") return value === 1 ? "1 page" : `${value} pages`;
    if (length.kind !== "minutes") return "";
    const total = Math.floor(value);
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours === 0) return `${rest} min`;
    if (rest === 0) return `${hours} h`;
    return `${hours} h ${rest} min`;
  } catch (_) {
    return "";
  }
}

function cabinetChaptersTitleHasLength(title, formatted) {
  try {
    const text = String(title || "");
    const suffix = String(formatted || "");
    if (!text || !suffix) return false;
    return text.endsWith(` · ${suffix}`) || text.endsWith(suffix);
  } catch (_) {
    return false;
  }
}

function cabinetChaptersRemainingLength(joined) {
  try {
    const chapters = (Array.isArray(joined?.items) ? joined.items : [])
      .filter((item) => item && item.kind === "chapter");
    const open = chapters.filter((item) => {
      if (item.current) return true;
      return item.ringState !== "done" && item.ringState !== "cancelled";
    });
    if (open.length === 0) return null;
    const lengths = open.map((item) => item.length);
    if (lengths.some((length) => !length || !Number.isFinite(Number(length.value)) || Number(length.value) < 0)) {
      return null;
    }
    const kinds = new Set(lengths.map((length) => length.kind));
    if (kinds.size !== 1) return null;
    const kind = lengths[0].kind;
    if (kind !== "minutes" && kind !== "pages") return null;
    const value = lengths.reduce((sum, length) => sum + Number(length.value), 0);
    return { kind, value };
  } catch (_) {
    return null;
  }
}

function cabinetChaptersHeader(join, book) {
  try {
    const chapters = book && book.chapters ? book.chapters : null;
    const total = chapters && Number.isSafeInteger(chapters.total) ? chapters.total : null;
    const read = chapters && Number.isSafeInteger(chapters.read) ? chapters.read : null;
    const skipped = chapters && Number.isSafeInteger(chapters.skipped) ? chapters.skipped : 0;
    const count = Number.isInteger(total) ? total : 0;
    const meta = join?.stale === true ? "stale" : "";
    if (total === 0) {
      return { summary: "No chapters", count: 0, meta,
        metaTitle: meta ? "Showing last verified chapter details; refresh unavailable" : "" };
    }
    const parts = [];
    if (Number.isInteger(read) && Number.isInteger(total)) parts.push(`${read} of ${total} read`);
    else if (join && join.empty) parts.push(CABINET_CHAPTERS_EMPTY);
    if (skipped > 0) parts.push(`${skipped} skipped`);
    const current = chapters && chapters.current && typeof chapters.current === "object" ? chapters.current : null;
    const title = current && typeof current.title === "string" ? current.title.trim() : "";
    if (title) {
      let next = `up next ${title}`;
      const currentRow = (Array.isArray(join?.items) ? join.items : [])
        .find((item) => item && item.kind === "chapter" && item.current);
      const formatted = cabinetChaptersFormatLength(currentRow && currentRow.length);
      if (formatted && !cabinetChaptersTitleHasLength(title, formatted)) next += ` · ${formatted}`;
      parts.push(next);
    }
    const remaining = cabinetChaptersRemainingLength(join);
    const remainingText = cabinetChaptersFormatLength(remaining);
    if (remainingText) parts.push(`${remainingText} left`);
    return { summary: parts.join(" · "), count, meta,
      metaTitle: meta ? "Showing last verified chapter details; refresh unavailable" : "" };
  } catch (_) {
    return { summary: "", count: 0, meta: "" , metaTitle: ""};
  }
}

function cabinetChaptersSpineGeometry(join) {
  try {
    const chapters = (Array.isArray(join?.items) ? join.items : [])
      .filter((item) => item && item.kind === "chapter");
    if (chapters.length === 0) {
      return { proportional: false, unavailable: true, segments: [] };
    }
    const lengths = chapters.map((item) => item.length);
    const firstKind = lengths[0] && lengths[0].kind;
    const comparable = lengths.every((length) => (
      length
      && (length.kind === "minutes" || length.kind === "pages")
      && length.kind === firstKind
      && Number.isFinite(Number(length.value))
      && Number(length.value) > 0
    ));
    const weights = comparable ? lengths.map((length) => Number(length.value)) : chapters.map(() => 1);
    const total = weights.reduce((sum, value) => sum + value, 0) || 1;
    return {
      proportional: comparable,
      unavailable: !comparable,
      segments: chapters.map((item, index) => ({
        blockId: item.blockId,
        href: item.href,
        label: item.label,
        ringState: item.ringState,
        stateLabel: item.stateLabel,
        current: item.current === true,
        weight: weights[index] / total,
      })),
    };
  } catch (_) {
    return { proportional: false, unavailable: true, segments: [] };
  }
}

function cabinetChaptersPaintDigest(join, book, plan) {
  try {
    const chapters = book && book.chapters ? book.chapters : {};
    const rows = (Array.isArray(join?.items) ? join.items : []).map((item) => {
      if (!item || item.kind !== "chapter") return [item && item.kind, item && item.title];
      return [
        item.blockId,
        item.ringState,
        item.current === true,
        item.length && item.length.kind,
        item.length && item.length.value,
        item.label,
      ];
    });
    return JSON.stringify([
      plan && plan.fingerprint || "",
      join && join.status || "",
      join && join.match || "",
      join && join.stale === true,
      chapters.total ?? null,
      chapters.read ?? null,
      chapters.skipped ?? null,
      chapters.current && chapters.current.block_id || "",
      rows,
    ]);
  } catch (_) {
    return "";
  }
}
