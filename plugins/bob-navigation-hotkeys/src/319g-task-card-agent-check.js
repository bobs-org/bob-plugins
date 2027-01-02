// May this draft launch? Pure rules over a `sase bob preview` report and the
// recipe checker's replies. They are an early warning: dispatch reads the saved
// recipe again and has the last word. Anything unknown says no.

// The preview hashes the saved bytes, and an editor may have turned CRLF
// into LF.
function taskCardAgentDigestMatches(text, digest) {
  const crypto = requireOptionalNodeModule("crypto");
  if (!crypto || !digest) return false;
  const matches = (value) => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}` === digest;
  return matches(text) || (text.includes("\n") && matches(text.replace(/\r?\n/g, "\r\n")));
}

// Whether the preview read the recipe and machine this stage was opened on.
// They are compared with the saved block, never with the draft. Bob answers
// with the machine's configured name, where the block may hold an old one.
function taskCardAgentPreviewIsCurrent(preview, saved, machines) {
  const { block, machine } = preview;
  if (!block) return false;
  const recipe = block.present
    ? Boolean(saved.payload) && taskCardAgentDigestMatches(saved.payload, block.digest)
    : !saved.payload.trim();
  const named = machine && machine.named ? machine.name : null;
  return recipe && taskCardAgentSameMachine(named, saved.machine, machines);
}

// One `modes` row as `{ ok, code, message }`.
function taskCardAgentRowVerdict(preview, mode, { machineKnown }) {
  const no = (code, message) => ({ ok: false, code, message });
  const row = preview.modes[mode];
  if (!row) return no("mode_unavailable", "The check did not cover this workflow");
  const { refusal, arming } = row;
  if (refusal && refusal.code !== "wrong_machine") return no(refusal.code, refusal.message);
  if (!preview.project) {
    return no("no_project", preview.projectKey ? "This project has no name to show" : "This task has no project");
  }
  if (!row.visibility) return no("visibility_unknown", "Can't tell if the project is public or private");
  if (row.allowed) return { ok: true, code: "", message: "" };
  // Another machine dispatches this task. `arming` is the answer without that
  // one reason, so it counts only when we know whose task it is.
  if (refusal && machineKnown && preview.machine && (preview.machine.known || preview.machine.auto) && preview.machine.owner) {
    if (!arming) {
      return no(refusal.code, `This task runs on ${preview.machine.owner}. Update sase-bob to launch it from here`);
    }
    if (arming.allowed) return { ok: true, code: "", message: "" };
    if (arming.refusal) return no(arming.refusal.code, arming.refusal.message);
  }
  return refusal ? no(refusal.code, refusal.message) : no("refused", "Dispatch refuses this task");
}

// Which preview rows a draft needs. The saved workflow has a mode the preview
// worked out itself. A new one has only what the config says about it.
function taskCardAgentDraftModes(preview, { recipe, keepsWorkflow }) {
  if (keepsWorkflow && preview.block && preview.block.mode) return [preview.block.mode];
  const mode = recipe ? recipe.mode : "direct";
  return recipe && recipe.requiresPlan && mode !== "plan" ? [mode, "plan"] : [mode];
}

// `draft` is `{ recipe, keepsWorkflow, changed, machineKnown }`. `estimate`
// says the preview has not seen this exact text.
function taskCardAgentEligibility(preview, draft) {
  const modes = taskCardAgentDraftModes(preview, draft);
  const verdicts = modes.map((mode) => taskCardAgentRowVerdict(preview, mode, draft));
  const refused = verdicts.find((verdict) => !verdict.ok);
  const rows = modes.map((mode) => preview.modes[mode]).filter(Boolean);
  const visibilities = rows.map((row) => row.visibility);
  return Object.freeze({
    ok: !refused,
    code: refused ? refused.code : "",
    message: refused ? refused.message : "",
    project: preview.project,
    visibility: visibilities.includes("public") ? "public"
      : visibilities.length && visibilities.every((value) => value === "private") ? "private" : "",
    size: modes.length > 1 ? "large" : (rows[0] && rows[0].size) || "",
    swarm: modes.includes("research"),
    estimate: draft.changed,
  });
}

// What a recipe check says about a launch. A macro SASE does not know is only
// a warning in the editor, but an agent would read it as plain text.
function taskCardAgentRecipeProblem(text, check) {
  const issues = (check && check.issues) || [];
  const unknown = issues.find((issue) => issue.code === "unknown_macro");
  if (unknown) {
    const name = /#!?[\w/]+/.exec(text.slice(unknown.from)) || [text.slice(unknown.from, unknown.to)];
    return `SASE doesn't know ${name[0].replace("#!", "#")}`;
  }
  const error = issues.find((issue) => issue.severity === "error");
  return error ? error.message || "SASE can't read this recipe" : "";
}
