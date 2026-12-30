// The whole buffer and its line belong to the same editor snapshot.
const CAPTURE_DRAFT_OMISSIONS = new Set([
  "subtask", "dropped_req", "carried_req", "code_block", "empty_drawer",
]);

function decodeCaptureDraft(stdout, exitCode, line) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { ok: false, code: "unsupported", message: "update bob to copy a capture draft" };
  }
  if (report?.ok === false && typeof report.message === "string" && report.message.trim()) {
    return { ok: false, code: report.code || "refused", message: report.message };
  }
  if (report?.schema_version !== 1) {
    return { ok: false, code: "bad-version", message: "update bob to copy a capture draft" };
  }
  if (
    (exitCode !== null && exitCode !== 0) ||
    report.ok !== true || report.line !== line ||
    typeof report.text !== "string" || !report.text.trim() ||
    !Number.isSafeInteger(report.raised) || report.raised < 0 ||
    !Array.isArray(report.left_out) ||
    !report.left_out.every((item) => CAPTURE_DRAFT_OMISSIONS.has(item?.kind) &&
      Number.isSafeInteger(item.count) && item.count > 0) ||
    new Set(report.left_out.map((item) => item.kind)).size !== report.left_out.length
  ) {
    return { ok: false, code: "bad-shape", message: "bob returned an invalid capture draft" };
  }
  return { ok: true, report };
}

class BobLedgerToolsCaptureDraftMixin {
  captureDraftApi() {
    if (!this.captureDraftApiValue) {
      this.captureDraftApiValue = Object.freeze({
        version: 1,
        render: (snapshot) => this.renderCaptureDraft(snapshot),
      });
    }
    return this.captureDraftApiValue;
  }

  async renderCaptureDraft({ text, line, path } = {}) {
    if (typeof Platform === "undefined" || !Platform?.isDesktopApp) {
      return { ok: false, code: "desktop_only", message: "Capture drafts need the desktop app." };
    }
    if (typeof text !== "string" || !Number.isSafeInteger(line) || line < 0 ||
        typeof path !== "string" || !path.trim()) {
      return { ok: false, code: "missing", message: "Select a task in a note." };
    }
    const result = await bobSpawnJson(
      ["capture-draft", "-f", "json", "-l", String(line + 1), "-n", path],
      (stdout, _stderr, exitCode) => decodeCaptureDraft(stdout, exitCode, line + 1),
      {
        commandLabel: "bob capture-draft",
        resolveBobPath: () => this.apiStatsBobPath(),
        getVaultPath: () => this.statsVaultBasePath(),
        stdin: text,
        timeout: 3000,
        execFile: this.captureDraftExecFile,
      },
    );
    return result.ok ? result.report : result;
  }
}
