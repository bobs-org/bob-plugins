// --- Agent chips: Reading view sweeps ----------------------------------------
// Rendered `a.internal-link` anchors into `agents/<YYYY>/<stem>` get the same
// chip as Live Preview, placed right after the anchor, and the alias's
// leading `🤖` is wrapped in a glyph span the gate styles (there is no caret
// in Reading view, so the glyph always shows while the gate is on). The
// owning list item's `data-task` decides closed-task suppression, and a
// canceled one keeps `◌ stopping` until its run has ended.

// How long to wait for a rendered row to join its list item, and for that item
// to get its status.
const AGENT_CHIPS_ROW_JOIN_FRAMES = 3;
const AGENT_CHIPS_ROW_READY_FRAMES = 60;

class BobLedgerToolsAgentChipsReadingMixin {
  setupAgentChipsReading() {
    try {
      if (!(this.agentChipsReadingViews instanceof Map)) this.agentChipsReadingViews = new Map();
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.renderAgentChipsIn(el, ctx), 63);
      }
    } catch (error) {
      // Reading-view setup is best-effort.
    }
  }

  // Only sections that render an agent link are remembered for repaint; a
  // section that gains one later is post-processed again anyway.
  renderAgentChipsIn(el, ctx) {
    try {
      const sourcePath = ctx && typeof ctx.sourcePath === "string" ? ctx.sourcePath : "";
      if (!el || !sourcePath) return;
      if (this.agentChipReadingAnchors(el).length === 0) return;
      if (!(this.agentChipsReadingViews instanceof Map)) this.agentChipsReadingViews = new Map();
      const record = { el, sourcePath, ctx };
      this.agentChipsReadingViews.set(el, record);
      this.sweepAgentChipsReadingView(record);
      this.agentChipsReadingAwaitRow(record, 0);
      if (ctx && typeof ctx.addChild === "function") {
        const forget = () => this.agentChipsReadingViews && this.agentChipsReadingViews.delete(el);
        let child = null;
        try {
          if (typeof MarkdownRenderChild === "function") {
            child = new MarkdownRenderChild(el);
            child.onunload = forget;
          }
        } catch (error) {
          child = null;
        }
        if (!child) child = { unload: forget };
        try { ctx.addChild(child); } catch (error) { /* Optional cleanup hook. */ }
      }
    } catch (error) {
      // A Reading-view chip failure never affects Markdown rendering.
    }
  }

  // Tasks renders a row's text on its own, then puts it into the list item and
  // sets the item's status. Only then is it known whether the task is closed,
  // so the text is swept again on a later frame.
  agentChipsReadingAwaitRow(record, frames) {
    try {
      const item = this.agentChipReadingOwnerItem(record.el);
      if (item ? item.getAttribute("data-task") !== null : record.el.isConnected !== false) {
        if (frames > 0) this.sweepAgentChipsReadingView(record);
        return;
      }
      if (frames >= (item ? AGENT_CHIPS_ROW_READY_FRAMES : AGENT_CHIPS_ROW_JOIN_FRAMES)) return;
      this.taskLinkMarkReadingRequestFrame(() => this.agentChipsReadingAwaitRow(record, frames + 1));
    } catch (error) {
      // The next repaint sweeps it anyway.
    }
  }

  // The vault link path of a rendered internal link, without `.md` or a
  // `#heading` / `#^block` suffix.
  agentChipReadingLinkPath(anchor) {
    try {
      if (!anchor || typeof anchor.getAttribute !== "function") return "";
      let href = String(anchor.getAttribute("data-href") || anchor.getAttribute("href") || "").trim();
      const hash = href.indexOf("#");
      if (hash !== -1) href = href.slice(0, hash);
      if (/\.md$/i.test(href)) href = href.slice(0, -3);
      return href;
    } catch (error) {
      return "";
    }
  }

  agentChipReadingAnchors(root) {
    try {
      const found = root && typeof root.querySelectorAll === "function"
        ? root.querySelectorAll("a.internal-link")
        : [];
      const anchors = [];
      for (const anchor of found || []) {
        const path = this.agentChipReadingLinkPath(anchor);
        const shape = AGENT_LINK_PATH_RE.exec(path);
        if (shape) anchors.push({ anchor, path, stem: shape[2] });
      }
      return anchors;
    } catch (error) {
      return [];
    }
  }

  // Nearest list item that owns the node (null outside lists). It may sit
  // above the rendered section, but never outside an embed: a task that embeds
  // a note does not own the note's links.
  agentChipReadingOwnerItem(anchor) {
    try {
      let node = anchor && anchor.parentNode;
      let guard = 0;
      while (node && guard++ < 40) {
        if (String(node.tagName || "").toUpperCase() === "LI") return node;
        const classes = typeof node.getAttribute === "function" ? String(node.getAttribute("class") || "") : "";
        if (/(?:^|\s)(?:internal-embed|markdown-embed)(?:\s|$)/.test(classes)) return null;
        node = node.parentNode || null;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  agentChipReadingOwnerStatus(item) {
    try {
      return item && typeof item.getAttribute === "function" ? String(item.getAttribute("data-task") || "") : "";
    } catch (error) {
      return "";
    }
  }

  // Wrap the alias's leading `🤖` (when it opens the anchor's text) in the
  // glyph span. Idempotent; the gate's CSS decides whether it shows.
  agentChipReadingWrapGlyph(anchor) {
    try {
      if (!anchor || typeof anchor.querySelector !== "function") return false;
      if (anchor.querySelector("span[" + AGENT_GLYPH_ATTR + "=\"true\"]")) return true;
      const doc = anchor.ownerDocument || (typeof document !== "undefined" ? document : null);
      if (!doc || typeof doc.createElement !== "function") return false;
      const first = anchor.firstChild;
      if (!first || first.nodeType !== 3) return false;
      const match = AGENT_LINK_ROBOT_RE.exec(String(first.nodeValue || ""));
      if (!match) return false;
      first.splitText(match[0].length);
      const span = doc.createElement("span");
      span.setAttribute("class", AGENT_GLYPH_CLASS);
      span.setAttribute(AGENT_GLYPH_ATTR, "true");
      anchor.insertBefore(span, first);
      span.appendChild(first);
      return true;
    } catch (error) {
      return false;
    }
  }

  agentChipReadingRemove(host) {
    try {
      if (host && host.parentNode && typeof host.parentNode.removeChild === "function") {
        host.parentNode.removeChild(host);
      }
    } catch (error) {
      // A stale host is harmless.
    }
  }

  agentChipReadingHostAfter(anchor) {
    try {
      const next = anchor && anchor.nextSibling;
      if (!next || next.nodeType !== 1 || typeof next.getAttribute !== "function") return null;
      const classes = String(next.getAttribute("class") || "").split(/\s+/);
      return classes.includes(AGENT_CHIP_CLASS) ? next : null;
    } catch (error) {
      return null;
    }
  }

  sweepAgentChipsReadingView(record) {
    try {
      const root = record && record.el;
      const sourcePath = String(record && record.sourcePath || "");
      if (!root || !sourcePath) return false;
      const doc = root.ownerDocument || (typeof document !== "undefined" ? document : null);
      if (!doc) return false;
      const allHosts = typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll("." + AGENT_CHIP_CLASS))
        : [];
      if (!this.agentChipsEnabled) {
        for (const host of allHosts) this.agentChipReadingRemove(host);
        return true;
      }
      const now = this.agentChipsNow();
      const memo = new Map();
      const seen = new Set();
      for (const { anchor, path, stem } of this.agentChipReadingAnchors(root)) {
        try {
          this.agentChipReadingWrapGlyph(anchor);
          const existing = this.agentChipReadingHostAfter(anchor);
          const item = this.agentChipReadingOwnerItem(anchor);
          const status = this.agentChipReadingOwnerStatus(item);
          if (status === "x" || status === "X") continue;
          const token = { pathPart: path, stem };
          const model = agentLogOwnsItem(item)
            ? this.agentLoggedModelFor(token, sourcePath, now, memo)
            : status === "-"
            ? this.agentStoppingModelFor(token, sourcePath, now, memo)
            : this.agentChipModelFor(token, sourcePath, now, memo);
          if (!model) continue;
          const host = existing || buildAgentChipElement(doc, model);
          if (!host) continue;
          paintAgentChipElement(host, model);
          if (typeof this.agentCardArmReadingChip === "function") {
            this.agentCardArmReadingChip(host, model, { anchor, path, stem, sourcePath, record });
          }
          const parent = anchor.parentNode;
          if (!existing && parent && typeof parent.insertBefore === "function") {
            parent.insertBefore(host, anchor.nextSibling || null);
          }
          seen.add(host);
        } catch (error) {
          continue;
        }
      }
      for (const host of allHosts) {
        if (!seen.has(host)) this.agentChipReadingRemove(host);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  refreshAgentChipsReadingViews() {
    try {
      if (!(this.agentChipsReadingViews instanceof Map)) return false;
      for (const [el, record] of Array.from(this.agentChipsReadingViews.entries())) {
        if (!el) { this.agentChipsReadingViews.delete(el); continue; }
        this.sweepAgentChipsReadingView(record);
      }
      return true;
    } catch (error) {
      return false;
    }
  }
}
