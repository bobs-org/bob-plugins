function saseEditorPath(state) {
  return editorInfoField ? state.field(editorInfoField, false)?.file?.path : undefined;
}

// Never project a server response into a different note or a pane whose
// unsaved version no longer agrees with the virtual document.
function saseDocument(plugin, path, fence) {
  const docs = plugin.documents;
  if (!docs?.client.ready || !fence) return null;
  const entry = docs.notes.get(path)?.get(fence.openIndex);
  if (!entry || entry.fence.owner !== fence.owner) return null;
  const document = docs.client.documents.get(entry.uri);
  return document?.text === fence.text ? document : null;
}

function saseTokenRange(Decoration, fence, token, semantic) {
  const { line, from, to, style, accent } = token;
  const text = fence.payloadLines[line];
  if (!text || from < 0 || from >= to || to > text.length) return null;
  const offset = fence.payloadStarts[line];
  return Decoration.mark({
    class: "bob-sase-token bob-sase-" + style,
    attributes: accent ? { style: "--bob-sase-accent: " + accent } : undefined,
    semantic,
  }).range(offset + from, offset + to);
}

// Both raw source and cards use the same token precedence, styles and
// UTF-16 bounds checks. Only the editor carries old marks through edits.
function saseTokenRanges(Decoration, fence, tokens, semantic = []) {
  for (const token of tokens || []) {
    const range = saseTokenRange(Decoration, fence, token, true);
    if (range) semantic.push(range);
  }
  const ranges = [];
  let index = 0;
  for (const token of saseLexicalTokens(fence.payloadLines, !!tokens || semantic.length > 0)) {
    const range = saseTokenRange(Decoration, fence, token, false);
    while (index < semantic.length && semantic[index].to <= range.from) ranges.push(semantic[index++]);
    if (!semantic[index] || semantic[index].from >= range.to) ranges.push(range);
  }
  while (index < semantic.length) ranges.push(semantic[index++]);
  return ranges;
}

function saseHighlights(plugin, Decoration, path, doc, previous, changes) {
  const fences = plugin.fences(doc);
  const marks = [];
  const carry = new Map();
  if (fences.length && previous && previous.path === path && plugin.documents?.client.ready) {
    for (const fence of previous.fences) {
      carry.set(changes.mapPos(fence.from, 1), fence.owner);
    }
  }
  let mapped;
  for (const fence of fences) {
    const document = saseDocument(plugin, path, fence);
    const semantic = [];
    if (!document?.tokens && carry.get(fence.from) === fence.owner) {
      // Split any marks crossing inserted line breaks. Neither indent nor
      // a newly inserted closer can acquire a stale semantic decoration.
      mapped ??= previous.decorations.map(changes);
      fence.payloadStarts.forEach((start, i) => {
        const end = start + fence.payloadLines[i].length;
        mapped.between(start, end, (from, to, mark) => {
          if (mark.spec.semantic && Math.max(start, from) < Math.min(end, to)) {
            semantic.push(mark.range(Math.max(start, from), Math.min(end, to)));
          }
        });
      });
    }

    for (const range of saseTokenRanges(Decoration, fence, document?.tokens, semantic)) marks.push(range);
    for (const { from, to, diagnostic } of saseDiagnosticSpans(fence, document?.diagnostics)) {
      const kind = diagnostic.severity === 1 ? "error" : "warning";
      marks.push(Decoration.mark({
        class: "bob-sase-diagnostic bob-sase-" + kind,
        diagnostic,
      }).range(from, to));
    }
  }
  return { path, fences, decorations: marks.length ? Decoration.set(marks, true) : Decoration.none };
}

function saseEditorExtensions(plugin) {
  const { StateField, StateEffect, Prec } = require("@codemirror/state");
  const { EditorView, Decoration, hoverTooltip, showTooltip, keymap } = require("@codemirror/view");
  const refresh = StateEffect.define();
  const highlights = StateField.define({
    create(state) {
      return saseHighlights(plugin, Decoration, saseEditorPath(state), state.doc);
    },
    update(previous, tr) {
      if (!tr.docChanged && !tr.effects.some(effect => effect.is(refresh))) return previous;
      return saseHighlights(plugin, Decoration, saseEditorPath(tr.state), tr.newDoc, previous, tr.changes);
    },
    provide: field => Prec.high(EditorView.decorations.from(field, value => value.decorations)),
  });

  const recipes = saseCardField(plugin, refresh);
  const todos = saseTodoField(plugin, refresh);
  const show = StateEffect.define();
  // A reply for another block can refresh this field. Keep the card until
  // its own document moves, changes route, or loses the connection.
  const stale = (tr, tooltip) => {
    if (!tooltip || !tr.effects.some(effect => effect.is(refresh))) return false;
    const client = plugin.documents?.client;
    return !client?.ready || client.documents.get(tooltip.document.uri) !== tooltip.document;
  };
  const card = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(show)) return effect.value;
      return tr.docChanged || tr.selection || stale(tr, value) ? null : value;
    },
    provide: field => showTooltip.from(field),
  });
  const dismiss = view => {
    if (!view.state.field(card)) return false;
    view.dispatch({ effects: show.of(null) });
    return true;
  };
  const completion = saseCompletionExtension(plugin, refresh, show);
  const mouseHover = hoverTooltip((view, pos, side) => {
    if (view.state.field(card) || view.state.field(completion.popup)?.open) return null;
    return saseHover(plugin, view, side < 0 && pos ? pos - 1 : pos);
  }, {
    hoverTime: 400,
    hideOnChange: true,
    hideOn: (tr, tooltip) => stale(tr, tooltip) || tr.effects.some(effect => effect.is(show)),
  });
  return {
    highlights, recipes, todos, refresh, show, card, popup: completion.popup, assist: completion.assist,
    extension: [highlights, recipes, todos, card, mouseHover, completion.extension, Prec.high(keymap.of([
      { key: "Escape", run: dismiss }, { key: "Ctrl-[", run: dismiss },
    ]))],
  };
}
