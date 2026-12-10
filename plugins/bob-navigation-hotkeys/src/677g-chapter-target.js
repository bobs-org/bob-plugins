// Chapter source opening for Cmd+Enter (`#task #chapter`).
// Resolves the selected task's actual project and block identity, then
// uses the shared book detail service (owned by bob-ledger-tools) to
// prove its reference and retrieve the matching chapter row. Never
// assumes a `book_` path, parses PDF contents, or reads the source
// bundle; supported task-link/embedded targets reuse the existing
// block-link resolution. `pdf_page` is a physical, one-based PDF page
// sent through the safe Highlights opener/page URL. Audio uses the
// reference's existing Listen-target resolution (saved audio or a
// permitted Audible/source URL) without invented timestamp seeks. An
// authored/no locator opens the known source at its default position
// without claiming a page. Missing source, ambiguous ownership,
// malformed detail, or an invalid page yields an informative refusal
// that never falls through to an unrelated link. The explicit command
// may request detail; `dry: true` hint resolution consults cached
// detail only and never spawns, launches, mutates, or vault-scans.
//
// Chapter extras ride the frozen target's `detail` object
// (`{ audioPath, listenUrl, refPath, chapterBlockId }`) so the shared
// `freezeHighlightsTarget` shape never changes.

// Exact `#task #chapter` (case-sensitive `#chapter`): `#task
// #chapters`, `#task #chapter/sub`, `#task #Chapter`, and prose/code
// never match. The lookahead rejects the longer tag, mirroring
// REF_AFTER_TASK_RE.
const CHAPTER_AFTER_TASK_RE = /(^|[\s([{])#task(\s+)#chapter(?=$|[\s)\]},.;:!?])/;

// The trailing `^block-id` on a task line, or null. Mirrors the vault
// convention used by Task Links: the id is alphanumerics and dashes.
function chapterTrailingBlockId(lineText) {
  try {
    const match = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(String(lineText || ""));
    return match ? match[1] : null;
  } catch (_error) {
    return null;
  }
}

// The ledger plugin instance that owns the shared book detail
// service, or null when it is unavailable. Never throws.
function chapterLedgerPlugin(host) {
  try {
    const plugins =
      host && host.app && host.app.plugins && host.app.plugins.plugins;
    const ledger = plugins ? plugins["bob-ledger-tools"] : null;
    return ledger && typeof ledger === "object" ? ledger : null;
  } catch (_error) {
    return null;
  }
}

// Whether `lineText` is a chapter task line: exact `#task #chapter`
// per CHAPTER_AFTER_TASK_RE. Never throws; code exclusion is the
// caller's task-line/context check.
function isChapterTaskLineText(lineText) {
  try {
    return CHAPTER_AFTER_TASK_RE.test(String(lineText || ""));
  } catch (_error) {
    return false;
  }
}

// Wrap a chapter resolution as a frozen `error` target with the same
// shape the Highlights opener already refuses informatively. Never
// throws, so a known chapter failure never falls through to an
// unrelated link.
function chapterErrorTarget(host, options) {
  const opts = options && typeof options === "object" ? options : {};
  const refPath = typeof opts.refPath === "string" ? opts.refPath : null;
  const chapterBlockId =
    typeof opts.chapterBlockId === "string" ? opts.chapterBlockId : null;
  let frontmatter = null;
  try {
    frontmatter =
      host && typeof host._getHighlightsNoteFrontmatter === "function"
        ? host._getHighlightsNoteFrontmatter(refPath || null)
        : null;
  } catch (_error) {
    frontmatter = null;
  }
  return freezeHighlightsTarget({
    kind: "error",
    pdfPath: null,
    page: null,
    title:
      (typeof opts.title === "string" && opts.title.trim()) ||
      getHighlightsRefTitle(frontmatter, refPath || null, null),
    snippet: null,
    detail: Object.freeze({
      audioPath: null,
      listenUrl: null,
      refPath: refPath || null,
      chapterBlockId: chapterBlockId || null,
    }),
    captionCount: null,
    archived: null,
    blockId: chapterBlockId || null,
    via: opts.via,
    railLines: opts.rail,
    message: String(opts.message || "Can't open this chapter"),
  });
}

function chapterSafeVaultAudioPath(value) {
  try {
    if (typeof value !== "string" || /[\r\n\0]/.test(value)) return null;
    const raw = value.trim().replace(/\\/g, "/");
    if (!raw || raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) return null;
    if (raw.split("/").some((part) => !part || part === "." || part === "..")) return null;
    const normalized = normalizeVaultRelativePath(raw);
    return normalized && !normalized.split("/").some((part) => part === "..") ? normalized : null;
  } catch (_error) {
    return null;
  }
}

function chapterVaultAudioExists(host, path) {
  try {
    return Boolean(host?.app?.vault?.getAbstractFileByPath?.(path));
  } catch (_error) {
    return false;
  }
}

function chapterSafeListenUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname) return null;
    return parsed;
  } catch (_error) {
    return null;
  }
}

// Mirrors the Ref Card's validated Listen target: prefer a safe existing
// vault audio file, then allow its validated HTTP(S) source only for a
// narrator, Spotify episode, Audible title, or MP3. Never invents seeks.
function chapterListenTarget(host, refRow, refPath) {
  try {
    let frontmatter = null;
    try {
      frontmatter =
        host && typeof host._getHighlightsNoteFrontmatter === "function"
          ? host._getHighlightsNoteFrontmatter(refPath)
          : null;
    } catch (_error) {
      frontmatter = null;
    }
    for (const candidate of [refRow?.audio, frontmatter?.audio]) {
      const audioPath = chapterSafeVaultAudioPath(candidate);
      if (audioPath && chapterVaultAudioExists(host, audioPath)) {
        return { audioPath, listenUrl: null };
      }
    }
    const source =
      frontmatter && typeof frontmatter.source_url === "string"
        ? frontmatter.source_url.trim()
        : frontmatter && typeof frontmatter.url === "string"
          ? frontmatter.url.trim()
          : "";
    const narrator =
      frontmatter && typeof frontmatter.narrator === "string"
        ? frontmatter.narrator.trim()
        : "";
    const parsed = chapterSafeListenUrl(source);
    if (!parsed) {
      return { audioPath: null, listenUrl: null };
    }
    const hostName = String(parsed.hostname || "").replace(/^www\./i, "").toLowerCase();
    const isSpotify = hostName === "open.spotify.com" && /^\/episode\/[^/]+/i.test(parsed.pathname || "");
    const isAudible = hostName.endsWith("audible.com") || hostName.endsWith("audible.co.uk");
    const isMp3 = /\.mp3$/i.test(parsed.pathname || "");
    const permitted =
      Boolean(narrator) || isSpotify || isAudible || isMp3;
    if (!permitted) {
      return { audioPath: null, listenUrl: null };
    }
    return { audioPath: null, listenUrl: parsed.href };
  } catch (_error) {
    return { audioPath: null, listenUrl: null };
  }
}

// Resolve one chapter task line against its project: prove the owning
// reference through the book index, fetch the matching detail row
// (cached only when `dry` is true), and map its locator onto a
// Highlights `page`, `audio`, or default-position `reading` target.
// Never throws; every failure is an informative `error` target.
function chapterStillSelected(validateSelection) {
  try { return typeof validateSelection !== "function" || validateSelection() === true; }
  catch (_error) { return false; }
}

function chapterSelectionValidator(editor, file, lineIndex, lineText) {
  const expectedPath = normalizeVaultRelativePath(file?.path);
  return () => {
    try {
      if (!expectedPath || normalizeVaultRelativePath(file?.path) !== expectedPath) return false;
      const cursor = editor?.getCursor?.();
      if (!cursor || cursor.line !== lineIndex) return false;
      const current = String(editor?.getValue?.() || "").split(/\r?\n/)[lineIndex];
      return current === lineText;
    } catch (_error) {
      return false;
    }
  };
}

function chapterCurrentOwner(ledger, project) {
  try {
    const entry = ledger?.apiRefLibraryReferenceForProject?.(project) || null;
    const path = normalizeVaultRelativePath(entry?.path);
    const row = entry?.row || null;
    const rowProject = normalizeVaultRelativePath(row?.book?.project);
    if (!entry || !path || !row || row.book_status !== "valid" || rowProject !== project) return null;
    return { path, row };
  } catch (_error) {
    return null;
  }
}

async function resolveChapterTargetForProject(host, lineText, projectPath, via, rail, dry, validateSelection) {
  const text = String(lineText || "");
  const project = normalizeVaultRelativePath(projectPath);
  const chapterBlockId = chapterTrailingBlockId(text);
  if (!project || project.startsWith("/") || /^[A-Za-z]:/.test(project) || project.includes("\0")
    || project.split("/").some((part) => part === "..") || !/\.md$/i.test(project)) {
    return chapterErrorTarget(host, {
      title: null,
      refPath: null,
      chapterBlockId: null,
      via,
      rail,
      message: "Chapter task has no project to resolve",
    });
  }
  if (!chapterBlockId) {
    return chapterErrorTarget(host, {
      title: null,
      refPath: null,
      chapterBlockId: null,
      via,
      rail,
      message: "Chapter task has no block id to match",
    });
  }
  const ledger = chapterLedgerPlugin(host);
  if (!ledger || typeof ledger.apiRefLibraryReferenceForProject !== "function") {
    return chapterErrorTarget(host, {
      title: null,
      refPath: null,
      chapterBlockId,
      via,
      rail,
      message: "Book chapters need bob-ledger-tools",
    });
  }
  let refEntry = null;
  if (dry === true) {
    refEntry = chapterCurrentOwner(ledger, project);
  } else if (typeof ledger.apiRefLibraryReportRequest === "function") {
    let indexState = null;
    try { indexState = await ledger.apiRefLibraryReportRequest(); } catch (_error) { indexState = null; }
    if (!chapterStillSelected(validateSelection)) {
      return chapterErrorTarget(host, { chapterBlockId, via, rail, message: "Chapter selection changed while the book index loaded" });
    }
    if (!indexState?.snapshot || indexState.stale === true || indexState.error) {
      return chapterErrorTarget(host, { chapterBlockId, via, rail, message: "Book reference index is unavailable" });
    }
    refEntry = chapterCurrentOwner(ledger, project);
  } else {
    // Compatibility for an older ledger API can use only a currently cached owner.
    refEntry = chapterCurrentOwner(ledger, project);
  }
  const refPath = refEntry?.path || null;
  if (!chapterStillSelected(validateSelection)) {
    return chapterErrorTarget(host, { refPath, chapterBlockId, via, rail, message: "Chapter selection changed" });
  }
  if (!refPath || !refEntry?.row) {
    return chapterErrorTarget(host, {
      title: null,
      refPath: null,
      chapterBlockId,
      via,
      rail,
      message: "No book reference owns this project",
    });
  }
  let refRow = refEntry.row;
  let detailState = null;
  try {
    if (dry === true) {
      detailState =
        typeof ledger.apiRefLibraryDetailCached === "function"
          ? ledger.apiRefLibraryDetailCached(refPath)
          : null;
    } else if (typeof ledger.apiRefLibraryDetailRequest === "function") {
      detailState = await ledger.apiRefLibraryDetailRequest(refPath);
    } else if (typeof ledger.apiRefLibraryDetailCached === "function") {
      detailState = ledger.apiRefLibraryDetailCached(refPath);
    }
  } catch (_error) {
    detailState = null;
  }
  if (!chapterStillSelected(validateSelection)) {
    return chapterErrorTarget(host, { title: refRow.title || null, refPath, chapterBlockId, via, rail,
      message: "Chapter selection changed while chapter details loaded" });
  }
  const currentOwner = chapterCurrentOwner(ledger, project);
  const liveReport = typeof ledger.refLibraryReportState === "function" ? ledger.refLibraryReportState() : null;
  if (!currentOwner || currentOwner.path !== refPath || (liveReport && (liveReport.stale === true || liveReport.error))) {
    return chapterErrorTarget(host, { title: refRow.title || null, refPath, chapterBlockId, via, rail,
      message: "Book reference ownership changed or is unavailable" });
  }
  refRow = currentOwner.row;
  if (!detailState) {
    return chapterErrorTarget(host, {
      title: refRow.title || null,
      refPath,
      chapterBlockId,
      via,
      rail,
      message: "Chapter detail is unavailable",
    });
  }
  const detailRow = detailState.row || null;
  if (detailState.status === "invalid" || detailState.stale === true || detailState.error
    || (detailRow && detailRow.book_status === "invalid")) {
    return chapterErrorTarget(host, {
      title: (detailRow && detailRow.title) || refRow.title || null,
      refPath,
      chapterBlockId,
      via,
      rail,
      message: "Chapter detail is malformed",
    });
  }
  const detailProject = normalizeVaultRelativePath(detailRow?.book?.project);
  const rows =
    detailRow &&
    detailRow.book_status === "valid" &&
    detailRow.book &&
    Array.isArray(detailRow.book.chapters && detailRow.book.chapters.rows)
      ? detailRow.book.chapters.rows
      : null;
  if (!rows || detailState.status !== "ready" || normalizeVaultRelativePath(detailRow?.path) !== refPath || detailProject !== project
    || detailRow.book.chapters.total !== rows.length
    || normalizeVaultRelativePath(currentOwner.row.book.project) !== project) {
    if (dry !== true && detailState.status === "missing") {
      return chapterErrorTarget(host, {
        title: refRow.title || null,
        refPath,
        chapterBlockId,
        via,
        rail,
        message: "Chapter detail is still loading or its project identity changed",
      });
    }
    return chapterErrorTarget(host, {
      title: refRow.title || null,
      refPath,
      chapterBlockId,
      via,
      rail,
      message:
        dry === true
          ? "Chapter detail is not cached yet"
          : "Chapter detail has no chapter rows",
    });
  }
  const detailCurrentId = detailRow.book.chapters.current?.block_id || "";
  const indexedCurrentId = currentOwner.row.book.chapters.current?.block_id || "";
  if (detailCurrentId !== indexedCurrentId) {
    return chapterErrorTarget(host, { title: refRow.title || null, refPath, chapterBlockId, via, rail,
      message: "Book chapter identity changed while details loaded" });
  }
  let chapter = null;
  try {
    const matches = rows.filter((row) => row && row.block_id === chapterBlockId);
    chapter = matches.length === 1 ? matches[0] : null;
  } catch (_error) {
    chapter = null;
  }
  if (!chapter) {
    return chapterErrorTarget(host, {
      title: refRow.title || null,
      refPath,
      chapterBlockId,
      via,
      rail,
      message: `Can't find chapter ${chapterBlockId} in this book`,
    });
  }
  const chapterTitle =
    (chapter.title && String(chapter.title).trim()) || refRow.title || "Untitled";
  const locator = chapter.locator || null;
  const locatorKind = locator && typeof locator.kind === "string" ? locator.kind : null;
  const detailExtra = (audioPath, listenUrl) =>
    Object.freeze({
      audioPath: audioPath || null,
      listenUrl: listenUrl || null,
      refPath,
      chapterBlockId,
    });
  if (locatorKind === "pdf_page") {
    const page = normalizeHighlightsPageOption(locator.value);
    if (page === null) {
      return chapterErrorTarget(host, {
        title: chapterTitle,
        refPath,
        chapterBlockId,
        via,
        rail,
        message: `Chapter ${chapterBlockId} has an invalid page`,
      });
    }
    const pdfPath = normalizeRefSourcePdfPath(
      (detailRow && detailRow.source_pdf) || refRow.source_pdf,
    );
    if (!pdfPath) {
      return chapterErrorTarget(host, {
        title: chapterTitle,
        refPath,
        chapterBlockId,
        via,
        rail,
        message: "Reference has no source PDF to open",
      });
    }
    let frontmatter = null;
    try {
      frontmatter = host._getHighlightsNoteFrontmatter(refPath);
    } catch (_error) {
      frontmatter = null;
    }
    const title = getHighlightsRefTitle(frontmatter, refPath, pdfPath);
    if (dry === true && !host._highlightsPdfExistsSync(pdfPath)) {
      return chapterErrorTarget(host, {
        title: title || chapterTitle,
        refPath,
        chapterBlockId,
        via,
        rail,
        message: `Reference PDF not found: ${pdfPath}`,
      });
    }
    return freezeHighlightsTarget({
      kind: "page",
      pdfPath,
      page,
      title: title || chapterTitle,
      snippet: null,
      detail: detailExtra(null, null),
      captionCount: null,
      archived: null,
      blockId: chapterBlockId,
      via,
      railLines: rail,
      message: null,
    });
  }
  if (locatorKind === "audio_ms") {
    const resolved = chapterListenTarget(host, detailRow || refRow, refPath);
    if (!resolved.audioPath && !resolved.listenUrl) {
      return chapterErrorTarget(host, {
        title: chapterTitle,
        refPath,
        chapterBlockId,
        via,
        rail,
        message: "Reference has no listen target for this chapter",
      });
    }
    return freezeHighlightsTarget({
      kind: "audio",
      pdfPath: null,
      page: null,
      title: chapterTitle,
      snippet: null,
      detail: detailExtra(resolved.audioPath, resolved.listenUrl),
      captionCount: null,
      archived: null,
      blockId: chapterBlockId,
      via,
      railLines: rail,
      message: null,
    });
  }
  const pdfPath = normalizeRefSourcePdfPath(
    (detailRow && detailRow.source_pdf) || refRow.source_pdf,
  );
  if (pdfPath) {
    let frontmatter = null;
    try {
      frontmatter = host._getHighlightsNoteFrontmatter(refPath);
    } catch (_error) {
      frontmatter = null;
    }
    const title = getHighlightsRefTitle(frontmatter, refPath, pdfPath);
    return freezeHighlightsTarget({
      kind: "reading",
      pdfPath,
      page: null,
      title: title || chapterTitle,
      snippet: null,
      detail: detailExtra(null, null),
      captionCount: null,
      archived: null,
      blockId: chapterBlockId,
      via,
      railLines: rail,
      message: null,
    });
  }
  const resolved = chapterListenTarget(host, detailRow || refRow, refPath);
  if (resolved.audioPath || resolved.listenUrl) {
    return freezeHighlightsTarget({
      kind: "audio",
      pdfPath: null,
      page: null,
      title: chapterTitle,
      snippet: null,
      detail: detailExtra(resolved.audioPath, resolved.listenUrl),
      captionCount: null,
      archived: null,
      blockId: chapterBlockId,
      via,
      railLines: rail,
      message: null,
    });
  }
  return chapterErrorTarget(host, {
    title: chapterTitle,
    refPath,
    chapterBlockId,
    via,
    rail,
    message: "Reference has no source to open",
  });
}

// Direct chapter check for the cursor line: the note under the cursor
// is the book project itself. Returns a target or null. Never throws.
async function maybeResolveChapterDirect(host, editor, file, options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const dry = opts.dry === true;
    const content = String((editor && editor.getValue && editor.getValue()) || "");
    const cursor =
      editor && typeof editor.getCursor === "function" ? editor.getCursor() : null;
    const lines = content.split(/\r?\n/);
    const lineIndex = cursor && Number.isInteger(cursor.line) ? cursor.line : -1;
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return null;
    }
    const filePath = normalizeVaultRelativePath(file && file.path);
    if (!filePath) {
      return null;
    }
    const lineText = String(lines[lineIndex] || "");
    let contexts = null;
    try {
      contexts = getMarkdownLineContexts(content);
    } catch (_error) {
      contexts = null;
    }
    if (
      !isObsidianTaskAtLine(content, lineIndex, contexts, lines) ||
      !isChapterTaskLineText(lineText)
    ) {
      return null;
    }
    const validateSelection = chapterSelectionValidator(editor, file, lineIndex, lineText);
    return await resolveChapterTargetForProject(
      host,
      lineText,
      filePath,
      "cursor",
      { from: lineIndex, to: lineIndex },
      dry,
      validateSelection,
    );
  } catch (_error) {
    return null;
  }
}

// Task-link/embedded fallback: the cursor line links to a chapter task
// in its book project. Returns a target or null (null preserves the
// standard resolver's outcome). Never throws.
async function maybeResolveChapterLinkFallback(host, editor, file, options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const dry = opts.dry === true;
    const content = String((editor && editor.getValue && editor.getValue()) || "");
    const cursor =
      editor && typeof editor.getCursor === "function" ? editor.getCursor() : null;
    const lines = content.split(/\r?\n/);
    const lineIndex = cursor && Number.isInteger(cursor.line) ? cursor.line : -1;
    if (lineIndex < 0 || lineIndex >= lines.length) {
      return null;
    }
    const filePath = normalizeVaultRelativePath(file && file.path);
    if (!filePath) {
      return null;
    }
    const lineText = String(lines[lineIndex] || "");
    const validateSelection = chapterSelectionValidator(editor, file, lineIndex, lineText);
    const taskLink = parseLinkPickerTaskLink(lineText);
    const blockLink = taskLink || parseRefPdfBlockLinkLine(lineText);
    if (!blockLink) {
      return null;
    }
    const via =
      taskLink && taskLink.embedded
        ? "embed"
        : /^\s*!/.test(lineText)
          ? "embed"
          : taskLink
            ? "task-link"
            : /^\s*!/.test(lineText)
              ? "embed"
              : "task-link";
    const linkTarget = `${blockLink.target || ""}#^${blockLink.blockId}`;
    let targetFile = null;
    try {
      targetFile = host.resolveLinkTargetFile(linkTarget, filePath);
    } catch (_error) {
      targetFile = null;
    }
    if (!targetFile || !host.isMarkdownFile(targetFile)) {
      return null;
    }
    const targetPath = normalizeVaultRelativePath(targetFile.path);
    if (!targetPath) {
      return null;
    }
    let targetContent = null;
    try {
      targetContent = await host.readLinkPickerNoteContent(targetPath, targetFile);
    } catch (_error) {
      targetContent = null;
    }
    if (targetContent === null) {
      return null;
    }
    if (!chapterStillSelected(validateSelection)) {
      return chapterErrorTarget(host, {
        chapterBlockId: blockLink.blockId,
        via,
        rail: { from: lineIndex, to: lineIndex },
        message: "Chapter selection changed while the linked task loaded",
      });
    }
    const found = findUniqueLinkPickerTargetLine(targetContent, blockLink.blockId, {
      allowClosed: true,
    });
    if (!found.valid) {
      return null;
    }
    const targetLines = targetContent.split(/\r?\n/);
    let targetContexts = null;
    try {
      targetContexts = getMarkdownLineContexts(targetContent);
    } catch (_error) {
      targetContexts = null;
    }
    if (
      !isObsidianTaskAtLine(targetContent, found.line, targetContexts, targetLines) ||
      !isChapterTaskLineText(found.rawLine)
    ) {
      return null;
    }
    return await resolveChapterTargetForProject(
      host,
      found.rawLine,
      targetPath,
      via,
      { from: lineIndex, to: lineIndex },
      dry,
      validateSelection,
    );
  } catch (_error) {
    return null;
  }
}

// Install the chapter gesture on the shared resolver: a direct
// `#task #chapter` line resolves before the standard targets, and a
// task-link/embedded line to a chapter resolves when the standard
// resolver reports nothing. Chapter failures are informative `error`
// targets that never fall through. Never throws.
BobNavigationHotkeysRefPdfTargetResolverMixin.prototype.resolveHighlightsChapterTargetForProject =
  async function (lineText, projectPath, via, rail, dry) {
    return resolveChapterTargetForProject(this, lineText, projectPath, via, rail, dry);
  };

const origResolveHighlightsTargetAtCursorForChapter =
  BobNavigationHotkeysRefPdfTargetResolverMixin.prototype.resolveHighlightsTargetAtCursor;
BobNavigationHotkeysRefPdfTargetResolverMixin.prototype.resolveHighlightsTargetAtCursor =
  async function (editor, file, options) {
    try {
      const direct = await maybeResolveChapterDirect(this, editor, file, options);
      if (direct) {
        return direct;
      }
    } catch (_error) {
      // Fall through to the standard resolver.
    }
    let result = null;
    try {
      result =
        await origResolveHighlightsTargetAtCursorForChapter.call(this, editor, file, options);
    } catch (_error) {
      result = null;
    }
    if (result && result.kind && result.kind !== "none") {
      return result;
    }
    try {
      const fallback = await maybeResolveChapterLinkFallback(this, editor, file, options);
      if (fallback) {
        return fallback;
      }
    } catch (_error) {
      // Keep the standard resolver's outcome.
    }
    return result;
  };
