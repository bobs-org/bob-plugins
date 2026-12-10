// Derived Links cabinet body (bob-cli-wc.8.2): merged neighbour rows,
// direction pills, broken targets, snippet fill, and mention jumps.
// Split from 241tg so each hand-edited fragment stays at or below 1000
// lines. Shares one script scope with 241tg: session state, projection,
// and subscription helpers live there; everything here is pure DOM work
// plus vault.cachedRead snippet fills.
let CabinetLinksObsidianSetIcon = null;
try {
  const obsidian = require("obsidian");
  CabinetLinksObsidianSetIcon = typeof obsidian?.setIcon === "function" ? obsidian.setIcon : null;
} catch (_) {}

function cabinetLinksApplyIcon(element, name) {
  try {
    if (typeof CabinetLinksObsidianSetIcon !== "function") return false;
    CabinetLinksObsidianSetIcon(element, name);
    return true;
  } catch (_) {
    return false;
  }
}

// Sanitize a host path for use inside a DOM id.
function cabinetLinksSanitizeId(value) {
  try {
    return String(value || "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "host";
  } catch (_) {
    return "host";
  }
}

// The album's display title for broken-row copy ("· not in <Album title>"):
// the album note's frontmatter title (or notebook header title when the
// helper is present), else the folder stem. Never the raw folder name.
function cabinetLinksAlbumTitle(plugin, hostPath) {
  try {
    const host = String(hostPath || "");
    const slash = host.lastIndexOf("/");
    const folder = slash < 0 ? "" : host.slice(0, slash);
    const albumPath = folder && !folder.includes("/") ? `${folder}.md` : "";
    const fallback = folder.split("/").pop() || "Album";
    if (!albumPath) return fallback;
    let frontmatter = null;
    try {
      const file = plugin?.app?.vault && typeof plugin.app.vault.getAbstractFileByPath === "function"
        ? plugin.app.vault.getAbstractFileByPath(albumPath)
        : null;
      const cache = file && plugin?.app?.metadataCache && typeof plugin.app.metadataCache.getFileCache === "function"
        ? plugin.app.metadataCache.getFileCache(file)
        : null;
      frontmatter = cache && cache.frontmatter && typeof cache.frontmatter === "object" ? cache.frontmatter : null;
    } catch (_) {
      frontmatter = null;
    }
    let title = "";
    try {
      if (typeof notebookHeaderNoteTitle === "function") {
        title = String(notebookHeaderNoteTitle(albumPath, plugin?.app?.metadataCache, plugin?.app?.vault) || "").trim();
      }
    } catch (_) {
      title = "";
    }
    if (!title) {
      try {
        title = String((frontmatter && frontmatter.title) || "").trim();
      } catch (_) {
        title = "";
      }
    }
    if (!title) title = fallback;
    return title.charAt(0).toUpperCase() + title.slice(1);
  } catch (_) {
    return "Album";
  }
}

// Whether the neighbour's walk-group chip shows: only when it differs from
// the host record's own walk group. Ungrouped neighbours on an ungrouped
// host show no chip.
function cabinetLinksGroupChipVisible(row, hostGroup) {
  try {
    const neighbourKey = String((row && row.group && row.group.key) || "");
    const neighbourLabel = String((row && row.group && row.group.label) || "").trim();
    if (!neighbourLabel) return false;
    const hostKey = String((hostGroup && hostGroup.key) || "");
    return neighbourKey !== hostKey;
  } catch (_) {
    return false;
  }
}

// Open a mention line in the leaf's current view mode, scrolled to the
// line, without forcing Source mode. Mod-click and middle-click open a new
// tab instead. Never throws; returns a promise of the outcome.
function cabinetLinksRevealMention(plugin, targetPath, line, event) {
  try {
    const path = cabinetLinksPath(targetPath);
    const targetLine = Number(line);
    if (!plugin || !path || !Number.isInteger(targetLine) || targetLine <= 0) return Promise.resolve({ ok: false });
    const mod = Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey
      || (event.type === "auxclick" && event.button === 1)));
    const workspace = plugin.app && plugin.app.workspace ? plugin.app.workspace : null;
    if (mod) {
      try {
        if (workspace && typeof workspace.openLinkText === "function") {
          return Promise.resolve(workspace.openLinkText(path.replace(/\.md$/i, ""), path, true))
            .then(() => ({ ok: true, tab: true }), () => ({ ok: false }));
        }
      } catch (_) {}
      return Promise.resolve({ ok: false });
    }
    let leaf = null;
    try {
      if (typeof plugin.recordSheetMarkdownLeaf === "function") leaf = plugin.recordSheetMarkdownLeaf(path);
    } catch (_) {
      leaf = null;
    }
    if (!leaf && workspace) {
      try {
        const leaves = typeof workspace.getLeavesOfType === "function" ? workspace.getLeavesOfType("markdown") : [];
        leaf = (Array.isArray(leaves) ? leaves : []).find((candidate) => cabinetLinksPath(candidate?.view?.file?.path) === path)
          || (typeof workspace.getMostRecentLeaf === "function" ? workspace.getMostRecentLeaf() : null)
          || workspace.activeLeaf || null;
      } catch (_) {
        leaf = null;
      }
    }
    if (!leaf) return Promise.resolve({ ok: false, reason: "no leaf" });
    const cursorLine = targetLine - 1;
    const focusAt = () => {
      try {
        const view = leaf.view || null;
        if (view && typeof view.setEphemeralState === "function") {
          view.setEphemeralState({ line: cursorLine });
        }
      } catch (_) {}
      try {
        const editor = leaf.view && leaf.view.editor ? leaf.view.editor : null;
        if (editor && typeof editor.setCursor === "function") {
          editor.setCursor({ line: cursorLine, ch: 0 });
          if (typeof editor.scrollIntoView === "function") {
            editor.scrollIntoView({ from: { line: cursorLine, ch: 0 }, to: { line: cursorLine, ch: 0 } }, true);
          }
          if (typeof editor.focus === "function") editor.focus();
        }
      } catch (_) {}
      try {
        if (workspace && typeof workspace.setActiveLeaf === "function") workspace.setActiveLeaf(leaf, { focus: true });
      } catch (_) {}
      return { ok: true };
    };
    try {
      const shown = leaf.view && leaf.view.file ? cabinetLinksPath(leaf.view.file.path) : "";
      if (shown === path) {
        focusAt();
        return Promise.resolve({ ok: true });
      }
    } catch (_) {}
    try {
      const file = plugin.app && plugin.app.vault && typeof plugin.app.vault.getAbstractFileByPath === "function"
        ? plugin.app.vault.getAbstractFileByPath(path)
        : { path };
      if (leaf && typeof leaf.openFile === "function") {
        return Promise.resolve(leaf.openFile(file, { eState: { line: cursorLine } })).then(focusAt, () => ({ ok: false }));
      }
    } catch (_) {}
    return Promise.resolve({ ok: false });
  } catch (_) {
    return Promise.resolve({ ok: false });
  }
}

function cabinetLinksTimes(count, hidden) {
  const n = Number(count) || 0;
  const unit = n === 1 ? "time" : "times";
  return hidden ? `${n} hidden ${unit}` : `${n} ${unit}`;
}

function cabinetLinksHalfCount(half) {
  if (!half) return 0;
  const visible = Number(half.visibleCount) || 0;
  if (visible > 0) return visible;
  return Number(half.hiddenCount) || 0;
}

function cabinetLinksHalfHidden(half) {
  return Boolean(half) && (Number(half.visibleCount) || 0) <= 0;
}

function cabinetLinksDirLabel(merged) {
  try {
    const outHalf = merged && merged.out;
    const inHalf = merged && merged.in;
    const outHidden = cabinetLinksHalfHidden(outHalf);
    const inHidden = cabinetLinksHalfHidden(inHalf);
    const outCount = cabinetLinksHalfCount(outHalf);
    const inCount = cabinetLinksHalfCount(inHalf);
    if (merged.direction === "both") {
      return `Links both ways: this record links to it ${cabinetLinksTimes(outCount, outHidden)}; it links here ${cabinetLinksTimes(inCount, inHidden)}`;
    }
    if (merged.direction === "out") {
      return `This record links to it ${cabinetLinksTimes(outCount, outHidden)}`;
    }
    if (merged.direction === "in") {
      return `It links to this record ${cabinetLinksTimes(inCount, inHidden)}`;
    }
  } catch (_) {}
  return "Record link";
}

function cabinetLinksBuildCountSlot(doc, kind, half) {
  const slot = doc.createElement("span");
  const hidden = cabinetLinksHalfHidden(half);
  const empty = !half;
  const classes = ["bob-cabinet-links-count", `is-${kind}`];
  if (empty) classes.push("is-empty");
  if (!empty && hidden) classes.push("is-hidden");
  try { slot.setAttribute("class", classes.join(" ")); } catch (_) {}
  if (empty) {
    try { slot.setAttribute("aria-hidden", "true"); } catch (_) {}
  } else if (hidden) {
    try { slot.setAttribute("title", "hidden mentions"); } catch (_) {}
  }
  const glyph = kind === "out" ? "→" : "←";
  const text = empty ? "" : `${glyph} ${cabinetLinksHalfCount(half)}`;
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(slot, text);
    else slot.textContent = text;
  } catch (_) {}
  return slot;
}

function cabinetLinksBuildDir(doc, merged) {
  const pill = doc.createElement("span");
  try { pill.setAttribute("class", "bob-cabinet-links-dir"); } catch (_) {}
  try { pill.setAttribute("data-direction", merged.direction || "out"); } catch (_) {}
  try { pill.setAttribute("role", "img"); } catch (_) {}
  const label = cabinetLinksDirLabel(merged);
  try { pill.setAttribute("aria-label", label); } catch (_) {}
  try { pill.setAttribute("title", label); } catch (_) {}
  try { pill.appendChild(cabinetLinksBuildCountSlot(doc, "out", merged.out)); } catch (_) {}
  try { pill.appendChild(cabinetLinksBuildCountSlot(doc, "in", merged.in)); } catch (_) {}
  return pill;
}

function cabinetLinksLinkAria(merged, label) {
  try {
    if (merged.direction === "both") return `Links both ways to ${label}`;
    if (merged.direction === "in") return `Linked from ${label}`;
    return `Links to ${label}`;
  } catch (_) {
    return label;
  }
}

function cabinetLinksDateHalf(merged, hostPath) {
  try {
    const outDate = merged.out && merged.out.newestDate ? String(merged.out.newestDate) : "";
    const inDate = merged.in && merged.in.newestDate ? String(merged.in.newestDate) : "";
    const outPositions = Array.isArray(merged.out && merged.out.positions) ? merged.out.positions : [];
    const inPositions = Array.isArray(merged.in && merged.in.positions) ? merged.in.positions : [];
    const outHasBody = Boolean(merged.out) && outPositions.some((position) => position?.frontmatter !== true);
    const inHasBody = Boolean(merged.in) && inPositions.some((position) => position?.frontmatter !== true);
    if (inDate && (!outDate || inDate >= outDate)) {
      return { source: merged.path, lane: "in", date: inDate };
    }
    if (outDate) {
      return { source: hostPath, lane: "out", date: outDate };
    }
    if (inHasBody) return { source: merged.path, lane: "in", date: "" };
    if (outHasBody) return { source: hostPath, lane: "out", date: "" };
  } catch (_) {}
  return null;
}

// The lazy provider body: one list of merged neighbour rows plus a
// session-only Show hidden toggle. Snippet reads run only after the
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
    try {
      const classes = String(container.getAttribute?.("class") || "");
      if (!/(?:^|\s)bob-cabinet-links(?:\s|$)/.test(classes)) {
        try { container.setAttribute("class", `${classes}${classes ? " " : ""}bob-cabinet-links`); } catch (_) {}
      }
    } catch (_) {}
    const rows = Array.isArray(projection.rows) ? projection.rows : [];
    if (rows.length) {
      const ul = typeof propertyCardCabinetCreateEl === "function"
        ? propertyCardCabinetCreateEl(doc, "ul", "bob-cabinet-links-list")
        : null;
      if (ul) {
        try { ul.setAttribute("aria-label", "Record links"); } catch (_) {}
        try { ul.setAttribute("role", "list"); } catch (_) {}
        for (const row of rows) {
          try {
            const item = cabinetLinksBuildRow(plugin, doc, path, row, projection);
            if (item) {
              try { ul.appendChild(item); } catch (_) {}
            }
          } catch (_) {}
        }
        try { container.appendChild(ul); } catch (_) {}
      }
    }
    if (Array.isArray(projection.broken) && projection.broken.length) {
      try {
        const brokenSection = cabinetLinksBuildBroken(plugin, doc, path, projection.broken);
        if (brokenSection) container.appendChild(brokenSection);
      } catch (_) {}
    }
    if (projection.hiddenOnly > 0) {
      try {
        const revealed = projection.reveal === true;
        const show = doc.createElement("button");
        try { show.setAttribute("class", "bob-cabinet-links-show-hidden"); } catch (_) {}
        try { show.setAttribute("type", "button"); } catch (_) {}
        try { show.setAttribute("aria-pressed", revealed ? "true" : "false"); } catch (_) {}
        const showLabel = revealed
          ? `Hide hidden (${projection.hiddenOnly})`
          : `Show hidden (${projection.hiddenOnly})`;
        try { show.setAttribute("aria-label", revealed ? `Hide ${projection.hiddenOnly} hidden record links` : `Show ${projection.hiddenOnly} hidden record links`); } catch (_) {}
        try {
          if (typeof propertyCardCabinetSetText === "function") {
            propertyCardCabinetSetText(show, showLabel);
          } else show.textContent = showLabel;
        } catch (_) {}
        try {
          show.addEventListener("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            cabinetLinksSetReveal(path, !revealed);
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

function cabinetLinksSnippetPosition(button, fallback) {
  try {
    const value = String(button?.getAttribute?.("data-links-snippet") || "");
    const halves = value.split("\u0000");
    const coords = String(halves[1] || "").split(":");
    const line = Number(coords[0]);
    const ch = Number(coords[1]);
    return Number.isInteger(line) ? { line, ch: Number.isInteger(ch) ? ch : 0 } : fallback;
  } catch (_) {
    return fallback;
  }
}

function cabinetLinksBuildRow(plugin, doc, hostPath, row, projection) {
  const li = doc.createElement("li");
  const direction = row.direction === "both" || row.direction === "in" ? row.direction : "out";
  const hiddenOnly = row.hiddenOnly === true;
  try { li.setAttribute("class", `bob-cabinet-links-row bob-cabinet-links-row-${direction}${hiddenOnly ? " is-hidden" : ""}`); } catch (_) {}
  try { li.setAttribute("tabindex", "0"); } catch (_) {}
  try { li.setAttribute("role", "listitem"); } catch (_) {}
  try { li.appendChild(cabinetLinksBuildDir(doc, row)); } catch (_) {}
  if (hiddenOnly) {
    try { li.setAttribute("data-links-hidden", "true"); } catch (_) {}
    try {
      const eye = doc.createElement("span");
      try { eye.setAttribute("class", "bob-cabinet-links-hidden-mark"); } catch (_) {}
      try { eye.setAttribute("aria-hidden", "true"); } catch (_) {}
      try { eye.setAttribute("title", "Hidden"); } catch (_) {}
      if (!cabinetLinksApplyIcon(eye, "eye-off")) {
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(eye, "⊘");
        else eye.textContent = "⊘";
      }
      li.appendChild(eye);
    } catch (_) {}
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
    link.setAttribute("aria-label", cabinetLinksLinkAria(row, cabinetLinksRowLabel(row)));
  } catch (_) {}
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(link, cabinetLinksRowLabel(row));
    else link.textContent = cabinetLinksRowLabel(row);
  } catch (_) {}
  try { li.appendChild(link); } catch (_) {}
  const groupLabel = String((row.group && row.group.label) || "").trim();
  if (groupLabel && cabinetLinksGroupChipVisible(row, projection && projection.hostGroup)) {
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
  const dateHalf = cabinetLinksDateHalf(row, hostPath);
  const newestLabel = cabinetLinksFormatDate(row.newestDate);
  if (dateHalf) {
    try {
      const date = doc.createElement("span");
      try { date.setAttribute("class", "bob-cabinet-links-date"); } catch (_) {}
      try { date.setAttribute("data-links-date-source", dateHalf.source); } catch (_) {}
      try { date.setAttribute("data-links-date-row", row.path); } catch (_) {}
      try { date.setAttribute("data-links-date-lane", dateHalf.lane); } catch (_) {}
      if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(date, newestLabel);
      else date.textContent = newestLabel;
      li.appendChild(date);
    } catch (_) {}
  }
  if (row.in) {
    const position = cabinetLinksNewestVisiblePosition(row.in);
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
            const current = cabinetLinksSnippetPosition(snippet, position);
            const line = Number(current?.line) + 1;
            void cabinetLinksRevealMention(plugin, row.path, line, event);
          });
          snippet.addEventListener("auxclick", (event) => {
            try {
              if (event && Number(event.button) === 1) {
                try { event?.preventDefault?.(); } catch (_) {}
                const current = cabinetLinksSnippetPosition(snippet, position);
                const line = Number(current?.line) + 1;
                void cabinetLinksRevealMention(plugin, row.path, line, event);
              }
            } catch (_) {}
          });
        } catch (_) {}
        li.appendChild(snippet);
      } catch (_) {}
    }
  }
  if (row.out) {
    const position = cabinetLinksFirstVisiblePosition(row.out) || cabinetLinksNewestVisiblePosition(row.out);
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
            void cabinetLinksRevealMention(plugin, hostPath, line, event);
          });
          jump.addEventListener("auxclick", (event) => {
            try {
              if (event && Number(event.button) === 1) {
                try { event?.preventDefault?.(); } catch (_) {}
                const line = Number(position.line) + 1;
                void cabinetLinksRevealMention(plugin, hostPath, line, event);
              }
            } catch (_) {}
          });
        } catch (_) {}
        li.appendChild(jump);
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
  const brokenHeadId = `bob-cabinet-links-broken-head-${cabinetLinksSanitizeId(hostPath)}`;
  const heading = doc.createElement("h3");
  try { heading.setAttribute("class", "bob-cabinet-links-lane-head is-broken"); } catch (_) {}
  try { heading.setAttribute("id", brokenHeadId); } catch (_) {}
  try {
    if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(heading, `BROKEN · ${rows.length}`);
    else heading.textContent = `BROKEN · ${rows.length}`;
  } catch (_) {}
  try { section.appendChild(heading); } catch (_) {}
  const ul = typeof propertyCardCabinetCreateEl === "function"
    ? propertyCardCabinetCreateEl(doc, "ul", "bob-cabinet-links-list is-broken")
    : null;
  if (!ul) return section;
  try { ul.setAttribute("aria-labelledby", brokenHeadId); } catch (_) {}
  try { ul.setAttribute("role", "list"); } catch (_) {}
  for (const row of rows) {
    try {
      const li = doc.createElement("li");
      try { li.setAttribute("class", "bob-cabinet-links-row bob-cabinet-links-row-broken"); } catch (_) {}
      try { li.setAttribute("tabindex", "0"); } catch (_) {}
      try { li.setAttribute("role", "listitem"); } catch (_) {}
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
        const albumTitle = cabinetLinksAlbumTitle(plugin, hostPath);
        if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(note, `· not in ${albumTitle}`);
        else note.textContent = `· not in ${albumTitle}`;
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
              void cabinetLinksRevealMention(plugin, hostPath, line, event);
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
    const dates = Array.from(container.querySelectorAll?.("[data-links-date-source]") || []);
    const rowsBySource = new Map();
    const addRows = (rows, lane) => {
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!(Array.isArray(row.positions) ? row.positions : []).some((position) => position?.frontmatter !== true)) continue;
        const key = lane === "out" ? path : row.path;
        const entries = rowsBySource.get(key) || [];
        entries.push({ lane, row });
        rowsBySource.set(key, entries);
      }
    };
    addRows(projection.out, "out");
    addRows(projection.in, "in");
    const sourcePaths = new Set();
    for (const element of dates) {
      const sourcePath = String(element.getAttribute?.("data-links-date-source") || "");
      if (sourcePath) sourcePaths.add(sourcePath);
    }
    for (const button of buttons) {
      const key = String(button.getAttribute?.("data-links-snippet") || "");
      const sourcePath = key.split("\u0000")[0] || "";
      if (sourcePath) sourcePaths.add(sourcePath);
    }
    for (const sourcePath of sourcePaths) {
      if (!readsBySource.has(sourcePath)) readsBySource.set(sourcePath, cabinetLinksReadSource(plugin, sourcePath));
      try {
        Promise.resolve(readsBySource.get(sourcePath)).then((sourceText) => {
          if (cabinetLinksRevisionFor(path) !== generation) return;
          for (const entry of rowsBySource.get(sourcePath) || []) {
            const dated = (Array.isArray(entry.row.positions) ? entry.row.positions : [])
              .filter((position) => position?.frontmatter !== true)
              .map((position) => typeof recordLinkIndexMentionStamp === "function"
                ? recordLinkIndexMentionStamp(sourceText, position)
                : null)
              .filter(Boolean)
              .sort();
            const dateValue = dated[dated.length - 1] || "";
            const dateLabel = cabinetLinksFormatDate(dateValue);
            for (const date of dates) {
              if (date.getAttribute?.("data-links-date-source") !== sourcePath
                || date.getAttribute?.("data-links-date-row") !== entry.row.path
                || date.getAttribute?.("data-links-date-lane") !== entry.lane
                || !date.isConnected) continue;
              if (dateLabel) {
                if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(date, dateLabel);
                else date.textContent = dateLabel;
              } else if (!(date.textContent || "").trim()) {
                if (typeof date.remove === "function") date.remove();
                else date.textContent = "";
              }
            }
          }
          for (const button of buttons) {
            const key = String(button.getAttribute?.("data-links-snippet") || "");
            if (key.split("\u0000")[0] !== sourcePath || !button.isConnected) continue;
            const row = (Array.isArray(projection.in) ? projection.in : []).find((item) => item.path === sourcePath);
            const position = row && cabinetLinksNewestVisiblePosition(row, sourceText);
            if (!position) {
              button.remove?.();
              continue;
            }
            try { button.setAttribute("data-links-snippet", `${sourcePath}\u0000${position.line}:${position.ch}`); } catch (_) {}
            let text = "";
            try {
              if (typeof recordLinkIndexSnippet === "function") text = recordLinkIndexSnippet(sourceText, position) || "";
            } catch (_) {}
            if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(button, text || "Open source mention");
            else button.textContent = text || "Open source mention";
            button.classList?.remove?.("is-loading");
            if (!text) button.classList?.add?.("is-quiet");
          }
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
