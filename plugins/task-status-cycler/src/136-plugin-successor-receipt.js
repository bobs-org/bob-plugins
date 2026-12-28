// Reopen receipts and status-cycle closes (plan:202610/successor_links.md
// `cycler_polish`). After a successful recover-and-link pass, an in-memory
// receipt keyed by predecessor (`path#^blockId`) remembers the inserted
// successor bullets and the applied status edits. Reopening the predecessor
// the same day through Ctrl+Enter takes back untouched links and restores
// their statuses; anything edited since survives. Alt+]/Alt+[ moves into
// Done or Cancelled join the same `finalizeClosedTasks` pass as Ctrl+Enter
// (a cancel recovers only and never links).

class TaskStatusCyclerSuccessorReceiptMixin {
  // Receipt store, created lazily so older serialized state never matters.
  // Dropped at local midnight (checked on consume), on plugin unload, and
  // after use. Never persisted to Markdown. Never throws.
  successorReopenReceipts() {
    try {
      if (!this.successorReopenReceiptStore) {
        this.successorReopenReceiptStore = new Map();
      }
      return this.successorReopenReceiptStore;
    } catch (error) {
      return new Map();
    }
  }

  // Key forms for one closed/reopened identity. The `^block` form is
  // primary; the `id:` form covers predecessors that carry `[id::]` but no
  // block ID. Both sides (store and consume) build keys this way. Never
  // throws.
  successorReceiptKeysFor(identity) {
    try {
      if (!identity || !identity.path) {
        return [];
      }
      const path = String(identity.path);
      const keys = [];
      if (identity.blockId) {
        keys.push(`${path}#^${String(identity.blockId)}`);
      }
      if (identity.taskId) {
        keys.push(`${path}#id:${String(identity.taskId)}`);
      }
      return keys;
    } catch (error) {
      return [];
    }
  }

  // Store the reopen receipt for a successful pass. `plan` carries the
  // applied `edits` and the final `unblocked` rows (failed rows already
  // unlinked); `insertion.text` is the post-insertion daily text the row
  // line numbers address. Each successfully picked row saves the complete
  // pre-pass line and the exact post-write line (freshness/keeps/unblocked
  // fields and any newly minted ID included); project pull-in rows save R
  // byte-for-byte. Failed picks gain no receipt. Never throws.
  rememberSuccessorPass(closedIdentities, plan, insertion, info) {
    try {
      const rows = plan
        ? successorPlanRows(plan).filter((row) =>
          row && (
            (row.link && !row.not_linked) ||
            row.trigger === "project_empty"
          )
        )
        : [];
      if (rows.length === 0) {
        return;
      }
      const text = insertion && typeof insertion.text === "string"
        ? insertion.text
        : null;
      const lines = typeof text === "string" ? text.split(/\r?\n/) : [];
      const afterByEdit = new Map();
      const beforeByEdit = new Map();
      for (const edit of (plan && plan.edits) || []) {
        if (edit && edit.path != null && Number.isInteger(edit.line)) {
          afterByEdit.set(`${edit.path}\0${edit.line}`, edit.after);
          beforeByEdit.set(`${edit.path}\0${edit.line}`, edit.before);
        }
      }
      const links = [];
      const statuses = [];
      for (const row of rows) {
        const by = (row.unblocked_by || []).map((pred) =>
          `${pred && pred.note_path ? pred.note_path : ""}#^${pred && pred.block_id ? pred.block_id : ""}`
        );
        const link = row.link || {};
        if (
          text &&
          row.link && !row.not_linked &&
          Number.isInteger(link.line) && Number.isInteger(link.entry_line)
        ) {
          const lineText = lines[link.line - 1];
          const headline = lines[link.entry_line - 1];
          if (typeof lineText === "string" && typeof headline === "string") {
            links.push({
              line_text: lineText,
              entry_headline: headline,
              entry_created: link.entry_created === true,
              by,
            });
          }
        }
        const after = afterByEdit.get(`${row.note_path}\0${row.line}`);
        if (typeof after === "string") {
          const before = beforeByEdit.get(`${row.note_path}\0${row.line}`);
          const picked = !!(row.link && !row.not_linked) || !!(row.offer && row.offer.selected);
          statuses.push({
            path: row.note_path,
            after_line: after,
            before_line: typeof before === "string" && (picked || row.trigger === "project_empty")
              ? before
              : null,
            previous_symbol: row.previous_status_symbol,
            by,
          });
        }
      }
      if (links.length === 0 && statuses.length === 0) {
        return;
      }
      const store = this.successorReopenReceipts();
      const receipt = {
        date: info && info.today ? String(info.today) : null,
        daily_path: info && info.dailyPath ? String(info.dailyPath) : "",
        predecessor_text: (Array.isArray(closedIdentities) ? closedIdentities : [])
          .map((identity) => identity && identity.text ? String(identity.text) : "")
          .find((value) => value) || "task",
        links,
        statuses,
      };
      for (const identity of Array.isArray(closedIdentities) ? closedIdentities : []) {
        for (const key of this.successorReceiptKeysFor(identity)) {
          store.set(key, receipt);
        }
      }
    } catch (error) {
      // Best effort: a missed receipt only loses the take-back shortcut.
    }
  }

  // Route one status-cycle batch through `finalizeClosedTasks`, partitioned
  // so Done closes link and Cancelled closes recover only
  // (`closeKind: "cancelled"`). Each entry is `{ identity, symbol }` with
  // symbol `"x"` (Done) or `"-"` (Cancelled); other symbols never reach
  // here. Bare, counted, and transcluded-target cycles share this worker,
  // so every Alt+]/Alt+[ close recovers immediately (bead bob-cli-3k).
  // Never throws; callers use `void`.
  async finalizeCycledClosedTasks(entries, context) {
    try {
      const done = [];
      const cancelled = [];
      const seen = new Set();
      for (const entry of Array.isArray(entries) ? entries : []) {
        const identity = entry && entry.identity;
        if (!identity || !identity.path) {
          continue;
        }
        const key = `${identity.path}\0${identity.blockId || ""}\0${identity.taskId || ""}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        if (entry.symbol === "-") {
          cancelled.push(identity);
        } else if (entry.symbol === "x") {
          done.push(identity);
        }
      }
      const closeAfterBatch = {};
      const active = { ...context, closeAfterBatch };
      if (done.length === 0 && Array.isArray(active.reqCloseOwners) &&
          active.reqCloseOwners.length > 0) {
        try {
          await this.finalizeClosedTasks([], { ...active, reqCloseOnly: true });
        } catch (_error) {
          // Requirement-only cards are best effort, like the ordinary pass.
        }
      }
      if (done.length > 0) {
        try {
          await this.finalizeClosedTasks(done, active);
        } catch (error) {
          // Best effort: the cycle write already landed.
        }
      }
      if (cancelled.length > 0) {
        let cancelContext = active;
        try {
          cancelContext = { ...active, closeKind: "cancelled" };
        } catch (error) {
          cancelContext = active;
        }
        try {
          await this.finalizeClosedTasks(cancelled, cancelContext);
        } catch (error) {
          // Best effort: the cycle write already landed.
        }
      }
      await closeAfterBatch.run?.();
    } catch (error) {
      // Never throw out of a cycle gesture.
    }
  }

  // Take back this pass's untouched successor links when the predecessor is
  // reopened the same day through Ctrl+Enter. `opened` are identity-ish
  // `{ path, blockId, taskId }` values for the reopened task. Removes each
  // remembered bullet that still exists verbatim under the same entry
  // headline and has no children (a created placeholder goes only when it
  // became empty), and restores each successor whose note line still equals
  // its post-close text to its previous status. Only entries unblocked
  // solely by the reopened predecessor are touched. Single use, then the
  // receipt is dropped; a different day is a no-op. Shows the `↩` notice
  // only when at least one link was taken back. Never throws.
  async consumeSuccessorReopenReceipt(opened, context) {
    try { await this.takeBackCloseAfter(opened, context); } catch (_) {}
    try {
      const store = this.successorReopenReceipts();
      if (!store || store.size === 0) {
        return null;
      }
      const list = Array.isArray(opened) ? opened : [opened];
      let receipt = null;
      let matchedKey = null;
      for (const item of list) {
        for (const key of this.successorReceiptKeysFor(item)) {
          if (store.has(key)) {
            receipt = store.get(key);
            matchedKey = key;
            break;
          }
        }
        if (receipt) {
          break;
        }
      }
      if (!receipt) {
        return null;
      }
      for (const [key, value] of store) {
        if (value === receipt) {
          store.delete(key);
        }
      }
      let today = null;
      try {
        today = typeof this.getScheduleLogDateString === "function"
          ? this.getScheduleLogDateString()
          : formatLocalDate();
      } catch (error) {
        today = formatLocalDate();
      }
      if (!receipt.date || receipt.date !== today) {
        return null;
      }
      const active = context && typeof context === "object" ? context : {};
      const owned = (entry) =>
        !!entry && Array.isArray(entry.by) &&
        entry.by.length === 1 && entry.by[0] === matchedKey;
      const linksRemoved = await this.takeBackSuccessorLinks(
        receipt,
        (receipt.links || []).filter(owned),
        active,
      );
      const statusesRestored = await this.restoreSuccessorStatuses(
        receipt,
        (receipt.statuses || []).filter(owned),
        active,
      );
      if (linksRemoved > 0) {
        const name = truncateSuccessorNoticeText(receipt.predecessor_text || "task");
        try {
          new Notice(
            `↩ Reopened ${name} · took back ${linksRemoved} successor link${linksRemoved === 1 ? "" : "s"}`,
          );
        } catch (error) {
          // Best effort: the take-back already landed.
        }
      }
      return { linksRemoved, statusesRestored };
    } catch (error) {
      return null;
    }
  }

  // Remove remembered successor bullets (`{ line_text, entry_headline,
  // entry_created }`) from the receipt's daily note. A bullet goes only
  // when it still exists verbatim under its entry headline and the next
  // line is not one of its children. Every open entry the take-back empties
  // is then deleted in the same pass — not just created placeholders — so a
  // pre-existing entry left childless (including one whose lone `-` stub the
  // placement replaced) goes rather than standing bare. Entries that keep
  // another child, closed entries, and already-childless placeholders are
  // never touched. Resolves to the removed link count. Never throws.
  async takeBackSuccessorLinks(receipt, links, context) {
    try {
      if (!receipt || !receipt.daily_path || links.length === 0) {
        return 0;
      }
      const path = String(receipt.daily_path);
      const editors = this.getOpenMarkdownEditors(context || {});
      const editor = editors.get(path);
      const emptiedHeadlines = [];
      const trackEmptiedHeadline = (link) => {
        if (
          link && typeof link.entry_headline === "string" &&
          !emptiedHeadlines.includes(link.entry_headline)
        ) {
          emptiedHeadlines.push(link.entry_headline);
        }
      };
      let removed = 0;
      if (editor && typeof editor.getValue === "function") {
        for (const link of links) {
          const lines = String(editor.getValue() || "").split(/\r?\n/);
          const at = findSuccessorReceiptLine(lines, link);
          if (at < 0) {
            continue;
          }
          if (!removeSuccessorReceiptLineFromEditor(editor, at)) {
            continue;
          }
          removed += 1;
          trackEmptiedHeadline(link);
        }
        for (const headline of emptiedHeadlines) {
          const lines = String(editor.getValue() || "").split(/\r?\n/);
          const at = lines.findIndex((line) => line === headline);
          if (successorTakeBackEmptiedEntryLine(lines, at) !== at) {
            continue;
          }
          const block = successorTakeBackEmptiedEntryBlock(lines, at);
          for (let line = block.endLine; line >= block.startLine; line -= 1) {
            removeSuccessorReceiptLineFromEditor(editor, line);
          }
        }
        return removed;
      }
      const vault = this.app && this.app.vault;
      const file = vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
      const target = file ||
        (vault && typeof vault.getMarkdownFiles === "function"
          ? vault.getMarkdownFiles().find((candidate) =>
            candidate && candidate.path === path
          ) || null
          : null);
      if (!target || typeof vault.process !== "function") {
        return 0;
      }
      const emptied = [];
      for (const link of links) {
        if (
          link && typeof link.entry_headline === "string" &&
          !emptied.includes(link.entry_headline)
        ) {
          emptied.push(link.entry_headline);
        }
      }
      try {
        await vault.process(target, (liveText) => {
          const ending = String(liveText || "").includes("\r\n") ? "\r\n" : "\n";
          const lines = String(liveText || "").split(/\r?\n/);
          let changed = false;
          const hits = links
            .map((link) => ({
              link,
              at: findSuccessorReceiptLine(lines, link),
            }))
            .filter((hit) => hit.at >= 0)
            .sort((left, right) => right.at - left.at);
          const removedHeadlines = new Set();
          for (const hit of hits) {
            lines.splice(hit.at, 1);
            changed = true;
            removed += 1;
            if (typeof hit.link.entry_headline === "string") {
              removedHeadlines.add(hit.link.entry_headline);
            }
          }
          // Only entries the take-back actually emptied are eligible; a link
          // the receipt could not find leaves its child in place, so its
          // headline can never look empty here. Delete the whole emptied
          // block, preserving the file's final-newline state.
          const blocksToDelete = [];
          for (const headline of emptied) {
            if (!removedHeadlines.has(headline)) {
              continue;
            }
            const at = lines.findIndex((line) => line === headline);
            if (successorTakeBackEmptiedEntryLine(lines, at) !== at) {
              continue;
            }
            const block = successorTakeBackEmptiedEntryBlock(lines, at);
            let endLine = block.endLine;
            if (endLine === lines.length - 1 && String(lines[endLine] || "") === "") {
              endLine -= 1;
            }
            if (endLine >= block.startLine) {
              blocksToDelete.push({ startLine: block.startLine, endLine });
            }
          }
          blocksToDelete.sort((left, right) => right.startLine - left.startLine);
          for (const block of blocksToDelete) {
            lines.splice(block.startLine, block.endLine - block.startLine + 1);
            changed = true;
          }
          return changed ? lines.join(ending) : String(liveText || "");
        });
      } catch (error) {
        // Best effort: matched removals already counted only land on write.
        return 0;
      }
      return removed;
    } catch (error) {
      return 0;
    }
  }

  // Restore remembered successor statuses (`{ path, after_line,
  // previous_symbol }`): each note line that still equals its post-close
  // text moves back to its previous status; edited lines survive. Writes go
  // through the open editor or `vault.process`. Resolves to the restored
  // count. Never throws.
  async restoreSuccessorStatuses(receipt, statuses, context) {
    try {
      if (!receipt || statuses.length === 0) {
        return 0;
      }
      const byPath = new Map();
      for (const status of statuses) {
        if (!status || !status.path || typeof status.after_line !== "string") {
          continue;
        }
        if (!byPath.has(status.path)) {
          byPath.set(status.path, []);
        }
        byPath.get(status.path).push(status);
      }
      const editors = this.getOpenMarkdownEditors(context || {});
      const vault = this.app && this.app.vault;
      let restored = 0;
      for (const [path, items] of byPath) {
        const editor = editors.get(path);
        if (editor && typeof editor.getValue === "function") {
          for (const status of items) {
            try {
              const lines = String(editor.getValue() || "").split(/\r?\n/);
              const at = successorReceiptLineIndex(lines, status);
              if (at < 0) {
                continue;
              }
              const next = typeof status.before_line === "string"
                ? status.before_line
                : replaceTaskStatusSymbol(
                  status.after_line,
                  status.previous_symbol,
                );
              if (next === status.after_line) {
                continue;
              }
              if (typeof editor.replaceRange !== "function") {
                continue;
              }
              editor.replaceRange(
                next,
                { line: at, ch: 0 },
                { line: at, ch: status.after_line.length },
              );
              receipt.restored?.add(status);
              restored += 1;
            } catch (error) {
              // One stale line must not block its siblings.
            }
          }
          continue;
        }
        const file = vault && typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(path)
          : null;
        const target = file ||
          (vault && typeof vault.getMarkdownFiles === "function"
            ? vault.getMarkdownFiles().find((candidate) =>
              candidate && candidate.path === path
            ) || null
            : null);
        if (!target || typeof vault.process !== "function") {
          continue;
        }
        try {
          const written = [];
          await vault.process(target, (liveText) => {
            const ending = String(liveText || "").includes("\r\n") ? "\r\n" : "\n";
            const lines = String(liveText || "").split(/\r?\n/);
            let changed = false;
            for (const status of items) {
              const at = successorReceiptLineIndex(lines, status);
              if (at < 0) {
                continue;
              }
              const next = typeof status.before_line === "string"
                ? status.before_line
                : replaceTaskStatusSymbol(
                  status.after_line,
                  status.previous_symbol,
                );
              if (next === status.after_line) {
                continue;
              }
              lines[at] = next;
              changed = true;
              written.push(status);
            }
            return changed ? lines.join(ending) : String(liveText || "");
          });
          for (const status of written) receipt.restored?.add(status);
          restored += written.length;
        } catch (error) {
          // Best effort: see the editor branch.
        }
      }
      return restored;
    } catch (error) {
      return 0;
    }
  }
}

// An entry the take-back emptied: `at` is an open Pomodoro headline whose
// full fence-aware block holds no remaining unfenced list-item child
// (childless emptiness, like reconcile — a surviving prose bullet keeps the
// entry; blank lines, continuation text, and fenced examples never keep it).
// Returns `at` when the whole block should be deleted, else -1. Never throws.
function successorTakeBackEmptiedEntryLine(lines, at) {
  try {
    const list = Array.isArray(lines) ? lines : [];
    if (!Number.isInteger(at) || at < 0 || at >= list.length) {
      return -1;
    }
    const headline = String(list[at] || "");
    if (!isTopLevelTaskLine(headline)) {
      return -1;
    }
    let parts = null;
    try {
      parts = parsePomodoroEntryLineParts(headline);
    } catch (error) {
      parts = null;
    }
    if (!parts) {
      return -1;
    }
    let status = null;
    try {
      status = getTaskStatusForLine(headline, at);
    } catch (error) {
      status = null;
    }
    if (!status || status.symbol !== " ") {
      return -1;
    }
    let section = null;
    try {
      section = findPomodorosSectionInLines(list);
    } catch (error) {
      section = null;
    }
    let fullEnd = at;
    try {
      fullEnd = getFullPomodoroEntryEndLine(list, at, section);
    } catch (error) {
      fullEnd = at;
    }
    let fenced = null;
    try {
      fenced = getFencedLineNumbers(list);
    } catch (error) {
      fenced = new Set();
    }
    if (fullPomodoroEntryHasUnfencedListChild(list, at, fullEnd, fenced)) {
      return -1;
    }
    return at;
  } catch (error) {
    return -1;
  }
}

// Full inclusive block for a take-back emptied entry, for whole-block
// deletion (headline through continuation and fenced remainder). Never throws.
function successorTakeBackEmptiedEntryBlock(lines, at) {
  try {
    const list = Array.isArray(lines) ? lines : [];
    let section = null;
    try {
      section = findPomodorosSectionInLines(list);
    } catch (error) {
      section = null;
    }
    let fullEnd = at;
    try {
      fullEnd = getFullPomodoroEntryEndLine(list, at, section);
    } catch (error) {
      fullEnd = at;
    }
    return { startLine: at, endLine: fullEnd };
  } catch (error) {
    return { startLine: at, endLine: at };
  }
}

// Locate a remembered successor bullet: the first line equal to
// `line_text` whose owning ledger entry headline equals
// `entry_headline`, and whose next line is not one of its children.
// Returns the 0-based line or -1. Never throws.
function findSuccessorReceiptLine(lines, link) {
  try {
    if (!link || typeof link.line_text !== "string") {
      return -1;
    }
    const list = Array.isArray(lines) ? lines : [];
    let entries = [];
    try {
      entries = parseSuccessorLedgerEntries(list);
    } catch (error) {
      entries = [];
    }
    const entryOfLine = (line) => {
      let owner = null;
      for (const entry of entries) {
        if (entry.entryLine <= line) {
          owner = entry;
        } else {
          break;
        }
      }
      return owner;
    };
    for (let line = 0; line < list.length; line += 1) {
      if (String(list[line] || "") !== link.line_text) {
        continue;
      }
      if (entries.length > 0) {
        const owner = entryOfLine(line);
        const headline = owner ? String(list[owner.entryLine] || "") : null;
        if (headline !== link.entry_headline) {
          continue;
        }
      }
      const next = list[line + 1];
      if (
        next !== undefined &&
        INDENTED_LIST_LINE_RE.test(next) &&
        successorIndentOf(next).length > successorIndentOf(list[line]).length
      ) {
        continue;
      }
      return line;
    }
  } catch (error) {
    // Fall through to -1.
  }
  return -1;
}

// Delete one daily-note line through the open editor, keeping the newline
// structure intact (the last line loses its preceding newline instead).
// Resolves true when a write landed. Never throws.
function removeSuccessorReceiptLineFromEditor(editor, at) {
  try {
    if (!editor || typeof editor.replaceRange !== "function") {
      return false;
    }
    const count = typeof editor.lineCount === "function"
      ? editor.lineCount()
      : typeof editor.lastLine === "function"
        ? editor.lastLine() + 1
        : null;
    if (count == null || at < 0 || at >= count) {
      return false;
    }
    if (at === count - 1 && at > 0) {
      const previous = typeof editor.getLine === "function"
        ? editor.getLine(at - 1) || ""
        : "";
      const current = typeof editor.getLine === "function"
        ? editor.getLine(at) || ""
        : "";
      editor.replaceRange(
        "",
        { line: at - 1, ch: previous.length },
        { line: at, ch: current.length },
      );
      return true;
    }
    editor.replaceRange("", { line: at, ch: 0 }, { line: at + 1, ch: 0 });
    return true;
  } catch (error) {
    return false;
  }
}
