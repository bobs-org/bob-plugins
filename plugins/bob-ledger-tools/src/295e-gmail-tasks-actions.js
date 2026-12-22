// --- Gmail task indicator: jumps, menu and commands ------------------------
// Every action only moves the cursor or hides the pill. None stamps
// freshness, changes a lane, advances the `]s` walk or opens Gmail.

const GMAIL_TASKS_STALE_NOTICE = "Gmail tasks changed — try again";
const GMAIL_TASKS_EMPTY_NOTICE = "No Gmail tasks to review";

class BobLedgerToolsGmailTasksActionsMixin {
  setupGmailTasksActions() {
    this.gmailTasksLastKeys = {};
    this.gmailTasksJumping = false;
    for (const kind of ["news", "due"]) {
      const part = this.gmailTasksParts && this.gmailTasksParts[kind];
      if (!part || typeof part.button.addEventListener !== "function") continue;
      // A button turns Enter and Space into clicks by itself.
      part.button.addEventListener("click", () => void this.gmailTasksGo(kind));
      part.button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        this.gmailTasksShowMenu(event);
      });
    }
    if (typeof this.addCommand !== "function") return;
    this.addCommand({
      id: "go-to-next-gmail-task",
      name: "Go to next Gmail task to review",
      callback: () => void this.gmailTasksGo("all"),
    });
    this.addCommand({
      id: "toggle-gmail-task-indicator",
      name: "Toggle Gmail task indicator",
      callback: () => {
        this.gmailTasksSetEnabled(!this.gmailTasksEnabled);
        // Hiding at zero looks the same either way, so say which it is.
        new Notice(this.gmailTasksEnabled ? "Gmail task indicator on" : "Gmail task indicator off");
      },
    });
  }

  gmailTasksSetEnabled(enabled) {
    this.gmailTasksEnabled = enabled;
    this.gmailTasksUpdateView();
  }

  gmailTasksShowMenu(event) {
    if (!KeepInboxActionMenu) return;
    const menu = new KeepInboxActionMenu();
    const snapshot = this.gmailTasksSnapshot;
    if (snapshot && snapshot.news.length) {
      this.keepInboxActionAddMenuItem(menu, "Go to oldest new or replied task", GMAIL_TASKS_ICONS.news, () =>
        void this.gmailTasksGo("news", { first: true }));
    }
    if (snapshot && snapshot.due.length) {
      this.keepInboxActionAddMenuItem(menu, "Go to first task due again", GMAIL_TASKS_ICONS.due, () =>
        void this.gmailTasksGo("due", { first: true }));
    }
    this.keepInboxActionAddMenuItem(menu, "Hide until restart", "eye-off", () => this.gmailTasksSetEnabled(false));
    menu.showAtMouseEvent(event);
  }

  // Goes to the next task of `scope` (`news`, `due` or `all`), wrapping.
  // One jump runs at a time. Returns true only when the cursor moved.
  async gmailTasksGo(scope, { first = false } = {}) {
    if (this.gmailTasksJumping) return false;
    this.gmailTasksJumping = true;
    try {
      const snapshot = this.gmailTasksRecount();
      if (!snapshot) {
        new Notice(GMAIL_TASKS_UNAVAILABLE);
        return false;
      }
      const items = scope === "all" ? [...snapshot.news, ...snapshot.due] : snapshot[scope];
      const item = gmailTasksNextItem(items, first ? null : this.gmailTasksLastKeys[scope]);
      if (!item) {
        new Notice(scope === "all" ? GMAIL_TASKS_EMPTY_NOTICE : GMAIL_TASKS_STALE_NOTICE);
        return false;
      }
      const problem = await this.gmailTasksOpen(item);
      if (problem) {
        new Notice(problem);
        this.scheduleGmailTasksStatusBar();
        return false;
      }
      this.gmailTasksLastKeys[scope] = item.key;
      return true;
    } catch (error) {
      new Notice(GMAIL_TASKS_STALE_NOTICE);
      return false;
    } finally {
      this.gmailTasksJumping = false;
    }
  }

  // The live line of `item`, or -1 when it is gone, ambiguous, or no longer
  // belongs to the list it was counted in.
  gmailTasksLiveLine(contents, item) {
    const lines = String(contents).split(/\r?\n/);
    const { indexes, fenced } = gmailTasksNoteRows(lines);
    const line = gmailTasksLocate(lines, indexes, item);
    if (line === -1) return -1;
    const wires = gmailTaskWires(lines[line], gmailTaskLinkChildren(lines, line, fenced), (target) =>
      this.gmailTaskResolveMail(target, item.path));
    const { dateText, config } = this.freshnessMemo;
    return gmailTasksLiveKind(lines[line], item, wires, dateText, config) === item.kind ? line : -1;
  }

  // Opens the item's note on its row. Returns a problem to show, or null.
  async gmailTasksOpen(item) {
    const { vault, workspace } = this.app;
    const file = vault.getAbstractFileByPath(item.path);
    if (!file) return `${item.path} not found`;
    const existing = findOpenMarkdownLeafByPath(this.app, item.path);
    const openEditor = existing && existing.view && existing.view.editor;
    // Check first, so a stale target never opens or switches a tab.
    const before = openEditor ? openEditor.getValue() : await vault.cachedRead(file);
    if (this.gmailTasksLiveLine(before, item) === -1) return GMAIL_TASKS_STALE_NOTICE;
    let view = null;
    if (existing) {
      view = await activateMarkdownLeaf(this.app, existing, { path: item.path });
    } else {
      const leaf = workspace.getLeaf("tab");
      await leaf.openFile(file);
      view = leaf.view;
    }
    const editor = view && view.editor;
    if (!editor) return `Could not open ${item.path}`;
    // The note may have changed while it was opening.
    const line = this.gmailTasksLiveLine(editor.getValue(), item);
    if (line === -1) return GMAIL_TASKS_STALE_NOTICE;
    editor.setCursor({ line, ch: 0 });
    if (typeof view.getMode === "function" && view.getMode() === "preview" &&
        typeof view.setEphemeralState === "function") {
      view.setEphemeralState({ line });
    } else if (!centerEditorViewOnPosition(getEditorViewFromEditor(editor), line, 0)) {
      scrollEditorIntoView(editor, line, 0);
    }
    focusEditor(editor);
    return null;
  }
}
