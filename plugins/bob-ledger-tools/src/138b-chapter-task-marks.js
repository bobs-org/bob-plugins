// --- Chapter task-tag marks: `#task #chapter` bookmark identity --------
// Owned by the `docs/task-tag-marks.md` display contract in bob-cli.
// Canonical `#task #chapter` (exact, case-sensitive `#chapter`) gets the
// bookmark mark with the accessible name "Chapter task" and a
// source-opening tooltip. Reuses the shared host rules, toggle, editing
// reveal, Reading/Live Preview, and cleanup behavior from
// `138-task-tag-marks.js`. Never matches `#chapters`, `#chapter/sub`,
// `#Chapter`, prose, or code, and preserves existing
// reference/project/checklist marks and inherited task-type display.
//
// This fragment wraps the 138 model (`taskTagMarkRanges`,
// `buildTaskTagMarkElement`, `stripTaskTagMark`) so the core file stays
// under the fragment size gate; the wrappers delegate for every
// non-chapter kind.

// The chapter-task partner tag: exact, case-sensitive `#chapter`.
// Only meaningful directly after an exact `#task` tag.
const CHAPTER_TASK_TAG_TEXT = "#chapter";

// Hover tooltip for the bookmark mark. Never contains `::`, because
// Dataview re-scans `innerHTML` for inline fields.
const CHAPTER_TASK_MARK_TOOLTIP =
  "#task #chapter \u00b7 Chapter task \u00b7 \u2318\u21b5 opens chapter source";

// Accessible label for the bookmark mark (`role="img"` name).
const CHAPTER_TASK_MARK_LABEL = "Chapter task";

// The chapter variant class (always beside `bob-task-tag-mark`, so the
// shared host rules, toggle, teardown, and resting tones keep
// applying) and the class that hides a paired `#chapter` anchor.
const CHAPTER_TASK_MARK_CLASS = "bob-chapter-task-mark";
const CHAPTER_TASK_HIDDEN_CLASS = "bob-chapter-task-hidden";

// The exclusive end offset of the exact `#chapter` partner that
// follows the `#task` token ending at `taskTo`, or -1 when there is
// none: exactly one whitespace run, then case-sensitive `#chapter`,
// then a tag boundary. So `#task #chapter` pairs, while
// `#task #chapters`, `#task #chapter/sub`, `#task #Chapter`,
// `#task#chapter`, and a trailing `#chapter` on the next line never
// do. Never throws.
function chapterTaskPairEnd(text, taskTo) {
  try {
    if (typeof text !== "string" || typeof taskTo !== "number") {
      return -1;
    }
    let cursor = taskTo;
    let sawGap = false;
    while (cursor < text.length) {
      let ch = "";
      try {
        ch = text[cursor];
      } catch (error) {
        return -1;
      }
      if (!/\s/.test(ch)) {
        break;
      }
      sawGap = true;
      cursor += 1;
    }
    if (!sawGap) {
      return -1;
    }
    let chapterText = "";
    try {
      chapterText = text.slice(cursor, cursor + CHAPTER_TASK_TAG_TEXT.length);
    } catch (error) {
      return -1;
    }
    if (chapterText !== CHAPTER_TASK_TAG_TEXT) {
      return -1;
    }
    const after = cursor + CHAPTER_TASK_TAG_TEXT.length;
    if (after < text.length) {
      try {
        if (TASK_TAG_MARK_TAG_CHAR_RE.test(text[after])) {
          return -1;
        }
      } catch (error) {
        return -1;
      }
    }
    return after;
  } catch (error) {
    return -1;
  }
}

// Whether `node` is an exact `#chapter` partner anchor: an `a.tag`
// whose `textContent` is exactly `#chapter` (and whose `href`, if
// present, is exactly `#chapter`). Case-sensitive, so `#Chapter`,
// `#CHAPTER`, and `#chapters` never count. Never throws.
function isChapterTaskTagAnchor(node) {
  try {
    if (!node || typeof node !== "object") {
      return false;
    }
    let tag = "";
    try {
      tag = String(node.tagName || node.nodeName || "").toUpperCase();
    } catch (error) {
      return false;
    }
    if (tag !== "A") {
      return false;
    }
    let text = null;
    try {
      text =
        typeof node.textContent === "string"
          ? node.textContent
          : typeof node.nodeValue === "string"
            ? node.nodeValue
            : null;
    } catch (error) {
      text = null;
    }
    if (text !== CHAPTER_TASK_TAG_TEXT) {
      return false;
    }
    try {
      if (node && typeof node.getAttribute === "function") {
        const href = node.getAttribute("href");
        if (href !== null && href !== undefined && href !== "") {
          if (String(href) !== CHAPTER_TASK_TAG_TEXT) {
            return false;
          }
        }
      } else if (node.href !== undefined && node.href !== null && node.href !== "") {
        if (String(node.href) !== CHAPTER_TASK_TAG_TEXT) {
          return false;
        }
      }
    } catch (error) {
      return false;
    }
    return true;
  } catch (error) {
    return false;
  }
}

// The adjacent `#chapter` partner anchor for an eligible `#task`
// anchor, or null: the next element sibling, skipping
// whitespace-only text nodes, must itself be a `#chapter` anchor.
// Anything else in between means the `#task` keeps the hash. Walks
// `parentNode.childNodes` so fake-DOM tests work like the real DOM.
// Never throws.
function chapterTaskPairAnchor(taskAnchor) {
  try {
    if (!taskAnchor || typeof taskAnchor !== "object") {
      return null;
    }
    const parent = taskAnchor.parentNode || null;
    if (!parent || typeof parent !== "object") {
      return null;
    }
    const kids = parent.childNodes || [];
    let index = -1;
    try {
      for (let at = 0; at < kids.length; at += 1) {
        if (kids[at] === taskAnchor) {
          index = at;
          break;
        }
      }
    } catch (error) {
      return null;
    }
    if (index === -1) {
      return null;
    }
    for (let at = index + 1; at < kids.length && at < index + 6; at += 1) {
      let kid = null;
      try {
        kid = kids[at];
      } catch (error) {
        return null;
      }
      if (!kid || typeof kid !== "object") {
        return null;
      }
      let nodeType = null;
      try {
        nodeType = kid.nodeType;
      } catch (error) {
        return null;
      }
      if (nodeType === 3) {
        let value = "";
        try {
          value =
            kid.nodeValue !== undefined && kid.nodeValue !== null
              ? String(kid.nodeValue)
              : String(kid.textContent || "");
        } catch (error) {
          value = "";
        }
        if (/^\s*$/.test(value)) {
          continue;
        }
        return null;
      }
      if (nodeType === 1) {
        return isChapterTaskTagAnchor(kid) ? kid : null;
      }
      return null;
    }
    return null;
  } catch (error) {
    return null;
  }
}

// Annotate a `#task #chapter` pair in place: the `#task` anchor keeps
// `bob-task-tag-mark` and gains `bob-chapter-task-mark` (the
// bookmark), with the chapter accessible label; the adjacent
// `#chapter` anchor is hidden in place via `bob-chapter-task-hidden`.
// Never creates or removes nodes. Returns true on success, false
// otherwise. Never throws.
function annotateChapterTaskMark(taskAnchor, chapterAnchor, identity, inheritedEnabled) {
  try {
    if (!taskAnchor || typeof taskAnchor !== "object") {
      return false;
    }
    if (!annotateTaskTagMark(taskAnchor, identity, inheritedEnabled)) {
      return false;
    }
    try {
      if (taskAnchor.classList && typeof taskAnchor.classList.add === "function") {
        taskAnchor.classList.add(CHAPTER_TASK_MARK_CLASS);
      } else if (typeof taskAnchor.className === "string") {
        const parts = taskAnchor.className.split(/\s+/).filter((part) => part !== "");
        if (parts.indexOf(CHAPTER_TASK_MARK_CLASS) === -1) {
          parts.push(CHAPTER_TASK_MARK_CLASS);
        }
        taskAnchor.className = parts.join(" ");
      }
    } catch (error) {
      return false;
    }
    try {
      const shown = taskTagIdentityShown(identity, inheritedEnabled);
      const aria = shown ? taskTagIdentityAria(identity) : CHAPTER_TASK_MARK_LABEL;
      const tooltip = identity
        ? taskTagIdentityTooltip(identity)
        : CHAPTER_TASK_MARK_TOOLTIP;
      if (typeof taskAnchor.setAttribute === "function") {
        taskAnchor.setAttribute("aria-label", aria || CHAPTER_TASK_MARK_LABEL);
        taskAnchor.setAttribute("title", tooltip || CHAPTER_TASK_MARK_TOOLTIP);
      } else {
        taskAnchor["aria-label"] = aria || CHAPTER_TASK_MARK_LABEL;
        taskAnchor.title = tooltip || CHAPTER_TASK_MARK_TOOLTIP;
      }
    } catch (error) {
      return false;
    }
    if (chapterAnchor && typeof chapterAnchor === "object") {
      try {
        if (chapterAnchor.classList && typeof chapterAnchor.classList.add === "function") {
          chapterAnchor.classList.add(CHAPTER_TASK_HIDDEN_CLASS);
        } else if (typeof chapterAnchor.className === "string") {
          const parts = chapterAnchor.className.split(/\s+/).filter((part) => part !== "");
          if (parts.indexOf(CHAPTER_TASK_HIDDEN_CLASS) === -1) {
            parts.push(CHAPTER_TASK_HIDDEN_CLASS);
          }
          chapterAnchor.className = parts.join(" ");
        } else if (typeof chapterAnchor.setAttribute === "function") {
          chapterAnchor.setAttribute("class", CHAPTER_TASK_HIDDEN_CLASS);
        }
      } catch (error) {
        // Hiding is best-effort; the bookmark still renders.
      }
    }
    return true;
  } catch (error) {
    return false;
  }
}

// Reveal a hidden `#chapter` partner anchor (undo the
// `annotateChapterTaskMark` half): remove `bob-chapter-task-hidden`
// so the pill reads natively at once. Returns true on success, false
// otherwise. Never throws.
function stripChapterTaskHidden(el) {
  try {
    if (!el || typeof el !== "object") {
      return false;
    }
    try {
      if (el.classList && typeof el.classList.remove === "function") {
        el.classList.remove(CHAPTER_TASK_HIDDEN_CLASS);
      } else if (typeof el.className === "string") {
        el.className = el.className
          .split(/\s+/)
          .filter((part) => part !== "" && part !== CHAPTER_TASK_HIDDEN_CLASS)
          .join(" ");
      }
    } catch (error) {
      // Class removal is best-effort.
    }
    return true;
  } catch (error) {
    return false;
  }
}

// Listener-free chapter mark element for the Live Preview widget:
// an empty `span.bob-task-tag-mark.bob-chapter-task-mark[role="img"]`
// with the chapter `aria-label` and tooltip `title` (the glyph itself
// is drawn by the CSS mask). `doc` provides `createElement` so tests
// can pass a fake document. Never throws: bad input yields null.
function buildChapterTaskTagElement(doc, identity, inheritedEnabled) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    const span = doc.createElement("span");
    if (!span) {
      return null;
    }
    try {
      const typedTooltip = identity ? taskTagIdentityTooltip(identity) : null;
      const typedAria =
        identity && identity.inherited !== true
          ? taskTagIdentityAria(identity)
          : null;
      span.setAttribute("class", "bob-task-tag-mark " + CHAPTER_TASK_MARK_CLASS);
      span.setAttribute("role", "img");
      span.setAttribute("aria-label", typedAria || CHAPTER_TASK_MARK_LABEL);
      span.setAttribute("title", typedTooltip || CHAPTER_TASK_MARK_TOOLTIP);
      span.setAttribute("data-tooltip-position", "top");
      try {
        applyTaskTagTypeAttrs(span, identity, inheritedEnabled);
      } catch (error) {
        // Type attributes are best-effort.
      }
    } catch (error) {
      return null;
    }
    return span;
  } catch (error) {
    return null;
  }
}

// Live Preview widget: one bookmark mark per `#task #chapter` pair.
// `eq` compares a constant key, so unchanged marks never flicker.
// `toDOM` builds the listener-free element and adds the
// reveal-on-click listener only. Defined only when `WidgetType`
// exists; otherwise null and the 264 gate keeps working.
let ChapterTaskMarkWidget = null;
if (WidgetType && typeof WidgetType === "function") {
  ChapterTaskMarkWidget = class extends WidgetType {
    constructor(identity, inheritedEnabled) {
      super();
      this.identity = identity || null;
      this.inheritedEnabled = inheritedEnabled === true;
      const type =
        this.identity && typeof this.identity.type === "string"
          ? this.identity.type
          : "";
      const hue =
        this.identity && typeof this.identity.hue === "string"
          ? this.identity.hue
          : "";
      const state =
        this.identity && typeof this.identity.state === "string"
          ? this.identity.state
          : "";
      this.key = "chapter-task-mark|" + type + "|" + hue + "|" + state + "|" +
        String(this.inheritedEnabled);
    }

    eq(other) {
      return (
        Boolean(other) &&
        other instanceof ChapterTaskMarkWidget &&
        other.key === this.key
      );
    }

    toDOM(view) {
      const dom = buildChapterTaskTagElement(
        typeof document !== "undefined" ? document : null,
        this.identity,
        this.inheritedEnabled,
      );
      if (!dom) {
        const fallback =
          typeof document !== "undefined" && document
            ? document.createElement("span")
            : null;
        return fallback;
      }
      addTaskTagMarkReveal(dom, view);
      return dom;
    }
  };
}

// Wrap the 138 range model so exact `#task #chapter` pairs report
// kind `chapter` (after ref, after prj, before checklist) without
// touching the core file. Delegates for every other kind. Never
// throws.
const origTaskTagMarkRangesForChapter = taskTagMarkRanges;
taskTagMarkRanges = function taskTagMarkRangesWithChapter(lineText) {
  let ranges = null;
  try {
    ranges = origTaskTagMarkRangesForChapter(lineText);
  } catch (error) {
    return Object.freeze([]);
  }
  try {
    if (!Array.isArray(ranges) || typeof lineText !== "string" || lineText === "") {
      return ranges;
    }
    const upgraded = [];
    for (const range of ranges) {
      try {
        if (range && range.kind === "task" && typeof range.to === "number") {
          let end = -1;
          try {
            end = chapterTaskPairEnd(lineText, range.to);
          } catch (error) {
            end = -1;
          }
          if (end !== -1) {
            upgraded.push(
              Object.freeze({
                from: range.from,
                to: end,
                kind: "chapter",
                type: range.type,
                fieldState: range.fieldState,
              }),
            );
            continue;
          }
        }
        upgraded.push(range);
      } catch (error) {
        upgraded.push(range);
      }
    }
    return Object.freeze(upgraded);
  } catch (error) {
    return ranges;
  }
};

// Wrap the 138 element builder so kind `chapter` renders the bookmark
// element. Delegates for every other kind. Never throws.
const origBuildTaskTagMarkElementForChapter = buildTaskTagMarkElement;
buildTaskTagMarkElement = function buildTaskTagMarkElementWithChapter(
  doc,
  kind,
  identity,
  inheritedEnabled,
) {
  try {
    if (kind === "chapter") {
      return buildChapterTaskTagElement(doc, identity, inheritedEnabled);
    }
    return origBuildTaskTagMarkElementForChapter(doc, kind, identity, inheritedEnabled);
  } catch (error) {
    return null;
  }
};

// Wrap the 138 teardown so one call also restores a
// bookmark-annotated `#task` anchor. Delegates first, then removes
// the chapter class. Never throws.
const origStripTaskTagMarkForChapter = stripTaskTagMark;
stripTaskTagMark = function stripTaskTagMarkWithChapter(el) {
  let ok = false;
  try {
    ok = origStripTaskTagMarkForChapter(el) === true;
  } catch (error) {
    ok = false;
  }
  try {
    if (el && typeof el === "object") {
      if (el.classList && typeof el.classList.remove === "function") {
        el.classList.remove(CHAPTER_TASK_MARK_CLASS);
      } else if (typeof el.className === "string") {
        el.className = el.className
          .split(/\s+/)
          .filter((part) => part !== "" && part !== CHAPTER_TASK_MARK_CLASS)
          .join(" ");
      }
    }
  } catch (error) {
    // Chapter class removal is best-effort.
  }
  return ok;
};
