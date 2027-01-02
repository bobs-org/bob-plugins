// The machine an armed task will run on (bob-cli docs/task-tag-marks.md "Agent
// dispatch"): the pure request model, then the `#agent` capsule and the marks of
// links to the task over the real CodeMirror packages and the real note store.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers: h, makeVaultPlugin, mountExtension } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const MACHINES = Object.freeze({
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "server", color: "orange" }],
  defaultName: "athena",
  invalid: false,
});
const TASK = "- [ ] #task Fix it #agent ^fix";
// A block as it hangs under a task: the body of a bulleted one lines up past its bullet.
function block(opener, indent = "\t") {
  const inside = indent + (/^[-*] /.test(opener) ? "  " : "");
  return [indent + opener, inside + "#plan", inside + /`{3}|~{3}/.exec(opener)[0]].join("\n");
}
const owned = (opener, task = TASK) => `${task}\n${block(opener)}`;

const requestOf = (text, line = 0) => h.agentRequestsForText(text).requests.get(line) || null;
// What a surface shows for the task on `line`: `[name, kind, sentence]` or null.
function shownFor(text, { line = 0, config = MACHINES } = {}) {
  const tag = h.agentRequestTag(requestOf(text, line), config);
  return tag && [tag.machine.name, tag.machine.kind, tag.sentence];
}

test("each kind of sase block names its machine, the default, or none", () => {
  const apollo = ["apollo", "named", "Will run on apollo"];
  const athena = ["athena", "default", "Will run on athena (default machine)"];
  const cases = [
    [owned("```sase @apollo"), apollo],
    [owned("```sase @Apollo"), apollo],
    [owned("- ```sase @apollo"), apollo],
    [`${TASK}\n${block("```sase @apollo", "\t\t\t")}`, null],
    [`${TASK}\n\t\`\`\`sase @apollo\n\t\`\`\``, apollo],
    [TASK, athena],
    [owned("```sase"), athena],
    [owned("```js"), athena],
    [owned("```sase @zeus"), ["zeus", "unknown", 'Unknown machine "zeus" · fix the name on the sase block']],
    [owned("```sase @auto"), ["auto", "auto", "Bob is picking a machine"]],
    [owned("```sase @Auto"), ["auto", "auto", "Bob is picking a machine"]],
    [owned("```sase @"), null],
    [`${owned("```sase @apollo")}\n${block("```sase @athena")}`, null],
    [`${TASK}\n\t\`\`\`sase @apollo\n\t#plan`, null],
  ];
  for (const [text, expected] of cases) assert.deepEqual(shownFor(text), expected, text);
});

test("only an open task with its own live tag makes a request", () => {
  const as = (mark) => TASK.replace("[ ]", `[${mark}]`);
  for (const mark of [" ", "/", "*", "!"]) assert.ok(requestOf(as(mark)), mark);
  for (const mark of ["x", "X", "-"]) assert.equal(requestOf(owned("```sase @apollo", as(mark))), null, mark);
  assert.equal(shownFor(owned("```sase @apollo", as("?")))[2], "Will run on apollo once unblocked");
  assert.equal(shownFor(as("?"))[2], "Will run on athena (default machine) once unblocked");
  assert.equal(shownFor(owned("```sase @auto", as("?")))[2], "Bob will pick a machine once unblocked");
  assert.match(shownFor(owned("```sase @zeus", as("?")))[2], /^Unknown machine "zeus" · fix the name on the sase block$/);

  assert.ok(requestOf("- [ ] #task Fix it #Agent"), "dispatch reads the tag in any case");
  for (const line of [
    "- [ ] #task Fix it", "- [ ] #task Fix it #agent_plan", "- [ ] #task Fix it #agents", "- [ ] #task Write `#agent`",
    "- [ ] Fix it #agent", "- #task Fix it #agent", "Fix it #agent",
    "- [ ] #task Read [[mail/a|Ask #agent to pay]]", "- [ ] #task Glued [[mail/a]]#agent",
  ]) assert.equal(requestOf(line), null, line);
  assert.ok(requestOf("- [ ] #task Read [[mail/a|Ask #agent to pay]] #agent"), "a tag beside a link still counts");
  assert.equal(requestOf(`\`\`\`\n${TASK}\n\`\`\``, 1), null, "a code sample arms nothing");

  const nested = `${TASK}\n\t- [ ] #task Child\n\t\t- [ ] #task Grandchild #agent\n${block("```sase @apollo", "\t\t\t")}`;
  assert.deepEqual([...h.agentRequestsForText(nested).requests.keys()], [0, 2]);
  assert.equal(shownFor(nested)[0], "athena", "a descendant's block is not the parent's");
  assert.equal(shownFor(nested, { line: 2 })[0], "apollo");
  assert.equal(shownFor(owned("```sase @apollo").replace(/\n/g, "\r\n"))[0], "apollo");
});

test("no usable machine list means no tag, and no usable default leaves only named machines", () => {
  for (const config of [null, { machines: [], defaultName: null, invalid: true }]) {
    for (const text of [TASK, owned("```sase @apollo"), owned("```sase @zeus")]) {
      assert.equal(shownFor(text, { config }), null);
    }
  }
  const noDefault = { ...MACHINES, defaultName: null };
  assert.equal(shownFor(TASK, { config: noDefault }), null);
  assert.equal(shownFor(owned("```sase @apollo"), { config: noDefault })[0], "apollo");
  assert.equal(h.agentRequestTag(null, MACHINES), null);
  assert.ok(shownFor(owned("```sase @" + "z".repeat(60)))[0].length <= 24, "a long wrong name is cut");
});

test("the tag is an empty child that follows the machine", () => {
  const { doc, h: make } = dom();
  const host = make("a", { class: "tag" }, "#agent");
  host.ownerDocument = doc;
  const paint = (text) => h.paintAgentMachineTag(host, h.agentRequestMachine(requestOf(text), MACHINES));
  const tag = paint(owned("```sase @apollo"));
  assert.equal(tag.parentNode, host);
  assert.deepEqual(tag.attributes, {
    class: "bob-agent-machine-tag",
    "data-bob-agent-machine": "apollo",
    "data-bob-agent-machine-kind": "named",
    "data-bob-agent-machine-color": "orange",
    style: "--bob-agent-machine-color: var(--color-orange)",
  });
  assert.equal(host.textContent, "#agent");
  assert.equal(paint(TASK), tag, "one tag, repainted in place");
  assert.equal(tag.getAttribute("data-bob-agent-machine-kind"), "default");
  assert.equal(tag.getAttribute("data-bob-agent-machine-color"), "blue");
  paint(owned("```sase @zeus"));
  assert.equal(tag.getAttribute("style"), null, "an unknown machine has no hue of its own");
  assert.equal(tag.getAttribute("data-bob-agent-machine-color"), null);
  paint(owned("```sase @apollo"));
  paint(owned("```sase @auto"));
  assert.deepEqual(tag.attributes, {
    class: "bob-agent-machine-tag", "data-bob-agent-machine": "auto", "data-bob-agent-machine-kind": "auto",
  }, "a machine that is not picked yet has no color");
  paint(owned("```sase @"));
  assert.equal(host.childNodes.length, 1);
});

// --- Over a vault ------------------------------------------------------------

const AGENT = "agents/2026/k3";
const RUN = {
  agent: "k3", run: "run-7", state: "running", evidence: 0, origin: "dispatch", dispatch_host: "athena",
  state_since: "2026-12-21T17:48:00Z", observed_at: "2026-12-21T17:59:00Z",
};

// Obsidian's index of a saved note, as far as resolving a task link reads it.
function indexOf(text) {
  const cache = { blocks: {}, listItems: [], tags: [], links: [] };
  text.split("\n").forEach((line, at) => {
    const position = { start: { line: at, col: 0 } };
    const item = /^\s*[-*+]\s+(?:\[(.)\])?/.exec(line);
    if (item) cache.listItems.push({ position, ...(item[1] ? { task: item[1] } : {}) });
    const id = /\s\^([\w-]+)$/.exec(line);
    if (id) cache.blocks[id[1]] = { id: id[1], position };
    if (/\s#task\s/.test(line)) cache.tags.push({ tag: "#task", position });
    for (const { 0: original, 1: link } of line.matchAll(/\[\[([^\]|]+)[^\]]*\]\]/g)) {
      cache.links.push({ link, original, position });
    }
  });
  return cache;
}

function makeEnv(notes, { machines = MACHINES, todos = true } = {}) {
  const env = makeVaultPlugin({ [`${AGENT}.md`]: "", ...notes });
  const { plugin, vault } = env;
  const { metadataCache } = vault.app;
  env.front = { ...RUN };
  metadataCache.getCache = (path) => (vault.texts.has(path) ? indexOf(vault.texts.get(path)) : null);
  metadataCache.getFileCache = ({ path }) => ({ frontmatter: path === `${AGENT}.md` ? env.front : {} });
  let repaints = 0;
  Object.assign(plugin, {
    machines,
    agentMachines() { return this.machines; },
    taskTagMarksEnabled: true,
    taskTodoMarksEnabled: todos,
    agentChipsNow: () => new Date("2026-12-21T18:00:00Z"),
    scheduleTaskLinkAgentMarksRefresh() { repaints += 1; },
  });
  // How often links were told to repaint since the last question.
  env.repaints = async () => {
    await vault.settle();
    return [repaints, (repaints = 0)][0];
  };
  const { view } = env.open("note.md");
  env.links = (of = view) => {
    const marks = [];
    plugin.buildTaskLinkAgentMarkDecorations(of, "init")
      .between(0, of.state.doc.length, (_from, _to, value) => { marks.push(value.spec.widget.model); });
    return marks;
  };
  // The one link's mark, as `[state, pip, machine]`, or null.
  env.link = () => {
    const [mark, ...others] = env.links();
    assert.equal(others.length, 0);
    return mark ? [mark.state, mark.pip, mark.machine && mark.machine.name] : null;
  };
  return env;
}

// The machines the capsules of an open note name, top to bottom, through the
// extension's own incremental updates.
function openCapsules(env, path) {
  const target = env.open(path);
  const { view } = target;
  const marks = mountExtension(env.plugin.createTaskTagMarkExtension(), view);
  return {
    edit(needle, insert, remove = 0) {
      const from = view.state.doc.toString().indexOf(needle);
      assert.ok(from >= 0, needle);
      marks.dispatch({ changes: { from, to: from + remove, insert }, selection: { anchor: from } });
    },
    names() {
      const names = [];
      marks.instance.decorations.between(0, view.state.doc.length, (_from, _to, { spec }) => {
        if ("tag" in spec.widget) names.push(spec.widget.tag ? spec.widget.tag.machine.name : null);
      });
      return names;
    },
  };
}

test("AG7–AG11: a capsule follows edits to the lines below it", () => {
  // The parents above the task, its own indentation, and the block's. Rows stand
  // between them, because an edit always repaints the lines next to it.
  const shapes = [
    [[], "", "```sase", "\t"],
    [[], "", "- ```sase", "\t"],
    [["- Topic"], "    ", "~~~sase", "      "],
    [["- Topic", "\t- [ ] #task Parent", "\t\t- [ ] #task Child"], "\t\t\t", "* ```sase", "\t\t\t\t"],
  ];
  for (const [parents, at, opener, indent] of shapes) {
    const env = makeEnv({ "note.md": "", "t.md": [...parents, at + TASK, indent + "- one", indent + "- two", block(opener, indent)].join("\n") });
    const editor = openCapsules(env, "t.md");
    assert.deepEqual(editor.names(), ["athena"], opener);
    editor.edit(`${opener}\n`, `${opener} @apollo`, opener.length);
    assert.deepEqual(editor.names(), ["apollo"], opener);
    editor.edit("@apollo", "@athen", 7);
    assert.deepEqual(editor.names(), ["athen"], opener);
    editor.edit("@athen", "@", 6);
    assert.deepEqual(editor.names(), [null], "a half-typed name never shows the default");
    editor.edit(" @", "", 2);
    assert.deepEqual(editor.names(), ["athena"], opener);
  }
});

test("a task inserted above a block takes it, and closing a fence brings the machine back", () => {
  const env = makeEnv({ "note.md": "", "t.md": `${owned("```sase @apollo")}\nEnd` });
  const editor = openCapsules(env, "t.md");
  assert.deepEqual(editor.names(), ["apollo"]);
  editor.edit("\t```sase", "- [ ] #task Between #agent\n");
  assert.deepEqual(editor.names(), ["athena", "apollo"]);
  editor.edit("- [ ] #task Between #agent\n", "", 27);
  assert.deepEqual(editor.names(), ["apollo"]);
  editor.edit("\t```\n", "", 4);
  assert.deepEqual(editor.names(), [null], "an unclosed block will not run");
  editor.edit("\nEnd", "\t```");
  assert.deepEqual(editor.names(), ["apollo"]);
});

// --- Reading view ------------------------------------------------------------

// One rendered section of a note, as Obsidian hands it to a post-processor.
// `row(line)` draws the task on that line of the section.
function renderSection(plugin, text, { lineStart = 0, info } = {}) {
  const { doc, h: make } = dom();
  const section = text.split("\n");
  const root = doc.body.appendChild(make("div"));
  const row = (line, ...tags) => make(
    "li", { class: "task-list-item", "data-line": line },
    ...(tags.length ? tags : ["#task", "#agent"]).flatMap((tag) => [make("a", { class: "tag", href: tag }, tag), " "]),
  );
  const whole = { text, lineStart, lineEnd: lineStart + section.length - 1 };
  const ctx = { sourcePath: "note.md", getSectionInfo: () => (info === undefined ? whole : info) };
  return {
    doc, make, root, row,
    render: () => plugin.renderTaskTagMarksIn(root, ctx),
    // The machine each `#agent` link names, null for a bare capsule, or
    // undefined for a native tag.
    names: () => root.querySelectorAll("a.tag").filter((link) => link.textContent === "#agent").map((link) => {
      const tags = link.querySelectorAll(".bob-agent-machine-tag");
      assert.ok(tags.length <= 1);
      if (!link.classList.contains("bob-agent-tag-mark")) return undefined;
      return tags.length ? tags[0].getAttribute("data-bob-agent-machine") : null;
    }),
  };
}

// `document` and frames as the plugin finds them, run by the test.
function withPage(page, run) {
  const { document, requestAnimationFrame } = globalThis;
  const frames = [];
  Object.assign(globalThis, { document: page.doc, requestAnimationFrame: (frame) => frames.push(frame) });
  try {
    run(() => { for (const frame of frames.splice(0)) frame(); });
  } finally {
    Object.assign(globalThis, { document, requestAnimationFrame });
  }
}

test("AR1–AR3: a rendered capsule names its machine and keeps the native link", () => {
  const { plugin } = makeEnv({ "note.md": "" });
  const text = [owned("```sase @apollo"), TASK, owned("```sase @", TASK), owned("```sase @apollo", "- [x] #task Done #agent")].join("\n");
  const page = renderSection(plugin, text, { lineStart: 7 });
  for (const line of [0, 4, 5, 9]) page.root.appendChild(page.row(line));
  withPage(page, (frame) => {
    for (let pass = 0; pass < 2; pass += 1) page.render();
    assert.deepEqual(page.names(), ["apollo", "athena", null, null]);
    const [, link] = page.root.querySelectorAll("a.tag");
    const tooltip = "#agent · armed for SASE dispatch\nWill run on apollo\nSpace g to toggle";
    assert.deepEqual([link.textContent, link.getAttribute("href"), link.getAttribute("title"), link.getAttribute("aria-label")],
      ["#agent", "#agent", tooltip, tooltip]);
    frame();
    assert.deepEqual(page.names(), ["apollo", "athena", null, null]);

    plugin.toggleTaskTagMarks();
    assert.deepEqual(page.names(), Array(4).fill(undefined));
    assert.equal(page.root.querySelectorAll(".bob-agent-machine-tag").length, 0);
    plugin.toggleTaskTagMarks();
    assert.deepEqual(page.names(), ["apollo", "athena", null, null], "without another render");
  });
});

test("a row Tasks redraws, and one first rendered while marks are off, still name the machine", () => {
  const { plugin } = makeEnv({ "note.md": "" });
  const page = renderSection(plugin, owned("```sase @apollo"));
  const row = page.root.appendChild(page.row(0));
  withPage(page, (frame) => {
    page.render();
    // Tasks swaps in a row of its own a frame later.
    row.remove();
    page.root.appendChild(page.row(0));
    assert.deepEqual(page.names(), [undefined]);
    frame();
    assert.deepEqual(page.names(), ["apollo"]);
  });

  plugin.taskTagMarksEnabled = false;
  const late = renderSection(plugin, owned("```sase @apollo"));
  late.root.appendChild(late.row(0));
  withPage(late, (frame) => {
    late.render();
    late.root.childNodes[0].remove();
    late.root.appendChild(late.row(0));
    frame();
    assert.deepEqual(late.names(), [undefined], "off stays native");
    plugin.toggleTaskTagMarks();
    assert.deepEqual(late.names(), ["apollo"]);
  });
});

test("a row without a sure source line shows the capsule alone", () => {
  const { plugin } = makeEnv({ "note.md": "" });
  for (const info of [null, { text: owned("```sase @apollo"), lineStart: 40, lineEnd: 41 }]) {
    const page = renderSection(plugin, owned("```sase @apollo"), { info });
    page.root.appendChild(page.row(0));
    withPage(page, () => page.render());
    assert.deepEqual(page.names(), [null]);
  }
  const unmapped = renderSection(plugin, owned("```sase @apollo"));
  unmapped.root.appendChild(unmapped.row("")).removeAttribute("data-line");
  withPage(unmapped, () => unmapped.render());
  assert.deepEqual(unmapped.names(), [null]);
});

// --- Opener rows -------------------------------------------------------------

test("an opener names a machine only when its recipe is valid and no card draws it", () => {
  const cases = [
    ["```sase @apollo", "apollo"], ["- ```sase @apollo", "apollo"], ["```sase", "athena"], ["```sase @", null],
  ].map(([opener, name]) => [owned(opener), [name]]);
  cases.push(
    [`${owned("```sase @apollo")}\n${block("```sase @athena")}`, [null, null]],
    [`${TASK}\n\t\`\`\`sase @apollo\n\t#plan`, [null]],
    [owned("```sase", TASK.replace(" #agent", "")), [null]],
    [owned("```sase @apollo", TASK.replace(" #agent", "")), ["apollo"]],
  );
  for (const [text, expected] of cases) {
    const env = makeEnv({ "note.md": text });
    const { plugin } = env;
    Object.assign(plugin, {
      taskAnatomyMarksActive: true, taskAnatomyMarksEnabled: true, taskAnatomyRenderedModels: new WeakMap(),
      saseMachineOptions: { parsed: { agents: { writer: "athena", machines: MACHINES.machines } } },
    });
    const { view } = env.open("note.md");
    const live = () => {
      const names = [];
      plugin.buildTaskAnatomyDecorations(view).between(0, text.length, (_from, _to, { spec }) => {
        if (spec.attributes?.["data-bob-anatomy-role"] === "sase-block") {
          names.push(spec.attributes["data-bob-sase-machine"] || null);
        }
      });
      return names;
    };
    // Only a bulleted opener has a row of its own to draw on in this DOM.
    const bulleted = text.replace(/^\t(?=`{3}sase)/gm, "\t- ").replace(/^\t(?=#plan|`{3}$)/gm, "\t  ");
    const reading = () => {
      const { h: make } = dom();
      const openers = bulleted.split("\n").flatMap((line, at) => (line.includes("sase") ? [make("li", { "data-line": at })] : []));
      const lines = { text: bulleted, lineStart: 0, lineEnd: bulleted.split("\n").length - 1 };
      plugin.renderTaskAnatomyIn(make("ul", null, ...openers), { sourcePath: "note.md", getSectionInfo: () => lines });
      return openers.map((row) => {
        assert.equal(row.getAttribute("data-bob-anatomy-role"), "sase-block", "the brackets stay");
        return row.getAttribute("data-bob-sase-machine");
      });
    };
    assert.deepEqual([live(), reading()], [expected, expected], text);
    plugin.app.plugins = { plugins: { "bob-sase": { api: { isRecipeOpener: () => true } } } };
    const bare = expected.map(() => null);
    assert.deepEqual([live(), reading()], [bare, bare], "the card names it");
  }
});

// --- Links -------------------------------------------------------------------

test("a link names the machine of an armed task in a note that was never opened", async () => {
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo") });
  assert.equal(env.link(), null, "unknown shows nothing");
  assert.equal(await env.repaints(), 1);
  assert.deepEqual(env.vault.reads, ["t.md"]);
  assert.deepEqual(env.link(), ["requested", null, "apollo"]);
  const [mark] = env.links();
  assert.equal(mark.tooltip, "Armed for SASE dispatch · will run on apollo");
  assert.equal(mark.armed, false);
  assert.equal(await env.repaints(), 0);
  assert.equal(env.vault.reads.length, 1, "one read per note");
});

test("unsaved machine edits in another pane repaint links alone, with TODO marks off", async () => {
  const env = makeEnv(
    { "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo") }, { todos: false },
  );
  env.links();
  assert.equal(await env.repaints(), 1);
  const heard = [];
  env.api.onChange((change) => heard.push(change));
  const editor = env.open("t.md");
  env.plugin.linkRefreshes = 0;
  const steps = [
    ["@apollo", "@athena", "athena"], ["@athena", "@zeus", "zeus"], ["@zeus", "@", undefined], [" @", "", "athena"],
  ];
  for (const [from, to, name] of steps) {
    editor.edit(from, to, from.length);
    assert.equal(await env.repaints(), 1, to);
    assert.equal(env.links()[0]?.machine.name, name);
  }
  editor.edit("#plan", "#research", 5);
  assert.equal(await env.repaints(), 0, "another payload is the same request");
  editor.edit("[ ]", "[?]", 3);
  assert.equal(await env.repaints(), 1);
  assert.match(env.links()[0].tooltip, /once unblocked$/);
  editor.edit(" #agent", "", 7);
  assert.equal(await env.repaints(), 1);
  assert.equal(env.link(), null);
  assert.deepEqual([heard, env.plugin.linkRefreshes], [[], 0], "no TODO changed");
});

test("a duplicate block ID hides the tag until it is unique again", async () => {
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": `${owned("```sase @apollo")}\n\nEnd` });
  env.links();
  await env.repaints();
  const editor = env.open("t.md");
  editor.edit("End", "- a bullet ^fix\n\n");
  assert.equal(await env.repaints(), 1);
  assert.equal(env.link(), null);
  editor.edit("- a bullet ^fix\n\n", "", 17);
  assert.equal(await env.repaints(), 1);
  assert.deepEqual(env.link(), ["requested", null, "apollo"]);
});

test("a slow read cannot bring back an older machine", async () => {
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo") });
  env.links();
  env.vault.tick();
  const [old] = env.vault.pending.splice(0);
  assert.equal(old.path, "t.md");
  env.vault.save("t.md", owned("```sase @athena"));
  await env.vault.settle();
  assert.deepEqual(env.link(), ["requested", null, "athena"]);
  old.resolve();
  await env.vault.settle();
  assert.deepEqual(env.link(), ["requested", null, "athena"]);
});

test("a renamed or deleted note takes its request along, and a lost answer repaints", async () => {
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo") });
  env.links();
  await env.repaints();
  assert.deepEqual(env.link(), ["requested", null, "apollo"]);
  env.vault.save("t.md", owned("```sase @apollo", TASK.replace(" #agent", "")));
  assert.equal(await env.repaints(), 1, "disarmed on disk");
  assert.equal(env.link(), null);
  env.vault.save("t.md", owned("```sase @athena"));
  assert.equal(await env.repaints(), 1);
  assert.deepEqual(env.link(), ["requested", null, "athena"]);
});

test("an active agent wins over the request, which returns when the run is over", async () => {
  const task = `- [ ] #task Fix it #agent [[${AGENT}|🤖 k3]] ^fix`;
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo", task) });
  const at = (state, extra = {}) => {
    env.front = { ...RUN, state, ...extra };
    return env.link();
  };
  assert.deepEqual(env.link(), ["running", "dot", "athena"], "an unread request never delays the robot");
  await env.repaints();
  assert.deepEqual(at("queued"), ["queued", "ring", "athena"]);
  assert.deepEqual(at("running"), ["running", "dot", "athena"]);
  const [mark] = env.links();
  assert.deepEqual(mark.tooltip.split("\n").slice(1), ["Armed again · will run on apollo", "Click to open the Agent Card"]);
  assert.deepEqual(at("accepted"), ["requested", null, "apollo"], "armed again");
  assert.deepEqual(at("running", { origin: "bind", host: "apollo", dispatch_host: undefined }), ["running", "dot", "apollo"]);
  assert.deepEqual(at("running", { origin: "bind", host: "laptop", dispatch_host: undefined }), ["running", "dot", null]);

  const plain = makeEnv({ "note.md": "[[t#^fix]]", "t.md": task.replace(" #agent", "") });
  plain.front = { ...RUN, state: "accepted" };
  plain.links();
  await plain.repaints();
  assert.equal(plain.link(), null, "a settled run on a disarmed task shows nothing");
});

test("a closed target, an embed, code and managed rows stay bare; other link forms do not", async () => {
  const target = [owned("```sase @apollo"), owned("```sase @apollo", "- [x] #task Done #agent ^shut")].join("\n");
  const env = makeEnv({
    "t.md": target,
    "note.md": [
      "[[t#^shut]] [[t#^gone]] [[t]] ![[t#^fix]] `[[t#^fix]]`",
      "- [ ] #task Mine ^own", "\t- ⛓️ **DEPENDS ON:** [[t#^fix]]",
      "See [[t#^fix|it]] and [it](t.md#^fix)", "- [ ] #task Do ~~[[t#^fix]]~~ first",
    ].join("\n"),
  });
  env.links();
  await env.vault.settle();
  assert.deepEqual(env.links().map(({ state, machine }) => [state, machine.name]), Array(3).fill(["requested", "apollo"]));
});

test("a same-note link reads the note's own unsaved text", async () => {
  const env = makeEnv({ "note.md": `Start with [[#^fix]].\n\n${owned("```sase @apollo")}` });
  assert.deepEqual(env.link(), ["requested", null, "apollo"]);
  const { view } = env.open("note.md");
  view.dispatch({ changes: { from: view.state.doc.toString().indexOf("@apollo"), to: view.state.doc.length, insert: "" } });
  assert.deepEqual(env.links(view), [], "the block is broken now");
  await env.vault.settle();
  assert.deepEqual(env.vault.reads, []);
});

test("both views and the command agree on a link, and a requested one opens nothing", async () => {
  const env = makeEnv({ "note.md": "[[t#^fix]]", "t.md": owned("```sase @apollo") });
  env.links();
  await env.vault.settle();
  const { plugin } = env;
  const cards = [];
  plugin.openAgentCard = (card) => { cards.push(card); return card; };
  const link = { linkpath: "t", blockId: "fix", sourcePath: "note.md" };
  assert.equal(plugin.taskLinkAgentMarkResolve(link).mark.key, env.links()[0].key);
  const { view } = env.open("note.md");
  view.posAtDOM = () => "[[t#^fix]]".length;
  for (const event of [{ type: "click", button: 0 }, { type: "click", button: 0, ctrlKey: true }, { type: "keydown", key: "Enter" }]) {
    assert.equal(plugin.openTaskLinkAgentMarkFromEditor(view, {}, event), null);
  }
  const editor = { getCursor: () => ({ line: 0, ch: 3 }), getLine: () => "[[t#^fix]]", getValue: () => "[[t#^fix]]" };
  assert.equal(plugin.agentCardCommand(true, editor, { file: { path: "note.md" } }), false);
  assert.deepEqual([cards, env.vault.opened], [[], []]);
});

test("without a machine list nothing is read or drawn; each toggle controls its own surface", async () => {
  const notes = { "note.md": `[[t#^fix]]\n${TASK}`, "t.md": owned("```sase @apollo") };
  const off = makeEnv(notes, { machines: null, todos: false });
  assert.deepEqual([off.links(), openCapsules(off, "note.md").names()], [[], [null]]);
  await off.vault.settle();
  assert.deepEqual(off.vault.reads, []);

  const env = makeEnv(notes);
  env.links();
  await env.vault.settle();
  Object.assign(env.plugin, { taskLinkMarksEnabled: false, taskTagMarksEnabled: false });
  assert.equal(env.links().length, 1);
  assert.deepEqual(openCapsules(env, "note.md").names(), []);
  Object.assign(env.plugin, { agentChipsEnabled: false, taskTagMarksEnabled: true });
  assert.equal(env.links().length, 0);
  assert.deepEqual(openCapsules(env, "note.md").names(), ["athena"]);
});
