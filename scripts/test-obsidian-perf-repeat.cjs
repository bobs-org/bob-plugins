"use strict";

const test = require("node:test");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const repeat = require("./run-obsidian-perf-repeat.cjs");

function makeScenario(id) {
  return {
    id,
    enablement: {
      enabledPluginIds: id === "without-metadata-menu-and-copy-chips" ? ["ledger-tools"] : ["ledger-tools", "metadata-menu"],
      loadedPluginIds: id === "without-metadata-menu-and-copy-chips" ? ["ledger-tools"] : ["ledger-tools", "metadata-menu"],
      absentByDesignIds: ["metadata-menu", "bob-copy-chips"],
    },
    operations: { supported: ["open_today"] },
    measurements: {
      firstUsePhase: "first-use",
      firstUseMs: { open_today: 18 },
      steadyState: { open_today: { samplesMs: Array(10).fill(12), summary: { count: 10, minMs: 11, medianMs: 12, p95Ms: 14 } } },
    },
    startup: { coldProcessLaunchMs: 600, rendererReloadToPluginsReadyMs: 250, idleCpuAttribution: [{ selfTimeMs: 2 }], metadataIndexWaitMs: 98000 },
    longTasks: { overall: { count: 1, totalMs: 60, maxMs: 60 }, byWindow: { [`${id}:open_today:steady-state:1`]: { count: 1, totalMs: 12, maxMs: 12 } } },
    cpuAttributionByWindow: [{ operation: `${id}:open_today:steady-state:1`, phase: "steady-state", selfTime: [{ bucket: "plugin:ledger-tools", selfTimeMs: 4 }, { bucket: "unknown", selfTimeMs: 1 }] }],
  };
}

function makeReport() {
  return {
    schemaVersion: 1,
    input: {
      effectiveDay: "2026-12-01",
      fingerprint: "input-sha",
      sourceConfigurationFingerprint: "source-config-sha",
      configurationFingerprint: "config-sha",
      profileFixtureFingerprint: "fixture-sha",
      dataviewPillsEnabled: true,
    },
    provenance: {
      nodeVersion: "v20.19.2",
      obsidianVersion: "1.9.14",
      bobVersion: "1.0.0",
      bobExecutableSha256: "bob-sha",
      pluginSourceSha: "source-sha",
      pluginSourceDirty: true,
      toolSourceSha256: "tool-sha",
      managedBuildHashes: { "ledger-tools": { main: "build-sha" } },
    },
    configuration: { measurementRuns: 10, warmups: 3, idleWindowMs: 70_000 },
    scenarios: [
      makeScenario("all-enabled"),
      makeScenario("without-metadata-menu-and-copy-chips"),
      makeScenario("third-party-only"),
    ],
    privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
  };
}

function makeBackgroundReport(runNumber) {
  const report = makeReport();
  const scenario = makeScenario("all-enabled");
  report.profileMode = "background-only";
  report.gestureCoverage = { requested: false, status: "not-requested" };
  report.configuration.measurementRuns = null;
  report.configuration.warmups = null;
  report.input.sourceUnchanged = true;
  report.input.sourceChangedDuringProfile = false;
  scenario.operations = { requested: false, status: "not-requested", supported: [], unsupported: [], samplesPerOperation: null, warmupsPerOperation: null };
  scenario.measurements = { status: "not-requested", steadyState: {} };
  scenario.enablement.enabledPluginCount = 19;
  scenario.enablement.expectedPluginCount = 19;
  scenario.enablement.loadedPluginCount = 19;
  scenario.startup = {
    coldProcessLaunchMs: 100 + runNumber,
    rendererReloadToPluginsReadyMs: 200 + runNumber,
    idleWindowRequestedMs: 70_000,
    idleWindowActualMs: 70_010 + runNumber,
    indexMilestones: {
      metadataCacheCleanMs: runNumber * 1000,
      dataviewIndexReadyMs: runNumber === 1 ? null : runNumber * 2000,
      tasksWarmMs: runNumber * 3000,
    },
    indexReadiness: {
      signals: {
        metadataCache: { availability: "available", status: "ready-before-window", required: true, readyInWindowMs: null, readyBeforeWindow: true, observedReadyAfterWindow: false, reason: null },
        dataviewIndex: { availability: "available", status: "ready-before-window", required: true, readyInWindowMs: null, readyBeforeWindow: true, observedReadyAfterWindow: false, reason: null },
        tasks: { availability: "available", status: "ready-before-window", required: false, readyInWindowMs: null, readyBeforeWindow: true, observedReadyAfterWindow: false, reason: null },
        windowObserved: true,
      },
      completeIndexEligible: true,
      settleMs: 65_000,
      settleRequirementMs: 10_000,
      requiredSignals: ["metadataCache", "dataviewIndex"],
      reasons: [],
    },
    startupCpuAttribution: [{ selfTimeMs: 10 + runNumber }],
    censusReloadCpuAttribution: [{ selfTimeMs: 20 + runNumber }],
    idleCpuAttribution: [{ selfTimeMs: 30 + runNumber }],
  };
  scenario.longTasks = { supported: true, overall: { count: runNumber, totalMs: runNumber * 12, maxMs: runNumber * 4 } };
  scenario.instrumentation = { incomplete: ["viewPluginFactory"] };
  report.scenarios = [scenario];
  return report;
}

test("repeat CLI requires explicit vault, Bob, Obsidian, and output directory", () => {
  assert.throws(() => repeat.parseArgs([]), /--bob-binary is required/);
  const args = repeat.parseArgs(["-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out", "-f", "2026-12-01"]);
  assert.equal(args.fixtureDate, "2026-12-01");
  assert.throws(() => repeat.parseArgs(["-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out", "--fixture-date", "2026-02-30"]), /real date/);
});

test("background repeat CLI selects five focused samples and a full idle minute", () => {
  const args = repeat.parseArgs(["-g", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out", "-f", "2026-12-01"]);
  assert.equal(args.backgroundOnly, true);
  assert.equal(args.fixtureDate, "2026-12-01");
  assert.equal(repeat.BACKGROUND_RUNS, 5);
  assert.equal(repeat.BACKGROUND_IDLE_MS, 70000);
  const longer = repeat.parseArgs(["-g", "-i", "120000", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]);
  assert.equal(longer.idleMs, 120000);
  const extended = repeat.parseArgs(["-g", "-i", "300000", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]);
  assert.equal(extended.idleMs, 300000);
  assert.throws(() => repeat.parseArgs(["-i", "120000", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]), /requires --background-only/u);
  assert.throws(() => repeat.parseArgs(["-g", "-i", "300001", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]), /no greater than 300000/u);
  assert.ok(repeat.IDENTITY_FIELDS.includes("configuration.idleWindowMs"));
  assert.ok(repeat.BACKGROUND_COMPARISON_FIELDS.includes("configuration.idleWindowMs"));
  assert.match(repeat.HELP, /five focused samples/u);
  assert.match(repeat.HELP, /--background-only/u);
  const compared = repeat.parseArgs(["-g", "-p", "/baseline", "-c", "/final", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]);
  assert.equal(compared.pluginRoot, "/baseline");
  assert.equal(compared.comparePluginRoot, "/final");
  const gestureCompare = repeat.parseArgs(["-c", "/final", "-p", "/baseline", "-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"]);
  assert.equal(gestureCompare.backgroundOnly, false);
  assert.equal(gestureCompare.pluginRoot, "/baseline");
  assert.equal(gestureCompare.comparePluginRoot, "/final");
  assert.match(repeat.HELP, /one full three-scenario matrix per checkout/u);
  assert.deepEqual(repeat.publishedReportNames(false, true), [
    "obsidian-perf-matrix-baseline.json", "obsidian-perf-matrix-baseline.md",
    "obsidian-perf-matrix-final.json", "obsidian-perf-matrix-final.md",
    "obsidian-perf-matrix-comparison.json", "obsidian-perf-matrix-comparison.md",
  ]);
  const optionNames = [...repeat.HELP.matchAll(/^  -[a-z], --([a-z-]+)/gmu)].map((match) => match[1]);
  assert.deepEqual(optionNames, optionNames.slice().sort());
});

test("repeat identity requires matching source, config, executable, tool, and managed build hashes", () => {
  const first = makeReport();
  const second = makeReport();
  const identity = repeat.assertComparableReports(first, second);
  assert.equal(identity["input.fingerprint"], "input-sha");
  assert.equal(Object.hasOwn(identity, "configuration.idleWindowMs"), false, "background window identity does not change gesture matrices");
  second.provenance.bobExecutableSha256 = "different-bob";
  assert.throws(() => repeat.assertComparableReports(first, second), /bobExecutableSha256/);
});

test("repeat matrices reject incomplete sample coverage and missing privacy assertions", () => {
  const first = makeReport();
  const second = makeReport();
  first.scenarios[0].measurements.steadyState.open_today.samplesMs.pop();
  first.scenarios[0].measurements.steadyState.open_today.summary.count = 9;
  assert.throws(() => repeat.assertComparableReports(first, second), /incomplete samples/);
  const third = makeReport();
  third.privacy.noteTextIncluded = true;
  assert.throws(() => repeat.assertComparableReports(makeReport(), third), /privacy checks/);
});

test("stable-load gate requires consecutive under-limit checks", async () => {
  const readings = [6, 4.9, 4.5, 3.2];
  const result = await repeat.waitForStableLoad({ readLoad: () => readings.shift(), sleep: async () => {}, intervalMs: 0, requiredChecks: 3, maxWaitMs: 500 });
  assert.equal(result.checks, 3);
  await assert.rejects(() => repeat.waitForStableLoad({ readLoad: () => 6, sleep: async () => {}, intervalMs: 1, requiredChecks: 3, maxWaitMs: 0 }), /did not remain/);
});

test("background aggregate records medians, maximum p95, raw samples, identity, and privacy", () => {
  const reports = Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1));
  const frozenInput = { sha256: "frozen-sha", fileCount: 4, bytes: 1000 };
  reports[0].provenance.host = "athena";
  const aggregate = repeat.aggregateBackgroundReports(reports, frozenInput);
  assert.equal(aggregate.sampleCount, 5);
  assert.equal(aggregate.sharedIdentity["provenance.toolSourceSha256"], "tool-sha");
  assert.deepEqual(aggregate.frozenInput, frozenInput);
  assert.deepEqual(aggregate.measurements.coldStartupMs.rawSamples, [101, 102, 103, 104, 105]);
  assert.equal(aggregate.measurements.coldStartupMs.median, 103);
  assert.equal(aggregate.measurements.coldStartupMs.p95, 105);
  assert.match(aggregate.measurements.coldStartupMs.p95Definition, /maximum/u);
  assert.deepEqual(aggregate.measurements.idleCpuSelfTimeMs.rawSamples, [31, 32, 33, 34, 35]);
  assert.deepEqual(aggregate.measurements.longTaskCount.rawSamples, [1, 2, 3, 4, 5]);
  assert.equal(aggregate.indexMilestones.metadataCacheCleanMs.median, 3000);
  assert.equal(aggregate.indexMilestones.metadataCacheCleanMs.p95, 5000);
  assert.equal(aggregate.indexMilestones.metadataCacheCleanMs.insideWindowSampleCount, 5);
  assert.equal(aggregate.indexMilestones.dataviewIndexReadyMs.insideWindowSampleCount, 4);
  assert.deepEqual(aggregate.indexMilestones.dataviewIndexReadyMs.rawSamples, [null, 4000, 6000, 8000, 10000]);
  assert.equal(aggregate.measurements.idleCpuMsPerActualSecond.sampleCount, 5);
  assert.equal(Object.values(aggregate.privacy).every((value) => value === false), true);
  const markdown = repeat.backgroundMarkdown(aggregate);
  assert.match(markdown, /P95 uses nearest rank; with five samples it is the maximum/u);
  assert.match(markdown, /Gesture measurements were not requested/u);
  assert.match(markdown, /101, 102, 103, 104, 105/u);
  assert.match(markdown, /main\.js SHA-256/u);
  assert.match(markdown, /Index milestones \(milliseconds from idle-window start\)/u);
  assert.match(markdown, /\| metadataCacheCleanMs \| 3000 \| 5000 \| 5 \| 1000, 2000, 3000, 4000, 5000 \|/u);
  assert.doesNotThrow(() => repeat.assertNoPrivateData(JSON.stringify(aggregate) + markdown, ["/private/vault", "SENTINEL_PRIVATE_NOTE_TEXT"]));
});

test("matched background comparison shares frozen input and reports median change", () => {
  const baselineReports = Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1));
  const finalReports = Array.from({ length: 5 }, (_, index) => {
    const report = makeBackgroundReport(index + 1);
    report.provenance.pluginSourceSha = "final-sha";
    report.scenarios[0].startup.coldProcessLaunchMs = 50 + index;
    return report;
  });
  const frozenInput = { sha256: "frozen-sha", fileCount: 4, bytes: 1000 };
  const baseline = repeat.aggregateBackgroundReports(baselineReports, frozenInput);
  const final = repeat.aggregateBackgroundReports(finalReports, frozenInput);
  const comparison = repeat.backgroundComparisonReport(baseline, final);
  assert.equal(comparison.baselinePluginSha, "source-sha");
  assert.equal(comparison.finalPluginSha, "final-sha");
  assert.equal(comparison.measurements.coldStartupMs.medianDeltaPercent, -49.51);
  assert.equal(comparison.indexMilestones.baseline.metadataCacheCleanMs.median, 3000);
  assert.equal(comparison.indexMilestones.final.metadataCacheCleanMs.p95, 5000);
  assert.equal(comparison.operationBudgets.oneSharedMinuteTimer, true);
  const markdown = repeat.backgroundComparisonMarkdown(comparison);
  assert.match(markdown, /Plugin background matched comparison/u);
  assert.match(markdown, /Deterministic operation budgets/u);
  assert.match(markdown, /source-sha/u);
  assert.match(markdown, /Baseline samples inside window/u);
  assert.equal(repeat.pluginSelfTime([{ bucket: "plugin:bob-ledger-tools", selfTimeMs: 4 }, { bucket: "unknown", selfTimeMs: 1 }], "bob-ledger-tools"), 4);
});

test("background comparison rejects incomplete, mismatched, or gesture-bearing samples", () => {
  const reports = Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1));
  assert.throws(() => repeat.assertComparableBackgroundReports(reports.slice(0, 4)), /exactly 5 samples/u);
  const mismatch = reports.map((report) => structuredClone(report));
  mismatch[2].provenance.toolSourceSha256 = "different-tool";
  assert.throws(() => repeat.assertComparableBackgroundReports(mismatch), /do not share provenance/u);
  const gestures = reports.map((report) => structuredClone(report));
  gestures[0].scenarios[0].operations.status = "completed";
  assert.throws(() => repeat.assertComparableBackgroundReports(gestures), /contains gesture coverage/u);
  const control = repeat.aggregateBackgroundReports(reports, {});
  const longer = reports.map((report) => {
    const copy = structuredClone(report);
    copy.configuration.idleWindowMs = 120_000;
    copy.scenarios[0].startup.idleWindowRequestedMs = 120_000;
    return copy;
  });
  const longerAggregate = repeat.aggregateBackgroundReports(longer, {});
  assert.throws(() => repeat.backgroundComparisonReport(control, longerAggregate), /configuration\.idleWindowMs/u);
});

test("burst scorer rejects missing readiness, short settling, and plugin-count drift", () => {
  const makeTrace = (count, maxMs, active) => ({
    status: active ? "active" : "unavailable", reason: active ? null : "coordinator-missing",
    minimumRunMs: 50, droppedRuns: 0, coordinatorReplaced: false,
    idle: {
      longTasks: { count, maxMs },
      laneAttributed: { count: active ? 0 : null, byLane: {} },
      unattributed: { count: active ? 0 : null, byLane: {} },
      laneRunCount: active ? 1 : null, lanes: {}, buckets: {}, indexPhases: {},
    },
    profileClock: { aligned: true },
  });
  const baselineReports = Array.from({ length: 5 }, (_, index) => {
    const report = makeBackgroundReport(index + 1);
    report.configuration.laneTrace = true;
    report.scenarios[0].laneTrace = makeTrace(12 + index, 120 + index, false);
    report.scenarios[0].startup.idleCpuAttribution = [{ bucket: "plugin:bob-ledger-tools", selfTimeMs: 1000 + index }];
    return report;
  });
  const finalReports = Array.from({ length: 5 }, (_, index) => {
    const report = makeBackgroundReport(index + 1);
    report.provenance.pluginSourceSha = "candidate-sha";
    report.configuration.laneTrace = true;
    report.scenarios[0].laneTrace = makeTrace(10 + index, 100 + index, true);
    report.scenarios[0].startup.idleCpuAttribution = [{ bucket: "plugin:bob-ledger-tools", selfTimeMs: 600 + index }];
    return report;
  });
  const baseline = repeat.aggregateBackgroundReports(baselineReports, {});
  const final = repeat.aggregateBackgroundReports(finalReports, {});
  assert.equal(repeat.scoreBurstAcceptance(baseline, final).status, "passed");

  const unknown = structuredClone(final);
  unknown.samples[2].completeIndexEligible = false;
  unknown.samples[2].indexReadiness.reasons = ["dataviewIndex-not-proven-ready"];
  assert.equal(repeat.scoreBurstAcceptance(baseline, unknown).status, "rejected");

  const unsettled = structuredClone(final);
  unsettled.samples[1].settleMs = 9_999;
  assert.equal(repeat.scoreBurstAcceptance(baseline, unsettled).status, "rejected");

  const missingPlugin = structuredClone(final);
  missingPlugin.samples[4].loadedPluginCount = 18;
  assert.equal(repeat.scoreBurstAcceptance(baseline, missingPlugin).status, "rejected");
});

test("repeat cleanup reaps child processes and removes its marked private root", async (t) => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  assert.equal(await repeat.stopChild(child), null);
  assert.ok(child.exitCode !== null || child.signalCode !== null);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bob-obsidian-perf-repeat-"));
  fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-repeat-owned"), "1\n", { mode: 0o600 });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.equal(repeat.cleanupPrivateRoot(root), null);
  assert.equal(fs.existsSync(root), false);
});

test("comparison summary records median changes and sanitized scans reject private markers", () => {
  const first = makeReport();
  const second = makeReport();
  second.scenarios[0].measurements.steadyState.open_today.summary.medianMs = 15;
  const rows = repeat.comparisonSummary(first, second);
  assert.equal(rows[0].medianDeltaPercent, 25);
  const markdown = repeat.comparisonMarkdown(repeat.identityFor(first), rows, [{ runLabel: "Run 1", report: first }, { runLabel: "Run 2", report: second }]);
  assert.match(markdown, /Actual ablation/u);
  assert.match(markdown, /metadata-menu/u);
  assert.match(markdown, /unknown 20\.0%/u);
  assert.doesNotThrow(() => repeat.assertNoPrivateData("safe summary", ["/private/vault"]));
  assert.throws(() => repeat.assertNoPrivateData("contains /private/vault", ["/private/vault"]), /private path/);
});

test("matched gesture comparison allows plugin SHA drift and reports first use, Long Tasks, and index wait", () => {
  const baseline = makeReport();
  const final = makeReport();
  final.provenance.pluginSourceSha = "final-sha";
  final.provenance.managedBuildHashes = { "ledger-tools": { main: "final-build-sha" } };
  final.scenarios[0].measurements.firstUseMs.open_today = 24;
  final.scenarios[0].measurements.steadyState.open_today.summary.medianMs = 15;
  final.scenarios[0].measurements.steadyState.open_today.summary.p95Ms = 18;
  final.scenarios[0].startup.metadataIndexWaitMs = 88000;
  final.scenarios[0].enablement.enabledPluginIds = ["ledger-tools", "metadata-menu", "bob-chips"];
  final.scenarios[0].enablement.loadedPluginIds = ["ledger-tools", "metadata-menu", "bob-chips"];
  const comparison = repeat.matrixComparisonReport(baseline, final);
  assert.equal(comparison.baselinePluginSha, "source-sha");
  assert.equal(comparison.finalPluginSha, "final-sha");
  assert.equal(comparison.scenarios[0].operations[0].firstUseMs.deltaPercent, 33.33);
  assert.equal(comparison.scenarios[0].operations[0].medianMs.deltaPercent, 25);
  assert.equal(comparison.scenarios[0].operations[0].p95Ms.deltaPercent, 28.57);
  assert.equal(comparison.scenarios[0].operations[0].longTasks.baseline.count, 1);
  assert.equal(comparison.scenarios[0].operations[0].cpu.baseline.unknownFraction, 0.2);
  assert.equal(comparison.scenarios[0].metadataIndexWaitMs.baseline, 98000);
  assert.equal(comparison.scenarios[0].metadataIndexWaitMs.final, 88000);
  assert.deepEqual(comparison.pluginSetDifference[0].enabled.added, ["bob-chips"]);
  const markdown = repeat.matrixComparisonMarkdown(comparison);
  assert.match(markdown, /matched gesture comparison/u);
  assert.match(markdown, /First use baseline/u);
  assert.match(markdown, /metadataIndexWaitMs/u);
  assert.match(markdown, /never infers a speedup from the ablation/u);
  assert.match(markdown, /bob-chips/u);
  assert.match(markdown, /unknown 20\.0%/u);
  assert.doesNotThrow(() => repeat.assertNoPrivateData(JSON.stringify(comparison) + markdown, ["/private/vault"]));
  final.provenance.bobExecutableSha256 = "different-bob";
  assert.throws(() => repeat.assertComparableMatchedReports(baseline, final), /bobExecutableSha256/u);
  const incomplete = makeReport();
  incomplete.provenance.pluginSourceSha = "final-sha";
  incomplete.scenarios[0].measurements.steadyState.open_today.samplesMs.pop();
  incomplete.scenarios[0].measurements.steadyState.open_today.summary.count = 9;
  assert.throws(() => repeat.assertComparableMatchedReports(baseline, incomplete), /incomplete samples/u);
});

const UNTRACED_BACKGROUND_METRICS = [
  "coldStartupMs", "startupCpuSelfTimeMs", "censusReloadMs", "censusReloadCpuSelfTimeMs",
  "idleWindowRequestedMs", "idleWindowActualMs", "idleCpuSelfTimeMs", "idleCpuMsPerActualSecond",
  "longTaskCount", "longTaskTotalMs", "longTaskMaxMs",
  "startupCpu:bob-ledger-tools", "idleCpu:bob-ledger-tools",
  "startupCpu:bob-command-mode", "idleCpu:bob-command-mode",
  "startupCpu:bob-navigation-hotkeys", "idleCpu:bob-navigation-hotkeys",
  "startupCpu:task-status-cycler", "idleCpu:task-status-cycler",
];
const BACKGROUND_SAMPLE_FIELDS = [
  ...UNTRACED_BACKGROUND_METRICS.slice(0, 6),
  "enabledPluginCount", "expectedPluginCount", "loadedPluginCount",
  "completeIndexEligible", "settleMs", "indexReadiness",
  ...UNTRACED_BACKGROUND_METRICS.slice(6),
];

function activeLaneTrace(runNumber) {
  return {
    status: "active",
    reason: null,
    window: "all-enabled:idle:idle:0",
    minimumRunMs: 50,
    coordinatorReplaced: false,
    droppedRuns: 0,
    tracedRuns: 40,
    idle: {
      longTasks: { count: 8 + runNumber, totalMs: 900, maxMs: 160 },
      laneAttributed: { count: runNumber % 2, totalMs: 120, maxMs: 120, byLane: runNumber % 2 ? { "freshness-status-bar": 1 } : {} },
      unattributed: { count: 8 + runNumber - (runNumber % 2), totalMs: 780, maxMs: 160, shortLaneOverlapCount: 0 },
      laneRunCount: 30,
      lanes: {
        "freshness-status-bar": { runs: 30, totalMs: 3000 + runNumber, maxMs: 120 + runNumber, over50Ms: 25 },
        ...(runNumber === 5 ? { "today-marks": { runs: 2, totalMs: 4, maxMs: 3, over50Ms: 0 } } : {}),
      },
    },
  };
}

function unavailableLaneTrace(runNumber) {
  return { status: "unavailable", reason: "coordinator-missing", window: "all-enabled:idle:idle:0", minimumRunMs: 50, idle: { longTasks: { count: 9 + runNumber, totalMs: 700, maxMs: 150 } } };
}

function makeTracedBackgroundReport(runNumber, trace = activeLaneTrace) {
  const report = makeBackgroundReport(runNumber);
  report.configuration.laneTrace = true;
  report.scenarios[0].laneTrace = trace(runNumber);
  return report;
}

test("repeat CLI parses --lane-trace and documents its identity rule", () => {
  const base = ["-v", "/vault", "-b", "/bob", "-e", "/obsidian", "-o", "/out"];
  assert.equal(repeat.parseArgs(base).laneTrace, false);
  assert.equal(repeat.parseArgs(["-l", ...base]).laneTrace, true);
  assert.equal(repeat.parseArgs(["-g", "--lane-trace", "-p", "/control", "-c", "/final", ...base]).laneTrace, true);
  assert.match(repeat.HELP, /^  -l, --lane-trace {16}Forward --lane-trace to every sample/mu);
  assert.match(repeat.HELP, /traced and untraced samples never aggregate or compare/u);
  assert.ok(repeat.IDENTITY_FIELDS.includes("configuration.laneTrace"));
  assert.ok(repeat.SHARED_COMPARISON_FIELDS.includes("configuration.laneTrace"));
  assert.ok(repeat.MATCHED_GESTURE_FIELDS.includes("configuration.laneTrace"));
});

test("traced background samples append idle and lane Long Task counts after the existing metrics", () => {
  assert.deepEqual(Object.keys(repeat.backgroundSample(makeBackgroundReport(1), 1)).slice(1), BACKGROUND_SAMPLE_FIELDS, "readiness evidence follows the existing idle-window measurements");
  const traced = repeat.backgroundSample(makeTracedBackgroundReport(3), 3);
  assert.deepEqual(Object.keys(traced).slice(1), [...BACKGROUND_SAMPLE_FIELDS, "idleLongTaskCount", "idleLongTaskMaxMs", "laneLongTaskCount"]);
  assert.equal(traced.idleLongTaskCount, 11);
  assert.equal(traced.laneLongTaskCount, 1);
  const control = repeat.backgroundSample(makeTracedBackgroundReport(3, unavailableLaneTrace), 3);
  assert.equal(control.idleLongTaskCount, 12);
  assert.equal(control.laneLongTaskCount, null, "an unavailable trace cannot claim zero lane Long Tasks");
  const missing = makeTracedBackgroundReport(1);
  delete missing.scenarios[0].laneTrace;
  assert.throws(() => repeat.backgroundSample(missing, 1), /requested --lane-trace but has no lane trace/u);
});

test("traced background aggregate summarizes lane counts with median and p95 and per-lane totals", () => {
  const reports = Array.from({ length: 5 }, (_, index) => makeTracedBackgroundReport(index + 1));
  const aggregate = repeat.aggregateBackgroundReports(reports, { sha256: "frozen-sha", fileCount: 4, bytes: 1000 });
  assert.deepEqual(Object.keys(aggregate.measurements), [...UNTRACED_BACKGROUND_METRICS, "idleLongTaskCount", "laneLongTaskCount"]);
  assert.equal(aggregate.sharedIdentity["configuration.laneTrace"], true);
  assert.deepEqual(aggregate.measurements.idleLongTaskCount.rawSamples, [9, 10, 11, 12, 13]);
  assert.equal(aggregate.measurements.idleLongTaskCount.median, 11);
  assert.equal(aggregate.measurements.idleLongTaskCount.p95, 13);
  assert.deepEqual(aggregate.measurements.laneLongTaskCount.rawSamples, [1, 0, 1, 0, 1]);
  assert.equal(aggregate.measurements.laneLongTaskCount.median, 1);
  assert.equal(aggregate.laneTrace.status, "active");
  assert.deepEqual(Object.keys(aggregate.laneTrace.lanes), ["freshness-status-bar", "today-marks"]);
  assert.equal(aggregate.laneTrace.lanes["freshness-status-bar"].totalMs.median, 3003);
  assert.deepEqual(aggregate.laneTrace.lanes["freshness-status-bar"].longTasks.rawSamples, [1, 0, 1, 0, 1]);
  assert.deepEqual(aggregate.laneTrace.lanes["today-marks"].runs.rawSamples, [0, 0, 0, 0, 2], "a lane absent from a sample counts as zero");
  assert.equal(aggregate.laneTrace.samples.length, 5);
  const markdown = repeat.backgroundMarkdown(aggregate);
  assert.match(markdown, /\| laneLongTaskCount \| 1 \| 1 \| 1, 0, 1, 0, 1 \|/u);
  assert.match(markdown, /## Lane trace \(idle window\)/u);
  assert.match(markdown, /\| freshness-status-bar \| 30 \| 3003 \| 3005 \| 125 \| 25 \| 1 \| 1, 0, 1, 0, 1 \|/u);
  assert.doesNotThrow(() => repeat.assertNoPrivateData(JSON.stringify(aggregate) + markdown, ["/private/vault", "/tmp"]));
  const untraced = repeat.backgroundMarkdown(repeat.aggregateBackgroundReports(Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1)), {}));
  assert.doesNotMatch(untraced, /Lane trace|laneLongTaskCount/u);
});

test("a coordinator-free control aggregates with laneLongTaskCount unavailable, never mixed", () => {
  const reports = Array.from({ length: 5 }, (_, index) => makeTracedBackgroundReport(index + 1, unavailableLaneTrace));
  const aggregate = repeat.aggregateBackgroundReports(reports, {});
  assert.equal(aggregate.measurements.laneLongTaskCount.median, null);
  assert.equal(aggregate.measurements.laneLongTaskCount.p95, null);
  assert.deepEqual(aggregate.measurements.laneLongTaskCount.rawSamples, [null, null, null, null, null]);
  assert.equal(aggregate.measurements.idleLongTaskCount.median, 12);
  assert.equal(aggregate.laneTrace.status, "unavailable");
  const markdown = repeat.backgroundMarkdown(aggregate);
  assert.match(markdown, /\| laneLongTaskCount \| n\/a \| n\/a \| n\/a, n\/a, n\/a, n\/a, n\/a \|/u);
  assert.match(markdown, /Lane trace unavailable in every sample \(coordinator-missing\)/u);
  const mixed = reports.map((report) => structuredClone(report));
  mixed[2].scenarios[0].laneTrace = activeLaneTrace(3);
  assert.throws(() => repeat.aggregateBackgroundReports(mixed, {}), /disagree on lane-trace availability/u);
});

test("matched traced comparison reports control versus final lane counts", () => {
  const control = repeat.aggregateBackgroundReports(Array.from({ length: 5 }, (_, index) => makeTracedBackgroundReport(index + 1, unavailableLaneTrace)), {});
  const finalReports = Array.from({ length: 5 }, (_, index) => {
    const report = makeTracedBackgroundReport(index + 1);
    report.provenance.pluginSourceSha = "final-sha";
    return report;
  });
  const final = repeat.aggregateBackgroundReports(finalReports, {});
  const comparison = repeat.backgroundComparisonReport(control, final);
  const names = Object.keys(comparison.measurements);
  assert.deepEqual(names.slice(-2), ["idleLongTaskCount", "laneLongTaskCount"], "new metrics follow the existing ones");
  assert.deepEqual(names.slice(0, UNTRACED_BACKGROUND_METRICS.length), UNTRACED_BACKGROUND_METRICS);
  assert.equal(comparison.measurements.idleLongTaskCount.baseline.median, 12);
  assert.equal(comparison.measurements.idleLongTaskCount.final.median, 11);
  assert.equal(comparison.measurements.laneLongTaskCount.medianDeltaPercent, null);
  assert.equal(comparison.laneTrace.baseline.status, "unavailable");
  assert.equal(comparison.laneTrace.final.status, "active");
  const markdown = repeat.backgroundComparisonMarkdown(comparison);
  assert.match(markdown, /\| laneLongTaskCount \| n\/a \| 1 \| n\/a \| n\/a \| 1 \|/u);
  assert.match(markdown, /Baseline trace: unavailable \(coordinator-missing\); final trace: active\./u);
  assert.match(markdown, /\| freshness-status-bar \| n\/a \| 3003 \| n\/a \| 1 \| 1, 0, 1, 0, 1 \|/u);
});

test("matched comparison records per-bucket medians and excess on synthetic samples", () => {
  const withBuckets = (runNumber, memoCount, obsidianCount) => {
    const trace = activeLaneTrace(runNumber);
    trace.idle.buckets = {
      "bob-ledger-tools:memo": { longTasks: memoCount, totalMs: memoCount * 60, maxMs: memoCount ? 60 : 0, sampledMs: memoCount * 10 },
      obsidian: { longTasks: obsidianCount, totalMs: obsidianCount * 60, maxMs: obsidianCount ? 60 : 0, sampledMs: obsidianCount * 8 },
    };
    return trace;
  };
  const makeBucketedReport = (runNumber, memoCount, obsidianCount, sha = "source-sha") => {
    const report = makeTracedBackgroundReport(runNumber);
    report.provenance.pluginSourceSha = sha;
    const trace = withBuckets(runNumber, memoCount, obsidianCount);
    trace.idle.indexPhases = {
      "pre-index": { longTaskCount: memoCount, byBucket: memoCount ? { "bob-ledger-tools:memo": memoCount } : {} },
      "post-index": { longTaskCount: obsidianCount, byBucket: obsidianCount ? { obsidian: obsidianCount } : {} },
      unknown: { longTaskCount: 0, byBucket: {} },
    };
    report.scenarios[0].laneTrace = trace;
    return report;
  };
  const baselineCounts = [2, 0, 2, 0, 2];
  const finalCounts = [0, 0, 0, 0, 0];
  const baselineReports = baselineCounts.map((memo, index) => makeBucketedReport(index + 1, memo, 1, "source-sha"));
  const finalReports = finalCounts.map((memo, index) => makeBucketedReport(index + 1, memo, 3, "final-sha"));
  const baseline = repeat.aggregateBackgroundReports(baselineReports, {});
  const final = repeat.aggregateBackgroundReports(finalReports, {});
  assert.equal(baseline.laneTrace.buckets["bob-ledger-tools:memo"].longTasks.median, 2);
  assert.deepEqual(baseline.laneTrace.buckets["bob-ledger-tools:memo"].longTasks.rawSamples, [2, 0, 2, 0, 2]);
  assert.equal(final.laneTrace.buckets["bob-ledger-tools:memo"].longTasks.median, 0);
  assert.equal(final.laneTrace.buckets.obsidian.longTasks.median, 3);
  assert.equal(final.laneTrace.indexPhases["post-index"].longTasks.median, 3);
  assert.equal(final.laneTrace.indexPhases["post-index"].buckets.obsidian.median, 3);
  const comparison = repeat.backgroundComparisonReport(baseline, final);
  const markdown = repeat.backgroundComparisonMarkdown(comparison);
  assert.match(markdown, /Subsystem buckets \(per-bucket Long Task medians and excess\)/u);
  assert.match(markdown, /\| bob-ledger-tools:memo \| 2 \| 0 \| -2 \| 0, 0, 0, 0, 0 \|/u);
  assert.match(markdown, /\| obsidian \| 1 \| 3 \| 2 \| 3, 3, 3, 3, 3 \|/u);
  assert.match(markdown, /Idle Long Tasks by index phase/u);
  assert.match(markdown, /\| post-index \| 1 \| 3 \| obsidian 1 \| obsidian 3 \|/u);
  const aggregateMarkdown = repeat.backgroundMarkdown(final);
  assert.match(aggregateMarkdown, /### Subsystem buckets/u);
  assert.match(aggregateMarkdown, /\| bob-ledger-tools:memo \| 0 \| 0, 0, 0, 0, 0 \|/u);
  const untracedMarkdown = repeat.backgroundMarkdown(repeat.aggregateBackgroundReports(Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1)), {}));
  assert.doesNotMatch(untracedMarkdown, /Subsystem buckets/u, "untraced aggregates stay unchanged");
});

test("traced and untraced runs refuse to aggregate or compare", () => {
  const traced = Array.from({ length: 5 }, (_, index) => makeTracedBackgroundReport(index + 1));
  const untraced = Array.from({ length: 5 }, (_, index) => makeBackgroundReport(index + 1));
  const mixed = [...traced.slice(0, 4), untraced[4]];
  assert.throws(() => repeat.assertComparableBackgroundReports(mixed), /do not share provenance: configuration\.laneTrace/u);
  const tracedAggregate = repeat.aggregateBackgroundReports(traced, {});
  const untracedAggregate = repeat.aggregateBackgroundReports(untraced, {});
  assert.throws(() => repeat.backgroundComparisonReport(untracedAggregate, tracedAggregate), /configuration\.laneTrace/u);
  const tracedMatrix = makeReport();
  tracedMatrix.configuration.laneTrace = true;
  assert.throws(() => repeat.assertComparableReports(makeReport(), tracedMatrix), /configuration\.laneTrace/u);
  const finalMatrix = structuredClone(tracedMatrix);
  finalMatrix.provenance.pluginSourceSha = "final-sha";
  assert.throws(() => repeat.assertComparableMatchedReports(makeReport(), finalMatrix), /configuration\.laneTrace/u);
  assert.doesNotThrow(() => repeat.assertLaneTraceMode(traced[0], true, "final sample 1"));
  assert.throws(() => repeat.assertLaneTraceMode(untraced[0], true, "final sample 1"), /final sample 1 did not record a lane trace/u);
  assert.throws(() => repeat.assertLaneTraceMode(traced[0], false, "run 1"), /run 1 recorded an unrequested lane trace/u);
});
