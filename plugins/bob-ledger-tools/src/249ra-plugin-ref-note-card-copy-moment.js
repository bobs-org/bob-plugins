// Copy Moment: parse a timestamp or matching YouTube URL, copy a markdown
// moment link, and dismiss with Esc / q / Ctrl+[ (q types in the input).
// Pure helpers plus a compact modal. Never writes the vault, never starts a
// Pomodoro, never mutates a task.

function refNoteCardCopyMomentModalBase() {
  if (typeof Modal === "function") return Modal;
  return class RefNoteCardCopyMomentModalFallback {
    constructor(app) {
      this.app = app || null;
    }
    open() {}
    close() {}
  };
}

function refNoteCardParseClockTimestamp(text) {
  try {
    const raw = String(text || "").trim();
    const parts = raw.split(":");
    if (parts.length !== 2 && parts.length !== 3) return 0;
    if (!parts.every((part) => /^\d+$/.test(part))) return 0;
    const nums = parts.map((part) => Number(part));
    if (nums.some((value) => !Number.isInteger(value) || value < 0)) return 0;
    let hours = 0;
    let minutes = 0;
    let seconds = 0;
    if (parts.length === 2) {
      minutes = nums[0];
      seconds = nums[1];
      if (seconds >= 60) return 0;
    } else {
      hours = nums[0];
      minutes = nums[1];
      seconds = nums[2];
      if (minutes >= 60 || seconds >= 60) return 0;
    }
    const total = hours * 3600 + minutes * 60 + seconds;
    return Number.isSafeInteger(total) && total > 0 ? total : 0;
  } catch (_) {
    return 0;
  }
}

function refNoteCardCopyMomentLooksLikeUrl(text) {
  const raw = String(text || "").trim().toLowerCase();
  if (!raw) return false;
  return /^https?:\/\//.test(raw) || raw.includes("youtu.be") || raw.includes("youtube.");
}

function refNoteCardCopyMomentYoutube(raw) {
  try {
    const text = String(raw || "").trim();
    if (!text || typeof refNoteCardYoutubeVideo !== "function") return null;
    const candidates = [text];
    if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) candidates.push(`https://${text}`);
    for (const candidate of candidates) {
      const video = refNoteCardYoutubeVideo(candidate);
      if (video && video.id) return video;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function refNoteCardParseCopyMoment(input, videoId) {
  try {
    const raw = String(input || "").trim();
    const id = String(videoId || "");
    if (!id || (typeof REF_NOTE_CARD_YOUTUBE_ID === "object" && !REF_NOTE_CARD_YOUTUBE_ID.test(id))) {
      return Object.freeze({ ok: false, error: "This note has no YouTube video" });
    }
    if (!raw) return Object.freeze({ ok: false, error: "Enter a timestamp" });
    if (refNoteCardCopyMomentLooksLikeUrl(raw)) {
      const video = refNoteCardCopyMomentYoutube(raw);
      if (!video) return Object.freeze({ ok: false, error: "Not a valid YouTube video URL" });
      if (video.id !== id) return Object.freeze({ ok: false, error: "That URL is a different video" });
      if (!(video.sharedAtSeconds > 0)) {
        return Object.freeze({ ok: false, error: "That URL has no timestamp" });
      }
      return Object.freeze({ ok: true, seconds: video.sharedAtSeconds });
    }
    const clock = refNoteCardParseClockTimestamp(raw);
    if (clock > 0) return Object.freeze({ ok: true, seconds: clock });
    if (/^\d+$/.test(raw)) {
      const seconds = Number(raw);
      if (Number.isInteger(seconds) && seconds > 0) return Object.freeze({ ok: true, seconds });
    }
    return Object.freeze({
      ok: false,
      error: "Use 1:23, 1:02:03, seconds, or a matching YouTube URL",
    });
  } catch (_) {
    return Object.freeze({ ok: false, error: "Use 1:23, 1:02:03, seconds, or a matching YouTube URL" });
  }
}

function refNoteCardMomentMarkdown(videoId, seconds) {
  try {
    const stamp = typeof refNoteCardFormatTimestamp === "function"
      ? refNoteCardFormatTimestamp(seconds)
      : "";
    const href = typeof refNoteCardWatchHref === "function"
      ? refNoteCardWatchHref(videoId, seconds)
      : "";
    if (!stamp || !href) return "";
    return `[${stamp}](${href})`;
  } catch (_) {
    return "";
  }
}

function refNoteCardCopyMomentShouldClose(event, panelEl) {
  try {
    const kind = typeof bobCardCloseKey === "function" ? bobCardCloseKey(event) : null;
    if (!kind) return false;
    if (kind === "q" && typeof bobCardTypesText === "function" && bobCardTypesText(event, panelEl)) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

function refNoteCardCopyMomentAppend(parent, tag, className, text, attrs) {
  if (!parent) return null;
  let node = null;
  try {
    if (typeof parent.createEl === "function") {
      node = parent.createEl(tag, {
        cls: className || "",
        text: text || "",
        attr: attrs || {},
      });
      return node;
    }
  } catch (_) {}
  try {
    const doc = parent.ownerDocument;
    if (!doc || typeof doc.createElement !== "function") return null;
    node = doc.createElement(tag);
    if (className) node.setAttribute("class", className);
    if (attrs && typeof attrs === "object") {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined) continue;
        node.setAttribute(key, String(value));
      }
    }
    if (text) {
      if (typeof doc.createTextNode === "function") node.appendChild(doc.createTextNode(String(text)));
      else node.textContent = String(text);
    }
    if (typeof parent.appendChild === "function") parent.appendChild(node);
    return node;
  } catch (_) {
    return null;
  }
}

class RefNoteCardCopyMomentModal extends refNoteCardCopyMomentModalBase() {
  constructor(app, options = {}) {
    super(app);
    this.plugin = options.plugin || null;
    this.videoId = String(options.videoId || "");
    this.sharedAtSeconds = Number(options.sharedAtSeconds);
    if (!Number.isInteger(this.sharedAtSeconds) || this.sharedAtSeconds < 0) this.sharedAtSeconds = 0;
    this.copyText = typeof options.copyText === "function"
      ? options.copyText
      : (typeof refNoteCardCopyText === "function" ? refNoteCardCopyText : null);
    this.inputEl = null;
    this.errorEl = null;
    this.escapeScopeRef = null;
    this.keyListener = (event) => this.handleCopyMomentKey(event);
  }

  ensureCopyMomentScope() {
    try {
      if (this.scope && typeof this.scope.register === "function") return;
      const handlers = [];
      this.scope = {
        register(_mod, _key, handler) {
          handlers.push(handler);
          return handler;
        },
        unregister() {},
        fn(event) {
          for (const handler of handlers) {
            try {
              if (handler(event) === false) return false;
            } catch (_) {}
          }
          return true;
        },
      };
    } catch (_) {}
  }

  onOpen() {
    const { contentEl } = this;
    try {
      if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
      else if (contentEl) while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
    } catch (_) {}
    try {
      this.modalEl?.addClass?.("bob-ref-copy-moment-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", "Copy moment");
      contentEl?.addClass?.("bob-ref-copy-moment-card");
    } catch (_) {}
    this.ensureCopyMomentScope();
    try {
      if (this.scope && typeof this.scope.register === "function") {
        this.escapeScopeRef = this.scope.register([], "Escape", (event) => {
          if (typeof bobCardConsume === "function") bobCardConsume(event);
          this.close();
          return false;
        });
        if (typeof bobCardWireCloseKeys === "function") {
          bobCardWireCloseKeys(this, { backOut: () => this.close() });
        }
      }
    } catch (_) {
      this.escapeScopeRef = null;
    }
    try { contentEl?.addEventListener?.("keydown", this.keyListener); } catch (_) {}
    this.paintCopyMoment();
    try {
      if (this.inputEl && typeof this.inputEl.focus === "function") this.inputEl.focus();
      if (this.inputEl && typeof this.inputEl.select === "function") this.inputEl.select();
    } catch (_) {}
  }

  onClose() {
    try {
      if (this.escapeScopeRef && this.scope && typeof this.scope.unregister === "function") {
        this.scope.unregister(this.escapeScopeRef);
      }
    } catch (_) {}
    this.escapeScopeRef = null;
    try {
      if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this);
    } catch (_) {}
    try { this.contentEl?.removeEventListener?.("keydown", this.keyListener); } catch (_) {}
  }

  paintCopyMoment() {
    const { contentEl } = this;
    if (!contentEl) return;
    refNoteCardCopyMomentAppend(contentEl, "div", "bob-ref-copy-moment-kicker", "Copy moment");
    refNoteCardCopyMomentAppend(
      contentEl, "div", "bob-ref-copy-moment-hint",
      "Timestamp (1:23, 1:02:03, or seconds) or a matching YouTube URL",
    );
    const prefill = this.sharedAtSeconds > 0 && typeof refNoteCardFormatTimestamp === "function"
      ? refNoteCardFormatTimestamp(this.sharedAtSeconds)
      : "";
    // bob-text: literal moment timestamp (clock, seconds, or matching YouTube URL)
    this.inputEl = refNoteCardCopyMomentAppend(contentEl, "input", "bob-ref-copy-moment-input", "", {
      type: "text",
      "aria-label": "Moment timestamp",
      placeholder: "1:23",
      autocomplete: "off",
      spellcheck: "false",
    });
    try {
      if (this.inputEl) this.inputEl.value = prefill;
    } catch (_) {}
    try {
      this.inputEl?.addEventListener?.("input", () => this.clearCopyMomentError());
      this.inputEl?.addEventListener?.("keydown", (event) => this.handleCopyMomentKey(event));
    } catch (_) {}
    this.errorEl = refNoteCardCopyMomentAppend(contentEl, "div", "bob-ref-copy-moment-error", "", {
      role: "status",
      "aria-live": "polite",
    });
    const actions = refNoteCardCopyMomentAppend(contentEl, "div", "bob-ref-copy-moment-actions");
    const copyButton = refNoteCardCopyMomentAppend(actions, "button", "mod-cta bob-ref-copy-moment-copy", "Copy");
    try {
      copyButton?.setAttribute?.("type", "button");
      copyButton?.addEventListener?.("click", () => { void this.copyMoment(); });
    } catch (_) {}
    refNoteCardCopyMomentAppend(contentEl, "div", "bob-ref-copy-moment-footer", "↵ copy · esc close");
  }

  clearCopyMomentError() {
    try {
      if (this.errorEl) this.errorEl.textContent = "";
    } catch (_) {}
  }

  showCopyMomentError(message) {
    try {
      if (this.errorEl) this.errorEl.textContent = String(message || "");
    } catch (_) {}
  }

  handleCopyMomentKey(event) {
    try {
      if (!event || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") {
        if (typeof bobCardConsume === "function") bobCardConsume(event);
        void this.copyMoment();
        return;
      }
      const panel = this.modalEl || this.containerEl || this.contentEl || null;
      if (!refNoteCardCopyMomentShouldClose(event, panel)) return;
      if (typeof bobCardConsume === "function") bobCardConsume(event);
      this.close();
    } catch (_) {}
  }

  async copyMoment() {
    const parsed = refNoteCardParseCopyMoment(this.inputEl && this.inputEl.value, this.videoId);
    if (!parsed.ok) {
      this.showCopyMomentError(parsed.error);
      return;
    }
    const markdown = refNoteCardMomentMarkdown(this.videoId, parsed.seconds);
    if (!markdown) {
      this.showCopyMomentError("The moment link could not be built");
      return;
    }
    let copied = false;
    try {
      copied = this.copyText ? await this.copyText(markdown) : false;
    } catch (_) {
      copied = false;
    }
    if (!copied) {
      this.showCopyMomentError("The moment link could not be copied");
      return;
    }
    try {
      if (typeof Notice !== "undefined") new Notice("Copied moment link");
    } catch (_) {}
    this.close();
  }
}
