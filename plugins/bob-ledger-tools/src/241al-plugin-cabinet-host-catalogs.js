// Area/project host catalogs rendered as lazy property-card cabinets. The
// providers reuse each catalog's report model, painter, and explicit Sync
// gesture; they never write note bytes during paint.
const PROPERTY_CARD_HOST_CATALOG_KINDS = Object.freeze(["areas", "projects", "notebooks", "albums"]);
const PROPERTY_CARD_HOST_CATALOG_HEADINGS = Object.freeze({
  areas: "Areas",
  projects: "Projects",
  notebooks: "Notebooks",
  albums: "Albums",
});
// Heading-navigation kinds for host catalogs.
const PROPERTY_CARD_NAVIGATION_HEADINGS = Object.freeze({
  ...PROPERTY_CARD_HOST_CATALOG_HEADINGS,
  chapters: "Chapters",
});

function propertyCardCabinetHostReportState(plugin, kind) {
  try {
    if (kind === "areas") return plugin?.areasCatalogState?.() || { report: null };
    if (kind === "projects") return plugin?.projectsReportState?.() || { report: null };
    if (kind === "notebooks") return plugin?.notebookCatalogState?.() || { report: null };
    if (kind === "albums") return plugin?.albumReportState?.() || { report: null };
  } catch (_) {}
  return { report: null };
}

function propertyCardCabinetHostCatalog(state, kind, path) {
  try {
    if (kind === "areas") return areasCardHost(state, path);
    if (kind === "projects") return projectsCardHost(state, path);
    if (kind === "notebooks") return notebookHostCatalog(state, path);
    if (kind === "albums") return albumHostCatalog(state, path);
  } catch (_) {}
  return null;
}

function propertyCardCabinetHostSourceCounts(region, kind) {
  const result = { direct: 0, nested: 0, closed: 0 };
  try {
    const lines = Array.isArray(region?.lines) ? region.lines.slice(1) : [];
    let inClosed = false;
    for (const raw of lines) {
      const line = String(raw).replace(/^ {0,3}>\s?/, "");
      const match = /^(\s*)[-+*]\s+(.*)$/.exec(line);
      if (!match) continue;
      const indent = match[1].length;
      const rest = String(match[2] || "").trim();
      if (kind === "projects" && indent === 0 && /^\*\*Closed\*\*\s*$/.test(rest)) {
        inClosed = true;
        continue;
      }
      // Owner-group bullets (🧩 [[proj]]) are catalog structure, not members.
      if (/^🧩/u.test(rest)) continue;
      if (!/\[\[[^\]]+\]\]/.test(rest)) continue;
      if (kind === "projects" && inClosed) result.closed += 1;
      else if (indent === 0) result.direct += 1;
      else result.nested += 1;
    }
  } catch (_) {}
  return result;
}

function propertyCardCabinetHostTallyTotal(tally) {
  if (!tally) return 0;
  return (Number(tally.direct) || 0) + (Number(tally.nested) || 0) + (Number(tally.closed) || 0);
}

function propertyCardCabinetHostCountFor(kind, counts) {
  if (!counts) return null;
  if (kind === "albums" && typeof albumSliceCabinetCount === "function") {
    return albumSliceCabinetCount(counts);
  }
  if (kind === "projects") return (Number(counts.direct) || 0) + (Number(counts.nested) || 0);
  const total = (Number(counts.direct) || 0) + (Number(counts.nested) || 0);
  return Number.isFinite(total) ? total : null;
}

function propertyCardCabinetHostSummaryFor(kind, counts) {
  const nested = Number(counts?.nested) || 0;
  const closed = Number(counts?.closed) || 0;
  if (kind === "projects") {
    const open = (Number(counts?.direct) || 0) + nested;
    const parts = [`${open} open`, `${closed} closed`];
    if (nested > 0) parts.push(`${nested} nested`);
    return parts.join(" · ");
  }
  if (kind === "albums" && typeof albumSliceCabinetSummary === "function") {
    return albumSliceCabinetSummary(counts);
  }
  const noun = kind === "areas" ? "area" : kind === "notebooks" ? "notebook" : "album";
  const total = (Number(counts?.direct) || 0) + nested;
  const phrase = `${total} ${total === 1 ? noun : `${noun}s`}`;
  return nested > 0 ? `${phrase} · ${nested} nested` : phrase;
}

function propertyCardCabinetHostReportRows(plugin, kind, state, path) {
  try {
    if (kind === "areas") return areasCardRows(state, path);
    if (kind === "projects") return projectsCardRowEntries(state, path);
    if (kind === "notebooks") {
      return [];
    }
    if (kind === "albums") {
      return [];
    }
  } catch (_) {}
  void plugin;
  return [];
}

function propertyCardCabinetHostReportTally(kind, state, path, rows) {
  try {
    if (kind === "areas") {
      const catalog = propertyCardCabinetHostCatalog(state, kind, path);
      const direct = rows.filter((row) => Number(row?.depth || 0) === 0).length;
      const nested = rows.length - direct;
      if (rows.length) return { direct, nested, closed: 0, meta: nested ? `${direct} direct · ${nested} nested` : "" };
      const stored = Number.isInteger(catalog?.rows?.length) ? catalog.rows.length : null;
      return stored === null ? null : { direct: stored, nested: 0, closed: 0, meta: "" };
    }
    if (kind === "projects") {
      const partition = projectsCardPartition(rows);
      const tally = projectsCardTally(partition);
      return {
        direct: partition.open.length,
        nested: 0,
        closed: partition.closed.length,
        meta: rows.length ? tally.full : "",
      };
    }
    if (kind === "notebooks") {
      const catalog = propertyCardCabinetHostCatalog(state, kind, path);
      return Number.isInteger(catalog?.notebooks)
        ? { direct: catalog.notebooks, nested: 0, closed: 0, meta: "" } : null;
    }
    if (kind === "albums") {
      const catalog = propertyCardCabinetHostCatalog(state, kind, path);
      const owned = Number.isInteger(catalog?.albums) ? catalog.albums : 0;
      const root = typeof albumSliceCountForArea === "function" ? albumSliceCountForArea(state, path) : 0;
      if (!Number.isInteger(catalog?.albums) && root === 0) return null;
      return { direct: owned, nested: 0, closed: 0, root, meta: "" };
    }
  } catch (_) {}
  return null;
}

function propertyCardCabinetHostStatus(plugin, kind, state, path) {
  try {
    if (kind === "areas") return areasCardStatus(state, path);
    if (kind === "projects") return projectsCardStatus(state, path);
    if (kind === "notebooks") return notebookStatusModel(state);
    if (kind === "albums") return albumCatalogStatus(state, path);
  } catch (_) {}
  void plugin;
  return null;
}

function propertyCardCabinetHostAction(action, handlers) {
  if (!action || !handlers) return null;
  const kind = typeof action.kind === "string" ? action.kind : "";
  const onClick = kind && typeof handlers[kind] === "function" ? handlers[kind] : null;
  if (!onClick || !action.label) return null;
  return {
    label: action.label,
    title: action.hint || action.label,
    ariaLabel: action.hint || action.label,
    disabled: action.disabled === true,
    onClick,
  };
}

function propertyCardCabinetHostStatusParts(plugin, kind, state, path, catalog, regionScan, reportCount, handlers) {
  const status = propertyCardCabinetHostStatus(plugin, kind, state, path) || {};
  const actions = [];
  const seen = new Set();
  const append = (action) => {
    const built = propertyCardCabinetHostAction(action, handlers);
    const key = action?.kind || built?.label;
    if (!built || seen.has(key)) return;
    seen.add(key);
    actions.push(built);
  };
  append(status.action);
  append(status.retry);
  if (status.copy && typeof handlers?.copy === "function") {
    append({ kind: "copy", label: status.copy.label, hint: status.copy.hint });
  }

  const catalogState = String(catalog?.state || "");
  const missing = !regionScan?.regions?.length
    && (reportCount > 0 || catalogState === "missing");
  const damaged = Boolean(regionScan?.damage || catalogState === "damaged");
  const stale = !damaged && !missing && (catalogState === "stale" || state?.stale === true);
  const needsSync = damaged || missing || catalogState === "missing" || catalogState === "stale";
  if (needsSync && typeof handlers?.sync === "function") {
    const reason = damaged ? "This catalog is damaged. Review the note, then sync it."
      : missing ? "This catalog is missing. Sync to write it."
        : `This catalog is ${catalogState || "stale"}. Sync to refresh it.`;
    const busy = state?.syncBusy === true;
    append({ kind: "sync", label: busy ? "Syncing…" : "↻ Sync", hint: reason, disabled: busy });
  }
  let attention = null;
  if (damaged || missing || stale) {
    const word = damaged ? "damaged" : missing ? "missing" : "stale";
    attention = {
      icon: "⚠",
      word,
      tone: damaged ? "error" : "warning",
      title: regionScan?.damage?.message || status.message || reasonForCabinetAttention(word),
      ariaLabel: `${word} catalog`,
    };
  } else if (state?.errorModel && !state?.report) {
    attention = { icon: "⚠", word: "unavailable", tone: "warning", title: state.errorModel.hint || "Catalog data is unavailable." };
  }
  const problems = [
    damaged ? "damaged" : missing ? "missing" : stale ? "stale" : "",
    catalogState && catalogState !== "current" ? catalogState : "",
    state?.stale ? "report-stale" : "",
  ]
    .filter(Boolean).join(":");
  return { attention, actions, problems, status };
}

function reasonForCabinetAttention(word) {
  return `${word} catalog; use Sync to refresh the generated section.`;
}

function propertyCardCabinetHostApply(plugin, kind, context = {}) {
  try {
    const path = String(context.path || "");
    const species = String(context.species || "");
    const source = typeof context.source === "string" ? context.source : "";
    const pathIsVaultRoot = typeof vaultRootIsPath === "function"
      ? vaultRootIsPath(path)
      : (typeof areasIsVaultRootPath === "function" ? areasIsVaultRootPath(path) : path.replace(/\\/g, "/") === "root.md");
    // Identity is the exact vault-root path. Species "root" is usual, but a
    // missing data-card-kind stamp must not hide the Areas cabinet.
    const isRootAreasHost = kind === "areas" && pathIsVaultRoot;
    if (!path || (species !== "area" && species !== "project" && !isRootAreasHost)) return null;
    if (!source.trim() && !isRootAreasHost) return null;
    const scans = propertyCardCatalogRegions(source);
    const scan = scans?.[kind] || { regions: [], damage: null };
    const region = !scan.damage && Array.isArray(scan.regions) ? scan.regions[0] || null : null;
    const hidePlan = propertyCardCatalogRegionForHide(source, kind);
    const state = propertyCardCabinetHostReportState(plugin, kind);
    const catalog = propertyCardCabinetHostCatalog(state, kind, path);
    if (isRootAreasHost && areasReportPath(catalog?.path) !== "root.md") return null;
    const rows = propertyCardCabinetHostReportRows(plugin, kind, state, path);
    const tally = propertyCardCabinetHostReportTally(kind, state, path, rows);
    const stored = propertyCardCabinetHostSourceCounts(region, kind);
    const reportCount = propertyCardCabinetHostTallyTotal(tally);
    const storedCount = propertyCardCabinetHostTallyTotal(stored);
    const rootCount = Number(tally?.root) || 0;
    const hasUsefulRegion = Boolean(region && storedCount > 0);
    const hasReportChildren = reportCount > 0;
    const hasSliceChildren = kind === "albums" && rootCount > 0;
    const catalogState = String(catalog?.state || "");
    const damaged = Boolean(scan.damage || catalogState === "damaged");
    const needsRefresh = ["missing", "stale"].includes(catalogState);
    if (!hasUsefulRegion && !hasReportChildren && !hasSliceChildren && !damaged && !needsRefresh) return null;

    const counts = storedCount > 0
      ? { ...stored, root: rootCount }
      : (tally || { direct: 0, nested: 0, closed: 0, root: 0 });
    const summary = propertyCardCabinetHostSummaryFor(kind, counts);
    const count = propertyCardCabinetHostCountFor(kind, counts);
    const paintOptions = propertyCardCabinetHostPaintOptions(plugin, kind, path, null, state);
    const statusParts = propertyCardCabinetHostStatusParts(
      plugin, kind, state, path, catalog, scan, reportCount, paintOptions.handlers,
    );
    const meta = kind === "projects" && tally?.meta ? tally.meta : "";
    return {
      summary,
      count,
      meta,
      metaTitle: meta,
      attention: statusParts.attention,
      actions: statusParts.actions,
      problems: statusParts.problems,
      region,
      plan: hidePlan && !hidePlan.damage ? hidePlan : null,
      damage: scan.damage || hidePlan?.damage || null,
      state,
      catalog,
      rows,
      tally,
      reportCount,
      sourceCount: storedCount,
      status: statusParts.status,
    };
  } catch (_) {
    return null;
  }
}

function propertyCardCabinetHostPaintOptions(plugin, kind, path, view, givenState) {
  const state = givenState || propertyCardCabinetHostReportState(plugin, kind);
  const editor = view && (typeof view === "object" || typeof view === "function") ? view : null;
  let options = {};
  try {
    if (kind === "areas") {
      const folds = editor ? plugin.areasCatalogFoldMap(editor) : new Map();
      options = plugin.areasCatalogOptions(path, folds, state) || {};
    } else if (kind === "projects") {
      const folds = editor ? plugin.projectsCatalogFoldMap(editor) : new Map();
      options = plugin.projectsCatalogOptions(path, folds) || {};
    } else if (kind === "notebooks") {
      options = plugin.notebookCatalogPaintOptions(path, state) || {};
    } else if (kind === "albums") {
      options = plugin.albumCatalogOptions(path) || {};
    }
  } catch (_) {}
  options.view = view || null;
  options.cabinetBody = true;
  return options;
}

// Digest memo (bob-cli-qq perf): one card paint asks for this digest once per
// provider paintKey and again for the foot signature, and each pass applies
// all four kinds and stringifies every full report. Reuse it while the source
// and every kind's report-state fields are unchanged; data services replace
// report and error objects on refresh, so identity is enough.
const PROPERTY_CARD_CABINET_HOST_DIGEST_MEMO_LIMIT = 40;

function propertyCardCabinetHostStateSignature(state) {
  if (!state || typeof state !== "object") return [null];
  return [
    state.report || null, state.stale === true, state.unavailable === true, state.refreshing === true,
    state.syncBusy === true, state.error || null, state.syncError || null, state.today ?? null,
    state.generation ?? null, state.reportGeneration ?? null,
  ];
}

function propertyCardCabinetHostSignaturesEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!propertyCardCabinetHostSignaturesEqual(a, b)) return false;
    } else if (a !== b) {
      return false;
    }
  }
  return true;
}

function propertyCardCabinetHostDigest(plugin, path, source) {
  try {
    const currentSource = typeof source === "string" ? source : propertyCardCabinetHostSource(plugin, path, null);
    const signature = PROPERTY_CARD_HOST_CATALOG_KINDS
      .map((kind) => propertyCardCabinetHostStateSignature(propertyCardCabinetHostReportState(plugin, kind)));
    let memo = plugin?.cabinetHostDigestMemo;
    if (plugin && !(memo instanceof Map)) {
      memo = new Map();
      try { plugin.cabinetHostDigestMemo = memo; } catch (_) { memo = null; }
    }
    const key = String(path || "");
    const hit = memo instanceof Map ? memo.get(key) : null;
    if (hit && hit.source === currentSource && propertyCardCabinetHostSignaturesEqual(hit.signature, signature)) return hit.digest;
    const digest = propertyCardCabinetHostDigestCompute(plugin, path, currentSource);
    if (memo instanceof Map && digest) {
      memo.delete(key);
      memo.set(key, { source: currentSource, signature, digest });
      while (memo.size > PROPERTY_CARD_CABINET_HOST_DIGEST_MEMO_LIMIT) memo.delete(memo.keys().next().value);
    }
    return digest;
  } catch (_) {
    return "";
  }
}

function propertyCardCabinetHostDigestCompute(plugin, path, currentSource) {
  try {
    let species = "area";
    try {
      species = typeof vaultRootIsPath === "function" && vaultRootIsPath(path)
        ? "root"
        : (plugin?.homeCardCardModelFor?.(path, currentSource)?.kind || species);
    } catch (_) {}
    const digests = [];
    for (const kind of PROPERTY_CARD_HOST_CATALOG_KINDS) {
      const applied = propertyCardCabinetHostApply(plugin, kind, { path, species, source: currentSource });
      const state = propertyCardCabinetHostReportState(plugin, kind);
      const reportText = JSON.stringify(propertyCardCabinetHostStableValue({
        report: state?.report || null,
        stale: state?.stale === true,
        unavailable: state?.unavailable === true,
        refreshing: state?.refreshing === true,
        syncBusy: state?.syncBusy === true,
        errorModel: state?.errorModel || null,
        syncErrorModel: state?.syncErrorModel || null,
      }));
      digests.push([kind, propertyCardCabinetFingerprint(reportText || ""), applied?.summary || "", applied?.meta || "", applied?.problems || ""]);
    }
    return JSON.stringify([propertyCardCabinetFingerprint(currentSource || ""), digests]);
  } catch (_) {
    return "";
  }
}

function propertyCardCabinetHostStableValue(value, ancestors = new Set()) {
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (ancestors.has(value)) return "[cycle]";
  const next = new Set(ancestors);
  next.add(value);
  if (value instanceof Map) {
    return Array.from(value.entries())
      .map(([key, item]) => [propertyCardCabinetHostStableValue(key, next), propertyCardCabinetHostStableValue(item, next)])
      .sort((left, right) => JSON.stringify(left[0]).localeCompare(JSON.stringify(right[0])));
  }
  if (value instanceof Set) {
    return Array.from(value.values())
      .map((item) => propertyCardCabinetHostStableValue(item, next))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  }
  if (Array.isArray(value)) return value.map((item) => propertyCardCabinetHostStableValue(item, next));
  const out = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = propertyCardCabinetHostStableValue(value[key], next);
  }
  return out;
}

function propertyCardCabinetHostSource(plugin, path, fallback) {
  try {
    if (typeof fallback === "string") return fallback;
    const live = plugin?.homeCardSourceCache?.get?.(path);
    if (typeof live === "string") return live;
    const album = plugin?.albumHeaderSourceCache?.get?.(path);
    if (typeof album === "string") return album;
  } catch (_) {}
  return "";
}

function propertyCardCabinetHostPaintKey(plugin, kind, path) {
  void kind;
  return propertyCardCabinetHostDigest(plugin, path, propertyCardCabinetHostSource(plugin, path, null));
}

function propertyCardCabinetHostRemoveInlineStatus(callout, kind) {
  try {
    const selector = kind === "areas" ? ".bob-areas-status" : kind === "projects" ? ".bob-projects-status" : "";
    if (!selector) return;
    for (const node of Array.from(callout?.querySelectorAll?.(selector) || [])) node.remove?.();
  } catch (_) {}
}

// Release-time repaint for the deferred inline paint (bob-cli-qq perf): a
// failed cabinet body releases its absorption claim, leaving the stored
// callout visible. Its inline paint was skipped, so repaint it through the
// kind's existing refresh loop (passive: never writes or spawns).
function propertyCardCabinetHostRepaintNative(plugin, kind) {
  try {
    if (!plugin || !kind) return;
    if (kind === "areas" && typeof plugin.scheduleAreasCatalogRefresh === "function") plugin.scheduleAreasCatalogRefresh();
    else if (kind === "projects" && typeof plugin.scheduleProjectsCatalogRefresh === "function") plugin.scheduleProjectsCatalogRefresh();
    else if (kind === "notebooks" && typeof plugin.scheduleNotebookCatalogRefresh === "function") plugin.scheduleNotebookCatalogRefresh();
    else if (kind === "albums" && typeof plugin.scheduleAlbumCatalogRefresh === "function") plugin.scheduleAlbumCatalogRefresh();
  } catch (_) {}
}

// Interior folds (the Projects Closed group and child rows) live in the
// pane's fold map, and the inline handlers repaint only the inline catalog
// surfaces that share it. A cabinet body is a separate rendered copy, so
// each fold toggle also repaints that body in place. albumReplaceChrome
// keeps focus on the toggled control across the repaint.
function propertyCardCabinetHostFoldHandlers(handlers, repaint) {
  if (!handlers || typeof handlers !== "object" || typeof repaint !== "function") return handlers;
  const wrapped = { ...handlers };
  for (const name of ["toggleClosed", "toggleChild"]) {
    const original = handlers[name];
    if (typeof original !== "function") continue;
    wrapped[name] = (...args) => {
      const result = original(...args);
      try { repaint(); } catch (_) {}
      return result;
    };
  }
  return wrapped;
}

// Live Preview's MarkdownRenderer runs the Reading postprocessors over a
// freshly rendered body before this paint, and the projects postprocessor
// binds the Closed and child fold controls to its own pane state. A chrome
// whose paint key matches is kept as is, so strip that chrome first: every
// control in a cabinet body then binds to this cabinet's handlers.
function propertyCardCabinetHostCleanChrome(kind, callout) {
  try {
    if (kind === "projects" && typeof projectsCleanCatalogDom === "function") projectsCleanCatalogDom(callout);
  } catch (_) {}
}

function propertyCardCabinetHostPainter(kind) {
  return kind === "areas" ? areasPaintCallout
    : kind === "projects" ? projectsPaintCallout
      : kind === "notebooks" ? notebookPaintCallout
        : kind === "albums" ? albumPaintCallout : null;
}

function propertyCardCabinetHostPaintAlbumSlices(plugin, kind, context, applied) {
  const { doc, path, container, view } = context;
  const options = propertyCardCabinetHostPaintOptions(plugin, kind, path, view, applied.state);
  const host = doc.createElement("div");
  host.setAttribute("class", "bob-cabinet-content bob-album-root-host");
  if (options.hue) host.setAttribute("data-root-hue", String(options.hue));
  container.appendChild(host);
  if (typeof albumPaintSliceList === "function") albumPaintSliceList(host, options);
  try { propertyCardCabinetBindBodyLinks?.(host, path, plugin); } catch (_) {}
  return host;
}

function propertyCardCabinetHostPaintMissing(plugin, kind, context, applied) {
  const { doc, path, container, view } = context;
  const options = propertyCardCabinetHostPaintOptions(plugin, kind, path, view, applied.state);
  const host = doc.createElement("div");
  host.setAttribute("class", "bob-cabinet-content bob-cabinet-provider-status");
  container.appendChild(host);
  if (kind === "areas") return areasPaintStandalone(host, options);
  if (kind === "projects") return projectsPaintStandalone(host, options);
  if (kind === "notebooks") {
    const state = applied.state || {};
    const status = notebookStatusModel(state) || {
      kind: applied.damage ? "damaged" : "missing",
      hint: applied.damage?.message || `The ${PROPERTY_CARD_HOST_CATALOG_HEADINGS[kind]} catalog is missing. Sync to write it.`,
    };
    return notebookPaintStatus(host, status, options.handlers, doc);
  }
  const model = albumCatalogStatus(applied.state || {}, path) || { message: "" };
  if (!model.action && applied.attention && typeof options.handlers?.sync === "function") {
    model.action = { kind: "sync", label: "↻ Sync", hint: applied.attention.title || "Sync this catalog.", disabled: false };
  }
  return albumPaintStatus(host, model, options.handlers);
}

async function propertyCardCabinetHostBuildBody(plugin, kind, context = {}) {
  const path = String(context.path || "");
  const source = propertyCardCabinetHostSource(plugin, path, context.source);
  const applied = propertyCardCabinetHostApply(plugin, kind, {
    path, species: context.species, source, frontmatter: context.frontmatter,
  });
  if (!applied || !context.doc || !context.container) return { failed: true };
  if (!applied.region) {
    if (kind === "albums" && Number(applied.tally?.root) > 0 && typeof albumPaintSliceList === "function") {
      propertyCardCabinetHostPaintAlbumSlices(plugin, kind, context, applied);
      return { failed: false };
    }
    propertyCardCabinetHostPaintMissing(plugin, kind, context, applied);
    return { failed: false };
  }
  const painter = propertyCardCabinetHostPainter(kind);
  const options = propertyCardCabinetHostPaintOptions(plugin, kind, path, context.view, applied.state);
  options.doc = context.doc;
  const result = await propertyCardCabinetRenderCatalog({
    plugin,
    doc: context.doc,
    container: context.container,
    path,
    component: context.component,
    paintKey: propertyCardCabinetHostPaintKey(plugin, kind, path),
    regionSource: applied.region.lines.join("\n"),
    nativeCallout: context.readingScope && typeof context.view?.dispatch !== "function"
      ? propertyCardCabinetReadingNativeCallout(context.readingScope, applied.plan) : null,
    calloutKind: kind,
    releaseClaim: context.releaseClaim,
    repaintNative: () => propertyCardCabinetHostRepaintNative(plugin, kind),
    paint: async (callout) => {
      if (!callout || callout.getAttribute?.("data-callout") !== kind || typeof painter !== "function") {
        throw new Error(`The ${kind} cabinet body did not render its stored callout.`);
      }
      options.view = context.view || null;
      options.cabinetBody = true;
      options.handlers = propertyCardCabinetHostFoldHandlers(options.handlers, () => {
        painter(callout, options);
        propertyCardCabinetHostRemoveInlineStatus(callout, kind);
      });
      propertyCardCabinetHostCleanChrome(kind, callout);
      await painter(callout, options);
      propertyCardCabinetHostRemoveInlineStatus(callout, kind);
    },
  });
  if (result?.failed) {
    try { context.releaseClaim?.(); } catch (_) {}
    return result;
  }
  return result;
}

function propertyCardCabinetHostReveal(panel, path, kind) {
  try {
    if (!panel || panel.isConnected === false) return false;
    const control = panel?.querySelector?.(".bob-cabinet-toggle");
    if (!control) return false;
    if (control.getAttribute?.("aria-expanded") !== "true") control.click?.();
    if (control.getAttribute?.("aria-expanded") !== "true") {
      // The Live Preview toggle can swallow a synthetic click when a repaint
      // replaces the widget mid-frame. Force the drawer open through the
      // session state so heading navigation still lands on the cabinet.
      try {
        if (typeof propertyCardCabinetSetOpen === "function") propertyCardCabinetSetOpen(path, kind, true);
      } catch (_) {}
      try {
        if (typeof propertyCardCabinetSetDrawerOpen === "function") propertyCardCabinetSetDrawerOpen(panel, true);
      } catch (_) {
        try { control.setAttribute?.("aria-expanded", "true"); } catch (_) {}
      }
    }
    if (control.getAttribute?.("aria-expanded") !== "true") return false;
    const head = panel.querySelector?.(".bob-cabinet-head") || control;
    head.scrollIntoView?.({ block: "nearest" });
    return true;
  } catch (_) {
    return false;
  }
}

function propertyCardCabinetHostPanelVisible(panel) {
  try {
    const head = panel?.querySelector?.(".bob-cabinet-head") || panel;
    if (typeof head?.getBoundingClientRect !== "function") return null;
    const rect = head.getBoundingClientRect();
    if (!rect || typeof rect.width !== "number" || typeof rect.height !== "number") return null;
    return rect.width > 0 && rect.height > 0;
  } catch (_) {
    return null;
  }
}

function propertyCardCabinetHostNavigationPanel(plugin, active, path, kind, roots, mode) {
  try {
    const selector = `.${PROPERTY_CARD_CABINET_STACK_CLASS} [data-cabinet-kind="${kind}"][data-cabinet-source="${path}"], [data-cabinet-kind="${kind}"][data-cabinet-source="${path}"]`;
    const candidates = [];
    const addCandidates = (root) => {
      if (!root) return;
      const found = Array.from(root.querySelectorAll?.(selector) || []);
      if (!found.length) {
        const first = root.querySelector?.(selector);
        if (first) found.push(first);
      }
      for (const candidate of found) {
        if (candidate && candidate.isConnected !== false && !candidates.includes(candidate)) candidates.push(candidate);
      }
    };
    for (const root of Array.isArray(roots) ? roots : []) addCandidates(root);

    // A view can retain a connected stale renderer while Obsidian replaces
    // its card surface. Resolve through the mount registry and the active
    // mode's exact renderer so a claim never opens a detached/hidden panel.
    const views = mode === "reading"
      ? [active, active?.previewMode?.renderer]
      : [active?.editor?.cm];
    const mounts = typeof propertyCardCabinetMounts !== "undefined"
      ? Array.from(propertyCardCabinetMounts || []) : [];
    for (const view of views) {
      if (!view) continue;
      const mount = mounts.find((entry) => entry?.plugin === plugin && entry.path === path
        && entry.view === view && entry.stack?.isConnected !== false);
      const panelSelector = `[data-cabinet-kind="${kind}"][data-cabinet-source="${path}"]`;
      const panels = Array.from(mount?.stack?.querySelectorAll?.(panelSelector) || []);
      if (!panels.length) {
        const panel = mount?.stack?.querySelector?.(panelSelector);
        if (panel) panels.push(panel);
      }
      for (const panel of panels) {
        if (panel && panel.isConnected !== false && !candidates.includes(panel)) candidates.push(panel);
      }
    }

    const visible = candidates.find((candidate) => propertyCardCabinetHostPanelVisible(candidate) === true);
    if (visible) return visible;
    // Unit hosts may not implement layout geometry. In Obsidian, a hidden
    // connected renderer has a zero-sized header and must not win over the
    // current card surface.
    return candidates.find((candidate) => propertyCardCabinetHostPanelVisible(candidate) == null) || null;
  } catch (_) {}
  return null;
}

function propertyCardCabinetHostMountClaim(kind, plugin, context = {}) {
  try {
    const { path, view, panel, applied, source, readingScope } = context;
    if (!view || !panel || !applied?.plan || applied.plan.damage) return null;
    const liveSource = propertyCardCabinetHostSource(plugin, path, view?.state?.doc?.toString?.() || source);
    const plan = propertyCardCatalogRegionForHide(liveSource, kind);
    if (!plan || plan.damage || plan.fingerprint !== applied.plan.fingerprint) return null;
    let releaseAbsorption = null;
    let tagged = [];
    let reading = false;
    if (view?.state?.doc && typeof view.dispatch === "function") {
      releaseAbsorption = propertyCardCabinetAbsorbInEditor(view, {
        path, kind, fingerprint: plan.fingerprint,
      });
      if (typeof releaseAbsorption !== "function") return null;
    } else {
      const scope = readingScope || view?.containerEl || view?.contentEl || view?.dom || null;
      tagged = propertyCardCabinetAbsorbPaintReading(scope, plan, true);
      if (!tagged.length) return null;
      reading = true;
      releaseAbsorption = () => propertyCardCabinetAbsorbUntagReading(tagged);
    }
    let generation = releaseAbsorption.generation;
    if (generation == null) generation = `${Date.now()}:${Math.random()}`;
    const releaseClaim = propertyCardCatalogClaim({
      view,
      path,
      kind,
      fingerprint: plan.fingerprint,
      generation,
      reveal: () => propertyCardCabinetHostReveal(panel, path, kind),
    });
    return () => {
      try { releaseClaim(); } catch (_) {}
      // A replacement mount for the same view, note, and kind tags the same
      // rendered Reading nodes before the mount registry releases this
      // superseded one (240wl, 240wb). Its tags belong to the live claim, so a
      // superseded Reading release leaves them in place.
      let superseded = false;
      if (reading) {
        try {
          const live = propertyCardCatalogClaimEntry(view, path, kind);
          superseded = Boolean(live && !live.released);
        } catch (_) {
          superseded = false;
        }
      }
      if (!superseded) {
        try { releaseAbsorption(); } catch (_) {}
        try { if (tagged.length) propertyCardCabinetAbsorbUntagReading(tagged); } catch (_) {}
      }
      tagged = [];
    };
  } catch (_) {
    return null;
  }
}

// Obsidian's Outline pane is `.workspace-leaf-content[data-type="outline"]`.
// The older `.outline` class remains for unit stubs.
const PROPERTY_CARD_NAVIGATION_OUTLINE_ROOT = ".workspace-leaf-content[data-type=\"outline\"], .outline";

function propertyCardCabinetNavigationOutlineRoot(node) {
  try {
    return node?.closest?.(PROPERTY_CARD_NAVIGATION_OUTLINE_ROOT) || null;
  } catch (_) {
    return null;
  }
}

function propertyCardCabinetNavigationClickTarget(origin) {
  try {
    const link = origin?.closest?.("a.internal-link, a[data-href]");
    if (link) return link;
    const item = origin?.closest?.(".tree-item-self, .tree-item-inner");
    if (!item || !propertyCardCabinetNavigationOutlineRoot(item)) return null;
    return item;
  } catch (_) {
    return null;
  }
}

function propertyCardCabinetNavigationHeading(target, href) {
  let heading = "";
  try {
    if (href.includes("#")) heading = href.slice(href.indexOf("#") + 1).split("|")[0];
    else if (propertyCardCabinetNavigationOutlineRoot(target)) {
      const inner = target.matches?.(".tree-item-inner") ? target : target.querySelector?.(".tree-item-inner");
      heading = String((inner || target).textContent || "");
    }
    heading = decodeURIComponent(heading).replace(/^#+/, "").trim();
  } catch (_) {
    heading = String(heading || "").replace(/^#+/, "").trim();
  }
  return heading;
}

function propertyCardCabinetNavigationMarkdownView(plugin, target = null) {
  try {
    const MarkdownViewCtor = require("obsidian").MarkdownView;
    const workspace = plugin?.app?.workspace;
    const owner = target?.closest?.('.workspace-leaf-content[data-type="markdown"]') || null;
    if (owner) {
      for (const leaf of workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf?.view;
        const containers = [leaf?.containerEl, view?.containerEl, view?.contentEl].filter(Boolean);
        if (containers.some((container) => container === owner
          || container.contains?.(owner) || owner.contains?.(container))) return view;
      }
    }
    const active = workspace?.getActiveViewOfType?.(MarkdownViewCtor);
    if (active?.file?.path) return active;
    for (const leaf of workspace?.getLeavesOfType?.("markdown") || []) {
      if (leaf?.view?.file?.path) return leaf.view;
    }
    return active || null;
  } catch (_) {
    return null;
  }
}

function propertyCardCabinetHostRevealNavigation(plugin, event) {
  try {
    const origin = event?.target?.nodeType === 1 ? event.target : event?.target?.parentElement;
    const target = propertyCardCabinetNavigationClickTarget(origin);
    if (!target) return false;
    const active = propertyCardCabinetNavigationMarkdownView(plugin, target);
    const activePath = String(active?.file?.path || "");
    if (!activePath) return false;
    const href = target.getAttribute?.("data-href") || target.getAttribute?.("href") || "";
    const heading = propertyCardCabinetNavigationHeading(target, href);
    const kind = Object.keys(PROPERTY_CARD_NAVIGATION_HEADINGS)
      .find((candidate) => PROPERTY_CARD_NAVIGATION_HEADINGS[candidate].toLowerCase() === heading.toLowerCase());
    if (!kind) return false;
    if (href.includes("#")) {
      const noteTarget = href.slice(0, href.indexOf("#")).trim();
      if (noteTarget) {
        const destination = plugin?.app?.metadataCache?.getFirstLinkpathDest?.(noteTarget, activePath);
        if (destination?.path && destination.path !== activePath) return false;
      }
    }
    // A note can be mounted in several Markdown leaves at once (split
    // panes, or a Live Preview host beside its Reading host). The Outline
    // pane follows the most recently active Markdown leaf, while a heading
    // link resolves to its own leaf. Reveal in every matching mount so the
    // intended pane opens even when the active view points elsewhere.
    // Prefer each view's live panel over its claim: a reading-mode claim can
    // outlive a panel replacement, so its reveal closure may point at an
    // obsolete element even while it still reports a successful claim.
    const activeMode = active?.getMode?.() === "preview" ? "reading"
      : active?.getState?.().source ? "source" : "live";
    const workspace = plugin?.app?.workspace;
    const views = [];
    try {
      for (const leaf of workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf?.view;
        if (view?.file?.path === activePath && !views.includes(view)) views.push(view);
      }
    } catch (_) {}
    if (active && !views.includes(active)) views.unshift(active);
    const revealInView = (view) => {
      try {
        const mode = view?.getMode?.() === "preview" ? "reading"
          : view?.getState?.().source ? "source" : "live";
        const roots = mode === "reading"
          ? [view?.previewMode?.containerEl, view?.containerEl, view?.contentEl]
          : [view?.contentEl, view?.containerEl, view?.editor?.cm?.dom];
        // Resolve through the mount registry and prefer the visible panel.
        // A closed, lazy cabinet may not have claimed its stored section yet.
        // A same-note heading link still targets the mounted cabinet, so open
        // it before Obsidian scrolls to the now-redundant stored heading.
        const panel = typeof propertyCardCabinetHostNavigationPanel === "function"
          ? propertyCardCabinetHostNavigationPanel(plugin, view, activePath, kind, roots, mode)
          : null;
        if (panel && propertyCardCabinetHostReveal(panel, activePath, kind)) return true;
        const candidates = [view, view?.editor?.cm, view?.previewMode?.renderer].filter(Boolean);
        for (const candidate of candidates) {
          if (typeof propertyCardCatalogRevealClaim === "function"
            && propertyCardCatalogRevealClaim(candidate, activePath, kind)) return true;
        }
      } catch (_) {}
      return false;
    };
    let revealed = false;
    for (const view of views) {
      if (revealInView(view)) revealed = true;
    }
    // Last resort: force every mounted drawer for this note and kind open.
    // A repaint can replace the visible panel between our query and its
    // toggle click, leaving the click targeting a detached node while the
    // live mount claims success. Forcing all mounts guarantees the visible
    // drawer opens even then; session state was already set open above.
    if (!revealed) {
      try {
        const all = Array.from(document?.querySelectorAll?.(
          `[data-cabinet-kind="${kind}"][data-cabinet-source="${activePath}"]`) || []);
        for (const panel of all) {
          try {
            if (typeof propertyCardCabinetSetOpen === "function") propertyCardCabinetSetOpen(activePath, kind, true);
          } catch (_) {}
          try {
            if (typeof propertyCardCabinetSetDrawerOpen === "function") propertyCardCabinetSetDrawerOpen(panel, true);
            else panel?.querySelector?.(".bob-cabinet-toggle")?.setAttribute?.("aria-expanded", "true");
          } catch (_) {}
        }
        if (all.length > 0) revealed = true;
      } catch (_) {}
    }
    if (revealed) {
      event.preventDefault?.();
      event.stopPropagation?.();
      try {
        for (const view of views) {
          const mode = view?.getMode?.() === "preview" ? "reading"
            : view?.getState?.().source ? "source" : "live";
          const root = mode === "reading" ? (view?.previewMode?.containerEl || view?.containerEl)
            : (view?.contentEl || view?.containerEl);
          const head = root?.querySelector?.(
            `[data-cabinet-kind="${kind}"][data-cabinet-source="${activePath}"] .bob-cabinet-head, [data-cabinet-kind="${kind}"][data-cabinet-source="${activePath}"] .bob-cabinet-toggle`);
          if (head) { head.scrollIntoView?.({ block: "nearest" }); break; }
        }
      } catch (_) {}
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function propertyCardCabinetHostInstall(plugin) {
  if (!plugin || plugin.cabinetHostCatalogsSetup === true) return false;
  plugin.cabinetHostCatalogsSetup = true;
  try {
    const extension = propertyCardCabinetAbsorbEditorExtension();
    if (extension) plugin.registerEditorExtension?.(extension);
  } catch (_) {}
  const registrations = [];
  for (const kind of PROPERTY_CARD_HOST_CATALOG_KINDS) {
    const provider = {
      applies: (context) => propertyCardCabinetHostApply(plugin, kind, context),
      paintKey: (path) => propertyCardCabinetHostPaintKey(plugin, kind, path),
      buildBody: (context) => propertyCardCabinetHostBuildBody(plugin, kind, context),
      // The claim lives in onMounted, so a hidden Live Preview body can wait
      // for its editor to show without leaving the stored section unclaimed.
      deferWhileHidden: true,
      onMounted: (context) => propertyCardCabinetHostMountClaim(kind, plugin, context),
      repaintNative: () => propertyCardCabinetHostRepaintNative(plugin, kind),
    };
    registrations.push(propertyCardRegisterCabinetProvider(plugin, kind, provider));
  }
  plugin.cabinetHostCatalogProviderReleases = registrations;
  const refreshCards = () => {
    try { plugin.scheduleHomeCardRefresh?.(); } catch (_) {}
  };
  for (const subscribe of [plugin.apiAreasSubscribe, plugin.apiProjectsSubscribe, plugin.apiNotebookSubscribe, plugin.apiAlbumSubscribe]) {
    if (typeof subscribe !== "function") continue;
    try {
      const release = subscribe.call(plugin, refreshCards);
      if (typeof release === "function") plugin.register?.(release);
    } catch (_) {}
  }
  try {
    const doc = typeof document !== "undefined" ? document : null;
    if (doc && typeof plugin.registerDomEvent === "function") {
      plugin.registerDomEvent(doc, "click", (event) => propertyCardCabinetHostRevealNavigation(plugin, event), true);
    }
  } catch (_) {}
  return true;
}

class BobLedgerToolsCabinetHostCatalogsMixin {
  setupCabinetHostCatalogs() {
    return propertyCardCabinetHostInstall(this);
  }
}
