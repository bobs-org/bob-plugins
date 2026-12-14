// The beat line on the Record Card in the note: an anchor shows the folds it
// carries, a fold the anchor it is in. It is read from the cached album
// report, so painting never spawns bob. A record of an unbound album, or a
// beat with neither, has no line, and its card is built as if this file were
// not here.
function recordSheetBeatContext(report, albumPath, stem) {
  try {
    const plan = beatsPlanForAlbum(report?.albumsByPath?.get?.(albumPath));
    const context = plan ? recordCardBeatContextModel(plan, stem) : null;
    if (!context || (context.kind === "host" && context.host.role !== "anchor")) return null;
    return {
      kind: context.kind,
      chips: (context.kind === "host" ? [context.host] : context.rows)
        .map((beat) => ({ path: beat.path, title: beat.title, note: beat.lead || beat.cue || "" })),
    };
  } catch (_) {
    return null;
  }
}

// Scalars only, like the walk's: the card repaints when its own chips change
// and at no other plan change. Undefined leaves an unbound card's signature as
// it was.
function recordSheetBeatSignature(context) {
  return context
    ? [context.kind, ...context.chips.map((chip) => `${chip.path}\u0000${chip.title}\u0000${chip.note}`)].join("\u0001")
    : undefined;
}

// The chip says where a fold sits, so `host` is not listed again as a field.
// A host that still needs a fix keeps its row and its lint.
function recordSheetRowShown(body, row) {
  return !(body.beats?.kind === "host" && row.key === "host" && !row.lint && row.walkBy !== true);
}

function recordSheetRenderBeatContext(sheet, body, options, doc) {
  if (!body.beats) return null;
  const line = recordSheetEl(doc, "div", `bob-record-sheet-beats is-${body.beats.kind}`);
  if (!line) return null;
  const carries = body.beats.kind === "carries";
  if (carries) {
    const label = recordSheetEl(doc, "span", "bob-record-sheet-label");
    recordSheetText(label, "Carries");
    line.appendChild(label);
  }
  const chips = recordSheetEl(doc, "span", "bob-record-sheet-beats-chips");
  recordSheetRenderChips(chips, doc, body.beats.chips.map((chip) => ({
    text: carries ? chip.title : `in ⚓ ${chip.title}`,
    link: { href: chip.path },
    description: chip.note,
  })), options);
  line.appendChild(chips);
  sheet.appendChild(line);
  return line;
}
