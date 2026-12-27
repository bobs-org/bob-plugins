// Read a saved recipe as the Agent composer's choices, and compose the text
// for a new set of choices. Every result starts from the saved text, so
// toggling back restores it byte for byte. Prose, `+project` and any macro or
// directive outside the choices are never touched or reordered.
//
// `choices` is `{ workflow, extras, model }`: a configured recipe id (null
// keeps the workflow as written), the extra keys that are on, and a model
// name (null for the default model). A field left out keeps the saved value.

function agentRecipeModelValue(text, token) {
  const args = text.slice(token.nameEnd, token.end);
  return args.replace(/^:`(.*)`$|^:(.*)$|^\((.*)\)$/s, "$1$2$3").trim();
}

function agentRecipeEscape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The first workflow, extra or model written where the scan cannot follow it:
// inside arguments, or in a `%{a | b}` group.
function agentRecipeHiddenToken({ text, tokens, opaque }, names) {
  const macros = names.map((name) => agentRecipeEscape(name).replace(/\//g, "(?:/|__)")).join("|");
  const pattern = new RegExp(`(?:^|[^\\w#%])(#!?(?:${macros})|%(?:model|m))(?![\\w/])`);
  const spans = [
    ...tokens.map((token) => [token.nameEnd, token.end]),
    ...opaque.filter((span) => span.kind === "alternation").map((span) => [span.start + 1, span.end]),
  ];
  for (const [start, end] of spans) {
    const hidden = pattern.exec(text.slice(start, end));
    if (hidden) return hidden[1];
  }
  return "";
}

// Why only the recipe as written can be used, or "".
function agentRecipeLock(scan, { workflows, extras, models }, names) {
  if (scan.broken) return scan.broken;
  if (scan.segmented) return "Several prompts, split by ---";
  if (workflows.length > 1) {
    const [first, second] = workflows;
    return first.name === second.name
      ? `#${first.name} appears twice`
      : `Two workflows, #${first.name} and #${second.name}`;
  }
  const repeated = extras.find((token, index) => extras.findIndex((other) => other.name === token.name) !== index);
  if (repeated) return `#${repeated.name} appears twice`;
  if (models.length > 1) return "The model is set twice";
  if (models.some((token) => !agentRecipeModelValue(scan.text, token))) return "The model has no name";
  const hidden = agentRecipeHiddenToken(scan, names);
  if (hidden) return `${hidden} is inside other syntax`;
  // Text after `#macro::` belongs to that macro. A workflow hands it on, so
  // extras and a model may sit there; any other macro may do as it likes.
  const [workflow] = workflows;
  const loose = [...workflows, ...models, ...extras].find((token) => !token.sure ||
    scan.tokens.some((other) => other.framed && other !== workflow && other.start <= token.start));
  return loose ? `${scan.text.slice(loose.start, loose.nameEnd)} is tied to the text around it` : "";
}

// Where the workflow's configured text sits. `lead` is the prose in front of
// its marker, which extras may have been added behind. Without the whole
// text verbatim, only the marker and its arguments count.
function agentRecipeWorkflowSpan(text, marker, recipe, extras) {
  const span = { start: marker.start, end: marker.end, lead: null, configured: false };
  if (!recipe) return span;
  const core = recipe.text.slice(recipe.markerStart);
  const end = marker.start + core.length;
  if (!text.startsWith(core, marker.start) || end < marker.end) return span;
  if (end > marker.end && end < text.length && !/\s/.test(text[end])) return span;
  const prose = recipe.text.slice(0, recipe.markerStart);
  let start = marker.start;
  for (let extra; prose && (extra = extras.find((token) => token.end === start - 1));) start = extra.start;
  start -= prose.length;
  if (start < 0 || !text.startsWith(prose, start) || (start > 0 && !/\s/.test(text[start - 1]))) return span;
  return { start: marker.start, end, lead: prose ? { start, end: start + prose.length } : null, configured: true };
}

function readAgentRecipe(value, catalog) {
  const scan = scanAgentRecipe(value);
  const { text } = scan;
  const macros = scan.tokens.filter((token) => token.kind === "macro");
  const workflows = macros.filter((token) => catalog.workflows.includes(token.name));
  const extras = macros.filter((token) => catalog.extras.some((extra) => extra.marker === token.name));
  const models = scan.tokens.filter(agentRecipeIsModel);
  const names = [...catalog.workflows, ...catalog.extras.map((extra) => extra.marker)];
  const locked = agentRecipeLock(scan, { workflows, extras, models }, names);

  const marker = workflows.length === 1 ? workflows[0] : null;
  const recipe = locked ? null : catalog.recipes.find((row) => row.marker === (marker ? marker.name : ""));
  const model = models.length === 1 ? { ...models[0], value: agentRecipeModelValue(text, models[0]) } : null;
  return {
    text,
    scan,
    locked,
    workflow: marker && {
      ...marker, recipeId: recipe ? recipe.id : null, span: agentRecipeWorkflowSpan(text, marker, recipe, extras),
    },
    extras,
    model,
    choices: {
      workflow: recipe ? recipe.id : null,
      extras: catalog.extras.filter((extra) => extras.some((token) => token.name === extra.marker))
        .map((extra) => extra.key),
      model: (model && model.value) || null,
    },
    plain: !locked && agentRecipeIsPlain(text, { marker, recipe, extras, model }, catalog),
  };
}

// A plain recipe is fully described by the choices: nothing is left once the
// configured workflow, extras and model are taken away.
function agentRecipeIsPlain(text, { marker, recipe, extras, model }, catalog) {
  if (!recipe) return false;
  if (model && !catalog.models.includes(model.value)) return false;
  if (!extras.every((token) =>
    catalog.extras.some((extra) => extra.text === text.slice(token.start, token.end)))) return false;
  const draft = agentRecipeDraft(text);
  for (const token of [...extras, ...(model ? [model] : [])].sort((a, b) => b.start - a.start)) {
    draft.remove(token.start, token.end);
  }
  return draft.text().trim() === recipe.text && !(marker && marker.framed);
}

// An editable copy of the saved text that remembers which parts are saved, so
// the edits it reports are exact.
function agentRecipeDraft(saved) {
  let parts = saved ? [{ at: 0, text: saved }] : [];
  const text = () => parts.map((part) => part.text).join("");
  const splice = (from, to, insert) => {
    const slice = (part, start, end) =>
      ({ at: part.at < 0 ? -1 : part.at + start, text: part.text.slice(start, end) });
    const before = [];
    const after = [];
    let offset = 0;
    for (const part of parts) {
      const { length } = part.text;
      if (offset < from) before.push(slice(part, 0, Math.min(length, from - offset)));
      if (offset + length > to) after.push(slice(part, Math.max(0, to - offset), length));
      offset += length;
    }
    parts = [...before, ...(insert ? [{ at: -1, text: insert }] : []), ...after];
  };
  // A removed token takes one space with it, or its line break when it had
  // the line to itself.
  const remove = (from, to) => {
    const now = text();
    const breakAfter = /^\r?\n/.exec(now.slice(to, to + 2));
    const breakBefore = /\r?\n$/.exec(now.slice(Math.max(0, from - 2), from));
    if (/[ \t]/.test(now[to] || "")) splice(from, to + 1, "");
    else if (/[ \t]/.test(now[from - 1] || "")) splice(from - 1, to, "");
    else if (breakAfter && (from === 0 || breakBefore)) splice(from, to + breakAfter[0].length, "");
    else if (breakBefore && to === now.length) splice(from - breakBefore[0].length, to, "");
    else splice(from, to, "");
  };
  const edits = () => {
    const list = [];
    let at = 0;
    let insert = "";
    for (const part of [...parts, { at: saved.length, text: "" }]) {
      if (part.at < 0) {
        insert += part.text;
        continue;
      }
      if (saved.slice(at, part.at) !== insert) list.push({ from: at, to: part.at, insert });
      insert = "";
      at = part.at + part.text.length;
    }
    return list;
  };
  return { text, splice, remove, edits };
}

// Compare the choices with the saved recipe. `null` marks an unknown choice.
function agentRecipeChanges(read, choices, catalog) {
  const { workflow, extras, model } = choices || {};
  const recipe = workflow == null || workflow === read.choices.workflow
    ? null : catalog.recipes.find((row) => row.id === workflow);
  const wanted = extras == null ? read.choices.extras : [...extras];
  const nextModel = model === undefined ? read.choices.model : model || null;
  const newModel = nextModel === read.choices.model ? undefined : nextModel;
  if (recipe === undefined || !wanted.every((key) => catalog.extras.some((extra) => extra.key === key)) ||
      (newModel && !AGENT_RECIPE_MODEL_RE.test(newModel))) return null;
  const on = (list, extra) => list.includes(extra.key);
  return {
    recipe,
    added: catalog.extras.filter((extra) => on(wanted, extra) && !on(read.choices.extras, extra)),
    dropped: catalog.extras.filter((extra) => !on(wanted, extra) && on(read.choices.extras, extra)),
    model: newModel,
    expected: {
      workflow: recipe ? recipe.id : read.choices.workflow,
      extras: catalog.extras.filter((extra) => on(wanted, extra)).map((extra) => extra.key),
      model: nextModel,
    },
  };
}

// A recipe written from nothing: model, extras in config order, workflow.
function agentRecipeFresh({ recipe, added, model }, eol) {
  const head = [...(model ? [`%m:${model}`] : []), ...added.map((extra) => extra.text)].join(" ");
  const body = recipe ? recipe.text : "";
  return head && body ? head + (recipe.prose ? eol : " ") + body : head || body;
}

// Whether taking tokens away would leave a workflow's `::` with no text.
function agentRecipeEmptiesText({ text, workflow, extras, model }, change) {
  if (!workflow || !workflow.framed) return false;
  const gone = extras.filter((token) => change.dropped.some((extra) => extra.marker === token.name));
  if (model && change.model === null) gone.push(model);
  const inside = gone.filter((token) => token.start > workflow.start).sort((a, b) => b.start - a.start);
  const rest = inside.reduce((left, token) => left.slice(0, token.start) + left.slice(token.end), text);
  return inside.length > 0 && !rest.slice(workflow.end).replace(/^:+/, "").trim();
}

// Append to a saved recipe. A line of its own keeps prose readable, and keeps
// a closing code fence a closing fence.
function agentRecipeAppend(draft, piece, ownLine, eol) {
  const now = draft.text();
  const end = now.trimEnd().length;
  const block = scanAgentRecipe(now).opaque
    .some((span) => (span.kind === "fence" || span.kind === "disabled") && span.end >= end);
  draft.splice(end, end, (end === 0 ? "" : ownLine || block ? eol : " ") + piece);
}

// The end of the line above `lineStart` when it holds tokens only, or -1.
function agentRecipeTokenLineEnd({ text, tokens }, lineStart) {
  const end = lineStart - (text[lineStart - 2] === "\r" ? 2 : 1);
  if (end <= 0) return -1;
  const start = text.lastIndexOf("\n", end - 1) + 1;
  const row = tokens.filter((token) => token.start >= start && token.end <= end);
  let at = start;
  let rest = "";
  for (const token of row) {
    rest += text.slice(at, token.start);
    at = token.end;
  }
  return row.length && !(rest + text.slice(at, end)).trim() ? end : -1;
}

// Replace the workflow in place, with new extras right in front of it.
function agentRecipeReplaceWorkflow(draft, { scan, workflow }, { recipe, added }, eol) {
  const { span } = workflow;
  const { text } = scan;
  const extras = added.map((extra) => extra.text).join(" ");
  let from = span.start;
  let insert = extras + (extras ? (recipe.prose ? eol : " ") : "") + recipe.text;
  // Without extras between them, the old prose and its marker are one piece.
  const joined = span.lead && span.lead.end === span.start;
  if (joined) from = span.lead.start;
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const above = joined && lineStart === from ? agentRecipeTokenLineEnd(scan, from) : -1;
  if (above >= 0 && (extras || !recipe.prose)) {
    // The old prose sat on a line below the model and extras. New extras join
    // that line, and so does a bare marker.
    from = above;
    insert = ` ${insert}`;
  } else if (recipe.prose && text.slice(lineStart, from).trim()) {
    insert = (extras ? " " : eol) + insert;
    if (/[ \t]/.test(text[from - 1])) from -= 1;
  }
  draft.splice(from, span.end, insert);
  if (span.lead && !joined) draft.splice(span.lead.start, span.lead.end, "");
}

// The model leads the recipe, behind any `+project`.
function agentRecipeInsertModel(draft, model, catalog, eol) {
  const read = readAgentRecipe(draft.text(), catalog);
  const project = agentRecipeLeadingProjectEnd(read.scan);
  if (project) {
    draft.splice(project, project, ` %m:${model}`);
    return;
  }
  const rest = read.text.trimStart();
  const start = read.text.length - rest.length;
  const span = read.workflow && read.workflow.span;
  const ownLine = (span && span.lead && span.lead.start === start) ||
    read.scan.opaque.some((item) => item.start === start && (item.kind === "fence" || item.kind === "disabled"));
  draft.splice(start, start, `%m:${model}${rest ? (ownLine ? eol : " ") : ""}`);
}

// Returns `{ ok, text, edits, changed, message }`. `edits` are ascending
// `{ from, to, insert }` over the saved text. A refusal keeps the saved text
// and says why in `message`. `options.eol` is the note's line ending.
function composeAgentRecipe(base, choices, catalog, options = {}) {
  const read = readAgentRecipe(base, catalog);
  const saved = read.text;
  const done = (text, edits) => ({ ok: true, text, edits, changed: text !== saved, message: "" });
  const refuse = (message) => ({ ok: false, text: saved, edits: [], changed: false, message });
  const change = agentRecipeChanges(read, choices, catalog);
  if (!change) return refuse("That choice is not configured");
  const { recipe, added, dropped, model } = change;
  if (!recipe && !added.length && !dropped.length && model === undefined) return done(saved, []);
  if (read.locked) return refuse(read.locked);

  const eol = options.eol || (saved.includes("\r\n") ? "\r\n" : "\n");
  if (!saved.trim()) {
    const text = agentRecipeFresh(change, eol);
    return done(text, text === saved ? [] : [{ from: 0, to: saved.length, insert: text }]);
  }
  const framed = read.scan.tokens.find((token) => token.framed);
  // A new workflow that takes no text drops the old one's `::`, and the text
  // behind it stays as plain prose.
  const unframe = Boolean(recipe && !recipe.takesText && read.workflow && read.workflow.framed);
  if (framed && !unframe) {
    const name = saved.slice(framed.start, framed.nameEnd);
    const owner = read.workflow && read.workflow.start === framed.start;
    // `::` hands all later text to its macro, so it needs one to hold on to,
    // and nothing can go at the end.
    if (owner ? recipe && !recipe.framable : !read.workflow && (recipe || added.length)) return refuse(`The text after ${name}:: belongs to it`);
  }

  if (!unframe && agentRecipeEmptiesText(read, change)) return refuse(`#${read.workflow.name}:: would have no text left`);

  const draft = agentRecipeDraft(saved);
  const now = () => readAgentRecipe(draft.text(), catalog);
  if (unframe) {
    const { end } = read.workflow;
    draft.splice(end, end + (saved.startsWith("::", end) ? 2 : 1), "");
  }
  if (read.model && model !== undefined) {
    const { start, end } = now().model;
    if (model) draft.splice(start, end, `%m:${model}`);
    else draft.remove(start, end);
  }
  for (const extra of dropped) {
    const token = now().extras.find((item) => item.name === extra.marker);
    draft.remove(token.start, token.end);
  }
  const { workflow } = read;
  if (workflow && recipe && recipe.text) {
    agentRecipeReplaceWorkflow(draft, now(), change, eol);
  } else if (workflow && !recipe) {
    const { start } = now().workflow;
    if (added.length) draft.splice(start, start, added.map((extra) => `${extra.text} `).join(""));
  } else {
    if (workflow) {
      const { span } = now().workflow;
      const joined = span.lead && span.lead.end === span.start;
      draft.remove(joined ? span.lead.start : span.start, span.end);
      if (span.lead && !joined) draft.splice(span.lead.start, span.lead.end, "");
    }
    if (added.length) agentRecipeAppend(draft, added.map((extra) => extra.text).join(" "), false, eol);
    if (recipe && recipe.text) agentRecipeAppend(draft, recipe.text, recipe.prose, eol);
  }
  if (model && !read.model) agentRecipeInsertModel(draft, model, catalog, eol);

  // Read the result back. It must say exactly what was chosen, or the person
  // edits this recipe by hand.
  const result = now();
  const { expected } = change;
  const name = (item) => (item.workflow ? item.workflow.name : "");
  if (result.locked || result.choices.workflow !== expected.workflow || result.choices.model !== expected.model ||
      result.choices.extras.join() !== expected.extras.join() || (!recipe && name(result) !== name(read))) {
    return refuse("This recipe is too complex to change safely");
  }
  return done(result.text, draft.edits());
}
