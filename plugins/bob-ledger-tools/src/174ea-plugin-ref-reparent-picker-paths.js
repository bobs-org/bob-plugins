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
    // Detect divergent open copies before any save, reusing the excursion
    // editor-text helper and the enumerated leaves together.
    try {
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
          return { ok: false, code: "conflict", message: `Two open panes show different edits for ${path}; save or close one and try again.` };
        }
      }
    } catch (_) {}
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
