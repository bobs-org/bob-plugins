// The Conflict Card: one conflict at a time, one key to answer it.
//
// Enter takes the highlighted choice. The highlight starts on bob's default,
// and a choice that takes something out of the vault is previewed before Enter
// can take it. A held key never answers, and nothing answers while bob writes
// or the list is being read again.

// How long a row that changed by itself ignores Enter meant for the last one.
const CONFLICTS_SURPRISE_MS = 600;
// `j` `j` `j` opens the third note, not all three.
const CONFLICTS_FOLLOW_MS = 150;
const CONFLICTS_HALTED = "Sync has to run again before a conflict can be answered.";

class ConflictCard extends Modal {
  // `plugin` has `source`, `app`, `reveal(item)`, `save(paths)`,
  // `receipt(answer)`, `openUrl(url)`, `now()` and `cardClosed(card)`.
  constructor(plugin, target = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = plugin.source;
    this.mode = "open";
    this.at = 0;
    this.id = null;
    this.action = null;
    this.preview = null;
    this.compare = null;
    this.message = null;
    this.busy = false;
    this.quietUntil = 0;
    this.landing = null;
    this.isShown = false;
    this.isDone = false;
    this.aim(target);
  }

  onOpen() {
    this.modalEl.classList.add("bob-conflicts-modal");
    this.contentEl.classList.add("bob-conflicts-card");
    this.contentEl.tabIndex = -1;
    this.unsubscribe = this.source.subscribe(() => this.listChanged());
    this.keyScope = this.scope.register(null, null, (event) => (this.handleKey(event) ? false : undefined));
    this.isShown = true;
    this.paint();
    if (this.mode === "removed") void this.loadRemoved();
    else this.follow(0);
  }

  // ----------------------------------------------------------------- state

  // Points the card at the first or last conflict, one conflict, or the
  // removed tasks.
  aim(target) {
    const { which = "first", id = null, mode = "open" } = target;
    this.target = target;
    this.mode = mode;
    this.direct = mode === "removed";
    const items = this.items();
    const wanted = id ? items.findIndex((item) => item.id === id) : -1;
    if (id && wanted < 0) this.say("That conflict is no longer open.");
    this.select(wanted >= 0 ? wanted : which === "last" ? items.length - 1 : 0);
  }

  // The same for a card that is already up.
  retarget(target) {
    if (this.busy) return;
    this.message = null;
    this.compare = null;
    this.aim(target);
    this.paint();
    if (this.mode === "removed") void this.loadRemoved();
    else this.follow(0);
  }

  list() {
    return this.mode === "removed" ? this.removedReport : this.source.report;
  }

  items() {
    const list = this.list();
    if (!list) return [];
    return this.mode === "removed" ? list.removed : list.items;
  }

  item() {
    return this.items()[this.at] || null;
  }

  halted() {
    return Boolean(this.source.report?.halted);
  }

  select(at) {
    const items = this.items();
    this.at = Math.max(0, Math.min(at, items.length - 1));
    this.id = this.item()?.id || null;
    this.action = this.item()?.default || null;
    this.preview = null;
  }

  say(text, tone = "problem") {
    this.message = text ? { text, tone } : null;
  }

  // What Enter, Tab and the buttons offer.
  actions() {
    if (this.halted()) {
      const actions = [{ key: "refresh", label: "Check again", run: () => this.reload() }];
      const { runbook } = this.source.report;
      if (runbook) actions.push({ key: "runbook", label: "Open the runbook", run: () => this.plugin.openUrl(runbook) });
      return actions;
    }
    const item = this.item();
    if (item) {
      return item.choices.map((choice) => ({ ...choice, run: () => this.answer(item, choice) }));
    }
    if (this.source.failure || (this.mode === "removed" && this.removedFailure)) {
      return [{ key: "refresh", label: "Try again", run: () => this.reload() }];
    }
    return [];
  }

  highlighted() {
    const actions = this.actions();
    return actions.find(({ key }) => key === this.action) || actions.find(({ destructive }) => !destructive) || null;
  }

  // The other lost tasks that `a` brings back in one go.
  safe() {
    if (this.mode !== "open" || this.halted()) return [];
    return this.items().filter(({ bulkSafe }) => bulkSafe);
  }

  // Bob has not said anything yet.
  isWaiting() {
    return !this.item() && (this.busy || (!this.source.report && !this.source.failure));
  }

  undoable() {
    return this.halted() ? null : this.source.report?.undo || null;
  }

  // The list was read again. Stay on the same conflict while it is there.
  listChanged() {
    if (this.busy || this.isDone) return;
    const { id, action, preview, item } = { id: this.id, action: this.action, preview: this.preview, item: this.item() };
    const at = this.items().findIndex((other) => other.id === id);
    if (this.mode === "open" && at >= 0) {
      this.select(at);
      // The same choice stays highlighted, but a preview is for one list only.
      if (item?.choices.some(({ key }) => key === action)) this.action = action;
      if (preview?.revision === this.list().revision) this.preview = preview;
      else if (preview) void this.loadPreview();
    } else if (this.mode === "open" && id) {
      this.select(this.at);
      this.compare = null;
      this.say("That conflict just closed by itself.", "note");
      this.quietUntil = Date.now() + CONFLICTS_SURPRISE_MS;
      this.follow();
    } else if (this.mode === "open" && this.items().length) {
      this.aim(this.target);
      this.quietUntil = Date.now() + CONFLICTS_SURPRISE_MS;
      this.follow();
    }
    this.paint();
  }

  async working(work) {
    this.busy = true;
    this.paint();
    try {
      return await work();
    } finally {
      this.busy = false;
      if (!this.isDone) this.paint();
    }
  }

  // ------------------------------------------------------------------- bob

  reload() {
    this.say("");
    return this.working(async () => {
      await this.source.refresh();
      if (this.mode === "removed") await this.readRemoved();
      this.keepPlace();
    });
  }

  loadRemoved() {
    return this.working(async () => {
      await this.readRemoved();
      this.select(0);
    });
  }

  async readRemoved() {
    let reply = await this.source.readRemoved();
    // Only this list names the notes, and what is typed there is not in it.
    const paths = reply.ok ? reply.report.removed.map(({ path }) => path) : [];
    if (paths.length && await this.plugin.save(paths).catch(() => false)) reply = await this.source.readRemoved();
    this.removedFailure = reply.ok ? null : reply;
    if (reply.ok) this.removedReport = reply.report;
    else this.say(reply.message);
  }

  // After a read: the same conflict, else whatever took its place.
  keepPlace() {
    const at = this.items().findIndex(({ id }) => id === this.id);
    this.select(at >= 0 ? at : this.at);
  }

  async loadPreview() {
    const item = this.item();
    const choice = item?.choices.find(({ key }) => key === this.action);
    this.preview = null;
    if (!choice?.destructive || this.halted()) return;
    const { revision } = this.list();
    const preview = { revision, choice: choice.key, state: "loading" };
    this.preview = preview;
    this.paint();
    const reply = await this.source.answer(["resolve", "-i", item.id, "-c", choice.key, "-R", revision], { preview: true });
    if (this.preview !== preview || this.isDone) return;
    if (reply.ok) Object.assign(preview, { state: "ready", files: conflictsPreviewFiles(reply.answer.files) });
    else Object.assign(preview, { state: "failed", problem: reply.message });
    if (reply.exit === 3) await this.source.refresh();
    this.paint();
  }

  answer(item, choice) {
    const { revision } = this.list();
    const { preview } = this;
    const isSeen = preview?.state === "ready" && preview.choice === choice.key && preview.revision === revision;
    if (choice.destructive && !isSeen) {
      // Not seen yet, so this press only asks to see it.
      if (this.action !== choice.key || preview?.state !== "loading") {
        this.action = choice.key;
        void this.loadPreview();
      }
      return undefined;
    }
    return this.send(["resolve", "-i", item.id, "-c", choice.key, "-R", revision], [item.path]);
  }

  answerSafe() {
    const safe = this.safe();
    if (!safe.length) return this.refuse(this.halted() ? CONFLICTS_HALTED : "Nothing here can be restored without a look first.");
    return this.send(["resolve", "-A", "-R", this.list().revision], safe.map(({ path }) => path));
  }

  undo() {
    const undo = this.undoable();
    if (!undo) return this.refuse(this.halted() ? CONFLICTS_HALTED : "There is no answer to undo.");
    return this.send(["undo", "-r", undo.receipt], null);
  }

  refuse(text) {
    this.say(text);
    this.paint();
  }

  // Sends one answer and reads the list again before anything else can be
  // pressed. A refusal changes nothing, so the card stays and says why.
  send(args, paths) {
    const isUndo = args[0] === "undo";
    this.say("");
    this.compare = null;
    return this.working(async () => {
      try {
        await this.plugin.save(paths);
      } catch (error) {
        this.say("The open note could not be saved, so nothing was sent.");
        return;
      }
      const reply = await this.source.answer(args);
      if (reply.ok && !isUndo) this.source.settle(reply.answer);
      await this.source.refresh();
      if (this.mode === "removed" && !isUndo) await this.readRemoved();
      if (this.isDone) {
        // Closed while bob was writing. Say how it went.
        this.plugin.receipt(reply.ok ? reply.answer : { label: reply.message });
        return;
      }
      if (!reply.ok) {
        this.say(reply.message);
        this.keepPlace();
        this.follow();
        return;
      }
      this.answered(reply.answer, isUndo);
    });
  }

  answered(answer, isUndo) {
    const back = isUndo ? this.source.report?.items.findIndex(({ id }) => id === answer.answered[0]?.id) : -1;
    if (back >= 0) {
      this.mode = "open";
      this.select(back);
    } else {
      this.keepPlace();
    }
    if (this.mode === "removed" && !this.direct && !this.items().length) {
      this.mode = "open";
      this.select(0);
    }
    if (!isUndo && !this.items().length && !this.halted()) {
      this.landing = answer;
      this.close();
      return;
    }
    this.say(answer.label, "done");
    this.follow();
  }

  // The note behind the card is always the one the card talks about.
  follow(delay = CONFLICTS_FOLLOW_MS) {
    clearTimeout(this.following);
    const item = this.item();
    if (this.mode !== "open" || !item?.line) return;
    this.following = setTimeout(async () => {
      try {
        if (await this.plugin.reveal(item)) this.shouldRestoreSelection = false;
      } catch (error) {
        // The card says everything the note would.
      }
      if (!this.isDone) this.focus();
    }, delay);
  }

  // ------------------------------------------------------------------ keys

  // Obsidian binds Escape to this method.
  onEscapeKey(event) {
    this.handleKey(event);
    return false;
  }

  handleKey(event) {
    // Obsidian hands Escape to both `onEscapeKey` and the card's own scope.
    if (this.isDone || event.isComposing || event.defaultPrevented) return false;
    const used = this.dispatchKey(event);
    if (used) {
      event.preventDefault?.();
      event.stopPropagation?.();
    }
    return used;
  }

  dispatchKey(event) {
    const { key } = event;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const onlyCtrl = event.ctrlKey && !event.metaKey && !event.altKey;
    if (key === "Escape" || (plain && key === "q") || (onlyCtrl && key === "[")) {
      if (!event.repeat) this.backOut();
      return true;
    }
    if (key === "PageDown" || (onlyCtrl && key === "d")) return this.scroll(1);
    if (key === "PageUp" || (onlyCtrl && key === "u")) return this.scroll(-1);
    if (!plain) return false;
    const step = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[key];
    if (step) {
      if (this.compare) this.scroll(step * 0.15);
      else this.move(step);
      return true;
    }
    const act = this.keyAction(event);
    if (!act) return false;
    // The choices are out of sight beside a comparison, so they wait.
    if (event.repeat || this.busy || this.isWaiting() || (this.compare && key !== "e")) return true;
    act();
    return true;
  }

  keyAction({ key, shiftKey }) {
    const answers = (work) => () => {
      if (Date.now() >= this.quietUntil) work();
    };
    switch (key) {
      case "Enter": return answers(() => this.highlighted()?.run());
      case "x": return answers(() => this.leave());
      case "a": return answers(() => this.answerSafe());
      case "u": return () => this.undo();
      case "Tab": return () => this.turn(shiftKey ? -1 : 1);
      case "e": return () => this.toggleCompare();
      case "r": return () => this.toggleRemoved();
      default: return null;
    }
  }

  // One layer at a time: the comparison, the removed tasks, the card.
  backOut() {
    if (this.compare) {
      this.compare = null;
      this.paint();
    } else if (this.mode === "removed" && !this.direct && !this.busy) {
      this.toggleRemoved();
    } else {
      this.close();
    }
  }

  move(step) {
    const items = this.items();
    if (this.busy || items.length < 2) return;
    this.say("");
    this.select((this.at + step + items.length) % items.length);
    this.paint();
    this.follow();
  }

  // Tab only highlights. Enter still has to take the choice.
  turn(step) {
    const actions = this.actions();
    if (!actions.length) return;
    const at = actions.indexOf(actions.find(({ key }) => key === this.highlighted()?.key));
    this.action = actions[(at + step + actions.length) % actions.length].key;
    this.say("");
    this.preview = null;
    void this.loadPreview();
    this.paint();
  }

  leave() {
    const item = this.item();
    const keep = conflictsKeepChoice(item);
    if (this.halted()) this.refuse(CONFLICTS_HALTED);
    else if (keep) this.answer(item, keep);
    else if (this.mode === "removed" && item) this.refuse("It is already left out.");
  }

  toggleRemoved() {
    this.say("");
    this.compare = null;
    if (this.mode === "removed") {
      this.mode = "open";
      this.direct = false;
      this.select(0);
      this.paint();
      return undefined;
    }
    this.mode = "removed";
    this.direct = false;
    this.select(0);
    return this.loadRemoved();
  }

  scroll(pages) {
    for (const el of this.contentEl.querySelectorAll(".bob-conflicts-scroll")) {
      el.scrollTop += el.clientHeight * pages * 0.8;
    }
    return true;
  }

  // ------------------------------------------------------------ comparison

  // The live file beside the saved copy, or what bob saved about the block.
  // Everything is plain text. Nothing in it runs or renders.
  async toggleCompare() {
    const item = this.item();
    if (this.compare || !item) {
      this.compare = null;
      this.paint();
      return;
    }
    this.say("");
    const compare = { id: item.id, ...conflictsEvidence(item) };
    this.compare = compare;
    if (item.copy) {
      const [now, copy] = await Promise.all([item.path, item.copy].map((path) =>
        conflictsReadText(this.plugin.app, path).catch(() => ({ problem: "This file could not be read." }))));
      if (this.compare !== compare || this.isDone) return;
      if (now.text) now.focus = item.line && conflictsFocus(now.text, item.insert ? null : item.current, item.line);
      if (copy.text) copy.focus = conflictsFocus(copy.text, item.setAside);
      // Two whole files say it all. The command is for when they are missing.
      if (copy.text !== undefined) compare.inspect = null;
      compare.panes = [
        { title: `In the vault now · ${item.path}`, ...now }, { title: `Set aside · ${item.copy}`, ...copy },
      ];
    }
    this.paint();
  }

  // ----------------------------------------------------------------- paint

  paint() {
    if (this.isDone || !this.isShown) return;
    const scrolled = () => Array.from(this.contentEl.querySelectorAll(".bob-conflicts-scroll"));
    const tops = scrolled().map((el) => el.scrollTop);
    const shows = [this.id, this.compare?.panes.length, this.preview?.state].join("|");
    this.modalEl.classList.toggle("is-comparing", Boolean(this.compare));
    conflictsPaintCard(this.contentEl, this);
    if (shows === this.shows) scrolled().forEach((el, at) => { el.scrollTop = tops[at]; });
    this.shows = shows;
    // A palette or another dialog above the card keeps its focus.
    const { activeElement, body } = this.contentEl.ownerDocument;
    if (!activeElement || activeElement === body || this.modalEl.contains(activeElement)) this.focus();
  }

  // Focus sits on the highlighted choice, so a screen reader says it.
  focus() {
    const button = this.contentEl.querySelector(".bob-conflicts-action.is-highlighted");
    (button || this.contentEl).focus({ preventScroll: true });
  }

  onClose() {
    this.isDone = true;
    clearTimeout(this.following);
    this.unsubscribe?.();
    if (this.keyScope) this.scope.unregister(this.keyScope);
    this.contentEl.replaceChildren();
    this.plugin.cardClosed(this);
  }
}
