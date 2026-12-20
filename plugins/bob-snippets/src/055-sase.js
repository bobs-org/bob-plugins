// Tab and the picker share this lookup. Prefer bob-sase's live projection,
// including its cached preview. The guarded twin works without that plugin.
const snippetsFenceCache = new WeakMap();
const snippetsProjectCache = new WeakMap();
const SNIPPETS_PROJECT_HINT = "Project snippets need a leading +project or a resolved note project";

function snippetsFenceAt(view, pos) {
  const doc = view?.state?.doc;
  if (!doc || typeof doc.lineAt !== "function" || pos < 0 || pos > doc.length) return null;
  if (!snippetsFenceCache.has(doc)) {
    const text = doc.toString();
    const spans = /(?:\x60{3}|~{3})[^\S\r\n]*sase\b/i.test(text) ? taskSaseFences(text) : [];
    snippetsFenceCache.set(doc, spans);
  }
  const line = doc.lineAt(pos);
  const index = line.number - 1;
  return snippetsFenceCache.get(doc).find(span =>
    span.openIndex < index && index < span.closeIndex &&
    pos >= line.from + span.payloadOffsets[index - span.openIndex - 1]) || null;
}

function snippetsBindProject(entry, project) {
  const token = "#{project}";
  const starts = [];
  const text = entry.text.replaceAll(token, (_, start) => {
    starts.push(start);
    return project;
  });
  // Snipstop offsets and JS string indexes both count UTF-16 code units.
  // Map both ends, including defaults that contain one or more placeholders.
  function shift(offset) {
    let delta = 0;
    for (const start of starts) {
      if (offset <= start) break;
      if (offset < start + token.length) return start + delta;
      delta += project.length - token.length;
    }
    return offset + delta;
  }
  const stops = entry.stops_utf16.map(stop => {
    const location = shift(stop.location);
    return { index: stop.index, location, length: shift(stop.location + stop.length) - location };
  });
  return { ...entry, text, stops_utf16: stops, exit_utf16: shift(entry.exit_utf16) };
}

function snippetsProjectSnapshot(snapshot, project) {
  const pending = snapshot.requiresProject;
  if (!pending || !project) return snapshot;
  // At most one derived catalog per source snapshot, evicted on a route
  // change. Never mutate the shared entries or reuse bindings across notes.
  const cached = snippetsProjectCache.get(snapshot);
  if (cached?.project === project) return cached.bound;
  const entries = pending.entries.map(entry => snippetsBindProject(entry, project))
    .filter(entry => !snippetsEntryIsQuarantined(entry));
  const bound = snippetsBuildSnapshot(snapshot.entries.concat(entries), {
    ...snapshot, requiresProject: null, skippedCount: snapshot.skippedCount - entries.length,
  });
  snippetsProjectCache.set(snapshot, { project, bound });
  return bound;
}

function snippetsSaseCatalogAt(store, app, view, path, from, to = from) {
  if (!store?.sase || !view) return null;
  const api = app?.plugins?.plugins?.["bob-sase"]?.api;
  const at = pos => api?.fenceAt ? api.fenceAt(view, pos) : snippetsFenceAt(view, pos);
  const fence = at(from);
  if (!fence || (from !== to && at(to)?.openIndex !== fence.openIndex)) return null;
  const { snapshot, status } = store.sase;
  const payload = fence.text ?? fence.payloadLines.join("\n");
  const leading = /^\s*\+([\p{L}\p{N}_.-]+)(?=\s|$)/u.exec(payload);
  const label = leading?.[1] ?? api?.effectiveProject?.(path, fence.ownerIndex);
  // Preview supplies a display label. Keep private storage keys out of notes.
  const project = typeof label === "string" && label && !/^gh[_:]/i.test(label) &&
    !/[\r\n]/.test(label) ? label : null;
  return { snapshot: snippetsProjectSnapshot(snapshot, project), status, project };
}
