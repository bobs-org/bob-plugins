// Snapshots cabinet rows for every eligible card but Prose. Same row shape
// and classes as the Prose rows; the measure is the kind's own, and a row
// carries one chip per printed page. A kept row opens the version sheet
// (241tqb); a `text not kept` row, or a bob that can't show kept text,
// opens its reading copy.
function cabinetSnapshotsNotice(message, timeout) {
  try {
    if (typeof Notice === "function") new Notice(String(message), timeout);
  } catch (_) {}
}

function cabinetSnapshotsTargetRowMeasure(data, version) {
  if (!data?.target) return null;
  const readings = Array.isArray(version?.readings) ? version.readings : [];
  const reading = readings.find((item) => item?.target === data.target && item?.measure);
  return reading?.measure || null;
}

function cabinetSnapshotsSubjectRowLabel(data, version) {
  const pieces = [`v${version.ordinal}`, cabinetSnapshotsDateLabel(version.captured)];
  if (version.label) pieces.push(version.label);
  if (version.text === "not_kept") pieces.push("text not kept");
  else if (version.text === "damaged") pieces.push("damaged");
  else if (!data.target) {
    const measure = cabinetSnapshotsMeasureText(version.measure);
    if (measure) pieces.push(measure);
    const change = cabinetSnapshotsRowChange(version);
    if (change) pieces.push(change);
  } else {
    const measure = cabinetSnapshotsMeasureText(cabinetSnapshotsTargetRowMeasure(data, version));
    if (measure) pieces.push(measure);
  }
  return pieces.join(" · ");
}

// The reading copy a row opens: this page's on a track or record card, else
// the first one here, else a `text not kept` row's reference.
function cabinetSnapshotsSubjectRowReading(plugin, data, version) {
  const paths = cabinetSnapshotsRowReadings(data, version).map((reading) => cabinetSnapshotsPath(reading.path));
  const reference = cabinetSnapshotsPath(version?.reference);
  if (reference) paths.push(reference);
  for (const path of paths) {
    try {
      if (path && plugin?.app?.vault?.getAbstractFileByPath?.(path)) return path;
    } catch (_) {}
  }
  return "";
}

function cabinetSnapshotsSubjectOpensSheet(plugin, version) {
  return version?.text !== "not_kept" && snapshotVersionSheetAvailable(plugin);
}

function cabinetSnapshotsSubjectOpenRow(plugin, data, version, event = null) {
  if (cabinetSnapshotsSubjectOpensSheet(plugin, version) && snapshotVersionOpen(plugin, data, version)) return true;
  const path = cabinetSnapshotsSubjectRowReading(plugin, data, version);
  if (path) return cabinetSnapshotsOpenReference(plugin, path, data.path, event);
  cabinetSnapshotsNotice(`v${version.ordinal} has no reading copy on this host yet.`);
  return false;
}

// What one `-s` print did, in one line. bob's own answer decides it.
function cabinetSnapshotsPrintOutcome(result, name) {
  if (!result || result.ok !== true) {
    const detail = String(result?.message || "bob could not print it.");
    return { text: `${name} · reading copy failed: ${detail}`, timeout: 8000 };
  }
  switch (result.readingState) {
    case "filed": return { text: `${name} ready to read`, timeout: 5000 };
    case "exists": return { text: `${name} already has a reading copy`, timeout: 5000 };
    case "queued": return { text: `${name} kept · waiting to file`, timeout: 5000 };
    case "elsewhere": return { text: `${name}'s reading copy was made on another host`, timeout: 8000 };
    case "busy": return { text: `${name} is already printing`, timeout: 5000 };
    default: {
      const detail = String(result.reading?.error?.message || result.warnings?.[0] || "");
      return { text: `${name} · reading copy failed${detail ? `: ${detail}` : ""}`, timeout: 8000 };
    }
  }
}

// Retry or Create reading task: prints the kept version, reading nothing live.
async function cabinetSnapshotsServicePrint(plugin, path, version) {
  const name = `v${version?.ordinal}`;
  if (!version?.id || typeof plugin?.snapshotServiceRetry !== "function") return { ok: false, code: "unavailable" };
  if (cabinetSnapshotsServicePrinting(plugin, path, version)) return { ok: false, code: "busy" };
  cabinetSnapshotsNotice(`Printing ${name}…`);
  let result = null;
  try {
    result = await plugin.snapshotServiceRetry(path, version.id, {});
  } catch (error) {
    result = { ok: false, message: String((error && error.message) || error || "bob could not print it.") };
  }
  const outcome = cabinetSnapshotsPrintOutcome(result, name);
  cabinetSnapshotsNotice(outcome.text, outcome.timeout);
  return result;
}

function cabinetSnapshotsSubjectChip(plugin, data, version, chip, doc, parent) {
  const badge = cabinetSnapshotsAppendText(doc, parent, chip.path ? "button" : "span", "bob-prose-snapshot-row-chip", chip.label);
  badge.title = chip.title;
  badge.setAttribute("data-snapshot-chip", version.id);
  if (chip.target) badge.setAttribute("data-snapshot-target", chip.target);
  if (!chip.path) return badge;
  badge.type = "button";
  badge.setAttribute("aria-label", `Open reading copy: ${chip.label}`);
  badge.addEventListener("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    cabinetSnapshotsOpenReference(plugin, chip.path, data.path, event);
  });
  return badge;
}

function cabinetSnapshotsBuildSubjectRow(plugin, data, version, doc, list) {
  const row = doc.createElement("li");
  row.className = "bob-prose-snapshot-row";
  row.setAttribute("data-snapshot-row", version.id);
  const label = cabinetSnapshotsSubjectRowLabel(data, version);
  const main = cabinetSnapshotsAppendText(doc, row, "button", "bob-prose-snapshot-row-main", "");
  main.type = "button";
  main.setAttribute("data-snapshot-id", version.id);
  main.setAttribute("aria-label", `${cabinetSnapshotsSubjectOpensSheet(plugin, version) ? "Open" : "Open reading copy for"} ${label}`);
  main.title = version.label || label;
  cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-version", `v${version.ordinal}`);
  cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-date", cabinetSnapshotsDateLabel(version.captured));
  if (version.label) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-label", version.label);
  if (version.text === "not_kept" || version.text === "damaged") {
    cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-state", version.text === "damaged" ? "damaged" : "text not kept");
  } else if (!data.target) {
    const measure = cabinetSnapshotsMeasureText(version.measure);
    if (measure) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-words", measure);
    const change = cabinetSnapshotsRowChange(version);
    if (change) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-delta", change);
  } else {
    const measure = cabinetSnapshotsMeasureText(cabinetSnapshotsTargetRowMeasure(data, version));
    if (measure) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-words", measure);
  }
  main.addEventListener("click", (event) => {
    cabinetSnapshotsSubjectOpenRow(plugin, data, version, event);
  });

  const chips = cabinetSnapshotsAppendText(doc, row, "span", "bob-prose-snapshot-row-chips", "");
  for (const chip of cabinetSnapshotsVersionChips(plugin, data, version)) {
    cabinetSnapshotsSubjectChip(plugin, data, version, chip, doc, chips);
  }
  const action = cabinetSnapshotsServiceRowAction(plugin, data, version);
  if (action) {
    const button = cabinetSnapshotsAppendText(doc, row, "button", "bob-prose-snapshot-row-action", action.label);
    button.type = "button";
    button.setAttribute("data-snapshot-action", `${version.id}:${action.kind}`);
    button.title = action.title;
    button.setAttribute("aria-label", action.title);
    button.addEventListener("click", (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      void cabinetSnapshotsServicePrint(plugin, data.path, version);
    });
  }
  list.appendChild(row);
  return row;
}

function cabinetSnapshotsRenderSubject(plugin, path, container, data) {
  if (!data || !container?.ownerDocument) return false;
  const doc = container.ownerDocument;
  container.classList?.add?.("bob-prose-snapshots-body");
  container.empty?.();
  while (!container.empty && container.firstChild) container.removeChild(container.firstChild);
  const list = doc.createElement("ol");
  list.className = "bob-prose-snapshot-list";
  list.setAttribute("aria-label", data.target
    ? `Album versions that printed ${cabinetSnapshotsTargetName(plugin, data.subject, data.target)}`
    : "Kept versions");
  const newestFirst = [...data.versions].sort((left, right) => right.ordinal - left.ordinal);
  const expanded = cabinetSnapshotsExpandedNotes.has(path);
  const visible = expanded ? newestFirst : newestFirst.slice(0, CABINET_SNAPSHOTS_VISIBLE_LIMIT);
  for (const version of visible) cabinetSnapshotsBuildSubjectRow(plugin, data, version, doc, list);
  container.appendChild(list);

  const foot = doc.createElement("div");
  foot.className = "bob-prose-snapshot-foot";
  if (cabinetSnapshotsCanOpenSheet(plugin, path)) {
    const add = cabinetSnapshotsAppendText(doc, foot, "button", "bob-prose-snapshot-add", "＋ Snapshot");
    add.type = "button";
    add.setAttribute("aria-label", "Take a snapshot of this note");
    add.addEventListener("click", (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      void plugin.openProseSnapshotSheet({ path });
    });
  }
  const olderCount = newestFirst.length - visible.length;
  if (olderCount > 0) {
    const more = cabinetSnapshotsAppendText(doc, foot, "button", "bob-prose-snapshot-show-older", `Show older (${olderCount})`);
    more.type = "button";
    more.setAttribute("aria-label", `Show ${olderCount} older versions`);
    more.addEventListener("click", () => {
      cabinetSnapshotsExpandedNotes.add(path);
      cabinetSnapshotsRenderSubject(plugin, path, container, cabinetSnapshotsSubjectData(plugin, path) || data);
    });
  }
  if (foot.firstChild) container.appendChild(foot);
  return true;
}
