// Derived Links cabinet (bob-cli-wc.3): a passive content provider that
// lists same-album outgoing and incoming record links for canonical record
// hosts. No stored callout, no absorption claim, no Sync action, nothing
// hidden: authored body links stay visible and untouched. Synchronous
// applies/paintKey over the shared per-plugin record-link index; snippet
// bodies load lazily only after the cabinet opens. Never throws, never
// writes, never spawns bob.
const CABINET_LINKS_KIND = "links";
const CABINET_LINKS_ELIGIBLE_SPECIES = Object.freeze(["record"]);

// Session-only Show hidden choices per host path. Never frontmatter.
const cabinetLinksRevealStates = new Map();
// Content generations bumped on every index notification per host path.
// They guard late snippet reads against stale text; the paint key stays
// content-only (displayed rows, hidden/broken totals, state, reveal, and
// host group), so a notification that leaves rows unchanged neither
// rebuilds the card nor re-reads snippets, and an open cabinet keeps
// keyboard focus.
const cabinetLinksRevisions = new Map();
// Last painted digest per host path. `paintKey` and the OnBuilt repaint
// walk read it; a changed projection rebuilds the body.
const cabinetLinksLastDigests = new Map();
// Warm-empty hosts are recorded so the cold-window check can tell a
// never-warm cold host (no cabinet) from a previously warm mount that
// keeps its rows with a quiet updating stamp.
const cabinetLinksWarmEmpty = new Set();

// Per-plugin per-path index subscriptions with refcounting. The record
// foot ensures one subscription per mounted record path even when the host
// currently has no Links panel, so a cold host or a warm-empty B gains its
// first inbound link when A changes. Never one subscription per repaint.
const cabinetLinksSubscriptions = new WeakMap();

function cabinetLinksPath(value) {
  try {
    if (typeof propertyCardCabinetPath === "function") return propertyCardCabinetPath(value);
  } catch (_) {}
  return typeof value === "string" ? value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "") : "";
}

function cabinetLinksRevealFor(path) {
  try {
    return cabinetLinksRevealStates.get(cabinetLinksPath(path)) === true;
  } catch (_) {
    return false;
  }
}

function cabinetLinksSetReveal(path, reveal) {
  const key = cabinetLinksPath(path);
  if (!key) return false;
  try {
    if (reveal === true) cabinetLinksRevealStates.set(key, true);
    else cabinetLinksRevealStates.delete(key);
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetLinksRevisionFor(path) {
  try {
    return Number(cabinetLinksRevisions.get(cabinetLinksPath(path))) || 0;
  } catch (_) { return 0; }
}

function cabinetLinksBumpRevision(path) {
  const key = cabinetLinksPath(path);
  if (!key) return 0;
  const next = cabinetLinksRevisionFor(key) + 1;
  try {
    cabinetLinksRevisions.set(key, next);
  } catch (_) {}
  return next;
}

function cabinetLinksIsRecordHost(plugin, path) {
  try {
    if (!plugin || !path) return false;
    const app = plugin.app;
    if (!app) return false;
    if (typeof recordSheetIdentityModel !== "function") return false;
    const file = app.vault && typeof app.vault.getAbstractFileByPath === "function"
      ? app.vault.getAbstractFileByPath(path)
      : null;
    if (!file) return false;
    const cache = app.metadataCache && typeof app.metadataCache.getFileCache === "function"
      ? app.metadataCache.getFileCache(file)
      : null;
    const frontmatter = cache && cache.frontmatter && typeof cache.frontmatter === "object" && !Array.isArray(cache.frontmatter)
      ? cache.frontmatter
      : null;
    if (!frontmatter) return false;
    return recordSheetIdentityModel(path, {
      desktop: true, frontmatter, cache, metadataCache: app.metadataCache, vault: app.vault,
    }) != null;
  } catch (_) {
    return false;
  }
}

function cabinetLinksRowDigest(row) {
  try {
    return JSON.stringify([
      row.path,
      row.title,
      row.statusEmoji || "",
      (row.group && row.group.key) || "",
      (row.group && row.group.label) || "",
      row.mutual === true,
      Number(row.visibleCount) || 0,
      Number(row.hiddenCount) || 0,
      row.newestDate || null,
      (Array.isArray(row.positions) ? row.positions : []).map((position) => [position.line, position.ch, position.date || "", position.frontmatter === true]),
    ]);
  } catch (_) {
    return String((row && row.path) || "");
  }
}

function cabinetLinksHalfDisplayed(row, reveal) {
  if (!row) return false;
  if (reveal === true) return true;
  return (Number(row.visibleCount) || 0) > 0;
}

function cabinetLinksHiddenOnlyNeighbourCount(out, incoming) {
  const paths = new Set();
  const consider = (row) => {
    if (!row || !row.path) return;
    if ((Number(row.visibleCount) || 0) <= 0) paths.add(row.path);
  };
  for (const row of out) consider(row);
  for (const row of incoming) consider(row);
  return paths.size;
}

function cabinetLinksMergedNeighbour(outRow, inRow, direction) {
  const member = outRow || inRow;
  const outHidden = Boolean(outRow) && (Number(outRow.visibleCount) || 0) <= 0;
  const inHidden = Boolean(inRow) && (Number(inRow.visibleCount) || 0) <= 0;
  const hiddenOnly = (!outRow || outHidden) && (!inRow || inHidden);
  const outDate = outRow && outRow.newestDate ? String(outRow.newestDate) : "";
  const inDate = inRow && inRow.newestDate ? String(inRow.newestDate) : "";
  let newestDate = null;
  if (outDate && inDate) newestDate = outDate >= inDate ? outDate : inDate;
  else newestDate = outDate || inDate || null;
  return {
    path: member.path,
    title: member.title,
    statusEmoji: member.statusEmoji,
    group: member.group,
    direction,
    out: outRow || null,
    in: inRow || null,
    hiddenOnly,
    newestDate,
  };
}

// Merge displayed halves into one row per neighbour: ⇄ both, then remaining
// → out, then ← in. Each block keeps the index's walk order. Direction comes
// from displayed halves, never the index's mutual flag (that also counts
// hidden edges).
function cabinetLinksMergeDisplayedRows(displayedOut, displayedIn) {
  const inByPath = new Map();
  for (const row of displayedIn) {
    if (row && row.path && !inByPath.has(row.path)) inByPath.set(row.path, row);
  }
  const rows = [];
  const seen = new Set();
  for (const row of displayedOut) {
    if (!row || !row.path || seen.has(row.path)) continue;
    if (inByPath.has(row.path)) {
      rows.push(cabinetLinksMergedNeighbour(row, inByPath.get(row.path), "both"));
      seen.add(row.path);
    }
  }
  for (const row of displayedOut) {
    if (!row || !row.path || seen.has(row.path)) continue;
    rows.push(cabinetLinksMergedNeighbour(row, null, "out"));
    seen.add(row.path);
  }
  for (const row of displayedIn) {
    if (!row || !row.path || seen.has(row.path)) continue;
    rows.push(cabinetLinksMergedNeighbour(null, row, "in"));
    seen.add(row.path);
  }
  return rows;
}

// One display projection for header counts, body rows, threshold count, and
// digest. Deduplication per neighbour per direction is the index's own; the
// cabinet merges those halves into one row per neighbour. Visible lane lists
// exclude hidden-only neighbours until Show hidden. Returns null when no
// cabinet mounts.
function cabinetLinksProjectionFor(plugin, path) {
  try {
    const key = cabinetLinksPath(path);
    if (!key || !plugin || typeof recordLinkIndexForPlugin !== "function") return null;
    const index = recordLinkIndexForPlugin(plugin);
    if (!index) return null;
    const raw = typeof recordLinkIndexRead === "function" ? recordLinkIndexRead(index, key) : null;
    if (!raw || typeof raw !== "object") return null;
    const state = String(raw.state || "unavailable");
    if (state === "unavailable") return null;
    const out = Array.isArray(raw.out) ? raw.out : [];
    const incoming = Array.isArray(raw.in) ? raw.in : [];
    const broken = Array.isArray(raw.broken) ? raw.broken : [];
    const reveal = cabinetLinksRevealFor(key);
    if (state === "cold" && out.length === 0 && incoming.length === 0 && broken.length === 0) {
      if (!cabinetLinksWarmEmpty.has(key)) return null;
    }
    if (state === "warm" && out.length === 0 && incoming.length === 0 && broken.length === 0) {
      try { cabinetLinksWarmEmpty.add(key); } catch (_) {}
      return null;
    }
    if (state === "warm") {
      try { cabinetLinksWarmEmpty.delete(key); } catch (_) {}
    }
    const hiddenOnly = cabinetLinksHiddenOnlyNeighbourCount(out, incoming);
    const displayedOut = out.filter((row) => cabinetLinksHalfDisplayed(row, reveal));
    const displayedIn = incoming.filter((row) => cabinetLinksHalfDisplayed(row, reveal));
    const rows = cabinetLinksMergeDisplayedRows(displayedOut, displayedIn);
    if (rows.length === 0 && broken.length === 0 && hiddenOnly === 0) return null;
    const count = rows.length;
    const revision = cabinetLinksRevisionFor(key);
    const hostGroup = raw.hostGroup && typeof raw.hostGroup === "object"
      ? { key: String(raw.hostGroup.key || ""), label: String(raw.hostGroup.label || "") }
      : { key: "", label: "" };
    const digest = JSON.stringify({
      state,
      reveal,
      hostGroup: [hostGroup.key, hostGroup.label],
      out: displayedOut.map(cabinetLinksRowDigest),
      in: displayedIn.map(cabinetLinksRowDigest),
      broken: broken.map(cabinetLinksRowDigest),
      hiddenCount: Number(raw.hiddenCount) || 0,
    });
    return {
      state, reveal, revision, digest, hostGroup,
      out: displayedOut, in: displayedIn, broken, rows,
      hiddenOnly, hiddenCount: Number(raw.hiddenCount) || 0,
      count, cold: state === "cold",
    };
  } catch (_) {
    return null;
  }
}

function cabinetLinksSummaryFor(projection) {
  try {
    const rows = Array.isArray(projection.rows) ? projection.rows : [];
    let both = 0;
    let out = 0;
    let incoming = 0;
    for (const row of rows) {
      if (row.direction === "both") both += 1;
      else if (row.direction === "out") out += 1;
      else if (row.direction === "in") incoming += 1;
    }
    const parts = [];
    if (both > 0) parts.push(`⇄ ${both}`);
    if (out > 0) parts.push(`→ ${out}`);
    if (incoming > 0) parts.push(`← ${incoming}`);
    let text = parts.length ? parts.join(" · ") : "none";
    if (projection.reveal !== true && projection.hiddenOnly > 0) text += ` · ${projection.hiddenOnly} hidden`;
    if (projection.cold === true) text += " · updating";
    return text;
  } catch (_) {
    return "Links";
  }
}

function cabinetLinksAttentionFor(projection) {
  try {
    const total = Array.isArray(projection.broken) ? projection.broken.length : 0;
    if (!Number.isInteger(total) || total <= 0) return null;
    return {
      icon: "⚠",
      word: total === 1 ? "broken" : "broken",
      count: total,
      title: total === 1 ? "1 record link target is not in the album" : `${total} record link targets are not in the album`,
    };
  } catch (_) {
    return null;
  }
}

function cabinetLinksProblemsFor(projection) {
  try {
    const total = Array.isArray(projection.broken) ? projection.broken.length : 0;
    if (!Number.isInteger(total) || total <= 0) return "";
    return `links-broken:${total}`;
  } catch (_) {
    return "";
  }
}

// Provider applies result for one host card, or null when no cabinet
// applies. Synchronous over the warmed index only: a host never seen warm
// (cold with no rows, or unavailable) returns null with no flash and
// nothing latched. Warm with no visible, hidden, or broken rows returns
// null; hidden-only and broken-only results still mount. A previously warm
// mount retains its rows during a cold window with a quiet updating stamp.
function cabinetLinksAppliesFor(plugin, context = {}) {
  try {
    const path = cabinetLinksPath(context.path);
    if (!path) return null;
    const species = String(context.species || "");
    if (!CABINET_LINKS_ELIGIBLE_SPECIES.includes(species)) {
      if (species) return null;
      if (!cabinetLinksIsRecordHost(plugin, path)) return null;
    }
    const projection = cabinetLinksProjectionFor(plugin, path);
    if (!projection) return null;
    try { cabinetLinksLastDigests.set(path, projection.digest); } catch (_) {}
    return {
      summary: cabinetLinksSummaryFor(projection),
      count: projection.count,
      attention: cabinetLinksAttentionFor(projection),
      problems: cabinetLinksProblemsFor(projection),
    };
  } catch (_) {
    return null;
  }
}

// The paint key reflects the rows `applies` and `buildBody` would use
// right now (warm rows, else the last warm snapshot, plus the reveal
// choice and a content revision), so it also serves as the card-signature
// digest for this derived cabinet. Pure: it records no painted digest.
function cabinetLinksPaintKeyFor(plugin, path) {
  try {
    const key = cabinetLinksPath(path);
    if (!key) return "links-empty";
    const projection = cabinetLinksProjectionFor(plugin, key);
    if (!projection) return "links-empty";
    return `links:${projection.digest.length}:${projection.digest}`;
  } catch (_) {
    return "links-empty";
  }
}

// Choose the newest visible mention for an inbound snippet: the newest
// dated mention from the index's per-mention stamp dates, else the last
// mention in document order. Hidden subtree text is never a snippet;
// hidden-only rows get no snippet read.
function cabinetLinksNewestVisiblePosition(row, sourceText = "") {
  try {
    const positions = (Array.isArray(row.positions) ? row.positions : [])
      .filter((position) => position?.frontmatter !== true)
      .slice()
      .sort((left, right) => Number(left?.line) - Number(right?.line) || Number(left?.ch) - Number(right?.ch));
    if (!positions.length) return null;
    let newest = null;
    let newestDate = "";
    for (const position of positions) {
      const date = (sourceText && typeof recordLinkIndexMentionStamp === "function"
        ? recordLinkIndexMentionStamp(sourceText, position)
        : null) || (position && position.date);
      if (!date) continue;
      if (!newest || date > newestDate) {
        newest = position;
        newestDate = date;
      }
    }
    if (newest) return { ...newest, date: newestDate };
    return positions[positions.length - 1] || null;
  } catch (_) {
    return null;
  }
}

// Format an index newestDate (YYYY-MM-DD) as a short month-day ("Dec 8")
// for row display. Returns "" when no date is present.
function cabinetLinksFormatDate(value) {
  try {
    const raw = String(value || "").trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    if (!match) return "";
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isInteger(month) || month < 1 || month > 12) return "";
    if (!Number.isInteger(day) || day < 1 || day > 31) return "";
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${names[month - 1]} ${day}`;
  } catch (_) {
    return "";
  }
}

function cabinetLinksFirstVisiblePosition(row) {
  try {
    const positions = Array.isArray(row.positions) ? row.positions : [];
    return positions[0] || null;
  } catch (_) {
    return null;
  }
}

// Ensure one shared index subscription per mounted record path. The record
// foot calls this for every mounted record path — even without a Links
// panel — so a cold host or a warm-empty B gains its first inbound link
// when A changes. Idempotent per path (no per-repaint accumulation):
// repeated calls for one mounted path share a single subscription, and
// the sync below releases paths with no live mounts. Released on path
// changes, view teardown, replaced mounts, and plugin unload.
function cabinetLinksEnsureSubscription(plugin, path) {
  try {
    const key = cabinetLinksPath(path);
    if (!plugin || !key || typeof recordLinkIndexForPlugin !== "function") return () => false;
    let byPath = cabinetLinksSubscriptions.get(plugin);
    if (!byPath) {
      byPath = new Map();
      cabinetLinksSubscriptions.set(plugin, byPath);
    }
    const existing = byPath.get(key);
    if (existing) return () => cabinetLinksReleaseSubscription(plugin, key);
    const index = recordLinkIndexForPlugin(plugin);
    if (!index) return () => false;
    const entry = { refs: 1, release: null };
    try {
      entry.release = typeof recordLinkIndexSubscribe === "function"
        ? recordLinkIndexSubscribe(index, key, () => {
          try {
            const painted = cabinetLinksLastDigests.get(key);
            const next = cabinetLinksProjectionFor(plugin, key)?.digest || "";
            if (painted && painted !== next) cabinetLinksBumpRevision(key);
            cabinetLinksScheduleMountedReconcile(plugin);
          } catch (_) {}
        })
        : null;
    } catch (_) {
      entry.release = null;
    }
    byPath.set(key, entry);
    return () => cabinetLinksReleaseSubscription(plugin, key);
  } catch (_) {
    return () => false;
  }
}

function cabinetLinksReleaseSubscription(plugin, path) {
  try {
    const key = cabinetLinksPath(path);
    if (!plugin || !key) return false;
    const byPath = cabinetLinksSubscriptions.get(plugin);
    if (!byPath) return false;
    const entry = byPath.get(key);
    if (!entry) return false;
    byPath.delete(key);
    try {
      if (typeof entry.release === "function") entry.release();
    } catch (_) {}
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetLinksReleaseAllForPlugin(plugin) {
  try {
    const byPath = cabinetLinksSubscriptions.get(plugin);
    if (!byPath) return 0;
    let count = 0;
    for (const entry of Array.from(byPath.values())) {
      try {
        if (typeof entry.release === "function") entry.release();
        count += 1;
      } catch (_) {}
    }
    byPath.clear();
    return count;
  } catch (_) {
    return 0;
  }
}

// Reconcile per-path index subscriptions with the live record foot mounts.
// Ensures one shared subscription for every mounted record path (even
// without a Links panel) and releases paths with no live mounts: path
// changes, view teardown, and replaced mounts converge here. Idempotent,
// so the foot can call it on every paint without accumulating
// subscriptions. Also schedules a mounted reconcile to avoid losing
// initial warm-up notifications in the gap after stack registration.
function cabinetLinksSyncRecordSubscriptions(plugin) {
  try {
    if (!plugin) return 0;
    let mounts = null;
    try {
      mounts = typeof propertyCardFootMounts !== "undefined" ? propertyCardFootMounts : null;
    } catch (_) {
      mounts = null;
    }
    const live = new Set();
    if (mounts && typeof mounts.values === "function") {
      for (const entry of mounts.values()) {
        try {
          if (!entry || entry.species !== "record") continue;
          const node = entry.node;
          if (node && node.isConnected === false) continue;
          if (entry.path) live.add(cabinetLinksPath(entry.path));
        } catch (_) {}
      }
    }
    let ensured = 0;
    for (const mountedPath of live) {
      try {
        const byPath = cabinetLinksSubscriptions.get(plugin);
        if (!byPath || !byPath.has(mountedPath)) {
          cabinetLinksEnsureSubscription(plugin, mountedPath);
          ensured += 1;
        }
      } catch (_) {}
    }
    try {
      const byPath = cabinetLinksSubscriptions.get(plugin);
      if (byPath) {
        for (const subscribed of Array.from(byPath.keys())) {
          if (!live.has(subscribed)) {
            try { cabinetLinksReleaseSubscription(plugin, subscribed); } catch (_) {}
          }
        }
      }
    } catch (_) {}
    try { cabinetLinksScheduleMountedReconcile(plugin); } catch (_) {}
    return ensured;
  } catch (_) {
    return 0;
  }
}

// Walk registered cabinet mounts and request a repaint wherever the
// current projection digest differs from that mount's last painted one.
// A cold first paint gains its cabinet once the index warms. Never throws.
function cabinetLinksHandleBuilt(plugin) {
  try {
    if (!plugin) return 0;
    let mounts = null;
    try {
      mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    } catch (_) {
      mounts = null;
    }
    if (!mounts || typeof mounts[Symbol.iterator] !== "function") return 0;
    const snapshot = Array.from(mounts);
    const pathCurrent = new Map();
    const affected = [];
    for (const mount of snapshot) {
      try {
        if (!mount || mount.plugin !== plugin) continue;
        const mountPath = cabinetLinksPath(mount.path);
        if (!mountPath) continue;
        let digest;
        if (pathCurrent.has(mountPath)) {
          digest = pathCurrent.get(mountPath);
        } else {
          let current = null;
          try {
            const projection = cabinetLinksProjectionFor(plugin, mountPath);
            current = projection ? projection.digest : "";
          } catch (_) {
            current = "";
          }
          digest = current == null ? "" : String(current);
          pathCurrent.set(mountPath, digest);
        }
        let lastForMount;
        try {
          lastForMount = Object.prototype.hasOwnProperty.call(mount, "__bobLinksLastDigest")
            ? mount.__bobLinksLastDigest
            : undefined;
        } catch (_) {
          lastForMount = undefined;
        }
        const normLast = lastForMount === undefined || lastForMount === null ? "" : String(lastForMount);
        if (digest === normLast) continue;
        affected.push({ mount, mountPath, digest });
      } catch (_) {}
    }
    if (!affected.length) return 0;
    let requested = 0;
    const succeededPaths = new Map();
    for (const item of affected) {
      let ok = false;
      try {
        if (typeof propertyCardCabinetRequestRepaint === "function") {
          ok = propertyCardCabinetRequestRepaint(item.mount.view, item.mountPath, CABINET_LINKS_KIND) === true;
        }
      } catch (_) {
        ok = false;
      }
      if (ok) {
        requested += 1;
        try {
          item.mount.__bobLinksLastDigest = item.digest;
        } catch (_) {}
        if (!succeededPaths.has(item.mountPath)) succeededPaths.set(item.mountPath, item.digest);
      }
    }
    try {
      for (const entry of succeededPaths) {
        try {
          if (entry[1]) cabinetLinksLastDigests.set(entry[0], entry[1]);
          else cabinetLinksLastDigests.delete(entry[0]);
        } catch (_) {}
      }
    } catch (_) {}
    return requested;
  } catch (_) {
    return 0;
  }
}

function cabinetLinksScheduleMountedReconcile(plugin) {
  try {
    const reconcile = () => {
      try { cabinetLinksHandleBuilt(plugin); } catch (_) {}
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(reconcile);
      return true;
    }
    if (typeof setTimeout === "function") {
      setTimeout(reconcile, 0);
      return true;
    }
    reconcile();
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetLinksClearMountDigests(plugin) {
  try {
    let mounts = null;
    try {
      mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    } catch (_) {
      mounts = null;
    }
    if (!mounts || typeof mounts[Symbol.iterator] !== "function") return false;
    for (const mount of Array.from(mounts)) {
      try {
        if (plugin && mount && mount.plugin !== plugin) continue;
        if (mount && Object.prototype.hasOwnProperty.call(mount, "__bobLinksLastDigest")) {
          try {
            delete mount.__bobLinksLastDigest;
          } catch (_) {
            try {
              mount.__bobLinksLastDigest = undefined;
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetLinksClearLastDigests() {
  try { cabinetLinksLastDigests.clear(); } catch (_) {}
  try { cabinetLinksWarmEmpty.clear(); } catch (_) {}
  try { cabinetLinksRevealStates.clear(); } catch (_) {}
  try { cabinetLinksRevisions.clear(); } catch (_) {}
  try { cabinetLinksClearMountDigests(null); } catch (_) {}
  return true;
}

function cabinetLinksResetForTests() {
  cabinetLinksClearLastDigests();
  return true;
}

// Register the links provider for one plugin instance. Idempotent per
// plugin; the release unregisters the provider slot, both index event
// wiring (owned by the shared per-plugin index), and every per-path
// subscription. Never throws.
function cabinetLinksRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetLinksUnregister === "function") return plugin.cabinetLinksUnregister;
    const provider = {
      derived: true,
      applies: (context) => cabinetLinksAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetLinksPaintKeyFor(plugin, path),
      onStackMounted: () => cabinetLinksScheduleMountedReconcile(plugin),
      onOpen: () => cabinetLinksScheduleMountedReconcile(plugin),
      buildBody: ({ doc, path, view, component, container, readingScope }) => {
        cabinetLinksBuildBody(plugin, { doc, path, view, component, container, readingScope });
      },
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_LINKS_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    const release = () => {
      let ok = false;
      try { ok = unregister() === true; } catch (_) {}
      try { cabinetLinksReleaseAllForPlugin(plugin); } catch (_) {}
      try {
        if (typeof recordLinkIndexReleasePlugin === "function") recordLinkIndexReleasePlugin(plugin);
      } catch (_) {}
      if (ok) cabinetLinksClearLastDigests();
      try {
        if (plugin.cabinetLinksUnregister === release) plugin.cabinetLinksUnregister = null;
      } catch (_) {}
      return ok;
    };
    try {
      plugin.cabinetLinksUnregister = release;
    } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetLinksTeardownPlugin(plugin) {
  try {
    if (plugin && typeof plugin.cabinetLinksUnregister === "function") {
      const release = plugin.cabinetLinksUnregister;
      plugin.cabinetLinksUnregister = null;
      try { release(); } catch (_) {}
    }
  } catch (_) {}
  try { cabinetLinksReleaseAllForPlugin(plugin); } catch (_) {}
  try {
    if (typeof propertyCardCabinetProvidersReleasePlugin === "function") {
      propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
}

class BobLedgerToolsCabinetLinksMixin {
  setupCabinetLinks() {
    if (this.cabinetLinksSetupDone === true) return false;
    this.cabinetLinksSetupDone = true;
    try {
      if (typeof cabinetLinksRegisterProvider === "function") cabinetLinksRegisterProvider(this);
    } catch (_) {}
    return true;
  }

  teardownCabinetLinks() {
    this.cabinetLinksSetupDone = false;
    try {
      if (typeof cabinetLinksTeardownPlugin === "function") cabinetLinksTeardownPlugin(this);
    } catch (_) {}
    return true;
  }
}
