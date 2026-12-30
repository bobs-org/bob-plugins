const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

const { helpers } = require("./navigation-hotkeys-harness.cjs");

const {
  COPY_CARD_BUILTIN_ROWS,
  COPY_CARD_RESERVED_KEYS,
  COPY_CARD_CLOSE_KEY,
  resolveCopyCardTask,
  resolveCopyCardBullet,
  copyCardBulletIsNoteBullet,
  copyCardBulletDisplayText,
  resolveCopyCardTaskLink,
  buildCopyCardLinkedTask,
  copyCardTaskScopeLines,
  findOwningTaskLine,
  createDependencyNavApi,
  parseCopyTemplate,
  renderCopyTemplate,
  copyCardLinkNote,
  buildCopyCardNoteLinkRow,
  buildCopyCardTaskLinkRow,
  buildCopyCardBulletLinkRow,
  buildCopyCardModel,
  resolveCopyCardKey,
  formatCopiedNotice,
  loadCopyCardTemplates,
  resetCopyCardTemplatesCache,
} = helpers;

const BRYAN_HOME = "/Users/bbugyi";
const BRYAN_VAULT = "/Users/bbugyi/bob";
const TASK_REF_TEMPLATE = "the ^{block_id} task in the {path}";

function cursor(line, ch = 0) {
  return [{ anchor: { line, ch }, head: { line, ch } }];
}

function selection(anchorLine, anchorCh, headLine, headCh) {
  return [
    {
      anchor: { line: anchorLine, ch: anchorCh },
      head: { line: headLine, ch: headCh },
    },
  ];
}

function readyTask(overrides = {}) {
  return {
    state: "ready",
    line: 0,
    blockId: "bank-records",
    title: "Use records to start tracking bank transactions",
    ...overrides,
  };
}

function bryanModel(overrides = {}) {
  return buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
    ],
    ...overrides,
  });
}

function row(model, id) {
  return model.rows.find((entry) => entry.id === id) || null;
}

function keyEvent(key, extras = {}) {
  return { key, ...extras };
}

function makeFs(contents, extras = {}) {
  const body = String(contents);
  const missing = extras.missing === true;
  const mtimeMs = extras.mtimeMs == null ? 10 : extras.mtimeMs;
  const size = extras.size == null ? body.length : extras.size;
  return {
    statSync() {
      if (missing) {
        const error = new Error("missing");
        error.code = "ENOENT";
        throw error;
      }
      return { mtimeMs, size };
    },
    readFileSync() {
      if (missing) {
        const error = new Error("missing");
        error.code = "ENOENT";
        throw error;
      }
      if (typeof extras.readError === "string") {
        throw new Error(extras.readError);
      }
      extras.reads = (extras.reads || 0) + 1;
      return body;
    },
  };
}

function parseRealYaml(text) {
  const result = spawnSync(
    "python3",
    [
      "-c",
      "import json, sys\ntext = sys.stdin.read()\ntry:\n    import yaml\n    json.dump(yaml.safe_load(text), sys.stdout)\nexcept Exception:\n    sys.exit(2)\n",
    ],
    { input: String(text), encoding: "utf8" },
  );
  if (result.status === 0 && result.stdout) {
    return JSON.parse(result.stdout);
  }
  const trimmed = String(text).replace(/\r\n/g, "\n").trimEnd();
  if (trimmed === "copy: null" || trimmed === "copy: ~" || trimmed === "copy:") {
    return { copy: null };
  }
  if (trimmed === "copy: {}") {
    return { copy: {} };
  }
  throw new Error(result.stderr || "yaml parse failed");
}

function loadTemplates(parsed, extras = {}) {
  resetCopyCardTemplatesCache();
  const calls = { parse: 0 };
  const result = loadCopyCardTemplates({
    configPath: extras.configPath || "/test/config.yml",
    fsModule: extras.fsModule || makeFs("copy:\n", extras.fs || {}),
    parseYaml: (text) => {
      calls.parse += 1;
      if (typeof extras.parseYaml === "function") {
        return extras.parseYaml(text);
      }
      if (extras.invalidYaml) {
        throw new Error("invalid");
      }
      return parsed;
    },
    env: extras.env || {},
    osModule: extras.osModule || { homedir: () => BRYAN_HOME },
  });
  result._calls = calls;
  return result;
}

test("builtin row table and reserved keys", () => {
  assert.deepEqual(
    COPY_CARD_BUILTIN_ROWS.map((entry) => entry.id),
    ["path", "file", "note", "note-link", "block-id", "task-link", "capture-draft", "bullet-link", "chip"],
  );
  assert.deepEqual(COPY_CARD_RESERVED_KEYS, ["p", "f", "n", "l", "i", "k", "d", "b", "c"]);
  assert.equal(COPY_CARD_BUILTIN_ROWS[0].label, "Path");
  assert.equal(COPY_CARD_BUILTIN_ROWS[4].variable, "block_id");
  assert.equal(
    COPY_CARD_BUILTIN_ROWS.find((entry) => entry.id === "note-link").key,
    "l",
  );
  assert.equal(
    COPY_CARD_BUILTIN_ROWS.find((entry) => entry.id === "task-link").key,
    "k",
  );
  assert.equal(
    COPY_CARD_BUILTIN_ROWS.find((entry) => entry.id === "bullet-link").label,
    "Bullet link",
  );
  assert.ok(Object.isFrozen(COPY_CARD_BUILTIN_ROWS));
  assert.ok(Object.isFrozen(COPY_CARD_BUILTIN_ROWS[0]));
});

test("Bullet resolver: bank rows, notebook notes, task notes, and duplicate IDs", () => {
  const lines = [
    "- [ ] $20.00 Google Cloud 4l2t4 ^bank-8b06d52a",
    "- Notebook body ^notebook-note",
    "- [ ] #task Parent task ^parent",
    "  - authored task note ^task-note",
    "  - duplicate copy ^same",
    "  - another duplicate ^same",
    "- [ ] #task Nested task ^nested",
  ];
  const bank = resolveCopyCardBullet(lines, cursor(0));
  assert.equal(bank.state, "ready");
  assert.equal(bank.blockId, "bank-8b06d52a");
  assert.equal(bank.title, "$20.00 Google Cloud 4l2t4");
  assert.equal(bank.occurrences, 1);
  assert.equal(bank.nameable, false);
  const notebook = resolveCopyCardBullet(lines, cursor(1));
  assert.equal(notebook.state, "ready");
  assert.equal(notebook.blockId, "notebook-note");
  const underTask = resolveCopyCardBullet(lines, cursor(3));
  assert.equal(underTask.state, "ready");
  const duplicate = resolveCopyCardBullet(lines, cursor(4));
  assert.equal(duplicate.state, "duplicate");
  assert.equal(duplicate.occurrences, 2);
  assert.ok(Object.isFrozen(duplicate));
  assert.equal(resolveCopyCardBullet(lines, cursor(2)).state, "none");
});

test("Bullet resolver: conservative no-ID note bullet predicate", () => {
  const lines = [
    "---",
    "- frontmatter note",
    "---",
    "- plain notebook note",
    "- [ ] #task Parent task ^parent",
    "  - [ ] requirement checkbox",
    "    - note below requirement",
    "  - **Notes**",
    "    - note in drawer",
    "  - ⛓️ **DEPENDS ON:** [[#^needed]]",
    "    - line below managed link",
    "  - 🧱 **BLOCKS:** [[#^blocked]]",
    "  - 🪢 **LINKS:** [[#^linked]]",
    "  - 🪢 **LINKED FROM:** [[#^source]]",
    "  - 🛠️ **WORK LOG**",
    "    - *2026-12-08 07:00* — logged work",
    "  - [[mail/thread-123]]",
    "  - [[Other note#^linked-task]]",
    "  ```",
    "  - fenced note",
    "  ```",
    "  - ⚠️ AGENT: blocked · unblock it",
    "    - line below Bob's warning",
  ];
  for (const line of [3, 5, 6, 8]) {
    const result = resolveCopyCardBullet(lines, cursor(line));
    assert.equal(result.state, "no-id", `line ${line}`);
    assert.equal(result.nameable, true);
  }
  for (const line of [0, 1, 2, 4, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 21, 22]) {
    assert.equal(resolveCopyCardBullet(lines, cursor(line)).state, "none", `line ${line}`);
  }
  assert.equal(copyCardBulletIsNoteBullet(lines, 8, null), true);
  assert.equal(copyCardBulletIsNoteBullet(lines, 10, null), false);
});

test("Bullet resolver names only open and dropped requirement checkboxes", () => {
  const lines = [
    "- [ ] ordinary checklist",
    "- [ ] #task Ship ^ship",
    "  - [ ] Import [created_at:: 2026-12-27T10:30]",
    "    - [-] Accept an empty file",
    "  - [>] [[#^moved|Moved]]",
    "  - [x] Legacy",
    "  - [?] Unknown mark",
    "  - A note",
    "    - [ ] Checklist under a note",
    "  - **Notes**",
    "    - [ ] Drawer checklist",
    "    - [-] Dropped checklist",
    "  - [ ] #task Subtask",
    "    - [ ] Subtask requirement",
    "  - [ ] Named ^named",
    "  - [ ] Checklist example in prose ^NAMED here",
  ];
  for (const line of [2, 3, 13]) {
    const bullet = resolveCopyCardBullet(lines, cursor(line));
    assert.equal(bullet.state, "no-id", lines[line]);
    assert.equal(bullet.nameable, true);
    assert.equal(bullet.line, line);
  }
  assert.equal(resolveCopyCardBullet(lines, cursor(2)).title, "Import");
  for (const line of [0, 1, 4, 5, 6, 8, 10, 11, 12]) {
    assert.equal(resolveCopyCardBullet(lines, cursor(line)).state, "none", lines[line]);
  }
  assert.equal(resolveCopyCardBullet(lines, cursor(14)).state, "ready");
});

test("Bullet resolver counts case variants on live rows alone", () => {
  const lines = [
    "- [ ] #task Parent ^parent", "  - [ ] Check ^QA",
    "  ~~~", "  - Example ^QA", "  ~~~", "%%", "hidden ^QA", "%%",
  ];
  assert.equal(resolveCopyCardBullet(lines, cursor(1)).state, "ready");
  lines.push("> Quote ^qa");
  const result = resolveCopyCardBullet(lines, cursor(1));
  assert.equal(result.state, "duplicate");
  assert.equal(result.occurrences, 2);
  assert.equal(result.blockId, "QA");
});

test("Bullet resolver: selection, fence, frontmatter, and invalid input are quiet", () => {
  const lines = [
    "---",
    "- frontmatter ^frontmatter",
    "---",
    "- one line ^one",
    "  ````js",
    "  - fenced ^fenced",
    "  ````",
    "    ```",
    "    - four-space fenced ^four-space",
    "    ```",
  ];
  assert.equal(resolveCopyCardBullet(lines, cursor(3)).state, "ready");
  assert.equal(resolveCopyCardBullet(lines, cursor(1)).state, "none");
  assert.equal(resolveCopyCardBullet(lines, cursor(5)).state, "none");
  assert.equal(resolveCopyCardBullet(lines, cursor(8)).state, "none");
  assert.equal(resolveCopyCardBullet(lines, selection(3, 0, 3, 5)).state, "ready");
  assert.equal(resolveCopyCardBullet(lines, selection(3, 0, 5, 2)).state, "none");
  assert.equal(resolveCopyCardBullet(lines, []).state, "none");
  assert.equal(resolveCopyCardBullet(null, cursor(0)).state, "none");
});

test("Bullet display text strips markers, block IDs, fields, and Tasks dates", () => {
  assert.equal(
    copyCardBulletDisplayText("  - [ ] Buy groceries [created::2026-12-08] 📅 2026-12-09 ^groceries"),
    "Buy groceries",
  );
  assert.equal(copyCardBulletDisplayText("- [ ] ^empty"), "(empty bullet)");
  assert.equal(copyCardBulletDisplayText("not a bullet"), "(empty bullet)");
});

test("task rule: task line, child note, and Depends-On / LINKS child", () => {
  const lines = [
    "- [ ] #task Use records to start tracking bank transactions ^bank-records",
    "  - child note under the task",
    "  - ⛓️ **DEPENDS ON:** [[#^other]]",
    "  - 🪢 **LINKS:** see [[#^other]]",
    "",
    "plain prose",
  ];
  const onTask = resolveCopyCardTask(lines, cursor(0));
  assert.equal(onTask.state, "ready");
  assert.equal(onTask.line, 0);
  assert.equal(onTask.blockId, "bank-records");
  assert.equal(
    onTask.title,
    "Use records to start tracking bank transactions",
  );
  const onNote = resolveCopyCardTask(lines, cursor(1));
  assert.equal(onNote.state, "ready");
  assert.equal(onNote.line, 0);
  assert.equal(onNote.blockId, "bank-records");
  const onDepends = resolveCopyCardTask(lines, cursor(2));
  assert.equal(onDepends.state, "ready");
  assert.equal(onDepends.line, 0);
  const onLinks = resolveCopyCardTask(lines, cursor(3));
  assert.equal(onLinks.state, "ready");
  assert.equal(onLinks.line, 0);
  const onProse = resolveCopyCardTask(lines, cursor(5));
  assert.equal(onProse.state, "none");
  assert.equal(onProse.line, null);
});

test("task scope matches owning-task lines through nested tasks and fenced children", () => {
  const fixtures = [
    [
      "- [ ] #task Parent ^parent",
      "  - child note",
      "  - ⛓️ **DEPENDS ON:** [[#^needed]]",
      "  - 🧱 **BLOCKS:** [[#^blocked]]",
      "  - 🪢 **LINKS:** [[#^linked]]",
      "",
      "  - [ ] #task Nested ^nested",
      "    - nested note",
      "",
      "  ```",
      "  sample",
      "  ```",
      "  - code:",
      "    ````",
      "    sample",
      "    ````",
      "- [ ] #task Sibling ^sibling",
    ],
  ];
  for (const lines of fixtures) {
    for (const ownerLine of [0, 6, 16]) {
      if (!lines[ownerLine] || !lines[ownerLine].includes("#task")) continue;
      const scope = copyCardTaskScopeLines(lines, ownerLine);
      assert.ok(Object.isFrozen(scope));
      assert.ok(scope.includes(ownerLine));
      for (let line = ownerLine + 1; line < lines.length; line += 1) {
        if (findOwningTaskLine(lines, line) === ownerLine) {
          assert.ok(scope.includes(line), `owner ${ownerLine}, line ${line}`);
        } else if (scope.includes(line)) {
          assert.equal(findOwningTaskLine(lines, line), ownerLine);
        }
        if (line > ownerLine && !lines[line].trim()) continue;
        const indent = (lines[line].match(/^\s*/) || [""])[0].length;
        if (lines[line].trim() && indent === 0) break;
      }
    }
  }
  assert.deepEqual(copyCardTaskScopeLines(["- plain"], 0), []);
  assert.ok(Object.isFrozen(copyCardTaskScopeLines(["- plain"], 99)));
});

test("taskScope nav API mirrors the card scope and rejects non-task or junk input", () => {
  const lines = [
    "- [ ] #task Parent ^parent",
    "  - child",
    "  - [ ] #task Nested ^nested",
    "    - nested child",
  ];
  const api = createDependencyNavApi(null).taskScope;
  assert.equal(api.version, 1);
  assert.ok(Object.isFrozen(api));
  const parent = api.at({ lines, line: 0 });
  assert.equal(parent.ownerLine, 0);
  assert.deepEqual(parent.lines, copyCardTaskScopeLines(lines, 0));
  assert.ok(Object.isFrozen(parent));
  assert.ok(Object.isFrozen(parent.lines));
  assert.equal(api.at({ lines, line: 1 }).ownerLine, 0);
  assert.equal(api.at({ lines, line: 2 }).ownerLine, 2);
  assert.equal(api.at({ lines, line: 4 }), null);
  assert.equal(api.at({ lines: ["```", "- [ ] #task Hidden", "```"], line: 1 }), null);
  for (const request of [null, {}, { lines, line: -1 }, { lines, line: 99 }, { lines: "nope", line: 0 }]) {
    assert.doesNotThrow(() => api.at(request));
    assert.equal(api.at(request), null);
  }
});

test("task rule: closed checkbox still resolves", () => {
  const lines = ["- [x] #task Closed records ^bank-records"];
  const result = resolveCopyCardTask(lines, cursor(0));
  assert.equal(result.state, "ready");
  assert.equal(result.blockId, "bank-records");
  assert.equal(result.title, "Closed records");
});

test("task rule: task without ^id is no-id", () => {
  const lines = ["- [ ] #task Add event note to the recruiter Google event"];
  const result = resolveCopyCardTask(lines, cursor(0));
  assert.equal(result.state, "no-id");
  assert.equal(result.blockId, null);
  assert.equal(result.line, 0);
  assert.equal(result.title, "Add event note to the recruiter Google event");
});

test("task rule: cursor inside a code fence is none", () => {
  const lines = [
    "```",
    "- [ ] #task Inside fence ^fence-id",
    "```",
    "- [ ] #task Outside fence ^outside",
  ];
  const inside = resolveCopyCardTask(lines, cursor(1));
  assert.equal(inside.state, "none");
  const outside = resolveCopyCardTask(lines, cursor(3));
  assert.equal(outside.state, "ready");
  assert.equal(outside.blockId, "outside");
});

test("task rule: list-nested backtick fence is none, not the parent", () => {
  const lines = [
    "- [ ] #task Parent ^parent",
    "  ```",
    "  - [ ] #task Example ^example",
    "  ```",
  ];
  assert.equal(resolveCopyCardTask(lines, cursor(1)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(2)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(3)).state, "none");
  const parent = resolveCopyCardTask(lines, cursor(0));
  assert.equal(parent.state, "ready");
  assert.equal(parent.blockId, "parent");
});

test("task rule: four-space fence under a child bullet is none", () => {
  const lines = [
    "- [ ] #task Parent ^parent",
    "  - code:",
    "    ```",
    "    - [ ] #task Example ^example",
    "    ```",
  ];
  assert.equal(resolveCopyCardTask(lines, cursor(2)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(3)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(4)).state, "none");
  const parent = resolveCopyCardTask(lines, cursor(0));
  assert.equal(parent.state, "ready");
  assert.equal(parent.blockId, "parent");
  const child = resolveCopyCardTask(lines, cursor(1));
  assert.equal(child.state, "ready");
  assert.equal(child.blockId, "parent");
});

test("task rule: list-nested tilde fence is none", () => {
  const lines = [
    "- [ ] #task Parent ^parent",
    "  ~~~",
    "  - [ ] #task Example ^example",
    "  ~~~",
  ];
  assert.equal(resolveCopyCardTask(lines, cursor(1)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(2)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(3)).state, "none");
});

test("task rule: a bank checkbox without #task is none", () => {
  const lines = [
    "- [ ] 2026-11-01 grocery store",
    "- [ ] #task Real task ^real",
  ];
  assert.equal(resolveCopyCardTask(lines, cursor(0)).state, "none");
  assert.equal(resolveCopyCardTask(lines, cursor(1)).blockId, "real");
});

test("task rule: Pomodoro Task Link line is none", () => {
  const lines = [
    "- [ ] (09:00 - 09:25) — WORK",
    "  - [[other#^x|Some task]]",
  ];
  const onLink = resolveCopyCardTask(lines, cursor(1));
  assert.equal(onLink.state, "none");
  const onPomodoro = resolveCopyCardTask(lines, cursor(0));
  assert.equal(onPomodoro.state, "none");
});

test("Task Link resolver: accepts dedicated link bullets and same-note links", () => {
  const cases = [
    "  - [[other#^plain|A task]]",
    "  - 🍅 [[other#^pom|A task]]",
    "  - ~~[[other#^struck|A task]]~~",
    "  - ![[other#^embedded|A task]]",
    "  - [x] [[other#^aliased|A task]] #",
    "  - [[#^same|A task]]",
  ];
  const ids = ["plain", "pom", "struck", "embedded", "aliased", "same"];
  for (const [index, line] of cases.entries()) {
    const link = resolveCopyCardTaskLink([line], cursor(0));
    assert.equal(link.blockId, ids[index], line);
    assert.equal(link.line, 0);
  }
  assert.equal(resolveCopyCardTask([cases[0]], cursor(0)).state, "none");

  const ownIdLine = "- [[other#^linked]] ^task-link-row";
  const ownIdTaskLink = resolveCopyCardTaskLink([ownIdLine], cursor(0));
  const ownIdBullet = resolveCopyCardBullet([ownIdLine], cursor(0));
  assert.equal(ownIdTaskLink.blockId, "linked");
  assert.equal(ownIdBullet.state, "ready");
  assert.equal(ownIdBullet.blockId, "task-link-row");
  const linkedTask = buildCopyCardLinkedTask({
    link: ownIdTaskLink,
    path: "other.md",
    content: "- [ ] #task Linked target ^linked",
  });
  const model = buildCopyCardModel({
    filePath: "source.md",
    task: linkedTask,
    bullet: ownIdBullet,
  });
  assert.ok(row(model, "task-link"));
  assert.ok(row(model, "bullet-link"));
  assert.ok(model.rows.findIndex((entry) => entry.id === "task-link") <
    model.rows.findIndex((entry) => entry.id === "bullet-link"));
});

test("Task Link resolver: rejects non-link lines, fences, frontmatter, and cross-line selections", () => {
  const linkLine = "  - [[other#^linked|A task]]";
  assert.equal(resolveCopyCardTaskLink(["- [ ] (09:00) — WORK", linkLine], cursor(0)), null);
  assert.equal(resolveCopyCardTaskLink(["---", linkLine, "---"], cursor(1)), null);
  assert.equal(resolveCopyCardTaskLink(["```", linkLine, "```"], cursor(1)), null);
  assert.equal(resolveCopyCardTaskLink([linkLine, "plain"], selection(0, 2, 1, 2)), null);
  assert.equal(
    resolveCopyCardTaskLink([linkLine], [
      { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } },
      { anchor: { line: 0, ch: 1 }, head: { line: 0, ch: 1 } },
    ]),
    null,
  );
});

test("Task Link resolution reports exact ready and unresolved states", () => {
  const link = { target: "notes", blockId: "wanted", line: 0 };
  const content = "- [x] #task A closed task ^wanted";
  const ready = buildCopyCardLinkedTask({ link, path: "notes/a.md", content });
  assert.deepEqual(ready, {
    state: "ready",
    linked: true,
    path: "notes/a.md",
    line: 0,
    blockId: "wanted",
    title: "A closed task",
  });
  assert.equal(
    buildCopyCardLinkedTask({ link, path: "notes/a.md", content: "" }).reason,
    "^wanted not found in notes/a.md",
  );
  assert.equal(
    buildCopyCardLinkedTask({ link, path: "notes/a.md", content: `${content}\n${content}` }).reason,
    "^wanted is duplicated in notes/a.md",
  );
  assert.equal(
    buildCopyCardLinkedTask({ link, path: "notes/a.md", content: "- plain ^wanted" }).reason,
    "^wanted in notes/a.md is not a #task",
  );
});

test("task rule: two-task selection is none", () => {
  const lines = [
    "- [ ] #task First ^first",
    "  - child of first",
    "- [ ] #task Second ^second",
  ];
  const across = resolveCopyCardTask(lines, selection(0, 0, 2, 3));
  assert.equal(across.state, "none");
  const sameOwner = resolveCopyCardTask(lines, selection(0, 0, 1, 2));
  assert.equal(sameOwner.state, "ready");
  assert.equal(sameOwner.blockId, "first");
});

test("task rule: multiple selections are none", () => {
  const lines = ["- [ ] #task Only ^only"];
  assert.equal(resolveCopyCardTask(lines, []).state, "none");
  assert.equal(
    resolveCopyCardTask(lines, [
      { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } },
      { anchor: { line: 0, ch: 1 }, head: { line: 0, ch: 1 } },
    ]).state,
    "none",
  );
});

test("grammar: {{ and }} are literal braces", () => {
  const literal = parseCopyTemplate("{{path}}");
  assert.equal(literal.ok, true);
  assert.deepEqual(literal.variables, []);
  assert.equal(renderCopyTemplate(literal.tokens, { path: "~/bob/bob.md" }), "{path}");

  const wrapped = parseCopyTemplate("{{" + "{path}" + "}}");
  assert.equal(wrapped.ok, true);
  assert.deepEqual(wrapped.variables, ["path"]);
  assert.equal(
    renderCopyTemplate(wrapped.tokens, { path: "~/bob/bob.md" }),
    "{~/bob/bob.md}",
  );
});

test("grammar: single pass does not rescan substituted values", () => {
  const parsed = parseCopyTemplate("{file_name}");
  assert.equal(parsed.ok, true);
  assert.equal(
    renderCopyTemplate(parsed.tokens, { file_name: "a{block_id}.md" }),
    "a{block_id}.md",
  );
});

test("grammar: unknown {task_id} hints {block_id}", () => {
  const parsed = parseCopyTemplate("the {task_id} task");
  assert.equal(parsed.ok, false);
  assert.equal(
    parsed.reason,
    "unknown {task_id} · did you mean {block_id}?",
  );
});

test("grammar: unknown {abs_file_with_tilde} hints {path}", () => {
  const parsed = parseCopyTemplate("{abs_file_with_tilde}");
  assert.equal(parsed.ok, false);
  assert.equal(
    parsed.reason,
    "unknown {abs_file_with_tilde} · did you mean {path}?",
  );
});

test("grammar: remaining aliases, nearest name, and valid-name list", () => {
  assert.equal(
    parseCopyTemplate("{abs_file}").reason,
    "unknown {abs_file} · did you mean {absolute_path}?",
  );
  assert.equal(
    parseCopyTemplate("{absolute}").reason,
    "unknown {absolute} · did you mean {absolute_path}?",
  );
  assert.equal(
    parseCopyTemplate("{basename}").reason,
    "unknown {basename} · did you mean {file_name}?",
  );
  assert.equal(
    parseCopyTemplate("{basename_no_ext}").reason,
    "unknown {basename_no_ext} · did you mean {note_name}?",
  );
  assert.equal(
    parseCopyTemplate("{stem}").reason,
    "unknown {stem} · did you mean {note_name}?",
  );
  assert.equal(
    parseCopyTemplate("{block_ref}").reason,
    "unknown {block_ref} · did you mean ^{block_id}?",
  );
  assert.equal(
    parseCopyTemplate("{paths}").reason,
    "unknown {paths} · did you mean {path}?",
  );
  assert.equal(
    parseCopyTemplate("{zzz}").reason,
    "unknown {zzz} · valid names: {path}, {absolute_path}, {file_name}, {note_name}, {block_id}",
  );
});

test("grammar: unmatched brace, empty template, mapping, and number", () => {
  assert.equal(
    parseCopyTemplate("hello {path").reason,
    "unmatched { at column 7",
  );
  assert.equal(parseCopyTemplate("").reason, "template is empty");
  assert.equal(parseCopyTemplate("   ").reason, "template is empty");
  assert.equal(
    parseCopyTemplate({ path: null }).reason,
    "quote the template — YAML read it as a mapping",
  );
  assert.equal(parseCopyTemplate(1).reason, "quote the template");
  assert.equal(parseCopyTemplate(true).reason, "quote the template");
});

test("grammar: multi-line template keeps newlines in value and ⏎ in preview", () => {
  const parsed = parseCopyTemplate("{note_name}\n{file_name}");
  assert.equal(parsed.ok, true);
  const value = renderCopyTemplate(parsed.tokens, {
    note_name: "bob",
    file_name: "bob.md",
  });
  assert.equal(value, "bob\nbob.md");
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [{ label: "Two lines", key: "w", template: "{note_name}\n{file_name}" }],
  });
  const templateRow = row(model, "template-1");
  assert.equal(templateRow.value, "bob\nbob.md");
  assert.equal(templateRow.preview, "bob⏎bob.md");
});

test("model: Bryan's Task ref template renders the exact clipboard string", () => {
  const model = bryanModel();
  assert.equal(model.title, "Copy");
  assert.equal(model.subtitle, "bob.md");
  assert.equal(row(model, "path").value, "~/bob/bob.md");
  assert.equal(row(model, "file").value, "bob.md");
  assert.equal(row(model, "note").value, "bob");
  assert.equal(row(model, "note-link").value, "[[bob]]");
  assert.equal(row(model, "block-id").value, "bank-records");
  assert.equal(row(model, "task-link").value, "[[bob#^bank-records]]");
  const taskRef = row(model, "template-1");
  assert.equal(taskRef.label, "Task ref");
  assert.equal(taskRef.key, "t");
  assert.equal(
    taskRef.value,
    "the ^bank-records task in the ~/bob/bob.md",
  );
  assert.equal(taskRef.state, "ready");
  assert.equal(model.defaultRowId, "path");
  assert.equal(model.task.state, "ready");
  assert.equal(model.task.linked, false);
  assert.equal(model.task.path, "bob.md");
  assert.ok(Object.isFrozen(model));
  assert.ok(Object.isFrozen(model.rows));
  assert.ok(Object.isFrozen(model.rows[0]));
});

test("model: linked TASK templates use the linked note while file rows use the active note", () => {
  const model = buildCopyCardModel({
    filePath: "2026/20261122.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: {
      state: "ready",
      linked: true,
      path: "sase/sase.md",
      line: 4,
      blockId: "commit-failures-show",
      title: "Show commit failures",
    },
    templates: [
      { label: "Task ref", key: "t", template: "the ^{block_id} task in the {path} file" },
    ],
  });
  assert.equal(row(model, "path").value, "~/bob/2026/20261122.md");
  assert.equal(row(model, "block-id").value, "commit-failures-show");
  assert.equal(
    row(model, "template-1").value,
    "the ^commit-failures-show task in the ~/bob/sase/sase.md file",
  );
  assert.equal(model.task.linked, true);
  assert.equal(model.task.path, "sase/sase.md");

  const owned = bryanModel();
  assert.deepEqual(
    owned.rows.map(({ id, value, preview, state, reason }) => ({ id, value, preview, state, reason })),
    [
      { id: "path", value: "~/bob/bob.md", preview: "~/bob/bob.md", state: "ready", reason: null },
      { id: "file", value: "bob.md", preview: "bob.md", state: "ready", reason: null },
      { id: "note", value: "bob", preview: "bob", state: "ready", reason: null },
      { id: "note-link", value: "[[bob]]", preview: "[[bob]]", state: "ready", reason: null },
      { id: "block-id", value: "bank-records", preview: "bank-records", state: "ready", reason: null },
      { id: "task-link", value: "[[bob#^bank-records]]", preview: "[[bob#^bank-records]]", state: "ready", reason: null },
      { id: "template-1", value: "the ^bank-records task in the ~/bob/bob.md", preview: "the ^bank-records task in the ~/bob/bob.md", state: "ready", reason: null },
    ],
  );
});

test("model: unresolved links dim the ID row and every block-ID template with its reason", () => {
  const reasons = [
    "linked note not found · other",
    "could not read other.md",
    "^wanted not found in other.md",
    "^wanted is duplicated in other.md",
    "^wanted in other.md is not a #task",
  ];
  for (const reason of reasons) {
    const model = buildCopyCardModel({
      filePath: "today.md",
      basePath: BRYAN_VAULT,
      homePath: BRYAN_HOME,
      task: {
        state: "unresolved",
        linked: true,
        path: "other.md",
        title: "other#^wanted",
        reason,
      },
      templates: [
        { label: "Task ref", key: "t", template: "the ^{block_id} task in the {path} file" },
        { label: "ID only", key: "x", template: "^{block_id}" },
      ],
    });
    assert.equal(model.task.state, "unresolved");
    assert.equal(model.task.linked, true);
    assert.equal(model.task.path, "other.md");
    for (const id of ["block-id", "template-1", "template-2"]) {
      assert.equal(row(model, id).state, "unavailable", `${reason} · ${id}`);
      assert.equal(row(model, id).preview, reason);
      assert.equal(row(model, id).reason, reason);
    }
  }
});

test("model: vault outside home uses the absolute path for {path}", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/opt/vault",
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
    ],
  });
  assert.equal(row(model, "path").value, "/opt/vault/bob.md");
  assert.equal(row(model, "note-link").value, "[[bob]]");
  assert.equal(row(model, "task-link").value, "[[bob#^bank-records]]");
  assert.equal(
    row(model, "template-1").value,
    "the ^bank-records task in the /opt/vault/bob.md",
  );
});

test("model: no base path dims path rows and defaults to File name", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "",
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
    ],
  });
  assert.equal(row(model, "path").state, "unavailable");
  assert.equal(row(model, "path").reason, "needs an absolute vault path");
  assert.equal(row(model, "path").value, null);
  assert.equal(row(model, "file").state, "ready");
  assert.equal(row(model, "file").value, "bob.md");
  assert.equal(row(model, "note-link").value, "[[bob]]");
  assert.equal(row(model, "note-link").state, "ready");
  assert.equal(row(model, "task-link").value, "[[bob#^bank-records]]");
  assert.equal(row(model, "task-link").state, "ready");
  assert.equal(model.defaultRowId, "file");
  assert.equal(row(model, "template-1").state, "unavailable");
  assert.equal(row(model, "template-1").reason, "needs an absolute vault path");
});

test("model: TASK group hidden for none, dimmed for no-id, I copies the bare ID", () => {
  const noneModel = bryanModel({ task: { state: "none" } });
  assert.equal(row(noneModel, "block-id"), null);
  assert.equal(row(noneModel, "task-link"), null);
  assert.equal(row(noneModel, "template-1"), null);
  assert.equal(noneModel.task.state, "none");
  assert.ok(noneModel.rows.every((entry) => entry.group === "file"));

  const noId = bryanModel({
    task: {
      state: "no-id",
      line: 0,
      blockId: null,
      title: "Add event note to the recruiter Google event",
    },
  });
  const idRow = row(noId, "block-id");
  assert.equal(idRow.state, "unavailable");
  assert.equal(
    idRow.reason,
    "none yet · Ctrl+6 on the task line names one",
  );
  assert.equal(idRow.value, null);
  const taskRef = row(noId, "template-1");
  assert.equal(taskRef.state, "unavailable");
  assert.equal(taskRef.reason, "needs a block ID");
  assert.equal(row(noId, "task-link"), null);
  assert.equal(noId.task.title, "Add event note to the recruiter Google event");

  const ready = bryanModel();
  const readyId = row(ready, "block-id");
  assert.equal(readyId.value, "bank-records");
  assert.equal(readyId.preview, readyId.value);
  assert.equal(readyId.state, "ready");
  assert.equal(row(ready, "task-link").value, "[[bob#^bank-records]]");
  assert.equal(row(ready, "note-link").value, "[[bob]]");
});

test("model: path previewParts split at the final slash", () => {
  const model = bryanModel();
  assert.deepEqual(row(model, "path").previewParts, {
    head: "~/bob/",
    tail: "bob.md",
  });
  assert.equal(row(model, "path").isPath, true);
  assert.equal(row(model, "file").isPath, false);
  assert.equal(row(model, "note-link").isPath, false);
  assert.equal(row(model, "task-link").isPath, false);
  assert.equal(row(model, "note-link").preview, "[[bob]]");
  assert.equal(row(model, "task-link").preview, "[[bob#^bank-records]]");
});

test("model: file-only templates stay visible without a task", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [
      { label: "Wiki link", template: "[[{note_name}]]" },
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
    ],
  });
  assert.equal(row(model, "template-1").value, "[[bob]]");
  assert.equal(row(model, "template-1").key, "1");
  assert.equal(row(model, "template-2"), null);
});

test("model: row order places BULLET after TASK and before CHIP", () => {
  const model = buildCopyCardModel({
    filePath: "notes/bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    bullet: {
      state: "ready",
      line: 2,
      blockId: "note-line",
      title: "A note line",
      occurrences: 1,
      nameable: false,
    },
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
      { label: "Wiki link", template: "[[{note_name}]]" },
    ],
  });
  assert.deepEqual(
    model.rows.map((entry) => entry.id),
    ["path", "file", "note", "note-link", "template-2", "block-id", "task-link", "template-1", "bullet-link"],
  );
  assert.equal(model.subtitle, "notes/bob.md");
});

test("model: ready chip row comes last, after TASK and BULLET groups", () => {
  const payload = "run `just check` now ";
  const model = buildCopyCardModel({
    filePath: "notes/bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    bullet: {
      state: "ready",
      line: 2,
      blockId: "note-line",
      title: "A note line",
      occurrences: 1,
      nameable: false,
    },
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
      { label: "Wiki link", template: "[[{note_name}]]" },
    ],
    copyChip: {
      state: "ready",
      chip: { form: "inline", label: "", text: payload, line: 0, from: 0, to: 1 },
      count: 1,
    },
  });
  assert.deepEqual(
    model.rows.map((entry) => entry.id),
    ["path", "file", "note", "note-link", "template-2", "block-id", "task-link", "template-1", "bullet-link", "chip"],
  );
  const chip = row(model, "chip");
  assert.equal(chip.group, "chip");
  assert.equal(chip.value, payload);
  assert.equal(model.defaultRowId, "path");
});

test("model: Bullet link uses canonical note links and dims duplicate and no-ID states", () => {
  const ambiguous = buildCopyCardModel({
    filePath: "notes/2026-12.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    markdownPaths: ["notes/2026-12.md", "archive/2026-12.md"],
    bullet: { state: "ready", blockId: "bank-8b06d52a", title: "Bank row" },
  });
  assert.equal(row(ambiguous, "bullet-link").group, "bullet");
  assert.equal(row(ambiguous, "bullet-link").value, "[[notes/2026-12#^bank-8b06d52a]]");

  const done = buildCopyCardModel({
    filePath: "done/2026-12.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    bullet: { state: "ready", blockId: "bank-row", title: "Bank row" },
  });
  assert.equal(row(done, "bullet-link").value, "[[done/2026-12#^bank-row]]");

  const duplicate = buildCopyCardModel({
    filePath: "2026-12.md",
    bullet: { state: "duplicate", blockId: "bank-row", occurrences: 3, title: "Bank row" },
  });
  assert.equal(row(duplicate, "bullet-link").state, "unavailable");
  assert.equal(row(duplicate, "bullet-link").reason, "^bank-row is on 3 lines in this note");

  const noId = buildCopyCardModel({
    filePath: "Notebook.md",
    bullet: { state: "no-id", title: "Untitled note", nameable: true },
  });
  assert.equal(row(noId, "bullet-link").state, "unavailable");
  assert.equal(row(noId, "bullet-link").reason, "none yet · Ctrl+6 names one");
  assert.equal(noId.bullet.title, "Untitled note");
});

test("model: no-ID Bullet link is actionable only with naming API support", () => {
  const base = {
    filePath: "notes/Notebook.md",
    markdownPaths: ["notes/Notebook.md", "archive/Notebook.md"],
    bullet: { state: "no-id", title: "A note", nameable: true },
  };
  const actionable = buildCopyCardModel({ ...base, canNameBullet: true });
  const row = actionable.rows.find((entry) => entry.id === "bullet-link");
  assert.equal(row.action, "name-then-copy");
  assert.equal(row.state, "ready");
  assert.equal(row.value, null);
  assert.equal(row.preview, "[[notes/Notebook#^…]]");
  assert.equal(row.reason, "names a block ID first");
  assert.equal(buildCopyCardModel(base).rows.find((entry) => entry.id === "bullet-link").state, "unavailable");
  assert.equal(buildCopyCardModel({ ...base, canNameBullet: false }).rows.find((entry) => entry.id === "bullet-link").state, "unavailable");
});

test("model: ready unlabeled chip keeps byte-exact value and carries copyChip", () => {
  const payload = "run `just check` now ";
  const chipInput = { form: "inline", label: "", text: payload, line: 3, from: 5, to: 9 };
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [{ label: "Task ref", key: "t", template: TASK_REF_TEMPLATE }],
    copyChip: { state: "ready", chip: chipInput, count: 1 },
  });
  const chip = row(model, "chip");
  assert.equal(chip.state, "ready");
  assert.equal(chip.group, "chip");
  assert.equal(chip.key, "c");
  assert.equal(chip.label, `Chip · ${payload}`);
  assert.equal(chip.value, payload);
  assert.equal(chip.copyChip, chipInput);
  assert.equal(chip.chipScope, "cursor");
});

test("model: task-scope chip carries its source scope and task ambiguity reason", () => {
  const payload = "just docs-check";
  const chipInput = { form: "inline", label: "deploy", text: payload, line: 1, from: 4, to: 38 };
  const ready = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [],
    copyChip: { state: "ready", chip: chipInput, count: 1, scope: "task" },
  });
  assert.equal(row(ready, "chip").chipScope, "task");
  assert.equal(row(ready, "chip").value, payload);

  const ambiguous = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [],
    copyChip: { state: "ambiguous", count: 2, scope: "task" },
  });
  assert.equal(row(ambiguous, "chip").reason, "2 chips in this task · move onto one");
  assert.equal(resolveCopyCardKey(ambiguous, keyEvent("c"), { highlightId: "path", busy: false }).reason,
    "2 chips in this task · move onto one");
});

test("model: ready labeled chip uses the trimmed label for its face", () => {
  const chipInput = {
    form: "inline",
    label: "  deploy  ",
    text: "run `just check` now",
    line: 0,
    from: 0,
    to: 1,
  };
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [],
    copyChip: { state: "ready", chip: chipInput, count: 1 },
  });
  const chip = row(model, "chip");
  assert.equal(chip.label, "Chip · deploy");
  assert.equal(chip.value, "run `just check` now");
});

test("model: block-form chip preview shows ⏎ but value keeps LF", () => {
  const payload = "line one\nline two";
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [],
    copyChip: {
      state: "ready",
      chip: { form: "block", label: "", text: payload, line: 0, from: 0, to: 2 },
      count: 1,
    },
  });
  const chip = row(model, "chip");
  assert.equal(chip.value, payload);
  assert.ok(chip.preview.includes("⏎"));
  assert.ok(!chip.preview.includes("\n"));
  assert.ok(chip.label.includes("⏎"));
});

test("model: ambiguous chip is a dimmed C row that nudges", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [{ label: "Task ref", key: "t", template: TASK_REF_TEMPLATE }],
    copyChip: { state: "ambiguous", count: 2 },
  });
  const chip = row(model, "chip");
  assert.equal(chip.state, "unavailable");
  assert.equal(chip.group, "chip");
  assert.equal(chip.key, "c");
  assert.equal(chip.label, "Chip");
  assert.equal(chip.value, null);
  assert.equal(chip.reason, "2 chips on this line · move onto one");
  assert.equal(chip.preview, "2 chips on this line · move onto one");
  const action = resolveCopyCardKey(
    model,
    keyEvent("c"),
    { highlightId: "path", busy: false },
  );
  assert.equal(action.type, "refuse");
  assert.equal(action.rowId, "chip");
  assert.equal(action.reason, "2 chips on this line · move onto one");
});

test("model: no chip row for none, absent plugin, or whitespace-only text", () => {
  for (const copyChip of [
    { state: "none", count: 0 },
    null,
    undefined,
    { state: "ready", chip: { form: "inline", label: "", text: "   \n  ", line: 0, from: 0, to: 1 }, count: 1 },
  ]) {
    const model = buildCopyCardModel({
      filePath: "bob.md",
      basePath: BRYAN_VAULT,
      homePath: BRYAN_HOME,
      task: readyTask(),
      templates: [],
      copyChip,
    });
    assert.equal(row(model, "chip"), null, JSON.stringify(copyChip));
  }
});

test("model: template keyed c collides with Chip and stays copyable", () => {
  const loaded = loadTemplates({
    copy: { templates: [{ label: "Custom c", key: "c", template: "{note_name}" }] },
  });
  assert.equal(loaded.templates[0].state, "collision");
  assert.equal(loaded.templates[0].reason, "key c is Chip's");
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: loaded.templates,
  });
  const collided = row(model, "template-1");
  assert.equal(collided.state, "collision");
  assert.equal(collided.key, null);
  assert.deepEqual(resolveCopyCardKey(
    model,
    keyEvent("Enter"),
    { highlightId: "template-1", busy: false },
  ), { type: "copy", rowId: "template-1" });
});

test("model: Path stays default when a chip row exists", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [{ label: "Task ref", key: "t", template: TASK_REF_TEMPLATE }],
    copyChip: {
      state: "ready",
      chip: { form: "inline", label: "deploy", text: "run now", line: 0, from: 0, to: 1 },
      count: 1,
    },
  });
  assert.equal(model.defaultRowId, "path");
  assert.equal(row(model, "chip").state, "ready");
});

test("keys: letters are case-insensitive", () => {
  const model = bryanModel();
  const ui = { highlightId: "path", busy: false };
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("p"), ui), {
    type: "copy",
    rowId: "path",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("P"), ui), {
    type: "copy",
    rowId: "path",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("t"), ui), {
    type: "copy",
    rowId: "template-1",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("T"), ui), {
    type: "copy",
    rowId: "template-1",
  });
});

test("keys: q and Ctrl+[ close the card", () => {
  const model = bryanModel({
    templates: [{ label: "Q template", key: "q", template: "{note_name}" }],
  });
  const ui = { highlightId: "path", busy: false };
  assert.equal(COPY_CARD_CLOSE_KEY, "q");
  for (const event of [
    keyEvent("q"),
    keyEvent("Q"),
    keyEvent("Q", { shiftKey: true }),
    keyEvent("[", { ctrlKey: true }),
    keyEvent("x", { ctrlKey: true, code: "BracketLeft" }),
  ]) {
    assert.deepEqual(resolveCopyCardKey(model, event, ui), { type: "close" });
  }
  for (const event of [
    keyEvent("[", { ctrlKey: true, shiftKey: true }),
    keyEvent("[", { altKey: true }),
    keyEvent("[", { metaKey: true }),
    keyEvent("q", { ctrlKey: true }),
    keyEvent("q", { metaKey: true }),
    keyEvent("q", { altKey: true }),
    keyEvent("q", { repeat: true }),
    keyEvent("q", { isComposing: true }),
  ]) {
    assert.equal(resolveCopyCardKey(model, event, ui), null);
  }
});

test("keys: Shift+letter, repeats, IME, and other modified chords are ignored", () => {
  const model = bryanModel();
  const ui = { highlightId: "path", busy: false };
  assert.equal(
    resolveCopyCardKey(model, keyEvent("P", { shiftKey: true }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("p", { repeat: true }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("p", { isComposing: true }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("p", { keyCode: 229 }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("p", { altKey: true }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("f", { ctrlKey: true }), ui),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("p", { metaKey: true }), ui),
    null,
  );
  assert.equal(resolveCopyCardKey(model, keyEvent("Shift"), ui), null);
});

test("keys: Ctrl+N/Ctrl+P and arrows wrap and skip uncopyable rows", () => {
  const model = bryanModel({
    task: {
      state: "no-id",
      line: 0,
      blockId: null,
      title: "No id yet",
    },
    templates: [
      { label: "Wiki link", template: "[[{note_name}]]" },
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
    ],
  });
  const copyable = model.rows.filter(
    (entry) => entry.state === "ready" || entry.state === "collision",
  );
  assert.ok(row(model, "block-id").state === "unavailable");
  const last = copyable[copyable.length - 1];
  const ui = { highlightId: last.id, busy: false };
  const down = resolveCopyCardKey(model, keyEvent("ArrowDown"), ui);
  assert.equal(down.type, "move");
  assert.equal(down.rowId, "path");
  const ctrlN = resolveCopyCardKey(
    model,
    keyEvent("n", { ctrlKey: true }),
    ui,
  );
  assert.equal(ctrlN.rowId, "path");
  const up = resolveCopyCardKey(
    model,
    keyEvent("ArrowUp"),
    { highlightId: "path", busy: false },
  );
  assert.equal(up.type, "move");
  assert.equal(up.rowId, last.id);
  const ctrlP = resolveCopyCardKey(
    model,
    keyEvent("p", { ctrlKey: true }),
    { highlightId: "path", busy: false },
  );
  assert.equal(ctrlP.rowId, last.id);
  const fromDimmed = resolveCopyCardKey(
    model,
    keyEvent("ArrowDown"),
    { highlightId: "block-id", busy: false },
  );
  assert.equal(fromDimmed.type, "move");
  assert.notEqual(fromDimmed.rowId, "block-id");
  assert.equal(row(model, fromDimmed.rowId).state === "unavailable", false);
});

test("keys: Enter copies the highlighted row", () => {
  const model = bryanModel();
  assert.deepEqual(
    resolveCopyCardKey(
      model,
      keyEvent("Enter"),
      { highlightId: "note", busy: false },
    ),
    { type: "copy", rowId: "note" },
  );
});

test("keys: dimmed row key is refused", () => {
  const model = bryanModel({
    task: {
      state: "no-id",
      line: 0,
      blockId: null,
      title: "No id yet",
    },
  });
  const action = resolveCopyCardKey(
    model,
    keyEvent("i"),
    { highlightId: "path", busy: false },
  );
  assert.equal(action.type, "refuse");
  assert.equal(action.rowId, "block-id");
  assert.equal(
    action.reason,
    "none yet · Ctrl+6 on the task line names one",
  );
});

test("keys: reserved key whose row is hidden is consumed", () => {
  const model = bryanModel({ task: { state: "none" } });
  assert.equal(row(model, "block-id"), null);
  assert.equal(row(model, "bullet-link"), null);
  assert.deepEqual(
    resolveCopyCardKey(
      model,
      keyEvent("i"),
      { highlightId: "path", busy: false },
    ),
    { type: "consume" },
  );
  assert.deepEqual(
    resolveCopyCardKey(
      model,
      keyEvent("b"),
      { highlightId: "path", busy: false },
    ),
    { type: "consume" },
  );
  assert.equal(
    resolveCopyCardKey(
      model,
      keyEvent("x"),
      { highlightId: "path", busy: false },
    ),
    null,
  );
});

test("keys: digit keys default by position and explicit keys work", () => {
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [
      { label: "Wiki link", template: "[[{note_name}]]" },
      { label: "Stem", key: "s", template: "{note_name}" },
    ],
  });
  assert.equal(row(model, "template-1").key, "1");
  assert.equal(row(model, "template-2").key, "s");
  const ui = { highlightId: "path", busy: false };
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("1"), ui), {
    type: "copy",
    rowId: "template-1",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("s"), ui), {
    type: "copy",
    rowId: "template-2",
  });
});

test("keys: entries past the ninth are keyless with add key: to bind", () => {
  const templates = [];
  for (let index = 0; index < 10; index += 1) {
    templates.push({
      label: `Row ${index + 1}`,
      template: `{note_name}-${index + 1}`,
    });
  }
  const loaded = loadTemplates({ copy: { templates } });
  assert.equal(loaded.templates[0].key, "1");
  assert.equal(loaded.templates[8].key, "9");
  assert.equal(loaded.templates[9].key, null);
  assert.equal(loaded.templates[9].reason, "add key: to bind");
  assert.equal(loaded.templates[9].state, "ready");
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates,
  });
  const tenth = row(model, "template-10");
  assert.equal(tenth.key, null);
  assert.equal(tenth.state, "ready");
  assert.equal(tenth.value, "bob-10");
});

test("keys: reserved and duplicate collisions are keyless but copyable", () => {
  const templates = [
    { label: "Wiki link", key: "p", template: "[[{note_name}]]" },
    { label: "Also wiki", key: "w", template: "[[{file_name}]]" },
    { label: "Twin", key: "w", template: "{note_name}" },
  ];
  const loaded = loadTemplates({ copy: { templates } });
  assert.equal(loaded.templates[0].key, null);
  assert.equal(loaded.templates[0].state, "collision");
  assert.equal(loaded.templates[0].reason, "key p is Path's");
  assert.equal(loaded.templates[1].key, null);
  assert.equal(loaded.templates[1].state, "collision");
  assert.equal(loaded.templates[1].reason, "key w is also Twin's");
  assert.equal(loaded.templates[2].key, null);
  assert.equal(loaded.templates[2].reason, "key w is also Also wiki's");
  const configuredModel = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: loaded.templates,
  });
  const configuredCollision = row(configuredModel, "template-1");
  assert.equal(configuredCollision.state, "collision");
  assert.equal(configuredCollision.key, null);
  assert.equal(configuredCollision.value, "[[bob]]");
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates,
  });
  const collidingPath = row(model, "template-1");
  assert.equal(collidingPath.state, "collision");
  assert.equal(collidingPath.key, null);
  assert.equal(collidingPath.value, "[[bob]]");
  const ui = { highlightId: collidingPath.id, busy: false };
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("Enter"), ui), {
    type: "copy",
    rowId: "template-1",
  });
  assert.deepEqual(
    resolveCopyCardKey(model, keyEvent("p"), { highlightId: "file", busy: false }),
    { type: "copy", rowId: "path" },
  );
});

test("templates: q is reserved for close, including duplicate claims", () => {
  const loaded = loadTemplates({
    copy: {
      templates: [
        { label: "Q template", key: "q", template: "{note_name}" },
        { label: "Q twin", key: "Q", template: "{file_name}" },
      ],
    },
  });
  for (const template of loaded.templates) {
    assert.equal(template.key, null);
    assert.equal(template.state, "collision");
    assert.equal(template.reason, "key q closes the card");
  }
  const model = bryanModel({ templates: loaded.templates });
  assert.deepEqual(
    resolveCopyCardKey(model, keyEvent("q"), { highlightId: "path", busy: false }),
    { type: "close" },
  );
});

test("keys: busy consumes every key", () => {
  const model = bryanModel();
  const ui = { highlightId: "path", busy: true };
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("p"), ui), {
    type: "consume",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("Enter"), ui), {
    type: "consume",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("Escape"), ui), {
    type: "consume",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("q"), ui), {
    type: "consume",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("[", { ctrlKey: true }), ui), {
    type: "consume",
  });
  assert.deepEqual(
    resolveCopyCardKey(model, keyEvent("y", { metaKey: true }), ui),
    { type: "consume" },
  );
});

test("keys: Mod+Y copies the highlighted row (cmd_y_twice)", () => {
  const model = bryanModel();
  const linux = { highlightId: "note", busy: false, platform: "linux" };
  const mac = { highlightId: "note", busy: false, platform: "darwin" };
  assert.deepEqual(
    resolveCopyCardKey(model, keyEvent("Y", { ctrlKey: true }), linux),
    { type: "copy", rowId: "note" },
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("y", { metaKey: true }), linux),
    null,
  );
  assert.equal(
    resolveCopyCardKey(
      model,
      keyEvent("y", { ctrlKey: true, metaKey: true }),
      linux,
    ),
    null,
  );
  assert.deepEqual(
    resolveCopyCardKey(model, keyEvent("y", { metaKey: true }), mac),
    { type: "copy", rowId: "note" },
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("y", { ctrlKey: true }), mac),
    null,
  );
  assert.equal(
    resolveCopyCardKey(
      model,
      keyEvent("y", { metaKey: true, repeat: true }),
      mac,
    ),
    null,
  );
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("Escape"), linux), {
    type: "close",
  });
  assert.equal(
    resolveCopyCardKey(model, keyEvent("Escape", { altKey: true }), linux),
    null,
  );
  assert.equal(
    resolveCopyCardKey(model, keyEvent("Escape", { shiftKey: true }), linux),
    null,
  );
  assert.equal(
    resolveCopyCardKey(
      model,
      keyEvent("n", { ctrlKey: true, shiftKey: true }),
      linux,
    ),
    null,
  );
});

test("keys: explicit blank, whitespace, padded, and null keys are invalid", () => {
  const loaded = loadTemplates({
    copy: {
      templates: [
        { label: "Empty", key: "", template: "[[{note_name}]]" },
        { label: "Spaces", key: "  ", template: "[[{note_name}]]" },
        { label: "Padded", key: " t ", template: "[[{note_name}]]" },
        { label: "Null", key: null, template: "[[{note_name}]]" },
        { label: "Omitted", template: "[[{note_name}]]" },
      ],
    },
  });
  assert.equal(loaded.templates[0].state, "error");
  assert.equal(loaded.templates[0].reason, "key must be one letter or digit");
  assert.equal(loaded.templates[1].state, "error");
  assert.equal(loaded.templates[1].reason, "key must be one letter or digit");
  assert.equal(loaded.templates[2].state, "error");
  assert.equal(loaded.templates[2].reason, "key must be one letter or digit");
  assert.equal(loaded.templates[3].state, "error");
  assert.equal(loaded.templates[3].reason, "key must be one letter or digit");
  assert.equal(loaded.templates[4].key, "5");
  assert.equal(loaded.templates[4].state, "ready");
});

test("configured Task ref template keeps the file suffix", () => {
  const model = bryanModel({
    templates: [
      {
        label: "Task ref",
        key: "t",
        template: "the ^{block_id} task in the {path} file",
      },
    ],
  });
  assert.equal(
    row(model, "template-1").value,
    "the ^bank-records task in the ~/bob/bob.md file",
  );
});

test("keys: YAML number 1 is the digit key", () => {
  const loaded = loadTemplates({
    copy: {
      templates: [{ label: "Wiki link", key: 1, template: "[[{note_name}]]" }],
    },
  });
  assert.equal(loaded.templates[0].key, "1");
});

test("copied notice middle-truncates and shows newlines as ⏎", () => {
  assert.equal(formatCopiedNotice("hello"), "Copied hello");
  assert.equal(formatCopiedNotice("a\nb"), "Copied a⏎b");
  const long = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const notice = formatCopiedNotice(long);
  assert.ok(notice.startsWith("Copied "));
  const value = notice.slice("Copied ".length);
  assert.equal(value.length, 60);
  assert.ok(value.includes("…"));
  assert.ok(value.startsWith("abcdefghijklmnopqrstuvwxyz012"));
  assert.ok(value.endsWith("HIJKLMNOPQRSTUVWXYZ"));
});

test("config: missing file, missing copy, and empty list yield no rows", () => {
  resetCopyCardTemplatesCache();
  const missing = loadCopyCardTemplates({
    configPath: "/missing.yml",
    fsModule: makeFs("", { missing: true }),
    parseYaml: () => {
      throw new Error("should not parse");
    },
  });
  assert.deepEqual(missing.templates, []);
  assert.equal(missing.diagnostic, undefined);

  const noCopy = loadTemplates({ other: true });
  assert.deepEqual(noCopy.templates, []);
  assert.equal(noCopy.diagnostic, undefined);

  const empty = loadTemplates({ copy: { templates: [] } });
  assert.deepEqual(empty.templates, []);
  assert.equal(empty.diagnostic, undefined);

  const noTemplatesKey = loadTemplates({ copy: {} });
  assert.deepEqual(noTemplatesKey.templates, []);
});

test("config: invalid YAML, non-mapping copy, and non-list templates diagnose", () => {
  const invalid = loadTemplates({}, { invalidYaml: true });
  assert.deepEqual(invalid.templates, []);
  assert.equal(invalid.diagnostic, "could not parse copy.templates");

  const notMapping = loadTemplates({ copy: ["nope"] });
  assert.equal(notMapping.diagnostic, "copy must be a mapping");
  assert.deepEqual(notMapping.templates, []);

  const copyNull = loadTemplates({ copy: null });
  assert.equal(copyNull.diagnostic, "copy must be a mapping");
  assert.deepEqual(copyNull.templates, []);

  const notList = loadTemplates({ copy: { templates: { label: "x" } } });
  assert.equal(notList.diagnostic, "copy.templates must be a list");

  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
    diagnostic: notList.diagnostic,
  });
  const diagnosticRow = row(model, "diagnostic");
  assert.equal(diagnosticRow.state, "error");
  assert.equal(diagnosticRow.reason, "copy.templates must be a list");
  assert.equal(row(model, "path").state, "ready");
});

test("config: YAML copy null, tilde, and blank diagnose mapping", () => {
  for (const yaml of ["copy: null\n", "copy: ~\n", "copy:\n"]) {
    resetCopyCardTemplatesCache();
    const parsed = parseRealYaml(yaml);
    assert.equal(parsed.copy, null, yaml);
    const result = loadCopyCardTemplates({
      configPath: "/yaml-null.yml",
      fsModule: makeFs(yaml, { mtimeMs: yaml.length, size: yaml.length }),
      parseYaml: parseRealYaml,
    });
    assert.equal(result.diagnostic, "copy must be a mapping");
    assert.deepEqual(result.templates, []);
  }
});

test("config: YAML copy null reloads after the file becomes a mapping", () => {
  resetCopyCardTemplatesCache();
  const empty = "copy: null\n";
  const mapped = "copy: {}\n";
  const first = loadCopyCardTemplates({
    configPath: "/yaml-reload.yml",
    fsModule: makeFs(empty, { mtimeMs: 1, size: empty.length }),
    parseYaml: parseRealYaml,
  });
  assert.equal(first.diagnostic, "copy must be a mapping");
  const second = loadCopyCardTemplates({
    configPath: "/yaml-reload.yml",
    fsModule: makeFs(mapped, { mtimeMs: 2, size: mapped.length }),
    parseYaml: parseRealYaml,
  });
  assert.equal(second.diagnostic, undefined);
  assert.deepEqual(second.templates, []);
});

test("config: mapping and number templates, blank label, and non-mapping entry", () => {
  const loaded = loadTemplates({
    copy: {
      templates: [
        { label: "Wiki link", template: { path: null } },
        { label: "Count", template: 12 },
        { template: "[[{note_name}]]" },
        "not a mapping",
      ],
    },
  });
  assert.equal(loaded.templates[0].state, "error");
  assert.equal(
    loaded.templates[0].reason,
    "quote the template — YAML read it as a mapping",
  );
  assert.equal(loaded.templates[1].reason, "quote the template");
  assert.equal(loaded.templates[2].label, "Template 3");
  assert.equal(loaded.templates[2].reason, "add a label");
  assert.equal(loaded.templates[2].state, "error");
  assert.equal(loaded.templates[3].reason, "expected label and template");
});

test("config: cache hits until mtime or size changes", () => {
  resetCopyCardTemplatesCache();
  const parsed = {
    copy: {
      templates: [{ label: "Wiki link", template: "[[{note_name}]]" }],
    },
  };
  let parseCount = 0;
  const parseYaml = () => {
    parseCount += 1;
    return parsed;
  };
  const firstFs = makeFs("copy:\n", { mtimeMs: 10, size: 8 });
  const first = loadCopyCardTemplates({
    configPath: "/cache.yml",
    fsModule: firstFs,
    parseYaml,
  });
  assert.equal(first.templates.length, 1);
  assert.equal(parseCount, 1);
  // Same injected filesystem identity hits the shared snapshot (one read/parse
  // per unchanged fingerprint). Distinct fake filesystems stay isolated by
  // design (shared-config uses weak identity keys), so reuse the same object
  // here; isolation is covered by test-shared-config-snapshot.cjs.
  const second = loadCopyCardTemplates({
    configPath: "/cache.yml",
    fsModule: firstFs,
    parseYaml,
  });
  assert.equal(parseCount, 1);
  assert.equal(second.templates[0].label, "Wiki link");
  const mtimeChanged = loadCopyCardTemplates({
    configPath: "/cache.yml",
    fsModule: makeFs("copy:\n", { mtimeMs: 11, size: 8 }),
    parseYaml,
  });
  assert.equal(parseCount, 2);
  assert.equal(mtimeChanged.templates.length, 1);
  const sizeChanged = loadCopyCardTemplates({
    configPath: "/cache.yml",
    fsModule: makeFs("copy:\n  templates: []\n", { mtimeMs: 11, size: 99 }),
    parseYaml,
  });
  assert.equal(parseCount, 3);
  assert.equal(sizeChanged.templates.length, 1);
});

test("config: loader never throws on unreadable files", () => {
  resetCopyCardTemplatesCache();
  const fsModule = {
    statSync() {
      return { mtimeMs: 1, size: 1 };
    },
    readFileSync() {
      throw new Error("EACCES");
    },
  };
  const result = loadCopyCardTemplates({
    configPath: "/denied.yml",
    fsModule,
    parseYaml: () => ({}),
  });
  assert.deepEqual(result.templates, []);
  assert.equal(result.diagnostic, "could not read copy.templates");
});

test("renderCopyTemplate returns null when a value is missing", () => {
  const parsed = parseCopyTemplate(TASK_REF_TEMPLATE);
  assert.equal(
    renderCopyTemplate(parsed.tokens, {
      block_id: "bank-records",
      path: null,
    }),
    null,
  );
  assert.equal(
    renderCopyTemplate(parsed.tokens, {
      block_id: "bank-records",
      path: "~/bob/bob.md",
    }),
    "the ^bank-records task in the ~/bob/bob.md",
  );
});

test("model: Note link canonical forms", () => {
  const root = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
  });
  assert.equal(row(root, "note-link").value, "[[bob]]");

  const nested = buildCopyCardModel({
    filePath: "notes/bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
  });
  assert.equal(row(nested, "note-link").value, "[[bob]]");

  const rival = buildCopyCardModel({
    filePath: "notes/bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
    markdownPaths: ["bob.md", "notes/bob.md"],
  });
  assert.equal(row(rival, "note-link").value, "[[notes/bob]]");

  const done = buildCopyCardModel({
    filePath: "done/bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
    markdownPaths: ["done/bob.md"],
  });
  assert.equal(row(done, "note-link").value, "[[done/bob]]");

  const missing = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
  });
  assert.equal(row(missing, "note-link").value, "[[bob]]");

  const noBase = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "",
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [],
  });
  assert.equal(row(noBase, "note-link").state, "ready");
  assert.equal(row(noBase, "note-link").value, "[[bob]]");
  assert.equal(row(noBase, "note-link").isPath, false);
});

test("model: Task link canonical forms and visibility", () => {
  const owned = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [],
  });
  assert.equal(row(owned, "task-link").value, "[[bob#^bank-records]]");

  const other = buildCopyCardModel({
    filePath: "daily.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: {
      state: "ready",
      linked: true,
      path: "other.md",
      line: 0,
      blockId: "bank-records",
      title: "Other task",
    },
    templates: [],
  });
  assert.equal(row(other, "task-link").value, "[[other#^bank-records]]");

  const sameNote = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: {
      state: "ready",
      linked: true,
      path: "bob.md",
      line: 0,
      blockId: "bank-records",
      title: "Same-note task",
    },
    templates: [],
  });
  assert.equal(row(sameNote, "task-link").value, "[[bob#^bank-records]]");

  const noId = bryanModel({
    task: { state: "no-id", line: 0, blockId: null, title: "No id" },
  });
  assert.equal(row(noId, "task-link"), null);
  assert.equal(row(noId, "block-id").state, "unavailable");

  for (const state of ["unresolved", "none"]) {
    const model = bryanModel({
      task:
        state === "none"
          ? { state: "none" }
          : { state, linked: true, path: "other.md", reason: "missing" },
    });
    assert.equal(row(model, "task-link"), null, state);
  }

  const ordered = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: readyTask(),
    templates: [
      { label: "Task ref", key: "t", template: TASK_REF_TEMPLATE },
      { label: "Wiki link", template: "[[{note_name}]]" },
    ],
  });
  assert.deepEqual(
    ordered.rows.map((entry) => entry.id),
    ["path", "file", "note", "note-link", "template-2", "block-id", "task-link", "template-1"],
  );
});

test("keys: note-link and task-link copy, task-link is consumed while hidden", () => {
  const model = bryanModel();
  const ui = { highlightId: "path", busy: false };
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("l"), ui), {
    type: "copy",
    rowId: "note-link",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("k"), ui), {
    type: "copy",
    rowId: "task-link",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("L"), ui), {
    type: "copy",
    rowId: "note-link",
  });
  assert.deepEqual(resolveCopyCardKey(model, keyEvent("K"), ui), {
    type: "copy",
    rowId: "task-link",
  });

  const noneModel = bryanModel({ task: { state: "none" } });
  assert.equal(row(noneModel, "task-link"), null);
  assert.deepEqual(
    resolveCopyCardKey(noneModel, keyEvent("k"), { highlightId: "path", busy: false }),
    { type: "consume" },
  );
  const noId = bryanModel({
    task: { state: "no-id", line: 0, blockId: null, title: "No id" },
  });
  assert.equal(row(noId, "task-link"), null);
  assert.deepEqual(
    resolveCopyCardKey(noId, keyEvent("k"), { highlightId: "path", busy: false }),
    { type: "consume" },
  );
});

test("keys: a with no template returns null, template with key a binds", () => {
  const model = bryanModel({ task: { state: "none" }, templates: [] });
  assert.equal(
    resolveCopyCardKey(model, keyEvent("a"), { highlightId: "path", busy: false }),
    null,
  );
  const bound = buildCopyCardModel({
    filePath: "bob.md",
    basePath: BRYAN_VAULT,
    homePath: BRYAN_HOME,
    task: { state: "none" },
    templates: [{ label: "Abs", key: "a", template: "{note_name}" }],
  });
  assert.equal(row(bound, "template-1").key, "a");
  assert.deepEqual(
    resolveCopyCardKey(bound, keyEvent("a"), { highlightId: "path", busy: false }),
    { type: "copy", rowId: "template-1" },
  );
});

test("keys: templates keyed to the new keys report the new collision reasons", () => {
  const loaded = loadTemplates({
    copy: {
      templates: [
        { label: "Note dup", key: "l", template: "{note_name}" },
        { label: "Task dup", key: "k", template: "{note_name}" },
        { label: "Bullet dup", key: "b", template: "{note_name}" },
      ],
    },
  });
  assert.equal(loaded.templates[0].reason, "key l is Note link's");
  assert.equal(loaded.templates[1].reason, "key k is Task link's");
  assert.equal(loaded.templates[2].reason, "key b is Bullet link's");
  assert.equal(loaded.templates[0].state, "collision");
  assert.equal(loaded.templates[1].state, "collision");
  assert.equal(loaded.templates[2].state, "collision");
});

test("helpers: copyCardLinkNote wraps the canonical rule without same-note short form", () => {
  const note = copyCardLinkNote("bob.md", []);
  assert.equal(note.note, "bob");
  const rival = copyCardLinkNote("notes/bob.md", ["bob.md", "notes/bob.md"]);
  assert.equal(rival.note, "notes/bob");
  const task = copyCardLinkNote("bob.md", "bank-records", []);
  assert.equal(task.text, "[[bob#^bank-records]]");
  const sameNote = copyCardLinkNote("bob.md", "bank-records", ["bob.md"]);
  assert.equal(sameNote.text, "[[bob#^bank-records]]");
});
