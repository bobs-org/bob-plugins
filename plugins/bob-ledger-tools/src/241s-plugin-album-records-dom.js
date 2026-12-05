// Keyed, presentation-only records chrome. Fold choices live in view
// state; painting never mutates the note or hides rows after cleanup.
const ALBUM_RECORDS_FOLD = "bob-records-fold";
const ALBUM_RECORDS_AGES = "bob-records-ages";
const ALBUM_RECORDS_TRACK = "bob-records-track";

function albumFindRecordCallouts(root) {
  const selector = '[data-callout="records"]';
  const nodes = Array.from(root?.querySelectorAll?.(selector) || []);
  if (notebookDomAttr(root, "data-callout") === "records") nodes.unshift(root);
  return nodes.filter((node) => !notebookInsideCode(node));
}

function albumRecordsPlaceChrome(host, cls, key, build, start) {
  const old = Array.from(host?.children || []).find((node) => notebookDomHasClass(node, cls));
  if (old && old.getAttribute("data-paint-key") === key) return old;
  const doc = notebookDomDoc(host);
  const focus = old && doc?.activeElement && old.contains?.(doc.activeElement)
    ? doc.activeElement.getAttribute("data-focus-key") : null;
  old?.remove();
  if (!key) return null;
  const node = notebookCreateEl(doc, "span", cls);
  if (!node) return null;
  node.setAttribute("data-paint-key", key);
  build(node, doc);
  if (start && host.firstChild) host.insertBefore(node, host.firstChild);
  else {
    const nested = albumRecordsChildList(host);
    if (nested) host.insertBefore(node, nested);
    else host.appendChild(node);
  }
  if (focus) {
    Array.from(node.querySelectorAll("[data-focus-key]")).find((item) => item.getAttribute("data-focus-key") === focus)?.focus?.({ preventScroll: true });
  }
  return node;
}

function albumRecordsRootList(callout) {
  const content = callout.querySelector?.(".callout-content") || callout;
  for (const child of content.children || []) {
    const tag = notebookDomTag(child);
    if (tag === "UL" || tag === "OL") return child;
  }
  return null;
}

function albumRecordsChildList(li) {
  for (const child of li?.children || []) {
    const tag = notebookDomTag(child);
    if (tag === "UL" || tag === "OL") return child;
  }
  return null;
}

function albumRecordsWalkGroups(list, ancestors, depth, out) {
  if (!list) return;
  let siblingIndex = 0;
  for (const child of list.children || []) {
    if (notebookDomTag(child) !== "LI") continue;
    const heading = albumRecordsParseGroupHeading(child);
    if (!heading) continue;
    const labels = ancestors.concat(heading.label);
    out.push({
      li: child,
      label: heading.label,
      count: heading.count,
      labels,
      depth,
      siblingIndex,
    });
    siblingIndex += 1;
    albumRecordsWalkGroups(albumRecordsChildList(child), labels, depth + 1, out);
  }
}

function albumRecordsTopGroups(callout) {
  const root = albumRecordsRootList(callout);
  if (!root) return [];
  const groups = [];
  for (const child of root.children || []) {
    if (notebookDomTag(child) !== "LI") continue;
    const heading = albumRecordsParseGroupHeading(child);
    if (heading) groups.push({ li: child, ...heading });
  }
  return groups;
}

// Nested `[!records]` outline groups at every indent, plus `index_by`
// subgroups that share the same `**Label** · N` grammar.
function albumRecordsOutlineGroups(callout) {
  const groups = [];
  albumRecordsWalkGroups(albumRecordsRootList(callout), [], 0, groups);
  return groups;
}

function albumRecordsRecordRows(callout) {
  const rows = [];
  for (const li of callout.querySelectorAll?.("li") || []) {
    if (albumRecordsParseGroupHeading(li)) continue;
    const link = notebookLiOwnLink(li);
    if (link) rows.push({ li, link });
  }
  return rows;
}

function albumPaintRecordsFold(li, model, handlers) {
  albumRecordsPlaceChrome(li, ALBUM_RECORDS_FOLD, model.key, (host) => {
    host.setAttribute("data-focus-key", "fold");
    host.setAttribute("aria-expanded", model.folded ? "false" : "true");
    host.setAttribute("aria-label", model.folded
      ? `Expand ${model.label}, ${model.count} records`
      : `Collapse ${model.label}, ${model.count} records`);
    notebookSetText(host, model.folded ? "▸" : "▾");
    notebookBindAction(host, () => handlers.toggleFold(model.identity, !model.folded));
  }, true);
  albumSetAttr(li, "data-bob-records-folded", model.folded ? "true" : null);
  albumSetAttr(li, "data-bob-records-group", model.identity);
}

function albumPaintRecordAges(li, chips) {
  const key = chips.length ? JSON.stringify(chips) : "";
  albumRecordsPlaceChrome(li, ALBUM_RECORDS_AGES, key, (host, doc) => {
    for (const chip of chips) {
      const node = albumAppendText(doc, host, "span", `bob-records-age bob-records-age-${chip.kind}`, chip.age, chip.title);
      if (node) node.setAttribute("data-kind", chip.kind);
    }
  });
}

// The quiet hover jump to a group heading's track. A real button, never
// an `internal-link`: group parsing (`albumRecordsParseGroupHeading`)
// treats any own link as a record row and would lose the fold.
function albumRecordsGroupHoverTitle(album, group) {
  try {
    const label = String(group?.label || "").trim();
    if (!label) return "";
    const count = Number.isInteger(group?.count) && group.count >= 0 ? group.count : null;
    let description = "";
    const path = typeof albumRecordsTrackPathFor === "function"
      ? albumRecordsTrackPathFor(album, group.label, group.labels)
      : "";
    if (path && typeof albumChoiceDescription === "function") {
      const parsed = typeof trackCardParsePath === "function" ? trackCardParsePath(path) : null;
      const field = parsed && parsed.field
        ? parsed.field
        : (typeof albumTracksHeadingField === "function" ? albumTracksHeadingField(album) : "");
      const value = parsed && parsed.value ? parsed.value : "";
      if (field && value) description = albumChoiceDescription(album, field, value) || "";
    }
    const plural = typeof trackCardEntryPlural === "function"
      ? trackCardEntryPlural(album)
      : (typeof album?.plural === "string" && album.plural.trim() ? album.plural.trim() : "records");
    const singular = typeof trackCardEntrySingular === "function"
      ? trackCardEntrySingular(album)
      : (typeof album?.singular === "string" && album.singular.trim() ? album.singular.trim() : "record");
    if (typeof albumChoiceHoverTitle === "function") {
      return albumChoiceHoverTitle(label, description, count, plural, singular);
    }
    return count == null ? label : `${label} · ${count} ${count === 1 ? singular : plural}`;
  } catch (_) {
    return "";
  }
}

function albumPaintRecordsTrack(li, model, handlers) {
  const key = model.path ? JSON.stringify({ track: model.path }) : "";
  albumRecordsPlaceChrome(li, ALBUM_RECORDS_TRACK, key, (host, doc) => {
    if (!model.path) return;
    const jump = albumAppendText(doc, host, "button", "bob-records-track-jump",
      "↗", `Open ${model.label} track`);
    if (!jump) return;
    jump.setAttribute("data-focus-key", "track");
    notebookBindAction(jump, (event) => {
      try {
        if (handlers && typeof handlers.openTrack === "function") handlers.openTrack(model.path, event);
      } catch (_) {}
    });
  });
}

function albumPaintRecordsCallout(callout, options) {
  albumSetAttr(callout, "data-bob-records-card", "true");
  albumSetAttr(callout, "data-root-hue", options.hue);
  const groups = albumRecordsOutlineGroups(callout);
  groups.forEach((group) => {
    const identity = albumRecordsGroupIdentity(options.album, group.label, group.siblingIndex, group.labels);
    const folded = albumRecordsIsFolded(
      options.folds,
      options.sourcePath,
      identity,
      group.siblingIndex,
      group.count,
    );
    albumPaintRecordsFold(group.li, {
      key: JSON.stringify({ identity, folded, label: group.label, count: group.count }),
      identity,
      folded,
      label: group.label,
      count: group.count,
    }, options.handlers);
    albumPaintRecordsTrack(group.li, {
      path: albumRecordsTrackPathFor(options.album, group.label, group.labels),
      label: group.label,
    }, options.handlers);
    const hover = albumRecordsGroupHoverTitle(options.album, group);
    if (hover) {
      albumSetAttr(group.li, "title", hover);
      albumSetAttr(group.li, "data-bob-records-hover", "true");
    }
  });
  for (const row of albumRecordsRecordRows(callout)) {
    const file = albumRecordFile(notebookLinkHref(row.link), options.sourcePath, options.metadataCache, options.vault);
    const frontmatter = file ? albumRecordCachedFrontmatter(file, options.metadataCache) : {};
    albumPaintRecordAges(row.li, albumRecordsAgeChips(frontmatter, options.today));
  }
  if (options && options.subscriptionReport && bankSubscriptionIsAlbumSource(options.sourcePath, options.album)) {
    albumPaintSubscriptionRecords(callout, options);
  }
}

function albumCleanRecordsDom(root) {
  albumCleanSubscriptionRecords(root);
  notebookRemovePainted(root, ALBUM_RECORDS_FOLD);
  notebookRemovePainted(root, ALBUM_RECORDS_AGES);
  notebookRemovePainted(root, ALBUM_RECORDS_TRACK);
  for (const callout of albumFindRecordCallouts(root)) {
    if (notebookDomAttr(callout, "data-bob-records-card")) {
      for (const name of ["data-bob-records-card", "data-root-hue"]) callout.removeAttribute(name);
    }
  }
  for (const li of root.querySelectorAll?.("li[data-bob-records-folded], li[data-bob-records-group], li[data-bob-records-hover]") || []) {
    li.removeAttribute("data-bob-records-folded");
    li.removeAttribute("data-bob-records-group");
    if (li.getAttribute("data-bob-records-hover")) {
      li.removeAttribute("title");
      li.removeAttribute("data-bob-records-hover");
    }
  }
}
