// The Agent stage's state and what it shows. A session is one task as its note
// was when the stage last read it, plus the choices made since. Everything on
// screen, and every write, is worked out from it here, without a modal.

const TASK_CARD_AGENT_AS_WRITTEN = "as-written";
// Refusals that are about the saved recipe or its machine, not the task.
const TASK_CARD_AGENT_SAVED_RECIPE_CODES = /^(?:sase_block|unknown_sase_machine|old_client_machine|dispatch_directive|invalid)/;

// `input` is `{ contents, target, catalog, machines, linked, inbox, arming }`.
// The session starts from the task's own state and never from an earlier
// choice. `linked` says the task already has an agent, and `inbox` that it has
// no home yet. `arming()` plans what the new tag does to the task and to today.
function taskCardAgentSession({
  contents, target, catalog, machines, linked = false, inbox = false, arming = () => null,
}) {
  if (!OPEN_OBSIDIAN_TASK_STATUSES.has(getObsidianTaskCheckboxStatus(target.rawLine))) {
    // Only its agents are shown, so nothing in the note is read or written.
    return { ok: true, contents, target, catalog, machines, linked, inbox, closed: true, armed: false, arming: null };
  }
  const block = taskCardAgentSavedRecipe(contents, target);
  if (!block.ok && block.code !== "sase_invalid") return block;
  const armed = taskSaseOwnerArmed(target.rawLine);
  const saved = Object.freeze({
    payload: block.ok ? block.payload : "", machine: block.ok ? block.machine : null,
  });
  const read = readAgentRecipe(saved.payload, catalog);
  // Only a task without a recipe, a machine or a request takes the default. An
  // agent that ran without a recipe did the task as written, so that is what
  // running it again means.
  const fresh = block.ok && !armed && !linked && !saved.payload.trim() && !saved.machine;
  const asWritten = block.ok && !fresh && !read.plain;
  return {
    ok: true,
    contents,
    target,
    catalog,
    machines,
    saved,
    read,
    linked,
    inbox,
    closed: false,
    armed,
    arming: armed || inbox ? null : arming(),
    fresh,
    asWritten,
    broken: block.ok ? "" : block.message,
    retired: taskCardAgentRetiredTag(target.rawLine),
    refusal: armed ? taskCardAgentRefusalRow(contents, target.line) : null,
    choices: {
      // Null keeps the workflow as the recipe has it.
      workflow: fresh ? catalog.defaultId : asWritten ? null : read.choices.workflow,
      extras: read.choices.extras,
      model: read.choices.model,
      machine: saved.machine,
    },
  };
}

function taskCardAgentCompose(session, choices = session.choices) {
  const { workflow, extras, model } = choices;
  return composeAgentRecipe(session.saved.payload, { workflow, extras, model }, session.catalog, {
    eol: session.contents.includes("\r\n") ? "\r\n" : "\n",
  });
}

function taskCardAgentRecipeOf(session, choices = session.choices) {
  const id = choices.workflow || session.read.choices.workflow;
  return session.catalog.recipes.find((recipe) => recipe.id === id) || null;
}

// Without a machines list in the config, only the preview knows the names.
function taskCardAgentMachineKnown({ choices, machines }) {
  const { machine } = choices;
  return !machine || !machines || taskSaseMachineIsAuto(machine) || Boolean(taskSaseMachineRow(machine, machines));
}

// The draft as it would be saved. `changed` is about the recipe and machine;
// `newlyArmed` is about the tag.
function taskCardAgentDraft(session) {
  const composed = taskCardAgentCompose(session);
  const { workflow, machine } = session.choices;
  return {
    text: composed.text,
    edits: composed.edits,
    machine,
    recipe: taskCardAgentRecipeOf(session),
    keepsWorkflow: !session.fresh && (workflow === null || workflow === session.read.choices.workflow),
    machineKnown: taskCardAgentMachineKnown(session),
    changed: composed.text !== session.saved.payload || machine !== session.saved.machine,
    newlyArmed: !session.armed,
  };
}

// Try a change on the current choices. Returns the new choices, or the reason
// this recipe can't take it. The caller keeps the old choices then.
function taskCardAgentChoose(session, change) {
  const choices = { ...session.choices, ...change };
  const composed = taskCardAgentCompose(session, choices);
  return composed.ok ? { ok: true, choices } : { ok: false, message: composed.message };
}

function taskCardAgentToggleExtra(session, key) {
  const { extras } = session.choices;
  return taskCardAgentChoose(session, {
    extras: extras.includes(key) ? extras.filter((item) => item !== key) : [...extras, key],
  });
}

function taskCardAgentNext(list, value) {
  return list[(list.indexOf(value) + 1) % list.length];
}

// Default, the configured models, and a saved one that isn't configured.
function taskCardAgentModels(session) {
  const saved = session.read.choices.model;
  const listed = [null, ...session.catalog.models];
  return saved && !listed.includes(saved) ? [...listed, saved] : listed;
}

// Default, then each machine. An unknown saved name is not in the list, so the
// first press repairs it to the default. A machine saved under its old name
// keeps that spelling, so coming back around to it changes nothing. A saved
// `auto` stays a choice too.
function taskCardAgentMachines({ machines, saved }) {
  const row = taskSaseMachineRow(saved.machine, machines);
  return [
    null, ...((machines && machines.machines) || []).map((each) => (each === row ? saved.machine : each.name)),
    ...(taskSaseMachineIsAuto(saved.machine) ? [saved.machine] : []),
  ];
}

function taskCardAgentCanCycleMachine(session) {
  return taskCardAgentMachines(session).length > 1 || Boolean(session.saved.machine);
}

// The workflow rows, As written first when there is something to keep.
function taskCardAgentRows(session, problems = new Map()) {
  const selected = session.choices.workflow;
  const rows = session.catalog.recipes.map((recipe, index) => {
    const choice = taskCardAgentChoose(session, { workflow: recipe.id });
    const problem = problems.get(recipe.text) || "";
    return {
      id: recipe.id, key: String(index + 1), name: recipe.name, hint: recipe.hint,
      selected: selected === recipe.id, enabled: choice.ok,
      reason: choice.ok ? problem : choice.message,
    };
  });
  if (session.asWritten) {
    rows.unshift({
      id: TASK_CARD_AGENT_AS_WRITTEN, key: "0", name: "As written",
      hint: session.read.locked || "Keep the recipe's own words",
      selected: selected === null, enabled: true, reason: "",
    });
  }
  return rows;
}

// Pieces of the saved text and its edits: `{ kind: keep | add | remove, text }`.
// A new recipe has nothing to compare with, so all of it is plain.
function taskCardAgentSegments(saved, text, edits, marked = true) {
  if (!marked) return text ? [{ kind: "keep", text }] : [];
  const segments = [];
  const push = (kind, value) => { if (value) segments.push({ kind, text: value }); };
  let at = 0;
  for (const { from, to, insert } of edits) {
    push("keep", saved.slice(at, from));
    push("remove", saved.slice(from, to));
    push("add", insert);
    at = to;
  }
  push("keep", saved.slice(at));
  return segments;
}

// What the Writes box shows: the tag, the machine and the recipe, then what
// arming the task does besides. An inbox task can't take the tag.
function taskCardAgentWrites(session, draft) {
  const { saved, armed, fresh, retired, inbox, arming } = session;
  const tags = [];
  if (retired) tags.push({ kind: "remove", text: retired });
  tags.push({ kind: inbox && !armed ? "dim" : armed || fresh ? "keep" : "add", text: "#agent" });
  const machines = [];
  if (saved.machine && saved.machine !== draft.machine) machines.push({ kind: "remove", name: saved.machine });
  if (draft.machine) {
    machines.push({ kind: fresh || saved.machine === draft.machine ? "keep" : "add", name: draft.machine });
  }
  return {
    tags, machines, recipe: taskCardAgentSegments(saved.payload, draft.text, draft.edits, !fresh),
    also: arming ? taskCardAgentArmingParts(arming) : [],
  };
}

// The recipe checks a launch waits for: the draft's own text. An empty recipe
// has nothing to check.
function taskCardAgentRecipeState(draft, checks) {
  if (!draft.text.trim()) return { state: "ok", problem: "" };
  const check = checks.get(draft.text);
  if (!check || check.state === "pending") return { state: "pending", problem: "" };
  return { state: check.state, problem: taskCardAgentRecipeProblem(draft.text, check) };
}

// `check` is `{ phase: pending | ready | failed, preview, message, recipes }`.
// The verdict is one of: `idle` (a waiting task with nothing to update),
// `pending`, `ready` and `blocked`.
function taskCardAgentVerdict(session, draft, check) {
  const done = (state, message = "", extra = {}) => ({
    state, message, eligibility: null, retry: false, unchecked: false, ...extra,
  });
  if (session.inbox) return done("blocked", TASK_CARD_AGENT_HOME_HINT);
  if (session.broken) return done("blocked", session.broken);
  if (session.fresh && !session.catalog.recipes.length) {
    return done("blocked", "No recipe is configured. Edit in the note instead");
  }
  if (session.machines && session.machines.invalid) {
    return done("blocked", "The machines in Bob's config need fixing");
  }
  if (draft.machine && !draft.machineKnown) {
    return done("blocked", `@${draft.machine} isn't a configured machine. Press @ to change it`);
  }
  if (check.phase === "failed") return done("blocked", check.message, { retry: true });
  const idle = session.armed && !draft.changed && !session.retired;
  if (check.phase !== "ready") return done(idle ? "idle" : "pending", "", { checking: true });

  const eligibility = taskCardAgentEligibility(check.preview, draft);
  if (!eligibility.ok) {
    // The preview only read the saved recipe. A changed one may be fine, but
    // it has to be in the note before anyone can tell.
    const fix = eligibility.code === "retired_agent_tag"
      ? ". Press e to remove the old tag, then launch"
      : draft.changed && TASK_CARD_AGENT_SAVED_RECIPE_CODES.test(eligibility.code)
        ? ". Press e to save this change, then launch" : "";
    return done("blocked", `${eligibility.message.replace(/\.$/, "")}${fix}`, { eligibility, retry: true });
  }
  const { machine } = check.preview;
  if (draft.machine && draft.machine === session.saved.machine && !(machine && (machine.known || machine.auto))) {
    return done("blocked", `Bob doesn't know the machine @${draft.machine}`, { eligibility });
  }
  const recipe = taskCardAgentRecipeState(draft, check.recipes);
  if (recipe.problem) return done("blocked", recipe.problem, { eligibility, retry: true });
  if (recipe.state === "pending") return done(idle ? "idle" : "pending", "", { eligibility, checking: true });
  return done(idle ? "idle" : "ready", "", { eligibility, unchecked: recipe.state === "unavailable" });
}

// The task's tagged line, and the note with that line in it. A new tag brings
// the rest of `arming` with it.
function taskCardAgentTagged({ contents, target, arming }, arm) {
  const tag = taskCardAgentTagEdit(target.rawLine, arm);
  if (!tag.ok) return tag;
  const line = arm && arming ? taskCardAgentArmLine(tag.line, arming) : tag.line;
  const { start } = taskReqLineSpans(contents)[target.line];
  return {
    ok: true,
    updated: contents.slice(0, start) + line + contents.slice(start + target.rawLine.length),
    target: { ...target, rawLine: line },
  };
}

// Launch or Update: the tag and the draft, together.
function taskCardAgentLaunchPlan(session, draft) {
  const tagged = taskCardAgentTagged(session, true);
  if (!tagged.ok) return tagged;
  return taskCardAgentBlockWrite(tagged.updated, tagged.target, draft);
}

// Edit in note: the same recipe on a task that asks for nothing yet. A block
// that can't be read is left alone, with the caret on it.
function taskCardAgentEditPlan(session, draft) {
  const tagged = taskCardAgentTagged(session, false);
  if (!tagged.ok) return tagged;
  if (!session.broken) return taskCardAgentBlockEdit(tagged.updated, tagged.target, draft);
  const task = taskBlockFindTask(tagged.updated, tagged.target.line);
  const block = task && taskBlockRead(tagged.updated, task).children.find(({ kind }) => kind.type === "sase-block");
  return { ok: true, updated: tagged.updated, cursor: { line: block ? block.lineIndex : tagged.target.line, ch: 0 } };
}

// The names a Notice lists after the machine: the workflow, extras and model.
function taskCardAgentSummary(session) {
  const { workflow, extras, model } = session.choices;
  const recipe = workflow && taskCardAgentRecipeOf(session);
  return [
    recipe ? recipe.name : "As written",
    ...session.catalog.extras.filter(({ key }) => extras.includes(key)).map(({ name }) => name),
    ...(model ? [model] : []),
  ].join(" · ");
}
