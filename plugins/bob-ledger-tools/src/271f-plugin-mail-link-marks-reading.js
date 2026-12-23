// --- Mail link marks: Reading view sweeps ----------------------------------
class BobLedgerToolsMailLinkMarksReadingMixin {
  setupMailLinkMarksReading() {
    try {
      if (!(this.mailLinkMarksReadingViews instanceof Map)) this.mailLinkMarksReadingViews = new Map();
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.renderMailLinkMarksIn(el, ctx), 62);
      }
    } catch (error) {
      // Reading-view setup is best-effort.
    }
  }

  renderMailLinkMarksIn(el, ctx) {
    try {
      const sourcePath = ctx && typeof ctx.sourcePath === "string" ? ctx.sourcePath : "";
      if (!el || !sourcePath) return;
      if (!(this.mailLinkMarksReadingViews instanceof Map)) this.mailLinkMarksReadingViews = new Map();
      const record = { el, sourcePath, ctx };
      this.mailLinkMarksReadingViews.set(el, record);
      this.sweepMailLinkMarksReadingView(record);
      if (ctx && typeof ctx.addChild === "function") {
        let child = null;
        try {
          if (typeof MarkdownRenderChild === "function") {
            child = new MarkdownRenderChild(el);
            child.onunload = () => this.mailLinkMarksReadingViews && this.mailLinkMarksReadingViews.delete(el);
          }
        } catch (error) {
          child = null;
        }
        if (!child) child = { unload: () => this.mailLinkMarksReadingViews && this.mailLinkMarksReadingViews.delete(el) };
        try { ctx.addChild(child); } catch (error) { /* Optional cleanup hook. */ }
      }
    } catch (error) {
      // A Reading-view badge failure never affects Markdown rendering.
    }
  }

  removeMailReplyBadgeHost(host) {
    try {
      if (host && host.parentNode && typeof host.parentNode.removeChild === "function") {
        host.parentNode.removeChild(host);
      }
    } catch (error) {
      // A stale host is harmless.
    }
  }

  // Nodes under `li` that belong to that row and not to a nested one.
  mailLinkMarkReadingOwned(li, selector) {
    try {
      const found = li && typeof li.querySelectorAll === "function"
        ? li.querySelectorAll(selector)
        : [];
      const owned = [];
      for (const node of found || []) {
        let owner = node.parentNode || null;
        let guard = 0;
        while (owner && guard++ < 40 && String(owner.tagName || "").toUpperCase() !== "LI") {
          owner = owner.parentNode || null;
        }
        if (owner === li) owned.push(node);
      }
      return owned;
    } catch (error) {
      return [];
    }
  }

  // The rendered link of a row wire, skipping struck and unrelated links.
  mailLinkMarkReadingAnchor(li, wire, sourcePath) {
    try {
      const struck = (node) => {
        let owner = node.parentNode || null;
        while (owner && owner !== li) {
          if (/^(?:DEL|S)$/.test(String(owner.tagName || "").toUpperCase())) return true;
          owner = owner.parentNode || null;
        }
        return false;
      };
      for (const anchor of this.mailLinkMarkReadingOwned(li, "a.internal-link")) {
        const href = String(anchor.getAttribute("data-href") || anchor.getAttribute("href") || "")
          .split(/[#^]/)[0].trim();
        if (!href || struck(anchor)) continue;
        const mail = this.gmailTaskResolveMail(href, sourcePath);
        if (mail && mail.path === wire.path) return anchor;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  // Where a mark at the end of the row's own text goes: before the first
  // nested list, and inside the last paragraph when the list is loose.
  mailLinkMarkReadingRowEnd(li) {
    let last = null;
    for (const child of Array.from(li.childNodes || li.children || [])) {
      const tag = String(child.tagName || "").toUpperCase();
      if (tag === "UL" || tag === "OL") {
        return last ? { parent: last, before: null } : { parent: li, before: child };
      }
      if (tag === "P") last = child;
      else if (tag) last = null;
    }
    return last ? { parent: last, before: null } : { parent: li, before: null };
  }

  // Moves the badge only when row content separates it from its place, so
  // two sweeps never trade places with another mark at the same spot.
  mailLinkMarkReadingPlace(host, parent, before) {
    if (host.parentNode === parent) {
      let next = host.nextSibling;
      while (next && next !== before && /(?:^|\s)bob-/.test(String(next.className || ""))) {
        next = next.nextSibling;
      }
      if ((next || null) === (before || null)) return;
    }
    parent.insertBefore(host, before);
  }

  sweepMailLinkMarksReadingView(record) {
    try {
      const root = record && record.el;
      const sourcePath = String(record && record.sourcePath || "");
      if (!root || !sourcePath) return false;
      const doc = root.ownerDocument || (typeof document !== "undefined" ? document : null);
      if (!doc) return false;
      const allHosts = typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll("." + MAIL_REPLY_BADGE_CLASS))
        : [];
      const allArchiveHosts = typeof root.querySelectorAll === "function"
        ? Array.from(root.querySelectorAll(".bob-mail-archive-chip-group"))
        : [];
      if (!this.mailLinkMarksEnabled) {
        for (const host of allHosts) this.removeMailReplyBadgeHost(host);
        for (const host of allArchiveHosts) this.removeMailReplyBadgeHost(host);
        return true;
      }
      let today = null;
      try { today = this.dateMarksToday(); } catch (error) { today = null; }
      const now = new Date();
      const items = typeof root.querySelectorAll === "function" ? Array.from(root.querySelectorAll("li.task-list-item")) : [];
      const seen = new Set();
      const seenArchive = new Set();
      for (const li of items) {
        try {
          for (const host of this.mailLinkMarkReadingOwned(li, ".bob-mail-archive-chip-group")) {
            this.removeMailReplyBadgeHost(host);
          }
          const info = record.ctx && typeof record.ctx.getSectionInfo === "function"
            ? record.ctx.getSectionInfo(li) || record.ctx.getSectionInfo(root)
            : null;
          // `info.text` is the whole note, so the row's own line comes from
          // its `data-line`, never from the top of that text.
          const lines = info && typeof info.text === "string" ? info.text.split(/\r?\n/) : [];
          const row = this.taskReqReadingSectionLine(li, info, lines);
          if (!row) continue;
          const reply = this.mailReplyBadgeForRow(row.sourceLine, lines, row.lineIndex, sourcePath, today, now);
          if (reply) {
            const host = this.mailLinkMarkReadingOwned(li, "." + MAIL_REPLY_BADGE_CLASS)[0] ||
              buildMailReplyBadgeElement(doc, reply.model);
            if (host) {
              if (host.getAttribute("aria-label") !== reply.model.tooltip) {
                host.setAttribute("aria-label", reply.model.tooltip);
              }
              if (host.textContent !== reply.model.text) host.textContent = reply.model.text;
              let after = reply.wire.source === "line"
                ? this.mailLinkMarkReadingAnchor(li, reply.wire, sourcePath)
                : null;
              if (after && typeof taskLinkAgentMarkReadingIsHost === "function" &&
                  taskLinkAgentMarkReadingIsHost(after.nextSibling)) {
                after = after.nextSibling;
              }
              if (after && taskTodoHasClass(after.nextSibling, TASK_TODO_PILL_CLASS)) {
                after = after.nextSibling;
              }
              if (!after) {
                const end = this.mailLinkMarkReadingRowEnd(li);
                this.mailLinkMarkReadingPlace(host, end.parent, end.before);
              } else if (after.nextSibling !== host) {
                after.parentNode.insertBefore(host, after.nextSibling || null);
              }
              seen.add(host);
            }
          }
          const archiveModels = this.mailArchiveReceiptModelsForTask(lines, row.lineIndex, sourcePath, today);
          const group = archiveModels.length > 0
            ? buildMailArchiveChipGroupElement(doc, archiveModels)
            : null;
          if (group) {
            const end = this.mailLinkMarkReadingRowEnd(li);
            end.parent.insertBefore(group, end.before);
            seenArchive.add(group);
          }
        } catch (error) {
          continue;
        }
      }
      for (const host of allHosts) {
        if (!seen.has(host)) this.removeMailReplyBadgeHost(host);
      }
      for (const host of allArchiveHosts) {
        if (!seenArchive.has(host)) this.removeMailReplyBadgeHost(host);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  refreshMailLinkMarksReadingViews() {
    try {
      if (!(this.mailLinkMarksReadingViews instanceof Map)) return false;
      for (const [el, record] of Array.from(this.mailLinkMarksReadingViews.entries())) {
        if (!el) { this.mailLinkMarksReadingViews.delete(el); continue; }
        this.sweepMailLinkMarksReadingView(record);
      }
      return true;
    } catch (error) {
      return false;
    }
  }
}
