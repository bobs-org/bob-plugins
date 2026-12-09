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
// Content revisions bumped on every index notification per host path, so a
// source-sentence edit that keeps the same edges still invalidates the
// paint key and refreshes stale snippet text.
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
      (Array.isArray(row.positions) ? row.positions : []).map((position) => [position.line, position.ch]),
      (Array.isArray(row.hiddenPositions) ? row.hiddenPositions : []).map((position) => [position.line, position.ch]),
    ]);
  } catch (_) {
    return String((row && row.path) || "");
  }
}

// One display projection for header counts, body rows, threshold count, and
// digest. Deduplication per neighbour per direction is the index's own; the
// walk order and groups are preserved. Visible lane counts exclude
// hidden-only neighbours; ×N counts visible mentions. Mutual neighbours
// remain one row in each lane. Returns null when no cabinet mounts.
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
    const hiddenOnly = [...out, ...incoming].filter((row) => (Number(row.visibleCount) || 0) <= 0).length;
    const displayedOut = reveal ? out.slice() : out.filter((row) => (Number(row.visibleCount) || 0) > 0);
    const displayedIn = reveal ? incoming.slice() : incoming.filter((row) => (Number(row.visibleCount) || 0) > 0);
    if (displayedOut.length === 0 && displayedIn.length === 0 && broken.length === 0 && hiddenOnly === 0) return null;
    const count = displayedOut.length + displayedIn.length;
    const revision = cabinetLinksRevisionFor(key);
    const digest = JSON.stringify({
      state,
      reveal,
      revision,
      out: displayedOut.map(cabinetLinksRowDigest),
      in: displayedIn.map(cabinetLinksRowDigest),
      broken: broken.map(cabinetLinksRowDigest),
      hiddenCount: Number(raw.hiddenCount) || 0,
    });
    return {
      state, reveal, revision, digest,
      out: displayedOut, in: displayedIn, broken,
      hiddenOnly, hiddenCount: Number(raw.hiddenCount) || 0,
      count, cold: state === "cold",
    };
  } catch (_) {
    return null;
  }
}

function cabinetLinksSummaryFor(projection) {
  try {
    const out = projection.out.length;
    const incoming = projection.in.length;
    let text = `→ ${out} · ← ${incoming}`;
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

// Choose the newest visible mention for an inbound snippet: prefer the
// newest dated bullet the helper can resolve, else the deterministic
// source-order fallback the index already stores first. Hidden subtree
// text is never a snippet; hidden-only rows get no snippet read.
function cabinetLinksNewestVisiblePosition(row) {
  try {
    const positions = Array.isArray(row.positions) ? row.positions : [];
    if (!positions.length) return null;
    return positions[positions.length - 1] || positions[0] || null;
  } catch (_) {
    return null;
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

// The lazy provider body: two labelled lanes of deduplicated rows plus a
// session-only Show hidden control. Snippet reads run only after the
// cabinet opens, one cached read per source revision, guarded so late
// reads cannot paint a different record or restore stale text.
function cabinetLinksBuildBody(plugin, options = {}) {
  try {
    const doc = options.doc || null;
    const container = options.container || null;
    const path = cabinetLinksPath(options.path);
    if (!plugin || !doc || !container || !path) return;
    while (container.firstChild) {
      try { container.removeChild(container.firstChild); } catch (_) { break; }
    }
    const projection = cabinetLinksProjectionFor(plugin, path);
    if (!projection) {
      try {
        if (typeof propertyCardCabinetRenderFailureLine === "function") {
          const line = propertyCardCabinetRenderFailureLine(doc, "No record links");
          if (line) container.appendChild(line);
        }
      } catch (_) {}
      return;
    }
    try { cabinetLinksLastDigests.set(path, projection.digest); } catch (_) {}
    const list = (rows, lane) => {
      const section = typeof propertyCardCabinetCreateEl === "function"
        ? propertyCardCabinetCreateEl(doc, "section", `bob-cabinet-links-lane bob-cabinet-links-lane-${lane}`)
        : null;
      if (!section) return null;
      const heading = doc.createElement("h3");
      try { heading.setAttribute("class", "bob-cabinet-links-lane-head"); } catch (_) {}
      const label = lane === "out" ? `LINKS TO · ${rows.length}` : `LINKED FROM · ${rows.length}`;
      try {
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(heading, label);
        else heading.textContent = label;
      } catch (_) {}
      try { section.appendChild(heading); } catch (_) {}
      const ul = typeof propertyCardCabinetCreateEl === "function"
        ? propertyCardCabinetCreateEl(doc, "ul", "bob-cabinet-links-list")
        : null;
      if (!ul) {
        try { container.appendChild(section); } catch (_) {}
        return section;
      }
      for (const row of rows) {
        try {
          const item = cabinetLinksBuildRow(plugin, doc, path, row, lane, projection);
          if (item) {
            try { ul.appendChild(item); } catch (_) {}
          }
        } catch (_) {}
      }
      try { section.appendChild(ul); } catch (_) {}
      return section;
    };
    const outSection = list(projection.out, "out");
    const inSection = list(projection.in, "in");
    if (outSection) {
      try { container.appendChild(outSection); } catch (_) {}
    }
    if (inSection) {
      try { container.appendChild(inSection); } catch (_) {}
    }
    if (Array.isArray(projection.broken) && projection.broken.length) {
      try {
        const brokenSection = cabinetLinksBuildBroken(plugin, doc, path, projection.broken);
        if (brokenSection) container.appendChild(brokenSection);
      } catch (_) {}
    }
    if (projection.reveal !== true && projection.hiddenOnly > 0) {
      try {
        const show = doc.createElement("button");
        try { show.setAttribute("class", "bob-cabinet-links-show-hidden"); } catch (_) {}
        try { show.setAttribute("type", "button"); } catch (_) {}
        try { show.setAttribute("aria-label", `Show ${projection.hiddenOnly} hidden record links`); } catch (_) {}
        try {
          if (typeof propertyCardCabinetSetText === "function") {
            propertyCardCabinetSetText(show, `Show hidden (${projection.hiddenOnly})`);
          } else show.textContent = `Show hidden (${projection.hiddenOnly})`;
        } catch (_) {}
        try {
          show.addEventListener("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            cabinetLinksSetReveal(path, true);
            cabinetLinksBumpRevision(path);
            if (typeof propertyCardCabinetRequestRepaint === "function") {
              const view = options.view || null;
              if (view) propertyCardCabinetRequestRepaint(view, path, CABINET_LINKS_KIND);
            }
          });
        } catch (_) {}
        container.appendChild(show);
      } catch (_) {}
    }
    try {
      if (typeof propertyCardCabinetBindBodyLinks === "function") {
        propertyCardCabinetBindBodyLinks(container, path, plugin);
      }
    } catch (_) {}
    cabinetLinksFillSnippets(plugin, { doc, container, path, projection, view: options.view || null });
  } catch (_) {}
}

function cabinetLinksRowLabel(row) {
  try {
    return String(row.title || "").trim() || String(row.path || "").split("/").pop().replace(/\.md$/i, "") || "Record";
  } catch (_) {
    return "Record";
  }
}

function cabinetLinksBuildRow(plugin, doc, hostPath, row, lane, projection) {
  const li = doc.createElement("li");
  try { li.setAttribute("class", `bob-cabinet-links-row bob-cabinet-links-row-${lane}${row.mutual === true ? " is-mutual" : ""}`); } catch (_) {}
  const hiddenOnly = (Number(row.visibleCount) || 0) <= 0;
  if (hiddenOnly) {
    try { li.setAttribute("data-links-hidden", "true"); } catch (_) {}
  }
  const emoji = String(row.statusEmoji || "");
  if (emoji) {
    try {
      const badge = doc.createElement("span");
      try { badge.setAttribute("class", "bob-cabinet-links-emoji"); } catch (_) {}
      try { badge.setAttribute("aria-hidden", "true"); } catch (_) {}
      if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(badge, emoji);
      else badge.textContent = emoji;
      li.appendChild(badge);
    } catch (_) {}
  }
  const link = doc.createElement("a");
  try {
    link.setAttribute("class", "internal-link");
    link.setAttribute("data-href", row.path);
    link.setAttribute("href", row.path);
  } catch (_) {}
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(link, cabinetLinksRowLabel(row));
    else link.textContent = cabinetLinksRowLabel(row);
  } catch (_) {}
  try { li.appendChild(link); } catch (_) {}
  const groupLabel = String((row.group && row.group.label) || "").trim();
  if (groupLabel) {
    try {
      const chip = doc.createElement("span");
      try { chip.setAttribute("class", "bob-cabinet-links-group"); } catch (_) {}
      try {
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(chip, groupLabel);
        else chip.textContent = groupLabel;
      } catch (_) {}
      li.appendChild(chip);
    } catch (_) {}
  }
  if (row.mutual === true) {
    try {
      const mutual = doc.createElement("span");
      try { mutual.setAttribute("class", "bob-cabinet-links-mutual"); } catch (_) {}
      try { mutual.setAttribute("aria-hidden", "true"); } catch (_) {}
      try { mutual.setAttribute("title", "Linked in both directions"); } catch (_) {}
      if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(mutual, "⇄");
      else mutual.textContent = "⇄";
      li.appendChild(mutual);
    } catch (_) {}
  }
  const visibleCount = Number(row.visibleCount) || 0;
  if (visibleCount > 1) {
    try {
      const mult = doc.createElement("span");
      try { mult.setAttribute("class", "bob-cabinet-links-mult"); } catch (_) {}
      if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(mult, `×${visibleCount}`);
      else mult.textContent = `×${visibleCount}`;
      li.appendChild(mult);
    } catch (_) {}
  }
  if (row.newestDate) {
    try {
      const date = doc.createElement("span");
      try { date.setAttribute("class", "bob-cabinet-links-date"); } catch (_) {}
      if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(date, String(row.newestDate));
      else date.textContent = String(row.newestDate);
      li.appendChild(date);
    } catch (_) {}
  }
  if (lane === "out") {
    const position = cabinetLinksFirstVisiblePosition(row) || cabinetLinksNewestVisiblePosition(row);
    if (position && Number.isInteger(position.line)) {
      try {
        const jump = doc.createElement("button");
        try { jump.setAttribute("class", "bob-cabinet-links-jump"); } catch (_) {}
        try { jump.setAttribute("type", "button"); } catch (_) {}
        try { jump.setAttribute("aria-label", `Jump to link to ${cabinetLinksRowLabel(row)} in this record`); } catch (_) {}
        try { jump.setAttribute("title", "Jump to this link in the current record"); } catch (_) {}
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(jump, "↧");
        else jump.textContent = "↧";
        try {
          jump.addEventListener("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            try { event?.stopPropagation?.(); } catch (_) {}
            const line = Number(position.line) + 1;
            if (typeof plugin.recordSheetOpenSource === "function") void plugin.recordSheetOpenSource(hostPath, line);
          });
        } catch (_) {}
        li.appendChild(jump);
      } catch (_) {}
    }
  } else {
    const position = cabinetLinksNewestVisiblePosition(row);
    if (position && Number.isInteger(position.line)) {
      try {
        const snippet = doc.createElement("button");
        try { snippet.setAttribute("class", "bob-cabinet-links-snippet is-loading"); } catch (_) {}
        try { snippet.setAttribute("type", "button"); } catch (_) {}
        try { snippet.setAttribute("data-links-snippet", `${row.path}\u0000${position.line}:${position.ch}`); } catch (_) {}
        try { snippet.setAttribute("aria-label", `Open link from ${cabinetLinksRowLabel(row)} at its newest mention`); } catch (_) {}
        try {
          if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(snippet, "…");
          else snippet.textContent = "…";
        } catch (_) {}
        try {
          snippet.addEventListener("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            try { event?.stopPropagation?.(); } catch (_) {}
            const line = Number(position.line) + 1;
            if (typeof plugin.recordSheetOpenSource === "function") void plugin.recordSheetOpenSource(row.path, line);
          });
        } catch (_) {}
        li.appendChild(snippet);
      } catch (_) {}
    }
  }
  return li;
}

function cabinetLinksBuildBroken(plugin, doc, hostPath, rows) {
  const section = typeof propertyCardCabinetCreateEl === "function"
    ? propertyCardCabinetCreateEl(doc, "section", "bob-cabinet-links-lane bob-cabinet-links-lane-broken")
    : null;
  if (!section) return null;
  const heading = doc.createElement("h3");
  try { heading.setAttribute("class", "bob-cabinet-links-lane-head is-broken"); } catch (_) {}
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(heading, `BROKEN · ${rows.length}`);
    else heading.textContent = `BROKEN · ${rows.length}`;
  } catch (_) {}
  try { section.appendChild(heading); } catch (_) {}
  const ul = typeof propertyCardCabinetCreateEl === "function"
    ? propertyCardCabinetCreateEl(doc, "ul", "bob-cabinet-links-list is-broken")
    : null;
  if (!ul) return section;
  for (const row of rows) {
    try {
      const li = doc.createElement("li");
      try { li.setAttribute("class", "bob-cabinet-links-row bob-cabinet-links-row-broken"); } catch (_) {}
      const name = String(row.path || "").split("/").pop().replace(/\.md$/i, "") || "Record";
      const label = doc.createElement("span");
      try { label.setAttribute("class", "bob-cabinet-links-broken-name"); } catch (_) {}
      try {
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(label, name);
        else label.textContent = name;
      } catch (_) {}
      try { li.appendChild(label); } catch (_) {}
      const note = doc.createElement("span");
      try { note.setAttribute("class", "bob-cabinet-links-broken-note"); } catch (_) {}
      try {
        const album = String(hostPath || "").split("/").slice(0, -1).join("/") || "";
        const albumStem = album.split("/").pop() || "Album";
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(note, `· not in ${albumStem}`);
        else note.textContent = `· not in ${albumStem}`;
      } catch (_) {}
      try { li.appendChild(note); } catch (_) {}
      const position = cabinetLinksFirstVisiblePosition(row);
      if (position && Number.isInteger(position.line)) {
        try {
          const jump = doc.createElement("button");
          try { jump.setAttribute("class", "bob-cabinet-links-jump"); } catch (_) {}
          try { jump.setAttribute("type", "button"); } catch (_) {}
          try { jump.setAttribute("aria-label", `Jump to the broken link in this record`); } catch (_) {}
          if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(jump, "↧");
          else jump.textContent = "↧";
          try {
            jump.addEventListener("click", (event) => {
              try { event?.preventDefault?.(); } catch (_) {}
              try { event?.stopPropagation?.(); } catch (_) {}
              const line = Number(position.line) + 1;
              if (typeof plugin.recordSheetOpenSource === "function") void plugin.recordSheetOpenSource(hostPath, line);
            });
          } catch (_) {}
          li.appendChild(jump);
        } catch (_) {}
      }
      try { ul.appendChild(li); } catch (_) {}
    } catch (_) {}
  }
  try { section.appendChild(ul); } catch (_) {}
  return section;
}

// Fill inbound snippets after the cabinet opens. Reads run through
// vault.cachedRead only here — never in the index, never in applies or
// paintKey. One read per source per open generation; late reads that lose
// a closure, navigation, detach, replacement, or unload race paint
// nothing. Read failures keep the neighbour link with a quiet fallback.
function cabinetLinksFillSnippets(plugin, options = {}) {
  try {
    const { doc, container, path, projection, view } = options;
    if (!plugin || !doc || !container || !path || !projection) return;
    const generation = cabinetLinksRevisionFor(path);
    const readsBySource = new Map();
    const buttons = Array.from(container.querySelectorAll?.("[data-links-snippet]") || []);
    const pending = [];
    for (const button of buttons) {
      try {
        const key = button.getAttribute?.("data-links-snippet") || "";
        const parts = String(key).split("\u0000");
        const sourcePath = parts[0] || "";
        const halves = String(parts[1] || "").split(":");
        const position = { line: Number(halves[0]), ch: Number(halves[1]) };
        if (!sourcePath || !Number.isInteger(position.line)) continue;
        if (!readsBySource.has(sourcePath)) {
          readsBySource.set(sourcePath, cabinetLinksReadSource(plugin, sourcePath));
        }
        pending.push({ button, sourcePath, position });
      } catch (_) {}
    }
    for (const item of pending) {
      try {
        Promise.resolve(readsBySource.get(item.sourcePath)).then((sourceText) => {
        let text = "";
        try {
          if (typeof recordLinkIndexSnippet === "function") {
            text = recordLinkIndexSnippet(sourceText, item.position) || "";
          }
        } catch (_) {
          text = "";
        }
          try {
            if (cabinetLinksRevisionFor(path) !== generation) return;
            if (!item.button.isConnected) return;
            if (typeof propertyCardCabinetSetText === "function") {
              propertyCardCabinetSetText(item.button, text || "Open source mention");
            } else item.button.textContent = text || "Open source mention";
            item.button.classList?.remove?.("is-loading");
            if (!text) item.button.classList?.add?.("is-quiet");
          } catch (_) {}
        });
      } catch (_) {}
    }
    void view;
  } catch (_) {}
}

function cabinetLinksReadSource(plugin, sourcePath) {
  try {
    const vault = plugin?.app?.vault;
    const read = vault && typeof vault.cachedRead === "function" ? vault.cachedRead.bind(vault) : null;
    if (!read) return Promise.resolve("");
    const file = typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(sourcePath)
      : null;
    if (!file) return Promise.resolve("");
    return Promise.resolve()
      .then(() => read(file))
      .catch(() => "");
  } catch (_) {
    return Promise.resolve("");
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
            cabinetLinksBumpRevision(key);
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
