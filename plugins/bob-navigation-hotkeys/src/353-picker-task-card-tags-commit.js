// Task Card Tags commit: one guarded write per note for a staged draft.
// Mirrors applyTaskCardThemeChoice's generation lock, then splices only the
// target lines through an editor transaction or Vault.process. Never relocates
// a Task Link ledger. A tag alone never stamps freshness or changes the lane:
// only a new `#agent` does, together with a missing block ID, and then bob
// links the task in today's note (319k).

function taskCardTagsBuiltinReport() {
  const catalog = typeof taskLineTagsBuiltinCatalog === "function"
    ? taskLineTagsBuiltinCatalog()
    : { entries: [] };
  return {
    schema_version: 1,
    tags: (catalog.entries || []).map((entry) => ({
      name: entry.name,
      tag: entry.tag || `#${entry.name}`,
      group: entry.group == null ? null : entry.group,
      listed: true,
      reserved: entry.name !== "hide",
    })),
  };
}

function taskCardTagsLocateLine(lines, before, preferred, claimed) {
  const want = String(before || "");
  const taken = claimed instanceof Set ? claimed : new Set();
  const index = Number.isInteger(preferred) ? preferred : -1;
  if (index >= 0 && index < lines.length && lines[index] === want && !taken.has(index)) {
    return index;
  }
  const hits = [];
  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    if (lines[cursor] === want && !taken.has(cursor)) hits.push(cursor);
  }
  return hits.length === 1 ? hits[0] : -1;
}

function taskCardTagsLineGainedHide(before, after) {
  if (typeof taskLineTagsRead !== "function" || typeof taskCardTagsHasEffectiveHide !== "function") {
    return false;
  }
  const catalog = typeof taskLineTagsBuiltinCatalog === "function"
    ? taskLineTagsBuiltinCatalog()
    : { entries: [] };
  const beforeTags = taskLineTagsRead(String(before || ""), catalog);
  const afterTags = taskLineTagsRead(String(after || ""), catalog);
  return !taskCardTagsHasEffectiveHide(beforeTags) && taskCardTagsHasEffectiveHide(afterTags);
}

function taskCardTagsPresentNames(line) {
  if (typeof taskLineTagsRead !== "function") return [];
  const catalog = typeof taskLineTagsBuiltinCatalog === "function"
    ? taskLineTagsBuiltinCatalog()
    : { entries: [] };
  const tags = taskLineTagsRead(String(line || ""), catalog);
  const names = [];
  const seen = new Set();
  for (const entry of tags.present || []) {
    const key = String(entry && entry.name || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(entry.name);
  }
  return names;
}

function taskCardTagsCommitNotice(written, skips) {
  const added = [];
  const removed = [];
  const seenAdd = new Set();
  const seenRemove = new Set();
  for (const edit of Array.isArray(written) ? written : []) {
    const before = new Set(taskCardTagsPresentNames(edit.before).map((name) => name.toLowerCase()));
    const afterNames = taskCardTagsPresentNames(edit.after);
    const after = new Set(afterNames.map((name) => name.toLowerCase()));
    for (const name of afterNames) {
      const key = name.toLowerCase();
      if (!before.has(key) && !seenAdd.has(key)) {
        seenAdd.add(key);
        added.push(name);
      }
    }
    for (const name of taskCardTagsPresentNames(edit.before)) {
      const key = name.toLowerCase();
      if (!after.has(key) && !seenRemove.has(key)) {
        seenRemove.add(key);
        removed.push(name);
      }
    }
  }
  const parts = [
    ...added.map((name) => `#${name} added`),
    ...removed.map((name) => `#${name} removed`),
  ];
  const seenSkip = new Set();
  for (const skip of Array.isArray(skips) ? skips : []) {
    if (!skip) continue;
    const reason = String(skip.reason || "").trim();
    const tag = String(skip.tag || skip.name || "").trim();
    const label = tag && reason
      ? `skipped ${tag.startsWith("#") ? tag : `#${tag}`} (${reason})`
      : reason
        ? `skipped ${reason}`
        : "";
    if (!label || seenSkip.has(label)) continue;
    seenSkip.add(label);
    parts.push(label);
  }
  return parts.length > 0 ? `🏷 ${parts.join(" · ")}` : "🏷 nothing to apply";
}

function taskCardTagsPlanSkips(plan) {
  const skips = [];
  for (const edit of Array.isArray(plan) ? plan : []) {
    if (!edit) continue;
    if (edit.refusal) {
      skips.push({
        path: edit.path,
        line: edit.line,
        reason: edit.refusal,
        tag: null,
      });
    }
    for (const change of Array.isArray(edit.skippedChanges) ? edit.skippedChanges : []) {
      skips.push({
        path: edit.path,
        line: edit.line,
        tag: change.tag || (change.name ? `#${change.name}` : null),
        reason: change.reason,
      });
    }
  }
  return skips;
}

function taskCardTagsActionableEdits(plan) {
  return (Array.isArray(plan) ? plan : []).filter(
    (edit) => edit && edit.before !== edit.after && !edit.refusal,
  );
}

// The edits that could newly arm their task. Every other draft skips the TODO
// check, including its note reads.
function taskCardTagsArmingEdits(edits) {
  return (Array.isArray(edits) ? edits : []).filter(
    (edit) => edit && agentTodoLineArms(edit.before, edit.after),
  );
}

// The final bytes of one note, or null when a target line is not where the
// draft left it. The only place that places edits, so the TODO card and the
// write always talk about the same text.
function taskCardTagsSplice(content, path, group) {
  const { lines, lineEnding } = splitMarkdownContent(content);
  const nextLines = lines.slice();
  const claimed = new Set();
  const written = [];
  const minted = group.filter(({ arming }) => arming && arming.mints);
  if (minted.length) {
    // An ID planned from an older copy of the note can be taken by now.
    const used = taskCardAgentUsedIds(content, path);
    if (minted.some(({ arming }) => used.has(arming.blockId))) return null;
  }
  for (const edit of group) {
    const index = taskCardTagsLocateLine(nextLines, edit.before, edit.line, claimed);
    if (index < 0) return null;
    claimed.add(index);
    nextLines[index] = edit.after;
    written.push({ ...edit, path, line: index });
  }
  return { path, content, nextContent: nextLines.join(lineEnding), written };
}

function taskCardTagsTodoRequest(splices) {
  const request = { gesture: "arm", before: {}, after: {}, targets: [] };
  for (const { path, content, nextContent, written } of splices) {
    request.before[path] = content;
    request.after[path] = nextContent;
    for (const { line } of written) {
      const at = { path, line: line + 1 };
      request.targets.push({ before: at, after: at });
    }
  }
  return request;
}

function taskCardTagsLandedKeys(picker, model) {
  const landed = new Set();
  const source = model || (picker && picker.taskCardTagsStageModel);
  if (source && Array.isArray(source._targets)) {
    for (const target of source._targets) {
      if (!target || target.landed !== true) continue;
      const path = typeof normalizeVaultRelativePath === "function"
        ? normalizeVaultRelativePath(target.path || "")
        : String(target.path || "");
      landed.add(`${path}\0${target.line}`);
    }
  }
  if (picker && Number.isInteger(picker.reviewLineIndex)) {
    const path = typeof normalizeVaultRelativePath === "function"
      ? normalizeVaultRelativePath(picker.filePath || "")
      : String(picker.filePath || "");
    landed.add(`${path}\0${picker.reviewLineIndex}`);
  }
  return landed;
}

function taskCardTagsEditKey(edit, defaultPath) {
  const path = typeof normalizeVaultRelativePath === "function"
    ? normalizeVaultRelativePath(edit && edit.path || defaultPath || "")
    : String(edit && edit.path || defaultPath || "");
  return `${path}\0${edit && edit.line}`;
}

class BulletPropertyPickerTaskCardTagsCommitMixin extends FilteredPickerModal {
  taskCardTagsCommitReport() {
    try {
      const ledger = typeof this.getTaskCardLedgerApi === "function"
        ? this.getTaskCardLedgerApi()
        : null;
      const api = ledger && ledger.taskTags;
      if (api && typeof api.snapshot === "function") {
        const snapshot = api.snapshot();
        if (snapshot && Array.isArray(snapshot.tags)) return snapshot;
        if (snapshot && snapshot.report && Array.isArray(snapshot.report.tags)) {
          return snapshot.report;
        }
      }
    } catch (_error) {
      // Fall through to the picker-held report or built-in catalog.
    }
    if (this.taskCardTagsReport && Array.isArray(this.taskCardTagsReport.tags)) {
      return this.taskCardTagsReport;
    }
    return taskCardTagsBuiltinReport();
  }

  currentTaskCardTagsCommitModel(options = {}) {
    if (this.taskCardTagsStageModel && this.taskCardTagsStageModel.editPlan) {
      return this.taskCardTagsStageModel;
    }
    const content = typeof this.getEditorContent === "function"
      ? String(this.getEditorContent() || "")
      : String(this.editor && typeof this.editor.getValue === "function" ? this.editor.getValue() || "" : "");
    const session = typeof taskCardSessionContext === "function"
      ? taskCardSessionContext({
          content,
          cursorLine: this.cursor && this.cursor.line,
          lineText: this.lineText,
          taskSession: this.taskSession,
          linkSession: this.linkSession,
        })
      : { targets: [] };
    const defaultPath = typeof this.filePath === "string" ? this.filePath : "";
    const targets = (session.targets || []).map((target) => ({
      path: target.path || defaultPath,
      line: target.line,
      rawLine: target.rawLine,
      noteText: target.content || target.noteText || content,
      closed: target.closed === true,
      inbox: this.taskCardAgentInInbox(target.path || defaultPath),
      landed: Number.isInteger(this.reviewLineIndex) && target.line === this.reviewLineIndex,
    }));
    const origin = this.reviewOrigin;
    const review = origin
      ? { hasLanding: true, tier: origin.tier || origin.landingTier || "" }
      : {};
    const effectiveClock = options && typeof options.effectiveClock === "function"
      ? options.effectiveClock
      : undefined;
    return typeof buildTaskCardTagsStageModel === "function"
      ? buildTaskCardTagsStageModel({
          report: this.taskCardTagsCommitReport(),
          targets,
          review,
          effectiveClock,
          arming: this.taskCardTagsArming(),
        })
      : null;
  }

  // What a new `#agent` does to each target. The stage asks again on every
  // key, so today's answer is kept for as long as its draft lives.
  taskCardTagsArming() {
    const answers = new Map();
    return ({ path, line, rawLine, noteText }, used) => {
      const key = `${path}\0${line}`;
      if (!answers.has(key)) answers.set(key, taskCardAgentToday(this.app, { path, line, contents: noteText }));
      return taskCardAgentArming({ rawLine, today: answers.get(key), used, stamps: this.taskCardAgentStampsFor(path) });
    };
  }

  taskCardTagsEditorForPath(path) {
    const want = typeof normalizeVaultRelativePath === "function"
      ? normalizeVaultRelativePath(path || "")
      : String(path || "");
    const self = typeof normalizeVaultRelativePath === "function"
      ? normalizeVaultRelativePath(this.filePath || "")
      : String(this.filePath || "");
    if (
      want &&
      self &&
      want === self &&
      this.editor &&
      typeof this.editor.getValue === "function"
    ) {
      return this.editor;
    }
    const plugin = this.plugin;
    if (plugin && typeof plugin.getOpenMarkdownEditorForPath === "function") {
      return plugin.getOpenMarkdownEditorForPath(path)
        || plugin.getOpenMarkdownEditorForPath(want)
        || null;
    }
    return null;
  }

  async applyTaskCardTagsClearAll() {
    const model = this.currentTaskCardTagsCommitModel();
    if (!model || model.available !== true) {
      new Notice((model && model.unavailableReason) || "Tags editing is unavailable");
      return false;
    }
    const next = typeof taskCardTagsClearAllPresent === "function"
      ? taskCardTagsClearAllPresent(model)
      : model;
    return await this.applyTaskCardTagsDraft(next && next.editPlan, { model: next });
  }

  async applyTaskCardTagsDraft(plan, options = {}) {
    if (this.taskCardTagsCommitInFlight) {
      return false;
    }
    this.taskCardTagsCommitInFlight = true;
    const commitGeneration = (this.taskCardTagsCommitGeneration || 0) + 1;
    this.taskCardTagsCommitGeneration = commitGeneration;
    const isCurrent = () =>
      this.taskCardTagsCommitGeneration === commitGeneration && this.pickerOpen;
    this.taskCardTagsLastHideAdded = false;
    this.taskCardTagsLastPulled = false;
    try {
      const edits = taskCardTagsActionableEdits(plan);
      const skips = taskCardTagsPlanSkips(plan);
      if (edits.length === 0) {
        new Notice(taskCardTagsCommitNotice([], skips));
        if (!isCurrent()) return false;
        if (this.reviewOrigin && typeof this.settleReviewOrigin === "function") {
          await this.settleReviewOrigin("tags", { hideAdded: false });
        }
        if (isCurrent()) this.close();
        return true;
      }
      const model = options && options.model || this.taskCardTagsStageModel || null;
      // The stage asks before it gets here. Ask for any other caller, and
      // before the inbox route prompt either way.
      const todos = options.todos || await this.confirmTaskCardTagsTodos(edits);
      if (!isCurrent() || todos.confirmed !== true) return false;
      const write = async () =>
        this.writeTaskCardTagsPlan(edits, skips, model, isCurrent, todos.approval);
      const action = { label: "apply tags" };
      let result = false;
      if (typeof this.runInboxRoutedCommit === "function") {
        result = await this.runInboxRoutedCommit(action, write);
      } else {
        result = await write();
      }
      if (!isCurrent()) return false;
      if (result !== true) return false;
      if (this.reviewOrigin && typeof this.settleReviewOrigin === "function") {
        const hideAdded = this.taskCardTagsLastHideAdded === true;
        await this.settleReviewOrigin(this.taskCardTagsLastPulled && !hideAdded ? "link-today" : "tags", { hideAdded });
      }
      if (isCurrent()) this.close();
      return true;
    } finally {
      if (this.taskCardTagsCommitGeneration === commitGeneration) {
        this.taskCardTagsCommitInFlight = false;
      }
    }
  }

  // Edits by note, in draft order. An edit without a path goes to `skips`.
  groupTaskCardTagsEdits(edits, skips = []) {
    const defaultPath = typeof this.filePath === "string" ? this.filePath : "";
    const groups = new Map();
    for (const edit of edits) {
      const path = typeof normalizeVaultRelativePath === "function"
        ? normalizeVaultRelativePath(edit.path || defaultPath)
        : String(edit.path || defaultPath || "");
      if (!path) {
        skips.push({ path: edit.path, line: edit.line, reason: "Task changed; reopen the card" });
        continue;
      }
      if (!groups.has(path)) groups.set(path, []);
      groups.get(path).push(edit);
    }
    return groups;
  }

  // One reader per card: the footer, the card and the recheck scan each note
  // version once.
  taskCardTodoReader() {
    if (!this.taskCardTodoRead) this.taskCardTodoRead = agentTodoReaderForApp(this.app);
    return this.taskCardTodoRead;
  }

  async readTaskCardTagsNote(path) {
    const editor = this.taskCardTagsEditorForPath(path);
    if (editor && typeof editor.getValue === "function") return String(editor.getValue() || "");
    try {
      const { vault } = this.app;
      const file = vault.getAbstractFileByPath(path);
      return file ? String(await vault.read(file)) : null;
    } catch (_error) {
      return null;
    }
  }

  // Ask about the notes as they are now, before any of them is written. A
  // note that cannot be read or placed gets no approval, so the write below
  // reports it as changed.
  async confirmTaskCardTagsTodos(edits) {
    const splices = [];
    if (taskCardTagsArmingEdits(edits).length > 0) {
      for (const [path, group] of this.groupTaskCardTagsEdits(edits)) {
        if (taskCardTagsArmingEdits(group).length === 0) continue;
        const content = await this.readTaskCardTagsNote(path);
        const splice = content === null ? null : taskCardTagsSplice(content, path, group);
        if (splice) splices.push(splice);
      }
    }
    const todos = await agentTodoConfirm(this.app, taskCardTagsTodoRequest(splices), {
      openingKeys: ["Enter"],
      read: this.taskCardTodoReader(),
    });
    if (!todos.confirmed) this.focusTaskCardDraft();
    return todos;
  }

  focusTaskCardDraft() {
    try {
      if (this.pickerOpen && this.inputEl) this.inputEl.focus();
    } catch (_error) {
      // The draft is still there without focus.
    }
  }

  // Runs on the exact bytes about to land. A TODO that arrived after the
  // check, on a counted task or a clean one, sends the note back as changed.
  taskCardTagsTodosHold(splice, approval) {
    return taskCardTagsArmingEdits(splice.written).length === 0 ||
      agentTodoVerify(this.app, approval, taskCardTagsTodoRequest([splice]), { read: this.taskCardTodoReader() });
  }

  // What the draft would arm, for the footer. Unknown shows nothing.
  taskCardTagsTodoSummary(model) {
    try {
      const splices = [];
      const edits = taskCardTagsActionableEdits(model && model.editPlan);
      if (taskCardTagsArmingEdits(edits).length === 0) return "";
      const targets = Array.isArray(model._targets) ? model._targets : [];
      for (const [path, group] of this.groupTaskCardTagsEdits(edits)) {
        const arming = taskCardTagsArmingEdits(group);
        if (arming.length === 0) continue;
        const editor = this.taskCardTagsEditorForPath(path);
        const target = targets[arming[0].targetIndex];
        const content = editor && typeof editor.getValue === "function"
          ? String(editor.getValue() || "")
          : target ? target.noteText : "";
        const splice = taskCardTagsSplice(content, path, group);
        if (splice) splices.push(splice);
      }
      return agentTodoSummary(agentTodoReview(taskCardTagsTodoRequest(splices), this.taskCardTodoReader()));
    } catch (_error) {
      return "";
    }
  }

  async writeTaskCardTagsPlan(edits, skips, model, isCurrent = () => true, approval = null) {
    if (!isCurrent()) return false;
    const defaultPath = typeof this.filePath === "string" ? this.filePath : "";
    const groups = this.groupTaskCardTagsEdits(edits, skips);
    const written = [];
    let stale = false;
    for (const [path, group] of groups) {
      if (!isCurrent()) return false;
      const result = await this.writeTaskCardTagsNote(path, group, isCurrent, approval);
      if (!isCurrent() || (result && result.reason === "late")) {
        return false;
      }
      if (result.status === "stale") {
        stale = true;
        skips.push({ path, reason: "Task changed; reopen the card" });
        continue;
      }
      if (result.status === "failed") {
        skips.push({ path, reason: result.reason || "Could not write the tags; nothing was written" });
        continue;
      }
      if (Array.isArray(result.written)) written.push(...result.written);
    }
    if (written.length === 0) {
      new Notice(stale ? "Task changed; reopen the card" : taskCardTagsCommitNotice([], skips));
      return stale ? false : true;
    }
    const landed = taskCardTagsLandedKeys(this, model);
    const isLanded = (edit) => edit.landed === true || landed.has(taskCardTagsEditKey(edit, defaultPath));
    this.taskCardTagsLastHideAdded = written.some((edit) =>
      taskCardTagsLineGainedHide(edit.before, edit.after) && isLanded(edit));
    this.taskCardTagsLastPulled = written.some((edit) => edit.arming && edit.arming.stamp && isLanded(edit));
    await this.announceTaskCardAgentToday([taskCardTagsCommitNotice(written, skips)], written.filter(({ arming }) => arming));
    return true;
  }

  async writeTaskCardTagsNote(path, group, isCurrent = () => true, approval = null) {
    const editor = this.taskCardTagsEditorForPath(path);
    if (editor && typeof editor.getValue === "function") {
      return this.writeTaskCardTagsEditorNote(editor, path, group, approval);
    }
    if (!isCurrent()) return { status: "failed", reason: "late" };
    return await this.writeTaskCardTagsVaultNote(path, group, isCurrent, approval);
  }

  writeTaskCardTagsEditorNote(editor, path, group, approval = null) {
    const content = String(editor.getValue() || "");
    const splice = taskCardTagsSplice(content, path, group);
    if (!splice || !this.taskCardTagsTodosHold(splice, approval)) {
      return { status: "stale" };
    }
    const { nextContent, written } = splice;
    if (nextContent === content) {
      return { status: "ok", written: [] };
    }
    const cursor = typeof editor.getCursor === "function"
      ? editor.getCursor()
      : this.cursor;
    const applied = typeof applyEditorContentTransaction === "function"
      ? applyEditorContentTransaction(
          editor,
          content,
          nextContent,
          cursor && Number.isInteger(cursor.line)
            ? { line: cursor.line, ch: cursor.ch }
            : null,
        )
      : false;
    if (!applied) {
      return { status: "failed", reason: "Could not write the tags; nothing was written" };
    }
    return { status: "ok", written };
  }

  async writeTaskCardTagsVaultNote(path, group, isCurrent = () => true, approval = null) {
    const app = this.app || (this.plugin && this.plugin.app) || null;
    const vault = app && app.vault;
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path)
      : null;
    if (!file || typeof vault.process !== "function") {
      return { status: "failed", reason: "Could not write the tags; nothing was written" };
    }
    let status = "failed";
    let written = [];
    await vault.process(file, (data) => {
      if (!isCurrent()) {
        status = "failed";
        written = [];
        return data;
      }
      const splice = taskCardTagsSplice(String(data || ""), path, group);
      if (!splice || !this.taskCardTagsTodosHold(splice, approval)) {
        status = "stale";
        written = [];
        return data;
      }
      status = "ok";
      written = splice.written;
      return splice.nextContent;
    });
    if (!isCurrent()) {
      return { status: "failed", reason: "late" };
    }
    return { status, written, reason: status === "failed" ? "Could not write the tags; nothing was written" : null };
  }
}
