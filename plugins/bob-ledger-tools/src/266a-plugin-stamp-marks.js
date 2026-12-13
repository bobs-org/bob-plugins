// --- Note stamp shorthands: Live Preview, rendered views, rollover ---------
// `BobLedgerToolsStampMarksMixin` (see `310-install-methods.js`).
// Stamps join the existing date-mark extension, toggle, refresh effect,
// and midnight rollover; they add no new extension, command, or setting.
// Synchronous throughout; never throws.
class BobLedgerToolsStampMarksMixin {
  // Live Preview decorations for one line's stamp leads. Replaces only
  // each datetime token with a `StampWidget`, and adds mark
  // decorations for the lead and the dash so the whole lead reads
  // muted. Leaves the asterisks to Obsidian. The reveal zone covers
  // every replaced range: a cursor or selection touching the lead,
  // from its first delimiter to its last, adds no stamp decorations
  // to that line. Records every added range in `additions` for the
  // incremental updater. Returns the added count. Never throws.
  buildStampLineDecorations(
    view,
    line,
    selectionRanges,
    builder,
    additions,
    today,
    updateToken,
  ) {
    try {
      if (!this.dateMarksEnabled) {
        return 0;
      }
      if (
        !Decoration ||
        typeof Decoration.replace !== "function" ||
        !RangeSetBuilder ||
        !StampWidget
      ) {
        return 0;
      }
      if (!line || typeof line.text !== "string" || line.text === "") {
        return 0;
      }
      if (typeof line.from !== "number") {
        return 0;
      }
      if (typeof stampLeadSources !== "function") {
        return 0;
      }
      let sources = null;
      try {
        sources = stampLeadSources(line.text);
      } catch (error) {
        sources = null;
      }
      if (!sources || sources.length === 0) {
        return 0;
      }
      let count = 0;
      for (const source of sources) {
        try {
          const absLeadStart = line.from + source.leadStart;
          const absLeadEnd = line.from + source.leadEnd;
          let revealed = false;
          try {
            revealed =
              typeof stampLeadRevealed === "function" &&
              stampLeadRevealed(absLeadStart, absLeadEnd, selectionRanges);
          } catch (error) {
            revealed = false;
          }
          if (revealed) {
            continue;
          }
          let markedLead = false;
          if (
            typeof Decoration.mark === "function" &&
            typeof editorDecorationRange === "function"
          ) {
            try {
              const leadMark = Decoration.mark({
                class: "bob-stamp-lead",
              });
              builder.add(absLeadStart, absLeadEnd, leadMark);
              const leadRange = editorDecorationRange(
                leadMark,
                absLeadStart,
                absLeadEnd,
              );
              if (leadRange && additions) {
                additions.push(leadRange);
              }
              markedLead = true;
            } catch (error) {
              // A missing lead mark never blocks the tokens.
            }
          }
          for (const token of source.tokens || []) {
            try {
              const absFrom = line.from + token.start;
              const absTo = line.from + token.end;
              let inCode = false;
              try {
                inCode = editorPositionExcludedBySyntax(
                  view,
                  updateToken,
                  absFrom,
                );
              } catch (error) {
                inCode = false;
              }
              if (inCode) {
                continue;
              }
              let model = null;
              try {
                model = stampTokenModel(
                  { date: token.date, time: token.time },
                  today,
                );
              } catch (error) {
                model = null;
              }
              if (!model) {
                continue;
              }
              const decoration = Decoration.replace({
                widget: new StampWidget(model),
              });
              builder.add(absFrom, absTo, decoration);
              try {
                const range = editorDecorationRange(
                  decoration,
                  absFrom,
                  absTo,
                );
                if (range && additions) {
                  additions.push(range);
                }
              } catch (error) {
                // An unrecorded range still renders.
              }
              count += 1;
            } catch (error) {
              continue;
            }
          }
          // The dash mark sorts after every token, so builder adds
          // stay in ascending order.
          if (
            markedLead &&
            typeof Decoration.mark === "function" &&
            typeof editorDecorationRange === "function"
          ) {
            try {
              const absDashStart = line.from + source.dashStart;
              const absDashEnd = line.from + source.dashEnd;
              const dashMark = Decoration.mark({
                class: "bob-stamp-dash",
              });
              builder.add(absDashStart, absDashEnd, dashMark);
              const dashRange = editorDecorationRange(
                dashMark,
                absDashStart,
                absDashEnd,
              );
              if (dashRange && additions) {
                additions.push(dashRange);
              }
            } catch (error) {
              // A missing dash mark never breaks the tokens.
            }
          }
        } catch (error) {
          continue;
        }
      }
      return count;
    } catch (error) {
      return 0;
    }
  }

  // Reading view stamp pass, called from `renderDateMarksIn` (which
  // also covers embeds, hover previews, and album tracks). Visits
  // `em` elements that are the first real content of a list item or
  // its paragraph. The `em` must hold one text node, and a text node
  // starting with ` — ` plus a nonblank body must follow it. Wraps
  // the tokens, the lead, and the dash without changing any text.
  // A second pass over the same element adds nothing. Returns the
  // wrapped lead count. Never throws.
  renderStampMarksIn(el, today) {
    try {
      if (!this.dateMarksEnabled) {
        return 0;
      }
      if (!el || !today) {
        return 0;
      }
      if (typeof stampReadingEmQualifies !== "function") {
        return 0;
      }
      let docNode = null;
      try {
        docNode =
          el.ownerDocument ||
          (typeof document !== "undefined" ? document : null);
      } catch (error) {
        docNode = null;
      }
      if (!docNode || typeof docNode.createElement !== "function") {
        return 0;
      }
      let candidates = [];
      try {
        if (el.querySelectorAll && typeof el.querySelectorAll === "function") {
          candidates = Array.from(el.querySelectorAll("em, i"));
        } else {
          const stack = [el];
          let guard = 0;
          while (stack.length > 0 && guard < 10000) {
            guard += 1;
            const top = stack.pop();
            try {
              const children = (top && top.childNodes) || [];
              for (let index = children.length - 1; index >= 0; index -= 1) {
                const child = children[index];
                if (!child) {
                  continue;
                }
                const tag = String(
                  child.tagName || child.nodeName || "",
                ).toUpperCase();
                if (tag === "EM" || tag === "I") {
                  candidates.push(child);
                } else if (child.nodeType === 1) {
                  const childTag = String(
                    child.tagName || child.nodeName || "",
                  ).toUpperCase();
                  if (
                    childTag !== "CODE" &&
                    childTag !== "PRE"
                  ) {
                    stack.push(child);
                  }
                }
              }
            } catch (error) {
              continue;
            }
          }
        }
      } catch (error) {
        return 0;
      }
      let count = 0;
      for (const em of candidates) {
        try {
          if (!stampReadingEmQualifies(em)) {
            continue;
          }
          const textNode =
            em && em.childNodes ? em.childNodes[0] : null;
          if (!textNode || textNode.nodeType !== 3) {
            continue;
          }
          const emText =
            typeof textNode.nodeValue === "string"
              ? textNode.nodeValue
              : "";
          const next =
            em && em.nextSibling ? em.nextSibling : null;
          if (!next || next.nodeType !== 3) {
            continue;
          }
          const nextText =
            typeof next.nodeValue === "string" ? next.nodeValue : "";
          let lead = null;
          try {
            lead = stampReadingLead(emText, nextText);
          } catch (error) {
            lead = null;
          }
          if (!lead || !lead.tokens || lead.tokens.length === 0) {
            continue;
          }
          const marks = [];
          let usable = true;
          for (const token of lead.tokens) {
            try {
              const model = stampTokenModel(
                { date: token.date, time: token.time },
                today,
              );
              if (!model) {
                usable = false;
                break;
              }
              const tokenText = emText.slice(token.start, token.end);
              const markEl = buildStampMarkElement(docNode, model, {
                rendered: true,
                source: tokenText,
              });
              if (!markEl) {
                usable = false;
                break;
              }
              marks.push({ token, element: markEl });
            } catch (error) {
              usable = false;
              break;
            }
          }
          if (!usable || marks.length === 0) {
            continue;
          }
          try {
            let head = textNode;
            for (let index = marks.length - 1; index >= 0; index -= 1) {
              const entry = marks[index];
              head.splitText(entry.token.end);
              const mid = head.splitText(entry.token.start);
              em.insertBefore(entry.element, mid);
              em.removeChild(mid);
            }
          } catch (error) {
            continue;
          }
          try {
            const parent = next.parentNode;
            if (parent) {
              next.splitText(lead.dashEnd);
              const dash = next.splitText(lead.dashStart);
              const wrap = docNode.createElement("span");
              wrap.setAttribute("class", "bob-stamp-dash");
              parent.insertBefore(wrap, dash);
              wrap.appendChild(dash);
            }
          } catch (error) {
            // A missing dash wrap never breaks the tokens.
          }
          try {
            if (em.classList && typeof em.classList.add === "function") {
              em.classList.add("bob-stamp-lead");
            } else if (typeof em.setAttribute === "function") {
              const current =
                typeof em.getAttribute === "function"
                  ? em.getAttribute("class") || ""
                  : "";
              em.setAttribute(
                "class",
                String(current ? current + " " : "") + "bob-stamp-lead",
              );
            }
          } catch (error) {
            // A missing lead class never breaks the tokens.
          }
          count += 1;
        } catch (error) {
          continue;
        }
      }
      return count;
    } catch (error) {
      return 0;
    }
  }

  // Midnight relabel for rendered stamp marks. Updates `data-label`
  // and `aria-label` in place; the hidden source text never changes.
  // Called from `relabelRenderedDateMarks`. Returns the relabeled
  // count. Never throws.
  relabelRenderedStampMarks(todayText) {
    try {
      let today = null;
      try {
        today =
          (typeof parseFreshDateStrict === "function"
            ? parseFreshDateStrict(String(todayText || ""))
            : null) ||
          (typeof freshnessNormalizeDateText === "function"
            ? freshnessNormalizeDateText(todayText)
            : null);
      } catch (error) {
        today = null;
      }
      if (!today) {
        return 0;
      }
      const root =
        typeof document !== "undefined" ? document : null;
      if (!root || typeof root.querySelectorAll !== "function") {
        return 0;
      }
      let nodes = null;
      try {
        nodes = root.querySelectorAll(
          '.bob-date-mark[data-field="stamp"][data-rendered="true"]',
        );
      } catch (error) {
        return 0;
      }
      if (!nodes) {
        return 0;
      }
      const list = typeof nodes.length === "number" ? nodes : [];
      let count = 0;
      for (const node of list) {
        try {
          const get =
            node && typeof node.getAttribute === "function"
              ? (name) => node.getAttribute(name)
              : () => null;
          const model = stampTokenModel(
            { date: get("data-date"), time: get("data-time") },
            today,
          );
          if (!model) {
            continue;
          }
          try {
            const labelEl =
              node && typeof node.querySelector === "function"
                ? node.querySelector(".bob-date-mark-label")
                : null;
            if (labelEl && typeof labelEl.setAttribute === "function") {
              labelEl.setAttribute("data-label", model.label);
            }
          } catch (error) {
            // The label write is best-effort.
          }
          try {
            if (node && typeof node.setAttribute === "function") {
              const hidden =
                typeof node.hasAttribute === "function" &&
                node.hasAttribute("aria-hidden");
              if (!hidden) {
                node.setAttribute("aria-label", model.tooltip);
              }
            }
          } catch (error) {
            // The tooltip write is best-effort.
          }
          count += 1;
        } catch (error) {
          continue;
        }
      }
      return count;
    } catch (error) {
      return 0;
    }
  }
}
