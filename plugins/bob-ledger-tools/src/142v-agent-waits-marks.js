// --- Agent waits: the two marks ------------------------------------------------
// What a wait (`142u`) looks like on each end of its link. The tagged task gets
// a chip after its `#agent` capsule: `⧗ after “Fix the parser” · needs you`.
// The task it waits for gets a quiet count: `↳ 1 agent next`. Both views build
// the same elements from the models here. Display-only: a click opens the other
// task and changes nothing. Contract: `docs/agent-waits.md`.

const AGENT_WAIT_CHIP_CLASS = "bob-agent-wait";
const AGENT_NEXT_MARK_CLASS = "bob-agent-next";
const AGENT_WAIT_GLYPH = "⧗ ";
const AGENT_WAIT_CHIP_SIDE = 1;
// After the TODO pill and the chip of the task's own agent.
const AGENT_NEXT_MARK_SIDE = 2;
const AGENT_WAIT_TOOLTIP_ITEMS = 3;
const AGENT_WAIT_BLOCK_WORD = "**LINKS";

// Up to three lines, then how many more. Never `::`, which Dataview would scan
// in an attribute.
function agentWaitTooltip(head, items, ...tail) {
  const more = items.length - AGENT_WAIT_TOOLTIP_ITEMS;
  return [
    head,
    ...items.slice(0, AGENT_WAIT_TOOLTIP_ITEMS),
    ...(more > 0 ? [`+${more} more`] : []),
    ...tail.filter(Boolean),
  ].join("\n").replace(/:{2,}/g, ":");
}

// The waiting task's chip, or null when nothing holds it. `opens` is where a
// click leads, or null when the link finds no task.
function agentWaitChipModel(waits) {
  const chip = agentWaitChip(waits);
  if (!chip) return null;
  const open = agentWaitsUnfinished(waits);
  const [{ title, locator }] = open;
  const words = (wait) => AGENT_WAIT_REASONS[wait.reason][1];
  const isOne = open.length === 1;
  return Object.freeze({
    className: AGENT_WAIT_CHIP_CLASS,
    tone: chip.amber ? "amber" : "pending",
    text: chip.text,
    tooltip: agentWaitTooltip(
      isOne ? `Waits for “${title}”` : `Waits for ${open.length} tasks`,
      isOne
        ? [words(open[0])]
        : open.map((wait) => `“${wait.title}”: ${words(wait).charAt(0).toLowerCase()}${words(wait).slice(1)}`),
      agentWaitStarts(waits),
      locator && (isOne ? "Click to open it" : `Click to open “${title}”`),
    ),
    opens: locator && agentWaitLocated(locator),
  });
}

// The mark of a task that tagged tasks wait for. `entries` are those tasks
// (`271q`). `waits` is said instead of `next` once Bryan has to act on this
// task before they can start.
function agentNextMarkModel(locator, entries) {
  if (!entries || !entries.length) return null;
  const count = entries.length;
  const isStuck = entries.some((entry) => entry.waits.some((wait) =>
    wait.locator === locator && (wait.state === "needs_you" || wait.state === "refused")));
  const agents = count === 1 ? "1 agent" : `${count} agents`;
  const verb = (word) => (count === 1 ? `${word}s` : word);
  return Object.freeze({
    className: AGENT_NEXT_MARK_CLASS,
    tone: isStuck ? "amber" : "pending",
    text: `↳ ${agents} ${isStuck ? verb("wait") : "next"}`,
    tooltip: agentWaitTooltip(
      isStuck ? `${agents} ${verb("wait")} for this task` : `${agents} ${verb("start")} after this lands`,
      entries.map((entry) => entry.title),
      count === 1 ? "Click to open it" : "Click to show the links",
    ),
    // One waiting task, or this task's LINKED FROM row, which lists them all.
    opens: count === 1
      ? { path: entries[0].path, blockId: entries[0].blockId, ...(entries[0].blockId ? {} : { line: entries[0].line }) }
      : { ...agentWaitLocated(locator), isList: true },
  });
}

// Where each mark goes on its task line, in UTF-16 offsets.
function agentWaitChipOffset(line) {
  const tag = /(?:^|\p{White_Space})#agent(?=$|[\p{White_Space}\])}:.,;!?])/iu.exec(taskTodoVisibleTagText(line));
  return tag ? tag.index + tag[0].length : -1;
}

function agentNextMarkOffset(line, folder) {
  const links = agentLinkTokens(line, folder);
  return links.length ? links[links.length - 1].end : taskTodoTitleEnd(line);
}

// `open(newTab)` runs on a click, Enter or Space. A press never moves the
// caret or takes the focus from the editor.
function buildAgentWaitMark(doc, model, open) {
  const host = doc.createElement("span");
  host.setAttribute("class", model.className);
  host.setAttribute("data-bob-agent-wait-tone", model.tone);
  host.setAttribute("aria-label", model.tooltip);
  host.setAttribute("data-tooltip-position", "top");
  host.setAttribute("contenteditable", "false");
  let text = model.text;
  if (text.startsWith(AGENT_WAIT_GLYPH)) {
    text = text.slice(AGENT_WAIT_GLYPH.length);
    const glyph = doc.createElement("span");
    glyph.setAttribute("class", "bob-agent-wait-glyph");
    glyph.setAttribute("aria-hidden", "true");
    host.appendChild(glyph);
  }
  host.appendChild(doc.createTextNode(text));
  if (!model.opens) {
    host.setAttribute("role", "img");
    return host;
  }
  host.setAttribute("role", "link");
  host.setAttribute("tabindex", "0");
  const activate = (event) => {
    const how = taskLinkAgentMarkActivation(event, Boolean(Platform && Platform.isMacOS));
    if (!how) return;
    event.preventDefault();
    event.stopPropagation();
    open(how === "note");
  };
  host.addEventListener("mousedown", (event) => event.preventDefault());
  host.addEventListener("click", activate);
  host.addEventListener("keydown", activate);
  return host;
}

let AgentWaitWidget = null;
if (typeof WidgetType === "function") {
  AgentWaitWidget = class extends WidgetType {
    constructor(model, open) {
      super();
      this.model = model;
      this.open = open;
      this.key = JSON.stringify(model);
    }

    eq(other) {
      return other instanceof AgentWaitWidget && other.key === this.key;
    }

    toDOM(view) {
      const doc = (view && view.dom && view.dom.ownerDocument) || document;
      return buildAgentWaitMark(doc, this.model, (newTab) => this.open(this.model, newTab));
    }
  };
}
