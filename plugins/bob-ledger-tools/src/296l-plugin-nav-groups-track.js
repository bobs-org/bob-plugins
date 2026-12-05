// Track group stops (bob-cli-tz track_card): a `track` navGroups route for
// `]N` / `[N` and the card's "k of n" rail. Synchronous, never throws, never
// writes, never spawns bob. Groups are the album's tracked fields in schema
// order; each group's head is the field's first declared track.
function navGroupsTrackParsePath(path) {
  try {
    const text = typeof path === "string" ? path : "";
    const normalized = text.replace(/\\/g, "/").replace(/^\.\//, "");
    if (!/\.md$/i.test(normalized)) return null;
    const parts = normalized.split("/");
    if (parts.length < 4) return null;
    if (parts[1] !== "tracks") return null;
    if (parts.some((part) => !part)) return null;
    const stem = parts[0];
    const field = parts[2];
    const value = parts[parts.length - 1].replace(/\.md$/i, "");
    if (!stem || !field || !value) return null;
    const ancestors = Object.freeze(parts.slice(3, -1));
    return Object.freeze({ stem, field, value, ancestors, path: normalized });
  } catch (_) {
    return null;
  }
}

function navGroupsTrackParentKey(item) {
  try {
    if (!item || typeof item !== "object") return null;
    const parent = item.parent;
    return typeof parent === "string" && parent ? parent : null;
  } catch (_) {
    return null;
  }
}

function navGroupsTrackEntry(report, stem) {
  try {
    if (!report || typeof report !== "object" || !stem) return null;
    const byStem = report.albumsByStem;
    if (byStem && typeof byStem.get === "function") {
      const entry = byStem.get(stem);
      if (entry && typeof entry === "object") return entry;
    }
    const albums = Array.isArray(report.albums) ? report.albums : [];
    return albums.find((entry) => entry && entry.stem === stem) || null;
  } catch (_) {
    return null;
  }
}

function navGroupsTrackLabel(item) {
  try {
    if (item && typeof item.label === "string" && item.label.trim()) return item.label.trim();
    if (item && typeof item.value === "string" && item.value.trim()) return item.value.trim();
    return "";
  } catch (_) {
    return "";
  }
}

function navGroupsTrackStop(plugin, item, groupLabel, landingFallback) {
  try {
    if (!item || typeof item.path !== "string" || !item.path) return null;
    const exists = typeof plugin?.navGroupsVaultHas === "function"
      ? plugin.navGroupsVaultHas(item.path)
      : false;
    const label = navGroupsTrackLabel(item) || landingFallback || "";
    return Object.freeze({
      path: item.path,
      target: navGroupsTarget(item.path),
      groupLabel,
      landingLabel: label,
      shortLabel: label,
      state: exists ? "exists" : "ghost",
      ghostReason: exists ? null : `${label || item.path} is not in the vault — run Sync albums to generate it`,
      wraps: false,
      source: "track",
    });
  } catch (_) {
    return null;
  }
}

function navGroupsTrackFieldLabel(entry, field) {
  try {
    const fields = entry && Array.isArray(entry.fields) ? entry.fields : [];
    const match = fields.find((item) => item && item.key === field);
    const label = match && typeof match.label === "string" ? match.label.trim() : "";
    return label || field;
  } catch (_) {
    return field;
  }
}

// The provider answer for one track page, or null when the path is not a
// track, the capability is missing, or the report does not cover the album.
// Empty rings and single-field albums resolve with a group but no jumps.
function navGroupsTrackResolve(plugin, request) {
  try {
    if (typeof navGroupsTarget !== "function" || typeof navGroupsOk !== "function"
      || typeof navGroupsGroup !== "function") return null;
    const path = request && typeof request.path === "string" ? request.path : "";
    const parsed = navGroupsTrackParsePath(path);
    if (!parsed) return null;
    const reportState = typeof plugin?.albumReportState === "function"
      ? plugin.albumReportState()
      : null;
    const report = reportState && reportState.report ? reportState.report : null;
    const capabilities = report && Array.isArray(report.capabilities) ? report.capabilities : [];
    if (!capabilities.includes("album_tracks_v1")) return null;
    const entry = navGroupsTrackEntry(report, parsed.stem);
    if (!entry) return null;
    const tracks = entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    const declaredFields = tracks && Array.isArray(tracks.fields) ? tracks.fields : [];
    const current = items.find((item) => item && item.path === parsed.path)
      || items.find((item) => item && item.field === parsed.field && item.value === parsed.value)
      || null;
    const wantParent = navGroupsTrackParentKey(current);
    const ring = items.filter((item) => item && item.field === parsed.field
      && navGroupsTrackParentKey(item) === wantParent);
    if (!ring.length) return null;
    const index = ring.findIndex((item) => item.path === parsed.path);
    const at = index >= 0 ? index : 0;
    const fieldLabel = navGroupsTrackFieldLabel(entry, parsed.field);
    const currentMembers = ring.map((item) => {
      const itemPath = item && typeof item.path === "string" ? item.path : "";
      const state = itemPath === parsed.path
        ? "current"
        : (typeof plugin?.navGroupsVaultHas === "function" && plugin.navGroupsVaultHas(itemPath)
          ? "exists"
          : "missing");
      return Object.freeze({ label: navGroupsTrackLabel(item), path: itemPath, state });
    });
    const group = navGroupsGroup({
      noun: parsed.field,
      label: fieldLabel,
      shortLabel: fieldLabel,
      position: at + 1,
      size: ring.length,
      index: null,
      count: ring.length,
      members: Object.freeze(currentMembers),
      atStart: at === 0,
      atEnd: at === ring.length - 1,
      enteringNext: null,
      enteringPrev: null,
    });
    // `]N` / `[N` jump between fields at each field's first declared track.
    const fieldKeys = declaredFields
      .map((field) => field && typeof field.key === "string" ? field.key : "")
      .filter(Boolean);
    const keys = fieldKeys.length ? fieldKeys : [parsed.field];
    const fieldIndex = Math.max(0, keys.indexOf(parsed.field));
    const headFor = (key) => items.find((item) => item && item.field === key) || null;
    let prevGroup = null;
    let nextGroup = null;
    if (keys.length > 1) {
      const prevKey = keys[(fieldIndex - 1 + keys.length) % keys.length];
      const nextKey = keys[(fieldIndex + 1) % keys.length];
      const prevHead = headFor(prevKey);
      const nextHead = headFor(nextKey);
      const prevLabel = navGroupsTrackFieldLabel(entry, prevKey);
      const nextLabel = navGroupsTrackFieldLabel(entry, nextKey);
      if (prevHead) {
        prevGroup = navGroupsTrackStop(plugin, prevHead, prevLabel, navGroupsTrackLabel(prevHead));
        if (prevGroup) prevGroup = Object.freeze({ ...prevGroup, wraps: fieldIndex === 0 });
      }
      if (nextHead) {
        nextGroup = navGroupsTrackStop(plugin, nextHead, nextLabel, navGroupsTrackLabel(nextHead));
        if (nextGroup) nextGroup = Object.freeze({ ...nextGroup, wraps: fieldIndex === keys.length - 1 });
      }
    }
    return navGroupsOk({
      route: "track",
      kind: "track",
      group: Object.freeze({
        ...group,
        enteringNext: nextGroup ? nextGroup.label || nextGroup.landingLabel : null,
        enteringPrev: prevGroup ? prevGroup.label || prevGroup.landingLabel : null,
      }),
      prevGroup,
      nextGroup,
    });
  } catch (_) {
    return null;
  }
}
