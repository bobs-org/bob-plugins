// Uncached vault-disk snapshots for relation Undo (bridge phase of
// plan:202612/obsidian_moving_relations.md). Merge postimages and the
// later moving-close commit read these bytes, never `cachedRead` or an
// editor `getValue`. Created files are a null preimage. Duplicate open
// editors that disagree are a refusal, not an arbitrary choice.
const RELATION_DISK_EDITOR_CONFLICT_MESSAGE =
  "Open notes disagree; save or close the duplicate editors before moving dependents.";
const RELATION_DISK_SAVE_FAILED_MESSAGE =
  "Could not save the open notes before moving dependents.";
const RELATION_DISK_INVALID_PATH_MESSAGE =
  "A relate path left the vault; nothing was snapshotted or restored.";
const RELATION_DISK_UNREADABLE_MESSAGE =
  "Could not read a note on disk before moving dependents.";
const RELATION_DISK_HASH_FAILED_MESSAGE =
  "Could not hash a note on disk before moving dependents.";
const RELATION_DISK_UNREPRESENTABLE_MESSAGE =
  "A note on disk is not valid UTF-8 text; dependents were not moved.";

function sha256HexExactBytes(bytes) {
  if (bytes == null) return null;
  const nodeCrypto = requireOptionalNodeModule("crypto");
  if (!nodeCrypto || typeof nodeCrypto.createHash !== "function") return null;
  try {
    const hash = nodeCrypto.createHash("sha256");
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(bytes)) {
      hash.update(bytes);
    } else if (typeof Uint8Array !== "undefined" && bytes instanceof Uint8Array) {
      hash.update(bytes);
    } else if (typeof ArrayBuffer !== "undefined" && bytes instanceof ArrayBuffer) {
      hash.update(typeof Buffer !== "undefined" ? Buffer.from(bytes) : new Uint8Array(bytes));
    } else if (typeof bytes === "string") {
      hash.update(bytes, "utf8");
    } else {
      return null;
    }
    return hash.digest("hex");
  } catch (_error) {
    return null;
  }
}

function isValidVaultRelativePath(path) {
  if (typeof path !== "string" || path.length === 0) return false;
  if (path.includes("\0") || path !== path.trim()) return false;
  if (path.startsWith("/") || path.startsWith("\\") || path.startsWith("~")) return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  const normalized = path.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (normalized.startsWith("/") || normalized.startsWith("./") || normalized.endsWith("/")) {
    return false;
  }
  const parts = normalized.split("/");
  if (parts.length === 0) return false;
  for (const part of parts) {
    if (!part || part === "." || part === "..") return false;
  }
  return true;
}

function relationDiskWantedPaths(paths) {
  const wanted = [];
  const seen = new Set();
  for (const raw of Array.isArray(paths) ? paths : []) {
    if (typeof raw !== "string" || !isValidVaultRelativePath(raw)) continue;
    const path = normalizeVaultRelativePath(raw);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    wanted.push(path);
  }
  return wanted;
}

function relationDiskWantedPathsStrict(paths) {
  if (!Array.isArray(paths)) {
    return { ok: false, code: "invalid-path", message: RELATION_DISK_INVALID_PATH_MESSAGE, wanted: [] };
  }
  const wanted = [];
  const seen = new Set();
  for (const raw of paths) {
    if (typeof raw !== "string" || !isValidVaultRelativePath(raw)) {
      return { ok: false, code: "invalid-path", message: RELATION_DISK_INVALID_PATH_MESSAGE, wanted: [] };
    }
    const path = normalizeVaultRelativePath(raw);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    wanted.push(path);
  }
  return { ok: true, wanted };
}

function relationDiskMissingAdapterError(error) {
  const code = error && error.code;
  if (code === "ENOENT" || code === "ENOTFOUND") return true;
  const message = String((error && error.message) || error || "").toLowerCase();
  return message.includes("enoent") || message.includes("not found") || message.includes("no such file");
}

function decodeUtf8Exact(bytes) {
  if (bytes == null) return null;
  try {
    let original = null;
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(bytes)) original = bytes;
    else if (typeof Uint8Array !== "undefined" && bytes instanceof Uint8Array) {
      original = typeof Buffer !== "undefined" ? Buffer.from(bytes) : bytes;
    } else if (typeof ArrayBuffer !== "undefined" && bytes instanceof ArrayBuffer) {
      original = typeof Buffer !== "undefined" ? Buffer.from(bytes) : new Uint8Array(bytes);
    } else if (typeof bytes === "string") {
      original = typeof Buffer !== "undefined" ? Buffer.from(bytes, "utf8") : bytes;
    } else {
      return null;
    }
    const text = typeof Buffer !== "undefined"
      ? Buffer.from(original).toString("utf8")
      : new TextDecoder("utf-8", { fatal: true }).decode(original);
    const roundtrip = typeof Buffer !== "undefined"
      ? Buffer.from(text, "utf8")
      : new TextEncoder().encode(text);
    if (typeof Buffer !== "undefined") {
      if (!Buffer.from(original).equals(Buffer.from(roundtrip))) return null;
      return text;
    }
    const left = original instanceof Uint8Array ? original : new Uint8Array(original);
    const right = roundtrip instanceof Uint8Array ? roundtrip : new Uint8Array(roundtrip);
    if (left.length !== right.length) return null;
    for (let i = 0; i < left.length; i += 1) {
      if (left[i] !== right[i]) return null;
    }
    return text;
  } catch (_error) {
    return null;
  }
}

function relationDiskCoerceBytes(bytes) {
  if (bytes == null) return null;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(bytes)) return bytes;
  if (typeof Uint8Array !== "undefined" && bytes instanceof Uint8Array) return bytes;
  if (typeof ArrayBuffer !== "undefined" && bytes instanceof ArrayBuffer) {
    return typeof Buffer !== "undefined" ? Buffer.from(bytes) : new Uint8Array(bytes);
  }
  if (typeof bytes === "string") {
    return typeof Buffer !== "undefined" ? Buffer.from(bytes, "utf8") : bytes;
  }
  return null;
}

function collectRelationDiskEditorTexts(app, wanted) {
  const wantedSet = new Set(Array.isArray(wanted) ? wanted : []);
  const byPath = new Map();
  const workspace = app && app.workspace;
  if (!workspace) return { ok: true, texts: byPath };
  const leaves = [];
  try {
    if (typeof workspace.iterateAllLeaves === "function") {
      workspace.iterateAllLeaves((leaf) => leaves.push(leaf));
    } else if (typeof workspace.getLeavesOfType === "function") {
      for (const type of ["markdown"]) {
        try {
          for (const leaf of workspace.getLeavesOfType(type) || []) leaves.push(leaf);
        } catch (_typeError) {
          // Other leaf types are not Markdown editors.
        }
      }
    }
  } catch (_error) {
    return { ok: true, texts: byPath };
  }
  for (const leaf of leaves) {
    try {
      const view = leaf && leaf.view;
      const file = view && view.file;
      const editor = view && view.editor;
      if (!file || !editor || typeof editor.getValue !== "function") continue;
      const path = normalizeVaultRelativePath(file.path || "");
      if (!path || (wantedSet.size > 0 && !wantedSet.has(path))) continue;
      const value = String(editor.getValue() || "");
      if (!byPath.has(path)) {
        byPath.set(path, { text: value, views: [view] });
        continue;
      }
      const entry = byPath.get(path);
      if (entry.text !== value) {
        return { ok: false, code: "editor-conflict", message: RELATION_DISK_EDITOR_CONFLICT_MESSAGE };
      }
      entry.views.push(view);
    } catch (_leafError) {
      // An unreadable buffer is not disk text.
    }
  }
  return { ok: true, texts: byPath };
}

async function readVaultDiskImage(app, path) {
  if (typeof path !== "string" || !isValidVaultRelativePath(path)) {
    return { ok: false, code: "invalid-path", message: RELATION_DISK_INVALID_PATH_MESSAGE };
  }
  const normalized = normalizeVaultRelativePath(path);
  if (!normalized) {
    return { ok: false, code: "invalid-path", message: RELATION_DISK_INVALID_PATH_MESSAGE };
  }
  try {
    const vault = app && app.vault;
    if (!vault) {
      return { ok: false, code: "unreadable", message: RELATION_DISK_UNREADABLE_MESSAGE, path: normalized };
    }
    const adapter = vault.adapter;
    let exists = null;
    if (adapter && typeof adapter.exists === "function") {
      try {
        exists = Boolean(await adapter.exists(normalized));
      } catch (_existsError) {
        exists = null;
      }
    }
    if (exists === false) {
      return { ok: true, path: normalized, missing: true, bytes: null, text: null, sha256: null };
    }
    let bytes = null;
    let threw = null;
    if (adapter && typeof adapter.readBinary === "function") {
      try {
        bytes = relationDiskCoerceBytes(await adapter.readBinary(normalized));
      } catch (error) {
        threw = error;
        bytes = null;
      }
    } else if (adapter && typeof adapter.read === "function") {
      try {
        const text = await adapter.read(normalized);
        bytes = relationDiskCoerceBytes(typeof text === "string" ? text : null);
      } catch (error) {
        threw = error;
        bytes = null;
      }
    } else if (typeof vault.read === "function") {
      try {
        const file = typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(normalized)
          : null;
        if (!file) {
          if (exists === true) {
            return { ok: false, code: "unreadable", message: RELATION_DISK_UNREADABLE_MESSAGE, path: normalized };
          }
          return { ok: true, path: normalized, missing: true, bytes: null, text: null, sha256: null };
        }
        const text = await vault.read(file);
        bytes = relationDiskCoerceBytes(typeof text === "string" ? text : null);
      } catch (error) {
        threw = error;
        bytes = null;
      }
    }
    if (bytes == null) {
      if (exists === true) {
        return { ok: false, code: "unreadable", message: RELATION_DISK_UNREADABLE_MESSAGE, path: normalized };
      }
      if (exists === false || (threw && relationDiskMissingAdapterError(threw))) {
        return { ok: true, path: normalized, missing: true, bytes: null, text: null, sha256: null };
      }
      return { ok: false, code: "unreadable", message: RELATION_DISK_UNREADABLE_MESSAGE, path: normalized };
    }
    const sha256 = sha256HexExactBytes(bytes);
    if (!sha256) {
      return { ok: false, code: "hash-failed", message: RELATION_DISK_HASH_FAILED_MESSAGE, path: normalized };
    }
    const text = decodeUtf8Exact(bytes);
    if (text === null) {
      return {
        ok: false,
        code: "unrepresentable",
        message: RELATION_DISK_UNREPRESENTABLE_MESSAGE,
        path: normalized,
      };
    }
    return { ok: true, path: normalized, missing: false, bytes, text, sha256 };
  } catch (_error) {
    return { ok: false, code: "unreadable", message: RELATION_DISK_UNREADABLE_MESSAGE, path: normalized };
  }
}

async function readVaultDiskText(app, path) {
  const image = await readVaultDiskImage(app, path);
  if (!image || image.ok !== true) return null;
  return image.missing ? null : image.text;
}

async function readVaultDiskBytes(app, path) {
  const image = await readVaultDiskImage(app, path);
  if (!image || image.ok !== true) return null;
  return image.missing ? null : image.bytes;
}

async function saveRelationDiskEditors(app, wanted) {
  const collected = collectRelationDiskEditorTexts(app, wanted);
  if (!collected.ok) return collected;
  const seen = new Set();
  for (const entry of collected.texts.values()) {
    for (const view of entry.views || []) {
      if (!view || seen.has(view)) continue;
      seen.add(view);
      if (typeof view.save !== "function") {
        return { ok: false, code: "save-failed", message: RELATION_DISK_SAVE_FAILED_MESSAGE };
      }
      try {
        await view.save();
      } catch (_error) {
        return { ok: false, code: "save-failed", message: RELATION_DISK_SAVE_FAILED_MESSAGE };
      }
    }
  }
  return { ok: true };
}

async function snapshotVaultDiskPaths(app, paths, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const listed = Array.isArray(paths) ? paths : [];
  const strict = relationDiskWantedPathsStrict(listed);
  if (!strict.ok) return strict;
  const wanted = strict.wanted;
  const collected = collectRelationDiskEditorTexts(app, wanted);
  if (!collected.ok) return collected;
  if (opts.save === true) {
    const saved = await saveRelationDiskEditors(app, wanted);
    if (!saved || saved.ok !== true) return saved;
  }
  const snapshots = [];
  for (const path of wanted) {
    const image = await readVaultDiskImage(app, path);
    if (!image || image.ok !== true) return image;
    snapshots.push({
      path,
      text: image.missing ? null : image.text,
      sha256: image.missing ? null : image.sha256,
      missing: image.missing === true,
    });
  }
  return { ok: true, snapshots };
}

// The exact texts that undo one bob run, from the snapshots taken before it
// and the report it printed: every file that it wrote, or none. Bob's hashes
// prove that a snapshot is what bob read, and that the file on disk is what
// bob wrote. A refusal has the `path` that failed, and a `code`: "unlisted"
// (written, but never snapshotted), "before" (changed before bob read it), or
// "after" (changed since bob wrote it).
async function buildVaultUndoRestores(app, snapshots, report) {
  const refuse = (code, path = "") => ({ ok: false, restores: [], code, path });
  const applied = relationMoveAppliedPaths(report);
  if (!applied) return refuse("unlisted");
  const images = relationMoveWriteImageMap(report);
  const byPath = new Map(
    (Array.isArray(snapshots) ? snapshots : []).map((row) => [row.path, row]),
  );
  const restores = [];
  for (const path of applied) {
    const image = images.get(path);
    const before = byPath.get(path);
    if (!image || !before) return refuse("unlisted", path);
    const created = before.missing === true;
    if (
      (!created && (before.text == null || !before.sha256)) ||
      !relationMoveHashEquals(image.before_sha256, created ? null : before.sha256)
    ) {
      return refuse("before", path);
    }
    const after = await readVaultDiskImage(app, path);
    if (
      !after || after.ok !== true ||
      !relationMoveHashEquals(image.after_sha256, after.missing ? null : after.sha256)
    ) {
      return refuse("after", path);
    }
    const afterText = after.missing ? null : after.text;
    if (afterText === before.text) continue;
    const vault = app && app.vault;
    restores.push({
      path,
      file: vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null,
      before: created ? "" : String(before.text || ""),
      after: typeof afterText === "string" ? afterText : "",
      ...(created ? { created: true } : {}),
    });
  }
  return { ok: true, restores };
}
