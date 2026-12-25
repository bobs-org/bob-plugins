// The strip under the rows of the Send task to… picker: what bob would write
// for the highlighted row, before Enter. It is the dry run of `bob task merge`
// (429d), so nothing here works out a result of its own.
//
// Bob takes a second or so, so the strip never holds up a key. One dry run goes
// at a time, once the highlight has rested, and only while every open note is
// saved: looking through the rows must not write a file.
const SEND_TASK_PREVIEW_SETTLE_MS = 250;
const SEND_TASK_PREVIEW_BULLETS = 4;

class SendTaskPreview {
  // `requestFor(into)` names the picker's tasks for bob, or refuses.
  // `onChange` runs when the strip may have something else to show.
  constructor(app, { requestFor, onChange }) {
    this.app = app;
    this.requestFor = requestFor;
    this.onChange = onChange;
    // Place -> its dry run. Any note can matter to bob, so a change in one
    // empties this.
    this.results = new Map();
    this.age = 0;
    this.wanted = null;
    this.timer = null;
    this.running = null;
    this.unsaved = false;
    this.vaultRefs = [];
  }

  open() {
    const { vault } = this.app || {};
    if (!vault || typeof vault.on !== "function") return;
    this.vaultRefs = ["create", "modify", "delete", "rename"].map((event) =>
      vault.on(event, (file) => {
        if (file && MARKDOWN_EXTENSION_RE.test(String(file.path || ""))) this.vaultChanged();
      }));
  }

  close() {
    this.want(null);
    for (const ref of this.vaultRefs) this.app.vault.offref(ref);
    this.vaultRefs = [];
  }

  vaultChanged() {
    this.age += 1;
    this.results.clear();
    this.want(this.wanted);
    this.onChange();
  }

  get(into) {
    return this.results.get(JSON.stringify(into)) || null;
  }

  // The place under the highlight, or null when Enter would not file. Every
  // key calls this, so all it does is start the wait again.
  want(into) {
    clearTimeout(this.timer);
    this.timer = null;
    this.wanted = into;
    this.unsaved = false;
    if (into && !this.get(into)) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.run();
      }, SEND_TASK_PREVIEW_SETTLE_MS);
    }
  }

  // The highlight can move on during a dry run. The newest place goes next.
  async run() {
    while (this.running) await this.running;
    while (this.wanted && !this.timer && !this.running && !this.get(this.wanted)) {
      const { wanted } = this;
      const result = await this.check(wanted, { save: false });
      if (result.code === "unsaved") {
        // Obsidian saves within seconds, and that change asks again.
        this.unsaved = this.wanted === wanted;
        this.onChange();
        return;
      }
    }
  }

  // Enter. The strip's own result will do while every note is as bob read it.
  // Otherwise save the open notes and check again. A refusal is always checked
  // again, because it has no hashes to compare. Null when `isWanted` says that
  // the user stopped waiting.
  async take(into, isWanted) {
    this.want(null);
    while (this.running) await this.running;
    const known = this.get(into);
    if (known && known.ok && await openNotesAreSaved(this.app) && this.get(into) === known) {
      return known;
    }
    return isWanted() ? this.check(into, { save: true }) : null;
  }

  // Resolves what `checkTaskMerge` does, plus the `request` it checked.
  async check(into, options) {
    const { age } = this;
    this.running = (async () => {
      const request = this.requestFor(into);
      return request.ok
        ? { ...await checkTaskMerge(this.app, request, options), request }
        : request;
    })().catch(() => taskMergeRefusal("failed"));
    const result = await this.running;
    this.running = null;
    if (age === this.age && result.code !== "unsaved") {
      this.results.set(JSON.stringify(into), result);
      this.onChange();
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// What it says

// Bob marks code with backticks, which the picker shows as plain text.
function sendTaskPlainMessage(message) {
  return String(message || "").replace(/`/g, "");
}

// The dry run in the words of the strip. `stops` are the agents that stop with
// the task, and `level` is the heading's, which only the section row knows.
// A row that needs a block ID has a `note` instead of a dry run.
function describeSendTaskPreview(result, { stops = [], level = 2 } = {}) {
  if (result.note) {
    return { refusal: "", bullets: [], more: 0, effects: [{ tone: "info", text: result.note }] };
  }
  if (result.ok !== true) {
    return { refusal: sendTaskPlainMessage(result.message), bullets: [], effects: [] };
  }
  const { report } = result;
  const merges = (Array.isArray(report.merges) ? report.merges : []).filter(Boolean);
  const target = (merges[0] && merges[0].target) || {};
  const intoTask = target.kind === "task" || target.kind === "drawer";
  const title = target.title
    ? sendTaskPlainText(target.title.replace(PROJECT_LIFECYCLE_TAG_GLOBAL_RE, "$1").trim())
    : "";
  const place = {
    refusal: "",
    title,
    heading: target.section ? `${"#".repeat(level)} ${target.section}`
      : target.drawer || (target.kind === "note_bullet" ? `^${target.block_id}` : ""),
    creates: target.created !== true ? "" : target.kind === "drawer" ? "new drawer" : "new section",
  };
  if (Array.isArray(report.planned_paths) && report.planned_paths.length === 0) {
    const text = sendTaskPlainMessage(report.summary) || "It is already there";
    return { ...place, bullets: [], more: 0, effects: [{ tone: "info", text }] };
  }
  const written = merges.filter((merge) => merge.landing);
  const count = (outcome) => merges.filter((merge) => merge.outcome === outcome).length;
  const [cancelled, linked, already] = ["merged", "linked", "unchanged"].map(count);
  const alone = merges.length === 1;
  const effects = [];
  const add = (tone, text) => {
    const plain = sendTaskPlainMessage(text);
    if (plain && !effects.some((effect) => effect.text === plain)) {
      effects.push({ tone, text: plain });
    }
  };
  if (cancelled > 0) {
    const [home, homes] = intoTask ? ["that task", "that task"] : ["its note", "their notes"];
    add("info", alone
      ? `The task here is cancelled and links to ${intoTask ? home : "the note"}.`
      : cancelled === 1
        ? `1 task here is cancelled and links to ${home}.`
        : `${cancelled} tasks here are cancelled and link to ${homes}.`);
  }
  if (linked > 0) {
    add("info", alone
      ? "The task here stays open."
      : linked === 1 ? "1 task here stays open." : `${linked} tasks here stay open.`);
  }
  if (already > 0) {
    add("info", already === 1 ? "1 task is already there." : `${already} tasks are already there.`);
  }
  for (const merge of merges) {
    for (const note of Array.isArray(merge.consequences) ? merge.consequences : []) {
      // A task that waits on another one now is a reason to ask, below.
      if (note && note.tone !== "warning" && note.kind !== "dependent") add("info", note.text);
    }
  }
  if (merges.some((merge) => Array.isArray(merge.offers) && merge.offers.length > 0)) {
    add("info", `Enter asks whether “${title}” takes its place there.`);
  }
  // What Enter will ask about. The bullets already show how many tasks.
  for (const { kind, text } of sendTaskConfirmReasons(report, stops)) {
    if (kind !== "several") add("warning", text.charAt(0).toUpperCase() + text.slice(1));
  }
  return {
    ...place,
    bullets: written.slice(0, SEND_TASK_PREVIEW_BULLETS).map(({ landing, moved_notes: notes }) => ({
      // Under a task it is a requirement, with a box.
      text: (/^\s*[-*+] \[.\]/.test(landing.text) ? "- [ ] " : "- ") +
        sendTaskPlainText(landing.text).replace(/^[-*+] /, ""),
      notes: notes > 0 ? `${formatCountLabel(notes, "note")} copied` : "",
    })),
    more: Math.max(0, written.length - SEND_TASK_PREVIEW_BULLETS),
    effects,
  };
}

// ---------------------------------------------------------------------------
// How it looks

function renderSendTaskPreview(stripEl, view) {
  stripEl.empty();
  const add = (parent, name, text) =>
    parent.createDiv({ cls: `bob-cnp-send-preview-${name}`, text });
  if (view.refusal) {
    add(stripEl, "refusal", view.refusal);
    return;
  }
  if (view.title || view.heading) {
    const placeEl = stripEl.createDiv({ cls: "bob-cnp-send-preview-place" });
    placeEl.createSpan({ text: [view.title, view.heading].filter(Boolean).join(" › ") });
    if (view.creates) {
      placeEl.createSpan({ cls: "bob-cnp-send-preview-new", text: view.creates });
    }
  }
  for (const bullet of view.bullets) {
    add(stripEl, "bullet", bullet.text);
    if (bullet.notes) add(stripEl, "notes", `- ${bullet.notes}`);
  }
  if (view.more > 0) add(stripEl, "notes", `and ${view.more} more`);
  if (view.effects.length > 0) {
    const effectsEl = stripEl.createDiv({ cls: "bob-cnp-send-preview-effects" });
    for (const { tone, text } of view.effects) {
      effectsEl.createDiv({ cls: `is-${tone}`, text: tone === "warning" ? `⚠ ${text}` : text });
    }
  }
}
