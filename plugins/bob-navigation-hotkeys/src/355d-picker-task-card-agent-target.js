// Where the Agent stage's task lives. On a task, that is the note on screen.
// On a Task Link with one target it is the target's own note, which can be
// open in another tab or only on disk. The link's line is never written.

const TASK_CARD_AGENT_CHANGED = "This note changed. Check and press Enter again.";
const TASK_CARD_AGENT_LOST = "This task moved or changed. Reopen the card";

class BulletPropertyPickerTaskCardAgentTargetMixin extends FilteredPickerModal {
  // The editor that holds the task's note, or null when it is only on disk.
  taskCardAgentEditor({ path }) {
    return this.isLinkSession() ? this.taskCardTagsEditorForPath(path) : this.editor;
  }

  taskCardAgentInInbox(path) {
    const { plugin } = this;
    return Boolean(plugin && typeof plugin.isInboxNotePath === "function" && plugin.isInboxNotePath(path));
  }

  // Tasks in a daily note never carry a freshness stamp.
  taskCardAgentStampsFor(path) {
    return canonicalRecoveryDailyDate(path) ? null : taskCardAgentStamps(this.plugin);
  }

  taskCardAgentFile({ path }) {
    const vault = this.app && this.app.vault;
    return (vault && vault.getAbstractFileByPath(path)) || null;
  }

  // The note and task to open the stage on. Nothing is read from disk here:
  // the card has just done that, and the stage reads again behind the paint.
  openTaskCardAgentNote(target) {
    if (!this.isLinkSession()) return { contents: this.getEditorContent(), target, place: null };
    const editor = this.taskCardAgentEditor(target);
    const contents = editor ? String(editor.getValue() || "") : String(this.linkSession.resolved[0].content);
    return {
      contents, target: taskCardAgentRelocate(contents, target),
      place: { path: target.path, name: getVaultPathBasenameWithoutExtension(target.path) },
    };
  }

  // The note as it is now, or null when it is gone. An editor is newer than
  // the disk. Without one, this is what the last read from disk brought.
  readTaskCardAgentNote(stage = this.taskCardAgent) {
    if (!this.isLinkSession()) return this.getEditorContent();
    const { target } = stage.session;
    if (!this.taskCardAgentFile(target)) return null;
    const editor = this.taskCardAgentEditor(target);
    if (editor) stage.disk = String(editor.getValue() || "");
    return stage.disk;
  }

  // Read a linked note that has no editor. A note that can't be read counts as
  // gone until the next read. Never throws.
  async pullTaskCardAgentNote(stage = this.taskCardAgent) {
    if (!this.isLinkSession()) return;
    const { target } = stage.session;
    if (this.taskCardAgentEditor(target)) return;
    const pull = {};
    stage.pull = pull;
    let contents = null;
    try {
      const file = this.taskCardAgentFile(target);
      contents = file ? String(await this.app.vault.read(file)) : null;
    } catch (_error) {
      contents = null;
    }
    // A slow read must not replace a newer one.
    if (stage.pull === pull) stage.disk = contents;
  }

  // The preview reads the disk, so an editor's unsaved text goes there first.
  async saveTaskCardAgentNote({ contents, target }) {
    const file = this.taskCardAgentFile(target);
    if (!file) return false;
    const { vault, workspace } = this.app;
    // The editor may hold CRLF as LF.
    const plain = (text) => String(text).replace(/\r\n/g, "\n");
    const isSaved = async () => plain(await vault.read(file)) === plain(contents);
    if (await isSaved()) return true;
    const editor = this.taskCardAgentEditor(target);
    const leaves = workspace && workspace.getLeavesOfType ? workspace.getLeavesOfType("markdown") : [];
    const leaf = editor && leaves.find(({ view }) => view && view.editor === editor);
    if (!leaf || typeof leaf.view.save !== "function") return false;
    await leaf.view.save();
    return isSaved();
  }

  // Tell what was written, and where today's note links the newly tagged
  // `tasks`, `[{ path, arming }]`. Their notes are saved first, because bob
  // reads the tag from disk. The card doesn't wait for bob. The notice does, so
  // it can name the Pomodoro.
  async announceTaskCardAgentToday(words, tasks) {
    if (!tasks.length || !taskCardAgentTodayApi(this.app)) {
      new Notice(words.join(" · "));
      return;
    }
    const saved = new Map();
    for (const path of new Set(tasks.map((task) => task.path))) {
      const contents = await this.readTaskCardTagsNote(path);
      saved.set(path, contents !== null &&
        await this.saveTaskCardAgentNote({ contents, target: { path } }).catch(() => false));
    }
    void taskCardAgentLinkToday(this.app, tasks.map(({ path, arming }) => (
      { path, blockId: arming.blockId, today: arming.today, saved: saved.get(path) }
    ))).then((links) => new Notice([...words, taskCardAgentTodaySummary(links)].filter(Boolean).join(" · ")));
  }

  // One undo step in an editor. A note that is only on disk has no undo
  // history, so there the guards run again inside the write, on the very text
  // it replaces. `holds()` says why when it refuses.
  async writeTaskCardAgentNote({ contents, target }, plan, holds) {
    const editor = this.taskCardAgentEditor(target);
    if (!holds()) return false;
    if (editor) {
      const applied = taskCardAgentWrite(editor, contents, plan);
      if (!applied) new Notice("Could not update the task");
      return applied;
    }
    if (contents === plan.updated) return true;
    const stage = this.taskCardAgent;
    let written = false;
    try {
      await this.app.vault.process(this.taskCardAgentFile(target), (data) => {
        stage.disk = String(data);
        written = holds(stage.disk);
        return written ? plan.updated : data;
      });
    } catch (error) {
      console.error("[bob-navigation-hotkeys] Agent write failed", error);
      new Notice("Could not update the task");
      return false;
    }
    return written;
  }

  // Put the caret in the recipe, in the task's own note.
  async showTaskCardAgentRecipe({ target }, { updated, cursor }) {
    let { editor } = this;
    let at = cursor;
    let onTask = false;
    if (this.isLinkSession() && normalizeVaultRelativePath(this.filePath) !== target.path) {
      const file = this.taskCardAgentFile(target);
      const failed = `Could not open ${target.path}`;
      if (!file) new Notice(failed);
      if (!file || !(await this.plugin.openMarkdownFileWithLeafReuse(file, failed))) return;
      await this.plugin.ensureGoToTaskEditingLeaf(file);
      const view = this.plugin.getActiveMarkdownView();
      if (!view || !view.editor || !view.file || view.file.path !== target.path) return;
      ({ editor } = view);
      const now = String(editor.getValue() || "");
      if (now !== updated.replace(/\r\n/g, "\n")) {
        // It changed while it opened. The task itself is still a good place.
        const task = taskCardAgentRelocate(now, target);
        if (!task) return;
        at = { line: task.line, ch: 0 };
        onTask = true;
      }
    }
    if (editor.focus) editor.focus();
    setEditorCursorSafely(editor, at.line, at.ch);
    if (onTask && holdTaskHeadlineIfTask(this.plugin, editor, at.line)) return;
    if (editor !== this.editor && editor.scrollIntoView) editor.scrollIntoView({ from: at, to: at }, true);
  }
}
