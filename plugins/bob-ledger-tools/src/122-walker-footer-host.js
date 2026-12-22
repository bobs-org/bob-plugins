// Walker-footer host (plan 202611/walker_footers.md, phase host): one
// ledger status-bar item follows the persisted bracket walk. `s`, `w`,
// `n`, and `b` each paint their panel; unset hides. When nav is absent
// or its `api.walkMode` namespace is older than v1, the router stays on
// the legacy path: today's review footer exactly as now. Never throws;
// every entry point falls back to hiding or legacy.
const WALKER_FOOTER_DOORBELL_EVENT = "bob-navigation-hotkeys:walk-mode";
const WALKER_FOOTER_REPEAT_HINT = "]] next";

function walkerFooterOverlayEnsureNode(host, className, doc) {
  try {
    if (!host || !doc || typeof doc.createElement !== "function") return null;
    let node = host.querySelector?.("." + className);
    if (!node) {
      node = doc.createElement("div");
      node.className = className;
      host.appendChild?.(node);
    }
    node.setAttribute?.("role", "status");
    node.setAttribute?.("aria-live", "polite");
    node.setAttribute?.("aria-atomic", "true");
    return node;
  } catch (_error) {
    return null;
  }
}

function walkerFooterOverlayIsCabinets(payload) {
  return Boolean(
    payload
    && typeof payload === "object"
    && payload.kind === "cabinets"
    && Array.isArray(payload.chips),
  );
}

function walkerFooterOverlayChipGlyph(state) {
  if (state === "open") return "▾";
  if (state === "closed") return "▸";
  return "";
}

function walkerFooterOverlayPaintCabinets(overlay, payload) {
  const doc = overlay?.ownerDocument;
  if (!doc || typeof doc.createElement !== "function") {
    if (overlay) overlay.textContent = payload && payload.text ? String(payload.text) : "";
    return false;
  }
  const append = (className, value, parent = overlay) => {
    // A whitespace-only text node between flex items never renders, but it
    // keeps the overlay's text readable ("1 Albums") when copied or probed.
    const kids = parent.childNodes || parent.children;
    if (kids?.length && typeof doc.createTextNode === "function") {
      parent.appendChild(doc.createTextNode(" "));
    }
    const node = doc.createElement("span");
    node.className = className;
    if (value !== null && value !== undefined && value !== "") node.textContent = value;
    parent.appendChild(node);
    return node;
  };
  try {
    overlay.textContent = "";
    overlay.removeAttribute?.("data-cabinets-preview");
    const text = payload.text != null ? String(payload.text) : "";
    overlay.setAttribute?.("aria-label", text);
    overlay.setAttribute?.("aria-live", "off");
    append("bob-walker-footer-overlay-label", payload.label || "▤ Cabinets");
    const lead = payload.lead && typeof payload.lead === "object" ? payload.lead : null;
    if (lead) {
      const leadNode = append(
        lead.muted === true
          ? "bob-walker-footer-overlay-lead is-muted"
          : "bob-walker-footer-overlay-lead",
        "",
      );
      if (lead.key) append("bob-walker-footer-overlay-key", String(lead.key), leadNode);
      if (lead.verb) append("bob-walker-footer-overlay-verb", String(lead.verb), leadNode);
      if (lead.noun) append("bob-walker-footer-overlay-lead-noun", String(lead.noun), leadNode);
    }
    const preview = Boolean(lead || (payload.chips || []).some((chip) => chip && chip.target));
    if (preview) overlay.setAttribute?.("data-cabinets-preview", "true");
    for (const chip of payload.chips || []) {
      if (!chip) continue;
      const role = chip.role === "properties" ? "properties" : "rung";
      const classes = ["bob-walker-footer-overlay-chip"];
      if (role === "properties") {
        classes.push("bob-walker-footer-overlay-properties");
        classes.push("bob-walker-footer-overlay-divider");
      }
      const node = append(classes.join(" "), "");
      const state = chip.state === "open" || chip.state === "closed" ? chip.state : "";
      const target = chip.target === "open" || chip.target === "close" ? chip.target : "";
      if (state) node.setAttribute?.("data-state", state);
      if (target) node.setAttribute?.("data-target", target);
      node.setAttribute?.("data-role", role);
      if (chip.key != null && chip.key !== "") {
        append("bob-walker-footer-overlay-key", String(chip.key), node);
      }
      if (chip.noun) append("bob-walker-footer-overlay-noun", String(chip.noun), node);
      const glyph = role === "properties" ? "" : walkerFooterOverlayChipGlyph(state);
      if (glyph) append("bob-walker-footer-overlay-state", glyph, node);
    }
    if (payload.cancel) append("bob-walker-footer-overlay-cancel", String(payload.cancel));
    append("bob-walker-footer-overlay-nudge", "");
    const live = append("bob-walker-footer-overlay-announce", payload.announce ? String(payload.announce) : "");
    live.setAttribute?.("aria-live", "polite");
    live.setAttribute?.("aria-atomic", "true");
    return true;
  } catch (_error) {
    overlay.textContent = payload && payload.text ? String(payload.text) : "";
    return false;
  }
}

function walkerFooterOverlayPaint(overlay, payload) {
  if (!overlay) return false;
  if (walkerFooterOverlayIsCabinets(payload)) return walkerFooterOverlayPaintCabinets(overlay, payload);
  const text = payload == null ? "" : String(payload);
  overlay.textContent = text;
  try {
    overlay.removeAttribute?.("data-cabinets-preview");
    overlay.setAttribute?.("aria-label", text);
    overlay.setAttribute?.("aria-live", "polite");
  } catch (_error) {}
  return false;
}

function walkerFooterOverlayPaintText(overlay, payload) {
  return walkerFooterOverlayPaint(overlay, payload);
}

function walkerFooterOverlayNudge(plugin, message) {
  const text = typeof message === "string" && message ? message : "";
  if (!text || !plugin) return false;
  try {
    const overlay = plugin.freshnessStatusEl?.querySelector?.(".bob-walker-footer-overlay")
      || plugin.walkerFooterOverlayFallback;
    const slot = overlay && overlay.querySelector
      ? overlay.querySelector(".bob-walker-footer-overlay-nudge")
      : null;
    if (!slot) return false;
    const current = slot.textContent || "";
    if (!current.includes(text)) slot.textContent = current ? `${current} · ${text}` : text;
    return true;
  } catch (_error) {
    return false;
  }
}

const WALKER_FOOTER_OVERLAY_SHED_CLASS = "bob-walker-footer-overlay-shed";
const WALKER_FOOTER_OVERLAY_EDGE_PX = 8;

// Fit a painted overlay to its room. Obsidian's status bar is fixed,
// right-anchored, and as wide as its content, so the overlay's width is
// capped at what the window leaves beside its status-bar siblings; uncapped,
// the bar runs off the window's left edge. A fallback strip already has its
// own width. When any noun would truncate, the esc hint sheds first; the
// nouns then ellipsize inside chips that keep their keycaps whole.
function walkerFooterOverlayFit(overlay, statusHost = null) {
  try {
    if (!overlay?.classList || typeof overlay.getBoundingClientRect !== "function") return false;
    overlay.classList.remove(WALKER_FOOTER_OVERLAY_SHED_CLASS);
    if (overlay.style) overlay.style.maxWidth = "";
    if (statusHost) {
      const bar = statusHost.closest?.(".status-bar") || statusHost.parentElement;
      const win = overlay.ownerDocument?.defaultView;
      const viewport = Number(win?.innerWidth) || 0;
      if (!bar || typeof bar.getBoundingClientRect !== "function" || viewport <= 0) return false;
      const others = bar.getBoundingClientRect().width - overlay.getBoundingClientRect().width;
      const room = Math.max(0, Math.floor(viewport - others - WALKER_FOOTER_OVERLAY_EDGE_PX));
      if (overlay.style) overlay.style.maxWidth = `${room}px`;
    }
    const nouns = Array.from(overlay.querySelectorAll?.(".bob-walker-footer-overlay-noun") || []);
    const cramped = overlay.scrollWidth > overlay.clientWidth + 0.5
      || nouns.some((noun) => noun.scrollWidth > noun.clientWidth + 0.5);
    if (cramped) overlay.classList.add(WALKER_FOOTER_OVERLAY_SHED_CLASS);
    return cramped;
  } catch (_error) {
    return false;
  }
}

function walkerFooterOverlayStatusBarVisible(el) {
  try {
    if (!el || el.isConnected === false) return false;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const getStyle = win && win.getComputedStyle;
    if (typeof getStyle === "function") {
      for (let node = el.parentElement; node; node = node.parentElement) {
        const style = getStyle.call(win, node);
        if (style && (style.display === "none" || style.visibility === "hidden")) {
          return false;
        }
        if (node.classList?.contains("status-bar")) break;
      }
    }
    const bar = el.closest?.(".status-bar");
    if (bar && typeof bar.getClientRects === "function" && bar.getClientRects().length === 0) {
      return false;
    }
    return true;
  } catch (_error) {
    return Boolean(el);
  }
}

function walkerFooterOverlayRender(plugin) {
  const stack = plugin && Array.isArray(plugin.walkerFooterOverlayStack)
    ? plugin.walkerFooterOverlayStack
    : [];
  const top = stack.length ? stack[stack.length - 1] : null;
  const el = plugin && plugin.freshnessStatusEl;
  const previousFallback = plugin && plugin.walkerFooterOverlayFallback;
  try { previousFallback?.remove?.(); } catch (_error) {}
  if (plugin) plugin.walkerFooterOverlayFallback = null;

  if (!top) {
    try {
      el?.classList?.remove("bob-walker-footer-overlay-active");
      const overlay = el?.querySelector?.(".bob-walker-footer-overlay");
      overlay?.remove?.();
    } catch (_error) {}
    return;
  }

  const visible = walkerFooterOverlayStatusBarVisible(el);
  if (visible) {
    try {
      el.classList?.remove("bob-freshness-hidden");
      el.classList?.add("bob-walker-footer-overlay-active");
      el.setAttribute?.("aria-hidden", "false");
      const overlay = walkerFooterOverlayEnsureNode(
        el,
        "bob-walker-footer-overlay",
        el.ownerDocument,
      );
      if (overlay && walkerFooterOverlayPaint(overlay, top.payload || top.text)) {
        walkerFooterOverlayFit(overlay, el);
      }
    } catch (_error) {}
    return;
  }

  const host = top.view && (top.view.contentEl || top.view.containerEl);
  const doc = host && host.ownerDocument;
  const fallback = walkerFooterOverlayEnsureNode(
    host,
    "bob-walker-footer-fallback",
    doc,
  );
  if (fallback) {
    fallback.classList?.add("bob-walker-footer-overlay");
    if (walkerFooterOverlayPaint(fallback, top.payload || top.text)) walkerFooterOverlayFit(fallback);
    plugin.walkerFooterOverlayFallback = fallback;
  }
}

function walkerFooterOverlayPush(plugin, payload, options = {}) {
  if (!plugin) return null;
  const cabinets = walkerFooterOverlayIsCabinets(payload);
  if (!cabinets && typeof payload !== "string") return null;
  if (!Array.isArray(plugin.walkerFooterOverlayStack)) {
    plugin.walkerFooterOverlayStack = [];
  }
  const token = {};
  plugin.walkerFooterOverlayStack.push({
    token,
    text: cabinets ? String(payload.text || "") : payload,
    payload: cabinets ? payload : null,
    view: options && options.view ? options.view : null,
  });
  const el = plugin.freshnessStatusEl;
  if (el) {
    try {
      el.setAttribute?.("aria-live", "polite");
      el.setAttribute?.("aria-atomic", "true");
      el._bobWalkerFooterOverlayOwner = plugin;
    } catch (_error) {}
  }
  walkerFooterOverlayRender(plugin);
  return token;
}

function walkerFooterOverlayPop(plugin, token) {
  const stack = plugin && plugin.walkerFooterOverlayStack;
  if (!Array.isArray(stack) || !stack.length) return false;
  const top = stack[stack.length - 1];
  if (token && top.token !== token) return false;
  stack.pop();
  walkerFooterOverlayRender(plugin);
  if (stack.length) return true;

  const el = plugin.freshnessStatusEl;
  if (el) {
    try { el.classList?.remove("bob-walker-footer-overlay-active"); } catch (_error) {}
    const deferred = el._bobWalkerFooterDeferredView;
    el._bobWalkerFooterDeferredView = null;
    if (deferred) {
      try {
        plugin.freshnessFooterLastView = deferred;
        plugin.freshnessFooterParts = freshnessFooterPaint(el, deferred);
      } catch (_error) {}
    }
  }
  try {
    plugin.freshnessFooterPaintKey = null;
    plugin.updateFreshnessStatusBar?.();
  } catch (_error) {}
  return true;
}

function walkerFooterOverlayClear(plugin) {
  if (!plugin) return;
  plugin.walkerFooterOverlayStack = [];
  walkerFooterOverlayRender(plugin);
  const el = plugin.freshnessStatusEl;
  if (el) {
    el._bobWalkerFooterDeferredView = null;
    try { el.classList?.remove("bob-walker-footer-overlay-active"); } catch (_error) {}
  }
}

// The s mark is on exactly when ]s has a row to land on. Keep pushing while s
// is selected so nav v6 can paint its attention as readable ink. This is a
// display projection over the existing memo and never changes task or walk
// state.
function walkerFooterReviewAttentionLabel(walk, commitments, tierLabel) {
  const due = Number.isInteger(walk) && walk > 0 ? walk : 0;
  const count = Number.isInteger(commitments) && commitments >= 0
    ? commitments
    : 0;
  const first = String(tierLabel || "");
  if (count === 1) {
    return `Review: ${due} due · 1 commitment — ${first} first`;
  }
  if (count > 1) {
    return `Review: ${due} due · ${count} commitments — ${first} first`;
  }
  return `Review: ${due} due · commitments done — ${first} first`;
}

function walkerFooterPushReviewAttention(plugin, route, memo) {
  try {
    const api = plugin && typeof plugin.dependencyNavApi === "function"
      ? plugin.dependencyNavApi()
      : null;
    const walkMode = api && api.walkMode;
    if (
      !walkMode ||
      Number(walkMode.version) < 3 ||
      typeof walkMode.setAttention !== "function"
    ) {
      return;
    }
    if (!route || route.legacy) {
      walkMode.setAttention("s", null);
      return;
    }
    let snapshot = memo;
    if (!snapshot || typeof snapshot !== "object") {
      // A missing memo must not drain here: freshness-status-bar paint
      // publishes through background slices and retries this push.
      snapshot = plugin.freshnessMemo;
    }
    if (!snapshot || snapshot.tasksAvailable === false) {
      walkMode.setAttention("s", null);
      return;
    }
    const read = freshnessFooterReadTiers(snapshot.counts || snapshot);
    const commitments = read.commitments;
    if (read.walk <= 0) {
      walkMode.setAttention("s", null);
      return;
    }
    const tier = FRESHNESS_FOOTER_TIERS.find((key) => read.tiers[key] > 0);
    if (!tier) {
      walkMode.setAttention("s", null);
      return;
    }
    const dueLabel = freshnessTierFooterLabel(tier);
    const clickHint = route.mode === "s" ? "" : "; click to show";
    walkMode.setAttention("s", {
      tier,
      label: `${walkerFooterReviewAttentionLabel(read.walk, commitments, dueLabel)}${clickHint}`,
    });
  } catch (_error) {
    // A stale or throwing nav listener never blocks footer painting.
  }
}

// Resolve which panel the host should paint. `legacy: true` means nav
// is missing or predates `api.walkMode` v1, so the caller paints the
// ungated review footer. Otherwise `mode` is the persisted family
// ("s", "t", "w", "n", "b", or null for unset).
function walkerFooterWalkMode(plugin) {
  try {
    const api =
      plugin && typeof plugin.dependencyNavApi === "function"
        ? plugin.dependencyNavApi()
        : null;
    const walkMode =
      api && api.walkMode && typeof api.walkMode === "object"
        ? api.walkMode
        : null;
    if (
      !walkMode ||
      !(Number(walkMode.version) >= 1) ||
      typeof walkMode.current !== "function"
    ) {
      return { legacy: true, mode: null };
    }
    let mode = null;
    try {
      mode = walkMode.current();
    } catch (error) {
      // An unreadable family is a missing provider, never "the mode is
      // s": fall back to today's ungated footer rather than hiding.
      return { legacy: true, mode: null };
    }
    if (mode !== "s" && mode !== "t" && mode !== "w" && mode !== "n" && mode !== "b" && mode !== "a") {
      mode = null;
    }
    return { legacy: false, mode };
  } catch (error) {
    return { legacy: true, mode: null };
  }
}

// Calm clear state for the gated `s` panel (A5): the queue is empty but
// the data is trustworthy, so the selected walk still paints instead of
// vanishing. `Review clear` describes the current eligible queue, not
// the week's commitments. The prioritized Alt+P preview folds into the
// hint slot when the cursor sits on a prioritized task row.
function walkerFooterClearView(memo, options = {}) {
  try {
    const navAvailable = options.navAvailable !== false;
    const preview = freshnessFooterOffwalkQuickRoll(options.quickRoll);
    const counts =
      memo && memo.counts && typeof memo.counts === "object"
        ? memo.counts
        : memo;
    const read = freshnessFooterReadTiers(counts);
    const upkeep = Number.isInteger(read.upkeep) && read.upkeep >= 0
      ? read.upkeep
      : 0;
    const meter = read.budget !== null
      ? upkeep + "/" + read.budget
      : String(upkeep);
    const meterText = "✓ " + meter + " today";
    const action = navAvailable ? "jump" : "review";
    const dueText = "Review clear";
    const hintText = preview ? preview.compact : "";
    const tooltipLines = [
      freshnessFooterJoin([dueText, hintText, meterText]),
    ];
    if (preview && preview.detail) {
      tooltipLines.push(preview.detail);
    }
    tooltipLines.push(
      action === "jump"
        ? "click for the next due task"
        : "click to open the review page",
    );
    return {
      visible: true,
      mode: "clear",
      walk: 0,
      commitments: 0,
      dueText,
      contextText: "",
      detailText: "",
      detailCompactText: "",
      hintText,
      groups: [],
      groupsText: "",
      meterText,
      tooltip: tooltipLines.filter(Boolean).join("\n"),
      ariaLabel: freshnessFooterJoin([dueText, hintText, meterText]),
      current: null,
      action,
      answer: null,
    };
  } catch (error) {
    return freshnessFooterHiddenView();
  }
}

// Gated `s` review view: today's review footer with `]] next` hints and
// the clear state in place of hide-on-empty. The caller passes the same
// options it would pass to `freshnessFooterView`.
function walkerFooterReviewView(memo, options = {}) {
  try {
    if (memo && typeof memo === "object" && memo.tasksAvailable === false) {
      return freshnessFooterHiddenView();
    }
    const fromMemo =
      memo && Array.isArray(memo.queue) ? memo.queue : null;
    const fromOptions =
      options && Array.isArray(options.queue) ? options.queue : null;
    const queue = fromMemo || fromOptions || [];
    if (queue.length === 0) {
      return walkerFooterClearView(memo, options);
    }
    const merged = {};
    if (options && typeof options === "object") {
      for (const key of Object.keys(options)) {
        merged[key] = options[key];
      }
    }
    merged.repeatHint = WALKER_FOOTER_REPEAT_HINT;
    const view = freshnessFooterView(memo, merged);
    if (view && view.visible === true) {
      return view;
    }
    if (memo && typeof memo === "object" && memo.tasksAvailable !== false) {
      return walkerFooterClearView(memo, options);
    }
    return freshnessFooterHiddenView();
  } catch (error) {
    return freshnessFooterHiddenView();
  }
}
