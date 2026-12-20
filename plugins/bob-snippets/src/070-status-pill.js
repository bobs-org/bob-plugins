function snippetsPillSetText(node, value) {
  if (!node) return;
  const text = value == null ? "" : String(value);
  if (typeof node.setText === "function") {
    node.setText(text);
  } else {
    node.textContent = text;
  }
}

function snippetsPillSetAttr(node, name, value) {
  if (!node || !name) return;
  if (typeof node.setAttribute === "function") {
    node.setAttribute(name, value);
  } else {
    node[name] = value;
  }
}

function snippetsPillToggleClass(node, className, active) {
  if (!node) return;
  if (active) {
    if (typeof node.addClass === "function") {
      node.addClass(className);
    } else if (node.classList && typeof node.classList.add === "function") {
      node.classList.add(className);
    } else if (typeof node.className === "string" && !node.className.split(/\s+/).includes(className)) {
      node.className = (node.className + " " + className).trim();
    }
    return;
  }
  if (typeof node.removeClass === "function") {
    node.removeClass(className);
  } else if (node.classList && typeof node.classList.remove === "function") {
    node.classList.remove(className);
  } else if (typeof node.className === "string") {
    node.className = node.className
      .split(/\s+/)
      .filter((part) => part && part !== className)
      .join(" ");
  }
}

function snippetsPillCreateChild(parent, tag, className, doc) {
  if (!parent) return null;
  if (tag === "span" && typeof parent.createSpan === "function") {
    return parent.createSpan({ cls: className });
  }
  if (typeof parent.createEl === "function") {
    return parent.createEl(tag, { cls: className });
  }
  const ownerDoc = doc || (parent && parent.ownerDocument) || (typeof document !== "undefined" ? document : null);
  if (!ownerDoc || typeof ownerDoc.createElement !== "function") return null;
  const el = ownerDoc.createElement(tag);
  if (className) el.className = className;
  if (typeof parent.appendChild === "function") parent.appendChild(el);
  return el;
}

function snippetsPillClearChildren(node) {
  if (!node) return;
  if (typeof node.empty === "function") {
    node.empty();
    return;
  }
  while (node.firstChild && typeof node.removeChild === "function") {
    node.removeChild(node.firstChild);
  }
  if (Array.isArray(node.children)) {
    node.children.length = 0;
  }
  node.textContent = "";
}

function snippetsFormatPillModel(sessionState, meta = {}) {
  const session = sessionState && sessionState.session;
  const indicator = session ? snippetsFieldIndicator(session) : null;
  if (!indicator) {
    return {
      visible: false,
      paused: false,
      segments: [],
      text: "",
      announcement: "",
      paintKey: "idle",
      announcementKey: "",
    };
  }
  const vimState = meta && meta.vimState;
  const paused = vimState
    ? !snippetsIsVimInsertOnly(vimState) && (Boolean(sessionState.paused) || snippetsIsVimNormal(vimState))
    : Boolean(sessionState.paused);

  let segments;
  if (paused) {
    segments = [{
      current: indicator.current,
      total: indicator.total,
      trigger: "",
      pausedHint: "Esc clear",
    }];
  } else {
    const raw = snippetsSessionBreadcrumb(session);
    segments = raw.length > 0
      ? raw.map((seg) => ({
          current: seg.current,
          total: seg.total,
          trigger: seg.trigger || "",
          pausedHint: "",
        }))
      : [{
          current: indicator.current,
          total: indicator.total,
          trigger: "",
          pausedHint: "",
        }];
  }

  const segmentTexts = segments.map((seg) => {
    const base = seg.current + "/" + seg.total;
    if (seg.pausedHint) return base + " \u00b7 " + seg.pausedHint;
    if (seg.trigger) return base + " \u00b7 " + seg.trigger;
    return base;
  });
  const text = "\u21e5 " + segmentTexts.join(" \u203a ");
  const announcement = "Field " + indicator.current + " of " + indicator.total;
  const paintKey = (paused ? "paused:" : "active:") + text;
  const announcementKey = indicator.current + "/" + indicator.total + "/" + session.index + "/" + session.sessions.length;
  return {
    visible: true,
    paused,
    segments,
    text,
    announcement,
    paintKey,
    announcementKey,
  };
}

function snippetsCreateStatusPill(plugin, options = {}) {
  if (!plugin || typeof plugin.addStatusBarItem !== "function") {
    return {
      el: null,
      contentEl: null,
      liveEl: null,
      update() {},
      syncFromView() {},
      destroy() {},
    };
  }
  let el = null;
  try {
    el = plugin.addStatusBarItem();
  } catch (error) {
    el = null;
  }
  if (!el) {
    return {
      el: null,
      contentEl: null,
      liveEl: null,
      update() {},
      syncFromView() {},
      destroy() {},
    };
  }

  const doc = (el && el.ownerDocument) || (typeof document !== "undefined" ? document : null);
  snippetsPillToggleClass(el, "bob-snippets-status-pill", true);
  snippetsPillSetAttr(el, "role", "button");
  snippetsPillSetAttr(el, "tabindex", "0");
  snippetsPillSetAttr(el, "aria-label", "Active snippet session \u2014 click to exit");
  snippetsPillSetAttr(el, "title", "Click to exit snippet tabstop session");
  snippetsPillSetAttr(el, "data-state", "idle");
  if (!el.style) el.style = {};
  el.style.display = "none";

  const glyphEl = snippetsPillCreateChild(el, "span", "bob-snippets-pill-glyph", doc);
  snippetsPillSetAttr(glyphEl, "aria-hidden", "true");
  snippetsPillSetText(glyphEl, "\u21e5");
  if (doc && typeof doc.createTextNode === "function" && typeof el.appendChild === "function") {
    el.appendChild(doc.createTextNode(" "));
  }
  const contentEl = snippetsPillCreateChild(el, "span", "bob-snippets-pill-content", doc);
  const liveEl = snippetsPillCreateChild(el, "span", "bob-snippets-pill-live bob-snippets-sr-only", doc);
  snippetsPillSetAttr(liveEl, "aria-live", "polite");
  snippetsPillSetAttr(liveEl, "aria-atomic", "true");

  let currentView = null;
  let hintTimer = null;
  let lastPaintKey = "idle";
  let lastAnnouncementKey = "";

  const triggerClear = () => {
    if (hintTimer != null) {
      syncFromView(currentView);
      return;
    }
    if (typeof options.onClear === "function") {
      try {
        options.onClear(currentView);
      } catch (error) {
        // Click teardown is best-effort.
      }
    }
  };

  const onMousedown = (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
  };
  const onClick = (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    triggerClear();
  };
  const onKeydown = (event) => {
    if (!event) return;
    if (event.key === "Enter" || event.key === " ") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      triggerClear();
    }
  };

  if (typeof el.addEventListener === "function") {
    el.addEventListener("mousedown", onMousedown);
    el.addEventListener("click", onClick);
    el.addEventListener("keydown", onKeydown);
  }

  function renderContent(segments) {
    snippetsPillClearChildren(contentEl);
    for (let i = 0; i < segments.length; i += 1) {
      if (i > 0) {
        const crumbSep = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-crumb-sep", doc);
        snippetsPillSetText(crumbSep, " \u203a ");
      }
      const seg = segments[i];
      const countEl = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-count", doc);
      snippetsPillSetText(countEl, seg.current + "/" + seg.total);
      if (seg.pausedHint) {
        const sep = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-sep", doc);
        snippetsPillSetText(sep, " \u00b7 ");
        const hintEl = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-hint", doc);
        snippetsPillSetText(hintEl, seg.pausedHint);
      } else if (seg.trigger) {
        const sep = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-sep", doc);
        snippetsPillSetText(sep, " \u00b7 ");
        const triggerEl = snippetsPillCreateChild(contentEl, "span", "bob-snippets-pill-trigger", doc);
        snippetsPillSetText(triggerEl, seg.trigger);
      }
    }
  }

  function update(view, sessionState, meta = {}) {
    currentView = view || null;
    if (hintTimer != null) {
      clearTimeout(hintTimer);
      hintTimer = null;
      snippetsPillSetAttr(el, "aria-label", "Active snippet session \u2014 click to exit");
      snippetsPillSetAttr(el, "title", "Click to exit snippet tabstop session");
    }
    if (meta.hint && plugin.settings?.showTabstopHints !== false) {
      snippetsPillClearChildren(contentEl);
      snippetsPillSetText(contentEl, meta.hint);
      snippetsPillSetText(liveEl, meta.hint);
      snippetsPillSetAttr(el, "aria-label", meta.hint);
      snippetsPillSetAttr(el, "title", meta.hint);
      snippetsPillSetAttr(el, "data-state", "hint");
      snippetsPillToggleClass(el, "is-paused", false);
      el.style.display = "";
      lastPaintKey = "hint";
      lastAnnouncementKey = "";
      hintTimer = setTimeout(() => syncFromView(view), 3500);
      hintTimer.unref?.();
      return;
    }
    const model = snippetsFormatPillModel(plugin.settings?.showTabstopHints === false ? null : sessionState, meta);
    if (!model.visible) {
      if (lastPaintKey !== "idle") {
        el.style.display = "none";
        snippetsPillToggleClass(el, "is-paused", false);
        snippetsPillSetAttr(el, "data-state", "idle");
        snippetsPillClearChildren(contentEl);
        snippetsPillSetText(liveEl, "");
        lastPaintKey = "idle";
        lastAnnouncementKey = "";
      }
      return;
    }

    if (model.paintKey !== lastPaintKey) {
      renderContent(model.segments);
      el.style.display = "";
      snippetsPillToggleClass(el, "is-paused", model.paused);
      snippetsPillSetAttr(el, "data-state", model.paused ? "paused" : "active");
      lastPaintKey = model.paintKey;
    }

    if (model.announcementKey !== lastAnnouncementKey) {
      snippetsPillSetText(liveEl, model.announcement);
      lastAnnouncementKey = model.announcementKey;
    }
  }

  function syncFromView(view, sessionState, meta = {}) {
    let resolvedState = sessionState;
    if (resolvedState === undefined && view && view.state && options.sessionField) {
      resolvedState = view.state.field(options.sessionField, false);
    }
    update(view, resolvedState || null, meta);
  }

  function destroy() {
    if (hintTimer != null) clearTimeout(hintTimer);
    if (typeof el.removeEventListener === "function") {
      el.removeEventListener("mousedown", onMousedown);
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKeydown);
    }
    if (typeof el.remove === "function") {
      el.remove();
    }
    currentView = null;
    lastPaintKey = "idle";
    lastAnnouncementKey = "";
  }

  return {
    el,
    glyphEl,
    contentEl,
    liveEl,
    update,
    syncFromView,
    destroy,
  };
}
