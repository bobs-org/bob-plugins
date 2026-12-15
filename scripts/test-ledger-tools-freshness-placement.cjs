const assert = require("node:assert/strict");
const test = require("node:test");
const {
  freshnessSetRefreshLine,
  freshnessStampLine,
  freshnessKeepLine,
  freshnessTaskStatus,
  readFreshness,
  LedgerToolsPlugin,
  D,
  helpers,
} = require("./ledger-tools-harness.cjs");
const { freshnessTasksSuffixStart } = helpers;
// docs/freshness.md §9: input line, expected line, `changed`.
const PLACEMENT_VECTORS = [
  ["P1", "- [ ] #task Buy milk", "- [ ] #task Buy milk [fresh:: 2026-10-08]", true],
  [
    "P2",
    "- [ ] #task Buy milk [created::2026-09-29]",
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]",
    true,
  ],
  [
    "P3",
    "- [ ] #task Pick up Abby ^pickup",
    "- [ ] #task Pick up Abby [fresh:: 2026-10-08] ^pickup",
    true,
  ],
  [
    "P4",
    "- [ ] #task Plan trip [created::2026-08-26] #hide [priority:: high] ^trip",
    "- [ ] #task Plan trip [fresh:: 2026-10-08] [created::2026-08-26] #hide [priority:: high] ^trip",
    true,
  ],
  [
    "P5",
    "- [ ] #task Read X [[#^h-8bac|🔖]] [h:: e629] [created::2026-08-28]",
    "- [ ] #task Read X [[#^h-8bac|🔖]] [h:: e629] [fresh:: 2026-10-08] [created::2026-08-28]",
    true,
  ],
  [
    "P6",
    "- [ ] #task Rahway  [created:: 2026-07-15]  [scheduled:: 2026-08-10] ^rahway",
    "- [ ] #task Rahway [fresh:: 2026-10-08] [created:: 2026-07-15]  [scheduled:: 2026-08-10] ^rahway",
    true,
  ],
  [
    "P7",
    "- [ ] #task Buy milk [fresh:: 2026-10-01] [created::2026-09-29]",
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]",
    true,
  ],
  [
    "P8",
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]",
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]",
    false,
  ],
  [
    "P9",
    "- [ ] #task Buy milk [created::2026-09-29] [fresh:: 2026-10-01]",
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]",
    true,
  ],
  [
    "P10",
    "- [ ] #task A [fresh:: 2026-09-01] B [fresh:: 2026-09-20] [created::2026-09-01]",
    "- [ ] #task A B [fresh:: 2026-10-08] [created::2026-09-01]",
    true,
  ],
  [
    "P11",
    "- [ ] #task Rename queue input [refresh:: 14] [created::2026-09-10] [priority:: low]",
    "- [ ] #task Rename queue input [fresh:: 2026-10-08] [refresh:: 14] [created::2026-09-10] [priority:: low]",
    true,
  ],
  [
    "P14a",
    "- [ ] #task #hide ^x",
    "- [ ] #task [fresh:: 2026-10-08] #hide ^x",
    true,
  ],
  [
    "P14b",
    "- [ ] #task #prj Ship it #hide ^prj",
    "- [ ] #task #prj Ship it [fresh:: 2026-10-08] #hide ^prj",
    true,
  ],
  [
    "P15",
    "- [ ] #task Call mom (created:: 2026-09-01)",
    "- [ ] #task Call mom [fresh:: 2026-10-08] (created:: 2026-09-01)",
    true,
  ],
  [
    "P16",
    "\t- [?] #task Deferred [created::2026-09-01] [scheduled:: 2026-10-20]",
    "\t- [?] #task Deferred [fresh:: 2026-10-08] [created::2026-09-01] [scheduled:: 2026-10-20]",
    true,
  ],
  [
    "P18",
    "> - [ ] #task Quoted [created::2026-09-01]",
    "> - [ ] #task Quoted [fresh:: 2026-10-08] [created::2026-09-01]",
    true,
  ],
];

test("freshness helpers and API wrappers refuse checkbox rows without #task", () => {
  const line = "- [ ] Pack charger [fresh:: 2026-10-01]";
  assert.equal(freshnessTaskStatus(line), " ", "checkbox-shape consumers retain checklist support");
  assert.equal(freshnessStampLine(line, D).refused, "not_task");
  assert.equal(freshnessSetRefreshLine(line, 30, D).refused, "not_task");
  assert.equal(freshnessKeepLine(line, D, { counted: true }).refused, "not_task");
  const plugin = new LedgerToolsPlugin({}, {});
  assert.equal(plugin.apiFreshnessStampLine(line, D), line);
  assert.equal(plugin.apiFreshnessSetRefreshLine(line, 30, D), line);
  assert.equal(plugin.apiFreshnessKeepLine(line, D, { counted: true }), line);
  assert.equal(plugin.apiFreshnessMarkUnblockedLine(line, { today: D }), line);
});

test("placement vectors P1-P11, P14-P16, P18 stamp canonically", () => {
  for (const [id, input, expected, changed] of PLACEMENT_VECTORS) {
    const stamped = freshnessStampLine(input, D);
    assert.equal(stamped.line, expected, `${id}: stamped line`);
    assert.equal(stamped.changed, changed, `${id}: changed`);
    assert.equal(stamped.refused, null, `${id}: not refused`);
  }
});

// docs/freshness.md §9 P21-P26: the `closed_at` / `created_at` minute
// companions (docs/task-instants.md) sit between the freshness group and
// the Tasks suffix; freshness never repairs a misplaced one.
const COMPANION_VECTORS = [
  [
    "P21",
    "- [ ] #task Call the dentist [created_at:: 2026-10-08T09:30] [created::2026-10-08] ^dentist",
    "- [ ] #task Call the dentist [fresh:: 2026-10-08] [created_at:: 2026-10-08T09:30] [created::2026-10-08] ^dentist",
  ],
  [
    "P22",
    "- [ ] #task Call [created_at:: 2026-10-01T09:30] [fresh:: 2026-10-02] [created::2026-10-01]",
    "- [ ] #task Call [fresh:: 2026-10-08] [created_at:: 2026-10-01T09:30] [created::2026-10-01]",
  ],
  [
    "P23",
    "- [ ] #task Rename [fresh:: 2026-10-01] [refresh:: 14] [created_at:: 2026-09-10T08:00] [created::2026-09-10] [priority:: low]",
    "- [ ] #task Rename [fresh:: 2026-10-08] [refresh:: 14] [created_at:: 2026-09-10T08:00] [created::2026-09-10] [priority:: low]",
  ],
  [
    "P24",
    "- [ ] #task A [closed_at:: 2026-10-05T10:00] [created_at:: 2026-10-01T09:30] [created::2026-10-01]",
    "- [ ] #task A [fresh:: 2026-10-08] [closed_at:: 2026-10-05T10:00] [created_at:: 2026-10-01T09:30] [created::2026-10-01]",
  ],
  [
    "P25",
    "- [ ] #task A [created::2026-10-01] [created_at:: 2026-10-01T09:30]",
    "- [ ] #task A [fresh:: 2026-10-08] [created::2026-10-01] [created_at:: 2026-10-01T09:30]",
  ],
  [
    "P26",
    "- [ ] #task Ask [created_at:: 2026-10-01T09:30] about it [created::2026-10-01]",
    "- [ ] #task Ask [created_at:: 2026-10-01T09:30] about it [fresh:: 2026-10-08] [created::2026-10-01]",
  ],
];

test("placement vectors P21-P26 keep the minute companions left of the suffix", () => {
  for (const [id, input, expected] of COMPANION_VECTORS) {
    const stamped = freshnessStampLine(input, D);
    assert.equal(stamped.line, expected, `${id}: stamped line`);
    assert.equal(stamped.changed, true, `${id}: changed`);
    assert.equal(stamped.refused, null, `${id}: not refused`);
    const again = freshnessStampLine(stamped.line, D);
    assert.equal(again.line, stamped.line, `${id}: restamp`);
    assert.equal(again.changed, false, `${id}: restamp is a no-op`);
  }
});

test("P21 companions never join the Tasks suffix", () => {
  const line =
    "- [ ] #task Call [created_at:: 2026-10-08T09:30] [created::2026-10-08] ^dentist";
  assert.equal(line.slice(freshnessTasksSuffixStart(line)), "[created::2026-10-08] ^dentist");
  const inside =
    "- [ ] #task A [created::2026-10-01] [created_at:: 2026-10-01T09:30] [completion:: 2026-10-02]";
  assert.equal(
    inside.slice(freshnessTasksSuffixStart(inside)),
    "[created::2026-10-01] [created_at:: 2026-10-01T09:30] [completion:: 2026-10-02]",
  );
});

test("P24 keep and set-refresh put the freshness group before the companions", () => {
  const kept = freshnessKeepLine(
    "- [ ] #task A [fresh:: 2026-10-01] [keeps:: 3] [closed_at:: 2026-10-05T10:00] [created_at:: 2026-10-01T09:30] [created::2026-10-01]",
    D,
    { counted: false },
  );
  assert.equal(
    kept.line,
    "- [ ] #task A [fresh:: 2026-10-08] [keeps:: 3] [closed_at:: 2026-10-05T10:00] [created_at:: 2026-10-01T09:30] [created::2026-10-01]",
  );
  const refreshed = freshnessSetRefreshLine(
    "- [ ] #task A [created_at:: 2026-10-01T09:30] [created::2026-10-01] ^a",
    30,
    D,
  );
  assert.equal(
    refreshed.line,
    "- [ ] #task A [fresh:: 2026-10-08] [refresh:: 30] [created_at:: 2026-10-01T09:30] [created::2026-10-01] ^a",
  );
});

test("P12 set and clear refresh stamps alongside", () => {
  const p2 = "- [ ] #task Buy milk [fresh:: 2026-10-08] [created::2026-09-29]";
  const set = freshnessSetRefreshLine(
    "- [ ] #task Buy milk [created::2026-09-29]",
    30,
    D,
  );
  assert.equal(
    set.line,
    "- [ ] #task Buy milk [fresh:: 2026-10-08] [refresh:: 30] [created::2026-09-29]",
  );
  assert.equal(set.changed, true);
  const cleared = freshnessSetRefreshLine(p2.replace("[fresh:: 2026-10-08] ", "[fresh:: 2026-10-08] [refresh:: 30] "), null, D);
  assert.equal(cleared.line, p2);
});

test("P13 recurring and P17 done tasks are refused unchanged", () => {
  const recurring =
    "- [ ] #task Water plants [repeat:: every week] [created::2026-09-01]";
  const refusedRecurring = freshnessStampLine(recurring, D);
  assert.equal(refusedRecurring.line, recurring);
  assert.equal(refusedRecurring.changed, false);
  assert.equal(refusedRecurring.refused, "recurring");

  const done = "- [x] #task Old [completion:: 2026-10-01]";
  const refusedClosed = freshnessStampLine(done, D);
  assert.equal(refusedClosed.line, done);
  assert.equal(refusedClosed.changed, false);
  assert.equal(refusedClosed.refused, "closed");

  const plain = "just a bullet, not a task";
  assert.equal(freshnessStampLine(plain, D).refused, "not_task");
});

test("Pomodoro ledger rows are refused byte-for-byte by every fresh writer", () => {
  const rows = [
    "- [ ] (**0920-0950** [t:: 30m]) — FOCUS",
    "- [x] (**0920-0950** [t:: 30m]) — FOCUS [fresh:: 2026-10-01]",
    "- [ ] () — PLANNED",
    "- [ ] (09:20 - 09:50) — FOCUS",
    "- [ ] (0920 - 0950) [fresh:: 2026-10-01] [refresh:: 14] [keeps:: 2]",
    "\t- [ ] (**0920-0950**) — INDENTED",
    "> - [ ] (**09:20-09:50**) — QUOTED",
  ];

  for (const line of rows) {
    const outcomes = [
      freshnessStampLine(line, D),
      freshnessSetRefreshLine(line, 30, D),
      freshnessSetRefreshLine(line, null, D),
      freshnessKeepLine(line, D, { counted: true }),
      freshnessKeepLine(line, D, { counted: false }),
    ];
    for (const result of outcomes) {
      assert.equal(result.line, line, `ledger row must stay byte-exact: ${line}`);
      assert.equal(result.changed, false, `ledger row must not change: ${line}`);
      assert.equal(result.refused, "not_task", line);
    }
  }
});

test("a time range later in task prose remains eligible for freshness", () => {
  const line = "- [ ] #task Review 09:20-09:50 before lunch";
  const stamped = freshnessStampLine(line, D);
  assert.equal(
    stamped.line,
    "- [ ] #task Review 09:20-09:50 before lunch [fresh:: 2026-10-08]",
  );
  assert.equal(stamped.refused, null);
});

test("U1-U2 stamp vectors clear unblocked while preserving keeps in seed mode", () => {
  const u1 = freshnessStampLine(
    "- [ ] #task Recovered [fresh:: 2026-10-01] [unblocked:: 2026-10-07] [created:: 2026-09-01]",
    D,
  );
  assert.equal(
    u1.line,
    "- [ ] #task Recovered [fresh:: 2026-10-08] [created:: 2026-09-01]",
  );
  assert.equal(u1.changed, true);

  const u2 = freshnessKeepLine(
    "- [ ] #task Recovered [fresh:: 2026-10-01] [keeps:: 2] [unblocked:: 2026-10-07] [created:: 2026-09-01]",
    D,
    { counted: false },
  );
  assert.equal(
    u2.line,
    "- [ ] #task Recovered [fresh:: 2026-10-08] [keeps:: 2] [created:: 2026-09-01]",
  );
  assert.equal(u2.changed, true);
});

test("reader reports misplaced and duplicate fields", () => {
  const misplaced = readFreshness(
    "- [ ] #task Buy milk [created::2026-09-29] [fresh:: 2026-10-01]",
    D,
  );
  assert.ok(misplaced.lints.includes("fresh_misplaced"), "P9 lint");
  assert.equal(misplaced.fresh, "2026-10-01");

  const duplicates = readFreshness(
    "- [ ] #task A [fresh:: 2026-09-01] B [fresh:: 2026-09-20] [created::2026-09-01]",
    D,
  );
  assert.ok(duplicates.lints.includes("fresh_duplicate"), "P10 lint");
  assert.equal(duplicates.fresh, "2026-09-20");

  const misplacedUnblocked = readFreshness(
    "- [ ] #task Recovered [fresh:: 2026-10-01] [created:: 2026-09-01] ^recovered [unblocked:: 2026-10-07]",
    D,
  );
  assert.ok(misplacedUnblocked.lints.includes("fresh_misplaced"));
  assert.equal(misplacedUnblocked.unblocked, "2026-10-07");
});

