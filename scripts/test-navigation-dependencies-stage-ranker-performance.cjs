const assert = require("node:assert/strict");
const test = require("node:test");
const {
  cpuBudgetDiagnostic,
  cpuClockSource,
  cpuTimeMs,
  isWithinCpuBudget,
  retryOnceWithCalibration,
  sampleCpuWork,
} = require("./cpu-work-perf-support.cjs");
const { dependencyStageRank } = require("./navigation-dependencies-stage-harness.cjs");

test("stage ranker filters 1,000 synthetic tasks under 16 ms per keystroke", (t) => {
  const pool = [];
  for (let i = 0; i < 1000; i += 1) {
    pool.push({
      text: `Synthetic task number ${i} with searchable words`,
      route: i % 2 === 0 ? "cash" : "body",
      blockId: `synthetic-${i}`,
      section: null,
    });
  }

  let ranked = [];
  const measurement = retryOnceWithCalibration(
    () =>
      sampleCpuWork(() => () => {
        ranked = dependencyStageRank(pool, "synthetic cash");
        return ranked;
      }),
    (samples, scale) => isWithinCpuBudget(samples.cpuSamples, 16 * scale),
  );
  const retry = measurement.retry
    ? {
        ...measurement.retry,
        budgetMs: 16 * measurement.calibration.scale,
        calibration: measurement.calibration,
      }
    : null;

  assert.ok(ranked.length > 0, "synthetic pool matches");
  assert.ok(
    measurement.passed,
    cpuBudgetDiagnostic(
      "filtering 1,000 tasks",
      measurement.primary.cpuSamples,
      measurement.primary.wallSamples,
      16,
      retry,
    ),
  );
  if (measurement.retry) {
    t.diagnostic(
      cpuBudgetDiagnostic(
        "filtering 1,000 tasks retry",
        measurement.primary.cpuSamples,
        measurement.primary.wallSamples,
        16,
        retry,
      ),
    );
  }
});

// The thread CPU clock can prove a parked thread does not consume the budget.
// The process-wide fallback skips that absolute assertion because it can include
// work from other threads; the perf node itself runs in the serial test stage.
test("ranker cpu clock charges cpu work, not descheduling", () => {
  const parkedStart = cpuTimeMs();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const parkedCpuMs = cpuTimeMs() - parkedStart;
  if (cpuClockSource() === "threadCpuUsage") {
    assert.ok(
      parkedCpuMs < 16,
      `50 ms parked sleep charged ${parkedCpuMs.toFixed(2)} ms CPU (budget 16 ms)`,
    );
  }

  let accumulator = 0;
  const spinStart = cpuTimeMs();
  const wallDeadline = Date.now() + 15000;
  let spinCpuMs = 0;
  while (spinCpuMs < 25) {
    for (let i = 0; i < 100000; i += 1) {
      accumulator += Math.sqrt(i % 97);
    }
    spinCpuMs = cpuTimeMs() - spinStart;
    assert.ok(Date.now() < wallDeadline, "cpu spin exceeded 15 s wall time");
  }
  assert.ok(accumulator > 0, "spin work ran");
  assert.ok(
    spinCpuMs > 16,
    `spin burned ${spinCpuMs.toFixed(2)} ms CPU but stayed under the 16 ms budget`,
  );
});

test("ranker gate rejects an injected 3x-budget slowdown after one retry", () => {
  const measurement = retryOnceWithCalibration(
    () =>
      sampleCpuWork(
        () => () => {
          const start = cpuTimeMs();
          let elapsed = 0;
          let work = 0;
          while (elapsed < 48) {
            for (let i = 0; i < 10000; i += 1) work += Math.sqrt(i % 97);
            elapsed = cpuTimeMs() - start;
          }
          return work;
        },
        { warmups: 0, samples: 1 },
      ),
    (samples, scale) => isWithinCpuBudget(samples.cpuSamples, 16 * scale),
    { calibrate: () => ({ scale: 2, speedMHz: 1500, referenceMHz: 3000 }) },
  );

  assert.equal(measurement.calibration.scale, 2, "retry scale is capped at 2x");
  assert.equal(measurement.passed, false, "48 ms work still exceeds the 32 ms retry budget");
});
