// --- Agent Card: modal, openers, and the "Open agent card" command ----------
// `BobLedgerToolsAgentCardMixin`, installed in `310-install-methods.js`.
// A click, Enter, or Space on a dispatch chip, or "Open agent card" with the
// caret on an agent-linked line, opens a view-only card for that run. The
// card reads the metadata cache plus one `vault.cachedRead` per open (for
// History) and changes nothing: no subprocess, no vault write, no polling.
// Its one action opens the agent note; Esc, `q`, and Ctrl+[ close it. The
// pure model and DOM live in `142n-agent-card-model.js`.

// BLT fragments load in stub test environments without Obsidian's Modal; the
// album Schema Card base falls back to a test-safe stand-in there.
const AgentCardModalBase = typeof albumSchemaCardModalBase === "function"
  ? albumSchemaCardModalBase()
  : class AgentCardModalFallback {
    constructor(app) { this.app = app; }
    open() { if (typeof this.onOpen === "function") this.onOpen(); }
    close() { if (typeof this.onClose === "function") this.onClose(); }
  };

// True for a key with no modifier other than Shift.
function agentCardPlainKey(event, key) {
  try {
    if (!event || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
    return String(event.key || "").toLowerCase() === key;
  } catch (error) {
    return false;
  }
}

class AgentCardModal extends AgentCardModalBase {
  constructor(app, options = {}) {
    super(app);
    this.agentCardPlugin = options.plugin || null;
    this.model = options.model || null;
    this.file = options.file || null;
    this.sourcePath = String(options.sourcePath || "");
    this.history = null;
    this.cardEl = null;
    this.closed = false;
  }

  agentCardDoc() {
    try {
      const root = this.contentEl || this.modalEl;
      if (root && root.ownerDocument) return root.ownerDocument;
    } catch (error) {}
    try {
      if (this.app && this.app.document) return this.app.document;
    } catch (error) {}
    return typeof document !== "undefined" ? document : null;
  }

  onOpen() {
    try {
      const modalEl = this.modalEl;
      if (modalEl) {
        if (typeof modalEl.addClass === "function") modalEl.addClass(AGENT_CARD_MODAL_CLASS);
        if (typeof modalEl.setAttribute === "function") {
          modalEl.setAttribute("role", "dialog");
          modalEl.setAttribute("aria-modal", "true");
          modalEl.setAttribute("aria-label", "Agent card · " + String(this.model && this.model.name || "agent"));
        }
      }
      const contentEl = this.contentEl;
      if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
      this.cardEl = buildAgentCardElement(this.agentCardDoc(), this.model);
      if (contentEl && this.cardEl && typeof contentEl.appendChild === "function") contentEl.appendChild(this.cardEl);
      if (this.history) this.setHistory(this.history);
      this.agentCardClickListener = (event) => this.agentCardOnClick(event);
      this.agentCardKeyListener = (event) => this.agentCardOnKeyDown(event);
      if (contentEl && typeof contentEl.addEventListener === "function") {
        contentEl.addEventListener("click", this.agentCardClickListener);
        contentEl.addEventListener("keydown", this.agentCardKeyListener);
      }
      try {
        if (typeof bobCardWireCloseKeys === "function") bobCardWireCloseKeys(this, { backOut: () => this.close() });
      } catch (error) {}
      this.agentCardFocus();
    } catch (error) {
      // A card that fails to paint still closes normally.
    }
  }

  // Focus the card itself so its single keys work at once.
  agentCardFocus() {
    try {
      const doc = this.agentCardDoc();
      const win = doc && doc.defaultView;
      const card = this.cardEl;
      if (!win || typeof win.setTimeout !== "function" || !card || typeof card.focus !== "function") return;
      win.setTimeout(() => {
        try { if (!this.closed) card.focus(); } catch (error) {}
      }, 0);
    } catch (error) {}
  }

  // Delegated clicks on the card's buttons. History is a native
  // `<details>`, so its summary toggles itself.
  agentCardOnClick(event) {
    try {
      const target = event && event.target;
      const button = target && typeof target.closest === "function"
        ? target.closest("[" + AGENT_CARD_ACTION_ATTR + "]")
        : target;
      const action = button && typeof button.getAttribute === "function"
        ? button.getAttribute(AGENT_CARD_ACTION_ATTR)
        : "";
      if (action === "open-note" || action === "close") {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        this.agentCardAction(action);
      }
    } catch (error) {}
  }

  agentCardOnKeyDown(event) {
    try {
      if (!event || event.defaultPrevented) return;
      let action = "";
      if (agentCardPlainKey(event, "o")) action = "open-note";
      else if (agentCardPlainKey(event, "h")) action = "history";
      if (!action) return;
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.agentCardAction(action);
    } catch (error) {}
  }

  agentCardAction(action) {
    try {
      if (this.closed) return false;
      if (action === "close") {
        this.close();
        return true;
      }
      if (action === "history") return this.agentCardToggleHistory();
      if (action === "open-note") return this.agentCardOpenNote();
      return false;
    } catch (error) {
      return false;
    }
  }

  agentCardHistoryEl() {
    try {
      const card = this.cardEl;
      return card && typeof card.querySelector === "function" ? card.querySelector("details.bob-agent-card-history") : null;
    } catch (error) {
      return null;
    }
  }

  agentCardToggleHistory() {
    try {
      const details = this.agentCardHistoryEl();
      if (!details) return false;
      const open = typeof details.hasAttribute === "function"
        ? details.hasAttribute("open")
        : details.getAttribute("open") !== null;
      if (open) details.removeAttribute("open");
      else details.setAttribute("open", "");
      return true;
    } catch (error) {
      return false;
    }
  }

  // Open the agent note itself (never an agent-authored link), then close.
  agentCardOpenNote() {
    try {
      const file = this.file;
      const workspace = this.app && this.app.workspace;
      if (!file || !workspace || typeof workspace.openLinkText !== "function") return false;
      const path = String(file.path || "");
      if (!path) return false;
      this.close();
      void Promise.resolve(workspace.openLinkText(path, this.sourcePath, false)).catch(() => {});
      return true;
    } catch (error) {
      return false;
    }
  }

  setHistory(history) {
    try {
      this.history = history || null;
      if (this.closed || !this.cardEl || typeof this.cardEl.querySelector !== "function") return false;
      const body = this.cardEl.querySelector("div.bob-agent-card-history-body");
      return paintAgentCardHistory(body, this.history, this.agentCardDoc());
    } catch (error) {
      return false;
    }
  }

  onClose() {
    this.closed = true;
    try { if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this); } catch (error) {}
    try {
      const contentEl = this.contentEl;
      if (contentEl && typeof contentEl.removeEventListener === "function") {
        contentEl.removeEventListener("click", this.agentCardClickListener);
        contentEl.removeEventListener("keydown", this.agentCardKeyListener);
      }
      if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
    } catch (error) {}
    this.cardEl = null;
    const plugin = this.agentCardPlugin;
    if (plugin && plugin.agentCardModal === this) plugin.agentCardModal = null;
  }
}

// Same vault path, ignoring case and a `.md` suffix.
function agentCardSameLinkPath(left, right) {
  const tidy = (value) => String(value || "").trim().replace(/\.md$/i, "").toLowerCase();
  return tidy(left) !== "" && tidy(left) === tidy(right);
}

class BobLedgerToolsAgentCardMixin {
  setupAgentCard() {
    try {
      if (typeof this.addCommand !== "function") return;
      this.addCommand({
        id: "open-agent-card",
        name: "Open agent card",
        editorCheckCallback: (checking, editor, view) => this.agentCardCommand(checking, editor, view),
      });
    } catch (error) {
      // The command is best-effort.
    }
  }

  // The agent link under the caret (else the line's first one) opens.
  agentCardCommand(checking, editor, view) {
    try {
      if (!editor || typeof editor.getCursor !== "function" || typeof editor.getLine !== "function") return false;
      const cursor = editor.getCursor();
      const lineText = String(editor.getLine(cursor && cursor.line) || "");
      const tokens = agentLinkTokens(lineText);
      if (!tokens.length) return false;
      if (checking) return true;
      const ch = Number(cursor && cursor.ch);
      const token = tokens.find((entry) => ch >= entry.start && ch <= entry.end) || tokens[0];
      const file = view && view.file;
      const sourcePath = file && typeof file.path === "string" ? file.path : "";
      this.openAgentCard({ pathPart: token.pathPart, stem: token.stem, sourcePath, lineText });
      return true;
    } catch (error) {
      return false;
    }
  }

  // One stable opener for every Live Preview chip widget.
  agentCardEditorOpener() {
    if (typeof this.agentCardEditorOpenFn !== "function") {
      this.agentCardEditorOpenFn = (view, dom) => this.openAgentCardFromEditorChip(view, dom);
    }
    return this.agentCardEditorOpenFn;
  }

  // The chip widget sits right after its link's `]]`, so its position names
  // the link; the line is read at click time, never from a stale build.
  openAgentCardFromEditorChip(view, dom) {
    try {
      if (!view || !view.state || typeof view.posAtDOM !== "function") return null;
      const pos = view.posAtDOM(dom);
      const line = view.state.doc.lineAt(pos);
      const offset = pos - line.from;
      const tokens = agentLinkTokens(line.text);
      if (!tokens.length) return null;
      const before = tokens.filter((entry) => entry.end <= offset);
      const token = tokens.find((entry) => entry.end === offset) || before[before.length - 1] || tokens[0];
      const info = editorInfoField ? view.state.field(editorInfoField) : null;
      const sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      return this.openAgentCard({ pathPart: token.pathPart, stem: token.stem, sourcePath, lineText: line.text });
    } catch (error) {
      return null;
    }
  }

  // Arm (or disarm) a Reading-view chip host on every sweep.
  agentCardArmReadingChip(host, model, target) {
    try {
      if (model && model.card) {
        return armAgentChipCard(host, () => this.openAgentCardFromReading(target));
      }
      return disarmAgentChipCard(host);
    } catch (error) {
      return false;
    }
  }

  openAgentCardFromReading(target) {
    try {
      const lineText = this.agentCardReadingLineText(target);
      return this.openAgentCard({
        pathPart: target && target.path,
        stem: target && target.stem,
        sourcePath: target && target.sourcePath,
        lineText,
      });
    } catch (error) {
      return null;
    }
  }

  // The raw task line behind a Reading-view chip: the section's source line
  // that links the note, else the owning list item's own visible text.
  agentCardReadingLineText(target) {
    try {
      const record = target && target.record;
      const ctx = record && record.ctx;
      const info = ctx && typeof ctx.getSectionInfo === "function" ? ctx.getSectionInfo(record.el) : null;
      if (info && typeof info.text === "string") {
        const lines = info.text.split(/\r?\n/).slice(Number(info.lineStart) || 0, (Number(info.lineEnd) || 0) + 1);
        for (const line of lines) {
          if (agentLinkTokens(line).some((token) => agentCardSameLinkPath(token.pathPart, target.path))) return line;
        }
      }
      return this.agentCardReadingItemText(target);
    } catch (error) {
      return "";
    }
  }

  agentCardReadingItemText(target) {
    try {
      const anchor = target && target.anchor;
      const root = target && target.record && target.record.el;
      const item = typeof this.agentChipReadingOwnerItem === "function"
        ? this.agentChipReadingOwnerItem(anchor, root)
        : null;
      if (!item) return "";
      let text = "";
      for (const node of Array.from(item.childNodes || [])) {
        if (!node) continue;
        if (node.nodeType === 3) {
          text += String(node.nodeValue || "");
          continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "UL" || tag === "OL") continue;
        const classes = String(typeof node.getAttribute === "function" ? node.getAttribute("class") || "" : "").split(/\s+/);
        if (classes.includes(AGENT_CHIP_CLASS)) continue;
        if (tag === "A" && typeof this.agentChipReadingLinkPath === "function" &&
          AGENT_LINK_PATH_RE.test(this.agentChipReadingLinkPath(node))) continue;
        text += String(node.textContent || "");
      }
      return text;
    } catch (error) {
      return "";
    }
  }

  // Open the card for one agent link. Reads the metadata cache now and the
  // note text once (History); writes nothing. Returns the modal.
  openAgentCard(request) {
    try {
      const pathPart = String(request && request.pathPart || "");
      const sourcePath = String(request && request.sourcePath || "");
      const metadataCache = this.app && this.app.metadataCache;
      let file = null;
      let facts = null;
      if (pathPart && metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
        file = metadataCache.getFirstLinkpathDest(pathPart, sourcePath) || null;
      }
      if (file && typeof metadataCache.getFileCache === "function") {
        const cache = metadataCache.getFileCache(file);
        facts = cache
          ? agentCardFactsFromFrontmatter(cache.frontmatter) || Object.freeze({ damaged: true })
          : Object.freeze({ unindexed: true });
      }
      const now = typeof this.agentChipsNow === "function" ? this.agentChipsNow() : new Date();
      const model = agentCardModel(facts, {
        stem: request && request.stem,
        lineText: request && request.lineText,
        now,
        hasNote: Boolean(file),
      });
      if (!model) return null;
      try {
        if (this.agentCardModal && typeof this.agentCardModal.close === "function") this.agentCardModal.close();
      } catch (error) {}
      const modal = new AgentCardModal(this.app, { plugin: this, model, file, sourcePath });
      this.agentCardModal = modal;
      modal.open();
      modal.historyRead = this.agentCardReadHistory(modal, file);
      return modal;
    } catch (error) {
      return null;
    }
  }

  // The one `cachedRead` per open; the card paints History when it lands.
  agentCardReadHistory(modal, file) {
    try {
      const vault = this.app && this.app.vault;
      if (!file || !vault || typeof vault.cachedRead !== "function") {
        modal.setHistory(agentCardHistory(null));
        return Promise.resolve(false);
      }
      return Promise.resolve(vault.cachedRead(file)).then(
        (text) => modal.setHistory(agentCardHistory(text)),
        () => modal.setHistory(agentCardHistory(null)),
      );
    } catch (error) {
      return Promise.resolve(false);
    }
  }

  teardownAgentCard() {
    try {
      if (this.agentCardModal && typeof this.agentCardModal.close === "function") this.agentCardModal.close();
    } catch (error) {}
    this.agentCardModal = null;
  }
}
