// Reference reparent dispatch (reparent-surfaces phase of
// plan:202612/ref_reparent_obsidian_gestures.md). Pure detectors plus the
// mixin that routes hotkeys into the shared ledger-tools home picker
// (`api.openRefReparent`). Real task moves keep the landed JS mover and
// walk parking: only exact library ref notes and their managed
// reading-task embeds take the reference-addressed path.
//
// A library ref note is `type: [[ref]]` under `ref/` — the same rule the
// Ref Card species check applies, reduced to the two facts a hotkey
// dispatcher can read. Hidden directories, asset bundles, and generated
// or conflict copies never qualify.
const NAV_REF_REPARENT_PLUGIN_ID = "bob-ledger-tools";
const NAV_REF_REPARENT_API_VERSION = 1;

// The capability-absent guidance: a direct ref-parent write would be
// reverted, so the reading-task mover owns it. Worded identically to the
// ledger picker's fallback notice.
function navRefReparentNoCapabilityNotice() {
  return "Changing where this reference lives here would be reverted — open its reading task and press Ctrl+Shift+M on it instead.";
}

function navRefReparentTypeNames(value) {
  try {
    if (Array.isArray(value)) return value.flatMap((part) => navRefReparentTypeNames(part));
    if (typeof value !== "string") return [];
    let text = value.trim();
    if (!text) return [];
    if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
      text = text.slice(1, -1).trim();
    }
    if (text.startsWith("[[") && text.endsWith("]]") && /^\[\[[^\[\]]+\]\]$/.test(text)) {
      text = text.slice(2, -2).split("|")[0].split("#")[0].trim();
    } else if (text.startsWith("[") && text.endsWith("]")) {
      return text.slice(1, -1).split(",").flatMap((part) => navRefReparentTypeNames(part));
    }
    if (text.startsWith("- ")) return navRefReparentTypeNames(text.slice(2));
    if (text.startsWith("[[") && text.endsWith("]]")) {
      text = text.slice(2, -2).split("|")[0].split("#")[0].trim();
    }
    text = text.replace(/\.md$/i, "").trim().toLowerCase();
    return text ? [text] : [];
  } catch (_) {
    return [];
  }
}

function isRefLibraryNoteForReparent(path, frontmatter) {
  try {
    const key = String(path || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
    if (!key || !/^ref\//.test(key) || !/\.md$/i.test(key)) return false;
    for (const segment of key.split("/")) {
      if (!segment || segment.startsWith(".")) return false;
      if (segment === "_generated" || segment === "_templates" || segment === "_conflicts") return false;
      if (segment === "ref_history") return false;
      if (/\.assets$/i.test(segment)) return false;
    }
    const base = key.split("/").pop() || "";
    if (/\(conflict/i.test(base) || /conflicted copy/i.test(base) || /\.sync-conflict\./i.test(base)) return false;
    const fm = frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
    const names = navRefReparentTypeNames(fm.type);
    return names.length === 1 && names[0] === "ref";
  } catch (_) {
    return false;
  }
}

function lookupNavRefReparentApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const holder = plugins ? plugins[NAV_REF_REPARENT_PLUGIN_ID] : null;
    const api = holder && holder.api ? holder.api : null;
    const open = api && api.openRefReparent;
    if (typeof open !== "function" || open.version !== NAV_REF_REPARENT_API_VERSION) return null;
    const refReparent = api && api.refReparent;
    if (!refReparent || typeof refReparent.available !== "function") return null;
    return { open, refReparent };
  } catch (_) {
    return null;
  }
}

// One managed reading-task embed on exactly one line: `![[target#^id]]`
// with no alias and nothing else. Anything else is not managed.
function refReparentEmbedTargetOnLine(lineText) {
  try {
    const trimmed = String(lineText == null ? "" : lineText).trim();
    if (!trimmed.startsWith("![[") || !trimmed.endsWith("]]")) return null;
    const inner = trimmed.slice(3, -2);
    if (!inner || inner.includes("|")) return null;
    const hash = inner.indexOf("#^");
    if (hash < 0) return null;
    const target = inner.slice(0, hash).trim();
    const blockId = inner.slice(hash + 2).trim();
    if (!target || !blockId) return null;
    return { target, blockId };
  } catch (_) {
    return null;
  }
}

function refReparentSplitBodyLines(value) {
  return String(value == null ? "" : value).split("\n").map((line) => line.replace(/\r$/, ""));
}

function refReparentIsAtxHeading(text, level) {
  return new RegExp(`^#{${level}}\\s`).test(String(text || "").trimStart());
}

// The managed slot, mirroring bob-cli's `ref_tasks::find_managed_embed`:
// the leading blank/embed run below the H1, skipping alias-bearing embeds
// like blanks, ending at prose, a heading, or a region begin. Without an
// H1 the legacy top-to-first-`##` search applies. Fenced lines never count.
function findRefManagedEmbedLine(bodyText, cursorLine) {
  try {
    const lines = refReparentSplitBodyLines(bodyText);
    if (!Number.isInteger(cursorLine) || cursorLine < 0 || cursorLine >= lines.length) return -1;
    let fenced = false;
    const fencedAt = new Set();
    for (let index = 0; index < lines.length; index += 1) {
      if (/^\s*```/.test(lines[index])) {
        fenced = !fenced;
        fencedAt.add(index);
        continue;
      }
      if (fenced) fencedAt.add(index);
    }
    let h1 = -1;
    for (let index = 0; index < lines.length; index += 1) {
      if (fencedAt.has(index)) continue;
      if (refReparentIsAtxHeading(lines[index], 1)) {
        h1 = index;
        break;
      }
    }
    let end = lines.length;
    const regionScan = (from) => {
      for (let index = from; index < lines.length; index += 1) {
        if (fencedAt.has(index)) continue;
        if (lines[index].includes("<!-- highlights:begin -->")) return index;
        if (refReparentIsAtxHeading(lines[index], 2)) return index;
      }
      return lines.length;
    };
    let managed = -1;
    if (h1 >= 0) {
      end = regionScan(h1 + 1);
      for (let index = h1 + 1; index < end; index += 1) {
        if (fencedAt.has(index)) continue;
        const line = lines[index];
        if (line.includes("<!-- highlights:begin -->")) break;
        // Any heading ends the run: H2 (or later) ends the intro, and any
        // other heading-looking text counts as prose.
        if (/^\s*#/.test(line)) break;
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith("![[") && trimmed.endsWith("]]")) {
          // Standalone embeds never end the run: the first managed one
          // claims it, while aliases and other embeds skip like blanks.
          const parsed = refReparentEmbedTargetOnLine(trimmed);
          if (parsed && managed < 0) managed = index;
          continue;
        }
        break;
      }
    } else {
      end = regionScan(0);
      for (let index = 0; index < end; index += 1) {
        if (fencedAt.has(index)) continue;
        const parsed = refReparentEmbedTargetOnLine(lines[index].trim());
        if (parsed) {
          managed = index;
          break;
        }
      }
    }
    void end;
    return managed === cursorLine ? managed : -1;
  } catch (_) {
    return -1;
  }
}

class BobNavigationHotkeysRefReparentDispatchMixin {
  navRefReparentFrontmatter(file) {
    try {
      const cache = this.app && this.app.metadataCache;
      if (!cache || typeof cache.getFileCache !== "function" || !file) return {};
      const entry = cache.getFileCache(file) || {};
      return entry.frontmatter && typeof entry.frontmatter === "object" ? entry.frontmatter : {};
    } catch (_) {
      return {};
    }
  }

  isRefLibraryNoteFile(file) {
    try {
      if (!file || typeof file.path !== "string") return false;
      return isRefLibraryNoteForReparent(file.path, this.navRefReparentFrontmatter(file));
    } catch (_) {
      return false;
    }
  }

  // Ctrl+Shift+- on an exact library ref note: the shared picker owns it.
  // Once an exact reference is detected, a missing/incompatible ledger API,
  // an unavailable capability, or a failed opener consumes the gesture with
  // guidance; it never falls through to the generic local parent writer.
  // Ordinary non-reference parent editing is unchanged (returns false).
  openRefReparentInsteadOfParentPicker(file) {
    try {
      if (!this.isRefLibraryNoteFile(file)) return false;
      const api = lookupNavRefReparentApi(this.app);
      if (!api) {
        try {
          new Notice(navRefReparentNoCapabilityNotice());
        } catch (_) {}
        return true;
      }
      let availability = null;
      try {
        availability = api.refReparent.available();
      } catch (_) {
        availability = null;
      }
      if (!availability || availability.available !== true) {
        new Notice(navRefReparentNoCapabilityNotice());
        return true;
      }
      let opened = null;
      try {
        opened = api.open(file.path, { source: "hotkey" });
      } catch (_) {
        opened = null;
      }
      if (opened === false || opened == null) {
        try {
          new Notice(navRefReparentNoCapabilityNotice());
        } catch (_) {}
        return true;
      }
      return true;
    } catch (_) {
      try {
        if (this && typeof this.isRefLibraryNoteFile === "function" && file && this.isRefLibraryNoteFile(file)) {
          try {
            new Notice(navRefReparentNoCapabilityNotice());
          } catch (_) {}
          return true;
        }
      } catch (_) {}
      return false;
    }
  }

  // True when the embed block resolves to a reading task: the target file
  // carries the block in its metadata cache and the block id names a
  // reading task (`^ref-…` or a book project's `^prj`). Missing,
  // version-skewed, or stale evidence fails closed so an arbitrary embed
  // never takes the reference path.
  refReparentBlockIsReadingTask(targetFile, blockId) {
    try {
      if (!targetFile || typeof blockId !== "string" || !blockId) return false;
      if (!/^ref-/i.test(blockId) && blockId !== "prj") return false;
      const cache = this.app && this.app.metadataCache;
      if (!cache || typeof cache.getFileCache !== "function") return false;
      let entry = null;
      try {
        entry = cache.getFileCache(targetFile);
      } catch (_) {
        entry = null;
      }
      if (!entry || typeof entry !== "object") return false;
      const blocks = entry.blocks;
      if (!blocks || typeof blocks !== "object") return false;
      if (typeof blocks.has === "function") return blocks.has(blockId);
      return Object.prototype.hasOwnProperty.call(blocks, blockId);
    } catch (_) {
      return false;
    }
  }

  // The managed reading-task embed under the cursor: the ref note's own
  // managed embed whose link target resolves to a Markdown note *and* whose
  // block id resolves to a reading task. An arbitrary body embed — even to
  // an existing Markdown file — is never sufficient.
  refReparentManagedEmbedAtCursor(editor, view) {
    try {
      const file = (view && view.file) || this.getActiveMarkdownFile();
      if (!this.isRefLibraryNoteFile(file)) return null;
      if (!editor || typeof editor.getValue !== "function" || typeof editor.getCursor !== "function") return null;
      const cursor = editor.getCursor();
      const line = Number.isInteger(cursor && cursor.line) ? cursor.line : -1;
      if (line < 0) return null;
      const body = String(editor.getValue() || "");
      if (findRefManagedEmbedLine(body, line) !== line) return null;
      const lines = refReparentSplitBodyLines(body);
      const parsed = refReparentEmbedTargetOnLine(lines[line]);
      if (!parsed) return null;
      let resolved = null;
      try {
        resolved = typeof this.resolveLinkTargetFile === "function"
          ? this.resolveLinkTargetFile(parsed.target, file.path)
          : null;
      } catch (_) {
        resolved = null;
      }
      if (!resolved || (typeof this.isMarkdownFile === "function" && !this.isMarkdownFile(resolved))) return null;
      if (!this.refReparentBlockIsReadingTask(resolved, parsed.blockId)) return null;
      return { notePath: file.path, target: parsed.target, blockId: parsed.blockId };
    } catch (_) {
      return null;
    }
  }

  // Ctrl+Shift+M on a managed reading-task embed: the same shared picker,
  // keeping the reference pane and cursor. Without the capability the
  // dispatcher falls through to the existing task-move behavior.
  openRefReparentFromManagedEmbed(editor, view) {
    try {
      const found = this.refReparentManagedEmbedAtCursor(editor, view);
      if (!found) return false;
      const api = lookupNavRefReparentApi(this.app);
      if (!api) return false;
      let availability = null;
      try {
        availability = api.refReparent.available();
      } catch (_) {
        availability = null;
      }
      if (!availability || availability.available !== true) return false;
      const origin = this.getActiveMarkdownView ? this.getActiveMarkdownView() : view;
      const cursor = editor && typeof editor.getCursor === "function" ? editor.getCursor() : null;
      const originPath = origin && origin.file ? origin.file.path : found.notePath;
      const opened = api.open(found.notePath, {
        source: "managed-embed",
        onDone: () => {
          try {
            const live = this.getActiveMarkdownView ? this.getActiveMarkdownView() : null;
            if (!live || !live.file || live.file.path !== originPath) return;
            const liveEditor = live.editor;
            if (!liveEditor || typeof liveEditor.setCursor !== "function" || !cursor) return;
            liveEditor.setCursor(cursor.line, cursor.ch);
          } catch (_) {}
        },
      });
      return opened !== false && opened != null;
    } catch (_) {
      return false;
    }
  }
}
