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
function blockIdNamingLineIsInFence(lines, lineIndex) {
  return Array.isArray(lines) && taskMarkdownIndex(lines, null).fenced.has(lineIndex);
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
