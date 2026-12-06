async function projectCancelBuildUndoRestores(app, snapshots, report) {
  const images =
    typeof relationMoveWriteImageMap === "function"
      ? relationMoveWriteImageMap(report)
      : new Map();
  if (images.size === 0) {
    return { ok: true, restores: [] };
  }
  const byPath = new Map(
    (Array.isArray(snapshots) ? snapshots : []).map((row) => [row.path, row]),
  );
  const restores = [];
  for (const [path, image] of images) {
    const before = byPath.get(path);
    if (!image || !before) {
      return { ok: false, restores: [] };
    }
    const beforeMissing = before.missing === true;
    if (!beforeMissing && (before.text == null || !before.sha256)) {
      return { ok: false, restores: [] };
    }
    if (
      typeof relationMoveHashEquals === "function" &&
      !relationMoveHashEquals(image.before_sha256, beforeMissing ? null : before.sha256)
    ) {
      return { ok: false, restores: [] };
    }
    const after =
      typeof readVaultDiskImage === "function"
        ? await readVaultDiskImage(app, path)
        : null;
    if (!after || after.ok !== true) {
      return { ok: false, restores: [] };
    }
    const afterHash = after.missing ? null : after.sha256;
    if (
      typeof relationMoveHashEquals === "function" &&
      !relationMoveHashEquals(image.after_sha256, afterHash)
    ) {
      return { ok: false, restores: [] };
    }
    const afterText = after.missing ? null : after.text;
    if (afterText === before.text) {
      continue;
    }
    let file = null;
    try {
      const vault = app && app.vault;
      file =
        vault && typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(path)
          : null;
    } catch (_fileError) {
      file = null;
    }
    restores.push({
      path,
      file,
      before: beforeMissing ? "" : String(before.text || ""),
      after: typeof afterText === "string" ? afterText : "",
      ...(beforeMissing ? { created: true } : {}),
    });
  }
  return { ok: true, restores };
}

class BobNavigationHotkeysProjectCancelMixin {
  async applyProjectLifecycleCancelFromPicker(picker, payload = {}) {
    const path = normalizeVaultRelativePath(String((payload && payload.path) || ""));
    const preview = payload && payload.preview;
    if (!path || !preview) {
      return false;
    }
    const api = getProjectLifecycleApi(this);
    if (!api || typeof api.cancel !== "function") {
      return false;
    }
    const mailTargets = mailCloseTargetsFromProjectCascade(preview);
    if (mailTargets.length > 0) {
      const mailClose = await confirmMailCloseForPlugin(this, mailTargets);
      if (!mailClose || mailClose.confirmed !== true) {
        return false;
      }
    }
    const snapshotPaths = projectCancelSnapshotPaths(preview);
    let snapshots = [];
    if (snapshotPaths.length > 0 && typeof snapshotVaultDiskPaths === "function") {
      const snapped = await snapshotVaultDiskPaths(this.app, snapshotPaths, {
        save: true,
      });
      if (!snapped || snapped.ok !== true) {
        new Notice("Could not snapshot project files for Undo; no tasks were updated");
        return false;
      }
      snapshots = snapped.snapshots || [];
    }
    const result = await api.cancel(path, payload.reason || "");
    if (!result || result.ok !== true || !result.report) {
      new Notice(
        projectCancelRefusalMessage(result) ||
          "bob could not cancel this project; no tasks were updated",
      );
      return false;
    }
    const report = result.report;
    if (picker && typeof picker.close === "function") {
      try {
        picker.reviewSettleDeferred = true;
      } catch (_error) {
        // A picker without review state simply has nothing to defer.
      }
      try {
        picker.close();
      } catch (_error) {
        // The outer openItemAtIndex closes the modal anyway.
      }
    }
    const notice = formatProjectCancelNotice(report);
    const undo = await projectCancelBuildUndoRestores(this.app, snapshots, report);
    if (
      undo &&
      undo.ok === true &&
      Array.isArray(undo.restores) &&
      undo.restores.length > 0 &&
      typeof this.showGuardedUndoNotice === "function"
    ) {
      this.showGuardedUndoNotice(notice.message, undo.restores, {
        actionLabel: "↺ Undo",
        successMessage: "Undid project cancel",
        failureLabel: "Could not undo project cancel",
      });
    } else {
      new Notice(notice.message);
    }
    try {
      if (picker && typeof picker.settleReviewOrigin === "function") {
        picker.settleReviewOrigin();
      }
    } catch (_error) {
      // Settle is best effort after the notice.
    }
    return true;
  }
}
