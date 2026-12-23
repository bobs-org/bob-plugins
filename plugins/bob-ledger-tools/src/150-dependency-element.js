// Fill a `.bob-dep-chip-box` with a miniature block mark plus a CSS
// fallback glyph, or with the plain symbol when there is no mark.
// `renderFn(host, model, { decorative })` is `blockMarkRender` or null.
// Never throws.
function dependencyChipBoxFill(box, chip, renderFn, doc) {
  try {
    if (!box) return box;
    let documentNode = doc;
    if (!documentNode) {
      try {
        documentNode = box.ownerDocument || null;
      } catch (error) {
        documentNode = null;
      }
    }
    const symbol = String((chip && chip.symbol) || "○");
    let marked = null;
    try {
      if (chip && chip.blockMark && typeof renderFn === "function") {
        marked = renderFn(box, chip.blockMark, { decorative: true });
      }
    } catch (error) {
      marked = null;
    }
    if (marked) {
      try {
        const fallback = documentNode && typeof documentNode.createElement === "function"
          ? documentNode.createElement("span")
          : null;
        if (fallback && typeof fallback.setAttribute === "function") {
          fallback.setAttribute("class", "bob-dep-chip-fallback");
          if (documentNode && typeof documentNode.createTextNode === "function") {
            fallback.appendChild(documentNode.createTextNode(symbol));
          } else {
            fallback.textContent = symbol;
          }
          box.appendChild(fallback);
        }
      } catch (error) {
        // Fallback glyph is best-effort; the miniature already rendered.
      }
      return box;
    }
    try {
      if (documentNode && typeof documentNode.createTextNode === "function" && typeof box.appendChild === "function") {
        box.appendChild(documentNode.createTextNode(symbol));
      } else {
        box.textContent = symbol;
      }
    } catch (error) {
      try {
        box.textContent = symbol;
      } catch (inner) {
        // Best-effort only.
      }
    }
    return box;
  } catch (error) {
    return box;
  }
}

// Managed link-line chip labels (`⛓ depends on`, `🧱 blocks`, `🪢 linked
// from`) carry their identity emoji in `.bob-link-label-emoji`, so task
// anatomy marks can hide it once the row's slot glyph names the kind
// (docs/task-anatomy.md "One identity per row"). The label's text content
// is unchanged. Never throws.
const BOB_LINK_LABEL_EMOJI_RE = /^((?:⛓|🔗|🪢|🧱|🚧|🧩)️?[ \t]+)([\s\S]*)$/u;

function dependencyChipLabelFill(doc, label, text) {
  const value = String(text == null ? "" : text);
  try {
    if (!doc || !label) return label;
    const match = BOB_LINK_LABEL_EMOJI_RE.exec(value);
    if (!match) {
      label.appendChild(doc.createTextNode(value));
      return label;
    }
    const emoji = doc.createElement("span");
    emoji.setAttribute("class", "bob-link-label-emoji");
    emoji.appendChild(doc.createTextNode(match[1]));
    label.appendChild(emoji);
    label.appendChild(doc.createTextNode(match[2]));
    return label;
  } catch (error) {
    try {
      label.textContent = value;
    } catch (inner) {
      // Best-effort only.
    }
    return label;
  }
}

// Reading view gives a chip-decorated managed link row the same quiet
// label Live Preview draws, placed after the native list chrome. A task
// anatomy emoji wrapper left by an earlier post-processor is unwrapped so
// the caller's chrome blanking sees the raw emoji text. Idempotent; never
// throws.
function dependencyReadingInsertLabel(li, doc, text, className) {
  try {
    if (!li || !doc) return null;
    const children = Array.from(li.childNodes || []);
    for (const child of children) {
      try {
        if (!child || child.nodeType !== 1 || typeof child.getAttribute !== "function") continue;
        if (child.getAttribute("data-bob-anatomy-source-emoji") === "true") {
          while (child.firstChild) li.insertBefore(child.firstChild, child);
          li.removeChild(child);
          continue;
        }
        const classes = String(child.getAttribute("class") || "").split(/\s+/);
        if (classes.includes("bob-dep-label")) return child;
      } catch (error) {
        continue;
      }
    }
    const label = doc.createElement("span");
    label.setAttribute("class", className || "bob-dep-label");
    label.setAttribute("aria-hidden", "true");
    dependencyChipLabelFill(doc, label, text);
    let anchor = null;
    for (const child of Array.from(li.childNodes || [])) {
      if (!child || child.nodeType !== 1) {
        anchor = child;
        break;
      }
      const tag = String(child.tagName || child.nodeName || "").toUpperCase();
      const classes = typeof child.getAttribute === "function" ? String(child.getAttribute("class") || "") : "";
      if (tag === "INPUT" || /(?:^|\s)(?:list-bullet|list-collapse-indicator)(?:\s|$)/.test(classes)) continue;
      anchor = child;
      break;
    }
    if (anchor && typeof li.insertBefore === "function") li.insertBefore(label, anchor);
    else li.appendChild(label);
    return label;
  } catch (error) {
    return null;
  }
}

// Dependency chips: Live Preview row element. `model` is
// `dependencyChipModel(...)`; `options` carries `{ sourcePath,
// interactive, onOpen(linktext, event, chip), onRemove(chip, event),
// onAdd(event) }`. Chips are focusable spans (Enter opens); the remove
// `×` and trailing `＋` render only when `interactive` is true (nav api
// v1 present). Never throws.
function buildDependencyChipElement(doc, model, options) {
  try {
    if (!doc || !model || typeof model !== "object") {
      return null;
    }
    const opts = options && typeof options === "object" ? options : {};
    const interactive = Boolean(opts.interactive);
    const chips = Array.isArray(model.chips) ? model.chips : [];
    const row = doc.createElement("span");
    row.setAttribute("class", "bob-dep-row");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "depends on, " + String(model.summary || ""));
    const label = doc.createElement("span");
    label.setAttribute("class", "bob-dep-label");
    label.setAttribute("aria-hidden", "true");
    dependencyChipLabelFill(doc, label, "⛓ depends on");
    row.appendChild(label);
    for (const chip of chips) {
      try {
        if (!chip || typeof chip !== "object") {
          continue;
        }
        const el = doc.createElement("span");
        const state = String(chip.state || "todo");
        el.setAttribute("class", "bob-dep-chip is-" + state);
        el.setAttribute("data-state", state);
        el.setAttribute("role", "link");
        el.setAttribute("tabindex", "0");
        el.setAttribute("aria-label", String(chip.ariaLabel || chip.tooltip || chip.text || ""));
        if (chip.tooltip) {
          el.setAttribute("title", String(chip.tooltip));
          el.setAttribute("data-tooltip-position", "top");
        }
        const box = doc.createElement("span");
        box.setAttribute("class", "bob-dep-chip-box");
        box.setAttribute("data-task", state);
        box.setAttribute("aria-hidden", "true");
        const renderFn = opts.plugin && typeof opts.plugin.blockMarkRender === "function"
          ? (host, model, options) => opts.plugin.blockMarkRender(host, model, options)
          : null;
        dependencyChipBoxFill(box, chip, renderFn, doc);
        el.appendChild(box);
        const textEl = doc.createElement("span");
        textEl.setAttribute("class", "bob-dep-chip-text");
        textEl.appendChild(doc.createTextNode(String(chip.text || "")));
        el.appendChild(textEl);
        if (chip.noteLabel) {
          const note = doc.createElement("span");
          note.setAttribute("class", "bob-dep-chip-note");
          note.appendChild(doc.createTextNode(String(chip.noteLabel)));
          el.appendChild(note);
        }
        if (interactive && chip.blockId && state !== "done-collapsed") {
          const remove = doc.createElement("span");
          remove.setAttribute("class", "bob-dep-chip-remove");
          remove.setAttribute("role", "button");
          remove.setAttribute("tabindex", "0");
          remove.setAttribute("aria-label", "Remove dependency " + String(chip.fullText || chip.text || ""));
          remove.setAttribute("title", "Remove");
          remove.appendChild(doc.createTextNode("×"));
          try {
            if (typeof remove.addEventListener === "function") {
              remove.addEventListener("click", (event) => {
                try {
                  if (event && typeof event.stopPropagation === "function") {
                    event.stopPropagation();
                  }
                  if (event && typeof event.preventDefault === "function") {
                    event.preventDefault();
                  }
                  if (typeof opts.onRemove === "function") {
                    opts.onRemove(chip, event);
                  }
                } catch (error) {
                  // Best-effort only.
                }
              });
              remove.addEventListener("keydown", (event) => {
                try {
                  if (event && (event.key === "Enter" || event.key === " ")) {
                    if (typeof event.preventDefault === "function") {
                      event.preventDefault();
                    }
                    if (typeof opts.onRemove === "function") {
                      opts.onRemove(chip, event);
                    }
                  }
                } catch (error) {
                  // Best-effort only.
                }
              });
            }
          } catch (error) {
            // Listener-free remove still renders.
          }
          el.appendChild(remove);
        }
        try {
          if (typeof el.addEventListener === "function") {
            el.addEventListener("click", (event) => {
              try {
                if (event && event.target && event.target.classList && typeof event.target.classList.contains === "function") {
                  try {
                    if (event.target.classList.contains("bob-dep-chip-remove")) {
                      return;
                    }
                  } catch (inner) {
                    // Fall through to open.
                  }
                }
                if (typeof opts.onOpen === "function" && chip.linktext) {
                  opts.onOpen(chip.linktext, event, chip);
                }
              } catch (error) {
                // Best-effort only.
              }
            });
            el.addEventListener("keydown", (event) => {
              try {
                if (event && (event.key === "Enter" || event.key === " ")) {
                  if (typeof event.preventDefault === "function") {
                    event.preventDefault();
                  }
                  if (typeof opts.onOpen === "function" && chip.linktext) {
                    opts.onOpen(chip.linktext, event, chip);
                  }
                }
              } catch (error) {
                // Best-effort only.
              }
            });
            el.addEventListener("mouseover", (event) => {
              try {
                if (typeof opts.onHover === "function" && chip.linktext) {
                  opts.onHover(chip.linktext, event, el);
                }
              } catch (error) {
                // Best-effort only.
              }
            });
          }
        } catch (error) {
          // Listener-free chip still renders.
        }
        taskTodoPaintChip(el, chip.todo);
        row.appendChild(doc.createTextNode(" "));
        row.appendChild(el);
      } catch (error) {
        continue;
      }
    }
    if (interactive) {
      try {
        row.appendChild(doc.createTextNode(" "));
        const add = doc.createElement("span");
        add.setAttribute("class", "bob-dep-add");
        add.setAttribute("role", "button");
        add.setAttribute("tabindex", "0");
        add.setAttribute("aria-label", "Edit task dependencies");
        add.setAttribute("title", "Edit task dependencies");
        add.appendChild(doc.createTextNode("＋"));
        if (typeof add.addEventListener === "function") {
          add.addEventListener("click", (event) => {
            try {
              if (event && typeof event.stopPropagation === "function") {
                event.stopPropagation();
              }
              if (typeof opts.onAdd === "function") {
                opts.onAdd(event);
              }
            } catch (error) {
              // Best-effort only.
            }
          });
          add.addEventListener("keydown", (event) => {
            try {
              if (event && (event.key === "Enter" || event.key === " ")) {
                if (typeof event.preventDefault === "function") {
                  event.preventDefault();
                }
                if (typeof opts.onAdd === "function") {
                  opts.onAdd(event);
                }
              }
            } catch (error) {
              // Best-effort only.
            }
          });
        }
        row.appendChild(add);
      } catch (error) {
        // Add button is best-effort.
      }
    }
    try {
      row.appendChild(doc.createTextNode(" "));
      const summary = doc.createElement("span");
      summary.setAttribute("class", "bob-dep-summary");
      summary.appendChild(doc.createTextNode(String(model.summary || "")));
      row.appendChild(summary);
    } catch (error) {
      // Summary is best-effort.
    }
    return row;
  } catch (error) {
    return null;
  }
}

