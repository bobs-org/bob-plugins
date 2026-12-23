// Open notes: saving them before bob reads the vault, going to a place, and
// reading two versions of a file for the comparison.

const conflictsSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function conflictsVaultPath(path) {
  return Boolean(path) && !/^(?:[/\\]|[a-z]:)/i.test(path) && !path.split(/[/\\]/).includes("..");
}

// Writes what is typed but not saved yet. `paths` limits it to some notes.
// True when one of them is open, so bob may have read it too early.
async function conflictsSaveOpen(app, paths = null) {
  const views = [];
  app.workspace.iterateAllLeaves(({ view }) => {
    if (typeof view?.save !== "function" || !view.file) return;
    if (!paths || paths.includes(view.file.path)) views.push(view);
  });
  for (const view of views) await view.save();
  return views.length > 0;
}

function conflictsLeafFor(app, path) {
  const { workspace } = app;
  const recent = workspace.getMostRecentLeaf?.();
  const holds = (leaf) => leaf?.view?.file?.path === path;
  if (holds(recent)) return recent;
  return workspace.getLeavesOfType("markdown").find(holds) || null;
}

// The editor's text is what is on disk. Obsidian reloads a note a moment after
// another program writes it, and a cursor set before that lands on old lines.
async function conflictsReloaded(app, path, editor) {
  for (let tries = 0; tries < 40; tries += 1) {
    const saved = await app.vault.adapter.read(path);
    if (saved.replace(/\r\n?/g, "\n") === editor.getValue()) return;
    await conflictsSleep(50);
  }
}

// Shows `line` of a note, with the cursor on it. False when there is no such
// note. A property is behind the note's card, so only the note opens.
async function conflictsReveal(app, { path, line }) {
  const file = conflictsVaultPath(path) ? app.vault.getFileByPath(path) : null;
  if (!file || file.extension !== "md") return false;
  const { workspace } = app;
  let leaf = conflictsLeafFor(app, path);
  if (leaf) {
    workspace.setActiveLeaf(leaf, { focus: false });
  } else {
    leaf = workspace.getLeaf(false);
    await leaf.openFile(file, { active: true });
  }
  const { view } = leaf;
  const editor = view?.editor;
  if (!editor || view.file?.path !== path) return true;
  await conflictsReloaded(app, path, editor);
  const last = editor.lineCount() - 1;
  const at = { line: Math.min(Math.max(line - 1, 0), last), ch: 0 };
  const properties = app.metadataCache.getFileCache(file)?.frontmatterPosition;
  if (properties && at.line <= properties.end.line) return true;
  if (view.getMode?.() === "preview") {
    view.setEphemeralState({ line: at.line });
  } else {
    editor.setCursor(at);
    editor.scrollIntoView({ from: at, to: at }, true);
  }
  return true;
}

// `{ text }`, or `{ problem }` for a file that is gone or is not text.
async function conflictsReadText(app, path) {
  if (!conflictsVaultPath(path) || !(await app.vault.adapter.exists(path))) return { problem: "This file is not in the vault." };
  const bytes = new Uint8Array(await app.vault.adapter.readBinary(path));
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return { text: text.replace(/\r\n?/g, "\n") };
  } catch (error) {
    // Not UTF-8, so there are no lines to show.
  }
  return { problem: `Not a text file (${bytes.length.toLocaleString("en-US")} bytes).` };
}
