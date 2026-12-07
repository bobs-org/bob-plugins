// Track Card editor fragment (bob-cli-tz track_card): Live Preview scope,
// cleanup, fallback anchor, and CodeMirror decorations. Same script scope
// as the host core; installed as BobLedgerToolsTrackCardEditorMixin.
class BobLedgerToolsTrackCardEditorMixin {
  trackCardSetEditorScope(view, enabled) {
    try {
      return this.trackCardPropertyHost().setEditorScope(view, enabled, {
        scopeOf: (root) => root?.closest?.(".markdown-source-view") || root,
        mark: (scope) => scope?.classList?.add?.(TRACK_CARD_HOST_SURFACE_CLASS),
        unmark: (scope) => scope?.classList?.remove?.(TRACK_CARD_HOST_SURFACE_CLASS),
      });
    } catch (_) {
      return null;
    }
  }

  trackCardCleanEditor(view) {
    const scope = view?.dom || null;
    const path = trackCardPath(this.trackCardLivePath(view) || "");
    try { this.trackCardReleaseLiveRegionsForScope?.(scope, path); } catch (_) {}
    try { trackCardReleaseHeaderClaim(scope); } catch (_) {}
    try { this.trackCardTrackFoot?.(scope, path, null); } catch (_) {}
    try { propertyCardAdoptRelease?.(scope, path || undefined, TRACK_CARD_HOST_KIND, { preserveFallback: true }); } catch (_) {}
    try { propertyCardFrontmatterReleaseMounted?.(scope, { plugin: this, kind: TRACK_CARD_HOST_KIND, path }); } catch (_) {}
    try { this.trackCardPropertyHost().cleanEditor(view, { unmark: (root) => root?.classList?.remove?.(TRACK_CARD_HOST_SURFACE_CLASS) }); } catch (_) {}
  }

  trackCardFallbackAnchor(text) {
    const source = String(text || "");
    const lines = source.split(/\r\n|\r|\n/);
    if (String(lines[0] || "").replace(/^\uFEFF/, "").trim() !== "---") return { line: 0, after: false };
    for (let index = 1; index < lines.length; index += 1) {
      const value = String(lines[index] || "").trim();
      if (value === "---" || value === "...") return { line: index, after: true };
    }
    return { line: 0, after: false };
  }

  trackCardBodyLineDecorations(view, sourceText, path, headerOwned = false) {
    try {
      if (!view?.state?.doc?.line || typeof trackHeaderBodyStyleLines !== "function"
        || typeof Decoration === "undefined" || typeof RangeSetBuilder === "undefined") return null;
      const styles = trackHeaderBodyStyleLines(sourceText);
      const classes = new Map();
      const marks = [];
      const add = (line, name) => {
        if (!Number.isInteger(line) || line < 0) return;
        const names = classes.get(line) || new Set();
        names.add(name);
        classes.set(line, names);
      };
      for (const heading of styles.headings || []) {
        if (heading && heading.kind === "section") {
          add(heading.line, "bob-track-card-section-heading");
        } else {
          add(heading.line, "bob-track-card-record-heading");
          if (heading && heading.first) add(heading.line, "bob-track-card-first-record");
        }
      }
      for (const meta of styles.metas || []) {
        add(meta.line, meta && meta.kind === "section"
          ? "bob-track-card-section-meta"
          : "bob-track-card-record-meta");
      }
      for (const lede of styles.ledes || []) {
        if (lede && Number.isInteger(lede.line)) add(lede.line, "bob-track-section-lede");
      }
      for (const quote of styles.quotes || []) {
        for (let line = quote.from; line <= quote.to; line += 1) add(line, "bob-track-card-featured-quote");
      }
      const frontmatter = typeof this.trackCardFrontmatter === "function"
        ? this.trackCardFrontmatter(path)
        : {};
      if (trackCardNumberingEnabled(frontmatter)) {
        for (const range of trackCardSecnoRangesFromSource(sourceText, frontmatter)) {
          try {
            const line = view.state.doc.line(range.line + 1);
            const from = line.from + range.from;
            const to = line.from + range.to;
            if (from < to) marks.push({
              from,
              to,
              decoration: Decoration.mark({ class: "bob-track-secno" }),
            });
          } catch (_) {}
        }
      }
      const headerPlan = typeof trackCardRegionPlanFor === "function"
        ? trackCardRegionPlanFor(sourceText, path)
        : null;
      // Empty tracks already fold this exact trailer into the owned callout
      // replacement. Leave that line to the existing header owner.
      if (headerOwned && styles.trailerLine != null && headerPlan?.trailerLine !== styles.trailerLine + 1) {
        add(styles.trailerLine, "bob-track-card-writer-trailer");
      }
      const lineMarks = Array.from(classes, ([number, names]) => {
        try {
          const line = view.state.doc.line(number + 1);
          const decoration = Decoration.line({ attributes: { class: Array.from(names).join(" ") } });
          return { from: line.from, to: line.from, decoration };
        } catch (_) { return null; }
      }).filter(Boolean);
      return lineMarks.concat(marks).sort((a, b) => a.from - b.from || a.to - b.to);
    } catch (_) {
      return null;
    }
  }

  trackCardDecorationSet(marks, widget = null) {
    try {
      if (typeof RangeSetBuilder === "undefined") return Decoration?.none || null;
      const builder = new RangeSetBuilder();
      const entries = Array.isArray(marks) ? marks.slice() : [];
      if (widget) entries.push(widget);
      entries.sort((a, b) => a.from - b.from || a.to - b.to);
      for (const entry of entries) builder.add(entry.from, entry.to, entry.decoration);
      return builder.finish();
    } catch (_) {
      return Decoration?.none || null;
    }
  }

  buildTrackCardDecorations(view, update) {
    const path = this.trackCardLivePath(view);
    try { this.trackCardCacheEditorSpecies?.(view, path ? TRACK_CARD_HOST_KIND : null); } catch (_) {}
    if (!path) {
      this.trackCardCleanEditor(view);
      return (typeof Decoration !== "undefined" ? Decoration?.none : null) || null;
    }
    let sourceText = "";
    try { sourceText = view.state.doc.toString(); } catch (_) {}
    if (!sourceText) {
      this.trackCardCleanEditor(view);
      return (typeof Decoration !== "undefined" ? Decoration?.none : null) || null;
    }
    try { this.trackCardRememberSource(path, sourceText); } catch (_) {}
    const model = this.trackCardModelFor(path, sourceText);
    this.trackCardSetEditorScope(view, Boolean(model));
    try {
      if (model) {
        const hue = typeof trackCardAlbumHue === "function" ? trackCardAlbumHue(this, model) : "";
        const scope = view?.dom || null;
        trackCardApplyHue(null, scope, hue);
      }
    } catch (_) {}
    if (!model) {
      try { this.trackCardReleaseLiveRegionsForScope?.(view.dom, path); } catch (_) {}
      try { propertyCardAdoptRelease?.(view.dom, path, TRACK_CARD_HOST_KIND, { preserveFallback: true }); } catch (_) {}
      try { propertyCardFrontmatterReleaseMounted?.(view.dom, { plugin: this, kind: TRACK_CARD_HOST_KIND, path }); } catch (_) {}
      try { this.trackCardTrackFoot?.(view.dom, path, null); } catch (_) {}
      try { trackCardReleaseHeaderClaim(view.dom); } catch (_) {}
      return (typeof Decoration !== "undefined" ? Decoration?.none : null) || null;
    }
    if (typeof Decoration === "undefined" || !Decoration || typeof WidgetType === "undefined" || typeof RangeSetBuilder === "undefined") {
      try { this.trackCardReleaseLiveRegionsForScope?.(view.dom, path); } catch (_) {}
      return (typeof Decoration !== "undefined" ? Decoration?.none : null) || null;
    }
    const doc = view.dom?.ownerDocument || (typeof document !== "undefined" ? document : null);
    const extra = this.trackCardFootExtra(path, model);
    const options = this.trackCardReadOptions(path, model, true);
    const signature = this.trackCardSignature(model, extra, options);
    const adopted = typeof propertyCardAdoptedEntry === "function" ? propertyCardAdoptedEntry(view.dom) : null;
    let card = adopted && adopted.path === path && adopted.kind === TRACK_CARD_HOST_KIND && adopted.mode === "slot"
      ? adopted.node
      : null;
    if (!card || trackCardNodeSignatures.get(card) !== signature) {
      const fresh = this.trackCardBuildMounted(model, { ...options, view }, doc, extra?.footSpec);
      if (!fresh) {
        this.trackCardCleanEditor(view);
        return Decoration.none;
      }
      if (card && typeof propertyCardAdoptPatch === "function") {
        try {
          card = propertyCardAdoptPatch(card, fresh);
          trackCardNodeSignatures.set(card, signature);
        } catch (_) {
          return Decoration.none;
        }
      } else {
        card = fresh;
        trackCardNodeSignatures.set(card, signature);
      }
    }
    const plugin = this;
    const currentPath = () => plugin.trackCardLivePath(view) || "";
    const adoption = typeof propertyCardAdoptTitle === "function"
      ? propertyCardAdoptTitle(view.dom, card, {
        path,
        kind: TRACK_CARD_HOST_KIND,
        view,
        currentPath,
        recognizer: trackCardTitleRecognizer(path, model.title),
        onLost: () => plugin.scheduleTrackCardRefresh(),
        onMount: () => plugin.trackCardOwnMounted(view.dom, view, path, card, view?.state?.doc?.toString?.() || sourceText, currentPath),
      })
      : { mode: "fallback" };
    try { this.trackCardEnsureLiveRegion?.(card, path, doc, view.dom); } catch (_) {}
    const bodyMarks = this.trackCardBodyLineDecorations(view, sourceText, path, adoption?.mode === "slot") || [];
    this.trackCardTrackFoot?.(view.dom, path, card);
    if (adoption?.mode === "slot") {
      void this.trackCardOwnMounted(view.dom, view, path, card, sourceText, currentPath);
      return this.trackCardDecorationSet(bodyMarks);
    }
    // A fallback widget never owns the page: native Properties and the stored
    // header stay visible below it.
    try { propertyCardFrontmatterReleaseMounted?.(view.dom, { plugin: this, kind: TRACK_CARD_HOST_KIND, path }); } catch (_) {}
    try { trackCardReleaseHeaderClaim(view.dom); } catch (_) {}
    try { propertyCardDemoteTitleHeading?.(card); } catch (_) {}
    let at = 0;
    const anchor = this.trackCardFallbackAnchor(sourceText);
    if (anchor && view.state.doc?.line) {
      try {
        const line = view.state.doc.line(anchor.line + 1);
        at = anchor.after ? line.to : line.from;
      } catch (_) {}
    }
    const widget = new class extends WidgetType {
      constructor() { super(); this.path = path; this.signature = signature; }
      eq(other) { return Boolean(other && other.path === this.path && other.signature === this.signature); }
      toDOM() {
        card.setAttribute?.("data-cm-widget", "true");
        card.setAttribute?.(TRACK_CARD_MOUNT_ATTR, path);
        return card;
      }
      destroy() {
        try { propertyCardFrontmatterReleaseMounted?.(view.dom, { plugin, kind: TRACK_CARD_HOST_KIND, path }); } catch (_) {}
        try { trackCardReleaseHeaderClaim(view.dom, { path }); } catch (_) {}
      }
    }();
    return this.trackCardDecorationSet(bodyMarks, {
      from: at,
      to: at,
      decoration: Decoration.widget({ widget, side: -1 }),
    });
  }
}
