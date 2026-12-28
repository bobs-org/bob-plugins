// Task chips are references to the local template list. Drawing and targeting
// only consult that list and Obsidian's index. The same model drives both
// the button and the key hint, including the switch from Add to Open.
const ADD_CHIP_CLOSED = "This chore is done or canceled. Use Ctrl+T to add tasks.";
const ADD_CHIP_ICONS = {
  ready: "plus", partial: "plus", adding: "loader-circle", existing: "check",
  unavailable: "ban", closed: "plus", loading: "clock",
};

// Look up the owning checkbox, including chips on indented continuation
// lines. A nearer checkbox wins. Blocked [?] is still an open chore.
function addChipClosedAt(line, readLine) {
  if (!Number.isInteger(line) || line < 0) return false;
  let indent = Infinity;
  for (let i = line; i >= 0; i--) {
    const text = String(readLine(i) || "").replace(/^(?:\s*>[ \t]?)+/, "");
    if (!text.trim()) continue;
    const depth = text.search(/\S/);
    if (depth >= indent) continue;
    const task = /^\s*(?:[-+*]|\d+[.)])\s+\[(.)\](?:\s|$)/.exec(text);
    if (task) return TEMPLATE_CLOSED_STATUSES.has(task[1]);
    if (depth === 0) break;
    indent = depth;
  }
  return false;
}

function addChipClosed(chip, ctx) {
  if (ctx.choreClosed !== undefined) return ctx.choreClosed;
  const lines = ctx.lines || ctx.readLines?.();
  if (lines) return addChipClosedAt(chip.line, (i) => lines[i]);
  const doc = ctx.view?.state?.doc;
  return Boolean(doc?.line && chip.line < doc.lines && addChipClosedAt(chip.line, (i) => doc.line(i + 1).text));
}

// Reading results can arrive without Markdown section info. Check the
// rendered row now, and check the source text again on activation.
function addChipReadingClosed(host, record) {
  const row = host.closest?.(".task-list-item, .plugin-tasks-list-item");
  // Obsidian applies is-checked to *every* non-space checkbox, even [?].
  // Prefer the source or explicit status over that presentation class.
  const status = row?.getAttribute("data-task");
  if (TEMPLATE_CLOSED_STATUSES.has(status)) return true;
  if (!record.snapshot) return !status && Boolean(row?.classList.contains("is-checked"));
  const render = record.render;
  if (!render.lines) render.lines = render.section.text.split("\n");
  return addChipClosedAt(record.snapshot.line, (i) => render.lines[i]);
}

function addChipModel(plugin, chip, ctx) {
  const app = plugin?.app;
  const store = plugin?.templateStore;
  const { mode, sourcePath, reason } = commandChipEligibility(app, ctx);
  const template = store?.template(chip.text);
  const plan = template ? templatePlan(app, template, sourcePath, true) : null;
  const name = chip.label || plan?.name || chip.text;
  const armed = Boolean(commandChipStoreOf(plugin)?.isArmed({ ...chip, sourcePath }));
  const model = (face, action, reason = null, count = "") => copyChipFreeze({
    face, name, action, count, reason, plan, sourcePath, armed, key: "add:" + chip.text,
  });
  const unavailable = (message) => model("unavailable", "Can't add", message);
  if (mode !== "run") return unavailable(templateSentence(reason));
  if (addChipClosed(chip, ctx)) return model("closed", "Chore finished", ADD_CHIP_CLOSED);
  if (!store || store.isDisposed) return unavailable("Task templates are unavailable.");
  if (store.isAdding(chip.text)) return model("adding", "Adding…", null, plan?.missing ? templateBadge(plan).text : "");
  if (store.list && !store.isToday()) return model("loading", "Checking today's templates…");
  if (store.problem) return unavailable(store.problem);
  if (!store.list) return model("loading", "Checking templates…");
  if (!plan) return unavailable("No template named “" + chip.text + "” in Bob's config.");
  if (plan.problem) return unavailable(plan.problem);
  if (!plan.missing) return plan.last ? model("existing", "Open") : unavailable("This template has no tasks.");
  const action = "Add " + plan.missing + (plan.agents > 1 ? " · starts agents" : plan.agents ? " · starts an agent" : "");
  return model(plan.missing === plan.tasks.length ? "ready" : "partial", action, null, templateBadge(plan).text);
}

function addChipTipRows(paint, { plugin, editable }) {
  const key = plugin?.commandChipRunHotkey;
  const clickable = ["ready", "partial", "existing"].includes(paint.face);
  const lead = clickable ? (key ? "Click or " + key : "Click") + " · " : "";
  const rows = [["state", paint.reason || lead + paint.action]];
  if (paint.plan) {
    if (paint.name !== paint.plan.name) rows.push(["policy", paint.plan.name]);
    for (const task of paint.plan.tasks) {
      const mark = task.isAdded ? "＋" : task.state === "blocked" ? "⊘" : "✓";
      const what = task.isAdded ? task.state === "always" ? "new every time" : "missing" : task.state;
      rows.push(["task", mark + " " + task.title + " · " + task.note + " · " + what]);
      for (const wait of task.waits) rows.push(["policy", "↳ " + wait]);
    }
    for (const warning of paint.plan.warnings) rows.push(["policy", warning]);
  }
  const gestures = [];
  if (paint.plan && (clickable || paint.plan.problem)) gestures.push("⇧Click previews in Ctrl+T");
  if (editable) gestures.push("⌥Click edits");
  if (gestures.length) rows.push(["hint", gestures.join(" · ")]);
  return rows;
}

function addChipPaint(host, paint, options) {
  const record = commandChipDomRecords.get(host);
  if (!record) return false;
  if (record.glyphFace !== paint.face) {
    if (record.glyphFace) commandChipSetClass(host, "is-" + record.glyphFace, false);
    record.glyphFace = paint.face;
    commandChipSetClass(host, "is-" + paint.face, true);
    copyChipPaintGlyph(record.glyph, ADD_CHIP_ICONS[paint.face]);
  }
  commandChipSetClass(host, "is-armed", paint.armed);
  if (paint.face === "adding") commandChipSetAttr(host, "aria-busy", "true");
  else commandChipRemoveAttr(host, "aria-busy");
  commandChipSetText(record.action, paint.action);
  const signature = JSON.stringify([paint.name, paint.count]);
  if (signature !== record.faceSignature) {
    record.faceSignature = signature;
    commandChipSetText(record.face, "");
    templateEl(record.face, "span", "bob-run-chip-label", paint.name);
    if (paint.count) templateEl(record.face, "span", "bob-run-chip-count", " · " + paint.count);
  }
  commandChipPaintTip(record, addChipTipRows(paint, options));
  return true;
}

async function addChipActivate(chip, ctx) {
  const refuse = (reason, action = "refused") => {
    commandChipNotice(reason);
    return commandChipResult(action, { reason, stage: "refused" });
  };
  try {
    const { plugin } = ctx;
    const store = plugin.templateStore;
    const policy = commandChipEligibility(plugin.app, ctx);
    if (policy.mode !== "run") return refuse(templateSentence(policy.reason));
    if (!store || store.isDisposed) return refuse("Task templates are unavailable.");
    if (store.isAdding()) return commandChipResult("duplicate");

    // Yesterday's ✓ must not open yesterday's task. Resolve the day first,
    // then verify the span and the source note again after any await.
    if (!store.isToday() && (store.list || !store.problem)) {
      await (store.flight || store.refresh());
      if (store.problem) return refuse(store.problem);
    }
    const checked = await commandChipCheckSource(ctx);
    if (!checked.ok || commandChipContextSourcePath(ctx) !== policy.sourcePath) {
      commandChipRefresh(ctx);
      return refuse(checked.reason || COMMAND_CHIP_SOURCE_CHANGED, "stale");
    }
    const paint = addChipModel(plugin, chip, ctx);
    if (store.isAdding()) return commandChipResult("duplicate");
    if (ctx.shift && paint.plan && !store.problem && paint.face !== "closed" && commandChipEligibility(plugin.app, ctx).mode === "run") {
      templateOpenCard(plugin, chip.text, paint.sourcePath);
      return commandChipResult("preview");
    }
    if (paint.reason) return refuse(paint.reason);
    if (paint.face === "loading") return refuse("Today's templates are not ready yet.");
    if (paint.face === "existing") {
      await templateOpenLast(plugin.app, paint.plan.last);
      return commandChipResult("open");
    }
    const result = await store.add(chip.text, paint.sourcePath, true);
    if (!result.ok) return refuse(result.reason);
    return commandChipResult("add");
  } catch (error) {
    return refuse(commandChipErrorReason(error, "Could not add tasks."), "error");
  }
}
