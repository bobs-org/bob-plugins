// Render-time root-album slices for Area Card Albums cabinets. Stored
// `[!albums]` bytes stay untouched; these helpers never write the vault.
function albumSlicesForArea(state, sourcePath) {
  try {
    const index = state?.report?.slicesByAreaPath;
    if (!(index instanceof Map)) return [];
    const rows = index.get(albumReportPath(sourcePath));
    return Array.isArray(rows) ? rows : [];
  } catch (_) {
    return [];
  }
}

function albumSliceCountForArea(state, sourcePath) {
  return albumSlicesForArea(state, sourcePath).length;
}

function albumSliceAreaLabel(slice) {
  const title = String(slice?.area_title || "").trim();
  if (title) return title;
  const stem = String(slice?.area_stem || "").trim();
  return stem || "this area";
}

function albumSliceRowModel(album, slice, today) {
  try {
    if (!album || !slice) return null;
    const local = Number(slice.count);
    if (!Number.isInteger(local) || local <= 0) return null;
    const firstRecordPath = String(slice.first_record_path || "").trim();
    if (!firstRecordPath) return null;
    const total = Number.isInteger(album.records) ? album.records : local;
    const areaTitle = albumSliceAreaLabel(slice);
    const title = String(album.title || album.stem || album.path || "").trim() || "Album";
    const leadSource = slice.lead && typeof slice.lead === "object" && Number(slice.lead.count) > 0
      ? slice.lead : null;
    const lead = leadSource
      ? { ...leadSource, tally: albumGroupTally(leadSource), peek: (leadSource.peek || []).slice(0, 3) }
      : null;
    const noun = local === 1 ? "record" : "records";
    return {
      path: album.path,
      title,
      emoji: typeof album.emoji === "string" && album.emoji.trim() ? album.emoji.trim() : "",
      badge: `🌳 ${vaultRootLabel().toUpperCase()}`,
      localCount: local,
      totalRecords: total,
      areaTitle,
      count: `${local} in ${areaTitle} / ${total}`,
      countAria: `${title}, root album, ${local} ${noun} in ${areaTitle} of ${total} total`,
      lead,
      age: typeof notebookAgeChip === "function" ? notebookAgeChip(slice.last_record, today) : null,
      lastAdded: slice.last_record || null,
      firstRecordPath,
    };
  } catch (_) {
    return null;
  }
}

function albumSliceCabinetSummary(counts) {
  const nested = Number(counts?.nested) || 0;
  const root = Number(counts?.root) || 0;
  const owned = (Number(counts?.direct) || 0) + nested;
  if (owned <= 0 && root > 0) return `${root} root ${root === 1 ? "album" : "albums"}`;
  const phrase = `${owned} ${owned === 1 ? "album" : "albums"}`;
  const parts = [phrase];
  if (nested > 0) parts.push(`${nested} nested`);
  if (root > 0) parts.push(`${root} root`);
  return parts.join(" · ");
}

function albumSliceCabinetCount(counts) {
  const nested = Number(counts?.nested) || 0;
  const root = Number(counts?.root) || 0;
  return (Number(counts?.direct) || 0) + nested + root;
}
