// Ctrl+Shift+T on the link a split left under a task. Only recognize the
// gesture here. Bob resolves the task, checks the row, and plans every edit.
function bringBackRequest(path, content, line, req) {
  if (req && !navReqIsCarried(req)) return null;
  const lines = content.split(/\r?\n/);
  const bullet = req ? `- ${reqBirthPeel(req.text)}` : lines[line];
  if (taskReqLinkOnlyBullet(bullet) === null) return null;
  const link = parseLinkPickerTaskLink(bullet);
  if (!link) return null;
  // A bullet inside a fence or beyond the end of a task is not its stub.
  if (!req) {
    const { live, parents, tasks } = taskMarkdownIndex(lines);
    if (!live[line]) return null;
    let parent = parents[line];
    while (parent != null && !tasks.has(parent)) parent = parents[parent];
    if (parent == null) return null;
  }
  return {
    source: { path: link.target || path, blockId: link.blockId },
    into: { path, line: line + 1 },
  };
}

function bringBackCounts({ notes, requirements, links_kept: links }) {
  const along = [];
  if (requirements) along.push(`${requirements} requirement${requirements === 1 ? "" : "s"}`);
  if (notes) along.push(`${notes} note${notes === 1 ? "" : "s"}`);
  return [
    along.length && `${along.join(" and ")} ${notes + requirements === 1 ? "comes" : "come"} along`,
    `${links} ${links === 1 ? "link still works" : "links still work"}`,
  ].filter(Boolean).join(" · ");
}

function bringBackDrop({ kind, name, value }) {
  if (kind === "schedule") return reviewShortDate(value);
  if (kind === "priority") {
    const { property } = loadFreshnessDecayPrioritySnapshot();
    const label = getBulletPropertyCurrentLabel(property, value);
    if (label && label !== value) return label;
  }
  return `${name} ${value}`.trim();
}

class BringBackModal extends Modal {
  constructor(app, check, settle) {
    super(app);
    this.check = check;
    this.settle = settle;
  }

  onOpen() {
    const { contentEl: card, modalEl, check } = this;
    modalEl.addClass("bob-bring-back-modal");
    card.addClass("bob-key-card");
    card.addClass("bob-bring-back");
    modalEl.setAttribute("aria-labelledby", "bob-bring-back-title");
    const head = card.createDiv({ cls: "bob-bring-back-head" });
    head.createSpan({
      cls: "bob-key-card-title", text: "Bring back", attr: { id: "bob-bring-back-title" },
    });
    const body = card.createDiv({ cls: "bob-bring-back-body" });
    if (check.ok) {
      const { task, home, dropped, renamed_block_ids: renames } = check.report;
      head.createSpan({ cls: "bob-bring-back-owner", text: home.owner?.title || home.path });
      this.row(body, "◯", "Task", task.title, task.block_id);
      body.createDiv({ cls: "bob-bring-back-mark", text: "↓", attr: { "aria-hidden": "true" } });
      const note = home.kind === "note";
      const words = taskReqListItemBody(home.text) || home.text;
      const title = taskReqCleanText(note ? words : taskReqParseCheckbox(words)?.rest || words).text;
      this.row(body, note ? "•" : "◇", note ? "Note" : "Requirement",
        note ? title : reqBirthPeel(title), home.block_id);
      const detail = body.createDiv({ cls: "bob-bring-back-detail" });
      detail.createDiv({ text: bringBackCounts(check.report) });
      for (const rename of renames) {
        detail.createDiv({ text: `^${rename.old_block_id} is now ^${rename.new_block_id}` });
      }
      if (dropped.length) {
        const list = new Intl.ListFormat("en").format(dropped.map(bringBackDrop));
        detail.createDiv({ cls: "bob-bring-back-drops", text: `Drops ${list}` });
      }
    } else {
      body.createDiv({ cls: "bob-bring-back-reason", text: check.message });
      if (check.error?.merge_works === true) {
        body.createDiv({ cls: "bob-bring-back-hint", text: "Use Ctrl+Shift+M on the task to merge it." });
      }
    }
    const footer = card.createDiv({ cls: "bob-key-card-footer bob-bring-back-actions" });
    if (check.ok) this.action(footer, "↵", "Bring back", true);
    const keep = this.action(footer, "esc", "Keep the task", false);
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      if (!check.ok || event.repeat || event.isComposing || event.ctrlKey ||
          event.metaKey || event.altKey || event.shiftKey) return;
      this.answer(event.target !== keep);
    });
  }

  row(body, mark, label, title, id) {
    const row = body.createDiv({ cls: "bob-bring-back-row" });
    row.createSpan({ cls: "bob-bring-back-mark", text: mark, attr: { "aria-label": label } });
    row.createSpan({ text: title });
    row.createSpan({ cls: "bob-bring-back-id", text: `^${id}` });
  }

  action(footer, key, label, confirm) {
    const button = footer.createEl("button", { cls: "mod-ghost", attr: { type: "button" } });
    button.createSpan({ cls: "bob-key-card-key", text: key });
    button.createSpan({ text: label });
    button.addEventListener("click", () => this.answer(confirm));
    return button;
  }

  answer(confirm) {
    this.confirmed = confirm && this.check.ok;
    this.close();
  }

  onClose() {
    this.settle(this.confirmed === true);
    this.contentEl.empty();
  }
}

class BobNavigationHotkeysBringBackMixin {
  async bringTaskBack(editor, content, request, req) {
    if (this.bringBackBusy) return true;
    this.bringBackBusy = true;
    try {
      const { path } = request.into;
      const stayed = () => {
        const view = this.getActiveMarkdownView();
        return view?.editor === editor && view.file?.path === path;
      };
      const check = await checkTaskDemote(this.app, request);
      if (["no-api", "desktop_only", "bob-not-found", "unsupported", "bad-version"].includes(check.code)) {
        new Notice(req ? NAV_REQ_CARRIED_COPY : "Stub only links a task — split a note with its own text instead");
        return false;
      }
      if (!stayed()) return false;
      if (editor.getValue() !== content) {
        new Notice(SEND_TASK_STALE_MESSAGE);
        return false;
      }
      const confirmed = await new Promise((resolve) => new BringBackModal(this.app, check, resolve).open());
      if (!confirmed) return true;
      if (!stayed() || editor.getValue() !== content) {
        new Notice(SEND_TASK_STALE_MESSAGE);
        return false;
      }
      const filed = await runTaskDemote(this.app, request, check.report);
      if (!filed.ok) {
        showTaskMergeNotice(this, filed.message, filed.undo);
        return false;
      }
      const { home, rows } = filed.report;
      const line = home.line - 1;
      await this.waitForFiledLine(home.path, line, rows[0]);
      showTaskMergeNotice(this, `Brought back ^${home.block_id}`, filed.undo, {
        successMessage: "Undid bring back", failureLabel: "Could not undo bring back",
      });
      if (stayed()) {
        const at = findFiledLine(editor.getValue(), line, rows[0]);
        if (at !== null) editor.setCursor(at, 0);
      }
      return true;
    } finally {
      this.bringBackBusy = false;
    }
  }
}
