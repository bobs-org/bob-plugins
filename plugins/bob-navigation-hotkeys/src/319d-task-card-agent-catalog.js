// The Task Card's configured Agent recipes. Reads `agent_card.recipes`,
// `extras` and `models` from the shared Bob config, beside
// `agent_card.delegate`. A bad row is skipped and named in `issues`, so one
// typo never takes the other choices away. Pure apart from the config read.

const AGENT_RECIPE_MODES = Object.freeze(["direct", "plan", "research"]);
const AGENT_RECIPE_MAX_RECIPES = 9;
const AGENT_RECIPE_MAX_EXTRAS = 6;
// Letters the Agent stage and the Task Card keep for themselves.
const AGENT_RECIPE_RESERVED_KEYS = "aemnqrx";
// Workflows that compete with each other, configured or not. A recipe that
// holds one of these must never get a second.
const AGENT_RECIPE_WORKFLOWS = Object.freeze(["plan", "tale", "epic", "if_so_plan", "research_swarm"]);
// Of those, the ones that take no text. SASE rejects `::` on them.
const AGENT_RECIPE_TEXTLESS_WORKFLOWS = Object.freeze(["plan", "tale", "epic", "if_so_plan"]);
const AGENT_RECIPE_MODEL_RE = /^@?[A-Za-z0-9](?:[\w./@-]*[\w@-])?$/;

const AGENT_RECIPE_BUILTIN_ROWS = Object.freeze([
  Object.freeze({ id: "do", name: "Do", hint: "Work on the task as written", mode: "direct" }),
  Object.freeze({ id: "plan", name: "Plan", hint: "Plan first, then build", text: "#plan", mode: "plan" }),
  Object.freeze({
    id: "research", name: "Research", hint: "Investigate and write a report",
    text: "#research_swarm", mode: "research",
  }),
]);

function agentRecipeIsModel(token) {
  return token.kind === "directive" && (token.name === "m" || token.name === "model");
}

function agentRecipeRowText(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Rules every configured text keeps, because it is written into a recipe that
// already holds the person's own words. Returns a reason, or "".
function agentRecipeTextIssue(scan) {
  if (scan.broken) return scan.broken;
  if (scan.segmented) return "text can't hold a --- line";
  if (scan.tokens.some((token) => token.kind === "project")) return "text can't name a project";
  if (scan.tokens.some(agentRecipeIsModel)) return "text can't set a model";
  if (scan.tokens.some((token) => token.framed)) return "text can't use :: or a trailing colon";
  if (scan.tokens.some((token) => !token.sure) || scan.opaque.some((span) => span.kind !== "code")) {
    return "text is too complex to place safely";
  }
  return "";
}

function agentRecipeNormalizeRecipe(row, { recipes, workflows }) {
  const id = agentRecipeRowText(row.id);
  const name = agentRecipeRowText(row.name);
  if (!/^[A-Za-z][\w-]*$/.test(id)) return { issue: "id must be a word" };
  if (!name || name.includes("\n")) return { issue: "name must be one line of text" };
  if (recipes.some((recipe) => recipe.id === id)) return { issue: `id ${id} is already used` };
  if (!AGENT_RECIPE_MODES.includes(row.mode)) return { issue: "mode must be direct, plan or research" };
  for (const key of ["text", "hint"]) {
    if (row[key] != null && typeof row[key] !== "string") return { issue: `${key} must be text` };
  }
  for (const key of ["default", "requires_plan"]) {
    if (row[key] != null && typeof row[key] !== "boolean") return { issue: `${key} must be true or false` };
  }
  const text = agentRecipeRowText(row.text);
  const scan = scanAgentRecipe(text);
  const issue = agentRecipeTextIssue(scan);
  if (issue) return { issue };
  const macros = scan.tokens.filter((token) => token.kind === "macro");
  const marker = macros[0];
  if (text && !marker) return { issue: "text needs a macro, such as #plan" };
  // The marker is how a saved recipe is recognized, so it must be the only
  // workflow in its text and belong to one row.
  const rival = macros.slice(1).find((macro) => macro.name === marker.name || workflows.includes(macro.name));
  if (rival) return { issue: `text has two workflows, #${marker.name} and #${rival.name}` };
  const twin = recipes.find((recipe) => (marker ? recipe.macros.includes(marker.name) : !recipe.text));
  if (twin) return { issue: marker ? `${twin.name} already uses #${marker.name}` : `${twin.name} already has no text` };
  return {
    value: Object.freeze({
      id,
      name,
      hint: agentRecipeRowText(row.hint),
      text,
      mode: row.mode,
      requiresPlan: row.requires_plan === true,
      isDefault: row.default === true,
      marker: marker ? marker.name : "",
      markerStart: marker ? marker.start : 0,
      markerEnd: marker ? marker.end : 0,
      prose: Boolean(text) && scan.tokens[0].start !== 0,
      // Whether `::` framing can follow the text and still belong to it.
      framable: Boolean(marker) && macros[macros.length - 1].end === text.length && /[\w)]$/.test(text) &&
        !/^[^(]*:/.test(text.slice(macros[macros.length - 1].start)),
      // Whether the recipe can be handed text with `::` at all.
      takesText: macros.some((macro) => !AGENT_RECIPE_TEXTLESS_WORKFLOWS.includes(macro.name)),
      macros: Object.freeze(macros.map((macro) => macro.name)),
    }),
  };
}

function agentRecipeNormalizeExtra(row, { recipes, extras, workflows }) {
  const key = agentRecipeRowText(row.key).toLowerCase();
  const name = agentRecipeRowText(row.name);
  if (!/^[a-z]$/.test(key) || AGENT_RECIPE_RESERVED_KEYS.includes(key)) {
    return { issue: `key must be one letter other than ${[...AGENT_RECIPE_RESERVED_KEYS].join(" ")}` };
  }
  if (!name || name.includes("\n")) return { issue: "name must be one line of text" };
  const text = agentRecipeRowText(row.text);
  const scan = scanAgentRecipe(text);
  const issue = agentRecipeTextIssue(scan);
  if (issue) return { issue };
  const [marker] = scan.tokens;
  if (!marker || marker.kind !== "macro" || marker.start !== 0 || marker.end !== text.length) {
    return { issue: "text must be one macro, such as #beau" };
  }
  const twin = extras.find((extra) => extra.key === key || extra.marker === marker.name);
  if (twin) return { issue: `${twin.name} already uses ${twin.key === key ? `key ${key}` : `#${marker.name}`}` };
  const owner = recipes.find((recipe) => recipe.macros.includes(marker.name));
  if (owner) return { issue: `#${marker.name} is already part of ${owner.name}` };
  if (workflows.includes(marker.name)) return { issue: `#${marker.name} is a workflow, not an extra` };
  return { value: Object.freeze({ key, name, text, marker: marker.name }) };
}

function agentRecipeNormalizeModel(row, { models }) {
  const model = typeof row === "string" ? row.trim() : "";
  if (!AGENT_RECIPE_MODEL_RE.test(model)) return { issue: "must be a model name, such as opus" };
  if (models.includes(model)) return { issue: `${model} is listed twice` };
  return { value: model };
}

// Normalize one parsed `agent_card:` mapping. Without `recipes` the built-in
// Do, Plan and Research apply; extras and models have no built-ins. An empty
// or wholly invalid list leaves `recipes` empty, and only Edit remains.
function normalizeAgentRecipeCatalog(agentCard) {
  const card = agentCard && typeof agentCard === "object" && !Array.isArray(agentCard) ? agentCard : {};
  const issues = [];
  const state = { recipes: [], extras: [], models: [], workflows: [...AGENT_RECIPE_WORKFLOWS] };
  const readRows = (key, label, normalize, limit = Infinity) => {
    let rows = card[key];
    if (rows == null) rows = key === "recipes" ? AGENT_RECIPE_BUILTIN_ROWS : [];
    if (!Array.isArray(rows)) {
      issues.push(`agent_card.${key} must be a list`);
      return;
    }
    rows.forEach((row, index) => {
      const mapping = row && typeof row === "object" && !Array.isArray(row);
      const named = mapping && typeof row.name === "string" ? row.name.trim().slice(0, 40) : "";
      const where = `${label} ${index + 1}${named ? ` (${named})` : ""}`;
      if (state[key].length >= limit) {
        issues.push(`${where}: only ${limit} fit`);
        return;
      }
      const result = key !== "models" && !mapping ? { issue: "must be a mapping" } : normalize(row, state);
      if (result.issue) {
        issues.push(`${where}: ${result.issue}`);
        return;
      }
      state[key].push(result.value);
      if (key === "recipes" && result.value.marker) state.workflows.push(result.value.marker);
    });
  };
  readRows("recipes", "Recipe", agentRecipeNormalizeRecipe, AGENT_RECIPE_MAX_RECIPES);
  readRows("extras", "Extra", agentRecipeNormalizeExtra, AGENT_RECIPE_MAX_EXTRAS);
  readRows("models", "Model", agentRecipeNormalizeModel);

  const defaults = state.recipes.filter((recipe) => recipe.isDefault);
  if (defaults.length > 1) {
    issues.push(`${defaults[0].name} is the default; ${defaults[1].name} can't be one too`);
  }
  const first = defaults[0] || state.recipes[0];
  return Object.freeze({
    recipes: Object.freeze(state.recipes),
    extras: Object.freeze(state.extras),
    models: Object.freeze(state.models),
    workflows: Object.freeze([...new Set(state.workflows)]),
    defaultId: first ? first.id : null,
    issues: Object.freeze(issues),
  });
}

// One catalog per parsed config. The shared snapshot returns the same frozen
// object until the file changes, so opening the stage costs one stat.
const agentRecipeCatalogs = new WeakMap();

function taskCardAgentRecipeCatalog(options = {}) {
  let card = null;
  try {
    const opts = options && typeof options === "object" ? options : {};
    const snapshot = sharedConfigSnapshot(opts);
    const parsed = snapshot && snapshot.status === "ok" ? snapshot.parsed : null;
    card = parsed && typeof parsed === "object" ? parsed[TASK_CARD_AGENT_CONFIG_SECTION] : null;
  } catch (_error) {
    card = null;
  }
  if (!card || typeof card !== "object") return normalizeAgentRecipeCatalog(null);
  if (!agentRecipeCatalogs.has(card)) agentRecipeCatalogs.set(card, normalizeAgentRecipeCatalog(card));
  return agentRecipeCatalogs.get(card);
}
