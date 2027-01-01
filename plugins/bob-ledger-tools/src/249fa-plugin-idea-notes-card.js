// Idea notes on cards (bob-cli docs/idea-notes.md). An Area or Project Card
// with an idea note gets an Ideas row: a link to the note and a count for each
// priority. The idea note gets a small card of its own with the same counts,
// mounted by the Area/Project host. Counts come from the Tasks plugin's data;
// until it has loaded there are none, never zeros. Painting never runs bob.
const IDEA_NOTE_CARD_KIND = "idea_note";
const HOME_CARD_KINDS = Object.freeze(["area", "project", IDEA_NOTE_CARD_KIND]);
const IDEA_NOTE_DUE_HEADING = "Due today";
// The Tasks plugin numbers its priorities; a level's label is also its heading
// in the idea note.
const IDEA_NOTE_LEVELS = Object.freeze([
  Object.freeze({ label: "P1", value: "high", tasks: "1" }),
  Object.freeze({ label: "P2", value: "medium", tasks: "2" }),
  Object.freeze({ label: "P3", value: "low", tasks: "4" }),
  Object.freeze({ label: "P4", value: "lowest", tasks: "5" }),
]);

// The Tasks plugin replaces its array on every change, so one array and day
// always give the same counts.
const ideaNoteCountsMemo = new WeakMap();

function ideaNoteTaskIsOpen(task) {
  return !["DONE", "CANCELLED", "NON_TASK"].includes(task?.status?.type);
}

// A Ready task whose own date is today waits under `Due today` until it is
// answered, and an answer stamps it fresh.
function ideaNoteTaskIsDue(task, today) {
  return planTaskStatusSymbol(task) === " "
    && planTaskScheduledDay(task) === today
    && !freshnessInlineFields(task.originalMarkdown, "fresh").some((field) => planDayNumber(field.value) === today);
}

function ideaNoteDayText(day) {
  const text = String(day);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}`;
}

// Open tasks of the note at `path`: how many, by level, due today, and the next
// date after today. `today` is a planDayNumber.
function ideaNoteCounts(tasks, path, today) {
  const counts = { total: 0, levels: [], due: 0, next: "" };
  const byLevel = new Map();
  let next = null;
  for (const task of tasks) {
    if (planTaskPath(task) !== path || !ideaNoteTaskIsOpen(task)) continue;
    counts.total += 1;
    byLevel.set(String(task.priority), (byLevel.get(String(task.priority)) || 0) + 1);
    if (ideaNoteTaskIsDue(task, today)) counts.due += 1;
    const day = planTaskScheduledDay(task);
    if (day !== null && day > today && (next === null || day < next)) next = day;
  }
  for (const level of IDEA_NOTE_LEVELS) {
    const count = byLevel.get(level.tasks) || 0;
    if (count) counts.levels.push({ label: level.label, value: level.value, count });
  }
  if (next !== null) counts.next = ideaNoteDayText(next);
  return counts;
}

// What both cards show about the idea note at `path`. `counts` is null until
// the Tasks plugin has loaded.
function ideaNoteReadout(path, tasks, now = new Date()) {
  const stem = homeCardStem(path);
  const readout = { path, name: notebookCardHumanizeStem(stem) || stem, counts: null };
  if (!Array.isArray(tasks)) return readout;
  const today = planDayNumber(now);
  let memo = ideaNoteCountsMemo.get(tasks);
  if (!memo || memo.today !== today || memo.length !== tasks.length) {
    memo = { today, length: tasks.length, byPath: new Map() };
    ideaNoteCountsMemo.set(tasks, memo);
  }
  if (!memo.byPath.has(path)) memo.byPath.set(path, ideaNoteCounts(tasks, path, today));
  readout.counts = memo.byPath.get(path);
  return readout;
}

// The small card of the idea note at `input.path`, or null for another note.
function ideaNoteCardModel(input = {}) {
  const path = homeCardPath(input.path);
  const frontmatter = input.frontmatter || {};
  if (!path || homeCardPathExcluded(path) || !ideaNoteFactsOfFrontmatter(frontmatter).isIdeaNote) return null;
  const title = homeCardTitleModel(input.sourceText, frontmatter, notebookCardHumanizeStem(homeCardStem(path)));
  if (!title.text) return null;
  const material = homeCardMaterial(IDEA_NOTE_CARD_KIND, input.hue, false);
  const crumbs = homeCardWalkAncestry(path, frontmatter, { resolveParent: input.resolveParent }).crumbs;
  const where = { type: "tile" };
  if (crumbs.length) where.parent = "kicker";
  if (homeCardHasOwn(frontmatter, "created")) where.created = "foot";
  return {
    kind: IDEA_NOTE_CARD_KIND,
    path,
    stem: homeCardStem(path),
    title,
    hue: material.hue,
    material,
    crumbs: homeCardCrumbParts(crumbs, material),
    subtitle: input.owner ? null : {
      kind: "lifecycle",
      word: "NO OWNER",
      text: "NO OWNER · fix its parent: link",
      detail: "fix its parent: link",
      tooltip: "An idea note's parent: must name one area or project",
      icon: "triangle-alert",
      tone: "warning",
    },
    where,
    managed: homeCardManagedMap(),
    created: { present: homeCardHasOwn(frontmatter, "created") },
    ideas: input.ideas || null,
  };
}

function ideaNoteTasksText(count) {
  return `${count} ${count === 1 ? "task" : "tasks"}`;
}

function ideaNoteRowLink(doc, options, className, target, tooltip) {
  const link = propertyCardKitLink(doc, className, target, false);
  link.setAttribute("aria-label", tooltip);
  propertyCardKitBindLink(link, (event) => options?.onLink?.(target, event));
  return link;
}

// The Ideas row of an Area or Project Card, or the readout of the idea note's
// own card. Returns null when there is nothing to say.
function ideaNoteRowDom(doc, model, options = {}) {
  const ideas = model?.ideas;
  if (!ideas) return null;
  const own = model.kind === IDEA_NOTE_CARD_KIND;
  const { counts, name } = ideas;
  if (own && !counts) return null;
  const note = ideas.path.replace(/\.md$/i, "");
  const row = homeCardDomEl(doc, "div", "bob-home-card-ideas");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Parked tasks");
  if (own) {
    const total = homeCardDomEl(doc, "span", "bob-home-card-ideas-total");
    row.appendChild(homeCardDomText(doc, total, counts.total ? ideaNoteTasksText(counts.total) : "No tasks"));
  } else {
    const link = ideaNoteRowLink(doc, options, "bob-home-card-ideas-link", note, `Open ${name}`);
    const icon = homeCardDomEl(doc, "span", "bob-home-card-ideas-icon");
    icon.setAttribute("aria-hidden", "true");
    link.appendChild(homeCardDomText(doc, icon, "💡"));
    row.appendChild(homeCardDomText(doc, link, name));
  }
  for (const level of counts?.levels || []) {
    const count = ideaNoteRowLink(doc, options, "bob-home-card-ideas-count", `${note}#${level.label}`,
      `${ideaNoteTasksText(level.count)} at ${level.label} in ${name}`);
    count.setAttribute("data-ideas-level", level.label);
    const mark = buildPriorityMarkElement(doc, priorityMarkModel(level.value, null), { decorative: true, inheritColor: true });
    if (mark) count.appendChild(mark);
    const label = homeCardDomEl(doc, "span", "bob-home-card-ideas-level");
    count.appendChild(homeCardDomText(doc, label, level.label));
    row.appendChild(homeCardDomText(doc, count, ` ${level.count}`));
  }
  if (counts?.due) {
    const due = ideaNoteRowLink(doc, options, "bob-home-card-ideas-count bob-home-card-ideas-due",
      `${note}#${IDEA_NOTE_DUE_HEADING}`, `${ideaNoteTasksText(counts.due)} due today in ${name}`);
    row.appendChild(homeCardDomText(doc, due, `${counts.due} due`));
  }
  if (own && counts.next) {
    const next = homeCardDomEl(doc, "span", "bob-home-card-ideas-next");
    next.setAttribute("title", `The next date of a task here: ${counts.next}`);
    row.appendChild(homeCardDomText(doc, next, `next ${homeCardDateLabel(counts.next, homeCardCalendarDate())}`));
  }
  return row;
}

function ideaNoteAppendRow(doc, card, model, options) {
  const row = ideaNoteRowDom(doc, model, options);
  if (!row) return;
  const wrap = homeCardDomEl(doc, "div", "bob-home-card-collapsible");
  wrap.appendChild(row);
  card.appendChild(wrap);
}

class BobLedgerToolsIdeaNotesCardMixin {
  ideaNoteReadoutFor(path) {
    return ideaNoteReadout(path, this.tasksCacheState() === "Warm" ? planBlockTasks(this.app) : null);
  }

  // Add the Ideas row to an Area or Project Card model. The pair must read from
  // both sides, as it does for bob.
  homeCardAttachIdeas(model) {
    const ideaNote = ideaNoteInVault(model.path, ideaNoteNamedBy);
    if (!ideaNote) return model;
    model.ideas = this.ideaNoteReadoutFor(ideaNote);
    model.where = { ...model.where, idea_note: "row" };
    return model;
  }

  ideaNoteCardModelFor(path, frontmatter, sourceText) {
    if (!ideaNoteFactsOfFrontmatter(frontmatter).isIdeaNote) return null;
    return ideaNoteCardModel({
      path,
      frontmatter,
      sourceText,
      hue: this.homeCardHueFor(path),
      owner: ideaNoteInVault(path, ideaNoteOwnerOf),
      resolveParent: (target, from) => this.homeCardResolveParent(target, from),
      ideas: this.ideaNoteReadoutFor(path),
    });
  }
}
