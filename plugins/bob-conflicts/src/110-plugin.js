const CONFLICTS_RECEIPT_MS = 10 * 1000;

class BobConflictsSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Bob executable")
      .setDesc("Absolute path to bob. Leave blank to find it automatically.")
      // bob-text: literal bob executable path
      .addText((input) => {
        input.setPlaceholder("~/.cargo/bin/bob").setValue(this.plugin.settings.bobPath);
        input.inputEl.addEventListener("change", () => this.plugin.configure({ bobPath: input.getValue().trim() }));
      });
  }
}

class BobConflictsPlugin extends Plugin {
  async onload() {
    const data = await this.loadData();
    this.settings = { bobPath: typeof data?.bobPath === "string" ? data.bobPath : "" };
    this.card = null;
    this.source = this.createSource();
    if (!this.source) return;

    this.chip = this.addStatusBarItem();
    this.chip.classList.add("bob-conflicts-chip", "mod-clickable", "is-hidden");
    this.chip.setAttribute("role", "button");
    this.chip.tabIndex = 0;
    this.registerDomEvent(this.chip, "click", () => this.open({ which: "first" }));
    this.registerDomEvent(this.chip, "keydown", (event) => {
      if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      void this.open({ which: "first" });
    });
    this.source.subscribe(() => conflictsPaintChip(this.chip, conflictsChip(this.source, this.now())));

    this.addCommand({ id: "open-first", name: "Open conflicts", callback: () => this.open({ which: "first" }) });
    this.addCommand({ id: "open-last", name: "Open the last conflict", callback: () => this.open({ which: "last" }) });
    this.addCommand({
      id: "recently-removed", name: "Show recently removed tasks", callback: () => this.open({ mode: "removed" }),
    });
    this.addCommand({ id: "undo-last-answer", name: "Undo the last answer", callback: () => this.undoLast() });
    this.registerObsidianProtocolHandler("bob-conflicts", ({ id }) => this.openUri(id));
    this.addSettingTab(new BobConflictsSettings(this.app, this));
    this.registerKeys();
    this.markNotes();
    this.watch();
  }

  now() {
    return new Date();
  }

  // Null without a local vault or a way to run programs.
  createSource() {
    const vault = this.app.vault.adapter.getBasePath?.();
    const { execFile } = conflictsOptionalModule("child_process") || {};
    if (!vault || !execFile) return null;
    const fs = conflictsOptionalModule("fs");
    const home = conflictsOptionalModule("os")?.homedir() || "";
    const bobPath = () => conflictsBobPath({
      configured: this.settings.bobPath,
      ledger: () => this.app.plugins?.plugins?.["bob-ledger-tools"]?.api?.stats?.bobPath?.(),
      home,
      exists: (path) => fs.existsSync(path),
    });
    return new ConflictSource({ run: conflictsRunner({ vault, bobPath, home, env: process.env, execFile }) });
  }

  registerKeys() {
    this.keys = new ConflictKeys((which) => this.open({ which }));
    const ensure = () => this.keys.ensure();
    this.app.workspace.onLayoutReady(ensure);
    this.registerEvent(this.app.workspace.on("active-leaf-change", ensure));
    const onKeydown = (event) => {
      if ((event.key === "]" || event.key === "[") && !event.ctrlKey && !event.metaKey) ensure();
    };
    window.addEventListener("keydown", onKeydown, true);
    this.register(() => window.removeEventListener("keydown", onKeydown, true));
  }

  // The banner and the ghosts. An editor that opens later reads its own.
  markNotes() {
    if (!StateField || !EditorView || !this.registerEditorExtension) return;
    this.marks = new ConflictMarks({
      app: this.app,
      marksFor: (path) => conflictsNoteMarks(this.source.report, path, this.now()),
      open: (id) => void this.open({ id }),
    });
    this.registerEditorExtension(this.marks.field);
    const paint = () => this.marks.paint();
    // Obsidian shows what another program wrote a moment after bob read it.
    this.source.subscribe(() => {
      clearTimeout(this.recheck);
      if (paint()) this.recheck = setTimeout(paint, CONFLICTS_RECHECK_MS);
    });
    for (const event of ["file-open", "layout-change"]) this.registerEvent(this.app.workspace.on(event, paint));
  }

  // The list is read at the start, when Obsidian gets the focus, when a
  // journal or an affected note changes, and once a minute. The last one also
  // catches a sync that stopped, or runs again, with nothing open.
  watch() {
    const { vault, workspace } = this.app;
    const refresh = () => void this.source.refresh();
    refresh();
    this.registerDomEvent(window, "focus", refresh);
    this.registerInterval(window.setInterval(refresh, CONFLICTS_POLL_MS));
    // Before the layout is ready the vault says "create" for every file.
    workspace.onLayoutReady(() => {
      for (const event of ["create", "modify", "delete", "rename"]) {
        this.registerEvent(vault.on(event, (file, oldPath) => {
          if ([file.path, oldPath].some((path) => path && this.concerns(path))) this.refreshSoon();
        }));
      }
    });
  }

  concerns(path) {
    return path.startsWith(CONFLICTS_JOURNAL) || Boolean(this.source.report?.items.some((item) => item.path === path));
  }

  refreshSoon() {
    clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.source.refresh(), CONFLICTS_SETTLE_MS);
  }

  async configure(patch) {
    Object.assign(this.settings, patch);
    await this.saveData(this.settings);
    this.source.hinted = false;
    await this.source.refresh();
  }

  // ------------------------------------------------------------------ card

  // The card is up before the next key arrives. In `]c` `u`, a `u` that came
  // too early would reach Vim and undo an edit in the note. The last list is
  // good enough to start with: an answer names its list, and bob refuses an
  // old one. Only a link to a conflict that is not in the list waits for a new
  // one.
  async open(target) {
    const { source } = this;
    const fresh = this.freshen();
    const isKnown = !target.id || source.report?.items.some(({ id }) => id === target.id);
    if (!isKnown || source.absent) await fresh;
    if (this.unloaded) return;
    if (this.card) {
      this.card.retarget(target);
    } else if (source.absent) {
      this.notify(source.failure.message);
    } else {
      this.card = new ConflictCard(this, target);
      this.card.open();
    }
  }

  // What is typed in an affected note is saved first, else the next list would
  // be older than the note and bob would refuse the first answer.
  async freshen() {
    const paths = this.source.report?.items.map(({ path }) => path) || [];
    if (paths.length) await this.save(paths).catch(() => false);
    await this.source.refresh();
  }

  // The link names a conflict and nothing else. Anything more is ignored.
  openUri(id) {
    return this.open(/^c-[0-9a-z]{1,64}$/i.test(id || "") ? { id } : { which: "first" });
  }

  save(paths) {
    return conflictsSaveOpen(this.app, paths);
  }

  reveal(item) {
    return conflictsReveal(this.app, item);
  }

  openUrl(url) {
    window.open(url);
  }

  notify(text) {
    return new Notice(text);
  }

  cardClosed(card) {
    if (this.card === card) this.card = null;
    if (card.landing) void this.land(card.landing);
  }

  // After the last answer: the cursor goes to what came back, and a short
  // receipt offers Undo.
  async land(answer) {
    this.receipt(answer);
    const place = answer.files.length ? answer.answered.find(({ line }) => line) : null;
    try {
      if (place) await this.reveal(place);
    } catch (error) {
      // The receipt names the note.
    }
    this.app.workspace.activeEditor?.editor?.focus();
  }

  receipt({ label, receipt }) {
    if (!receipt) return this.notify(label);
    const fragment = document.createDocumentFragment();
    const root = fragment.appendChild(document.createElement("div"));
    root.className = "bob-conflicts-receipt";
    root.append(document.createElement("span"), document.createElement("button"));
    const [text, button] = root.children;
    text.textContent = label;
    button.textContent = "Undo";
    button.addEventListener("click", () => void this.undo(receipt), { once: true });
    return new Notice(fragment, CONFLICTS_RECEIPT_MS);
  }

  async undoLast() {
    await this.source.refresh();
    const { undo } = this.source.report || {};
    if (undo) return this.undo(undo.receipt);
    this.notify(this.source.failure?.message || "There is no answer to undo.");
    return undefined;
  }

  // Undo outside the card. The receipt is the one that was shown, so a later
  // answer is never taken back by mistake.
  async undo(receipt) {
    try {
      await this.save(null);
    } catch (error) {
      this.notify("An open note could not be saved, so nothing was undone.");
      return;
    }
    const reply = await this.source.answer(["undo", "-r", receipt]);
    this.notify(reply.ok ? reply.answer.label : reply.message);
    await this.source.refresh();
  }

  onunload() {
    this.unloaded = true;
    clearTimeout(this.soon);
    clearTimeout(this.recheck);
    this.card?.close();
    this.marks?.release();
    this.keys?.release();
    this.source?.close();
  }
}
