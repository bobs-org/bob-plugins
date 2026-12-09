// Album and Track Card Tracks cabinet (bob-cli-tz track_entry_points):
// the content provider that lists every stored track grouped by tracked
// field on Album Cards, and the current field's choice tree on Track Cards.
// Rows are fields; chips are track values with member counts in declared
// order. Empty values render muted; clicking a chip opens the track. The
// Album Card header summary is `N tracks · M fields`; a Track Card's header
// and threshold count cover only the current field (`N tracks · <Field>`).
// The attention chip counts missing, stale, and edited tracks and wires the
// existing Sync action. A disabled album (`tracks: false`) shows a teaching
// line naming the key. Reads the cached album report only; never writes,
// never spawns.
const CABINET_TRACKS_KIND = "tracks";

// The heading field the records index groups by: `index_group_by` swaps
// only the headings, so it wins over the tally's `group_field`.
function albumTracksHeadingField(entry) {
  try {
    const headings = entry && typeof entry.index_group_by === "string" ? entry.index_group_by.trim() : "";
    if (headings) return headings;
    const grouped = entry && typeof entry.group_field === "string" ? entry.group_field.trim() : "";
    return grouped || "";
  } catch (_) {
    return "";
  }
}

function albumTracksNormalizeLabel(label) {
  try {
    if (typeof albumRecordsNormalizeLabel === "function") return albumRecordsNormalizeLabel(label);
  } catch (_) {}
  return String(label || "").replace(/\s+/g, " ").trim();
}

// One track item by choice key, or null. Reuses the Track Card lookup so
// chips, schema, headings, and the cabinet agree on identity.
function albumTrackItemForKey(entry, fieldKey, valueKey) {
  try {
    if (typeof trackCardItemFor === "function") return trackCardItemFor(entry, fieldKey, valueKey) || null;
  } catch (_) {}
  return null;
}

// One track item by display label within one field, or null. Group headings
// carry labels, not keys, so the Records heading jump matches here.
function albumTrackItemForLabel(entry, fieldKey, label) {
  try {
    const field = String(fieldKey || "").trim();
    const wanted = albumTracksNormalizeLabel(label);
    if (!field || !wanted) return null;
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    for (const item of items) {
      if (!item || String(item.field || "") !== field) continue;
      if (albumTracksNormalizeLabel(item.label || item.value) === wanted) return item;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function albumTrackItemsForField(entry, fieldKey) {
  try {
    const field = String(fieldKey || "").trim();
    if (!field) return [];
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    return items.filter((item) => item && String(item.field || "") === field);
  } catch (_) {
    return [];
  }
}

// Display-label path for one track item, root first, using ancestor keys
// from the same field. Missing ancestors fall back to the key itself.
function albumTrackLabelPath(entry, fieldKey, item) {
  try {
    if (!item) return [];
    const byValue = new Map();
    for (const other of albumTrackItemsForField(entry, fieldKey)) {
      if (typeof other.value === "string" && other.value) byValue.set(other.value, other);
    }
    const labels = [];
    const ancestors = Array.isArray(item.ancestors) ? item.ancestors : [];
    for (const key of ancestors) {
      const ancestor = byValue.get(String(key));
      labels.push(albumTracksNormalizeLabel(ancestor ? (ancestor.label || ancestor.value) : key));
    }
    labels.push(albumTracksNormalizeLabel(item.label || item.value));
    return labels.filter(Boolean);
  } catch (_) {
    return [];
  }
}

// One track item whose ancestor labels plus own label equal `labels`.
// Nested `[!records]` headings share labels across branches, so the jump
// matches the path, never a lone label.
function albumTrackItemForLabelPath(entry, fieldKey, labels) {
  try {
    const wanted = Array.isArray(labels) ? labels.map(albumTracksNormalizeLabel).filter(Boolean) : [];
    if (!wanted.length) return null;
    for (const item of albumTrackItemsForField(entry, fieldKey)) {
      const path = albumTrackLabelPath(entry, fieldKey, item);
      if (path.length !== wanted.length) continue;
      let same = true;
      for (let index = 0; index < path.length; index += 1) {
        if (path[index] !== wanted[index]) {
          same = false;
          break;
        }
      }
      if (same) return item;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function cabinetTracksReportEntry(plugin, path) {
  try {
    const state = typeof plugin?.albumReportState === "function" ? plugin.albumReportState() : null;
    const report = state && state.report ? state.report : null;
    const byPath = report && report.albumsByPath;
    if (byPath && typeof byPath.get === "function") {
      const entry = byPath.get(typeof albumReportPath === "function" ? albumReportPath(path) : path);
      if (entry && typeof entry === "object") return entry;
    }
  } catch (_) {}
  return null;
}

function cabinetTracksReportContext(plugin, path) {
  const identity = typeof trackCardParsePath === "function" ? trackCardParsePath(path) : null;
  return {
    entry: cabinetTracksReportEntry(plugin, identity ? `${identity.stem}.md` : path),
    current: identity,
  };
}

function cabinetTracksCanAddSubtrack(plugin, entry, current) {
  try {
    if (!plugin || !current || typeof plugin.albumHeaderDesktop !== "function"
      || plugin.albumHeaderDesktop() !== true) return false;
    const reportState = typeof plugin.albumReportState === "function" ? plugin.albumReportState() : null;
    const report = reportState && reportState.report;
    if (!report || reportState.stale === true || reportState.unavailable === true || reportState.refreshing === true) return false;
    if (!Array.isArray(report.capabilities) || !report.capabilities.includes("album_subtracks_v1")) return false;
    if (typeof plugin.albumHeaderModelFor !== "function" || typeof plugin.openAlbumSchemaCard !== "function") return false;
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    if (!tracks || tracks.state === "held") return false;
    const trackField = (Array.isArray(tracks.fields) ? tracks.fields : [])
      .find((field) => field && field.key === current.field);
    if (!trackField || trackField.list !== false || trackField.held === true) return false;
    const schemaField = (Array.isArray(entry.fields) ? entry.fields : [])
      .find((field) => field && field.key === current.field);
    if (!schemaField || !["choice", "choices"].includes(String(schemaField.kind || "")) || schemaField.list === true) return false;
    const item = albumTrackItemForKey(entry, current.field, current.value);
    if (!item || !item.path) return false;
    const parts = [current.stem, "tracks", current.field, ...(current.ancestors || []), current.value];
    const expected = parts.join("/") + ".md";
    const normalize = (value) => typeof albumHeaderPath === "function" ? albumHeaderPath(value) : String(value || "").replace(/\\/g, "/");
    if (normalize(item.path) !== normalize(expected)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetTracksReportMeta(plugin) {
  try {
    const state = typeof plugin?.albumReportState === "function" ? plugin.albumReportState() : null;
    return {
      stale: state ? state.stale === true : false,
      generation: state && state.reportGeneration != null ? String(state.reportGeneration) : "",
    };
  } catch (_) {
    return { stale: false, generation: "" };
  }
}

function cabinetTracksCounts(tracks) {
  try {
    const counts = tracks && tracks.counts && typeof tracks.counts === "object" ? tracks.counts : {};
    const number = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
    return {
      missing: number(counts.missing),
      stale: number(counts.stale),
      edited: number(counts.edited),
    };
  } catch (_) {
    return { missing: 0, stale: 0, edited: 0 };
  }
}

function cabinetTracksPendingWords(counts) {
  const pending = counts.missing + counts.stale + counts.edited;
  if (pending <= 0) return "";
  return pending === 1 ? "1 to sync" : `${pending} to sync`;
}

function cabinetTracksPendingTitle(counts) {
  const bits = [];
  if (counts.missing > 0) bits.push(counts.missing === 1 ? "1 missing" : `${counts.missing} missing`);
  if (counts.stale > 0) bits.push(counts.stale === 1 ? "1 stale" : `${counts.stale} stale`);
  if (counts.edited > 0) bits.push(counts.edited === 1 ? "1 edited by hand" : `${counts.edited} edited by hand`);
  return bits.length ? `Tracks need a sync: ${bits.join(", ")}` : "";
}

// The provider applies result for one album or track card, or null when no
// cabinet applies. Synchronous over the cached album report only.
function cabinetTracksAppliesFor(plugin, context = {}) {
  try {
    const path = typeof context.path === "string" ? context.path : "";
    if (!path) return null;
    const species = String(context.species || "");
    if (species !== "album" && species !== "track") return null;
    const resolved = cabinetTracksReportContext(plugin, path);
    if (species === "track" && !resolved.current) return null;
    const entry = resolved.entry;
    if (!entry) return null;
    const tracks = entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    if (!tracks) return null;
    const selection = typeof tracks.selection === "string" ? tracks.selection : "";
    if (selection === "off") {
      return {
        summary: "Tracks off",
        count: 0,
        tracksDisabled: true,
      };
    }
    const fields = Array.isArray(tracks.fields) ? tracks.fields : [];
    const items = Array.isArray(tracks.items) ? tracks.items : [];
    if (species === "track" && resolved.current && String(tracks.state || "") !== "held") {
      const fieldKey = String(resolved.current.field || "").trim();
      const fieldEntry = fields.find((field) => field && field.key === resolved.current.field) || null;
      const fieldLabel = fieldEntry && typeof fieldEntry.label === "string" && fieldEntry.label.trim()
        ? fieldEntry.label.trim()
        : fieldKey;
      const fieldCount = albumTrackItemsForField(entry, resolved.current.field)
        .filter((item) => item && typeof item.value === "string" && item.value).length;
      const result = {
        summary: `${fieldCount} ${fieldCount === 1 ? "track" : "tracks"} · ${fieldLabel}`,
        count: fieldCount,
      };
      const counts = cabinetTracksCounts(tracks);
      const word = cabinetTracksPendingWords(counts);
      if (word) {
        result.attention = { icon: "⚠", word, title: cabinetTracksPendingTitle(counts) };
        result.actions = [{
          label: "↻ Sync",
          title: "Sync albums now",
          ariaLabel: "Sync albums now",
          onClick: () => {
            try { plugin?.apiAlbumSync?.({ automatic: false }); } catch (_) {}
          },
        }];
      }
      return result;
    }
    const total = Number.isInteger(tracks.total) && tracks.total >= 0 ? tracks.total : items.length;
    const fieldWord = fields.length === 1 ? "field" : "fields";
    const summary = `${total} ${total === 1 ? "track" : "tracks"} · ${fields.length} ${fieldWord}`;
    const result = { summary, count: total };
    if (String(tracks.state || "") === "held") {
      result.attention = {
        icon: "⚠",
        word: "held",
        title: "The tracks: value is invalid — fix it to sync tracks",
      };
      return result;
    }
    const counts = cabinetTracksCounts(tracks);
    const word = cabinetTracksPendingWords(counts);
    if (word) {
      result.attention = { icon: "⚠", word, title: cabinetTracksPendingTitle(counts) };
      result.actions = [{
        label: "↻ Sync",
        title: "Sync albums now",
        ariaLabel: "Sync albums now",
        onClick: () => {
          try { plugin?.apiAlbumSync?.({ automatic: false }); } catch (_) {}
        },
      }];
    }
    return result;
  } catch (_) {
    return null;
  }
}

function cabinetTracksPaintKeyFor(plugin, path) {
  try {
    const key = typeof path === "string" ? path : "";
    if (!key) return "tracks-empty";
    const resolved = cabinetTracksReportContext(plugin, key);
    const entry = resolved.entry;
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    if (!tracks) return "tracks-empty";
    const meta = cabinetTracksReportMeta(plugin);
    const counts = tracks.counts && typeof tracks.counts === "object" ? tracks.counts : {};
    const items = Array.isArray(tracks.items) ? tracks.items : [];
    const digest = items
      .map((item) => `${item && item.field ? item.field : ""}\u0000${item && item.value ? item.value : ""}\u0000${item && item.state ? item.state : ""}\u0000${Number.isInteger(item && item.count) ? item.count : "-"}`)
      .join(",");
    const current = resolved.current ? `${resolved.current.field}:${resolved.current.value}` : "";
    return `tracks:${tracks.selection || ""}|${tracks.state || ""}|${items.length}|${counts.missing || 0},${counts.stale || 0},${counts.edited || 0},${counts.orphan || 0}|${current}|${digest.length}:${digest} r${meta.generation || "-"} ${meta.stale ? "stale" : "fresh"}`;
  } catch (_) {
    return "tracks-empty";
  }
}

function cabinetTracksEl(doc, tag, className) {
  try {
    if (typeof propertyCardCabinetCreateEl === "function") return propertyCardCabinetCreateEl(doc, tag, className);
  } catch (_) {}
  try {
    if (doc && typeof doc.createElement === "function") {
      const node = doc.createElement(tag);
      if (className && typeof node.setAttribute === "function") node.setAttribute("class", className);
      return node;
    }
  } catch (_) {}
  return null;
}

function cabinetTracksSetText(node, text) {
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(node, text);
    else if (node) node.textContent = String(text == null ? "" : text);
  } catch (_) {}
}

// One teaching line for albums with no listable tracks: disabled, held, or
// no Choices fields. Names the `tracks:` key so the fix is obvious.
function cabinetTracksTeachingBody(container, doc, message) {
  const note = cabinetTracksEl(doc, "p", "bob-cabinet-tracks-off");
  if (!note) return;
  cabinetTracksSetText(note, message);
  try { container.appendChild(note); } catch (_) {}
}

function cabinetTracksChoiceTree(items, field) {
  try {
    const source = Array.isArray(items) ? items : [];
    const nodes = [];
    const byValue = new Map();
    for (const item of source) {
      if (!item || String(item.field || "") !== field || typeof item.value !== "string" || !item.value) continue;
      const node = { item, children: [] };
      nodes.push(node);
      byValue.set(item.value, node);
    }
    const roots = [];
    for (const node of nodes) {
      const parent = typeof node.item.parent === "string" && node.item.parent
        ? byValue.get(node.item.parent)
        : null;
      if (parent && parent !== node) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  } catch (_) {
    return [];
  }
}

function cabinetTracksCurrentBranch(node, current) {
  try {
    if (!node || !current) return false;
    const value = String(node.item?.value || "");
    return value === current.value || (Array.isArray(current.ancestors) && current.ancestors.includes(value));
  } catch (_) {
    return false;
  }
}

function cabinetTracksFieldHoverTitle(album, fieldKey) {
  try {
    const key = String(fieldKey || "").trim();
    if (!key) return "";
    const fields = album && Array.isArray(album.fields) ? album.fields : [];
    const match = fields.find((item) => item && item.key === key) || null;
    const label = match && typeof match.label === "string" && match.label.trim()
      ? match.label.trim() : key;
    const description = typeof albumFieldDescription === "function"
      ? albumFieldDescription(album, key)
      : null;
    if (description) return `${label} — ${description}`;
    return "";
  } catch (_) {
    return "";
  }
}

function cabinetTracksChoiceHoverTitle(album, item) {
  try {
    const label = typeof item?.label === "string" && item.label.trim()
      ? item.label.trim() : String(item?.value || "");
    const count = Number.isInteger(item?.count) && item.count >= 0 ? item.count : 0;
    const description = typeof albumChoiceDescription === "function"
      ? albumChoiceDescription(album, item?.field, item?.value)
      : null;
    const plural = typeof trackCardEntryPlural === "function"
      ? trackCardEntryPlural(album)
      : (typeof album?.plural === "string" && album.plural.trim() ? album.plural.trim() : "records");
    const singular = typeof trackCardEntrySingular === "function"
      ? trackCardEntrySingular(album)
      : (typeof album?.singular === "string" && album.singular.trim() ? album.singular.trim() : "record");
    if (typeof albumChoiceHoverTitle === "function") {
      return albumChoiceHoverTitle(label, description, count, plural, singular);
    }
    return count === 1 ? `${label} · 1 ${singular}` : `${label} · ${count} ${plural}`;
  } catch (_) {
    return "";
  }
}

function cabinetTracksTreeNode(plugin, doc, node, current, sourcePath, depth = 0, album = null) {
  try {
    const item = node && node.item ? node.item : null;
    const children = node && Array.isArray(node.children) ? node.children : [];
    if (!item || !item.path) return null;
    const label = typeof item.label === "string" && item.label.trim() ? item.label.trim() : String(item.value || "");
    const count = Number.isInteger(item.count) && item.count >= 0 ? item.count : 0;
    const isCurrent = Boolean(current && String(item.field || "") === current.field && String(item.value || "") === current.value);
    const hover = cabinetTracksChoiceHoverTitle(album, item);
    const noun = count === 1
      ? (typeof trackCardEntrySingular === "function" ? trackCardEntrySingular(album) : "record")
      : (typeof trackCardEntryPlural === "function" ? trackCardEntryPlural(album) : "records");
    const listItem = cabinetTracksEl(doc, "li", `bob-cabinet-tracks-tree-node${isCurrent ? " is-current" : ""}`);
    if (!listItem) return null;
    listItem.setAttribute("data-choice", String(item.value || ""));
    listItem.setAttribute("data-depth", String(depth));
    if (isCurrent) listItem.setAttribute("aria-current", "true");
    const openTarget = (event) => {
      try { event?.preventDefault?.(); event?.stopPropagation?.(); } catch (_) {}
      try {
        if (typeof plugin?.trackCardOpenPath === "function") {
          void plugin.trackCardOpenPath(String(item.path), sourcePath, event);
        } else {
          void plugin?.trackCardOpenTarget?.({ linkText: String(item.path) }, sourcePath, event);
        }
      } catch (_) {}
    };
    const buildLink = () => {
      const link = cabinetTracksEl(doc, "a", "internal-link bob-cabinet-tracks-tree-link");
      if (!link) return null;
      link.setAttribute("data-href", String(item.path));
      link.setAttribute("href", String(item.path));
      if (hover) link.setAttribute("title", hover);
      else link.setAttribute("title", `${label} · ${count} ${noun}`);
      link.setAttribute("aria-label", `Open ${label} track, ${count} ${noun}`);
      if (isCurrent) {
        link.setAttribute("aria-current", "page");
        link.setAttribute("data-current", "true");
      }
      link.addEventListener?.("click", openTarget);
      cabinetTracksSetText(link, label);
      return link;
    };
    if (children.length) {
      const details = cabinetTracksEl(doc, "details", "bob-cabinet-tracks-branch");
      const summary = cabinetTracksEl(doc, "summary", "bob-cabinet-tracks-summary");
      if (!details || !summary) return null;
      if (cabinetTracksCurrentBranch(node, current)) details.setAttribute("open", "");
      const summaryLink = buildLink();
      if (!summaryLink) return null;
      summary.appendChild(summaryLink);
      const tally = cabinetTracksEl(doc, "span", "bob-cabinet-tracks-count");
      if (tally) {
        cabinetTracksSetText(tally, ` ${count}`);
        summary.appendChild(tally);
      }
      details.appendChild(summary);
      const nested = cabinetTracksEl(doc, "ul", "bob-cabinet-tracks-tree");
      if (nested) {
        nested.setAttribute("data-depth", String(depth + 1));
        for (const child of children) {
          const built = cabinetTracksTreeNode(plugin, doc, child, current, sourcePath, depth + 1, album);
          if (built) nested.appendChild(built);
        }
        if (isCurrent && cabinetTracksCanAddSubtrack(plugin, album, current)) {
          const ghost = cabinetTracksSubtrackGhost(plugin, doc, album, current);
          if (ghost) nested.appendChild(ghost);
        }
        details.appendChild(nested);
      }
      listItem.appendChild(details);
    } else {
      const link = buildLink();
      if (!link) return null;
      const tally = cabinetTracksEl(doc, "span", "bob-cabinet-tracks-count");
      if (tally) {
        cabinetTracksSetText(tally, ` ${count}`);
        link.appendChild(tally);
      }
      listItem.appendChild(link);
      if (isCurrent && cabinetTracksCanAddSubtrack(plugin, album, current)) {
        const nested = cabinetTracksEl(doc, "ul", "bob-cabinet-tracks-tree");
        const ghost = cabinetTracksSubtrackGhost(plugin, doc, album, current);
        if (nested && ghost) {
          nested.appendChild(ghost);
          listItem.appendChild(nested);
        }
      }
    }
    return listItem;
  } catch (_) {
    return null;
  }
}

function cabinetTracksSubtrackGhost(plugin, doc, album, current) {
  try {
    const row = cabinetTracksEl(doc, "li", "bob-cabinet-tracks-subtrack-row");
    const button = cabinetTracksEl(doc, "button", "bob-cabinet-tracks-subtrack");
    if (!row || !button) return null;
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", "Add subtrack under " + current.value);
    button.setAttribute("title", "Add a subtrack under this track");
    cabinetTracksSetText(button, "＋ subtrack");
    button.addEventListener?.("click", (event) => {
      try { event?.preventDefault?.(); event?.stopPropagation?.(); } catch (_) {}
      try {
        const model = plugin.albumHeaderModelFor(album.path);
        if (!model) return;
        const opened = plugin.openAlbumSchemaCard(model, album.path, {
          field: current.field,
          choice: current.value,
        });
        const modal = opened && opened.modal;
        const key = "choice:" + current.field + ":" + current.value;
        if (!modal) return;
        modal.schemaSelect?.(key);
        const started = modal.schemaStartAddSubtrack?.(key, event);
        if (started !== true) {
          try { new Notice("Could not start Add subtrack — refresh the album and retry."); } catch (_) {}
        }
      } catch (_) {}
    });
    row.appendChild(button);
    return row;
  } catch (_) {
    return null;
  }
}

function cabinetTracksBuildChoiceTree(plugin, doc, container, items, current, sourcePath, album = null) {
  try {
    const roots = cabinetTracksChoiceTree(items, current.field);
    const tree = cabinetTracksEl(doc, "ul", "bob-cabinet-tracks-tree bob-cabinet-tracks-choice-tree");
    if (!tree) return false;
    tree.setAttribute("data-field", current.field);
    for (const root of roots) {
      const built = cabinetTracksTreeNode(plugin, doc, root, current, sourcePath, 0, album);
      if (built) tree.appendChild(built);
    }
    container.appendChild(tree);
    try {
      if (typeof propertyCardCabinetBindBodyLinks === "function") {
        propertyCardCabinetBindBodyLinks(container, sourcePath, plugin);
      }
    } catch (_) {}
    return true;
  } catch (_) {
    return false;
  }
}

// The lazy provider body: one row per tracked field from the cached report,
// value chips with member counts in declared order. Empty values render
// muted; clicks open through the shared cabinet link binder (hover preview
// included), so the body stays synchronous and chunk-free.
function cabinetTracksBuildBody(plugin, options = {}) {
  try {
    const doc = options.doc || null;
    const container = options.container || null;
    const path = typeof options.path === "string" ? options.path : "";
    if (!plugin || !doc || !container || !path) return;
    while (container.firstChild) {
      try { container.removeChild(container.firstChild); } catch (_) { break; }
    }
    const resolved = cabinetTracksReportContext(plugin, path);
    const entry = resolved.entry;
    const current = resolved.current;
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    if (!tracks) return;
    if (tracks.selection === "off") {
      cabinetTracksTeachingBody(container, doc, "Tracks are off for this album — set tracks: beside walk_by to list them here.");
      return;
    }
    if (String(tracks.state || "") === "held") {
      cabinetTracksTeachingBody(container, doc, "The tracks: value is invalid — fix it to sync tracks.");
      return;
    }
    const fields = Array.isArray(tracks.fields) ? tracks.fields : [];
    const items = Array.isArray(tracks.items) ? tracks.items : [];
    if (fields.length === 0) {
      cabinetTracksTeachingBody(container, doc, "No Choices fields to track — add one to the schema to list tracks here.");
      return;
    }
    if (current) {
      cabinetTracksBuildChoiceTree(plugin, doc, container, items, current, path, entry);
      return;
    }
    const list = cabinetTracksEl(doc, "ul", "bob-cabinet-tracks-list");
    if (!list) return;
    for (const field of fields) {
      try {
        const fieldKey = field && typeof field.key === "string" ? field.key : "";
        if (!fieldKey) continue;
        const fieldLabel = field && typeof field.label === "string" && field.label.trim()
          ? field.label.trim()
          : fieldKey;
        const row = cabinetTracksEl(doc, "li", "bob-cabinet-tracks-row");
        if (!row) continue;
        const name = cabinetTracksEl(doc, "span", "bob-cabinet-tracks-field");
        if (name) {
          cabinetTracksSetText(name, fieldLabel);
          const fieldTip = cabinetTracksFieldHoverTitle(entry, fieldKey);
          if (fieldTip) {
            try { name.setAttribute("title", fieldTip); } catch (_) {}
          }
          try { row.appendChild(name); } catch (_) {}
        }
        for (const item of items) {
          try {
            if (!item || String(item.field || "") !== fieldKey) continue;
            const itemPath = typeof item.path === "string" ? item.path : "";
            if (!itemPath) continue;
            const label = typeof item.label === "string" && item.label ? item.label : String(item.value || "");
            const count = Number.isInteger(item.count) && item.count >= 0 ? item.count : 0;
            const isCurrent = Boolean(current
              && String(item.field || "") === current.field
              && String(item.value || "") === current.value);
            const hover = cabinetTracksChoiceHoverTitle(entry, item);
            const noun = count === 1
              ? (typeof trackCardEntrySingular === "function" ? trackCardEntrySingular(entry) : "record")
              : (typeof trackCardEntryPlural === "function" ? trackCardEntryPlural(entry) : "records");
            const classes = ["internal-link", "bob-cabinet-tracks-chip"];
            if (count === 0) classes.push("is-empty");
            if (isCurrent) classes.push("is-current");
            const chip = cabinetTracksEl(
              doc, "a",
              classes.join(" "),
            );
            if (!chip) continue;
            try {
              chip.setAttribute("data-href", itemPath);
              chip.setAttribute("href", itemPath);
              if (hover) chip.setAttribute("title", hover);
              else chip.setAttribute("title", `${label} · ${count} ${noun}`);
              chip.setAttribute("aria-label", `Open ${label} track, ${count} ${noun}`);
              if (isCurrent) {
                chip.setAttribute("aria-current", "true");
                chip.setAttribute("data-current", "true");
              }
            } catch (_) {}
            cabinetTracksSetText(chip, label);
            try { row.appendChild(chip); } catch (_) {}
            const tally = cabinetTracksEl(doc, "span", "bob-cabinet-tracks-count");
            if (tally) {
              cabinetTracksSetText(tally, ` ${count}`);
              try { row.appendChild(tally); } catch (_) {}
            }
          } catch (_) {}
        }
        try { list.appendChild(row); } catch (_) {}
      } catch (_) {}
    }
    try { container.appendChild(list); } catch (_) {}
    try {
      if (typeof propertyCardCabinetBindBodyLinks === "function") {
        propertyCardCabinetBindBodyLinks(container, path, plugin);
      }
    } catch (_) {}
  } catch (_) {}
}

// Register the tracks provider for one plugin instance. Idempotent per
// plugin; the unregister releases the provider slot.
function cabinetTracksRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetTracksUnregister === "function") return plugin.cabinetTracksUnregister;
    const provider = {
      applies: (context) => cabinetTracksAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetTracksPaintKeyFor(plugin, path),
      buildBody: ({ doc, path, view, component, container, readingScope }) => {
        cabinetTracksBuildBody(plugin, { doc, path, view, component, container, readingScope });
      },
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_TRACKS_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    const release = () => {
      let ok = false;
      try { ok = unregister() === true; } catch (_) {}
      try {
        if (plugin.cabinetTracksUnregister === release) plugin.cabinetTracksUnregister = null;
      } catch (_) {}
      return ok;
    };
    try {
      plugin.cabinetTracksUnregister = release;
    } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetTracksTeardownPlugin(plugin) {
  try {
    if (plugin) {
      if (typeof plugin.cabinetTracksUnregister === "function") {
        const release = plugin.cabinetTracksUnregister;
        plugin.cabinetTracksUnregister = null;
        try { release(); } catch (_) {}
      }
    }
  } catch (_) {}
}
