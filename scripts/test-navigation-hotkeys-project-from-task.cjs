const test = require("node:test");
const assert = require("node:assert/strict");
const {
  helpers,
} = require("./navigation-hotkeys-harness.cjs");

test("buildProjectSeedFromChildBullets: uppercase plain bullets remain ordinary notes", () => {
  const withChildren = helpers.buildProjectSeedFromChildBullets(
    ["  - FUTURE WORK", "    - Must work offline"],
    "2026-08-12",
  );
  assert.deepEqual(withChildren.sections, [
    { title: "Notes", noteLines: ["- FUTURE WORK", "  - Must work offline"] },
  ]);
  assert.deepEqual(withChildren.taskLines, []);
  assert.equal(withChildren.lossless, true);

  const withoutChildren = helpers.buildProjectSeedFromChildBullets(
    ["  - FUTURE WORK"],
    "2026-08-12",
  );
  assert.deepEqual(withoutChildren.sections, [
    { title: "Notes", noteLines: ["- FUTURE WORK"] },
  ]);
  assert.deepEqual(withoutChildren.taskLines, []);
});

test("buildProjectSeedFromChildBullets: a checked uppercase bullet stays a task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    ["  - [ ] REQUIREMENTS", "    - Must work offline"],
    "2026-08-12",
  );
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task REQUIREMENTS [created::2026-08-12]",
    "  - Must work offline",
  ]);
});

test("buildProjectSeedFromChildBullets moves a direct-child schedule log under the project task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
      "\t\t- *2026-08-05* — waiting on the vendor quote",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
    "\t\t- *2026-08-05* — waiting on the vendor quote",
  ]);
});

test("buildProjectSeedFromChildBullets preserves schedule-log marker spellings and source order", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - **SCHEDULE LOG**",
      "    - *2026-08-05* — first",
      "  - 🗓️ **Schedule log:**",
      "    - *2026-08-06* — second",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- **SCHEDULE LOG**",
    "\t  - *2026-08-05* — first",
    "\t- 🗓️ **Schedule log:**",
    "\t  - *2026-08-06* — second",
  ]);
});

test("buildProjectSeedFromChildBullets keeps schedule-log boundary cases on the existing paths", () => {
  const checkbox = helpers.buildProjectSeedFromChildBullets(
    ["  - [ ] 🗓️ **SCHEDULE LOG**", "    - Child note"],
    "2026-08-12",
  );
  assert.deepEqual(checkbox.managedLogLines, []);
  assert.deepEqual(checkbox.sections, []);
  assert.deepEqual(checkbox.taskLines, [
    "- [ ] #task 🗓️ **SCHEDULE LOG** [created::2026-08-12]",
    "  - Child note",
  ]);

  const plainContent = helpers.buildProjectSeedFromChildBullets(
    ["  - SCHEDULE LOG", "    - Preserve as a section note"],
    "2026-08-12",
  );
  assert.deepEqual(plainContent.managedLogLines, []);
  assert.deepEqual(plainContent.taskLines, []);
  assert.deepEqual(plainContent.sections, [
    { title: "Notes", noteLines: ["- SCHEDULE LOG", "  - Preserve as a section note"] },
  ]);
});

test("buildProjectSeedFromChildBullets leaves a nested schedule log under the converted child task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Draft the API",
      "    - 🗓️ **SCHEDULE LOG**",
      "      - *2026-08-05* — reason",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.managedLogLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "  - 🗓️ **SCHEDULE LOG**",
    "    - *2026-08-05* — reason",
  ]);
});

test("buildProjectSeedFromChildBullets moves empty and deeply nested schedule logs without forcing task output", () => {
  const empty = helpers.buildProjectSeedFromChildBullets(
    ["\t- 🗓️ **SCHEDULE LOG**"],
    "2026-08-12",
  );
  assert.equal(empty.lossless, true);
  assert.deepEqual(empty.taskLines, []);
  assert.deepEqual(empty.sections, []);
  assert.deepEqual(empty.managedLogLines, ["\t- 🗓️ **SCHEDULE LOG**"]);

  const deep = helpers.buildProjectSeedFromChildBullets(
    [
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05* — reason",
      "\t\t\t- nested context",
    ],
    "2026-08-12",
  );
  assert.deepEqual(deep.managedLogLines, [
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-08-05* — reason",
    "\t\t\t- nested context",
  ]);
});

test("buildProjectSeedFromChildBullets routes mixed child blocks to tasks, sections, and the schedule log", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Draft the API",
      "  - 🗓️ **SCHEDULE LOG**",
      "    - *2026-08-05* — waiting on the vendor quote",
      "  - **FUTURE WORK**",
      "    - Must work offline",
      "  - [ ] Write the migration",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "- [ ] #task Write the migration [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, [
    { title: "FUTURE WORK", noteLines: ["- Must work offline"] },
  ]);
  assert.deepEqual(result.managedLogLines, [
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t  - *2026-08-05* — waiting on the vendor quote",
  ]);
});

test("buildProjectSeedFromChildBullets moves a direct-child reopen log under the project task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "\t- 📬 **REOPEN LOG**",
      "\t\t- _2026-11-01 09:00_ — bounced",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- 📬 **REOPEN LOG**",
    "\t\t- _2026-11-01 09:00_ — bounced",
  ]);
});

test("buildProjectSeedFromChildBullets moves a direct-child work log under the project task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "\t- 🛠️ **WORK LOG**",
      "\t\t- *2026-08-15* — Added coverage for the parser",
      "\t\t- *2026-08-11* — Sketched the migration",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- 🛠️ **WORK LOG**",
    "\t\t- *2026-08-15* — Added coverage for the parser",
    "\t\t- *2026-08-11* — Sketched the migration",
  ]);
});

test("buildProjectSeedFromChildBullets preserves work-log marker spellings byte-for-byte", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - **WORK LOG**",
      "    - *2026-08-15* — first",
      "  - 🛠️ **Work log:**",
      "    - *2026-08-11* — second",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- **WORK LOG**",
    "\t  - *2026-08-15* — first",
    "\t- 🛠️ **Work log:**",
    "\t  - *2026-08-11* — second",
  ]);
});

test("buildProjectSeedFromChildBullets keeps work-log boundary cases on the existing paths", () => {
  const checkbox = helpers.buildProjectSeedFromChildBullets(
    ["  - [ ] 🛠️ **WORK LOG**", "    - Child note"],
    "2026-08-12",
  );
  assert.deepEqual(checkbox.managedLogLines, []);
  assert.deepEqual(checkbox.sections, []);
  assert.deepEqual(checkbox.taskLines, [
    "- [ ] #task 🛠️ **WORK LOG** [created::2026-08-12]",
    "  - Child note",
  ]);

  const plainContent = helpers.buildProjectSeedFromChildBullets(
    ["  - WORK LOG", "    - Preserve as a section note"],
    "2026-08-12",
  );
  assert.deepEqual(plainContent.managedLogLines, []);
  assert.deepEqual(plainContent.taskLines, []);
  assert.deepEqual(plainContent.sections, [
    { title: "Notes", noteLines: ["- WORK LOG", "  - Preserve as a section note"] },
  ]);
});

test("buildProjectSeedFromChildBullets leaves a nested work log under the converted child task", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Draft the API",
      "    - 🛠️ **WORK LOG**",
      "      - *2026-08-15* — reason",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.managedLogLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "  - 🛠️ **WORK LOG**",
    "    - *2026-08-15* — reason",
  ]);
});

test("buildProjectSeedFromChildBullets moves an empty work log without forcing task output", () => {
  const empty = helpers.buildProjectSeedFromChildBullets(
    ["\t- 🛠️ **WORK LOG**"],
    "2026-08-12",
  );
  assert.equal(empty.lossless, true);
  assert.deepEqual(empty.taskLines, []);
  assert.deepEqual(empty.sections, []);
  assert.deepEqual(empty.managedLogLines, ["\t- 🛠️ **WORK LOG**"]);
});

test("buildProjectSeedFromChildBullets moves managed logs in source order without sorting by kind", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "\t- 🛠️ **WORK LOG**",
      "\t\t- *2026-08-15* — Added coverage for the parser",
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
      "\t- 🥀 **ROTTEN LOG**",
      "\t\t- *2026-08-16* — weekend reading · kept 3×",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.managedLogLines, [
    "\t- 🛠️ **WORK LOG**",
    "\t\t- *2026-08-15* — Added coverage for the parser",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
    "\t- 🥀 **ROTTEN LOG**",
    "\t\t- *2026-08-16* — weekend reading · kept 3×",
  ]);
});

test("buildProjectSeedFromChildBullets routes mixed child blocks to tasks, sections, and both logs", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Draft the API",
      "  - 🗓️ **SCHEDULE LOG**",
      "    - *2026-08-05* — waiting on the vendor quote",
      "  - **FUTURE WORK**",
      "    - Must work offline",
      "  - 🛠️ **WORK LOG**",
      "    - *2026-08-15* — Added coverage for the parser",
      "  - [ ] Write the migration",
    ],
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "- [ ] #task Write the migration [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, [
    { title: "FUTURE WORK", noteLines: ["- Must work offline"] },
  ]);
  assert.deepEqual(result.managedLogLines, [
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t  - *2026-08-05* — waiting on the vendor quote",
    "\t- 🛠️ **WORK LOG**",
    "\t  - *2026-08-15* — Added coverage for the parser",
  ]);
});

test("parseManagedTaskLogParentBullet accepts sixteen spellings, blockquotes, and rejects trailing text", () => {
  const scheduleSpellings = [
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t- 🗓️ **SCHEDULE LOG:**",
    "\t- **SCHEDULE LOG**",
    "\t- **SCHEDULE LOG:**",
    "\t- 🗓️ **Schedule log**",
    "\t- 🗓️ **Schedule log:**",
    "\t- **Schedule log**",
    "\t- **Schedule log:**",
  ];
  for (const line of scheduleSpellings) {
    const parsed = helpers.parseManagedTaskLogParentBullet(line);
    assert.deepEqual(
      { indent: parsed.indent, marker: parsed.marker, kind: parsed.kind },
      { indent: "\t", marker: "-", kind: helpers.MANAGED_TASK_LOG_KIND_SCHEDULE },
      line,
    );
  }

  const workSpellings = [
    "\t- 🛠️ **WORK LOG**",
    "\t- 🛠️ **WORK LOG:**",
    "\t- **WORK LOG**",
    "\t- **WORK LOG:**",
    "\t- 🛠️ **Work log**",
    "\t- 🛠️ **Work log:**",
    "\t- **Work log**",
    "\t- **Work log:**",
  ];
  for (const line of workSpellings) {
    const parsed = helpers.parseManagedTaskLogParentBullet(line);
    assert.deepEqual(
      { indent: parsed.indent, marker: parsed.marker, kind: parsed.kind },
      { indent: "\t", marker: "-", kind: helpers.MANAGED_TASK_LOG_KIND_WORK },
      line,
    );
  }

  assert.deepEqual(
    helpers.parseManagedTaskLogParentBullet("> - 🛠️ **WORK LOG**"),
    {
      indent: "> ",
      marker: "-",
      hasEmoji: true,
      kind: helpers.MANAGED_TASK_LOG_KIND_WORK,
    },
  );
  assert.equal(
    helpers.parseManagedTaskLogParentBullet("\t- 🛠️ **WORK LOG** trailing"),
    null,
  );

  const reopenSpellings = [
    "\t- 📬 **REOPEN LOG**",
    "\t- 📬 **REOPEN LOG:**",
    "\t- **REOPEN LOG**",
    "\t- **REOPEN LOG:**",
    "\t- 📬 **Reopen log**",
    "\t- 📬 **Reopen log:**",
    "\t- **Reopen log**",
    "\t- **Reopen log:**",
  ];
  for (const line of reopenSpellings) {
    const parsed = helpers.parseManagedTaskLogParentBullet(line);
    assert.deepEqual(
      { indent: parsed.indent, marker: parsed.marker, kind: parsed.kind },
      { indent: "\t", marker: "-", kind: helpers.MANAGED_TASK_LOG_KIND_REOPEN },
      line,
    );
  }
});

test("Rotten Log markers, history reading, formatting, and generic insertion", () => {
  const spellings = [
    "\t- 🥀 **ROTTEN LOG**",
    "\t- 🥀️ **ROTTEN LOG:**",
    "\t- **ROTTEN LOG**",
    "\t- **Rotten log:**",
  ];
  for (const line of spellings) {
    const parsed = helpers.parseManagedTaskLogParentBullet(line);
    assert.equal(parsed.kind, helpers.MANAGED_TASK_LOG_KIND_ROTTEN, line);
  }
  assert.equal(helpers.parseManagedTaskLogParentBullet("\t- 🛠️ **ROTTEN LOG**"), null);
  assert.equal(
    helpers.formatRottenLogEntryText({ stamp: "2026-10-23 14:32", reason: "  kept\nfor weekend ", keeps: 3 }),
    "*2026-10-23 14:32* — kept for weekend · kept 3×",
  );

  const task = "- [ ] #task Reading ^a";
  const content = `${task}\n\t- Child note\n\t- 🥀 **ROTTEN LOG**\n\t\t- *2026-10-16 09:15* — 🤷 no reason given · kept 2×\n\t\t- extra nested note`;
  const history = helpers.readRottenLog(content, 0);
  assert.equal(history.status, "ok");
  assert.deepEqual(history.entries.map(({ date, keeps }) => ({ date, keeps })), [
    { date: "2026-10-16", keeps: 2 },
  ]);

  const entry = helpers.formatRottenLogEntryText({ stamp: "2026-10-23 14:32", reason: "weekend", keeps: 3 });
  const plan = helpers.planManagedTaskLogEntry(content, 0, {
    kind: helpers.MANAGED_TASK_LOG_KIND_ROTTEN,
    entryText: entry,
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.createdParent, false);
  assert.deepEqual(plan.lineTexts, ["\t\t- *2026-10-23 14:32* — weekend · kept 3×"]);
  const ambiguous = helpers.readRottenLog(`${content}\n\t- **ROTTEN LOG**`, 0);
  assert.equal(ambiguous.status, "unknown");

  const newPlan = helpers.planManagedTaskLogEntry(task, 0, {
    kind: helpers.MANAGED_TASK_LOG_KIND_ROTTEN,
    entryText: entry,
  });
  assert.equal(newPlan.createdParent, true);
  assert.deepEqual(newPlan.lineTexts, [
    "\t- 🥀 **ROTTEN LOG**",
    "\t\t- *2026-10-23 14:32* — weekend · kept 3×",
  ]);
});

test("parseManagedTaskLogParentBullet rejects emoji/label mismatches like parse_managed_task_log_marker", () => {
  assert.equal(
    helpers.parseManagedTaskLogParentBullet("\t- 🗓️ **WORK LOG**"),
    null,
  );
  assert.equal(
    helpers.parseManagedTaskLogParentBullet("\t- 🛠️ **SCHEDULE LOG**"),
    null,
  );
  assert.equal(
    helpers.parseManagedTaskLogParentBullet("\t- 📬 **WORK LOG**"),
    null,
  );
  assert.equal(
    helpers.parseManagedTaskLogParentBullet("\t- 🛠️ **REOPEN LOG**"),
    null,
  );

  const mismatched = helpers.buildProjectSeedFromChildBullets(
    ["  - 🗓️ **WORK LOG**", "  - 🛠️ **SCHEDULE LOG**"],
    "2026-08-12",
  );
  assert.deepEqual(mismatched.managedLogLines, []);
  assert.deepEqual(mismatched.taskLines, []);
  assert.deepEqual(mismatched.sections, [
    { title: "Notes", noteLines: ["- 🗓️ **WORK LOG**", "- 🛠️ **SCHEDULE LOG**"] },
  ]);
});

test("parseScheduleLogParentBullet ignores a work-log marker so Ctrl+Shift+P cannot write into it", () => {
  assert.equal(
    helpers.parseScheduleLogParentBullet("\t- 🛠️ **WORK LOG**"),
    null,
  );

  const both = [
    "- [ ] #task Parent ^parent",
    "  - 🛠️ **WORK LOG**",
    "    - *2026-08-15* — Added coverage",
    "  - 🗓️ **SCHEDULE LOG**",
    "    - *2026-08-05* — reason",
  ].join("\n");
  assert.deepEqual(helpers.findScheduleLogParent(both, 0), {
    line: 3,
    indent: "  ",
    marker: "-",
  });
});

test("normalizeProjectManagedLogLine falls back to one extra tab for mixed indentation", () => {
  assert.equal(
    helpers.normalizeProjectManagedLogLine("  - *2026-08-05* — reason", "\t"),
    "\t\t- *2026-08-05* — reason",
  );
});

test("parseProjectSectionBulletTitle accepts only whole-bold eligible titles", () => {
  assert.equal(helpers.parseProjectSectionBulletTitle("[[SOME_NOTE]]"), null);
  assert.equal(helpers.parseProjectSectionBulletTitle("#TODO"), null);
  assert.equal(
    helpers.parseProjectSectionBulletTitle("**REQUIREMENTS** ^abc"),
    null,
  );
  assert.equal(helpers.parseProjectSectionBulletTitle("Mixed Case"), null);
  assert.equal(
    helpers.parseProjectSectionBulletTitle("**Mixed Case**"),
    "Mixed Case",
  );
  assert.equal(
    helpers.parseProjectSectionBulletTitle("**SNAKE_CASE**"),
    "SNAKE_CASE",
  );
  assert.equal(helpers.parseProjectSectionBulletTitle("`CODE`"), null);
  assert.equal(
    helpers.parseProjectSectionBulletTitle("**REQUIREMENTS**"),
    "REQUIREMENTS",
  );
});

test("insertProjectSectionNotes fills an empty existing section with a blank line then the notes", () => {
  const content = ["## Requirements", "", "## Future Work"].join("\n");
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Requirements", noteLines: ["- Must work offline"] },
  ]);
  assert.equal(result.insertedCount, 1);
  assert.equal(result.createdCount, 0);
  assert.equal(
    result.content,
    ["## Requirements", "", "- Must work offline", "", "## Future Work"].join(
      "\n",
    ),
  );
});

test("insertProjectSectionNotes appends after the last nonblank line of a non-empty existing section, leaving trailing blanks and the header untouched", () => {
  const content = [
    "## Requirements",
    "- Existing requirement",
    "",
    "",
    "## Future Work",
  ].join("\n");
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Requirements", noteLines: ["- Must work offline"] },
  ]);
  assert.equal(result.insertedCount, 1);
  assert.equal(
    result.content,
    [
      "## Requirements",
      "- Existing requirement",
      "- Must work offline",
      "",
      "",
      "## Future Work",
    ].join("\n"),
  );
});

test("insertProjectSectionNotes matches an existing header case-insensitively and keeps its casing", () => {
  const content = ["## API Design", "", "## Future Work"].join("\n");
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Api Design", noteLines: ["- Uses REST"] },
  ]);
  assert.equal(result.insertedCount, 1);
  assert.equal(result.createdCount, 0);
  assert.equal(
    result.content,
    ["## API Design", "", "- Uses REST", "", "## Future Work"].join("\n"),
  );
});

test("insertProjectSectionNotes appends new sections at EOF in source order and preserves a trailing newline", () => {
  const content = "## Tasks\n\n- [ ] #task Example\n";
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Open Questions", noteLines: ["- Who owns rollout?"] },
    { title: "Non-Goals", noteLines: ["- Supporting legacy clients"] },
  ]);
  assert.equal(result.insertedCount, 0);
  assert.equal(result.createdCount, 2);
  assert.equal(
    result.content,
    [
      "## Tasks",
      "",
      "- [ ] #task Example",
      "",
      "## Open Questions",
      "",
      "- Who owns rollout?",
      "",
      "## Non-Goals",
      "",
      "- Supporting legacy clients",
      "",
    ].join("\n"),
  );
});

test("insertProjectSectionNotes does not add a trailing newline when the original content had none", () => {
  const content = "## Tasks\n\n- [ ] #task Example";
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Open Questions", noteLines: ["- Who owns rollout?"] },
  ]);
  assert.equal(
    result.content,
    "## Tasks\n\n- [ ] #task Example\n\n## Open Questions\n\n- Who owns rollout?",
  );
});

test("insertProjectSectionNotes preserves CRLF line endings for an existing section", () => {
  const content = ["## Requirements", "", "## Future Work"].join("\r\n");
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Requirements", noteLines: ["- Must work offline"] },
  ]);
  assert.equal(
    result.content,
    [
      "## Requirements",
      "",
      "- Must work offline",
      "",
      "## Future Work",
    ].join("\r\n"),
  );
});

test("insertProjectSectionNotes creates a new section using the document's CRLF line ending", () => {
  const content = "## Tasks\r\n\r\n- [ ] #task Example\r\n";
  const result = helpers.insertProjectSectionNotes(content, [
    { title: "Open Questions", noteLines: ["- Who owns rollout?"] },
  ]);
  assert.equal(
    result.content,
    "## Tasks\r\n\r\n- [ ] #task Example\r\n\r\n## Open Questions\r\n\r\n- Who owns rollout?\r\n",
  );
});

test("buildProjectSeedFromChildBullets merges drawers with equally-normalized titles in source order", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - **OPEN QUESTIONS**",
      "    - Who owns rollout?",
      "  - [ ] Draft the API",
      "  - **OPEN  QUESTIONS**",
      "    - What about backfill?",
    ],
    "2026-08-12",
  );
  assert.deepEqual(result.sections, [
    {
      title: "OPEN QUESTIONS",
      noteLines: ["- Who owns rollout?", "- What about backfill?"],
    },
  ]);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
  ]);
});

test("a Bob-written bold drawer promotes and reverses with its authored title", () => {
  // bob capture writes a new drawer as a two-space child bullet, with its
  // contents nested four spaces beneath it.
  const drawerLines = ["  - **API DESIGN**", "    - Must stay backward compatible"];
  const seeded = helpers.buildProjectSeedFromChildBullets(
    drawerLines,
    "2026-08-12",
  );
  assert.deepEqual(seeded.sections, [
    {
      title: "API DESIGN",
      noteLines: ["- Must stay backward compatible"],
    },
  ]);

  const promoted = helpers.buildProjectContentFromTask(
    [
      "---",
      'parent: "[[Engineering]]"',
      'template: "[[new_project]]"',
      'type: "[[project]]"',
      "status: wip",
      "created: 2026-08-12T09:00:00-04:00",
      "---",
      "",
      "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
      "",
      "## Tasks",
      "",
      "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    ].join("\n"),
    { description: "Ship the API", priority: null },
    { sections: seeded.sections },
  );
  assert.match(promoted.content, /## API DESIGN\n\n- Must stay backward compatible/);

  const reversed = helpers.buildTaskBlockFromProjectNote(promoted.content, {
    noteBasename: "Engineering_api",
    parentBasename: "Engineering",
    now: new Date("2026-08-12T12:00:00Z"),
  });
  assert.equal(reversed.valid, true, reversed.error || "project reversal failed");
  assert.ok(reversed.lines.includes("\t- **API DESIGN**"));
  assert.ok(reversed.lines.includes("\t\t- Must stay backward compatible"));
});

test("a punctuated bold drawer promotes and reverses with its authored title", () => {
  const drawerLines = [
    "  - **WHAT IS SASE?**",
    "    - Why does capture need it?",
  ];
  const seeded = helpers.buildProjectSeedFromChildBullets(
    drawerLines,
    "2026-08-12",
  );
  assert.deepEqual(seeded.sections, [
    {
      title: "WHAT IS SASE?",
      noteLines: ["- Why does capture need it?"],
    },
  ]);

  const promoted = helpers.buildProjectContentFromTask(
    [
      "---",
      'parent: "[[Engineering]]"',
      'template: "[[new_project]]"',
      'type: "[[project]]"',
      "status: wip",
      "created: 2026-08-12T09:00:00-04:00",
      "---",
      "",
      "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
      "",
      "## Tasks",
      "",
      "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    ].join("\n"),
    { description: "Ship the API", priority: null },
    { sections: seeded.sections },
  );
  assert.match(
    promoted.content,
    /## WHAT IS SASE\?\n\n- Why does capture need it\?/,
  );

  const reversed = helpers.buildTaskBlockFromProjectNote(promoted.content, {
    noteBasename: "Engineering_api",
    parentBasename: "Engineering",
    now: new Date("2026-08-12T12:00:00Z"),
  });
  assert.equal(reversed.valid, true, reversed.error || "project reversal failed");
  assert.ok(reversed.lines.includes("\t- **WHAT IS SASE?**"));
  assert.ok(reversed.lines.includes("\t\t- Why does capture need it?"));

  // Excluded forms never become sections.
  assert.equal(helpers.parseProjectSectionBulletTitle("NOTE: X"), null);
  assert.equal(helpers.parseProjectSectionBulletTitle("KEY:: VALUE"), null);
  assert.equal(helpers.parseProjectSectionBulletTitle("OPTIONS::"), null);
});

test("buildProjectSeedFromChildBullets splits a mixed child block into tasks and sections, preserving relative note depth verbatim", () => {
  const childLines = [
    "  - [ ] Draft the API",
    "  - **FUTURE WORK**",
    "    - Must work offline",
    "    - p95 under 200ms",
    "      - measured at the edge",
    "  - **OPEN QUESTIONS**",
    "    - Who owns rollout?",
    "  - [ ] Write the migration",
  ];

  const result = helpers.buildProjectSeedFromChildBullets(
    childLines,
    "2026-08-12",
  );

  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "- [ ] #task Write the migration [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, [
    {
      title: "FUTURE WORK",
      noteLines: [
        "- Must work offline",
        "- p95 under 200ms",
        "  - measured at the edge",
      ],
    },
    {
      title: "OPEN QUESTIONS",
      noteLines: ["- Who owns rollout?"],
    },
  ]);
  // Notes are copied verbatim: no #task token and no [created::] field.
  for (const section of result.sections) {
    for (const line of section.noteLines) {
      assert.doesNotMatch(line, /#task/);
      assert.doesNotMatch(line, /\[created::/);
    }
  }
});

test("buildProjectSeedFromChildBullets marks lossless false for content that fits neither a task nor a section, without losing the other tasks", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Draft the API",
      "    Stray paragraph nested under the task",
      "not a list item and not indented under anything",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, false);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Draft the API [created::2026-08-12]",
    "  Stray paragraph nested under the task",
  ]);
});

test("buildProjectContentFromTask appends TASKS drawer notes after the converted child tasks", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    "",
    "## Future Work",
    "",
    "## Requirements",
  ].join("\n");

  const result = helpers.buildProjectContentFromTask(
    content,
    { description: "Ship the widget", priority: null },
    {
      childTaskLines: ["- [ ] #task Draft the API [created::2026-08-12]"],
      sections: [
        { title: "Tasks", noteLines: ["- Follow-up call with vendor"] },
      ],
    },
  );

  assert.equal(result.tasksInserted, true);
  assert.equal(result.sectionsInserted, 1);
  assert.equal(result.sectionsCreated, 0);
  assert.equal(
    result.content,
    [
      "- [ ] #task #prj Ship the widget #hide ^prj",
      "",
      "## Tasks",
      "",
      "- [ ] #task Draft the API [created::2026-08-12]",
      "- Follow-up call with vendor",
      "",
      "## Future Work",
      "",
      "## Requirements",
    ].join("\n"),
  );
});

test("project conversion accepts blocked sources and extracts their managed dependency child", () => {
  const source = [
    "- [?] #task Ship it [scheduled::2026-07-11] [id::Source__ship] [dependsOn::Source__prereq] ^ship",
    "  - ⛓️ **DEPENDS ON:** [[#^prereq]]",
    "  - [ ] #task Follow up ^follow-up",
  ].join("\n");
  const parsed = helpers.parseProjectSourceTaskLine(source.split("\n")[0]);
  assert.equal(parsed.status, "?");
  assert.equal(parsed.scheduled, "2026-07-11");
  assert.doesNotMatch(parsed.description, /\[(?:id|dependsOn)::/);

  const dependency = helpers.collectProjectSourceDependencyBlock(source, 0);
  assert.equal(dependency.valid, true, dependency.error);
  assert.deepEqual(dependency.lineIndices, [1]);
  assert.deepEqual(
    dependency.targets.map(({ note, blockId }) => ({ note, blockId })),
    [{ note: "", blockId: "prereq" }],
  );
});

test("project seeding keeps the inline date and identity on ^prj and tags open residents when blocked", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
  ].join("\n");
  const parsed = helpers.parseProjectSourceTaskLine(
    "- [?] #task Ship it [scheduled::2026-07-11] ^ship",
  );
  const result = helpers.buildProjectContentFromTask(content, parsed, {
    projectPath: "Projects/Ship.md",
    today: new Date(2026, 6, 10),
    childTaskLines: ["- [ ] #task Follow up ^follow-up"],
  });
  assert.equal(result.seeded, true);
  assert.equal(result.projectBlocked, true);
  const lines = result.content.split("\n");
  const root = lines.find((line) => /\^prj$/.test(line));
  const resident = lines.find((line) => /Follow up/.test(line));
  assert.match(root, /^- \[\?\] #task #prj Ship it .*\^prj$/);
  assert.match(root, /\[scheduled::\s*2026-07-11\]/);
  assert.match(root, /\[id::\s*Projects__Ship__prj\]/);
  assert.doesNotMatch(root, /#prj_is_blocked/);
  assert.match(resident, /^- \[\?\] #task Follow up #prj_is_blocked \^follow-up$/);
});

test("buildProjectContentFromTask inserts schedule-log lines directly under the project lifecycle task", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    "",
    "## Future Work",
    "",
    "## Requirements",
  ].join("\n");

  const result = helpers.buildProjectContentFromTask(
    content,
    { description: "Ship the widget", priority: null },
    {
      managedLogLines: [
        "\t- 🗓️ **SCHEDULE LOG**",
        "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
      ],
      childTaskLines: ["- [ ] #task Draft the API [created::2026-08-12]"],
      sections: [{ title: "Requirements", noteLines: ["- Must work offline"] }],
    },
  );

  assert.equal(result.seeded, true);
  assert.equal(result.managedLogsInserted, true);
  assert.equal(result.tasksInserted, true);
  assert.equal(result.sectionsInserted, 1);
  assert.equal(result.sectionsCreated, 0);
  assert.equal(
    result.content,
    [
      "- [ ] #task #prj Ship the widget #hide ^prj",
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
      "",
      "## Tasks",
      "",
      "- [ ] #task Draft the API [created::2026-08-12]",
      "",
      "## Future Work",
      "",
      "## Requirements",
      "",
      "- Must work offline",
    ].join("\n"),
  );
});

test("buildProjectContentFromTask inserts both managed logs directly under the project lifecycle task", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    "",
    "## Future Work",
    "",
    "## Requirements",
  ].join("\n");

  const result = helpers.buildProjectContentFromTask(
    content,
    { description: "Ship the widget", priority: null },
    {
      managedLogLines: [
        "\t- 🗓️ **SCHEDULE LOG**",
        "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
        "\t- 🛠️ **WORK LOG**",
        "\t\t- *2026-08-15* — Added coverage for the parser",
        "\t\t- *2026-08-11* — Sketched the migration",
      ],
      childTaskLines: ["- [ ] #task Draft the API [created::2026-08-12]"],
      sections: [{ title: "Requirements", noteLines: ["- Must work offline"] }],
    },
  );

  assert.equal(result.seeded, true);
  assert.equal(result.managedLogsInserted, true);
  assert.equal(result.tasksInserted, true);
  assert.equal(result.sectionsInserted, 1);
  assert.equal(result.sectionsCreated, 0);
  assert.equal(
    result.content,
    [
      "- [ ] #task #prj Ship the widget #hide ^prj",
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05 → 2026-08-20* — rolled from priority",
      "\t- 🛠️ **WORK LOG**",
      "\t\t- *2026-08-15* — Added coverage for the parser",
      "\t\t- *2026-08-11* — Sketched the migration",
      "",
      "## Tasks",
      "",
      "- [ ] #task Draft the API [created::2026-08-12]",
      "",
      "## Future Work",
      "",
      "## Requirements",
      "",
      "- Must work offline",
    ].join("\n"),
  );
});

test("buildProjectContentFromTask reports managed-log insertion failure without blocking other seeding", () => {
  const content = [
    "- [ ] #task (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^notprj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
  ].join("\n");

  const result = helpers.buildProjectContentFromTask(
    content,
    { description: "Ship the widget", priority: null },
    {
      managedLogLines: [
        "\t- 🗓️ **SCHEDULE LOG**",
        "\t- 🛠️ **WORK LOG**",
      ],
      childTaskLines: ["- [ ] #task Draft the API [created::2026-08-12]"],
    },
  );

  assert.equal(result.seeded, true);
  assert.equal(result.managedLogsInserted, false);
  assert.equal(result.tasksInserted, true);
  assert.equal(
    result.content,
    [
      "- [ ] #task Ship the widget #hide ^notprj",
      "",
      "## Tasks",
      "",
      "- [ ] #task Draft the API [created::2026-08-12]",
    ].join("\n"),
  );
});

test("insertProjectManagedLogLines preserves CRLF line endings", () => {
  const result = helpers.insertProjectManagedLogLines(
    [
      "---",
      "type: project",
      "---",
      "- [ ] #task #prj Ship the widget #hide ^prj",
      "",
      "## Tasks",
    ].join("\r\n"),
    ["\t- 🗓️ **SCHEDULE LOG**", "\t\t- *2026-08-05* — reason"],
  );

  assert.equal(result.inserted, true);
  assert.equal(
    result.content,
    [
      "---",
      "type: project",
      "---",
      "- [ ] #task #prj Ship the widget #hide ^prj",
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-08-05* — reason",
      "",
      "## Tasks",
    ].join("\r\n"),
  );
});

test("findProjectLifecycleTaskIndex skips frontmatter and fenced code blocks", () => {
  const lines = [
    "---",
    'sample: "- [ ] #task #prj Frontmatter #hide ^prj"',
    "---",
    "```markdown",
    "- [ ] #task #prj Fence #hide ^prj",
    "```",
    "- [ ] #task #prj Real #hide ^prj",
  ];

  assert.equal(helpers.findProjectLifecycleTaskIndex(lines), 6);
});

test("getProjectFromTaskNoticeText reports a singular/plural section count like the link chip", () => {
  assert.equal(
    helpers.getProjectFromTaskNoticeText("Ship the widget", "Area", "Ship_widget", 0, 2),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; 2 sections seeded)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText("Ship the widget", "Area", "Ship_widget", 1, 1),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; 1 link updated; 1 section seeded)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText("Ship the widget", "Area", "Ship_widget", 0, 0),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText(
      "Ship the widget",
      "Area",
      "Ship_widget",
      0,
      1,
      ["schedule"],
    ),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; 1 section seeded; schedule log moved)',
  );
});

test("getProjectFromTaskNoticeText reports moved log kinds in a fixed order", () => {
  assert.equal(
    helpers.getProjectFromTaskNoticeText(
      "Ship the widget",
      "Area",
      "Ship_widget",
      0,
      0,
      ["schedule"],
    ),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; schedule log moved)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText(
      "Ship the widget",
      "Area",
      "Ship_widget",
      0,
      0,
      ["work"],
    ),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; work log moved)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText(
      "Ship the widget",
      "Area",
      "Ship_widget",
      0,
      0,
      ["work", "schedule", "work", "agent", "rotten", "reopen", "unknown"],
    ),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area; schedule log moved; work log moved; rotten log moved; reopen log moved; agent log moved)',
  );
  assert.equal(
    helpers.getProjectFromTaskNoticeText(
      "Ship the widget",
      "Area",
      "Ship_widget",
      0,
      0,
      [],
    ),
    'Created project Ship_widget from task "Ship the widget" (task removed from Area)',
  );
});


test("forward conversion leaves the project Ready when only the source status was Blocked", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
  ].join("\n");
  const parsed = helpers.parseProjectSourceTaskLine(
    "- [?] #task Ship it ^ship",
  );
  assert.equal(parsed.status, "?");
  const result = helpers.buildProjectContentFromTask(content, parsed, {
    projectPath: "Projects/Ship.md",
    today: new Date(2026, 6, 10),
    childTaskLines: ["- [ ] #task Follow up ^follow-up"],
  });
  assert.equal(result.seeded, true);
  assert.equal(result.projectBlocked, false);
  const lines = result.content.split("\n");
  const root = lines.find((line) => /\^prj$/.test(line));
  assert.match(root, /^- \[ \] #task #prj Ship it .*\^prj$/);
  assert.doesNotMatch(root, /#prj_is_blocked/);
  const resident = lines.find((line) => /Follow up/.test(line));
  assert.doesNotMatch(resident, /#prj_is_blocked/);
});

test("promotion: outer reqs become tasks with nested reqs staying reqs (one-level promotion)", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Handles supported inputs",
      "    - [ ] Handles Windows files",
      "      - [ ] Preserves CRLF",
      "    - [ ] Handles empty input",
      "  - [ ] Benchmarks within 5% of v1",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Handles supported inputs [created::2026-08-12]",
    "  - [ ] Handles Windows files",
    "    - [ ] Preserves CRLF",
    "  - [ ] Handles empty input",
    "- [ ] #task Benchmarks within 5% of v1 [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, []);
});

test("promotion: dropped, legacy, and carried req states keep their bytes", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [-] Benchmarks within 5% of v1",
      "    - ❌ **CANCEL LOG**",
      "      - *2026-08-12* — v1 is gone",
      "  - [x] Hand-ticked branch",
      "  - [>] [[#^export-docs|Docs cover every flag]]",
      "  - [ ] Pending req",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [-] #task Benchmarks within 5% of v1 [created::2026-08-12]",
    "  - ❌ **CANCEL LOG**",
    "    - *2026-08-12* — v1 is gone",
    "- [x] #task Hand-ticked branch [created::2026-08-12]",
    "- [ ] #task Pending req [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, [
    { title: "Notes", noteLines: ["- [>] [[#^export-docs|Docs cover every flag]]"] },
  ]);
});

test("promotion: loose notes and NOTES merge into one ## Notes section", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Handles supported inputs",
      "    - Morgan reported the original issue.",
      "  - Loose note on the source",
      "  - **NOTES**",
      "    - Filed note from the drawer",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Handles supported inputs [created::2026-08-12]",
    "  - Morgan reported the original issue.",
  ]);
  assert.deepEqual(result.sections, [
    {
      title: "Notes",
      noteLines: ["- Loose note on the source", "- Filed note from the drawer"],
    },
  ]);
});

test("promotion: a row that owns child reqs files its direct notes into NOTES (with_first_note)", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Outer req",
      "    - Direct note of the outer row",
      "    - [ ] Child req",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Outer req [created::2026-08-12]",
    "  - [ ] Child req",
    "  - **Notes**",
    "    - Direct note of the outer row",
  ]);
  assert.deepEqual(result.sections, []);
});

test("promotion: a task with no reqs promotes its notes to ## Notes with an empty ## Tasks", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    ["  - Just a note", "  - Another note"],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, []);
  assert.deepEqual(result.sections, [
    { title: "Notes", noteLines: ["- Just a note", "- Another note"] },
  ]);
  const counts = helpers.projectSeedPromotionCounts(result);
  assert.deepEqual(counts, { taskCount: 0, noteCount: 2 });
  assert.equal(
    helpers.getProjectPromotionReceiptText("Ship it", counts.taskCount, counts.noteCount),
    "Promoted “Ship it” · 0 tasks · 2 notes",
  );
  assert.equal(
    helpers.PROJECT_PROMOTION_NO_REQS_NOTICE,
    "No requirements to promote — Ctrl+] marks one",
  );
});

test("promotion: images and Gmail links stay notes, never tasks", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] Handles supported inputs",
      "  - ![](image.png)",
      "  - [Gmail thread](https://mail.google.com/mail/u/0/#inbox/abc123)",
    ],
    "2026-08-12",
  );
  assert.equal(result.lossless, true);
  assert.deepEqual(result.taskLines, [
    "- [ ] #task Handles supported inputs [created::2026-08-12]",
  ]);
  assert.deepEqual(result.sections, [
    {
      title: "Notes",
      noteLines: [
        "- ![](image.png)",
        "- [Gmail thread](https://mail.google.com/mail/u/0/#inbox/abc123)",
      ],
    },
  ]);
  for (const taskLine of result.taskLines) {
    assert.doesNotMatch(taskLine, /!\[\]\(/);
    assert.doesNotMatch(taskLine, /mail\.google\.com/);
  }
});

test("promotion: receipt counts tasks and notes", () => {
  const result = helpers.buildProjectSeedFromChildBullets(
    [
      "  - [ ] First req",
      "  - [ ] Second req",
      "  - A loose note",
    ],
    "2026-08-12",
  );
  const counts = helpers.projectSeedPromotionCounts(result);
  assert.deepEqual(counts, { taskCount: 2, noteCount: 1 });
  assert.equal(
    helpers.getProjectPromotionReceiptText("Ship it", counts.taskCount, counts.noteCount),
    "Promoted “Ship it” · 2 tasks · 1 note",
  );
});

test("promotion: requirement-less seed removes the placeholder for an empty ## Tasks", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION) [created::<date>]",
    "",
    "## Notes",
  ].join("\n");
  const emptied = helpers.removeProjectTasksPlaceholderLine(content);
  assert.equal(emptied.removed, true);
  assert.doesNotMatch(emptied.content, /REPLACE WITH TASK DESCRIPTION/);
  assert.match(emptied.content, /## Tasks/);
});

test("splitProjectPromotionManagedLinks drops mirrors and carries LINKS/MOVED with subtrees", () => {
  const split = helpers.splitProjectPromotionManagedLinks(
    "- [ ] #task Finish the draft ^v1-draft",
    [
      "\t- 🧱 **BLOCKS:** [[#^intro-v1]] • [[other#^prj]]",
      "\t- ⛓️ **DEPENDS ON:** [[done/x#^a]]",
      "\t- 🪢 **LINKED FROM:** [[#^mv]] (💬 mentions)",
      "\t- 🪢 **LINKS:** inspired by [[#^keep]]",
      "\t\t- nested relation note",
      "\t- 🧱 **MOVED:** [[#^old]] → [[other#^new]]",
      "\t- 🧩 **Sub-projects:** [[#^child]]",
      "\t- a leftover note",
    ],
  );
  assert.deepEqual(split.seedChildLines, ["\t- a leftover note"]);
  assert.deepEqual(
    split.carried.map((entry) => entry.kind),
    ["links", "moved"],
  );
  assert.deepEqual(split.carried[0].lines, [
    "\t- 🪢 **LINKS:** inspired by [[#^keep]]",
    "\t\t- nested relation note",
  ]);
  assert.deepEqual(split.carried[1].lines, [
    "\t- 🧱 **MOVED:** [[#^old]] → [[other#^new]]",
  ]);
});

test("rebaseProjectPromotionManagedLinkLines rebases stay-behind targets and keeps promoted children same-note", () => {
  const split = helpers.splitProjectPromotionManagedLinks(
    "- [ ] #task Finish the draft ^v1-draft",
    [
      "\t- 🪢 **LINKS:** inspired by [[#^keep]] • see [[#^child]]",
      "\t- 🧱 **MOVED:** [[#^old]] → [[other#^new]]",
    ],
  );
  const rebased = helpers.rebaseProjectPromotionManagedLinkLines(split.carried, {
    sourcePath: "sase_blog.md",
    destinationPath: "sase_blog_v1_draft.md",
    movedBlockIds: ["child"],
    sourceBlockIds: ["keep", "old", "v1-draft", "child"],
  });
  assert.deepEqual(rebased, [
    "\t- 🪢 **LINKS:** inspired by [[sase_blog#^keep]] • see [[#^child]]",
    "\t- 🧱 **MOVED:** [[sase_blog#^old]] → [[other#^new]]",
  ]);
});

test("buildProjectContentFromTask inserts carried LINKS before managed logs", () => {
  const content = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION)",
  ].join("\n");
  const result = helpers.buildProjectContentFromTask(
    content,
    { description: "Finish the draft", priority: null },
    {
      managedLogLines: ["\t- 🗓️ **SCHEDULE LOG**"],
      managedLinkLines: ["\t- 🪢 **LINKS:** inspired by [[sase_blog#^keep]]"],
    },
  );
  assert.equal(result.seeded, true);
  assert.equal(result.managedLogsInserted, true);
  assert.equal(result.managedLinksInserted, true);
  assert.equal(
    result.content,
    [
      "- [ ] #task #prj Finish the draft #hide ^prj",
      "\t- 🪢 **LINKS:** inspired by [[sase_blog#^keep]]",
      "\t- 🗓️ **SCHEDULE LOG**",
      "",
      "## Tasks",
      "",
    ].join("\n"),
  );
});

test("removeProjectPromotionSourceTask ignores generated-mirror drift and refuses authored edits", () => {
  const snapshot = {
    startLine: 0,
    lines: [
      "- [ ] #task Finish the draft ^v1-draft",
      "\t- 🧱 **BLOCKS:** [[#^intro-v1]]",
      "\t- ⛓️ **DEPENDS ON:** [[done/x#^a]]",
      "\t- 🪢 **LINKED FROM:** [[#^mv]] (💬 mentions)",
      "\t- a leftover note",
    ],
  };
  const droppedMirror = [
    "- [ ] #task Finish the draft ^v1-draft",
    "\t- ⛓️ **DEPENDS ON:** [[done/x#^a]]",
    "\t- a leftover note",
    "",
    "- [ ] #task Keep this ^keep",
  ].join("\n");
  const dropped = helpers.removeProjectPromotionSourceTask(droppedMirror, snapshot);
  assert.equal(dropped.removed, true);
  assert.doesNotMatch(dropped.content, /\^v1-draft/);
  assert.match(dropped.content, /\^keep/);

  const authored = [
    "- [ ] #task Finish the draft ^v1-draft",
    "\t- ⛓️ **DEPENDS ON:** [[done/x#^a]]",
    "\t- a changed note",
  ].join("\n");
  const refused = helpers.removeProjectPromotionSourceTask(authored, snapshot);
  assert.equal(refused.removed, false);
  assert.equal(refused.content, authored);
});

test("promotion: a requirement's note stamp never enters the new task's title", () => {
  const stamp = "*2026-12-13 15:02* — ";
  const signed = "*2026-12-13 15:02 · 🤖 x.y.z* — ";
  const seed = helpers.buildProjectSeedFromChildBullets(
    [
      `\t- [ ] ${stamp}Ping Alice ^ping`,
      `\t\t- ${stamp}Nested note`,
      `\t\t- [ ] ${stamp}Nested req`,
      `\t- [-] ${stamp}Dropped`,
      `\t- [x] ${signed}Met`,
      `\t- [ ] 2026-12-13: Not a stamp`,
      `\t- [ ] #task ${stamp}Own subtask`,
      `\t- [>] ${stamp}Carried`,
      `\t- ${stamp}Loose note`,
    ],
    "2026-12-14",
  );
  assert.equal(seed.lossless, true);
  assert.deepEqual(
    seed.taskLines.filter((line) => line.startsWith("- ")),
    [
      "- [ ] #task Ping Alice [created::2026-12-14] ^ping",
      "- [-] #task Dropped [created::2026-12-14]",
      "- [x] #task Met [created::2026-12-14]",
      "- [ ] #task 2026-12-13: Not a stamp [created::2026-12-14]",
      `- [ ] #task ${stamp}Own subtask [created::2026-12-14]`,
    ],
  );
  assert.ok(seed.taskLines.some((line) => /^\s+- /.test(line) && line.endsWith(`- ${stamp}Nested note`)));
  assert.ok(seed.taskLines.some((line) => line.endsWith(`- [ ] ${stamp}Nested req`)));
  assert.deepEqual(seed.sections, [
    { title: "Notes", noteLines: [`- [>] ${stamp}Carried`, `- ${stamp}Loose note`] },
  ]);
});

test("buildProjectTaskLineFromChildBullet drops a note stamp from the title", () => {
  const stamp = "*2026-12-13 15:02* — ";
  const build = (line) => helpers.buildProjectTaskLineFromChildBullet(
    helpers.parseProjectChildListItem(line, 0),
    "2026-12-14",
  );
  assert.equal(
    build(`\t- [ ] ${stamp}Ping Alice ^ping`),
    "- [ ] #task Ping Alice [created::2026-12-14] ^ping",
  );
  assert.equal(
    build("\t- [-] *2026-12-13 15:02 · 🤖 x.y.z* — Dropped"),
    "- [-] #task Dropped [created::2026-12-14]",
  );
  assert.equal(
    build(`\t- [ ] #task ${stamp}Own title`),
    `- [ ] #task ${stamp}Own title [created::2026-12-14]`,
  );
});
