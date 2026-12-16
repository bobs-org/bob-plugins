// Task Card Tags commit: one guarded write per note for a staged draft.
// Mirrors applyTaskCardThemeChoice's generation lock, then splices only the
// target lines through an editor transaction or Vault.process. Never stamps
// freshness, relocates a Task Link ledger, or changes lane/status.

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
        })
      : null;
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
      const write = async () => this.writeTaskCardTagsPlan(edits, skips, model, isCurrent);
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
        await this.settleReviewOrigin("tags", {
          hideAdded: this.taskCardTagsLastHideAdded === true,
        });
      }
      if (isCurrent()) this.close();
      return true;
    } finally {
      if (this.taskCardTagsCommitGeneration === commitGeneration) {
        this.taskCardTagsCommitInFlight = false;
      }
    }
  }

  async writeTaskCardTagsPlan(edits, skips, model, isCurrent = () => true) {
    if (!isCurrent()) return false;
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
    const written = [];
    let stale = false;
    for (const [path, group] of groups) {
      if (!isCurrent()) return false;
      const result = await this.writeTaskCardTagsNote(path, group, isCurrent);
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
    this.taskCardTagsLastHideAdded = written.some((edit) => {
      if (!taskCardTagsLineGainedHide(edit.before, edit.after)) return false;
      if (edit.landed === true) return true;
      return landed.has(taskCardTagsEditKey(edit, defaultPath));
    });
    new Notice(taskCardTagsCommitNotice(written, skips));
    return true;
  }

  async writeTaskCardTagsNote(path, group, isCurrent = () => true) {
    const editor = this.taskCardTagsEditorForPath(path);
    if (editor && typeof editor.getValue === "function") {
      return this.writeTaskCardTagsEditorNote(editor, path, group);
    }
    if (!isCurrent()) return { status: "failed", reason: "late" };
    return await this.writeTaskCardTagsVaultNote(path, group, isCurrent);
  }

  writeTaskCardTagsEditorNote(editor, path, group) {
    const content = String(editor.getValue() || "");
    const split = typeof splitMarkdownContent === "function"
      ? splitMarkdownContent(content)
      : { lines: content.split(/\r?\n/), lineEnding: content.includes("\r\n") ? "\r\n" : "\n" };
    const nextLines = split.lines.slice();
    const claimed = new Set();
    const written = [];
    for (const edit of group) {
      const index = taskCardTagsLocateLine(nextLines, edit.before, edit.line, claimed);
      if (index < 0) {
        return { status: "stale" };
      }
      claimed.add(index);
      nextLines[index] = edit.after;
      written.push({
        ...edit,
        path,
        line: index,
        before: edit.before,
        after: edit.after,
      });
    }
    const nextContent = nextLines.join(split.lineEnding);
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

  async writeTaskCardTagsVaultNote(path, group, isCurrent = () => true) {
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
      const content = String(data || "");
      const split = typeof splitMarkdownContent === "function"
        ? splitMarkdownContent(content)
        : { lines: content.split(/\r?\n/), lineEnding: content.includes("\r\n") ? "\r\n" : "\n" };
      const nextLines = split.lines.slice();
      const claimed = new Set();
      const applied = [];
      for (const edit of group) {
        const index = taskCardTagsLocateLine(nextLines, edit.before, edit.line, claimed);
        if (index < 0) {
          status = "stale";
          written = [];
          return data;
        }
        claimed.add(index);
        nextLines[index] = edit.after;
        applied.push({
          ...edit,
          path,
          line: index,
          before: edit.before,
          after: edit.after,
        });
      }
      status = "ok";
      written = applied;
      return nextLines.join(split.lineEnding);
    });
    if (!isCurrent()) {
      return { status: "failed", reason: "late" };
    }
    return { status, written, reason: status === "failed" ? "Could not write the tags; nothing was written" : null };
  }
}
