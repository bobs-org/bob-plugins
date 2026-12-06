#!/usr/bin/env node
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const profiler = require("./obsidian-perf.cjs");
const support = require("./obsidian-perf-support.cjs");

const repoRoot = path.resolve(__dirname, "..");
const RUNS = 10;
const WARMUPS = 3;
const BACKGROUND_RUNS = 5;
const BACKGROUND_IDLE_MS = 70_000;
const MAX_BACKGROUND_IDLE_MS = profiler.MAX_IDLE_WINDOW_MS;
const MAX_LOAD = 5;
const LOAD_CHECK_INTERVAL_MS = 60_000;
const REQUIRED_LOW_LOAD_CHECKS = 3;
const MAX_LOAD_WAIT_MS = 120 * 60_000;
const PROCESS_STOP_BOUND_MS = 10_000;
const OUTPUT_STEM = "obsidian-perf-repeat";
const BACKGROUND_OUTPUT_STEM = "obsidian-perf-background-repeat";
const IDENTITY_FIELDS = Object.freeze([
  "input.effectiveDay",
  "input.fingerprint",
  "input.sourceConfigurationFingerprint",
  "input.configurationFingerprint",
  "input.profileFixtureFingerprint",
  "input.dataviewPillsEnabled",
  "provenance.nodeVersion",
  "provenance.obsidianVersion",
  "provenance.bobVersion",
  "provenance.bobExecutableSha256",
  "provenance.pluginSourceSha",
  "provenance.pluginSourceDirty",
  "provenance.toolSourceSha256",
  "provenance.managedBuildHashes",
  "configuration.measurementRuns",
  "configuration.warmups",
  "configuration.idleWindowMs",
  "configuration.laneTrace",
]);
const HELP = [
  "Usage: node scripts/run-obsidian-perf-repeat.cjs OPTIONS",
  "",
  "Run comparable Obsidian profiler samples from one private vault snapshot.",
  "Default mode runs two full three-scenario matrices; with --compare-plugin-root it runs one matrix per checkout.",
  "Background-only runs five focused samples, or five per checkout with --compare-plugin-root.",
  "It publishes nothing unless every run passes and its provenance matches.",
  "",
  "Options:",
  `  -g, --background-only           Run five all-enabled background samples (default idle window: ${BACKGROUND_IDLE_MS} ms)`,
  "  -b, --bob-binary PATH           Bob executable (required)",
  "  -c, --compare-plugin-root PATH  Second plugin checkout for a matched baseline comparison",
  "  -e, --executable PATH           Obsidian Electron executable (required)",
  "  -f, --fixture-date DATE         Freeze the daily-note date (default: today)",
  "  -h, --help                      Print this help and exit",
  `  -i, --idle-ms MS                Requested background idle window (default: ${BACKGROUND_IDLE_MS}; max: ${MAX_BACKGROUND_IDLE_MS})`,
  "  -l, --lane-trace                Forward --lane-trace to every sample and report lane-attributed idle Long Tasks",
  "  -o, --output-dir PATH           Destination for sanitized reports (required)",
  "  -p, --plugin-root PATH          Install managed plugin builds from this checkout (default: this repository)",
  "  -v, --vault PATH                Source Obsidian vault (required; copied read-only)",
  "",
  `Full mode uses ${RUNS} measured samples and ${WARMUPS} warmups per supported operation.`,
  `Background-only mode records ${BACKGROUND_RUNS} samples and skips gesture preparation and execution.`,
  "Matched comparison (--compare-plugin-root) freezes one snapshot and records one full three-scenario matrix per checkout.",
  "With --background-only, matched comparison records five all-enabled background samples per checkout instead.",
  `Before each matrix, the 1-minute host load average must remain below ${MAX_LOAD} for ${REQUIRED_LOW_LOAD_CHECKS} checks; waiting is bounded to 120 minutes.`,
  "The requested idle window and --lane-trace are part of the shared identity; different windows, traced and untraced samples never aggregate or compare.",
  "Traced background samples add idleLongTaskCount and laneLongTaskCount (null when the trace is unavailable).",
].join("\n");
const SHARED_COMPARISON_FIELDS = Object.freeze([
  "input.effectiveDay",
  "input.fingerprint",
  "input.sourceConfigurationFingerprint",
  "input.configurationFingerprint",
  "input.profileFixtureFingerprint",
  "input.dataviewPillsEnabled",
  "provenance.nodeVersion",
  "provenance.obsidianVersion",
  "provenance.bobVersion",
  "provenance.bobExecutableSha256",
  "provenance.toolSourceSha256",
  "configuration.laneTrace",
]);
const BACKGROUND_COMPARISON_FIELDS = Object.freeze([...SHARED_COMPARISON_FIELDS, "configuration.idleWindowMs"]);
const MATCHED_GESTURE_FIELDS = Object.freeze([
  ...SHARED_COMPARISON_FIELDS,
  "configuration.measurementRuns",
  "configuration.warmups",
]);
const MATRIX_OUTPUT_STEM = "obsidian-perf-matrix";
const PLUGIN_CPU_IDS = Object.freeze(["bob-ledger-tools", "bob-command-mode", "bob-navigation-hotkeys", "task-status-cycler"]);
// Metrics that are null, in every sample, when the lane trace is unavailable
// (for example on a build without the burst coordinator).
const NULLABLE_LANE_METRICS = Object.freeze(["laneLongTaskCount"]);

function parseArgs(argv) {
  const args = { backgroundOnly: false, bobBinary: null, comparePluginRoot: null, executable: null, fixtureDate: null, help: false, idleMs: BACKGROUND_IDLE_MS, idleMsSpecified: false, laneTrace: false, outputDir: null, pluginRoot: null, vault: null };
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i += 1) {
    const token = list[i];
    const value = (name) => {
      const result = list[++i];
      if (!result || result.startsWith("-")) throw new Error(`${name} requires a value`);
      return result;
    };
    if (token === "-g" || token === "--background-only") args.backgroundOnly = true;
    else if (token === "-b" || token === "--bob-binary") args.bobBinary = value("--bob-binary");
    else if (token === "-c" || token === "--compare-plugin-root") args.comparePluginRoot = value("--compare-plugin-root");
    else if (token === "-e" || token === "--executable") args.executable = value("--executable");
    else if (token === "-f" || token === "--fixture-date") args.fixtureDate = value("--fixture-date");
    else if (token === "-h" || token === "--help") args.help = true;
    else if (token === "-i" || token === "--idle-ms") { args.idleMs = profiler.parseIdleDuration(value("--idle-ms")); args.idleMsSpecified = true; }
    else if (token === "-l" || token === "--lane-trace") args.laneTrace = true;
    else if (token === "-o" || token === "--output-dir") args.outputDir = value("--output-dir");
    else if (token === "-p" || token === "--plugin-root") args.pluginRoot = value("--plugin-root");
    else if (token === "-v" || token === "--vault") args.vault = value("--vault");
    else throw new Error(`unknown option ${token}`);
  }
  if (args.fixtureDate && !profiler.isValidDateStamp(args.fixtureDate)) throw new Error("--fixture-date must be a real date in YYYY-MM-DD format");
  if (args.idleMsSpecified && !args.backgroundOnly) throw new Error("--idle-ms requires --background-only");
  if (!args.help) {
    for (const key of ["bobBinary", "executable", "outputDir", "vault"]) if (!args[key]) throw new Error(`--${key === "bobBinary" ? "bob-binary" : key === "outputDir" ? "output-dir" : key} is required`);
  }
  return args;
}

function getPath(object, dotted) {
  return dotted.split(".").reduce((value, key) => value && value[key], object);
}

function identityFor(report) {
  const fields = report && report.profileMode === "background-only"
    ? IDENTITY_FIELDS
    : IDENTITY_FIELDS.filter((field) => field !== "configuration.idleWindowMs");
  return Object.fromEntries(fields.map((field) => [field, getPath(report, field)]));
}

function assertComparableReports(first, second) {
  const left = identityFor(first);
  const right = identityFor(second);
  const required = ["input.effectiveDay", "input.fingerprint", "input.configurationFingerprint", "input.profileFixtureFingerprint", "provenance.obsidianVersion", "provenance.bobExecutableSha256", "provenance.pluginSourceSha", "provenance.toolSourceSha256", "provenance.managedBuildHashes"];
  if (required.some((key) => left[key] == null || left[key] === "")) throw new Error("repeat matrices are missing required provenance fields");
  const mismatches = Object.keys(left).filter((key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]));
  if (mismatches.length) throw new Error(`repeat matrices do not share provenance: ${mismatches.join(", ")}`);
  if (first.schemaVersion !== 1 || second.schemaVersion !== 1) throw new Error("repeat matrices must use report schema v1");
  const expectedScenarios = support.SCENARIO_NAMES;
  for (const [index, report] of [first, second].entries()) {
    if (!Array.isArray(report.scenarios) || JSON.stringify(report.scenarios.map((scenario) => scenario.id)) !== JSON.stringify(expectedScenarios)) {
      throw new Error(`matrix ${index + 1} is missing the full scenario set`);
    }
    for (const scenario of report.scenarios) {
      for (const operation of scenario.operations.supported) {
        const row = scenario.measurements.steadyState[operation];
        if (!row || !Array.isArray(row.samplesMs) || row.samplesMs.length < RUNS || row.summary.count !== row.samplesMs.length) {
          throw new Error(`matrix ${index + 1} has incomplete samples for ${scenario.id}/${operation}`);
        }
      }
    }
    const privacy = report.privacy || {};
    if (Object.values(privacy).some((value) => value !== false)) throw new Error(`matrix ${index + 1} did not affirm all report privacy checks`);
  }
  return left;
}

function selfTimeTotal(rows) {
  if (!Array.isArray(rows) || rows.some((row) => !Number.isFinite(Number(row.selfTimeMs)))) throw new Error("background report is missing CPU self-time attribution");
  return Number(rows.reduce((sum, row) => sum + Number(row.selfTimeMs), 0).toFixed(3));
}

function pluginSelfTime(rows, pluginId) {
  if (!Array.isArray(rows)) return 0;
  const bucket = `plugin:${pluginId}`;
  return Number(rows.filter((row) => row && row.bucket === bucket).reduce((sum, row) => sum + Number(row.selfTimeMs || 0), 0).toFixed(3));
}

function backgroundSample(report, runNumber) {
  const scenario = report.scenarios[0];
  const startup = scenario.startup;
  const enablement = scenario.enablement || {};
  const idleCpuSelfTimeMs = selfTimeTotal(startup.idleCpuAttribution);
  const actualIdleWindowMs = Number(startup.idleWindowActualMs);
  if (!Number.isFinite(actualIdleWindowMs) || actualIdleWindowMs <= 0) throw new Error(`background sample ${runNumber} has an invalid actual idle duration`);
  const sample = {
    run: runNumber,
    coldStartupMs: Number(startup.coldProcessLaunchMs),
    startupCpuSelfTimeMs: selfTimeTotal(startup.startupCpuAttribution),
    censusReloadMs: Number(startup.rendererReloadToPluginsReadyMs),
    censusReloadCpuSelfTimeMs: selfTimeTotal(startup.censusReloadCpuAttribution),
    idleWindowRequestedMs: Number(startup.idleWindowRequestedMs),
    idleWindowActualMs: actualIdleWindowMs,
    enabledPluginCount: Number(enablement.enabledPluginCount),
    expectedPluginCount: Number(enablement.expectedPluginCount),
    loadedPluginCount: Number(enablement.loadedPluginCount),
    completeIndexEligible: Boolean(startup.indexReadiness && startup.indexReadiness.completeIndexEligible === true),
    settleMs: startup.indexReadiness && Number.isFinite(startup.indexReadiness.settleMs) ? Number(startup.indexReadiness.settleMs) : null,
    indexReadiness: startup.indexReadiness || null,
    idleCpuSelfTimeMs,
    idleCpuMsPerActualSecond: Number((idleCpuSelfTimeMs / (actualIdleWindowMs / 1000)).toFixed(3)),
    longTaskCount: Number(scenario.longTasks.overall.count),
    longTaskTotalMs: Number(scenario.longTasks.overall.totalMs),
    longTaskMaxMs: Number(scenario.longTasks.overall.maxMs),
  };
  for (const pluginId of PLUGIN_CPU_IDS) {
    sample[`startupCpu:${pluginId}`] = pluginSelfTime(startup.startupCpuAttribution, pluginId);
    sample[`idleCpu:${pluginId}`] = pluginSelfTime(startup.idleCpuAttribution, pluginId);
  }
  if (isLaneTraced(report)) {
    const trace = scenario.laneTrace;
    if (!trace || !trace.idle || !trace.idle.longTasks) throw new Error(`background sample ${runNumber} requested --lane-trace but has no lane trace`);
    sample.idleLongTaskCount = Number(trace.idle.longTasks.count);
    sample.idleLongTaskMaxMs = Number(trace.idle.longTasks.maxMs);
    sample.laneLongTaskCount = trace.status === "active" ? Number(trace.idle.laneAttributed.count) : null;
  }
  return sample;
}

function isLaneTraced(report) {
  return Boolean(report && report.configuration && report.configuration.laneTrace === true);
}

function assertLaneTraceMode(report, expected, label) {
  if (isLaneTraced(report) !== Boolean(expected)) {
    throw new Error(`${label} ${expected ? "did not record a lane trace" : "recorded an unrequested lane trace"}`);
  }
}

function assertComparableBackgroundReports(reports) {
  if (!Array.isArray(reports) || reports.length !== BACKGROUND_RUNS) throw new Error(`background baseline requires exactly ${BACKGROUND_RUNS} samples`);
  const first = reports[0];
  if (first.schemaVersion !== 1) throw new Error("background samples must use report schema v1");
  const identity = identityFor(first);
  const required = ["input.effectiveDay", "input.fingerprint", "input.configurationFingerprint", "provenance.obsidianVersion", "provenance.bobExecutableSha256", "provenance.pluginSourceSha", "provenance.toolSourceSha256", "provenance.managedBuildHashes"];
  if (required.some((key) => identity[key] == null || identity[key] === "")) throw new Error("background samples are missing required provenance fields");
  for (const [index, report] of reports.entries()) {
    if (report.schemaVersion !== 1 || report.profileMode !== "background-only" || report.gestureCoverage?.requested !== false || report.gestureCoverage?.status !== "not-requested") {
      throw new Error(`background sample ${index + 1} does not declare focused background-only coverage`);
    }
    const mismatch = IDENTITY_FIELDS.find((field) => JSON.stringify(identity[field]) !== JSON.stringify(identityFor(report)[field]));
    if (mismatch) throw new Error(`background samples do not share provenance: ${mismatch}`);
    if (report.input.sourceUnchanged !== true || report.input.sourceChangedDuringProfile !== false) throw new Error(`background sample ${index + 1} did not preserve its read-only source`);
    if (!Array.isArray(report.scenarios) || report.scenarios.length !== 1 || report.scenarios[0].id !== "all-enabled") throw new Error(`background sample ${index + 1} is not one all-enabled scenario`);
    const scenario = report.scenarios[0];
    if (scenario.operations.status !== "not-requested" || scenario.operations.requested !== false || Object.keys(scenario.measurements.steadyState || {}).length !== 0) {
      throw new Error(`background sample ${index + 1} contains gesture coverage`);
    }
    const requestedIdleMs = Number(report.configuration.idleWindowMs);
    if (!Number.isFinite(requestedIdleMs) || requestedIdleMs <= 0 || requestedIdleMs > MAX_BACKGROUND_IDLE_MS || scenario.startup.idleWindowRequestedMs !== requestedIdleMs) {
      throw new Error(`background sample ${index + 1} did not report a valid matching idle window`);
    }
    const milestones = scenario.startup.indexMilestones;
    const milestoneNames = ["metadataCacheCleanMs", "dataviewIndexReadyMs", "tasksWarmMs"];
    if (!milestones || milestoneNames.some((name) => milestones[name] !== null && (!Number.isFinite(milestones[name]) || milestones[name] < 0 || milestones[name] >= requestedIdleMs))) {
      throw new Error(`background sample ${index + 1} has invalid index milestones`);
    }
    const readiness = scenario.startup.indexReadiness;
    const enablement = scenario.enablement;
    if (!readiness || !readiness.signals || !enablement ||
      !Number.isInteger(enablement.enabledPluginCount) || !Number.isInteger(enablement.expectedPluginCount) || !Number.isInteger(enablement.loadedPluginCount)) {
      throw new Error(`background sample ${index + 1} is missing sanitized readiness or plugin counts`);
    }
    backgroundSample(report, index + 1);
    const privacy = report.privacy || {};
    if (Object.values(privacy).some((value) => value !== false)) throw new Error(`background sample ${index + 1} did not affirm all report privacy checks`);
  }
  return identity;
}

function numericSummary(values) {
  if (!values.length || values.some((value) => !Number.isFinite(value))) throw new Error("background aggregate contains a missing numeric sample");
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    sampleCount: sorted.length,
    median: Number(median.toFixed(3)),
    p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
    p95Definition: sorted.length === 5 ? "nearest-rank; maximum with five samples" : "nearest-rank",
    rawSamples: values,
  };
}

function metricSummary(name, values) {
  if (NULLABLE_LANE_METRICS.includes(name) && values.every((value) => value === null)) {
    return { sampleCount: 0, median: null, p95: null, p95Definition: "unavailable: no lane trace in any sample", rawSamples: values };
  }
  if (NULLABLE_LANE_METRICS.includes(name) && values.some((value) => value === null)) throw new Error(`background samples disagree on lane-trace availability for ${name}`);
  return numericSummary(values);
}

function indexMilestoneAggregate(reports) {
  const names = ["metadataCacheCleanMs", "dataviewIndexReadyMs", "tasksWarmMs"];
  return Object.fromEntries(names.map((name) => {
    const rawSamples = reports.map((report) => report.scenarios[0].startup.indexMilestones[name]);
    const present = rawSamples.filter((value) => value !== null);
    const sorted = present.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = !sorted.length ? null : Number((sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2).toFixed(3));
    const p95 = sorted.length ? sorted[Math.ceil(0.95 * sorted.length) - 1] : null;
    return [name, {
      sampleCount: present.length,
      insideWindowSampleCount: present.length,
      median,
      p95,
      p95Definition: sorted.length === 5 ? "nearest-rank; maximum with five samples" : sorted.length ? "nearest-rank" : "unavailable: no milestone in the idle window",
      rawSamples,
    }];
  }));
}

function acceptanceReadiness(aggregate) {
  const samples = aggregate.samples.map((sample) => {
    const reasons = [];
    const readiness = sample.indexReadiness;
    const requiredSettleMs = support.INDEX_SETTLE_REQUIREMENT_MS;
    if (!readiness || readiness.settleRequirementMs !== requiredSettleMs) reasons.push("settling-requirement-not-10-seconds");
    if (sample.completeIndexEligible !== true) reasons.push(...((readiness && Array.isArray(readiness.reasons) ? readiness.reasons : ["complete-index-eligibility-unavailable"])));
    if (!Number.isFinite(sample.settleMs) || sample.settleMs < requiredSettleMs) reasons.push("insufficient-settling-interval");
    if (sample.enabledPluginCount !== 19) reasons.push("enabled-plugin-count-not-19");
    if (sample.expectedPluginCount !== 19) reasons.push("expected-plugin-count-not-19");
    if (sample.loadedPluginCount !== 19) reasons.push("loaded-plugin-count-not-19");
    if (!Number.isFinite(sample.idleLongTaskCount) || !Number.isFinite(sample.idleLongTaskMaxMs)) reasons.push("idle-long-task-measurements-unavailable");
    return {
      run: sample.run,
      eligible: reasons.length === 0,
      completeIndexEligible: sample.completeIndexEligible,
      settleMs: sample.settleMs,
      enabledPluginCount: sample.enabledPluginCount,
      expectedPluginCount: sample.expectedPluginCount,
      loadedPluginCount: sample.loadedPluginCount,
      reasons: [...new Set(reasons)],
    };
  });
  return {
    eligible: samples.length === BACKGROUND_RUNS && samples.every((sample) => sample.eligible),
    requiredPluginCount: 19,
    requiredSettleMs: 10_000,
    eligibleSampleCount: samples.filter((sample) => sample.eligible).length,
    sampleCount: samples.length,
    samples,
  };
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length || sorted.some((value) => !Number.isFinite(value))) return null;
  const middle = Math.floor(sorted.length / 2);
  return Number((sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2).toFixed(3));
}

function scoreBurstAcceptance(baselineAggregate, finalAggregate) {
  const baselineEligibility = acceptanceReadiness(baselineAggregate);
  const finalEligibility = acceptanceReadiness(finalAggregate);
  for (const sample of finalAggregate.samples) {
    if (!Number.isFinite(sample.laneLongTaskCount)) {
      const result = finalEligibility.samples.find((item) => item.run === sample.run);
      result.eligible = false;
      result.reasons.push("candidate-lane-trace-unavailable");
    }
  }
  finalEligibility.eligibleSampleCount = finalEligibility.samples.filter((sample) => sample.eligible).length;
  finalEligibility.eligible = finalEligibility.samples.length === BACKGROUND_RUNS && finalEligibility.samples.every((sample) => sample.eligible);
  if (!baselineEligibility.eligible || !finalEligibility.eligible) {
    return {
      status: "rejected",
      reason: "every matched sample must prove complete indexing, at least 10 seconds of settling, and 19 enabled/expected/loaded plugins",
      baseline: baselineEligibility,
      final: finalEligibility,
      targets: null,
    };
  }
  const baseline = baselineAggregate.samples;
  const final = finalAggregate.samples;
  const controlCountMedian = median(baseline.map((sample) => sample.idleLongTaskCount));
  const controlMaxP95 = numericSummary(baseline.map((sample) => sample.idleLongTaskMaxMs)).p95;
  const finalLaneMedian = median(final.map((sample) => sample.laneLongTaskCount));
  const finalCountMedian = median(final.map((sample) => sample.idleLongTaskCount));
  const finalMaxMedian = median(final.map((sample) => sample.idleLongTaskMaxMs));
  const controlCpuMedian = median(baseline.map((sample) => sample["idleCpu:bob-ledger-tools"]));
  const finalCpuMedian = median(final.map((sample) => sample["idleCpu:bob-ledger-tools"]));
  const targets = {
    laneLongTasksMedianZero: { candidate: finalLaneMedian, target: 0, pass: finalLaneMedian === 0 },
    idleLongTaskCountWithinControlPlusTwo: { controlMedian: controlCountMedian, candidateMedian: finalCountMedian, target: controlCountMedian + 2, pass: finalCountMedian <= controlCountMedian + 2 },
    idleLongTaskMaxAtMostControlP95: { controlP95: controlMaxP95, candidateMedian: finalMaxMedian, pass: finalMaxMedian <= controlMaxP95 },
    ledgerToolsIdleCpuAtLeastThirtyPercentLower: { controlMedian: controlCpuMedian, candidateMedian: finalCpuMedian, maximumCandidate: Number((controlCpuMedian * 0.7).toFixed(3)), pass: finalCpuMedian <= controlCpuMedian * 0.7 },
  };
  return {
    status: Object.values(targets).every((target) => target.pass) ? "passed" : "failed",
    baseline: baselineEligibility,
    final: finalEligibility,
    targets,
  };
}

// Per-lane idle-window totals across samples. A lane absent from a sample ran
// zero times in it. Subsystem buckets aggregate the same way: a bucket absent
// from a sample counts zero Long Tasks in it.
function laneTraceAggregate(reports) {
  const traces = reports.map((report) => report.scenarios[0].laneTrace);
  const statuses = [...new Set(traces.map((trace) => trace.status))];
  if (statuses.length !== 1) throw new Error("background samples disagree on lane-trace availability");
  const samples = traces.map((trace, index) => ({
    run: index + 1,
    status: trace.status,
    reason: trace.reason == null ? null : trace.reason,
    idleLongTasks: trace.idle.longTasks,
    laneAttributed: trace.status === "active" ? trace.idle.laneAttributed : null,
    unattributed: trace.status === "active" ? trace.idle.unattributed : null,
    laneRunCount: trace.status === "active" ? trace.idle.laneRunCount : null,
    droppedRuns: trace.status === "active" ? trace.droppedRuns : null,
    coordinatorReplaced: trace.status === "active" ? trace.coordinatorReplaced : null,
    lanes: trace.status === "active" ? trace.idle.lanes : null,
    buckets: trace.idle && trace.idle.buckets ? trace.idle.buckets : null,
    indexPhases: trace.idle && trace.idle.indexPhases ? trace.idle.indexPhases : null,
    profileClock: trace.profileClock || null,
  }));
  const phaseNames = ["pre-index", "post-index", "unknown"];
  const indexPhases = Object.fromEntries(phaseNames.map((phase) => {
    const counts = traces.map((trace) => Number(trace.idle && trace.idle.indexPhases && trace.idle.indexPhases[phase] && trace.idle.indexPhases[phase].longTaskCount || 0));
    const bucketIds = [...new Set(traces.flatMap((trace) => Object.keys(trace.idle && trace.idle.indexPhases && trace.idle.indexPhases[phase] && trace.idle.indexPhases[phase].byBucket || {})))].sort();
    const buckets = Object.fromEntries(bucketIds.map((bucket) => [bucket, numericSummary(traces.map((trace) => Number(trace.idle && trace.idle.indexPhases && trace.idle.indexPhases[phase] && trace.idle.indexPhases[phase].byBucket && trace.idle.indexPhases[phase].byBucket[bucket] || 0)))]));
    return [phase, { longTasks: numericSummary(counts), buckets }];
  }));
  if (statuses[0] !== "active") {
    const bucketIds = [...new Set(traces.flatMap((trace) => Object.keys((trace.idle && trace.idle.buckets) || {})))].sort();
    if (!bucketIds.length) return { status: statuses[0], minimumRunMs: traces[0].minimumRunMs, samples, lanes: {}, buckets: {}, indexPhases };
    const buckets = Object.fromEntries(bucketIds.map((bucket) => {
      const rows = traces.map((trace) => ((trace.idle && trace.idle.buckets) || {})[bucket] || { longTasks: 0, totalMs: 0, maxMs: 0, sampledMs: 0 });
      return [bucket, {
        longTasks: numericSummary(rows.map((row) => Number(row.longTasks))),
        totalMs: numericSummary(rows.map((row) => Number(row.totalMs))),
        maxMs: numericSummary(rows.map((row) => Number(row.maxMs))),
        sampledMs: numericSummary(rows.map((row) => Number(row.sampledMs))),
      }];
    }).sort((a, b) => b[1].longTasks.median - a[1].longTasks.median || b[1].totalMs.median - a[1].totalMs.median || a[0].localeCompare(b[0])));
    return { status: statuses[0], minimumRunMs: traces[0].minimumRunMs, samples, lanes: {}, buckets, indexPhases };
  }
  const laneIds = [...new Set(traces.flatMap((trace) => [...Object.keys(trace.idle.lanes || {}), ...Object.keys(trace.idle.laneAttributed.byLane || {})]))].sort();
  const lanes = Object.fromEntries(laneIds.map((lane) => {
    const rows = traces.map((trace) => trace.idle.lanes[lane] || { runs: 0, totalMs: 0, maxMs: 0, over50Ms: 0 });
    const longTasks = traces.map((trace) => Number((trace.idle.laneAttributed.byLane || {})[lane] || 0));
    return [lane, {
      runs: numericSummary(rows.map((row) => Number(row.runs))),
      totalMs: numericSummary(rows.map((row) => Number(row.totalMs))),
      maxMs: numericSummary(rows.map((row) => Number(row.maxMs))),
      over50Ms: numericSummary(rows.map((row) => Number(row.over50Ms))),
      longTasks: numericSummary(longTasks),
    }];
  }).sort((a, b) => b[1].totalMs.median - a[1].totalMs.median || a[0].localeCompare(b[0])));
  const bucketIds = [...new Set(traces.flatMap((trace) => Object.keys(trace.idle.buckets || {})))].sort();
  const buckets = Object.fromEntries(bucketIds.map((bucket) => {
    const rows = traces.map((trace) => (trace.idle.buckets || {})[bucket] || { longTasks: 0, totalMs: 0, maxMs: 0, sampledMs: 0 });
    return [bucket, {
      longTasks: numericSummary(rows.map((row) => Number(row.longTasks))),
      totalMs: numericSummary(rows.map((row) => Number(row.totalMs))),
      maxMs: numericSummary(rows.map((row) => Number(row.maxMs))),
      sampledMs: numericSummary(rows.map((row) => Number(row.sampledMs))),
    }];
  }).sort((a, b) => b[1].longTasks.median - a[1].longTasks.median || b[1].totalMs.median - a[1].totalMs.median || a[0].localeCompare(b[0])));
  return { status: "active", minimumRunMs: traces[0].minimumRunMs, samples, lanes, buckets, indexPhases };
}

function aggregateBackgroundReports(reports, frozenInput) {
  const identity = assertComparableBackgroundReports(reports);
  const samples = reports.map((report, index) => backgroundSample(report, index + 1));
  const nonMetricSampleFields = new Set([
    "run",
    "enabledPluginCount",
    "expectedPluginCount",
    "loadedPluginCount",
    "completeIndexEligible",
    "settleMs",
    "indexReadiness",
    "idleLongTaskMaxMs",
  ]);
  const metricNames = Object.keys(samples[0]).filter((name) => !nonMetricSampleFields.has(name));
  const measurements = Object.fromEntries(metricNames.map((name) => [name, metricSummary(name, samples.map((sample) => sample[name]))]));
  const first = reports[0];
  return {
    schemaVersion: 1,
    tool: "obsidian-perf-background-repeat",
    mode: "background-only",
    generatedAt: new Date().toISOString(),
    sampleCount: reports.length,
    sharedIdentity: identity,
    inputIdentity: {
      effectiveDay: first.input.effectiveDay,
      fingerprint: first.input.fingerprint,
      sourceConfigurationFingerprint: first.input.sourceConfigurationFingerprint,
      configurationFingerprint: first.input.configurationFingerprint,
      profileFixtureFingerprint: first.input.profileFixtureFingerprint,
    },
    frozenInput,
    provenance: first.provenance,
    loadGate: { threshold: MAX_LOAD, consecutiveChecks: REQUIRED_LOW_LOAD_CHECKS, intervalMs: LOAD_CHECK_INTERVAL_MS },
    runs: reports.map((report, index) => ({ run: index + 1, generatedAt: report.generatedAt, elapsedMs: report.elapsedMs })),
    samples,
    measurements,
    indexMilestones: indexMilestoneAggregate(reports),
    instrumentation: { incomplete: first.scenarios[0].instrumentation.incomplete, longTasksSupported: first.scenarios[0].longTasks.supported },
    ...(isLaneTraced(first) ? { laneTrace: laneTraceAggregate(reports) } : {}),
    privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
  };
}

function laneTraceAggregateMarkdown(trace, fmt) {
  const lines = ["", "## Lane trace (idle window)", ""];
  lines.push(...indexPhaseAggregateMarkdown(trace.indexPhases, fmt));
  if (trace.status !== "active") {
    const reasons = [...new Set(trace.samples.map((sample) => sample.reason || "unknown"))].join(", ");
    lines.push(`Lane trace unavailable in every sample (${reasons}); idleLongTaskCount is still measured and laneLongTaskCount is n/a.`, "");
    const unavailableBuckets = Object.entries(trace.buckets || {});
    if (unavailableBuckets.length) {
      lines.push("Subsystem buckets are still recorded from the idle CPU profile; a bucket absent from a sample counts as zero.", "", "| Subsystem bucket | Long Tasks median | Long Tasks raw | Total ms median | Sampled ms median |", "| --- | ---: | --- | ---: | ---: |");
      for (const [bucket, row] of unavailableBuckets) {
        lines.push(`| ${bucket} | ${fmt(row.longTasks.median)} | ${row.longTasks.rawSamples.map(fmt).join(", ")} | ${fmt(row.totalMs.median)} | ${fmt(row.sampledMs.median)} |`);
      }
      lines.push("");
    }
    return lines;
  }
  lines.push(
    `A Long Task is lane-attributed when a traced lane run of at least ${trace.minimumRunMs} ms overlaps it. Per-lane values cover the idle window; a lane absent from a sample counts as zero.`,
    `Each idle Long Task is also bucketed to the sanitized subsystem sampled inside its interval; a bucket absent from a sample counts as zero.`,
    "",
    "| Lane | Runs median | Total ms median | Total ms p95 | Max ms p95 | Runs over 50 ms median | Long Tasks median | Long Tasks raw |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );
  for (const [lane, row] of Object.entries(trace.lanes)) {
    lines.push(`| ${lane} | ${fmt(row.runs.median)} | ${fmt(row.totalMs.median)} | ${fmt(row.totalMs.p95)} | ${fmt(row.maxMs.p95)} | ${fmt(row.over50Ms.median)} | ${fmt(row.longTasks.median)} | ${row.longTasks.rawSamples.map(fmt).join(", ")} |`);
  }
  const dropped = trace.samples.reduce((sum, sample) => sum + Number(sample.droppedRuns || 0), 0);
  const replaced = trace.samples.filter((sample) => sample.coordinatorReplaced).length;
  const shortOverlap = trace.samples.map((sample) => sample.unattributed.shortLaneOverlapCount).join(", ");
  lines.push("", `Unattributed idle Long Tasks overlapping only lane runs under ${trace.minimumRunMs} ms, per sample: ${shortOverlap}. Dropped runs: ${dropped}; samples whose coordinator was replaced: ${replaced}.`, "");
  const buckets = Object.entries(trace.buckets || {});
  if (buckets.length) {
    lines.push("### Subsystem buckets (idle Long Tasks by top CPU bucket)", "", "A bucket is a sanitized owner plus, for managed bob-plugins frames only, a function. Freshness memo work lands in bob-ledger-tools buckets.", "", "| Subsystem bucket | Long Tasks median | Long Tasks raw | Total ms median | Sampled ms median |", "| --- | ---: | --- | ---: | ---: |");
    for (const [bucket, row] of buckets) {
      lines.push(`| ${bucket} | ${fmt(row.longTasks.median)} | ${row.longTasks.rawSamples.map(fmt).join(", ")} | ${fmt(row.totalMs.median)} | ${fmt(row.sampledMs.median)} |`);
    }
    lines.push("");
  }
  return lines;
}

function indexPhaseAggregateMarkdown(indexPhases, fmt) {
  if (!indexPhases) return [];
  const lines = ["### Idle Long Tasks by index phase", "", "Each task is classified by its start time relative to the metadata-clean milestone; a task starting exactly at that milestone is post-index.", "", "| Index phase | Long Tasks median | Long Tasks raw |", "| --- | ---: | --- |"];
  for (const phase of ["pre-index", "post-index", "unknown"]) {
    const row = indexPhases[phase];
    if (row) lines.push(`| ${phase} | ${fmt(row.longTasks.median)} | ${row.longTasks.rawSamples.map(fmt).join(", ")} |`);
  }
  lines.push("", "| Index phase | Subsystem bucket | Long Tasks median | Long Tasks raw |", "| --- | --- | ---: | --- |");
  for (const phase of ["pre-index", "post-index", "unknown"]) {
    for (const [bucket, row] of Object.entries(indexPhases[phase] && indexPhases[phase].buckets || {})) {
      lines.push(`| ${phase} | ${bucket} | ${fmt(row.median)} | ${row.rawSamples.map(fmt).join(", ")} |`);
    }
  }
  return lines;
}

function indexMilestonesMarkdown(milestones, fmt) {
  if (!milestones) return [];
  const lines = ["", "## Index milestones (milliseconds from idle-window start)", "", "| Milestone | Median | p95 | Samples inside the window | Raw samples |", "| --- | ---: | ---: | ---: | --- |"];
  for (const [name, row] of Object.entries(milestones)) {
    lines.push(`| ${name} | ${fmt(row.median)} | ${fmt(row.p95)} | ${row.insideWindowSampleCount} | ${row.rawSamples.map(fmt).join(", ")} |`);
  }
  return lines;
}

function backgroundMarkdown(report, title = "Obsidian startup and background baseline") {
  const fmt = (value) => (value == null ? "n/a" : Number.isInteger(value) ? String(value) : Number(value).toFixed(3));
  const lines = [
    `# ${title}`,
    "",
    `Host: ${report.provenance.host}; fixture date: ${report.inputIdentity.effectiveDay}; samples: ${report.sampleCount}.`,
    `Input SHA-256: ${report.inputIdentity.fingerprint}; config SHA-256: ${report.inputIdentity.configurationFingerprint}.`,
    `Plugin source SHA: ${report.provenance.pluginSourceSha}; tool SHA-256: ${report.provenance.toolSourceSha256}; Bob SHA-256: ${report.provenance.bobExecutableSha256}.`,
    `Obsidian: ${report.provenance.obsidianVersion}; Bob: ${report.provenance.bobVersion}; idle requested: ${report.samples[0].idleWindowRequestedMs} ms.`,
    "Gesture measurements were not requested. This is a five-sample all-enabled startup and background baseline.",
    "P95 uses nearest rank; with five samples it is the maximum. CPU values are leaf-frame self time and Long Tasks are strictly over 50 ms.",
    "",
    "| Metric | Median | p95 | Raw samples in run order |",
    "| --- | ---: | ---: | --- |",
  ];
  for (const [metric, summary] of Object.entries(report.measurements)) {
    lines.push(`| ${metric} | ${fmt(summary.median)} | ${fmt(summary.p95)} | ${summary.rawSamples.map(fmt).join(", ")} |`);
  }
  lines.push(...indexMilestonesMarkdown(report.indexMilestones, fmt));
  if (report.laneTrace) lines.push(...laneTraceAggregateMarkdown(report.laneTrace, fmt).slice(0, -1));
  lines.push("", "## Plugin build hashes", "", "| Plugin | Manifest SHA-256 | main.js SHA-256 | Styles SHA-256 |", "| --- | --- | --- | --- |");
  for (const [id, hashes] of Object.entries(report.provenance.managedBuildHashes || {})) {
    lines.push(`| ${id} | ${hashes.manifest || "unavailable"} | ${hashes.main || "unavailable"} | ${hashes.styles || "unavailable"} |`);
  }
  lines.push("", `Load gate: 1-minute average below ${MAX_LOAD} for ${REQUIRED_LOW_LOAD_CHECKS} consecutive readings ${LOAD_CHECK_INTERVAL_MS / 1000} seconds apart.`, `Incomplete instrumentation: ${(report.instrumentation.incomplete || []).join(", ") || "none"}.`, "");
  return `${lines.join("\n")}\n`;
}

function comparisonSummary(first, second) {
  const rows = [];
  for (let scenarioIndex = 0; scenarioIndex < first.scenarios.length; scenarioIndex += 1) {
    const a = first.scenarios[scenarioIndex];
    const b = second.scenarios[scenarioIndex];
    for (const operation of a.operations.supported) {
      const firstStats = a.measurements.steadyState[operation].summary;
      const secondStats = b.measurements.steadyState[operation].summary;
      const delta = firstStats.medianMs === 0 ? null : Number(((secondStats.medianMs - firstStats.medianMs) / firstStats.medianMs * 100).toFixed(2));
      rows.push({ scenario: a.id, operation, run1: firstStats, run2: secondStats, medianDeltaPercent: delta });
    }
  }
  return rows;
}

function reportMarkdown(report) {
  return profiler.makeMarkdown(report);
}

function comparisonMarkdown(identity, rows, reports) {
  const lines = [
    "# Obsidian profiler repeat comparison",
    "",
    `Fixture date: ${identity["input.effectiveDay"]}; fixture fingerprint: ${identity["input.profileFixtureFingerprint"]}.`,
    `Input: ${identity["input.fingerprint"]}; config: ${identity["input.configurationFingerprint"]}; Bob: ${identity["provenance.bobVersion"]}; Obsidian: ${identity["provenance.obsidianVersion"]}.`,
    `Both matrices use ${RUNS} measured samples and ${WARMUPS} warmups. CPU and Long Task values include profiler and CDP overhead.`,
    "",
    "| Scenario | Operation | Run 1 median (ms) | Run 2 median (ms) | Median change |",
    "| --- | --- | ---: | ---: | ---: |",
  ];
  for (const row of rows) lines.push(`| ${row.scenario} | ${row.operation} | ${row.run1.medianMs.toFixed(2)} | ${row.run2.medianMs.toFixed(2)} | ${row.medianDeltaPercent == null ? "n/a" : `${row.medianDeltaPercent}%`} |`);
  lines.push("", "## Startup, idle, and Long Tasks", "");
  for (const report of reports) {
    lines.push(`### ${report.runLabel}`, "", "| Scenario | Cold process (ms) | Renderer reload (ms) | Idle CPU (ms) | Long Tasks >50 ms |", "| --- | ---: | ---: | ---: | ---: |");
    for (const scenario of report.report.scenarios) {
      const idle = (scenario.startup.idleCpuAttribution || []).reduce((sum, item) => sum + item.selfTimeMs, 0);
      lines.push(`| ${scenario.id} | ${scenario.startup.coldProcessLaunchMs.toFixed(2)} | ${scenario.startup.rendererReloadToPluginsReadyMs.toFixed(2)} | ${idle.toFixed(2)} | ${scenario.longTasks.overall.count} |`);
    }
    lines.push("");
  }
  const baseline = reports[0].report.scenarios.find((scenario) => scenario.id === "all-enabled");
  const ablated = reports[0].report.scenarios.find((scenario) => scenario.id === "without-metadata-menu-and-copy-chips");
  if (baseline && ablated) {
    const removed = baseline.enablement.enabledPluginIds.filter((id) => !ablated.enablement.enabledPluginIds.includes(id));
    lines.push("## Actual ablation", "", `The enabled-plugin difference from all-enabled to the ablation is: ${removed.join(", ") || "none"}. Absent-by-design plugins: ${ablated.enablement.absentByDesignIds.join(", ") || "none"}. This reports scenario composition only; it does not attribute a speedup to plugin removal.`, "");
  }
  lines.push("## Attribution and limitations", "", "CPU attribution is leaf-frame self time. The rows below show the first run's steady-state CPU totals by bucket; `unknown` remains explicitly unassigned.", "");
  for (const scenario of reports[0].report.scenarios) {
    const totals = new Map();
    for (const sample of scenario.cpuAttributionByWindow.filter((item) => item.phase === "steady-state")) {
      for (const bucket of sample.selfTime) totals.set(bucket.bucket, (totals.get(bucket.bucket) || 0) + bucket.selfTimeMs);
    }
    const ordered = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const total = ordered.reduce((sum, [, ms]) => sum + ms, 0);
    const unknown = totals.get("unknown") || 0;
    lines.push(`- **${scenario.id}:** ${ordered.slice(0, 8).map(([bucket, ms]) => `${bucket} ${ms.toFixed(2)} ms`).join(", ") || "no CPU samples"}; unknown ${total ? (unknown / total * 100).toFixed(1) : "0.0"}% by self time.`);
  }
  const variation = rows.map((row) => Math.abs(row.medianDeltaPercent || 0));
  lines.push("", `Largest absolute median difference across measured operations: ${Math.max(0, ...variation).toFixed(2)}%.`, "", "These measurements compare two runs on the same host and frozen input. They do not claim a product speedup or predict Mac memory-pressure behavior.", "");
  return `${lines.join("\n")}\n`;
}

function assertNoPrivateData(serialized, forbiddenValues) {
  const leaks = forbiddenValues.filter((value) => value && value.length > 2 && serialized.includes(value));
  if (leaks.length) throw new Error("sanitized reports contain a private path or fixture marker; no files were published");
}

function percentChange(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) return null;
  return Number((((after - before) / before) * 100).toFixed(2));
}

function assertSharedComparisonIdentity(baselineIdentity, finalIdentity) {
  const mismatches = BACKGROUND_COMPARISON_FIELDS.filter((field) => JSON.stringify(baselineIdentity[field]) !== JSON.stringify(finalIdentity[field]));
  if (mismatches.length) throw new Error(`matched background comparison does not share frozen input or tool provenance: ${mismatches.join(", ")}`);
  if (baselineIdentity["provenance.pluginSourceSha"] == null || finalIdentity["provenance.pluginSourceSha"] == null) {
    throw new Error("matched background comparison is missing plugin source SHAs");
  }
  return {
    shared: Object.fromEntries(BACKGROUND_COMPARISON_FIELDS.map((field) => [field, baselineIdentity[field]])),
    baselinePluginSha: baselineIdentity["provenance.pluginSourceSha"],
    finalPluginSha: finalIdentity["provenance.pluginSourceSha"],
  };
}

function backgroundComparisonReport(baselineAggregate, finalAggregate) {
  const identity = assertSharedComparisonIdentity(baselineAggregate.sharedIdentity, finalAggregate.sharedIdentity);
  const metrics = {};
  for (const name of Object.keys(baselineAggregate.measurements)) {
    const before = baselineAggregate.measurements[name];
    const after = finalAggregate.measurements[name];
    metrics[name] = {
      baseline: before,
      final: after,
      medianDeltaPercent: percentChange(before.median, after.median),
      p95DeltaPercent: percentChange(before.p95, after.p95),
    };
  }
  return {
    schemaVersion: 1,
    tool: "obsidian-perf-background-compare",
    generatedAt: new Date().toISOString(),
    sharedIdentity: identity.shared,
    baselinePluginSha: identity.baselinePluginSha,
    finalPluginSha: identity.finalPluginSha,
    baseline: { provenance: baselineAggregate.provenance, measurements: baselineAggregate.measurements, samples: baselineAggregate.samples },
    final: { provenance: finalAggregate.provenance, measurements: finalAggregate.measurements, samples: finalAggregate.samples },
    measurements: metrics,
    indexMilestones: { baseline: baselineAggregate.indexMilestones, final: finalAggregate.indexMilestones },
    acceptance: scoreBurstAcceptance(baselineAggregate, finalAggregate),
    ...(baselineAggregate.laneTrace || finalAggregate.laneTrace ? { laneTrace: { baseline: baselineAggregate.laneTrace || null, final: finalAggregate.laneTrace || null } } : {}),
    operationBudgets: {
      source: "npm test deterministic gates",
      coldScanPublicationsIndependentOfChunkCount: true,
      oneConfigReadPerStableFingerprint: true,
      oneSharedMinuteTimer: true,
      zeroHiddenMinuteWakeups: true,
      zeroInactiveChipWakeups: true,
      oneQueuedExecutionPerBurstLanePerRelease: true,
    },
    privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
  };
}

function backgroundComparisonMarkdown(report) {
  const fmt = (value) => (value == null ? "n/a" : Number.isInteger(value) ? String(value) : Number(value).toFixed(3));
  const delta = (value) => (value == null ? "n/a" : `${value}%`);
  const lines = [
    "# Plugin background matched comparison",
    "",
    `Fixture date: ${report.sharedIdentity["input.effectiveDay"]}; input SHA-256: ${report.sharedIdentity["input.fingerprint"]}.`,
    `Bob: ${report.sharedIdentity["provenance.bobVersion"]}; Obsidian: ${report.sharedIdentity["provenance.obsidianVersion"]}; tool SHA-256: ${report.sharedIdentity["provenance.toolSourceSha256"]}.`,
    `Baseline plugin SHA: ${report.baselinePluginSha}; final plugin SHA: ${report.finalPluginSha}.`,
    `Idle window: ${report.sharedIdentity["configuration.idleWindowMs"]} ms for both builds.`,
    "Five independent all-enabled background samples per build share one frozen snapshot, Bob executable, Obsidian, fixture date, and profiler tool.",
    "P95 uses nearest rank; with five samples it is the maximum. CPU values are leaf-frame self time and Long Tasks are strictly over 50 ms.",
    "Noisy or unchanged metrics are reported as measured. They do not weaken the deterministic npm test budgets.",
    "",
    "| Metric | Baseline median | Final median | Median change | Baseline p95 | Final p95 |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [name, row] of Object.entries(report.measurements)) {
    lines.push(`| ${name} | ${fmt(row.baseline.median)} | ${fmt(row.final.median)} | ${delta(row.medianDeltaPercent)} | ${fmt(row.baseline.p95)} | ${fmt(row.final.p95)} |`);
  }
  const acceptance = report.acceptance;
  lines.push("", "## Burst acceptance eligibility", "", `Scorer status: ${acceptance ? acceptance.status : "unavailable"}.`);
  if (acceptance) {
    for (const [side, eligibility] of [["Control", acceptance.baseline], ["Candidate", acceptance.final]]) {
      lines.push(`${side}: ${eligibility.eligibleSampleCount}/${eligibility.sampleCount} eligible; each sample requires complete index readiness, at least ${eligibility.requiredSettleMs} ms settling, and ${eligibility.requiredPluginCount} enabled/expected/loaded plugins.`);
      for (const sample of eligibility.samples) lines.push(`- ${side} sample ${sample.run}: ${sample.eligible ? "eligible" : "ineligible"}; settle ${sample.settleMs == null ? "n/a" : sample.settleMs + " ms"}; plugins enabled/expected/loaded ${sample.enabledPluginCount}/${sample.expectedPluginCount}/${sample.loadedPluginCount}; reasons ${sample.reasons.join(", ") || "none"}.`);
    }
    if (acceptance.targets) {
      lines.push("", "## Burst targets", "", "| Target | Result |", "| --- | --- |", ...Object.entries(acceptance.targets).map(([name, target]) => `| ${name} | ${target.pass ? "PASS" : "FAIL"} |`));
    } else {
      lines.push("", "Acceptance targets were not scored because at least one matched sample lacked required readiness or plugin evidence.");
    }
  }
  const milestoneNames = Object.keys(report.indexMilestones.baseline);
  lines.push("", "## Index milestones (milliseconds from idle-window start)", "", "| Milestone | Baseline median | Baseline p95 | Baseline samples inside window | Final median | Final p95 | Final samples inside window |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const name of milestoneNames) {
    const baseline = report.indexMilestones.baseline[name];
    const final = report.indexMilestones.final[name];
    lines.push(`| ${name} | ${fmt(baseline.median)} | ${fmt(baseline.p95)} | ${baseline.insideWindowSampleCount} | ${fmt(final.median)} | ${fmt(final.p95)} | ${final.insideWindowSampleCount} |`);
  }
  if (report.laneTrace) lines.push(...laneTraceComparisonMarkdown(report.laneTrace, fmt));
  lines.push(
    "",
    "## Deterministic operation budgets (npm test)",
    "",
    "- Cold scan publications are independent of chunk count (one not-ready, one complete).",
    "- One config read and one YAML parse per stable fingerprint.",
    "- One shared minute timer; hidden documents own no minute wakeups.",
    "- An inactive command-mode plugin produces zero status-chip timer wakeups.",
    "- Each burst lane executes once per quiet release.",
    "",
    "These counts are enforced in package tests. They are not inferred from noisy live CPU samples.",
    "",
  );
  return `${lines.join("\n")}\n`;
}

function laneTraceComparisonMarkdown(trace, fmt) {
  const describe = (side) => (!side ? "not traced" : side.status === "active" ? "active" : `unavailable (${[...new Set(side.samples.map((sample) => sample.reason || "unknown"))].join(", ")})`);
  const lines = ["", "## Lane trace (idle window)", "", `Baseline trace: ${describe(trace.baseline)}; final trace: ${describe(trace.final)}.`];
  const laneIds = [...new Set([...Object.keys((trace.baseline && trace.baseline.lanes) || {}), ...Object.keys((trace.final && trace.final.lanes) || {})])];
  const bucketIds = [...new Set([...Object.keys((trace.baseline && trace.baseline.buckets) || {}), ...Object.keys((trace.final && trace.final.buckets) || {})])].sort();
  const hasIndexPhases = Boolean((trace.baseline && trace.baseline.indexPhases) || (trace.final && trace.final.indexPhases));
  if (!laneIds.length && !bucketIds.length && !hasIndexPhases) return lines;
  const minimumRunMs = (trace.final && trace.final.minimumRunMs) || (trace.baseline && trace.baseline.minimumRunMs);
  if (laneIds.length) {
    lines.push(
      `A Long Task is lane-attributed when a traced lane run of at least ${minimumRunMs} ms overlaps it. A lane absent from a sample counts as zero.`,
      "",
      "| Lane | Baseline total ms median | Final total ms median | Baseline Long Tasks median | Final Long Tasks median | Final Long Tasks raw |",
      "| --- | ---: | ---: | ---: | ---: | --- |",
    );
    const value = (side, lane, field) => (side && side.lanes && side.lanes[lane] ? side.lanes[lane][field].median : null);
    for (const lane of laneIds) {
      const finalRow = trace.final && trace.final.lanes && trace.final.lanes[lane];
      lines.push(`| ${lane} | ${fmt(value(trace.baseline, lane, "totalMs"))} | ${fmt(value(trace.final, lane, "totalMs"))} | ${fmt(value(trace.baseline, lane, "longTasks"))} | ${fmt(value(trace.final, lane, "longTasks"))} | ${finalRow ? finalRow.longTasks.rawSamples.map(fmt).join(", ") : "n/a"} |`);
    }
  }
  if (bucketIds.length) {
    lines.push(
      "",
      "### Subsystem buckets (per-bucket Long Task medians and excess)",
      "",
      "A bucket is a sanitized owner plus, for managed bob-plugins frames only, a function. A bucket absent from a sample counts as zero; excess is final median minus baseline median.",
      "",
      "| Subsystem bucket | Baseline Long Tasks median | Final Long Tasks median | Excess (final minus baseline) | Final Long Tasks raw |",
      "| --- | ---: | ---: | ---: | --- |",
    );
    const bucketValue = (side, bucket) => (side && side.buckets && side.buckets[bucket] ? side.buckets[bucket].longTasks.median : null);
    for (const bucket of bucketIds) {
      const baseline = bucketValue(trace.baseline, bucket);
      const final = bucketValue(trace.final, bucket);
      const excess = baseline == null || final == null ? null : Number((final - baseline).toFixed(3));
      const finalRow = trace.final && trace.final.buckets && trace.final.buckets[bucket];
      lines.push(`| ${bucket} | ${fmt(baseline)} | ${fmt(final)} | ${fmt(excess)} | ${finalRow ? finalRow.longTasks.rawSamples.map(fmt).join(", ") : "n/a"} |`);
    }
  }
  if (hasIndexPhases) {
    lines.push("", "### Idle Long Tasks by index phase", "", "Each task is classified by its start time relative to the metadata-clean milestone; a task starting exactly at that milestone is post-index.", "", "| Index phase | Baseline median | Final median | Baseline bucket counts (median) | Final bucket counts (median) |", "| --- | ---: | ---: | --- | --- |");
    for (const phase of ["pre-index", "post-index", "unknown"]) {
      const before = trace.baseline && trace.baseline.indexPhases && trace.baseline.indexPhases[phase];
      const after = trace.final && trace.final.indexPhases && trace.final.indexPhases[phase];
      const describeBuckets = (row) => row ? Object.entries(row.buckets).map(([bucket, stats]) => `${bucket} ${fmt(stats.median)}`).join(", ") || "none" : "n/a";
      lines.push(`| ${phase} | ${fmt(before && before.longTasks.median)} | ${fmt(after && after.longTasks.median)} | ${describeBuckets(before)} | ${describeBuckets(after)} |`);
    }
  }
  return lines;
}

function matchedIdentityFor(report) {
  return Object.fromEntries(MATCHED_GESTURE_FIELDS.map((field) => [field, getPath(report, field)]));
}

function assertGestureMatrixIntegrity(report, label) {
  if (report.schemaVersion !== 1) throw new Error(`${label} must use report schema v1`);
  if (report.profileMode === "background-only") throw new Error(`${label} is a background profile, not a gesture matrix`);
  const expectedScenarios = support.SCENARIO_NAMES;
  if (!Array.isArray(report.scenarios) || JSON.stringify(report.scenarios.map((scenario) => scenario.id)) !== JSON.stringify(expectedScenarios)) {
    throw new Error(`${label} is missing the full scenario set`);
  }
  for (const scenario of report.scenarios) {
    for (const operation of scenario.operations.supported) {
      const row = scenario.measurements.steadyState[operation];
      if (!row || !Array.isArray(row.samplesMs) || row.samplesMs.length < RUNS || row.summary.count !== row.samplesMs.length) {
        throw new Error(`${label} has incomplete samples for ${scenario.id}/${operation}`);
      }
    }
  }
  const privacy = report.privacy || {};
  if (Object.values(privacy).some((value) => value !== false)) throw new Error(`${label} did not affirm all report privacy checks`);
}

function assertComparableMatchedReports(baseline, final) {
  const left = matchedIdentityFor(baseline);
  const right = matchedIdentityFor(final);
  const required = ["input.effectiveDay", "input.fingerprint", "input.configurationFingerprint", "input.profileFixtureFingerprint", "provenance.obsidianVersion", "provenance.bobExecutableSha256", "provenance.toolSourceSha256"];
  if (required.some((key) => left[key] == null || left[key] === "")) throw new Error("matched gesture matrices are missing required provenance fields");
  const mismatches = MATCHED_GESTURE_FIELDS.filter((field) => JSON.stringify(left[field]) !== JSON.stringify(right[field]));
  if (mismatches.length) throw new Error(`matched gesture matrices do not share provenance: ${mismatches.join(", ")}`);
  assertGestureMatrixIntegrity(baseline, "baseline matrix");
  assertGestureMatrixIntegrity(final, "final matrix");
  if (!baseline.provenance?.pluginSourceSha || !final.provenance?.pluginSourceSha) throw new Error("matched gesture comparison is missing plugin source SHAs");
  return left;
}

function listDifference(before, after) {
  const previous = new Set(before || []);
  const next = new Set(after || []);
  return {
    added: [...next].filter((id) => !previous.has(id)).sort(),
    removed: [...previous].filter((id) => !next.has(id)).sort(),
  };
}

function windowPrefix(scenarioId, operation) {
  return `${scenarioId}:${operation}:`;
}

function longTasksForOperation(scenario, operation) {
  const prefix = windowPrefix(scenario.id, operation);
  const byWindow = scenario.longTasks && scenario.longTasks.byWindow || {};
  const rows = Object.entries(byWindow).filter(([window]) => window.startsWith(prefix)).map(([, stats]) => stats);
  if (!rows.length) return { count: 0, totalMs: 0, maxMs: 0 };
  return {
    count: rows.reduce((sum, row) => sum + Number(row.count || 0), 0),
    totalMs: Number(rows.reduce((sum, row) => sum + Number(row.totalMs || 0), 0).toFixed(3)),
    maxMs: Math.max(0, ...rows.map((row) => Number(row.maxMs || 0))),
  };
}

function cpuTotalsForOperation(scenario, operation) {
  const prefix = windowPrefix(scenario.id, operation);
  const totals = new Map();
  for (const sample of scenario.cpuAttributionByWindow || []) {
    if (!String(sample.operation || "").startsWith(prefix)) continue;
    if (sample.phase && sample.phase !== "steady-state" && sample.phase !== "first-use") continue;
    for (const bucket of sample.selfTime || []) totals.set(bucket.bucket, (totals.get(bucket.bucket) || 0) + Number(bucket.selfTimeMs || 0));
  }
  const ordered = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const total = ordered.reduce((sum, [, ms]) => sum + ms, 0);
  const unknown = totals.get("unknown") || 0;
  return {
    topBuckets: ordered.slice(0, 8).map(([bucket, selfTimeMs]) => ({ bucket, selfTimeMs: Number(selfTimeMs.toFixed(3)) })),
    pluginBuckets: ordered.filter(([bucket]) => bucket.startsWith("plugin:")).map(([bucket, selfTimeMs]) => ({ bucket, selfTimeMs: Number(selfTimeMs.toFixed(3)) })),
    unknownSelfTimeMs: Number(unknown.toFixed(3)),
    totalSelfTimeMs: Number(total.toFixed(3)),
    unknownFraction: total ? Number((unknown / total).toFixed(4)) : 0,
  };
}

function measuredDelta(before, after) {
  return {
    baseline: before,
    final: after,
    delta: Number.isFinite(before) && Number.isFinite(after) ? Number((after - before).toFixed(3)) : null,
    deltaPercent: percentChange(before, after),
  };
}

function ablationDifference(report) {
  const allEnabled = report.scenarios.find((scenario) => scenario.id === "all-enabled");
  const ablated = report.scenarios.find((scenario) => scenario.id === "without-metadata-menu-and-copy-chips");
  if (!allEnabled || !ablated) return null;
  return {
    removedFromAllEnabled: allEnabled.enablement.enabledPluginIds.filter((id) => !ablated.enablement.enabledPluginIds.includes(id)),
    absentByDesignIds: ablated.enablement.absentByDesignIds || [],
  };
}

function matrixComparisonReport(baseline, final) {
  const sharedIdentity = assertComparableMatchedReports(baseline, final);
  const scenarios = baseline.scenarios.map((left, index) => {
    const right = final.scenarios[index];
    const operations = left.operations.supported.map((operation) => {
      const firstStats = left.measurements.steadyState[operation].summary;
      const secondStats = right.measurements.steadyState[operation].summary;
      const firstUseBefore = left.measurements.firstUseMs && left.measurements.firstUseMs[operation];
      const firstUseAfter = right.measurements.firstUseMs && right.measurements.firstUseMs[operation];
      return {
        operation,
        firstUseMs: measuredDelta(firstUseBefore, firstUseAfter),
        medianMs: measuredDelta(firstStats.medianMs, secondStats.medianMs),
        p95Ms: measuredDelta(firstStats.p95Ms, secondStats.p95Ms),
        longTasks: { baseline: longTasksForOperation(left, operation), final: longTasksForOperation(right, operation) },
        cpu: { baseline: cpuTotalsForOperation(left, operation), final: cpuTotalsForOperation(right, operation) },
      };
    });
    return {
      id: left.id,
      metadataIndexWaitMs: measuredDelta(left.startup.metadataIndexWaitMs, right.startup.metadataIndexWaitMs),
      longTasksOverall: { baseline: left.longTasks.overall, final: right.longTasks.overall },
      pluginSet: {
        enabled: listDifference(left.enablement.enabledPluginIds, right.enablement.enabledPluginIds),
        loaded: listDifference(left.enablement.loadedPluginIds, right.enablement.loadedPluginIds),
      },
      operations,
    };
  });
  return {
    schemaVersion: 1,
    tool: "obsidian-perf-matrix-compare",
    generatedAt: new Date().toISOString(),
    sharedIdentity,
    baselinePluginSha: baseline.provenance.pluginSourceSha,
    finalPluginSha: final.provenance.pluginSourceSha,
    baselineBuildHashes: baseline.provenance.managedBuildHashes || {},
    finalBuildHashes: final.provenance.managedBuildHashes || {},
    disclosures: [
      "Baseline-versus-final also includes concurrent bob-cli-s9.14/bob-cli-s9.16 work and unrelated features landed between the two SHAs.",
      "Per-plugin CPU attribution narrows that; per-editor causal claims rest on the synthetic A/B.",
      "This comparison never infers a speedup from the ablation scenarios.",
    ],
    pluginSetDifference: scenarios.map((scenario) => ({ scenario: scenario.id, ...scenario.pluginSet })),
    ablation: { baseline: ablationDifference(baseline), final: ablationDifference(final) },
    scenarios,
    privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
  };
}

function matrixComparisonMarkdown(report) {
  const fmt = (value) => (value == null || !Number.isFinite(value) ? "n/a" : Number.isInteger(value) ? String(value) : Number(value).toFixed(2));
  const delta = (value) => (value == null ? "n/a" : `${value}%`);
  const lines = [
    "# Obsidian profiler matched gesture comparison",
    "",
    `Fixture date: ${report.sharedIdentity["input.effectiveDay"]}; input SHA-256: ${report.sharedIdentity["input.fingerprint"]}.`,
    `Bob: ${report.sharedIdentity["provenance.bobVersion"]}; Obsidian: ${report.sharedIdentity["provenance.obsidianVersion"]}; tool SHA-256: ${report.sharedIdentity["provenance.toolSourceSha256"]}.`,
    `Baseline plugin SHA: ${report.baselinePluginSha}; final plugin SHA: ${report.finalPluginSha}.`,
    "One full three-scenario matrix per checkout shares frozen input, Bob, Obsidian, fixture date, and profiler tool. Plugin source SHA and managed build hashes may differ.",
    "CPU values are leaf-frame self time. Long Tasks are strictly over 50 ms. This comparison never infers a speedup from the ablation scenarios.",
    "",
    "| Scenario | Operation | First use baseline (ms) | First use final (ms) | First use change | Median baseline (ms) | Median final (ms) | Median change | p95 baseline (ms) | p95 final (ms) | p95 change |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const scenario of report.scenarios) {
    for (const row of scenario.operations) {
      lines.push(`| ${scenario.id} | ${row.operation} | ${fmt(row.firstUseMs.baseline)} | ${fmt(row.firstUseMs.final)} | ${delta(row.firstUseMs.deltaPercent)} | ${fmt(row.medianMs.baseline)} | ${fmt(row.medianMs.final)} | ${delta(row.medianMs.deltaPercent)} | ${fmt(row.p95Ms.baseline)} | ${fmt(row.p95Ms.final)} | ${delta(row.p95Ms.deltaPercent)} |`);
    }
  }
  lines.push("", "| Scenario | Operation | Long Tasks baseline | Long Tasks final | Unknown fraction baseline | Unknown fraction final |", "| --- | --- | ---: | ---: | ---: | ---: |");
  for (const scenario of report.scenarios) {
    for (const row of scenario.operations) {
      lines.push(`| ${scenario.id} | ${row.operation} | ${row.longTasks.baseline.count} | ${row.longTasks.final.count} | ${(row.cpu.baseline.unknownFraction * 100).toFixed(1)}% | ${(row.cpu.final.unknownFraction * 100).toFixed(1)}% |`);
    }
  }
  lines.push("", "| Scenario | metadataIndexWaitMs baseline | metadataIndexWaitMs final | Change |", "| --- | ---: | ---: | ---: |");
  for (const scenario of report.scenarios) {
    lines.push(`| ${scenario.id} | ${fmt(scenario.metadataIndexWaitMs.baseline)} | ${fmt(scenario.metadataIndexWaitMs.final)} | ${delta(scenario.metadataIndexWaitMs.deltaPercent)} |`);
  }
  lines.push("", "## Top attributed CPU buckets", "");
  for (const scenario of report.scenarios) {
    for (const row of scenario.operations) {
      const describe = (side) => (row.cpu[side].topBuckets.length ? row.cpu[side].topBuckets.map((bucket) => `${bucket.bucket} ${fmt(bucket.selfTimeMs)} ms`).join(", ") : "no CPU samples");
      lines.push(`- **${scenario.id}/${row.operation} baseline:** ${describe("baseline")}; unknown ${(row.cpu.baseline.unknownFraction * 100).toFixed(1)}%.`);
      lines.push(`- **${scenario.id}/${row.operation} final:** ${describe("final")}; unknown ${(row.cpu.final.unknownFraction * 100).toFixed(1)}%.`);
    }
  }
  lines.push("", "## Plugin-set difference", "");
  for (const row of report.pluginSetDifference) {
    const enabled = `enabled +${row.enabled.added.join(", ") || "none"} / -${row.enabled.removed.join(", ") || "none"}`;
    const loaded = `loaded +${row.loaded.added.join(", ") || "none"} / -${row.loaded.removed.join(", ") || "none"}`;
    lines.push(`- **${row.scenario}:** ${enabled}; ${loaded}.`);
  }
  const ablation = report.ablation && report.ablation.baseline;
  if (ablation) {
    lines.push("", "## Actual ablation", "", `The enabled-plugin difference from all-enabled to the ablation is: ${ablation.removedFromAllEnabled.join(", ") || "none"}. Absent-by-design plugins: ${ablation.absentByDesignIds.join(", ") || "none"}. This reports scenario composition only; it does not attribute a speedup to plugin removal.`, "");
  }
  lines.push("## Plugin build hashes", "", "| Plugin | Baseline main.js SHA-256 | Final main.js SHA-256 |", "| --- | --- | --- |");
  const pluginIds = [...new Set([...Object.keys(report.baselineBuildHashes), ...Object.keys(report.finalBuildHashes)])].sort();
  for (const id of pluginIds) {
    lines.push(`| ${id} | ${(report.baselineBuildHashes[id] && report.baselineBuildHashes[id].main) || "unavailable"} | ${(report.finalBuildHashes[id] && report.finalBuildHashes[id].main) || "unavailable"} |`);
  }
  lines.push("", "## Disclosures", "");
  for (const item of report.disclosures) lines.push(`- ${item}`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function publishedReportNames(backgroundOnly = false, compare = false) {
  if (backgroundOnly && compare) {
    return [
      "obsidian-perf-background-baseline.json", "obsidian-perf-background-baseline.md",
      "obsidian-perf-background-final.json", "obsidian-perf-background-final.md",
      "obsidian-perf-background-comparison.json", "obsidian-perf-background-comparison.md",
    ];
  }
  if (backgroundOnly) return [`${BACKGROUND_OUTPUT_STEM}.json`, `${BACKGROUND_OUTPUT_STEM}.md`];
  if (compare) {
    return [
      `${MATRIX_OUTPUT_STEM}-baseline.json`, `${MATRIX_OUTPUT_STEM}-baseline.md`,
      `${MATRIX_OUTPUT_STEM}-final.json`, `${MATRIX_OUTPUT_STEM}-final.md`,
      `${MATRIX_OUTPUT_STEM}-comparison.json`, `${MATRIX_OUTPUT_STEM}-comparison.md`,
    ];
  }
  return [
    `${OUTPUT_STEM}-1.json`, `${OUTPUT_STEM}-1.md`,
    `${OUTPUT_STEM}-2.json`, `${OUTPUT_STEM}-2.md`,
    `${OUTPUT_STEM}-comparison.json`, `${OUTPUT_STEM}-comparison.md`,
  ];
}

function assertOutputFilesAvailable(outputDir, backgroundOnly = false, compare = false) {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const names = publishedReportNames(backgroundOnly, compare);
  const files = names.map((name) => path.join(outputDir, name));
  const existing = files.filter((file) => fs.existsSync(file));
  if (existing.length) throw new Error("output directory already contains one or more repeat report files; choose a new directory");
  return files;
}

function writePublishedFiles(files, contents) {
  const created = [];
  try {
    for (let i = 0; i < files.length; i += 1) {
      fs.writeFileSync(files[i], contents[i], { flag: "wx", mode: 0o600 });
      created.push(files[i]);
    }
  } catch (error) {
    for (const file of created) fs.rmSync(file, { force: true });
    throw error;
  }
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitForStableLoad(options = {}) {
  const readLoad = options.readLoad || (() => os.loadavg()[0]);
  const sleepFor = options.sleep || sleep;
  const interval = options.intervalMs ?? LOAD_CHECK_INTERVAL_MS;
  const required = options.requiredChecks ?? REQUIRED_LOW_LOAD_CHECKS;
  const maxWait = options.maxWaitMs ?? MAX_LOAD_WAIT_MS;
  const deadline = Date.now() + maxWait;
  let consecutive = 0;
  while (Date.now() <= deadline) {
    const load = Number(readLoad());
    if (!Number.isFinite(load) || load < 0) throw new Error("host load could not be measured");
    consecutive = load < MAX_LOAD ? consecutive + 1 : 0;
    console.log(`Load gate: ${load.toFixed(2)}; low-load checks ${consecutive}/${required}.`);
    if (consecutive >= required) return { maxLoad: MAX_LOAD, checks: consecutive };
    if (Date.now() + interval > deadline) break;
    await sleepFor(interval);
  }
  throw new Error("host load did not remain below the repeat-run limit within 120 minutes");
}

function safePrivateRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bob-obsidian-perf-repeat-"));
  fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-repeat-owned"), "1\n", { mode: 0o600 });
  return root;
}

function cleanupPrivateRoot(root) {
  if (!root || !path.basename(root).startsWith("bob-obsidian-perf-repeat-")) return "repeat root ownership could not be verified";
  try {
    if (!fs.readFileSync(path.join(root, ".bob-obsidian-perf-repeat-owned"), "utf8").startsWith("1")) return "repeat root ownership marker is missing";
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    return fs.existsSync(root) ? "repeat root could not be removed" : null;
  } catch { return "repeat root could not be removed"; }
}

function validatePrerequisites(args) {
  for (const [name, file] of [["Bob executable", args.bobBinary], ["Obsidian executable", args.executable]]) {
    try { fs.accessSync(file, fs.constants.X_OK); } catch { throw new Error(`${name} is unavailable`); }
  }
  const probe = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "--", "true"], { encoding: "utf8", timeout: 10_000 });
  if (probe.status !== 0) throw new Error("bubblewrap with a private network namespace is required");
  const obsidian = spawnSync(args.executable, ["--help"], { encoding: "utf8", timeout: 20_000, maxBuffer: 1024 * 1024 });
  if (/unable to find Obsidian/i.test(`${obsidian.stdout || ""}\n${obsidian.stderr || ""}`)) throw new Error("pass the Obsidian Electron executable, not the CLI shim");
}

function launchMatrix(args, snapshot, reportPath, runLabel, pluginRoot = args.pluginRoot) {
  const profilerPath = path.join(repoRoot, "scripts", "obsidian-perf.cjs");
  const fixtureDate = args.fixtureDate;
  const argv = [
    "-a", process.execPath, "--experimental-websocket", profilerPath,
    "--vault", snapshot, "--bob-binary", args.bobBinary, "--executable", args.executable,
    "--output", reportPath,
    ...(args.backgroundOnly ? ["--background-only", "--idle-ms", String(args.idleMs)] : ["--runs", String(RUNS), "--warmups", String(WARMUPS)]),
    ...(args.laneTrace ? ["--lane-trace"] : []),
    "--fixture-date", fixtureDate,
    ...(pluginRoot ? ["--plugin-root", pluginRoot] : []),
  ];
  console.log(args.backgroundOnly
    ? `Starting background profile sample ${runLabel} of ${BACKGROUND_RUNS} (${args.idleMs} ms requested idle).`
    : `Starting full profiler matrix ${runLabel} (${RUNS} measured samples, ${WARMUPS} warmups).`);
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn("xvfb-run", argv, { cwd: repoRoot, stdio: "inherit", detached: true }); }
    catch (error) { reject(new Error(`profiler matrix ${runLabel} could not start (${error.code || "spawn-error"})`)); return; }
    let settled = false;
    const finish = async (error, value) => {
      if (settled) return;
      settled = true;
      child.removeListener("error", onError);
      child.removeListener("close", onClose);
      process.removeListener("SIGINT", onInterrupt);
      process.removeListener("SIGTERM", onTerminate);
      const stopError = await stopChild(child);
      if (stopError) reject(new Error(error ? `${error.message}; ${stopError}` : stopError));
      else if (error) reject(error);
      else resolve(value);
    };
    const onError = (error) => { void finish(new Error(`profiler matrix ${runLabel} could not start (${error.code || "spawn-error"})`)); };
    const onClose = (code, signal) => code === 0
      ? void finish(null, { code, signal })
      : void finish(new Error(`profiler matrix ${runLabel} failed (exit=${code == null ? "none" : code}, signal=${signal || "none"})`));
    const onInterrupt = () => { try { process.kill(-child.pid, "SIGINT"); } catch {} void finish(new Error("repeat profiling was interrupted by SIGINT")); };
    const onTerminate = () => { try { process.kill(-child.pid, "SIGTERM"); } catch {} void finish(new Error("repeat profiling was interrupted by SIGTERM")); };
    child.once("error", onError);
    child.once("close", onClose);
    process.once("SIGINT", onInterrupt);
    process.once("SIGTERM", onTerminate);
  });
}

async function stopChild(child) {
  if (!child || !child.pid) return null;
  const alive = () => {
    try { process.kill(-child.pid, 0); return true; }
    catch (error) { return Boolean(error && error.code === "EPERM"); }
  };
  const signal = (name) => { try { process.kill(-child.pid, name); } catch {} };
  if (alive() || (child.exitCode == null && child.signalCode == null)) signal("SIGTERM");
  const deadline = Date.now() + PROCESS_STOP_BOUND_MS / 2;
  while (Date.now() < deadline && (alive() || (child.exitCode == null && child.signalCode == null))) await sleep(100);
  if (alive() || (child.exitCode == null && child.signalCode == null)) signal("SIGKILL");
  const killDeadline = Date.now() + PROCESS_STOP_BOUND_MS / 2;
  while (Date.now() < killDeadline && (alive() || (child.exitCode == null && child.signalCode == null))) await sleep(100);
  return alive() || (child.exitCode == null && child.signalCode == null) ? "owned profiler process group did not exit within the cleanup bound" : null;
}

async function run(args) {
  const sourceVault = fs.realpathSync(args.vault);
  if (!fs.statSync(sourceVault).isDirectory()) throw new Error("source vault is not a directory");
  args.bobBinary = fs.realpathSync(args.bobBinary);
  args.executable = fs.realpathSync(args.executable);
  const outputDir = path.resolve(args.outputDir);
  const compare = Boolean(args.comparePluginRoot);
  const outputFiles = assertOutputFilesAvailable(outputDir, args.backgroundOnly, compare);
  validatePrerequisites(args);
  args.fixtureDate ||= profiler.dateStamp(new Date());
  if (args.comparePluginRoot) {
    args.pluginRoot = profiler.resolvePluginRoot(args.pluginRoot || repoRoot);
    args.comparePluginRoot = profiler.resolvePluginRoot(args.comparePluginRoot);
  } else if (args.pluginRoot) {
    args.pluginRoot = profiler.resolvePluginRoot(args.pluginRoot);
  }
  const root = safePrivateRoot();
  let error = null;
  try {
    const snapshot = path.join(root, "input");
    const frozen = profiler.prepareFrozenInput(sourceVault, root, args.fixtureDate, !args.backgroundOnly);
    if (frozen.vault !== snapshot) throw new Error("profiler frozen input path did not match the private repeat root");
    const frozenBefore = support.hashFiles(snapshot, () => true);
    const collectBackgroundRuns = async (pluginRoot, label) => {
      const runs = [];
      for (let index = 0; index < BACKGROUND_RUNS; index += 1) {
        await waitForStableLoad();
        const reportPath = path.join(root, `${label}-${index + 1}.json`);
        await launchMatrix(args, snapshot, reportPath, index + 1, pluginRoot);
        const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
        assertLaneTraceMode(report, args.laneTrace, `${label} sample ${index + 1}`);
        runs.push(report);
        const frozenAfter = support.hashFiles(snapshot, () => true);
        if (frozenBefore.sha256 !== frozenAfter.sha256 || frozenBefore.fileCount !== frozenAfter.fileCount) throw new Error(`frozen vault input changed during ${label} run ${index + 1}`);
      }
      return runs;
    };
    if (args.backgroundOnly && compare) {
      const baselineReports = await collectBackgroundRuns(args.pluginRoot, "baseline");
      const finalReports = await collectBackgroundRuns(args.comparePluginRoot, "final");
      const baseline = aggregateBackgroundReports(baselineReports, frozenBefore);
      const final = aggregateBackgroundReports(finalReports, frozenBefore);
      const comparison = backgroundComparisonReport(baseline, final);
      const outputs = [
        JSON.stringify(baseline, null, 2), backgroundMarkdown(baseline, "Obsidian startup and background baseline"),
        JSON.stringify(final, null, 2), backgroundMarkdown(final, "Obsidian startup and background final"),
        JSON.stringify(comparison, null, 2), backgroundComparisonMarkdown(comparison),
      ];
      const forbidden = [sourceVault, root, os.homedir(), os.tmpdir(), args.pluginRoot, args.comparePluginRoot, "PRIVATE_SYNTHETIC_OBSIDIAN_PERF_SENTINEL", "Bob profiler fixed sentence."];
      for (const content of outputs) assertNoPrivateData(content, forbidden);
      writePublishedFiles(outputFiles, outputs);
      console.log(`Published matched baseline and final background samples to ${outputDir}.`);
      return { files: outputFiles, comparison };
    }
    if (compare) {
      const collectMatrix = async (pluginRoot, label) => {
        await waitForStableLoad();
        const reportPath = path.join(root, `${label}.json`);
        await launchMatrix(args, snapshot, reportPath, label, pluginRoot);
        const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
        assertLaneTraceMode(report, args.laneTrace, `${label} matrix`);
        const markdown = fs.readFileSync(path.join(root, `${label}.md`), "utf8");
        const frozenAfter = support.hashFiles(snapshot, () => true);
        if (frozenBefore.sha256 !== frozenAfter.sha256 || frozenBefore.fileCount !== frozenAfter.fileCount) throw new Error(`frozen vault input changed during ${label} matrix`);
        return { report, markdown };
      };
      const baseline = await collectMatrix(args.pluginRoot, "baseline");
      const final = await collectMatrix(args.comparePluginRoot, "final");
      const identity = assertComparableMatchedReports(baseline.report, final.report);
      const comparison = matrixComparisonReport(baseline.report, final.report);
      const comparisonMd = matrixComparisonMarkdown(comparison);
      const forbidden = [sourceVault, root, os.homedir(), os.tmpdir(), args.pluginRoot, args.comparePluginRoot, "PRIVATE_SYNTHETIC_OBSIDIAN_PERF_SENTINEL", "Bob profiler fixed sentence."];
      const outputs = [
        JSON.stringify(baseline.report, null, 2), baseline.markdown,
        JSON.stringify(final.report, null, 2), final.markdown,
        JSON.stringify(comparison, null, 2), comparisonMd,
      ];
      for (const content of outputs) assertNoPrivateData(content, forbidden);
      writePublishedFiles(outputFiles, outputs);
      console.log(`Published matched baseline and final gesture matrices to ${outputDir}.`);
      return { files: outputFiles, identity, comparison };
    }
    const runs = [];
    const runCount = args.backgroundOnly ? BACKGROUND_RUNS : 2;
    for (let index = 0; index < runCount; index += 1) {
      await waitForStableLoad();
      const reportPath = path.join(root, `${args.backgroundOnly ? "background" : "matrix"}-${index + 1}.json`);
      await launchMatrix(args, snapshot, reportPath, index + 1);
      const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
      assertLaneTraceMode(report, args.laneTrace, `run ${index + 1}`);
      const markdownPath = path.join(root, `matrix-${index + 1}.md`);
      const markdown = fs.readFileSync(markdownPath, "utf8");
      runs.push({ runLabel: `Run ${index + 1}`, report, markdown });
      const frozenAfter = support.hashFiles(snapshot, () => true);
      if (frozenBefore.sha256 !== frozenAfter.sha256 || frozenBefore.fileCount !== frozenAfter.fileCount) throw new Error(`frozen vault input changed during run ${index + 1}`);
      if (index === 0) console.log("First sanitized report remains private until the repeat aggregate passes.");
    }
    if (args.backgroundOnly) {
      const reports = runs.map((item) => item.report);
      const aggregate = aggregateBackgroundReports(reports, frozenBefore);
      const markdown = backgroundMarkdown(aggregate);
      const forbidden = [sourceVault, root, os.homedir(), os.tmpdir(), "PRIVATE_SYNTHETIC_OBSIDIAN_PERF_SENTINEL", "Bob profiler fixed sentence."];
      const outputs = [JSON.stringify(aggregate, null, 2), markdown];
      for (const content of outputs) assertNoPrivateData(content, forbidden);
      writePublishedFiles(outputFiles, outputs);
      console.log(`Published five comparable background samples and their aggregate to ${outputDir}.`);
      return { files: outputFiles, identity: aggregate.sharedIdentity, measurements: aggregate.measurements };
    }
    const identity = assertComparableReports(runs[0].report, runs[1].report);
    const comparison = comparisonSummary(runs[0].report, runs[1].report);
    const comparisonReport = {
      schemaVersion: 1,
      tool: "obsidian-perf-repeat",
      generatedAt: new Date().toISOString(),
      sharedIdentity: identity,
      loadGate: { threshold: MAX_LOAD, consecutiveChecks: REQUIRED_LOW_LOAD_CHECKS, intervalMs: LOAD_CHECK_INTERVAL_MS },
      reports: runs.map((item) => ({ run: item.runLabel, generatedAt: item.report.generatedAt, elapsedMs: item.report.elapsedMs })),
      measurements: comparison,
      privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
    };
    const comparisonMd = comparisonMarkdown(identity, comparison, runs);
    const forbidden = [sourceVault, root, os.homedir(), os.tmpdir(), "PRIVATE_SYNTHETIC_OBSIDIAN_PERF_SENTINEL", "Bob profiler fixed sentence."];
    const outputs = [
      JSON.stringify(runs[0].report, null, 2), runs[0].markdown,
      JSON.stringify(runs[1].report, null, 2), runs[1].markdown,
      JSON.stringify(comparisonReport, null, 2), comparisonMd,
    ];
    for (const content of outputs) assertNoPrivateData(content, forbidden);
    writePublishedFiles(outputFiles, outputs);
    console.log(`Published two comparable matrices and their comparison to ${outputDir}.`);
    return { files: outputFiles, identity, comparison };
  } catch (caught) {
    error = caught;
    throw caught;
  } finally {
    const cleanupError = cleanupPrivateRoot(root);
    if (cleanupError && !error) throw new Error(cleanupError);
    if (cleanupError && error) console.error(cleanupError);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return 0; }
  await run(args);
  return 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    const safe = support.sanitizeReport(String(error && error.message || "repeat profiler failed"), [os.homedir(), os.tmpdir(), "/tmp"]);
    console.error(`repeat profiler failed; no reports were published (${safe})`);
    process.exitCode = 1;
  });
}

module.exports = {
  BACKGROUND_IDLE_MS,
  BACKGROUND_COMPARISON_FIELDS,
  BACKGROUND_RUNS,
  acceptanceReadiness,
  HELP,
  IDENTITY_FIELDS,
  MATCHED_GESTURE_FIELDS,
  MATRIX_OUTPUT_STEM,
  MAX_LOAD,
  RUNS,
  SHARED_COMPARISON_FIELDS,
  WARMUPS,
  assertComparableReports,
  assertComparableBackgroundReports,
  assertComparableMatchedReports,
  assertLaneTraceMode,
  assertNoPrivateData,
  assertSharedComparisonIdentity,
  aggregateBackgroundReports,
  backgroundComparisonMarkdown,
  backgroundComparisonReport,
  backgroundMarkdown,
  backgroundSample,
  cleanupPrivateRoot,
  comparisonMarkdown,
  comparisonSummary,
  identityFor,
  laneTraceAggregate,
  matrixComparisonMarkdown,
  matrixComparisonReport,
  parseArgs,
  pluginSelfTime,
  publishedReportNames,
  scoreBurstAcceptance,
  stopChild,
  waitForStableLoad,
};
