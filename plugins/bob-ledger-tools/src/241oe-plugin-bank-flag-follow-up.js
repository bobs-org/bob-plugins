// What follows a flag write or its Undo. The Category card under the Flag card
// may file its row only once its editor shows the bytes bob wrote; filing from
// the older buffer would drop the new flag link. A jump to the task leaves the
// walk, so it closes that Category card.

const BANK_FLAG_RELOAD_TIMEOUT_MS = 1500;
const BANK_FLAG_RELOAD_POLL_MS = 50;

function bankFlagReloadAdvice(path) {
  return `Bank: ${path} has not reloaded here — reopen the note before filing more rows.`;
}

function bankFlagLineAt(text, oneBasedLine) {
  const lines = String(text || "").replace(/^\uFEFF/, "").split("\n");
  return (lines[oneBasedLine - 1] || "").replace(/\r$/, "");
}

// The months bob just rewrote, as `bankFlagSyncCategory` wants them.
function bankFlagCommitWrites(writeImages, preimages) {
  return (Array.isArray(writeImages) ? writeImages : [])
    .filter((image) => image && image.path && bankFlagIsSha256Hex(image.after_sha256))
    .map((image) => {
      const path = bankFlagPath(image.path);
      const wanted = image.after_sha256.toLowerCase();
      return {
        path,
        isWanted: (disk) => bankFlagSha256Hex(disk.bytes).toLowerCase() === wanted,
        priorText: preimages.get(path)?.text ?? null,
      };
    });
}

{
  const mixin = BobLedgerToolsBankFlagMixin.prototype;

  mixin.bankFlagModalClosed = function bankFlagModalClosed(modal) {
    if (this.bankFlagModal === modal) this.bankFlagModal = null;
    const category = this.bankCategoryModal;
    if (!category || category.closed) return;
    this.bankFlagRefreshCategory(category);
    if (typeof category.paint === "function") category.paint();
  };

  // Re-read the card's own row from its editor. False means the row could not
  // be identified, and the card keeps its old context. `priorText` is the note
  // before the write; an ID-less row must still sit on its line there.
  mixin.bankFlagRefreshCategory = function bankFlagRefreshCategory(category, priorText = null) {
    try {
      const { context, editor } = category;
      const row = context && context.row;
      if (category.summary || !row || !Number.isInteger(row.line) || !editor) return false;
      let line = row.line;
      if (row.id) {
        const matches = bankScanSource(context.path, editor.getValue()).rows
          .filter((entry) => entry.ackId === row.id);
        if (matches.length !== 1) return false;
        line = matches[0].line;
      } else if (priorText !== null && bankFlagLineAt(priorText, line) !== context.capture.lineText) {
        return false;
      }
      const next = this.bankCategoryContextAt(editor, { file: { path: context.path } }, line);
      if (!next || (next.row.id || null) !== (row.id || null)) return false;
      if (!row.id && ["cents", "payee", "date"].some((key) => next.row[key] !== row[key])) return false;
      category.context = next;
      return true;
    } catch (_) {
      return false;
    }
  };

  // Wait until the file holds the wanted bytes and the editor shows them.
  mixin.bankFlagAwaitReload = async function bankFlagAwaitReload(path, editor, isWanted) {
    const deadline = Date.now() + BANK_FLAG_RELOAD_TIMEOUT_MS;
    for (;;) {
      try {
        const disk = await this.bankFlagReadBytes(path);
        if (disk && isWanted(disk) && snapshotServiceSameText(disk.bytes, editor.getValue())) return true;
      } catch (_) {}
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, BANK_FLAG_RELOAD_POLL_MS));
    }
  };

  // Bring the open Category card up to date with `writes`. When its row cannot
  // be verified, close it so nothing is filed from the old text, and return the
  // stale note's path; otherwise return null.
  mixin.bankFlagSyncCategory = async function bankFlagSyncCategory(writes) {
    const category = this.bankCategoryModal;
    if (!category || category.closed || category.summary || !category.context) return null;
    const path = bankFlagPath(category.context.path);
    const write = writes.find((entry) => entry.path === path);
    if (!write) return null;
    const reloaded = await this.bankFlagAwaitReload(path, category.editor, write.isWanted);
    if (category.closed || category !== this.bankCategoryModal) return null;
    if (reloaded && this.bankFlagRefreshCategory(category, write.priorText)) {
      category.paint();
      return null;
    }
    category.close();
    return path;
  };

  mixin.bankFlagOpenTaskLocation = async function bankFlagOpenTaskLocation(
    task, originLocation = null, newLeaf = false, options = {},
  ) {
    if (!task || !task.path) return false;
    const targetPath = bankFlagPath(task.path);
    const targetLine = Number.isInteger(task.line) && task.line > 0 ? task.line : 1;
    let resolvedLine = targetLine;
    if (task.id && resolvedLine === 1) {
      try {
        const file = this.app?.vault?.getAbstractFileByPath?.(targetPath);
        const cache = file ? this.app?.metadataCache?.getFileCache?.(file) : null;
        const cachedLine = typeof taskLinkMarkCachedBlockLine === "function"
          ? taskLinkMarkCachedBlockLine(cache, task.id)
          : null;
        if (Number.isInteger(cachedLine)) resolvedLine = cachedLine + 1;
      } catch (_) {}
    }
    // The jump replaces the note under the Category card, so close it first.
    if (!newLeaf) {
      try { this.bankCategoryModal?.close?.(); } catch (_) {}
    }
    const opened = await this.bankOpenMonthPathAtLine(targetPath, resolvedLine, 0, {
      newLeaf,
      task: true,
      skipPendingSave: options.skipPendingSave === true,
    });
    if (opened && !newLeaf && originLocation && typeof this.bankCategoryRecordJump === "function") {
      this.bankCategoryRecordJump(originLocation, {
        path: targetPath,
        line: Math.max(0, resolvedLine - 1),
        ch: 0,
      });
    }
    return opened;
  };
}
