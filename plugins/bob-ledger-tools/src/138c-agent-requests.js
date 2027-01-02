// --- Agent requests: the machine an armed task will run on -----------------
// An open `#task` whose own line carries a live `#agent` is a request for
// SASE dispatch. Its machine is the one its direct `sase` block names, else the
// default. The task's capsule (`264`) and links to the task (`149a`) both draw
// it as `@apollo`, from the one tag and the one sentence built here. Owned by
// bob-cli `docs/task-tag-marks.md`, "Agent dispatch".
//
// An invalid block names no machine at all: the default would promise a run
// that dispatch will refuse. Every helper is synchronous and never throws.

const AGENT_MACHINE_TAG_CLASS = "bob-agent-machine-tag";
const AGENT_MACHINE_TAG_ATTR = "data-bob-agent-machine";
const AGENT_MACHINE_TAG_KIND_ATTR = "data-bob-agent-machine-kind";
const AGENT_MACHINE_TAG_COLOR_ATTR = "data-bob-agent-machine-color";
const AGENT_REQUESTS_NONE = Object.freeze(new Map());

function agentRequestsPossible(text) {
  return /#agent/i.test(String(text || ""));
}

// Zero-based task line → `{ recipe: "none" | "valid" | "invalid", machine,
// blocked }`, for armed open tasks only. `lines` and `markdown` are a note's
// physical lines and their `taskMarkdownIndex`.
function agentRequestIndex(lines, markdown) {
  try {
    const requests = new Map();
    for (const [index, task] of markdown.tasks) {
      if (TASK_TODO_CLOSED.has(task.statusSymbol) || !taskTodoHasAgentTag(lines[index])) continue;
      const owned = markdown.saseByOwner.has(index);
      const fence = owned ? taskTodoRecipe(markdown, index) : null;
      requests.set(index, Object.freeze({
        recipe: fence ? "valid" : owned ? "invalid" : "none",
        machine: (fence && fence.machine) || null,
        blocked: task.statusSymbol === "?",
      }));
    }
    return requests;
  } catch (error) {
    return AGENT_REQUESTS_NONE;
  }
}

// The last text asked for, as `{ text, lines, requests }`. Reading view asks
// once per rendered row, and every section of a note passes the same text.
let agentRequestsLastText = null;

function agentRequestsForText(text) {
  if (!agentRequestsLastText || agentRequestsLastText.text !== text) {
    const lines = text.split(/\r\n?|\n/);
    const requests = agentRequestsPossible(text)
      ? agentRequestIndex(lines, taskMarkdownIndex(lines, TASK_ANATOMY_DEFAULT_FILTER))
      : AGENT_REQUESTS_NONE;
    agentRequestsLastText = { text, lines, requests };
  }
  return agentRequestsLastText;
}

// The same for a CodeMirror document, built once per version from the note
// model the anatomy and TODO marks share.
function agentRequestsForDoc(doc) {
  try {
    return editorDocumentIndex(doc, "agentRequests", (facts) => {
      if (!agentRequestsPossible(facts ? facts.text() : doc.toString())) return AGENT_REQUESTS_NONE;
      const note = taskAnatomyNoteModelForDoc(doc);
      return note ? agentRequestIndex(note.texts, note.markdown) : AGENT_REQUESTS_NONE;
    }) || AGENT_REQUESTS_NONE;
  } catch (error) {
    return AGENT_REQUESTS_NONE;
  }
}

// Everything a tag shows about a request, for comparing two answers.
function agentRequestKey(request) {
  return request ? [request.recipe, request.machine || "", request.blocked ? "blocked" : ""].join("|") : "";
}

// `{ name, kind, color }`, or null when no machine can be named. `config` is
// `agentMachines()`, which is null without a valid list.
function agentRequestMachine(request, config) {
  try {
    if (!request || request.recipe === "invalid" || !config || config.invalid) return null;
    const pill = taskSaseMachinePillFor(request.machine, true, config);
    if (!pill) return null;
    return Object.freeze({
      name: pill.kind === "unknown" ? agentChipTrim(pill.name, AGENT_MACHINE_NAME_MAX) : pill.name,
      kind: pill.kind,
      color: pill.color,
    });
  } catch (error) {
    return null;
  }
}

// `waits` is everything the task waits for (`142u`), or nothing.
function agentRequestSentence(request, machine, waits) {
  if (machine.kind === "unknown") {
    return `Unknown machine "${machine.name}" · fix the name on the sase block`;
  }
  const lands = agentWaitLands(waits);
  const isAuto = machine.kind === "auto";
  if (isAuto && !request.blocked && !lands) return "Bob is picking a machine";
  return (isAuto ? "Bob will pick a machine" : "Will run on " + machine.name) +
    (machine.kind === "default" ? " (default machine)" : "") +
    (request.blocked ? " once unblocked" : "") +
    (lands ? (request.blocked ? " and " : " after ") + lands : "");
}

// What a surface draws for a request: its machine and the tooltip sentence,
// or null for no tag. `waits` is what the task waits for, or nothing.
function agentRequestTag(request, config, waits) {
  try {
    const machine = agentRequestMachine(request, config);
    return machine ? Object.freeze({ machine, sentence: agentRequestSentence(request, machine, waits) }) : null;
  } catch (error) {
    return null;
  }
}

// `(request, waits) → tag` for one paint pass, which reads the machine list at
// most once.
function agentRequestTagger(plugin) {
  const memo = new Map();
  return (request, waits) => request && typeof plugin.agentMachines === "function"
    ? agentRequestTag(request, plugin.agentMachines(memo), waits)
    : null;
}

// The sentence after a lead such as `Armed for SASE dispatch · `.
function agentRequestClause(tag) {
  if (tag.machine.kind === "auto") return tag.sentence; // It starts with Bob's name.
  return tag.sentence.charAt(0).toLowerCase() + tag.sentence.slice(1);
}

// --- The tag element ---------------------------------------------------------

function agentMachineTagOf(host) {
  for (const node of Array.from((host && host.childNodes) || [])) {
    const name = node && typeof node.getAttribute === "function" ? node.getAttribute("class") : "";
    if (String(name || "").split(/\s+/).includes(AGENT_MACHINE_TAG_CLASS)) return node;
  }
  return null;
}

// Give `host` exactly the tag for `machine`, or none. The span stays empty and
// CSS draws `@name`, so copying, searching and tag matching never see it.
function paintAgentMachineTag(host, machine) {
  try {
    const known = agentMachineTagOf(host);
    if (!machine) {
      if (known) host.removeChild(known);
      return null;
    }
    const doc = host.ownerDocument || (typeof document !== "undefined" ? document : null);
    const tag = known || doc.createElement("span");
    tag.setAttribute("class", AGENT_MACHINE_TAG_CLASS);
    tag.setAttribute(AGENT_MACHINE_TAG_ATTR, machine.name);
    tag.setAttribute(AGENT_MACHINE_TAG_KIND_ATTR, machine.kind);
    const hue = machine.color ? TASK_SASE_MACHINE_HUE_COLORS[machine.color] : "";
    for (const [name, value] of [["style", agentMachineStyle(machine)], [AGENT_MACHINE_TAG_COLOR_ATTR, hue]]) {
      if (value) tag.setAttribute(name, value);
      else if (typeof tag.removeAttribute === "function") tag.removeAttribute(name);
    }
    if (!known) host.appendChild(tag);
    return tag;
  } catch (error) {
    return null;
  }
}

// --- The `#agent` capsule ----------------------------------------------------

// `link` is what the capsule says besides: the run it waits for (`271t`) and
// the task's link in today's note (`142w`), or "".
function agentTagMarkTooltip(tag, link = "") {
  const [armed, toggle] = AGENT_TAG_MARK_TOOLTIP.split("\n");
  return [armed, tag && tag.sentence, link, toggle].filter(Boolean).join("\n");
}

// Dress a native `a.tag` or a widget host as the capsule. `tag` names the
// machine; without one the capsule stands alone.
function annotateAgentTagMark(el, tag = null, link = "") {
  if (el.classList) {
    el.classList.add("bob-task-tag-mark");
    el.classList.add(AGENT_TAG_MARK_CLASS);
  } else {
    el.setAttribute("class", "bob-task-tag-mark " + AGENT_TAG_MARK_CLASS);
  }
  const tooltip = agentTagMarkTooltip(tag, link);
  el.setAttribute("aria-label", tooltip);
  el.setAttribute("title", tooltip);
  el.setAttribute("data-tooltip-position", "top");
  paintAgentMachineTag(el, tag && tag.machine);
}

// Visible lines whose capsule may have changed though their own text did not:
// the machine comes from the lines below, and an opener can be bulleted or
// indented too deeply for the shared fence check.
function agentTagDirtyLineNumbers(update, currentSet) {
  const facts = editorDocumentFacts(update.view.state.doc);
  return Array.from(currentSet).filter((number) => {
    const line = facts && facts.line(number);
    return Boolean(line && line.text.includes(AGENT_TAG_TEXT));
  });
}

// Two capsules are equal only when they name the same machine, in the same
// color and words. The tooltip holds the name and the link, so a rename and a
// new link are covered too.
let AgentTagMarkWidget = null;
if (WidgetType && typeof WidgetType === "function") {
  AgentTagMarkWidget = class extends WidgetType {
    constructor(tag, link = "") {
      super();
      this.tag = tag || null;
      this.link = link;
      const { kind = "", color = "" } = (tag && tag.machine) || {};
      this.key = [kind, color || "", agentTagMarkTooltip(tag, link)].join("|");
    }

    eq(other) {
      return other instanceof AgentTagMarkWidget && other.key === this.key;
    }

    toDOM(view) {
      if (typeof document === "undefined") return null;
      const dom = buildTaskTagMarkElement(document, "agent", this.tag, this.link);
      addTaskTagMarkReveal(dom, view);
      return dom;
    }
  };
}
