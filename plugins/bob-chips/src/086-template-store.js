// The task templates in Bob's config, for the Ctrl+T card. This keeps the last
// good answer of `bob templates list` and adds a template's tasks through
// Command Mode, which is the only thing here that starts `bob`.
//
// The list is read again when the config changes, when a run that writes tasks
// finishes, and when the day changes. Editing, scrolling and drawing never read
// it: whether a task exists comes from Obsidian's index (087-template-plan.js).
const TEMPLATE_SCHEMA_VERSION = 1;
const TEMPLATE_RUN_FINISHED_EVENT = "bob-command-mode:run-finished";
// One save or one run often causes several events.
const TEMPLATE_SETTLE_MS = 300;

function templateDay(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function templateMsUntilTomorrow(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - date.getTime();
}

// Command Mode, or why it can't run templates here.
function templateEngine(app) {
  if (commandChipIsMobile(app)) return { engine: null, reason: "Tasks can be added only on desktop." };
  const { engine } = commandChipEngineOf(app);
  if (!engine) return { engine: null, reason: "Turn on Bob Command Mode to add tasks." };
  if (typeof engine.read !== "function" || typeof engine.run !== "function") {
    return { engine: null, reason: "Command Mode is too old for task templates. Update it." };
  }
  return { engine, reason: null };
}

function templateSentence(text) {
  const line = String(text || "").trim().split(/\r?\n/)[0].trim();
  if (!line) return "";
  const sentence = line[0].toUpperCase() + line.slice(1);
  return /[.!?…]$/.test(sentence) ? sentence : `${sentence}.`;
}

// What one read means: `{ list }`, or `{ problem }` for people to read.
function templateReply(result) {
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch (error) {
    json = null;
  }
  if (result.ok && json && json.ok === true) {
    if (json.schema_version === TEMPLATE_SCHEMA_VERSION) return { list: json };
    return { problem: "This bob is newer than Bob Chips. Update the plugin." };
  }
  if (result.code === "unknown") return { problem: "This bob is too old for task templates. Update it." };
  const said = json && json.ok === false ? json.error : result.reason;
  return { problem: templateSentence(said) || "Bob did not answer." };
}

function templateNodeModule(name) {
  try {
    return require(name);
  } catch (error) {
    return null; // Mobile has no Node modules.
  }
}

// Bob's config file, found the way bob finds it.
function templateConfigPath(env, home) {
  const expand = (path) => path.replace(/^~(?=\/|$)/, () => home);
  if (env.BOB_CONFIG_FILE) return expand(env.BOB_CONFIG_FILE);
  return `${env.XDG_CONFIG_HOME ? expand(env.XDG_CONFIG_HOME) : `${home}/.config`}/bob/config.yml`;
}

class TemplateConfigFile {
  constructor(path) {
    this.path = path;
    this.fs = templateNodeModule("fs");
  }

  // Changes with the file's content. Empty when there is no file.
  signature() {
    try {
      const { ino, mtimeMs, size } = this.fs.statSync(this.path);
      return `${ino}:${mtimeMs}:${size}`;
    } catch (error) {
      return "";
    }
  }

  // Watches the folder, because editors replace the file. Returns a stop
  // function. Without a watch, the next look at the window finds a change.
  watch(onChange) {
    const at = this.path.lastIndexOf("/");
    const name = this.path.slice(at + 1);
    try {
      const watcher = this.fs.watch(this.path.slice(0, at), { persistent: false }, (_event, changed) => {
        if (!changed || String(changed) === name) onChange();
      });
      watcher.on("error", () => watcher.close());
      return () => watcher.close();
    } catch (error) {
      return () => {};
    }
  }
}

function templateDefaultConfigFile() {
  const os = templateNodeModule("os");
  return new TemplateConfigFile(templateConfigPath(os ? process.env : {}, os ? os.homedir() : ""));
}

class TaskTemplateStore {
  constructor(app, options = {}) {
    this.app = app;
    this.now = options.now || (() => new Date());
    this.timers = options.timers || commandChipDefaultTimers();
    this.config = options.config || templateDefaultConfigFile();
    // The last good list, when it was read, and why a newer read failed.
    this.list = null;
    this.readAt = null;
    this.problem = null;
    this.flight = null;
    this.isReadAgain = false;
    this.configSignature = null;
    this.adding = new Map();
    this.listeners = new Set();
    this.stops = [];
    this.settleTimer = null;
    this.dayTimer = null;
    this.isDisposed = false;
  }

  start() {
    const { workspace, metadataCache, vault } = this.app;
    const on = (source, name, listener) => {
      const ref = source.on(name, listener);
      this.stops.push(() => source.offref(ref));
    };
    on(workspace, TEMPLATE_RUN_FINISHED_EVENT, (run) => {
      const isTaskWrite = run && run.effect !== "reads" && (run.invalidates || []).includes("tasks");
      if (isTaskWrite) this.schedule();
    });
    // Command Mode has loaded bob's commands, or found another bob.
    on(workspace, COMMAND_CHIP_CATALOG_EVENT, () => {
      if (!this.list || this.problem) this.schedule();
    });
    on(metadataCache, "changed", (file) => this.noticeNote(file.path));
    on(vault, "delete", (file) => this.noticeNote(file.path));
    on(vault, "rename", (file, oldPath) => {
      this.noticeNote(oldPath);
      this.noticeNote(file.path);
    });
    this.stops.push(this.config.watch(() => this.wake()));
    this.armDayTimer();
    return this.refresh();
  }

  dispose() {
    this.isDisposed = true;
    for (const stop of this.stops.splice(0)) stop();
    for (const timer of [this.settleTimer, this.dayTimer]) {
      if (timer !== null) this.timers.clear(timer);
    }
    this.settleTimer = null;
    this.dayTimer = null;
    this.listeners.clear();
  }

  // Calls `listener` when the list, a run, or a note of a template changes.
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of [...this.listeners]) commandChipCallListener(listener);
  }

  template(id) {
    return this.list ? this.list.templates.find((template) => template.id === id) || null : null;
  }

  isToday() {
    return Boolean(this.list) && this.list.today === templateDay(this.now());
  }

  isAdding(id) {
    return id === undefined ? this.adding.size > 0 : this.adding.has(id);
  }

  noticeNote(path) {
    const isShown = this.list && this.list.templates.some((template) => template.tasks.some(
      // A task without a note may go to any note.
      (task) => !task.path || task.path === path || task.archive === path,
    ));
    if (isShown) this.emit();
  }

  // Reads the list again if the config or the day changed since the last read.
  wake() {
    if (this.config.signature() !== this.configSignature || (this.list && !this.isToday())) this.schedule();
  }

  schedule() {
    if (this.isDisposed) return;
    if (this.settleTimer !== null) this.timers.clear(this.settleTimer);
    this.settleTimer = this.timers.set(() => {
      this.settleTimer = null;
      this.refresh();
    }, TEMPLATE_SETTLE_MS);
  }

  armDayTimer() {
    this.dayTimer = this.timers.set(() => {
      this.armDayTimer();
      this.refresh();
    }, templateMsUntilTomorrow(this.now()) + 1000);
  }

  // Settles when the newest answer is in. Calls during a read share one more.
  refresh() {
    if (this.flight) {
      this.isReadAgain = true;
      return this.flight;
    }
    this.flight = this.readUntilNewest().finally(() => {
      this.flight = null;
      if (!this.isDisposed) this.emit();
    });
    return this.flight;
  }

  async readUntilNewest() {
    do {
      this.isReadAgain = false;
      this.configSignature = this.config.signature();
      await this.read();
    } while (this.isReadAgain && !this.isDisposed);
  }

  async read() {
    const { engine, reason } = templateEngine(this.app);
    if (!engine) {
      this.problem = reason;
      return;
    }
    const result = await engine.read(["templates", "list", "-f", "json"]);
    // Command Mode says when it knows bob's commands.
    if (result.code === "loading") return;
    const { list, problem } = templateReply(result);
    this.problem = problem || null;
    if (list) {
      this.list = list;
      this.readAt = this.now();
    }
  }

  // Adds what template `id` misses. `note` is the open note, for tasks that
  // name none. Settles `{ ok, added, reason }`. A second call during a run
  // joins it.
  add(id, note, fromChip = false) {
    if (this.adding.has(id)) return this.adding.get(id);
    if (this.isAdding()) return Promise.resolve({ ok: false, added: 0, reason: "Already adding tasks." });
    const run = this.addNow(id, note, fromChip)
      .catch((error) => ({ ok: false, added: 0, reason: templateSentence(error && error.message) }))
      .finally(() => {
        this.adding.delete(id);
        this.emit();
      });
    this.adding.set(id, run);
    this.emit();
    return run;
  }

  async addNow(id, note, fromChip) {
    const refused = (reason) => ({ ok: false, added: 0, reason });
    if (!this.isToday()) {
      await this.refresh();
      if (this.problem) return refused(this.problem);
    }
    const template = this.template(id);
    if (!template) return refused("The config no longer has this template.");
    const plan = templatePlan(this.app, template, note, fromChip);
    if (plan.problem) return refused(plan.problem);
    if (plan.missing === 0) return { ok: true, added: 0, reason: null };
    const { engine, reason } = templateEngine(this.app);
    if (!engine) return refused(reason);
    const into = plan.into ? ["--into", plan.into] : [];
    const result = await engine.run(["templates", "add", id, ...into]);
    if (result.ok) return { ok: true, added: plan.missing, reason: null };
    const said = String(result.reason || "").replace(/^(error|bob templates add):\s*/i, "");
    return refused(templateSentence(said) || "Nothing was added.");
  }
}
