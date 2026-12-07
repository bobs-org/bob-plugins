const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  helpers,
} = require("./navigation-hotkeys-harness.cjs");

const residenceVectorsPath = path.join(
  __dirname,
  "../plugins/bob-navigation-hotkeys/scripts/fixtures/ref_residence/vectors.json",
);
const residenceVectors = JSON.parse(fs.readFileSync(residenceVectorsPath, "utf8"));

test("task-move residence JavaScript twin matches every shared golden vector", () => {
  assert.equal(residenceVectors.version, 1);
  assert.ok(Array.isArray(residenceVectors.cases) && residenceVectors.cases.length > 0);
  for (const vector of residenceVectors.cases) {
    const result = helpers.applyTaskMoveResidenceText(
      vector.ref_note,
      vector.task_line,
      vector.route,
      vector.old_block_id,
    );
    assert.deepEqual({
      outcome: result.outcome,
      reason: result.reason,
      parent_before: result.parentBefore,
      parent_after: result.parentAfter,
      embed_before: result.embedBefore,
      embed_after: result.embedAfter,
      embed_updated: result.embedUpdated,
      note_after: result.noteAfter,
    }, vector.expected, vector.id + " " + vector.name);
  }
});

test("task-move residence fixture remains byte-identical to bob-cli", (t) => {
  const canonical = path.resolve(
    __dirname,
    "../../../../../tests/fixtures/ref_residence/vectors.json",
  );
  if (!fs.existsSync(canonical)) {
    t.diagnostic("bob-cli fixture is not beside this checkout; local mirrored fixture still runs");
    return;
  }
  assert.ok(
    fs.readFileSync(residenceVectorsPath).equals(fs.readFileSync(canonical)),
    "plugin vectors match bob-cli byte for byte",
  );
});

test("task moves update the reference parent and embed in the shared move plan", () => {
  const source = "- [ ] #task #ref [[ref/papers/paper|Paper]] [created::2026-12-01] ^ref-paper\n";
  const destination = [
    "---",
    'type: "[[area]]"',
    "---",
    "# Sase Blog",
    "",
    "## Tasks",
    "",
  ].join("\n");
  const refNote = [
    "---",
    "title: Paper",
    'parent: "[[bob]]"',
    "---",
    "# Paper",
    "",
    "![[bob#^ref-paper]]",
    "",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(source, 0, 0);
  const plan = helpers.planTaskMoveAcrossFiles({
    sourcePath: "bob.md",
    destinationPath: "sase_blog.md",
    sourceContent: source,
    destinationContent: destination,
    otherContents: new Map([["ref/papers/paper.md", refNote]]),
    targets: discovery.targets,
  });
  assert.equal(plan.valid, true, plan.error);
  assert.equal(plan.refParents.length, 1);
  assert.equal(plan.refParents[0].title, "Paper");
  assert.equal(plan.refParents[0].to, "sase_blog");
  const movedRef = plan.changes.get("ref/papers/paper.md").after;
  assert.ok(movedRef.includes('parent: "[[sase_blog]]"'));
  assert.ok(movedRef.includes("![[sase_blog#^ref-paper]]"));
});

test("task-move picker and naming toast identify a reference follow", () => {
  assert.equal(
    helpers.formatTaskMoveDestinationPickerSubtitle({
      selectedCount: 1,
      visibleCount: 4,
      allCount: 4,
      referenceFollows: true,
    }),
    "1 selected task · 4 destinations · 📖 reference follows",
  );
  assert.equal(
    helpers.formatTaskMoveDestinationPickerSubtitle({
      selectedCount: 1,
      visibleCount: 4,
      allCount: 4,
      referenceFollows: false,
    }),
    "1 selected task · 4 destinations",
  );
  assert.equal(
    helpers.formatTaskMoveReferenceResidenceNotice(
      [{ title: "Paper" }],
      "Sase Blog",
    ),
    " · 📖 Paper now lives under Sase Blog",
  );
});

test("task moves carry the Depends-On line and repath stranded same-note links", () => {
  const source = [
    "- [ ] #task One [dependsOn:: Source__two] ^one",
    "  - ⛓️ **DEPENDS ON:** [[#^two]]",
    "- [ ] #task Two ^two",
  ].join("\n");
  const destination = [
    "---",
    'type: "[[project]]"',
    "status: waiting",
    "---",
    "## Tasks",
    "",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(source, 0, 0);
  const plan = helpers.planTaskMoveAcrossFiles({
    sourcePath: "Source.md",
    destinationPath: "Dest.md",
    sourceContent: source,
    destinationContent: destination,
    targets: discovery.targets,
  });
  assert.equal(plan.valid, true, plan.error);
  const nextDestination = plan.changes.get("Dest.md").after;
  assert.match(
    nextDestination,
    /\[dependsOn:: Source__two\]/,
  );
  assert.match(
    nextDestination,
    /⛓️ \*\*DEPENDS ON:\*\* \[\[Source#\^two\]\]/,
  );
  const nextSource = plan.changes.get("Source.md").after;
  assert.doesNotMatch(nextSource, /#task One/);
  assert.match(nextSource, /- \[ \] #task Two \^two/);
});

test("task moves keep pathless links when the target moves along", () => {
  const source = [
    "- [ ] #task One [dependsOn:: Source__two] ^one",
    "  - ⛓️ **DEPENDS ON:** [[#^two]]",
    "- [ ] #task Two ^two",
  ].join("\n");
  const destination = [
    "---",
    'type: "[[project]]"',
    "status: waiting",
    "---",
    "## Tasks",
    "",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(source, 0, 1);
  const plan = helpers.planTaskMoveAcrossFiles({
    sourcePath: "Source.md",
    destinationPath: "Dest.md",
    sourceContent: source,
    destinationContent: destination,
    targets: discovery.targets,
  });
  assert.equal(plan.valid, true, plan.error);
  const nextDestination = plan.changes.get("Dest.md").after;
  assert.match(
    nextDestination,
    /⛓️ \*\*DEPENDS ON:\*\* \[\[#\^two\]\]/,
  );
  assert.match(nextDestination, /\[dependsOn:: Dest__two\]/);
});

test("counted task moves discover movable tasks without wrapping or examples", () => {
  const lines = [
    "---",
    "example: - [ ] #task YAML",
    "---",
    "- [ ] #task Start ^start",
    "prose",
    "- [x] #task Done ^done",
    "- [ ] #task Lifecycle ^prj",
    "```md",
    "- [ ] #task Fenced ^fake",
    "```",
    "- [?] #task Custom ^custom",
  ];
  const content = lines.join("\n");
  const result = helpers.discoverMovableObsidianTaskTargets(content, 3, 3);
  assert.equal(result.valid, true);
  assert.equal(result.requestedCount, 4);
  assert.equal(result.actualCount, 3);
  assert.equal(result.clamped, true);
  assert.deepEqual(
    result.targets.map((target) => target.line),
    [3, 5, 10],
  );
  assert.match(
    helpers.discoverMovableObsidianTaskTargets(content, 6, 0).error,
    /lifecycle/,
  );
  assert.match(
    helpers.discoverMovableObsidianTaskTargets(content, 4, 0).error,
    /real #task/,
  );
});

test("task move ranges preserve quoted subtrees and collapse overlapping selections", () => {
  const content = [
    "Intro",
    "> - [ ] #task Parent ^parent",
    ">   Explanation",
    ">",
    ">   - [x] #task Child ^child",
    ">     - ![[#^dependency]]",
    "> - [ ] #task Sibling ^sibling",
    "Tail",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(content, 1, 1);
  assert.deepEqual(
    discovery.targets.map((target) => target.line),
    [1, 4],
  );
  const ranges = helpers.buildTaskMoveRanges(content, discovery.targets);
  assert.equal(ranges.valid, true);
  assert.equal(ranges.ranges.length, 1);
  assert.deepEqual(ranges.ranges[0].selectedTargetLines, [1, 4]);
  assert.deepEqual(helpers.rebaseTaskMoveBlock(ranges.ranges[0]), [
    "- [ ] #task Parent ^parent",
    "  Explanation",
    "",
    "  - [x] #task Child ^child",
    "    - ![[#^dependency]]",
  ]);

  const childTarget = { line: 4, rawLine: content.split("\n")[4] };
  const childRange = helpers.buildTaskMoveRanges(content, [childTarget]);
  assert.deepEqual(helpers.rebaseTaskMoveBlock(childRange.ranges[0]), [
    "- [x] #task Child ^child",
    "  - ![[#^dependency]]",
  ]);
});

test("task move removal handles disjoint ranges, blank seams, and CRLF", () => {
  const content = [
    "Before",
    "",
    "- [ ] #task One",
    "  child",
    "",
    "- [/] #task Two",
    "",
    "After",
    "",
  ].join("\r\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(content, 2, 1);
  const ranges = helpers.buildTaskMoveRanges(content, discovery.targets);
  const removed = helpers.removeTaskMoveRanges(content, ranges.ranges);
  assert.equal(removed.valid, true);
  assert.equal(removed.content, "Before\r\n\r\nAfter\r\n");
  assert.equal(removed.nextLine, 2);
});

test("task move destinations include areas and only open projects", () => {
  const conflictPath = "_conflicts/Wip.kellys-mbp-2026-10-23T224729-0400.md";
  const files = [
    { path: "z/Waiting.md", basename: "Waiting" },
    { path: "Source.md", basename: "Source" },
    { path: "a/Area.md", basename: "Area" },
    { path: "b/Wip.md", basename: "Wip" },
    { path: "c/Done.md", basename: "Done" },
    { path: "d/Unknown.md", basename: "Unknown" },
    { path: "_templates/new_project.md", basename: "new_project" },
    { path: conflictPath, basename: "Wip.kellys-mbp-2026-10-23T224729-0400" },
  ];
  const info = new Map([
    ["z/Waiting.md", helpers.getChildNoteInfo({ type: "[[project]]", status: "waiting" })],
    ["Source.md", helpers.getChildNoteInfo({ type: "[[area]]" })],
    ["a/Area.md", helpers.getChildNoteInfo({ type: "[[area]]" })],
    ["b/Wip.md", helpers.getChildNoteInfo({ type: "[[project]]", status: "wip" })],
    ["c/Done.md", helpers.getChildNoteInfo({ type: "[[project]]", status: "done" })],
    ["d/Unknown.md", helpers.getChildNoteInfo({ type: "[[project]]", status: "mystery" })],
    ["_templates/new_project.md", helpers.getChildNoteInfo({ type: "[[area]]" })],
    [conflictPath, helpers.getChildNoteInfo({ type: "[[project]]", status: "wip" })],
  ]);
  const destinations = helpers.collectTaskMoveDestinations(
    files,
    "Source.md",
    (file) => info.get(file.path),
  );
  assert.deepEqual(
    destinations.map((entry) => entry.file.path),
    ["a/Area.md", "b/Wip.md", "z/Waiting.md"],
  );
  assert.equal(
    destinations.some((entry) => entry.file.path === conflictPath),
    false,
  );
  assert.match(
    helpers.getChildNoteSearchText(
      destinations[0].file,
      destinations[0].noteInfo,
    ),
    /area/,
  );
  assert.match(
    helpers.getChildNoteSearchText(
      destinations[2].file,
      destinations[2].noteInfo,
    ),
    /waiting/,
  );
});


function blockedProjectDestination() {
  return [
    "---",
    'type: "[[project]]"',
    "status: wip",
    "---",
    "",
    "- [?] #task #prj Ship it [dependsOn:: job__linkedin] ^prj",
    "  - ⛓️ **DEPENDS ON:** [[job#^linkedin]]",
    "## Tasks",
    "",
  ].join("\n");
}

test("moves into a blocked project leave closed tagged lines alone", () => {
  const source = [
    "- [?] #task Old [fresh:: 2026-10-10] #prj_is_blocked ^old",
    "- [x] #task Done #prj_is_blocked ^done",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(source, 0, 1);
  const plan = helpers.planTaskMoveAcrossFiles({
    sourcePath: "Source.md",
    destinationPath: "Dest.md",
    sourceContent: source,
    destinationContent: blockedProjectDestination(),
    targets: discovery.targets,
    otherContents: new Map([["job.md", "- [x] #task Fix ^linkedin"]]),
  });
  assert.equal(plan.valid, true, plan.error);
  const nextDestination = plan.changes.get("Dest.md").after;
  assert.match(
    nextDestination,
    /- \[x\] #task Done #prj_is_blocked \[id:: Dest__done\] \^done/,
  );
  assert.match(
    nextDestination,
    /- \[\?\] #task Old \[fresh:: 2026-10-10\] \[id:: Dest__old\] #prj_is_blocked \^old/,
  );
});

test("moves into a blocked project promote open prerequisites to the moved lane", () => {
  const source = [
    "- [*] #task Next up [dependsOn:: Pre__one] ^next",
    "  - ⛓️ **DEPENDS ON:** [[Pre#^one]]",
  ].join("\n");
  const discovery = helpers.discoverMovableObsidianTaskTargets(source, 0, 0);
  const plan = helpers.planTaskMoveAcrossFiles({
    sourcePath: "Source.md",
    destinationPath: "Dest.md",
    sourceContent: source,
    destinationContent: blockedProjectDestination(),
    targets: discovery.targets,
    otherContents: new Map([
      ["job.md", "- [x] #task Fix ^linkedin"],
      ["Pre.md", "- [ ] #task Prereq ^one"],
    ]),
  });
  assert.equal(plan.valid, true, plan.error);
  assert.equal(plan.blockedOnDestinationCount, 1);
  assert.equal(plan.promotedOnMoveCount, 1);
  const nextDestination = plan.changes.get("Dest.md").after;
  assert.match(
    nextDestination,
    /- \[\?\] #task Next up \[dependsOn:: [^\n]*\] #prj_is_blocked \^next/,
  );
  assert.equal(plan.changes.get("Pre.md").after, "- [*] #task Prereq ^one");
});
