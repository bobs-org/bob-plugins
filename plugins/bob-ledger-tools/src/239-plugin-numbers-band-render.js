// DOM painter for the daily numbers band and the Yesterday line. Both strips
// share it, so the numbers look the same on a day, a week, and a year. Targets
// are spans with role="link", like the facts above them; never a <button>.
function numbersBandRenderBars(doc, item) {
  if (!Array.isArray(item.bars) || !item.bars.length) return null;
  const node = statsEl(doc, "span", {
    class: "bob-numbers-bars",
    "data-dense": item.bars.length > 8 ? "true" : null,
    "aria-hidden": "true",
  });
  for (const bar of item.bars) {
    const mark = statsEl(doc, "span", {
      class: "bob-numbers-bar",
      "data-state": bar.state,
      "data-current": bar.current ? "true" : null,
    });
    if (mark && mark.style && bar.state === "ok") {
      mark.style.height = Math.round(bar.height * 1000) / 10 + "%";
    }
    dayStripAppend(node, mark);
  }
  return node;
}

// The third line: a gap or a date when there is one, else a percent tally's
// details, else bob's typical.
function numbersBandRenderNote(doc, item) {
  const node = statsEl(doc, "span", { class: "bob-numbers-note", "aria-hidden": "true" });
  for (const note of item.notes) {
    dayStripAppend(node, statsEl(doc, "span", {
      class: "bob-numbers-note-part",
      "data-tone": note.tone,
    }, (note.tone === "warning" ? "⚠ " : "") + note.text));
  }
  if (!item.notes.length && item.detail && item.detail.length) {
    node.setAttribute("data-detail", "true");
    return numbersBandRenderDetail(doc, node, item.detail);
  }
  const ref = item.ref;
  if (!item.notes.length && ref && (ref.state === "ready" || ref.state === "short")) {
    dayStripAppend(node, ref.state === "ready" ? dayStripRenderRefMark(doc, ref.mark) : null);
    dayStripAppend(node, statsEl(doc, "span", { class: "bob-numbers-note-part" }, "typical " + ref.display));
  }
  return node;
}

function numbersBandRenderItem(doc, item, open) {
  const node = dayStripLink(doc, "bob-numbers-item", item.ariaLabel, item.tooltip);
  if (!node) return null;
  node.setAttribute("data-number", item.id);
  node.setAttribute("data-state", item.state);
  dayStripAppend(node, statsEl(doc, "span", { class: "bob-numbers-label" }, item.label));
  const figure = statsEl(doc, "span", { class: "bob-numbers-figure" });
  dayStripAppend(figure, item.chip
    ? numbersBandRenderChip(doc, item.chip)
    : statsEl(doc, "span", { class: "bob-numbers-value" }, item.display));
  dayStripAppend(figure, numbersBandRenderBars(doc, item));
  dayStripAppend(node, figure);
  dayStripAppend(node, numbersBandRenderNote(doc, item));
  dayStripActivate(node, (newLeaf) => open(item.id, newLeaf));
  return node;
}

function numbersBandRenderYesterday(doc, band, handlers) {
  const node = dayStripLink(doc, "bob-numbers-yesterday", band.ariaLabel, band.tooltip);
  if (!node) return null;
  node.setAttribute("data-day", band.day);
  dayStripAppend(node, statsEl(doc, "span", { class: "bob-numbers-label" }, band.label));
  const list = statsEl(doc, "span", { class: "bob-numbers-line" });
  for (const item of band.items) {
    if (item.chip) continue;
    const part = statsEl(doc, "span", {
      class: "bob-numbers-line-item",
      "data-number": item.id,
      "data-state": item.blank ? "missing" : "ok",
    });
    dayStripAppend(part, statsEl(doc, "span", { class: "bob-numbers-line-value" }, item.display));
    dayStripAppend(part, statsEl(doc, "span", { class: "bob-numbers-line-word" }, item.word));
    dayStripAppend(list, part);
  }
  // Chips end the line, whatever their place in the config.
  for (const item of band.items) {
    if (item.chip) dayStripAppend(list, numbersBandRenderLineChip(doc, item));
  }
  dayStripAppend(node, list);
  dayStripAppend(node, statsEl(doc, "span", { class: "bob-numbers-arrow", "aria-hidden": "true" }, "→"));
  dayStripActivate(node, (newLeaf) => {
    if (handlers && typeof handlers.openDayNote === "function") handlers.openDayNote(band.day, newLeaf);
  });
  return node;
}

// Append the band, or the Yesterday line, to a strip. `model.numbers` is null
// when there is nothing to show. Never throws, so a bad number cannot hide the
// facts above it or the charts below.
function paintNumbersBand(doc, host, model, handlers) {
  try {
    const band = model && model.state === "ready" ? model.numbers : null;
    if (!band || !Array.isArray(band.items) || !band.items.length) return null;
    const root = statsEl(doc, "div", {
      class: "bob-numbers-band",
      "data-variant": band.variant,
      "data-count": String(band.items.length),
      "data-kind": band.kind || null,
      "data-chip": band.items.some((item) => item.chip) ? "true" : null,
      "data-stale": model.stale ? "true" : null,
      role: band.variant === "band" ? "group" : null,
      "aria-label": band.variant === "band" ? "Daily numbers" : null,
    });
    if (!root) return null;
    if (band.variant === "yesterday") {
      dayStripAppend(root, numbersBandRenderYesterday(doc, band, handlers));
    } else {
      const open = (metric, newLeaf) => {
        if (!handlers || typeof handlers.openStats !== "function") return;
        // A day pins that day on the Stats page; a period strip's own handler
        // adds the period's dates.
        handlers.openStats(band.kind === "day"
          ? { day: model.day, metric, panel: undefined, clock: "worked", newLeaf }
          : { metric, panel: undefined, newLeaf });
      };
      for (const item of band.items) dayStripAppend(root, numbersBandRenderItem(doc, item, open));
    }
    return dayStripAppend(host, root);
  } catch (error) {
    return null;
  }
}

// Open the daily note for a day from a Day strip. Obsidian creates a note when
// a link has no target, so a missing one gets a Notice instead.
function numbersBandNoteHandlers(plugin, record) {
  return {
    openDayNote: (day, newLeaf) => {
      try {
        const workspace = plugin && plugin.app && plugin.app.workspace;
        if (!dayStripDateParts(day) || !workspace || typeof workspace.openLinkText !== "function") return;
        const link = day.slice(0, 4) + "/" + day.replace(/-/g, "");
        const vault = plugin.app.vault;
        if (vault && typeof vault.getAbstractFileByPath === "function" && !vault.getAbstractFileByPath(link + ".md")) {
          new Notice("No daily note for " + day);
          return;
        }
        void workspace.openLinkText(link, (record && record.path) || "", newLeaf === true);
      } catch (error) {
        // Navigation is best-effort.
      }
    },
  };
}
