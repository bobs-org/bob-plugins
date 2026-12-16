// Shared SnapshotService, sheet reads. `bob snapshots show` prints one kept
// file's verified bytes and `bob snapshots diff -f json` compares two texts of
// a subject. Only an open version sheet asks (when it opens, steps, changes
// view, or expands a record); no paint ever does. Both read kept bytes and
// write nothing. `snapshot_diff_v1` gates every comparison.
const SNAPSHOT_SERVICE_DIFF_CAPABILITY = "snapshot_diff_v1";
const SNAPSHOT_SERVICE_READ_TIMEOUT_MS = 30000;
const SNAPSHOT_SERVICE_DIFF_ENGINES = Object.freeze(["prose", "words", "text", "records"]);

function snapshotServiceShowArgs(notePath, versionId, options = {}) {
  const args = ["snapshots", "show", notePath, versionId];
  const file = snapshotServicePath(options.file);
  if (file) args.push("-F", file);
  return args;
}

// FROM defaults to bob's `latest`; no TO compares with the live note, and
// `stdin` (a single-file subject's unsaved buffer) stands in for it.
function snapshotServiceDiffArgs(notePath, options = {}) {
  const args = ["snapshots", "diff", notePath];
  const from = typeof options.from === "string" ? options.from.trim() : "";
  const to = typeof options.to === "string" ? options.to.trim() : "";
  if (from) args.push(from);
  if (to) args.push(to);
  if (!to && typeof options.stdin === "string") args.push("-s");
  args.push("-f", "json");
  return args;
}

// bob's refusal line, without its `bob snapshots show:` prefix.
function snapshotServiceStderrMessage(stderr, fallback) {
  const line = String(stderr || "").split(/\r?\n/).map((part) => part.trim())
    .find((part) => part && !part.startsWith("{")) || "";
  return line.replace(/^bob snapshots(?: [a-z]+)?:\s*/i, "") || fallback;
}

function snapshotServiceDecodeShow(stdout, outcome = {}) {
  if (outcome.exitCode === 0) return { ok: true, text: String(stdout ?? "") };
  return {
    ok: false,
    code: outcome.exitCode === 2 ? "refused" : "show-failed",
    message: snapshotServiceStderrMessage(outcome.stderr, "bob could not read this kept version."),
  };
}

// The `snapshot_diff_v1` envelope, checked; the sheet decodes each engine.
function snapshotServiceDecodeDiff(stdout, outcome = {}) {
  let value = null;
  try {
    value = JSON.parse(String(stdout || ""));
  } catch (_) {
    return {
      ok: false,
      code: "bad-json",
      message: snapshotServiceStderrMessage(outcome.stderr, "bob returned a comparison that is not JSON."),
    };
  }
  if (!snapshotServiceObject(value) || value.command !== "snapshots.diff" || value.schema_version !== 1) {
    return { ok: false, code: "schema-mismatch", message: "bob returned an unsupported comparison." };
  }
  if (snapshotServiceObject(value.error)) {
    return {
      ok: false,
      code: typeof value.error.code === "string" && value.error.code ? value.error.code : "refused",
      message: typeof value.error.message === "string" && value.error.message
        ? value.error.message : "bob could not compare these versions.",
    };
  }
  if (!Array.isArray(value.capabilities) || !value.capabilities.includes(SNAPSHOT_SERVICE_DIFF_CAPABILITY)) {
    return { ok: false, code: "capability-missing", message: "Comparing versions needs a bob that reports snapshot_diff_v1." };
  }
  if (!SNAPSHOT_SERVICE_DIFF_ENGINES.includes(value.engine)) {
    return { ok: false, code: "bad-shape", message: "bob returned a comparison this plugin can't read." };
  }
  return { ok: true, report: value };
}

class BobLedgerToolsSnapshotReadsMixin {
  // True when the cached list says this bob can compare versions. Never spawns.
  snapshotServiceCanCompare() {
    try {
      const capabilities = this.snapshotServiceReadable?.()?.capabilities;
      return Array.isArray(capabilities) && capabilities.includes(SNAPSHOT_SERVICE_DIFF_CAPABILITY);
    } catch (_) {
      return false;
    }
  }

  async snapshotServiceReadGate() {
    const refused = typeof this.snapshotServiceGate === "function"
      ? await this.snapshotServiceGate()
      : { code: "unavailable", message: "Snapshots need Bob Ledger Tools." };
    return refused ? { ok: false, code: refused.code || "unavailable", message: refused.message || "Snapshots are unavailable." } : null;
  }

  // One kept file's exact text: NOTE's page (or the subject note), or the
  // kept file `file` names, such as an album record.
  async snapshotServiceShow(note, versionId, options = {}) {
    const notePath = snapshotServiceNotePath(note);
    const id = typeof versionId === "string" ? versionId.trim() : "";
    if (!notePath || !id) return { ok: false, code: "bad-request", message: "A note and a kept version are required." };
    const refused = await this.snapshotServiceReadGate();
    if (refused) return refused;
    return snapshotServiceSpawnCapture(
      this.snapshotServiceBob(options), snapshotServiceShowArgs(notePath, id, options), this.snapshotServiceVaultPath(),
      { timeout: SNAPSHOT_SERVICE_READ_TIMEOUT_MS, childProcess: options.childProcess, decode: snapshotServiceDecodeShow },
    );
  }

  // `snapshot_diff_v1` for NOTE: `from` and `to` name kept versions; with no
  // `to`, the live note (or `stdin`, an unsaved buffer) is compared.
  async snapshotServiceDiff(note, options = {}) {
    const notePath = snapshotServiceNotePath(note);
    if (!notePath) return { ok: false, code: "bad-request", message: "A note is required." };
    const hasStdin = typeof options.stdin === "string";
    const to = typeof options.to === "string" ? options.to.trim() : "";
    if (hasStdin && to) {
      return { ok: false, code: "bad-request", message: "A live buffer cannot be compared with a second kept version." };
    }
    const refused = await this.snapshotServiceReadGate();
    if (refused) return refused;
    if (!this.snapshotServiceCanCompare()) {
      return { ok: false, code: "unsupported", message: "Comparing versions needs a newer bob." };
    }
    return snapshotServiceSpawnCapture(
      this.snapshotServiceBob(options), snapshotServiceDiffArgs(notePath, options), this.snapshotServiceVaultPath(),
      {
        timeout: SNAPSHOT_SERVICE_READ_TIMEOUT_MS,
        childProcess: options.childProcess,
        input: hasStdin ? options.stdin : "",
        decode: snapshotServiceDecodeDiff,
      },
    );
  }
}
