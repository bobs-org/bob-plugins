const os = require("node:os");
const { performance } = require("node:perf_hooks");

const REFERENCE_CPU_MHZ = 3000;

function cpuClockSource() {
  return typeof process.threadCpuUsage === "function" ? "threadCpuUsage" : "process.cpuUsage";
}

function cpuTimeMs() {
  const usage =
    typeof process.threadCpuUsage === "function" ? process.threadCpuUsage() : process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

function sampleCpuWork(makeRun, { warmups = 3, samples = 7 } = {}) {
  for (let index = 0; index < warmups; index += 1) {
    makeRun()();
  }

  const cpuSamples = [];
  const wallSamples = [];
  for (let index = 0; index < samples; index += 1) {
    const run = makeRun();
    const cpuStart = cpuTimeMs();
    const wallStart = performance.now();
    run();
    wallSamples.push(performance.now() - wallStart);
    cpuSamples.push(cpuTimeMs() - cpuStart);
  }
  return { cpuSamples, wallSamples };
}

function sampleWallWork(makeRun, { warmups = 3, samples = 7 } = {}) {
  for (let index = 0; index < warmups; index += 1) {
    makeRun()();
  }

  const wallSamples = [];
  const results = [];
  for (let index = 0; index < samples; index += 1) {
    const run = makeRun();
    const wallStart = performance.now();
    results.push(run());
    wallSamples.push(performance.now() - wallStart);
  }
  return { wallSamples, results };
}

function cpuSpeedCalibration() {
  let speedMHz = null;
  try {
    const measured = Number(os.cpus()[0]?.speed);
    if (Number.isFinite(measured) && measured > 0) speedMHz = measured;
  } catch (error) {
    // CPU metadata is diagnostic and budget-scaling input only.
  }

  const scale = speedMHz == null ? 1 : Math.min(2, Math.max(1, REFERENCE_CPU_MHZ / speedMHz));
  return { scale, speedMHz, referenceMHz: REFERENCE_CPU_MHZ };
}

function retryOnceWithCalibration(sample, passes, { calibrate = cpuSpeedCalibration } = {}) {
  const primary = sample();
  if (passes(primary, 1)) {
    return { primary, retry: null, calibration: null, passed: true };
  }

  const measuredCalibration = calibrate();
  const calibration = {
    ...measuredCalibration,
    scale: Math.min(2, Math.max(1, Number(measuredCalibration?.scale) || 1)),
  };
  const retry = sample();
  return {
    primary,
    retry,
    calibration,
    passed: passes(retry, calibration.scale),
  };
}

function isWithinCpuBudget(samples, budgetMs) {
  return samples.length > 0 && Math.min(...samples) < budgetMs;
}

function hostLoad() {
  try {
    return `${os.loadavg().map((value) => value.toFixed(1)).join("/")} on ${os.cpus().length} cpus`;
  } catch (error) {
    return "n/a";
  }
}

function cpuBudgetDiagnostic(name, cpuSamples, wallSamples, budgetMs, retry = null) {
  const cpuMs = Math.min(...cpuSamples);
  const wallMs = Math.min(...wallSamples);
  const retryDiagnostic = retry
    ? `; retry best ${Math.min(...retry.cpuSamples).toFixed(2)} ms CPU` +
      ` (samples ${retry.cpuSamples.map((sample) => sample.toFixed(2)).join(", ")} ms CPU;` +
      ` wall ${retry.wallSamples.map((sample) => sample.toFixed(2)).join(", ")} ms;` +
      ` budget ${retry.budgetMs.toFixed(1)} ms; calibration ${retry.calibration.speedMHz ?? "n/a"} MHz` +
      ` ×${retry.calibration.scale.toFixed(2)})`
    : "";
  return (
    `${name} took ${cpuMs.toFixed(2)} ms CPU` +
    ` (best of ${cpuSamples.length}: ${cpuSamples.map((sample) => sample.toFixed(2)).join(", ")} ms CPU;` +
    ` wall best ${wallMs.toFixed(2)} ms of ${wallSamples.map((sample) => sample.toFixed(2)).join(", ")} ms;` +
    ` budget ${budgetMs} ms${retryDiagnostic}; clock ${cpuClockSource()}; load ${hostLoad()})`
  );
}

function wallBudgetDiagnostic(name, wallSamples, budgetMs, retry = null) {
  const retryDiagnostic = retry
    ? `; retry best ${Math.min(...retry.wallSamples).toFixed(2)} ms` +
      ` (samples ${retry.wallSamples.map((sample) => sample.toFixed(2)).join(", ")} ms;` +
      ` budget ${retry.budgetMs.toFixed(1)} ms; calibration ${retry.calibration.speedMHz ?? "n/a"} MHz` +
      ` ×${retry.calibration.scale.toFixed(2)})`
    : "";
  return (
    `${name} took ${Math.min(...wallSamples).toFixed(2)} ms` +
    ` (best of ${wallSamples.length}: ${wallSamples.map((sample) => sample.toFixed(2)).join(", ")} ms;` +
    ` budget ${budgetMs} ms${retryDiagnostic}; load ${hostLoad()})`
  );
}

module.exports = {
  cpuBudgetDiagnostic,
  cpuClockSource,
  cpuSpeedCalibration,
  cpuTimeMs,
  isWithinCpuBudget,
  retryOnceWithCalibration,
  sampleCpuWork,
  sampleWallWork,
  wallBudgetDiagnostic,
};
