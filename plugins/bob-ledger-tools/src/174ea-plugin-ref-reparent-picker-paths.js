// Affected-buffer protection for the shared reference home picker (174e).
// Split from 174e to keep each fragment under the 1000-line limit; shares
// the same script scope. The picker saves every open Markdown view on a
// path the `bob ref reparent` preview says it touches before a CLI
// preview/apply, refusing on divergent copies or unsavable panes, and
// derives those paths from the landed per-reference report shape.

// Save the open Markdown views on exactly these vault paths. A failed or
// unsupported save refuses the gesture: bob reads from disk, so an
// unsaved buffer would be silently overwritten by the CLI write.
// Conflicting open copies are detected before any save; a relevant view
// that cannot be saved fails closed.
function refReparentPickerFindViewConflict(plugin, paths) {
  try {
    const wanted = new Set(
      (Array.isArray(paths) ? paths : []).map((item) => String(item || "").replace(/\\/g, "/")).filter(Boolean),
    );
    if (!wanted.size) return null;
    const workspace = plugin && plugin.app && plugin.app.workspace;
    const iterateLeaves = workspace && typeof workspace.iterateAllLeaves === "function"
      ? (visit) => workspace.iterateAllLeaves(visit)
      : (workspace && typeof workspace.getLeavesOfType === "function"
        ? (visit) => {
            let leaves = [];
            try {
              leaves = workspace.getLeavesOfType("markdown") || [];
            } catch (_) {
              leaves = [];
            }
            for (const leaf of leaves) visit({ view: leaf && leaf.view ? leaf.view : leaf });
          }
        : null);
    if (!iterateLeaves) return null;
    const textsByPath = new Map();
    const addText = (path, text) => {
      if (typeof text !== "string") return;
      if (!textsByPath.has(path)) textsByPath.set(path, new Set());
      textsByPath.get(path).add(text);
    };
    if (typeof propertyEditorYamlEditorTexts === "function") {
      for (const path of wanted) {
        let texts = [];
        try {
          texts = propertyEditorYamlEditorTexts(plugin && plugin.app, path) || [];
        } catch (_) {
          texts = [];
        }
        for (const text of texts) addText(path, text);
      }
    }
    iterateLeaves((leaf) => {
      try {
        const view = leaf && leaf.view;
        if (!view) return;
        const type = typeof view.getViewType === "function" ? view.getViewType() : "markdown";
        if (type !== "markdown") return;
        const path = view.file && view.file.path ? String(view.file.path).replace(/\\/g, "/") : "";
        if (!path || !wanted.has(path)) return;
        const editor = view.editor;
        if (editor && typeof editor.getValue === "function") addText(path, String(editor.getValue()));
      } catch (_) {}
    });
    for (const [path, set] of textsByPath) {
      if (set.size > 1) {
        return { ok: false, code: "conflict", path, message: `Two open panes show different edits for ${path}; save or close one and try again.` };
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function refReparentPickerSaveViews(plugin, paths) {
  try {
    const wanted = new Set(
      (Array.isArray(paths) ? paths : []).map((item) => String(item || "").replace(/\\/g, "/")).filter(Boolean),
    );
    if (!wanted.size) return { ok: true, saved: 0 };
    const workspace = plugin && plugin.app && plugin.app.workspace;
    const iterateLeaves = workspace && typeof workspace.iterateAllLeaves === "function"
      ? (visit) => workspace.iterateAllLeaves(visit)
      : (workspace && typeof workspace.getLeavesOfType === "function"
        ? (visit) => {
            let leaves = [];
            try {
              leaves = workspace.getLeavesOfType("markdown") || [];
            } catch (_) {
              leaves = [];
            }
            for (const leaf of leaves) visit({ view: leaf && leaf.view ? leaf.view : leaf });
          }
        : null);
    if (!iterateLeaves) return { ok: true, saved: 0 };
    // Recheck after the preview resolves, and before saving or applying.
    const conflict = refReparentPickerFindViewConflict(plugin, [...wanted]);
    if (conflict) return conflict;
    const views = [];
    let unsavable = false;
    iterateLeaves((leaf) => {
      try {
        const view = leaf && leaf.view;
        if (!view) return;
        const type = typeof view.getViewType === "function" ? view.getViewType() : "markdown";
        if (type !== "markdown") return;
        const path = view.file && view.file.path ? String(view.file.path).replace(/\\/g, "/") : "";
        if (!path || !wanted.has(path)) return;
        if (typeof view.save !== "function") {
          // A pane without a save entrypoint but with an editor still
          // holds unsaved state in the harness; in production every
          // Markdown view saves. Fail closed only when the pane carries
          // edits (has an editor); pure preview panes without editors are
          // safe to ignore.
          try {
            if (view.editor && typeof view.editor.getValue === "function") unsavable = true;
          } catch (_) {
            unsavable = true;
          }
          return;
        }
        views.push(view);
      } catch (_) {}
    });
    if (unsavable) {
      return { ok: false, code: "save-unsupported", message: "An open note cannot be saved here; save it and try again." };
    }
    for (const view of views) {
      try {
        await view.save();
      } catch (error) {
        return { ok: false, code: "save-failed", message: (error && error.message) || "Open notes could not be saved; save them and try again." };
      }
    }
    return { ok: true, saved: views.length };
  } catch (error) {
    return { ok: false, code: "save-failed", message: (error && error.message) || "Open notes could not be saved; save them and try again." };
  }
}

// Capture the exact editor state after the affected open notes have been
// saved and before the disk-based CLI mutation. A later refresh can then
// update only unchanged buffers and leave edits made while the CLI runs
// intact.
function refReparentPickerSnapshotOpenViews(plugin, paths) {
  try {
    const wanted = new Set(
      (Array.isArray(paths) ? paths : []).map((item) => String(item || "").replace(/\\/g, "/")).filter(Boolean),
    );
    if (!wanted.size) return [];
    const workspace = plugin && plugin.app && plugin.app.workspace;
    if (!workspace) return [];
    const snapshots = [];
    const visit = (leaf) => {
      try {
        const view = leaf && leaf.view ? leaf.view : leaf;
        if (!view) return;
        const type = typeof view.getViewType === "function" ? view.getViewType() : "markdown";
        if (type !== "markdown") return;
        const path = view.file && view.file.path ? String(view.file.path).replace(/\\/g, "/") : "";
        const editor = view.editor;
        if (!path || !wanted.has(path) || !editor || typeof editor.getValue !== "function") return;
        let cursor = null;
        let from = null;
        let to = null;
        try { cursor = editor.getCursor(); } catch (_) {}
        try { from = editor.getCursor("from"); } catch (_) {}
        try { to = editor.getCursor("to"); } catch (_) {}
        const scroller = editor.cm && editor.cm.scrollDOM
          ? editor.cm.scrollDOM
          : (view.containerEl && typeof view.containerEl.querySelector === "function"
            ? view.containerEl.querySelector(".cm-scroller")
            : null);
        snapshots.push({
          path,
          view,
          text: String(editor.getValue()),
          cursor,
          from,
          to,
          scrollTop: scroller && Number.isFinite(scroller.scrollTop) ? scroller.scrollTop : null,
          scrollLeft: scroller && Number.isFinite(scroller.scrollLeft) ? scroller.scrollLeft : null,
        });
      } catch (_) {}
    };
    if (typeof workspace.iterateAllLeaves === "function") {
      workspace.iterateAllLeaves(visit);
    } else if (typeof workspace.getLeavesOfType === "function") {
      const leaves = workspace.getLeavesOfType("markdown") || [];
      for (const leaf of leaves) visit(leaf);
    }
    return snapshots;
  } catch (_) {
    return [];
  }
}

// Refresh saved task/reference panes after bob reports an apply. The
// pre-write snapshot is a guard against replacing edits made while the CLI
// was running; a pane already refreshed by Obsidian's file watcher is also
// accepted when it matches disk exactly.
async function refReparentPickerRefreshOpenViews(plugin, paths, snapshots) {
  const result = { updated: 0, conflicts: [], failures: [] };
  try {
    const wanted = new Set(
      (Array.isArray(paths) ? paths : []).map((item) => String(item || "").replace(/\\/g, "/")).filter(Boolean),
    );
    const rows = Array.isArray(snapshots) ? snapshots : [];
    if (!wanted.size || !rows.length) return result;
    const vault = plugin && plugin.app && plugin.app.vault;
    if (!vault || typeof vault.read !== "function" || typeof vault.getAbstractFileByPath !== "function") return result;
    for (const snapshot of rows) {
      try {
        const path = String(snapshot && snapshot.path || "").replace(/\\/g, "/");
        const view = snapshot && snapshot.view;
        if (!wanted.has(path) || !view || !view.file || String(view.file.path || "").replace(/\\/g, "/") !== path) continue;
        const editor = view.editor;
        if (!editor || typeof editor.getValue !== "function") continue;
        const file = vault.getAbstractFileByPath(path);
        if (!file) {
          result.failures.push(path);
          continue;
        }
        const diskText = await vault.read(file);
        const currentText = String(editor.getValue());
        if (currentText === diskText) continue;
        if (currentText !== snapshot.text) {
          result.conflicts.push(path);
          continue;
        }
        if (typeof view.setViewData === "function") {
          await view.setViewData(diskText, false);
        } else if (typeof editor.setValue === "function") {
          editor.setValue(diskText);
        } else {
          result.failures.push(path);
          continue;
        }
        const refreshedEditor = view.editor || editor;
        try {
          if (snapshot.from && snapshot.to && typeof refreshedEditor.setSelection === "function") {
            refreshedEditor.setSelection(snapshot.from, snapshot.to);
          } else if (snapshot.cursor && typeof refreshedEditor.setCursor === "function") {
            refreshedEditor.setCursor(snapshot.cursor);
          }
        } catch (_) {}
        try {
          const scroller = refreshedEditor.cm && refreshedEditor.cm.scrollDOM
            ? refreshedEditor.cm.scrollDOM
            : (view.containerEl && typeof view.containerEl.querySelector === "function"
              ? view.containerEl.querySelector(".cm-scroller")
              : null);
          if (scroller && snapshot.scrollTop != null) scroller.scrollTop = snapshot.scrollTop;
          if (scroller && snapshot.scrollLeft != null) scroller.scrollLeft = snapshot.scrollLeft;
        } catch (_) {}
        result.updated += 1;
      } catch (_) {
        const path = String(snapshot && snapshot.path || "");
        if (path) result.failures.push(path);
      }
    }
  } catch (_) {}
  return result;
}

// Normalize a task endpoint to an actual vault path: live destinations are
// routes (`sase_blog`), archived endpoints are full Markdown paths. Uses
// the real `ref reparent` report shape (`src/native/highlights_ref/
// reparent/report.rs` + `plan.rs`): per-reference `repaired_files`,
// `related_family`, task `from`/`to`, and note paths.
function refReparentPickerVaultPath(value) {
  try {
    const raw = String(value == null ? "" : value).trim().replace(/\\/g, "/");
    if (!raw) return "";
    if (/\.md$/i.test(raw)) return raw;
    let route = "";
    try {
      route = typeof refReparentRouteOf === "function" ? refReparentRouteOf(raw) : raw;
    } catch (_) {
      route = raw;
    }
    if (!route) return "";
    try {
      if (typeof refReparentRouteValid === "function") {
        if (!refReparentRouteValid(route)) return "";
      }
    } catch (_) {}
    return `${route}.md`;
  } catch (_) {
    return "";
  }
}

function refReparentPickerAddReferencePaths(paths, reference) {
  try {
    if (!reference || typeof reference !== "object") return;
    if (typeof reference.path === "string" && reference.path) paths.add(reference.path);
    const note = reference.note;
    if (note && typeof note.path === "string" && note.path) paths.add(note.path);
    if (note && typeof note === "object") {
      for (const key of ["parent_before", "parent_after"]) {
        const vault = refReparentPickerVaultPath(note[key]);
        if (vault) paths.add(vault);
      }
    }
    const task = reference.task;
    if (task && typeof task === "object") {
      for (const key of ["from", "to"]) {
        const vault = refReparentPickerVaultPath(task[key]);
        if (vault) paths.add(vault);
      }
    }
    const repaired = Array.isArray(reference.repaired_files) ? reference.repaired_files : [];
    for (const item of repaired) {
      if (typeof item === "string" && item) paths.add(item);
    }
    const family = Array.isArray(reference.related_family) ? reference.related_family : [];
    for (const item of family) {
      if (typeof item === "string" && item) paths.add(item);
    }
  } catch (_) {}
}

// Every vault path one preview says the move touches: the reference, the
// reading task's endpoints (normalized from routes to vault paths), the
// note, per-reference repaired/related files, and the envelope's applied
// and deferred paths. Best-effort: the apply saves these views before
// writing.
function refReparentPickerRelatedPaths(notePath, result) {
  const paths = new Set([String(notePath || "")].filter(Boolean));
  try {
    for (const key of ["appliedPaths", "deferredPaths"]) {
      for (const item of (result && Array.isArray(result[key]) ? result[key] : [])) {
        if (typeof item === "string" && item) paths.add(item);
      }
    }
    if (result && result.reference) refReparentPickerAddReferencePaths(paths, result.reference);
    const report = result && result.report;
    const references = report && Array.isArray(report.references) ? report.references : [];
    for (const reference of references) refReparentPickerAddReferencePaths(paths, reference);
    // Back-compat: older fixtures recorded repaired files at the envelope
    // level; keep them while the landed schema stores them per reference.
    const repaired = report && Array.isArray(report.repaired_files) ? report.repaired_files : [];
    for (const item of repaired) {
      if (typeof item === "string" && item) paths.add(item);
    }
  } catch (_) {}
  return [...paths];
}
