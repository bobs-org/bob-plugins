// "Task card: Agent" (Ctrl+Shift+A) from any line of a task. It opens the Agent
// Card when the task's most urgent agent needs Bryan or has finished, and the
// Agent stage otherwise. `319m` decides. The key never writes to a note and
// never launches an agent: only Enter on the stage does.

const TASK_AGENT_KEY_CHANGED = "Current note changed; no tasks were updated";
const TASK_AGENT_KEY_NO_CARD = "Could not open the Agent Card";

class BobNavigationHotkeysTaskAgentKeyMixin {
  // The editor's note as the key reads it, or null without one.
  taskAgentKeyPlace(editor) {
    const view = this.getActiveMarkdownView();
    const cursor = getEditorCursor(editor);
    if (!cursor || !view || view.editor !== editor || !view.file) return null;
    return { editor, path: view.file.path, content: String(editor.getValue() || ""), cursor };
  }

  // Whether the editor still shows the same text of the same note.
  taskAgentKeyHolds({ editor, path, content }) {
    const now = this.taskAgentKeyPlace(editor);
    return Boolean(now) && now.path === path && now.content === content;
  }

  // A picker, the Agent Card, or any other window that is open already.
  taskAgentKeyIsBusy() {
    const picker = this.activeBulletPropertyPicker;
    return Boolean(this.taskAgentKeyCard) || Boolean(picker && !isStaleRegisteredPicker(picker)) ||
      taskCardSpaceOpenPanel(typeof document === "undefined" ? null : document);
  }

  async openTaskAgentAtCursor(editor) {
    if (this.taskAgentKeyIsBusy()) return false;
    // Of two presses that overlap in a lookup, only the newest opens.
    const press = {};
    this.taskAgentKeyPress = press;
    const place = this.taskAgentKeyPlace(editor);
    if (!place) {
      new Notice("No active markdown note");
      return false;
    }
    const target = taskAgentKeyTarget(place.content, place.cursor.line, place.cursor.ch, taskCardAgentFolder(this.taskCardAgentTestOptions));
    if (target.kind === "none") {
      new Notice("No task on this line");
      return false;
    }
    if (target.kind === "run") return this.openTaskAgentRun(place, target);
    if (target.kind === "task") {
      const rawLine = splitMarkdownContent(place.content).lines[target.line];
      return this.landOnTaskAgent(place, { target: { path: place.path, line: target.line, rawLine } }, target.line);
    }
    let found;
    try {
      const discovery = discoverLinkPickerTargets(place.content, target.line, 0);
      found = await this.resolveLinkPickerTargets(place.path, discovery, { allowClosed: true });
    } catch (_error) {
      found = { error: "Task Link targets could not be read" };
    }
    if (this.taskAgentKeyPress !== press || this.taskCardPluginUnloading === true || this.taskAgentKeyIsBusy()) return false;
    if (!this.taskAgentKeyHolds(place)) {
      new Notice(TASK_AGENT_KEY_CHANGED);
      return false;
    }
    if (getEditorCursor(editor).line !== place.cursor.line) return false;
    if (found.error) {
      new Notice(found.error);
      return false;
    }
    return this.landOnTaskAgent(place, { target: found.targets[0], linked: true }, target.line);
  }

  // One run that the line itself names. Without its card nothing else opens: the
  // task's current run is another one.
  openTaskAgentRun(place, { pathPart, name, text }) {
    const api = taskCardAgentsApi(this.app);
    if (!api) {
      new Notice("Update Bob Ledger Tools to open the Agent Card");
      return false;
    }
    const entry = { pathPart, name, stem: pathPart.split("/").pop() };
    if (this.openTaskAgentCard(api, entry, { path: place.path, text })) return true;
    new Notice(TASK_AGENT_KEY_NO_CARD);
    return false;
  }

  // `stageLine` is where the picker needs the cursor: the headline, or the Task
  // Link that stands for it.
  landOnTaskAgent(place, request, stageLine) {
    const api = taskCardAgentsApi(this.app);
    const { target } = request;
    const runs = taskCardAgentRuns(api, target, taskCardAgentFolder(this.taskCardAgentTestOptions));
    const landing = taskAgentKeyLanding({ ...request, stageOn: taskCardAgentEnabled(this.taskCardAgentTestOptions) }, runs);
    if (landing.view === "card") {
      if (this.openTaskAgentCard(api, landing.entry, { path: target.path, text: target.rawLine })) return true;
      if (!landing.stage) {
        new Notice(TASK_AGENT_KEY_NO_CARD);
        return false;
      }
    } else if (!landing.view) {
      new Notice(landing.reason);
      return false;
    }
    return this.openTaskAgentStage(place, stageLine);
  }

  openTaskAgentCard(api, entry, { path, text }) {
    const card = {};
    this.taskAgentKeyCard = card;
    const closed = () => {
      if (this.taskAgentKeyCard === card) this.taskAgentKeyCard = null;
    };
    let modal = null;
    try {
      modal = api.open(entry, { path, text, onClose: closed });
    } catch (_error) {
      modal = null;
    }
    if (!modal) closed();
    return Boolean(modal);
  }

  // The picker works on the cursor's line, so the cursor goes there and comes
  // back when the picker closes, unless the note or the cursor has moved on.
  openTaskAgentStage(place, stageLine) {
    const { editor, cursor } = place;
    let onClosed = null;
    if (cursor.line !== stageLine) {
      setEditorCursorSafely(editor, stageLine, 0);
      const put = getEditorCursor(editor);
      onClosed = () => {
        onClosed = null;
        const now = getEditorCursor(editor);
        if (this.taskAgentKeyHolds(place) && put && now && now.line === put.line && now.ch === put.ch) {
          setEditorCursorSafely(editor, cursor.line, cursor.ch);
        }
      };
    }
    let opened = false;
    try {
      opened = this.openBulletPropertyPicker(editor, { initialTaskCardRow: "agent", onClosed: () => onClosed && onClosed() });
    } catch (_error) {
      new Notice("Could not open the Agent stage");
    }
    if (!this.activeBulletPropertyPicker && onClosed) onClosed();
    return Boolean(opened);
  }
}
