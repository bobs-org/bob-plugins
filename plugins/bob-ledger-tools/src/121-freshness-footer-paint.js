function freshnessFooterSetText(node, text) {
  if (!node) {
    return;
  }
  const value = text == null ? "" : String(text);
  try {
    if (typeof node.setText === "function") {
      node.setText(value);
    } else if ("textContent" in node) {
      node.textContent = value;
    }
  } catch (error) {
    // Cosmetic.
  }
}

function freshnessFooterSetAttr(node, name, value) {
  if (!node) {
    return;
  }
  try {
    if (typeof node.setAttribute === "function") {
      node.setAttribute(name, value);
    } else if (name === "title") {
      node.title = value;
    }
  } catch (error) {
    // Cosmetic.
  }
}

function freshnessFooterRemoveAttr(node, name) {
  if (!node || !name) {
    return;
  }
  try {
    if (typeof node.removeAttribute === "function") {
      node.removeAttribute(name);
    }
  } catch (error) {
    // Cosmetic.
  }
}

function freshnessFooterToggleClass(node, name, on) {
  if (!node || !name) {
    return;
  }
  try {
    if (node.classList && typeof node.classList.add === "function") {
      if (on) {
        node.classList.add(name);
      } else if (typeof node.classList.remove === "function") {
        node.classList.remove(name);
      }
      return;
    }
    if (typeof node.addClass === "function" && on) {
      node.addClass(name);
      return;
    }
    if (typeof node.removeClass === "function" && !on) {
      node.removeClass(name);
    }
  } catch (error) {
    // Cosmetic.
  }
}

function freshnessFooterCreateChild(parent, tag, className) {
  if (!parent) {
    return null;
  }
  try {
    if (typeof parent.createEl === "function") {
      return parent.createEl(tag, { cls: className });
    }
  } catch (error) {
    // Fall through to DOM.
  }
  try {
    const doc =
      parent.ownerDocument ||
      (typeof document !== "undefined" ? document : null);
    if (doc && typeof doc.createElement === "function") {
      const node = doc.createElement(tag);
      if (className) {
        node.className = className;
      }
      if (typeof parent.appendChild === "function") {
        parent.appendChild(node);
      }
      return node;
    }
  } catch (error) {
    return null;
  }
  return null;
}

function freshnessFooterEnsureDom(el) {
  if (!el) {
    return null;
  }
  if (
    el._bobFreshnessParts &&
    el._bobFreshnessParts.button &&
    el._bobFreshnessParts.linkGroupPrev &&
    el._bobFreshnessParts.linkGroupNext
  ) {
    return el._bobFreshnessParts;
  }
  try {
    if (typeof el.empty === "function") {
      el.empty();
    } else if ("textContent" in el) {
      el.textContent = "";
    }
  } catch (error) {
    // Rebuild below.
  }
  const button = freshnessFooterCreateChild(el, "button", "bob-freshness-main");
  if (!button) {
    return null;
  }
  freshnessFooterSetAttr(button, "type", "button");
  const icon = freshnessFooterCreateChild(
    button,
    "span",
    "bob-freshness-icon",
  );
  freshnessFooterSetText(icon, "⟳");
  const due = freshnessFooterCreateChild(button, "span", "bob-freshness-due");
  const context = freshnessFooterCreateChild(
    el,
    "span",
    "bob-freshness-context",
  );
  const linkGroupPrev = freshnessFooterCreateChild(
    el,
    "button",
    "bob-freshness-link-arm bob-freshness-link-group bob-freshness-link-group-prev",
  );
  const linkPrev = freshnessFooterCreateChild(
    el,
    "button",
    "bob-freshness-link-arm bob-freshness-link-prev",
  );
  const linkSeparator = freshnessFooterCreateChild(
    el,
    "span",
    "bob-freshness-link-separator",
  );
  const linkNext = freshnessFooterCreateChild(
    el,
    "button",
    "bob-freshness-link-arm bob-freshness-link-next",
  );
  const linkGroupNext = freshnessFooterCreateChild(
    el,
    "button",
    "bob-freshness-link-arm bob-freshness-link-group bob-freshness-link-group-next",
  );
  const linkStatus = freshnessFooterCreateChild(
    el,
    "span",
    "bob-freshness-link-status",
  );
  freshnessFooterSetAttr(linkGroupPrev, "type", "button");
  freshnessFooterSetAttr(linkPrev, "type", "button");
  freshnessFooterSetAttr(linkNext, "type", "button");
  freshnessFooterSetAttr(linkGroupNext, "type", "button");
  freshnessFooterSetText(linkSeparator, "·");
  freshnessFooterSetOmitted(linkGroupPrev, true);
  freshnessFooterSetOmitted(linkPrev, true);
  freshnessFooterSetOmitted(linkSeparator, true);
  freshnessFooterSetOmitted(linkNext, true);
  freshnessFooterSetOmitted(linkGroupNext, true);
  freshnessFooterSetOmitted(linkStatus, true);
  const detail = freshnessFooterCreateChild(
    el,
    "span",
    "bob-freshness-detail",
  );
  const hint = freshnessFooterCreateChild(el, "span", "bob-freshness-hint");
  const groups = freshnessFooterCreateChild(
    el,
    "span",
    "bob-freshness-groups",
  );
  const meter = freshnessFooterCreateChild(el, "span", "bob-freshness-meter");
  const parts = {
    button,
    icon,
    due,
    context,
    linkGroupPrev,
    linkPrev,
    linkSeparator,
    linkNext,
    linkGroupNext,
    linkStatus,
    detail,
    hint,
    groups,
    meter,
  };
  el._bobFreshnessParts = parts;
  return parts;
}

function freshnessFooterSetOmitted(node, omitted) {
  freshnessFooterToggleClass(node, "bob-freshness-omit", omitted);
  if (omitted) {
    freshnessFooterSetAttr(node, "hidden", "hidden");
  } else if (node && typeof node.removeAttribute === "function") {
    try {
      node.removeAttribute("hidden");
    } catch (error) {
      // Cosmetic.
    }
  }
}

function freshnessFooterPaintGroups(container, groups) {
  if (!container) {
    return;
  }
  try {
    if (typeof container.empty === "function") {
      container.empty();
    } else if ("textContent" in container) {
      container.textContent = "";
    }
    const nodes = [];
    for (const group of Array.isArray(groups) ? groups : []) {
      const className = group && group.boundary
        ? "bob-freshness-group bob-freshness-group-boundary"
        : "bob-freshness-group";
      const token = freshnessFooterCreateChild(container, "span", className);
      if (!token) {
        continue;
      }
      freshnessFooterSetAttr(token, "data-review-tier", group && group.key);
      if (group && group.themeHue) {
        freshnessFooterSetAttr(token, "data-theme-hue", group.themeHue);
      } else {
        freshnessFooterRemoveAttr(token, "data-theme-hue");
      }
      freshnessFooterToggleClass(token, "is-over", Boolean(group && group.over === true));
      const label = freshnessFooterCreateChild(
        token,
        "span",
        "bob-freshness-group-label",
      );
      freshnessFooterSetText(label, group && group.label);
      const count = freshnessFooterCreateChild(
        token,
        "span",
        "bob-freshness-group-count",
      );
      freshnessFooterSetText(count, group && group.count);
      nodes.push(token);
    }
    const more = freshnessFooterCreateChild(
      container,
      "span",
      "bob-freshness-groups-more",
    );
    freshnessFooterSetText(more, "…");
    freshnessFooterSetAttr(more, "aria-hidden", "true");
    freshnessFooterSetOmitted(more, true);
    container._bobFreshnessGroupNodes = nodes;
    container._bobFreshnessGroupsMore = more;
  } catch (error) {
    // Cosmetic.
  }
}

function freshnessFooterPaintBankDue(parts, view) {
  if (!parts || !parts.due) {
    return;
  }
  const dueText = view && view.dueText ? String(view.dueText) : "";
  const scopeWord = view && view.scope === "waiting"
    ? "WAITING"
    : (view && view.scope === "all" ? "ALL" : "");
  let rest = dueText;
  if (scopeWord && dueText.startsWith(scopeWord)) {
    rest = dueText.slice(scopeWord.length);
  }
  try {
    if (typeof parts.due.empty === "function") {
      parts.due.empty();
    } else if ("textContent" in parts.due) {
      parts.due.textContent = "";
    }
  } catch (error) {
    // Rebuild below.
  }
  const scopeNode = freshnessFooterCreateChild(parts.due, "span", "bob-freshness-scope");
  freshnessFooterSetText(scopeNode, scopeWord);
  const restNode = freshnessFooterCreateChild(parts.due, "span", "bob-freshness-due-rest");
  freshnessFooterSetText(restNode, rest);
  try {
    parts.due.text = dueText;
  } catch (error) {
    // Fake DOM width probes read `.text`; live DOM uses the child spans.
  }
}

function freshnessFooterPaintBankDetail(parts, detailText, compactText, inflow) {
  if (!parts || !parts.detail) {
    return;
  }
  const full = detailText == null ? "" : String(detailText);
  const amount = compactText == null ? "" : String(compactText);
  let payee = "";
  if (amount && full.startsWith(amount)) {
    payee = full.slice(amount.length).replace(/^\s+/, "");
  } else if (full && full !== amount) {
    payee = full;
  }
  try {
    if (typeof parts.detail.empty === "function") {
      parts.detail.empty();
    } else if ("textContent" in parts.detail) {
      parts.detail.textContent = "";
    }
  } catch (error) {
    // Rebuild below.
  }
  const amountNode = freshnessFooterCreateChild(parts.detail, "span", "bob-freshness-amount");
  freshnessFooterSetText(amountNode, amount || (payee ? "" : full));
  freshnessFooterToggleClass(amountNode, "bob-freshness-inflow", Boolean(inflow));
  if (payee) {
    const payeeNode = freshnessFooterCreateChild(parts.detail, "span", "bob-freshness-payee");
    freshnessFooterSetText(payeeNode, amount ? ` ${payee}` : payee);
  }
  freshnessFooterToggleClass(parts.detail, "bob-freshness-inflow", false);
  try {
    parts.detail.text = full;
  } catch (error) {
    // Fake DOM width probes read `.text`; live DOM uses the child spans.
  }
}

function freshnessFooterPaintHint(node, view) {
  if (!node) {
    return;
  }
  try {
    const answer =
      view && typeof view === "object" && view.answer && typeof view.answer === "object"
        ? view.answer
        : null;
    const hasAnswer =
      answer !== null &&
      typeof answer.key === "string" &&
      Array.isArray(answer.segments);
    if (hasAnswer) {
      if (node._bobAnswerKey !== answer.key) {
        try {
          if (typeof node.empty === "function") {
            node.empty();
          } else if ("textContent" in node) {
            node.textContent = "";
          }
          const chip = freshnessFooterCreateChild(node, "span", "bob-freshness-answer");
          if (!chip) {
            throw new Error("no chip host");
          }
          freshnessFooterSetAttr(chip, "data-review-tier", answer.tier);
          freshnessFooterSetAttr(chip, "data-answer-kind", answer.kind);
          freshnessFooterSetAttr(chip, "title", answer.title || answer.text);
          const segments = answer.segments;
          // The key keycap and its trailing space live directly under the
          // chip, in creation order; every other segment lives inside one
          // action wrap. Spaces stay spans (the fake DOM has no bare text
          // nodes); the flex gap supplies the visible separation.
          let startIndex = 0;
          if (segments.length > 0 && segments[0] && segments[0].role === "key") {
            const keyNode = freshnessFooterCreateChild(
              chip,
              "kbd",
              "bob-freshness-answer-key",
            );
            if (!keyNode) {
              throw new Error("no key host");
            }
            freshnessFooterSetText(keyNode, segments[0].text);
            startIndex = 1;
            if (segments[1] && segments[1].role === "space") {
              const gap = freshnessFooterCreateChild(
                chip,
                "span",
                "bob-freshness-answer-space",
              );
              if (!gap) {
                throw new Error("no gap host");
              }
              freshnessFooterSetText(gap, segments[1].text);
              startIndex = 2;
            }
          }
          const actionWrap = freshnessFooterCreateChild(
            chip,
            "span",
            "bob-freshness-answer-action",
          );
          if (!actionWrap) {
            throw new Error("no action host");
          }
          for (let index = startIndex; index < segments.length; index += 1) {
            const entry = segments[index];
            if (!entry || typeof entry.text !== "string") {
              throw new Error("bad segment");
            }
            const child = freshnessFooterCreateChild(
              actionWrap,
              "span",
              "bob-freshness-answer-" + entry.role,
            );
            if (!child) {
              throw new Error("no segment host");
            }
            freshnessFooterSetText(child, entry.text);
          }
          freshnessFooterToggleClass(node, "bob-freshness-hint-answer", true);
          node._bobAnswerKey = answer.key;
        } catch (error) {
          try {
            if (typeof node.empty === "function") {
              node.empty();
            } else if ("textContent" in node) {
              node.textContent = "";
            }
          } catch (ignored) {
            // Fall through to plain text.
          }
          freshnessFooterToggleClass(node, "bob-freshness-hint-answer", false);
          try {
            node._bobAnswerKey = undefined;
          } catch (ignored) {
            // Best-effort.
          }
          freshnessFooterSetText(node, view ? view.hintText : "");
        }
      } else {
        freshnessFooterToggleClass(node, "bob-freshness-hint-answer", true);
      }
      return;
    }
    if (node._bobAnswerKey !== undefined && node._bobAnswerKey !== null) {
      try {
        if (typeof node.empty === "function") {
          node.empty();
        } else if ("textContent" in node) {
          node.textContent = "";
        }
      } catch (error) {
        // Best-effort.
      }
      freshnessFooterToggleClass(node, "bob-freshness-hint-answer", false);
      try {
        node._bobAnswerKey = undefined;
      } catch (error) {
        // Best-effort.
      }
    } else {
      freshnessFooterToggleClass(node, "bob-freshness-hint-answer", false);
    }
    freshnessFooterSetText(node, view ? view.hintText : "");
  } catch (error) {
    try {
      freshnessFooterSetText(node, view ? view.hintText : "");
    } catch (ignored) {
      // Cosmetic.
    }
  }
}

// Shed groups from the end, shorten stage detail, then hide detail,
// shortcut hint, and upkeep meter. Links sheds meter, hint, context,
// group-arm labels, group arms, then step arms; a boundary hint the group
// arm already said (view.boundaryHintText) returns once that arm is shed,
// if it fits. With an answer chip the meter sheds before the hint, so the
// chip outlasts it.
function freshnessFooterFit(el, parts, view) {
  const groupContainer = parts && parts.groups;
  const nodes = groupContainer && Array.isArray(groupContainer._bobFreshnessGroupNodes)
    ? groupContainer._bobFreshnessGroupNodes
    : [];
  const hasGroups = Boolean(view && view.groupsText);
  const fallbackGroup = nodes.length === 0 && hasGroups;
  const total = fallbackGroup ? 1 : nodes.length;
  let shown = hasGroups ? total : 0;
  let detail = Boolean(view && view.detailText);
  let detailText = detail ? String(view.detailText) : "";
  const compactDetail =
    view && typeof view.detailCompactText === "string"
      ? view.detailCompactText
      : detailText;
  let hint = Boolean(view && view.hintText);
  let meter = Boolean(view && view.meterText);
  const bankPanel = Boolean(view && view.panel === "bank");
  const linksPanel = Boolean(view && view.panel === "links");
  const showArms = Boolean(bankPanel && (view.linkPrev || view.linkNext));
  let arms = showArms;
  let context = Boolean(linksPanel && view.contextText);
  let groupArms = Boolean(linksPanel && (view.linkGroupPrev || view.linkGroupNext));
  const groupCanCompact = Boolean(
    groupArms && (
      (view.linkGroupPrev && view.linkGroupPrev.compactText &&
        view.linkGroupPrev.compactText !== view.linkGroupPrev.text) ||
      (view.linkGroupNext && view.linkGroupNext.compactText &&
        view.linkGroupNext.compactText !== view.linkGroupNext.text)
    ),
  );
  let groupCompact = false;
  let stepArms = Boolean(linksPanel && (view.linkPrev || view.linkNext));
  const shedHint = linksPanel && view.boundaryHintText ? String(view.boundaryHintText) : "";
  let hintSwap = false;
  const applyGroupArm = (button, arm) => {
    if (!button) {
      return;
    }
    freshnessFooterSetOmitted(button, !groupArms || !arm);
    if (arm) {
      freshnessFooterPaintGroupLabel(button, arm, groupCompact);
    }
  };
  const apply = () => {
    if (bankPanel) {
      freshnessFooterPaintBankDetail(
        parts,
        detailText,
        compactDetail,
        view && view.inflow,
      );
    } else {
      freshnessFooterSetText(parts.detail, detailText);
    }
    freshnessFooterSetOmitted(groupContainer, shown === 0);
    nodes.forEach((node, index) => {
      freshnessFooterSetOmitted(node, index >= shown);
    });
    freshnessFooterSetOmitted(
      groupContainer && groupContainer._bobFreshnessGroupsMore,
      !(shown > 0 && shown < total),
    );
    freshnessFooterSetOmitted(parts.detail, !detail);
    freshnessFooterSetOmitted(parts.hint, !hint);
    freshnessFooterSetOmitted(parts.meter, !meter);
    if (bankPanel) {
      freshnessFooterSetOmitted(parts.linkPrev, !arms || !view.linkPrev);
      freshnessFooterSetOmitted(parts.linkNext, !arms || !view.linkNext);
      freshnessFooterSetOmitted(
        parts.linkSeparator,
        !arms || !view.linkPrev || !view.linkNext,
      );
    }
    if (linksPanel) {
      if (shedHint) {
        freshnessFooterSetText(parts.hint, hintSwap ? shedHint : view.hintText);
      }
      freshnessFooterSetOmitted(parts.context, !context);
      applyGroupArm(parts.linkGroupPrev, view.linkGroupPrev);
      applyGroupArm(parts.linkGroupNext, view.linkGroupNext);
      freshnessFooterSetOmitted(parts.linkPrev, !stepArms || !view.linkPrev);
      freshnessFooterSetOmitted(parts.linkNext, !stepArms || !view.linkNext);
      freshnessFooterSetOmitted(
        parts.linkSeparator,
        !stepArms || !view.linkPrev || !view.linkNext,
      );
    }
  };
  const result = () => {
    const out = {
      groups: shown > 0,
      groupsShown: shown,
      detail,
      hint,
      meter,
    };
    if (bankPanel) {
      out.arms = arms;
    }
    if (linksPanel) {
      out.context = context;
      out.groupCompact = groupCompact;
      out.groupArms = groupArms;
      out.stepArms = stepArms;
    }
    return out;
  };
  apply();
  let width = 0;
  try {
    width = Number(el.clientWidth);
  } catch (error) {
    return result();
  }
  if (!Number.isFinite(width) || width <= 0) {
    return result();
  }
  const overflows = () => {
    try {
      return Number(el.scrollWidth) > Number(el.clientWidth) + 1;
    } catch (error) {
      return false;
    }
  };
  while (overflows() && shown > 0) {
    shown -= 1;
    apply();
  }
  if (overflows() && detail && detailText !== compactDetail) {
    detailText = compactDetail;
    apply();
  }
  if (overflows() && detail) {
    detail = false;
    apply();
  }
  if (overflows() && arms) {
    arms = false;
    apply();
  }
  const answerChip = Boolean(view && view.answer);
  if (answerChip) {
    if (overflows() && meter) {
      meter = false;
      apply();
    }
    if (overflows() && hint) {
      hint = false;
      apply();
    }
  } else if (linksPanel) {
    if (overflows() && meter) {
      meter = false;
      apply();
    }
    if (overflows() && hint) {
      hint = false;
      apply();
    }
    if (overflows() && context) {
      context = false;
      apply();
    }
    if (overflows() && groupArms && groupCanCompact && !groupCompact) {
      groupCompact = true;
      apply();
    }
    if (overflows() && groupArms) {
      groupArms = false;
      apply();
      if (shedHint) {
        hintSwap = true;
        hint = true;
        apply();
        if (overflows()) {
          hint = false;
          apply();
        }
      }
    }
    if (overflows() && stepArms) {
      stepArms = false;
      apply();
    }
  } else {
    if (overflows() && hint) {
      hint = false;
      apply();
    }
    if (overflows() && meter) {
      meter = false;
      apply();
    }
  }
  return result();
}

function freshnessFooterPaint(el, view) {
  if (!el) {
    return null;
  }
  const overlayOwner = el._bobWalkerFooterOverlayOwner;
  if (
    overlayOwner &&
    Array.isArray(overlayOwner.walkerFooterOverlayStack) &&
    overlayOwner.walkerFooterOverlayStack.length
  ) {
    el._bobWalkerFooterDeferredView = view;
    return overlayOwner.freshnessFooterParts || el._bobFreshnessParts || null;
  }
  const parts = freshnessFooterEnsureDom(el);
  if (!parts) {
    return null;
  }
  const visible = Boolean(view && view.visible);
  freshnessFooterToggleClass(el, "bob-freshness-hidden", !visible);
  freshnessFooterSetAttr(el, "aria-hidden", visible ? "false" : "true");
  const modes = [
    "bob-freshness-unavailable",
    "bob-freshness-new",
    "bob-freshness-due",
    "bob-freshness-clear",
    "bob-freshness-budget",
    "bob-freshness-lanes",
    "bob-freshness-links",
    "bob-freshness-bank",
    "bob-freshness-today",
    "bob-freshness-agents",
    "bob-freshness-hidden",
  ];
  const wanted = visible
    ? "bob-freshness-" + (view.mode || "due")
    : "bob-freshness-hidden";
  try {
    if (el.classList && typeof el.classList.add === "function") {
      for (const mode of modes) {
        if (mode === wanted || (mode === "bob-freshness-hidden" && !visible)) {
          el.classList.add(mode);
        } else if (typeof el.classList.remove === "function") {
          el.classList.remove(mode);
        }
      }
      el.classList.add("bob-freshness");
      if (!visible) {
        el.classList.add("bob-freshness-hidden");
      }
    }
  } catch (error) {
    // Classes are cosmetic.
  }
  // Visual phase (plan 202611/walker_footers.md): a text/shape cue for the
  // active family that CSS-only crossfade rules key on. Count-only repaints
  // keep the same value, so counts never animate — only a family switch
  // changes the attribute and restarts the fade.
  const walkerPanel = !visible
    ? "hidden"
    : view && view.panel === "lanes"
      ? "w"
      : view && view.panel === "links"
        ? "n"
        : view && view.panel === "bank"
          ? "b"
          : view && view.panel === "today"
            ? "t"
            : view && view.panel === "agents"
              ? "a"
              : "s";
  freshnessFooterSetAttr(el, "data-walker-panel", walkerPanel);
  if (visible && view && view.panel === "bank") {
    freshnessFooterSetAttr(el, "data-bank-hue", view.hue || "magenta");
    freshnessFooterSetAttr(el, "data-bank-scope", view.scope || "");
  } else {
    freshnessFooterRemoveAttr(el, "data-bank-hue");
    freshnessFooterRemoveAttr(el, "data-bank-scope");
  }
  freshnessFooterPaintTodayAttributes(el, parts, view);
  freshnessFooterPaintAgentAttributes(parts, view);
  if (parts.button) {
    try {
      parts.button.disabled = !visible;
      parts.button.tabIndex = visible ? 0 : -1;
    } catch (error) {
      // Focus management is best-effort.
    }
  }
  if (!visible) {
    freshnessFooterSetText(parts.icon, "⟳");
    freshnessFooterSetText(parts.due, "");
    freshnessFooterSetText(parts.context, "");
    freshnessFooterSetText(parts.detail, "");
    freshnessFooterPaintHint(parts.hint, view);
    freshnessFooterPaintGroups(parts.groups, []);
    freshnessFooterSetText(parts.meter, "");
    freshnessFooterPaintLinks(parts, null);
    freshnessFooterToggleClass(parts.detail, "bob-freshness-inflow", false);
    freshnessFooterToggleClass(parts.meter, "bob-freshness-meter-warn", false);
    freshnessFooterToggleClass(parts.meter, "bob-freshness-meter-ok", false);
    freshnessFooterRemoveAttr(parts.context, "data-review-tier");
    freshnessFooterRemoveAttr(parts.detail, "data-review-tier");
    freshnessFooterSetAttr(parts.button, "aria-label", "Walker footer hidden");
    freshnessFooterSetAttr(el, "title", "");
    return parts;
  }
  freshnessFooterSetText(parts.icon, view.glyph || "⟳");
  if (view.panel === "bank") {
    freshnessFooterPaintBankDue(parts, view);
  } else {
    freshnessFooterSetText(parts.due, view.dueText);
  }
  freshnessFooterSetText(parts.context, view.contextText);
  if (view.panel !== "bank") {
    freshnessFooterSetText(parts.detail, view.detailText);
  }
  freshnessFooterPaintHint(parts.hint, view);
  freshnessFooterPaintGroups(parts.groups, view.groups);
  freshnessFooterSetText(parts.meter, view.meterText);
  freshnessFooterPaintLinks(
    parts,
    view.panel === "links" || view.panel === "bank" ? view : null,
  );
  if (view.panel !== "bank") {
    freshnessFooterToggleClass(parts.detail, "bob-freshness-inflow", false);
  }
  freshnessFooterToggleClass(
    parts.meter,
    "bob-freshness-meter-warn",
    Boolean((view.panel === "bank" || view.panel === "today") && view.meterTone === "warn"),
  );
  freshnessFooterToggleClass(
    parts.meter,
    "bob-freshness-meter-ok",
    Boolean(view.panel === "bank" && view.meterTone === "ok"),
  );
  freshnessFooterSetOmitted(parts.context, !view.contextText);
  freshnessFooterSetOmitted(parts.detail, !view.detailText);
  freshnessFooterSetOmitted(parts.hint, !view.hintText);
  freshnessFooterSetOmitted(parts.meter, !view.meterText);
  const currentLane =
    view.panel === "lanes" &&
    view.current &&
    ["pending", "next", "ready"].includes(view.current.lane)
      ? view.current.lane
      : null;
  const currentTier =
    currentLane ||
    (view.panel === "agents" && view.current ? view.current.group : null) ||
    (view.current && FRESHNESS_FOOTER_TIERS.includes(view.current.tier)
      ? view.current.tier
      : null);
  freshnessFooterToggleClass(parts.context, "bob-freshness-tier", Boolean(currentTier));
  if (currentTier) {
    freshnessFooterSetAttr(
      parts.context,
      "data-review-tier",
      currentTier,
    );
  } else {
    freshnessFooterRemoveAttr(parts.context, "data-review-tier");
  }
  if (
    view.current &&
    ((view.current.stage && FRESHNESS_FOOTER_TIERS.includes(view.current.tier)) ||
      currentLane)
  ) {
    freshnessFooterSetAttr(
      parts.detail,
      "data-review-tier",
      currentLane || view.current.tier,
    );
  } else {
    freshnessFooterRemoveAttr(parts.detail, "data-review-tier");
  }
  freshnessFooterSetAttr(parts.button, "aria-label", view.ariaLabel || view.tooltip);
  freshnessFooterSetAttr(el, "title", view.tooltip);
  freshnessFooterSetAttr(parts.button, "title", view.tooltip);
  freshnessFooterFit(el, parts, view);
  return parts;
}

// Group arms paint the kit's skip mark (propertyCardGroupMark) before a
// prev label and after a next label, then any ↺, so the footer reads like
// the card's group row. Without a document the label paints alone.
function freshnessFooterPaintGroupLabel(button, arm, compact) {
  if (!button) {
    return;
  }
  freshnessFooterSetText(button, "");
  if (!arm) {
    return;
  }
  const label = compact && typeof arm.compactLabel === "string"
    ? arm.compactLabel
    : typeof arm.label === "string" ? arm.label : String(arm.text || "");
  let mark = null;
  try {
    const doc = button.ownerDocument || (typeof document !== "undefined" ? document : null);
    mark = doc && typeof propertyCardGroupMark === "function"
      ? propertyCardGroupMark(doc, arm.direction)
      : null;
  } catch (error) {
    mark = null;
  }
  const appendMark = () => {
    try {
      if (mark && typeof button.appendChild === "function") button.appendChild(mark);
    } catch (error) {
      // The label still reads without the mark.
    }
  };
  if (arm.direction === "prev") appendMark();
  freshnessFooterSetText(freshnessFooterCreateChild(button, "span", "bob-freshness-link-group-label"), label);
  if (arm.direction !== "prev") appendMark();
  if (arm.wrapText) {
    freshnessFooterSetText(freshnessFooterCreateChild(button, "span", "bob-freshness-link-group-wrap"), arm.wrapText);
  }
}

function freshnessFooterPaintArm(button, arm, options = {}) {
  const group = options.group === true;
  freshnessFooterSetOmitted(button, !arm);
  if (group) {
    freshnessFooterPaintGroupLabel(button, arm, false);
  } else {
    freshnessFooterSetText(button, arm ? arm.text : "");
  }
  freshnessFooterSetAttr(button, "title", arm ? arm.tooltip : "");
  const aria = arm
    ? (arm.ariaLabel ||
      `${arm.direction === "prev" ? "Open previous" : "Open next"}: ${arm.name}`)
    : "";
  freshnessFooterSetAttr(button, "aria-label", aria);
  freshnessFooterSetAttr(
    button,
    "data-walk-link-direction",
    arm ? arm.direction : "",
  );
  if (group) {
    freshnessFooterSetAttr(button, "data-walk-link-group", arm ? "true" : "");
  } else if (button) {
    freshnessFooterRemoveAttr(button, "data-walk-link-group");
  }
  freshnessFooterToggleClass(
    button,
    "bob-freshness-link-create",
    Boolean(arm && arm.createEligible),
  );
  freshnessFooterToggleClass(
    button,
    "bob-freshness-link-ghost",
    Boolean(arm && arm.ghost),
  );
  freshnessFooterToggleClass(
    button,
    "bob-freshness-link-unavailable",
    Boolean(arm && !arm.enabled),
  );
  const ghostFocus = Boolean(arm && arm.ghost);
  if (ghostFocus) {
    freshnessFooterSetAttr(button, "aria-disabled", "true");
  } else if (button) {
    freshnessFooterRemoveAttr(button, "aria-disabled");
  }
  try {
    if (button) {
      button.disabled = !arm || (arm.enabled !== true && !ghostFocus);
      button.tabIndex = arm && (arm.enabled === true || ghostFocus) ? 0 : -1;
    }
  } catch (error) {
    // Focus management is best-effort.
  }
}

function freshnessFooterPaintLinks(parts, view) {
  if (!parts) {
    return;
  }
  const active = Boolean(
    view && (view.panel === "links" || view.panel === "bank"),
  );
  const linksPanel = Boolean(view && view.panel === "links");
  const prev = active ? view.linkPrev : null;
  const next = active ? view.linkNext : null;
  const groupPrev = linksPanel ? view.linkGroupPrev : null;
  const groupNext = linksPanel ? view.linkGroupNext : null;
  const showSeparator = Boolean(prev && next);
  freshnessFooterPaintArm(parts.linkGroupPrev, groupPrev, { group: true });
  freshnessFooterPaintArm(parts.linkPrev, prev);
  freshnessFooterPaintArm(parts.linkNext, next);
  freshnessFooterPaintArm(parts.linkGroupNext, groupNext, { group: true });
  freshnessFooterSetOmitted(parts.linkSeparator, !showSeparator);
  freshnessFooterSetText(
    parts.linkStatus,
    active ? view.linkStatusText : "",
  );
  freshnessFooterSetOmitted(
    parts.linkStatus,
    !active || !view.linkStatusText,
  );
}
