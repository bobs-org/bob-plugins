// Public `api.blockIdNaming` v1: a promise-returning way for other plugins
// (the Copy card's name-and-copy row) to ask the user to name a line's block
// ID through the existing Block ID prompt (`Ctrl+6`'s modal, same title,
// same suggestion pre-fill and validation, same write and undo).
// `nameLine({ editor, file, line, expectedText })` opens the prompt for the
// given line and resolves exactly once: `{ state: "named", id }` after the
// write landed, `{ state: "cancelled" }` when the prompt closes without a
// write, or `{ state: "refused", reason }` without opening a prompt. It never
// rejects. List items are single-line blocks, so the ID lands on the given
// line even when it has nested children.
const BLOCK_ID_NAMING_NESTED_OPEN_RE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const BLOCK_ID_NAMING_NESTED_CLOSE_RE = /^(\s*)(`{3,}|~{3,})\s*$/;
const BLOCK_ID_NAMING_LIST_PREFIX_RE = /^\s*(?:[-+*]|\d+[.)])\s+(.*)$/;

function blockIdNamingFenceOpening(line) {
  const text = String(line || "");
  const direct = text.match(BLOCK_ID_NAMING_NESTED_OPEN_RE);
  if (direct) {
    const marker = direct[2];
    const info = direct[3] || "";
    if (!(marker.charAt(0) === "`" && info.includes("`"))) {
      return {
        indent: direct[1].length,
        markerChar: marker.charAt(0),
        markerLength: marker.length,
      };
    }
  }
  const prefixed = text.match(BLOCK_ID_NAMING_LIST_PREFIX_RE);
  if (prefixed) {
    const remainder = prefixed[1] || "";
    const nested = remainder.match(BLOCK_ID_NAMING_NESTED_OPEN_RE);
    if (nested) {
      const marker = nested[2];
      const info = nested[3] || "";
      if (!(marker.charAt(0) === "`" && info.includes("`"))) {
        const leading = (text.match(/^\s*/) || [""])[0].length;
        return {
          indent: leading,
          markerChar: marker.charAt(0),
          markerLength: marker.length,
        };
      }
    }
  }
  return null;
}

function blockIdNamingFenceCloses(line, opening) {
  if (!opening) {
    return false;
  }
  const text = String(line || "");
  const candidates = [text];
  const prefixed = text.match(BLOCK_ID_NAMING_LIST_PREFIX_RE);
  if (prefixed) {
    candidates.push(prefixed[1] || "");
  }
  for (const candidate of candidates) {
    const match = candidate.match(BLOCK_ID_NAMING_NESTED_CLOSE_RE);
    if (!match) {
      continue;
    }
    if (match[2].charAt(0) !== opening.markerChar) {
      continue;
    }
    if (match[2].length < opening.markerLength) {
      continue;
    }
    const indent = candidate === text
      ? match[1].length
      : (text.match(/^\s*/) || [""])[0].length;
    if (indent <= opening.indent + 3) {
      return true;
    }
  }
  return false;
}

function blockIdNamingLineIsInFence(lines, lineIndex) {
  const sourceLines = Array.isArray(lines) ? lines : [];
  if (
    !Number.isInteger(lineIndex) ||
    lineIndex < 0 ||
    lineIndex >= sourceLines.length
  ) {
    return false;
  }
  let inFence = null;
  for (let index = 0; index <= lineIndex; index += 1) {
    const line = String(sourceLines[index] || "");
    if (inFence) {
      const atTarget = index === lineIndex;
      const closes = blockIdNamingFenceCloses(line, inFence);
      if (closes) {
        inFence = null;
      }
      if (atTarget) {
        return true;
      }
      continue;
    }
    const opening = blockIdNamingFenceOpening(line);
    if (opening) {
      inFence = opening;
      if (index === lineIndex) {
        return true;
      }
    }
  }
  return false;
}

function buildBlockIdNamingSource(editor, file, line, expectedText) {
  if (
    !editor ||
    typeof editor.getLine !== "function" ||
    typeof editor.getValue !== "function" ||
    typeof editor.replaceRange !== "function" ||
    !file ||
    typeof file.path !== "string" ||
    !file.path ||
    !(file.extension === "md" || /\.md$/i.test(file.path))
  ) {
    return { refused: "no Markdown file or editor" };
  }

  let content = null;
  try {
    content = String(editor.getValue() || "");
  } catch (error) {
    return { refused: "no Markdown file or editor" };
  }
  const lines = content.split("\n");
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) {
    return { refused: "line is out of range" };
  }

  let lineText = null;
  try {
    lineText = editor.getLine(line) || "";
  } catch (error) {
    return { refused: "line is out of range" };
  }
  if (lineText !== expectedText) {
    return { refused: "the bullet changed" };
  }

  try {
    if (blockIdNamingLineIsInFence(lines, line)) {
      return { refused: "line is in a code fence" };
    }
  } catch (error) {
    return { refused: "no Markdown file or editor" };
  }

  const frontmatterEnd = taskWikilinkFrontmatterEnd(lines);
  if (frontmatterEnd !== -1 && line <= frontmatterEnd) {
    return { refused: "line is in frontmatter" };
  }

  // The same direct-add source `discoverSelectedBlockIdSource` builds for a
  // single-line list block: append mode with the insertion point after
  // trailing whitespace. Anything else (paragraphs, headings, quotes,
  // multi-line blocks) is not a nameable line. List items are single-line
  // blocks (`findContentBlockRange`), so the ID lands on the given line even
  // when it has nested children.
  if (markdownLineKind(lines[line]) !== "list") {
    return { refused: "line is not a list item" };
  }
  const range = findContentBlockRange(lines, line);
  if (!range || range.startLine !== line || range.contentEndLine !== line) {
    return { refused: "line is not a list item" };
  }

  const existingId = getTrailingBlockId(lineText);
  if (existingId) {
    return { refused: `already named ^${existingId}` };
  }

  return {
    source: {
      kind: "direct-add",
      editor,
      sourcePath: file.path,
      line,
      startCh: lineText.replace(/[ \t]+$/g, "").length,
      endCh: lineText.length,
      addMode: "append",
      rangeStartLine: line,
      rangeEndLine: line,
      expectedBlockText: lineText,
      previewText: blockRangePreviewText(
        content,
        lines,
        { startLine: line, endLine: line },
        null,
      ),
      apiNaming: true,
    },
  };
}

function createBlockIdNamingApi(plugin) {
  return Object.freeze({
    version: 1,
    nameLine(request) {
      try {
        if (!plugin || !plugin.app) {
          return Promise.resolve({
            state: "refused",
            reason: "block ID prompt is unavailable",
          });
        }
        return Promise.resolve()
          .then(() => plugin.nameBlockIdLine(request || {}))
          .catch(() => ({ state: "cancelled" }));
      } catch (error) {
        return Promise.resolve({
          state: "refused",
          reason: "block ID prompt is unavailable",
        });
      }
    },
  });
}

class BlockIdPromptBlockIdNamingApiMixin {
  // Test seam for the versioned api: validates the request without opening
  // a prompt on refusal, otherwise opens the shared BlockIdPromptModal for
  // the given line and resolves its settlement. Never throws (every failure
  // is a `refused` or `cancelled` outcome) and holds `promptOpen` while the
  // modal is up so a second call refuses.
  nameBlockIdLine(request) {
    try {
      if (this.promptOpen) {
        return Promise.resolve({
          state: "refused",
          reason: "a block ID prompt is already open",
        });
      }

      const built = buildBlockIdNamingSource(
        request && request.editor,
        request && request.file,
        request && request.line,
        request && request.expectedText,
      );
      if (built.refused) {
        return Promise.resolve({ state: "refused", reason: built.refused });
      }

      let settleOutcome = null;
      const outcome = new Promise((resolve) => {
        settleOutcome = resolve;
      });
      let settled = false;
      const settleOnce = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        settleOutcome(result);
      };
      const source = {
        ...built.source,
        onSettled: settleOnce,
      };

      // Bypass the `lastPromptKey` dedupe (`openBlockIdPrompt` would swallow
      // a re-name of the same line), but hold `promptOpen` exactly as it
      // does; `onClose` clears it.
      this.promptOpen = true;
      try {
        this.openBlockIdNamingPrompt(source);
      } catch (error) {
        this.promptOpen = false;
        settleOnce({ state: "cancelled" });
      }
      return outcome;
    } catch (error) {
      return Promise.resolve({
        state: "refused",
        reason: "no Markdown file or editor",
      });
    }
  }

  openBlockIdNamingPrompt(source) {
    new BlockIdPromptModal(this.app, this, source).open();
  }
}
