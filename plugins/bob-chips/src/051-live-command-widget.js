// Live Preview action chips: the widget the one copy-chip decoration
// pass emits for `run:` and `add:` spans. Run state lives in the plugin store, so a
// rebuilt or reused widget paints the current run immediately.

// The note this editor shows, from the widget's own editor info, never the
// globally active leaf. Null when the editor has no file.
function commandChipLiveSourcePath(view) {
  try {
    if (!CopyChipsEditorInfoField || !view || !view.state || typeof view.state.field !== "function") return null;
    const info = view.state.field(CopyChipsEditorInfoField, false);
    const file = info && info.file;
    return file && typeof file.path === "string" ? file.path : null;
  } catch (error) {
    return null;
  }
}

// Ask the decoration pass to rebuild (a stale span after a rewrite).
function commandChipLiveRefresh(view) {
  try {
    const effect = copyChipEnsureLiveRefresh();
    if (effect && view && typeof view.dispatch === "function" && typeof effect.of === "function") {
      view.dispatch({ effects: effect.of(null) });
    }
  } catch (error) {
    // The next decoration pass repaints anyway.
  }
}

// The chipAt-coordinate chip for a Live Preview span: zero-based `line`,
// line-relative `from` / `to` with delimiters.
function commandChipLiveChipOf(widget) {
  return {
    form: "inline",
    kind: widget.kind,
    label: widget.label,
    text: widget.text,
    line: widget.line,
    from: widget.spanFrom - widget.lineFrom,
    to: widget.spanTo - widget.lineFrom,
  };
}

// Fresh Live Preview activation evidence: the editor's file, the zero-based
// line, and the exact absolute document slice, delimiters included. `edit`
// opens the make-or-edit card for this occurrence (Alt+Click).
function commandChipLiveContext(view, target, plugin, dom) {
  return () => ({
    origin: "live",
    view,
    resolveSourcePath: () => commandChipLiveSourcePath(view),
    line: target.line,
    range: { from: target.spanFrom, to: target.spanTo, raw: target.raw },
    refresh: () => commandChipLiveRefresh(view),
    edit: () => {
      // The cached target spans can lag the rendered position when
      // CodeMirror reused this DOM across equal widgets, so anchor the
      // open on the live document and keep the cached spans only as a
      // fail-closed fallback.
      let from = target.spanFrom;
      let to = target.spanTo;
      try {
        if (typeof copyChipLiveAnchorSpan === "function") {
          const anchored = copyChipLiveAnchorSpan(view, dom);
          if (anchored) {
            from = anchored.from;
            to = anchored.to;
          }
        }
      } catch (error) {
        // Anchor failure keeps the cached spans.
      }
      return copyChipAuthorOpenFromWidget(plugin, view, from, to, {
        label: target.label,
        text: target.text,
        kind: target.kind,
      });
    },
  });
}

const commandChipLiveTargets = new WeakMap();

let CommandChipLiveWidgetClass = null;
function commandChipEnsureLiveWidget() {
  if (CommandChipLiveWidgetClass) return CommandChipLiveWidgetClass;
  try {
    if (!CopyChipsWidgetType || typeof CopyChipsWidgetType !== "function") return null;
    CommandChipLiveWidgetClass = class extends CopyChipsWidgetType {
      constructor(model) {
        super();
        const m = model && typeof model === "object" ? model : {};
        this.kind = m.kind || "run";
        this.choreClosed = m.choreClosed;
        this.label = m.label !== undefined ? m.label : null;
        this.text = String(m.text || "");
        this.raw = String(m.raw || "");
        this.spanFrom = Number(m.from);
        this.spanTo = Number(m.to);
        this.lineFrom = Number(m.lineFrom);
        this.line = Number.isInteger(m.line) ? m.line : null;
        this.plugin = m.plugin || null;
      }

      eq(other) {
        return Boolean(
          other instanceof CommandChipLiveWidgetClass &&
            other.kind === this.kind &&
            other.choreClosed === this.choreClosed &&
            other.label === this.label &&
            other.text === this.text &&
            other.raw === this.raw &&
            other.spanFrom === this.spanFrom &&
            other.spanTo === this.spanTo &&
            other.line === this.line &&
            other.plugin === this.plugin,
        );
      }

      // An edit that only moved the span keeps the DOM, its listeners, and a
      // spinning glyph; the mount follows the span's new place.
      updateDOM(dom) {
        try {
          const target = commandChipLiveTargets.get(dom);
          const mount = commandChipMountOf(dom);
          if (!target || !mount || mount.plugin !== this.plugin) return false;
          if (target.kind !== this.kind || target.label !== this.label || target.text !== this.text || target.raw !== this.raw) return false;
          target.spanFrom = this.spanFrom;
          target.spanTo = this.spanTo;
          target.lineFrom = this.lineFrom;
          target.line = this.line;
          this.dom = dom;
          return commandChipMountRetarget(dom, commandChipLiveChipOf(target));
        } catch (error) {
          return false;
        }
      }

      // Follow a mapped decoration range when the incremental pass reuses
      // this widget without rebuilding its line. Same stale-span failure as
      // the copy widget: the mount and its edit context keep the old span,
      // so Alt+Click opens verify the wrong slice and refuse. No-op (no
      // repaint) when the span did not move.
      resync(from, to, lineFrom, line) {
        try {
          if (!Number.isFinite(Number(from)) || !Number.isFinite(Number(to))) return false;
          const changed =
            this.spanFrom !== from ||
            this.spanTo !== to ||
            this.lineFrom !== lineFrom ||
            this.line !== line;
          this.spanFrom = from;
          this.spanTo = to;
          this.lineFrom = lineFrom;
          this.line = line;
          if (this.model && typeof this.model === "object") {
            this.model.from = from;
            this.model.to = to;
            this.model.lineFrom = lineFrom;
            this.model.line = line;
          }
          const dom = this.dom || null;
          const target = dom ? commandChipLiveTargets.get(dom) : null;
          if (target && typeof target === "object") {
            target.spanFrom = from;
            target.spanTo = to;
            target.lineFrom = lineFrom;
            target.line = line;
            if (changed && dom) commandChipMountRetarget(dom, commandChipLiveChipOf(target));
          }
          return changed;
        } catch (error) {
          return false;
        }
      }

      ignoreEvent() {
        return true;
      }

      toDOM(view) {
        const ownerDoc = (view && view.dom && view.dom.ownerDocument) || (typeof document !== "undefined" ? document : null);
        const host = commandChipBuildInline(ownerDoc, this, { interactive: false });
        if (!host) {
          const fallback = ownerDoc.createElement("span");
          fallback.textContent = this.raw || this.text;
          return fallback;
        }
        const target = {
          kind: this.kind,
          label: this.label,
          text: this.text,
          raw: this.raw,
          spanFrom: this.spanFrom,
          spanTo: this.spanTo,
          lineFrom: this.lineFrom,
          line: this.line,
        };
        commandChipLiveTargets.set(host, target);
        try {
          this.dom = host;
        } catch (error) {
          // DOM back-reference is best-effort.
        }
        commandChipMount(this.plugin, host, commandChipLiveChipOf(target), {
          context: commandChipLiveContext(view, target, this.plugin, host),
          editable: true,
        });
        return host;
      }

      destroy(dom) {
        try {
          commandChipUnmount(dom);
          commandChipLiveTargets.delete(dom);
          if (this.dom === dom) this.dom = null;
        } catch (error) {
          // Widget teardown never throws.
        }
      }
    };
    return CommandChipLiveWidgetClass;
  } catch (error) {
    return null;
  }
}
