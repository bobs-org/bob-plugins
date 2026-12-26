const LEAF_SWITCH_CLOBBER_NOTICE_MS = 8000;

function leafSwitchApp(owner) {
  return owner && owner.app ? owner.app : owner;
}

function leafSwitchNotice(message, durationMs) {
  try {
    new Notice(message, durationMs);
  } catch (error) {
    // Notices must never break navigation cleanup.
  }
}

function leafSwitchViewPath(leaf) {
  try {
    const path = leaf && leaf.view && leaf.view.file && leaf.view.file.path;
    return typeof path === "string" ? path : null;
  } catch (error) {
    return null;
  }
}

function leafSwitchActiveLeaf(app) {
  const workspace = app && app.workspace;
  if (!workspace) {
    return null;
  }
  if (workspace.activeLeaf) {
    return workspace.activeLeaf;
  }
  try {
    return typeof workspace.getLeaf === "function" ? workspace.getLeaf(false) : null;
  } catch (error) {
    return null;
  }
}

function leafSwitchIsMarkdown(owner, file) {
  try {
    if (owner && typeof owner.isMarkdownFile === "function") {
      return owner.isMarkdownFile(file) === true;
    }
  } catch (error) {
    return false;
  }
  return Boolean(file && typeof file.path === "string" && /\.md$/i.test(file.path));
}

async function prepareActiveLeafSwitch(owner, targetFile, targetLeaf = null) {
  const app = leafSwitchApp(owner);
  const vault = app && app.vault;
  const leaf = targetLeaf || leafSwitchActiveLeaf(app);
  const view = leaf && leaf.view;
  const sourceFile = view && view.file;
  const sourcePath = sourceFile && sourceFile.path ? sourceFile.path : null;
  const targetPath = targetFile && targetFile.path ? targetFile.path : "<unknown>";
  let sourceText = null;

  if (sourcePath && sourcePath === targetPath) {
    return Object.freeze({ ok: true, sourcePath, sourceText, targetDiskText: null });
  }

  if (
    sourceFile &&
    sourcePath !== targetPath &&
    leafSwitchIsMarkdown(owner, sourceFile)
  ) {
    const editor = view.editor;
    if (
      !editor ||
      typeof editor.getValue !== "function" ||
      typeof view.save !== "function" ||
      !vault ||
      typeof vault.read !== "function"
    ) {
      leafSwitchNotice(`Could not save ${sourcePath} before switching notes; staying here`);
      return Object.freeze({ ok: false, sourcePath, sourceText: null, targetDiskText: null });
    }

    try {
      await view.save();
      const cancel = view.requestSave && view.requestSave.cancel;
      if (typeof cancel === "function") {
        cancel.call(view.requestSave);
      }
      const sourceDiskText = await vault.read(sourceFile);
      sourceText = editor.getValue();
      if (sourceDiskText !== sourceText) {
        leafSwitchNotice(`Could not save ${sourcePath} before switching notes; staying here`);
        return Object.freeze({ ok: false, sourcePath, sourceText: null, targetDiskText: null });
      }
    } catch (error) {
      leafSwitchNotice(`Could not save ${sourcePath} before switching notes; staying here`);
      return Object.freeze({ ok: false, sourcePath, sourceText: null, targetDiskText: null });
    }
  }

  let targetDiskText = null;
  if (vault && typeof vault.read === "function" && targetFile) {
    try {
      targetDiskText = await vault.read(targetFile);
    } catch (error) {
      leafSwitchNotice(`Could not read ${targetPath} before switching notes; staying here`);
      return Object.freeze({ ok: false, sourcePath, sourceText, targetDiskText: null });
    }
  }
  return Object.freeze({ ok: true, sourcePath, sourceText, targetDiskText });
}

function leafSwitchClobberMessage(context, targetFile) {
  const targetPath = targetFile && targetFile.path ? targetFile.path : "<unknown>";
  const sourcePath = context && context.sourcePath ? context.sourcePath : "<unknown>";
  return `bob: ${targetPath} opened with ${sourcePath}'s text — it may have been overwritten while switching notes. Walk stopped; see vault-git-sync docs, Clobbered notes`;
}

function checkLeafSwitchLanding(owner, targetFile, leaf, context) {
  if (!context || context.sourceText === null || !targetFile) {
    return true;
  }
  const app = leafSwitchApp(owner);
  const targetPath = targetFile.path;
  if (leafSwitchViewPath(leaf) === targetPath) {
    const editor = leaf && leaf.view && leaf.view.editor;
    const landedText = editor && typeof editor.getValue === "function"
      ? editor.getValue()
      : null;
    if (
      typeof landedText === "string" &&
      context.targetDiskText !== context.sourceText &&
      landedText === context.sourceText
    ) {
      leafSwitchNotice(
        leafSwitchClobberMessage(context, targetFile),
        LEAF_SWITCH_CLOBBER_NOTICE_MS,
      );
      return false;
    }
  }

  const checkDisk = async () => {
    try {
      const vault = app && app.vault;
      if (!vault || typeof vault.read !== "function") {
        return;
      }
      const currentDiskText = await vault.read(targetFile);
      if (
        context.targetDiskText !== context.sourceText &&
        currentDiskText === context.sourceText
      ) {
        leafSwitchNotice(
          leafSwitchClobberMessage(context, targetFile),
          LEAF_SWITCH_CLOBBER_NOTICE_MS,
        );
      }
    } catch (error) {
      // The delayed tripwire is best-effort and never rewrites either note.
    }
  };
  try {
    const schedule = typeof window !== "undefined" && window.setTimeout
      ? window.setTimeout.bind(window)
      : setTimeout;
    schedule(() => { void checkDisk(); }, 2500);
  } catch (error) {
    // A missing timer must not make a successful open fail.
  }
  return true;
}

async function openWithLeafSwitchGuard(owner, targetFile, leaf, openAction) {
  if (!leaf || typeof openAction !== "function") {
    return false;
  }
  const context = await prepareActiveLeafSwitch(owner, targetFile, leaf);
  if (!context.ok) {
    return false;
  }
  await openAction();
  return checkLeafSwitchLanding(owner, targetFile, leaf, context);
}

// Open a note, reusing its tab when it has one. `isCurrent` belongs to a walk
// landing: once it returns false, a slow save or tab load no longer opens the
// note, and nothing is reported.
async function openMarkdownFileWithLeafReuse(
  plugin,
  file,
  failureNotice,
  isCurrent = () => true,
) {
  if (!plugin || !plugin.isMarkdownFile(file)) {
    if (failureNotice) {
      new Notice(failureNotice);
    }
    return false;
  }

  const activeView = plugin.getActiveMarkdownView();
  if (activeView && activeView.file && activeView.file.path === file.path) {
    return true;
  }

  try {
    if (!isCurrent()) {
      return false;
    }
    const existingLeaf = plugin.findMarkdownLeafByPath(file.path);
    if (existingLeaf && (await plugin.activateWorkspaceLeaf(existingLeaf, isCurrent))) {
      return true;
    }
    if (!isCurrent()) {
      return false;
    }

    const leaf = plugin.app.workspace.getLeaf(false);
    return await openWithLeafSwitchGuard(plugin, file, leaf, () =>
      isCurrent() ? leaf.openFile(file) : undefined,
    );
  } catch (error) {
    if (failureNotice && isCurrent()) {
      new Notice(failureNotice);
    }
    return false;
  }
}
