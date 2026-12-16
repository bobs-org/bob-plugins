// Read-only version sheet for every history the shared SnapshotService lists:
// album, track, record, project, area, notebook, and ordinary notes (and a
// prose note reached from a Ref Card). It is the Prose card's version sheet
// with the same keys and layout, reading kept bytes through
// `bob snapshots show` and comparing through `bob snapshots diff -f json`,
// both only while the sheet is open. An album or track opens on its Contents;
// a project or area on its frozen Outline; anything else on its full text.
// Kept bytes always render inert (241tqa).
const SNAPSHOT_VERSION_VIEWS = Object.freeze({
  contents: ["Contents", "Contents of this version (Tab)"],
  outline: ["Outline", "Frozen outline of this version (Tab)"],
  full: ["Full text", "Full text (Tab)"],
  since: ["Changes since", "Changes since this version (Tab)"],
  in: ["Changes in", "Changes in this version (Tab)"],
});
const SNAPSHOT_VERSION_KIND_WORDS = Object.freeze({
  prose: "Prose", album: "Album", project: "Project", area: "Area", notebook: "Notebook", note: "Note",
});

// A track page says `type: [[track]]`; any other page an album prints is a record.
function snapshotVersionTargetIsTrack(plugin, target) {
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(`${target}.md`);
    const frontmatter = file ? plugin.app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
    return typeof noteCardIsTrackKind === "function" && noteCardIsTrackKind(frontmatter) === true;
  } catch (_) {
    return false;
  }
}

function snapshotVersionFirstView(plugin, data) {
  if (data?.kind === "album") {
    return data.target && !snapshotVersionTargetIsTrack(plugin, data.target) ? "full" : "contents";
  }
  if (data?.kind === "project" || data?.kind === "area") return "outline";
  return "full";
}

// The page every command names: a track or record page scopes bob to its own
// prints; any other sheet names the subject note.
function snapshotVersionNotePath(data) {
  const subject = data?.subject;
  if (data?.target && subject && data.target !== subject.route) return `${data.target}.md`;
  return cabinetSnapshotsPath(subject?.subject || data?.path || "");
}

// A note's own title for the sheet's kicker: its `title`, else its file name.
function snapshotVersionNoteTitle(plugin, route) {
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(`${route}.md`);
    const title = file ? plugin.app.metadataCache?.getFileCache?.(file)?.frontmatter?.title : "";
    if (typeof title === "string" && title.trim()) return title.trim();
  } catch (_) {}
  return String(route || "").split("/").pop() || "";
}

function snapshotVersionSheetAvailable(plugin) {
  try {
    return typeof plugin?.snapshotServiceShow === "function" && plugin.snapshotServiceAvailable?.() === true;
  } catch (_) {
    return false;
  }
}

class NoteSnapshotVersionModal extends ProseSnapshotVersionModal {
  constructor(app, settings = {}) {
    super(app, { ...settings, path: snapshotVersionNotePath(settings.data) || settings.path });
    this.snapshotFirstView = snapshotVersionFirstView(this.snapshotPlugin, this.snapshotData);
    const views = this.snapshotAvailableViews();
    const asked = String(settings.view || "");
    this.snapshotView = views.includes(asked) ? asked : views[0];
    this.snapshotContentsCache = new Map();
    this.snapshotMemberCache = new Map();
  }

  onOpen() {
    super.onOpen();
    try {
      this.contentEl?.classList?.add?.("bob-note-snapshot-sheet");
      this.contentEl?.setAttribute?.("data-snapshot-kind", this.snapshotData?.kind || "");
    } catch (_) {}
  }

  snapshotSubjectPath() {
    return cabinetSnapshotsPath(this.snapshotData?.subject?.subject || this.snapshotPath);
  }

  snapshotIsCurrent(request) {
    return request === this.snapshotRequest && this.snapshotPlugin?.proseSnapshotVersionModal === this;
  }

  snapshotSetStatus(text) {
    if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = text;
  }

  // The first view, then the comparisons once this bob can compare. Contents
  // is itself a comparison, so without one an album shows its note's text.
  snapshotAvailableViews() {
    const first = this.snapshotFirstView || "full";
    const compare = this.snapshotPlugin?.snapshotServiceCanCompare?.() === true;
    if (!compare) return [first === "contents" ? "full" : first];
    return [first, "since", "in"];
  }

  snapshotViewSpecs() {
    return this.snapshotAvailableViews().map((name) => [name, ...SNAPSHOT_VERSION_VIEWS[name]]);
  }

  snapshotViewLabel(version) {
    const ordinal = version?.ordinal ?? "";
    if (this.snapshotView === "since") return `Changes since version ${ordinal}`;
    if (this.snapshotView === "in") return `Changes in version ${ordinal}`;
    if (this.snapshotView === "contents") return `Contents, version ${ordinal}`;
    if (this.snapshotView === "outline") return `Outline, version ${ordinal}`;
    return `Full text, version ${ordinal}`;
  }

  snapshotPageName() {
    const data = this.snapshotData;
    const subject = data?.subject;
    if (data?.target && subject && data.target !== subject.route) {
      return cabinetSnapshotsTargetName(this.snapshotPlugin, subject, data.target);
    }
    return snapshotVersionNoteTitle(this.snapshotPlugin, subject?.route || this.snapshotPath.replace(/\.md$/i, ""));
  }

  snapshotHeaderKicker(doc) {
    const kind = SNAPSHOT_VERSION_KIND_WORDS[this.snapshotData?.kind] || "Note";
    const name = this.snapshotPageName();
    const subject = this.snapshotData?.subject;
    const scoped = this.snapshotData?.target && subject && this.snapshotData.target !== subject.route;
    const text = [kind, name, scoped ? "album history" : ""].filter(Boolean).join(" · ");
    return cabinetSnapshotsSheetEl(doc, "p", "bob-note-snapshot-sheet-kicker", text);
  }

  // A page's own prints don't carry the album-wide count, so a track or
  // record sheet leaves it out, as its card does.
  snapshotHeaderMeta(doc, version) {
    const metadata = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-sheet-meta");
    metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", cabinetSnapshotsDateLabel(version.captured)));
    if (version.text === "damaged") {
      metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", "damaged"));
    } else if (!this.snapshotData?.target) {
      const measure = cabinetSnapshotsMeasureText(version.measure);
      if (measure) metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", measure));
      const change = cabinetSnapshotsRowChange(version);
      if (change) metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", change));
    }
    if (version.label) metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-label", version.label));
    return metadata;
  }

  snapshotHeaderChips(doc, header, version) {
    const holder = cabinetSnapshotsSheetEl(doc, "span", "bob-note-snapshot-sheet-chips");
    for (const badge of cabinetSnapshotsVersionChips(this.snapshotPlugin, this.snapshotData, version)) {
      const chip = cabinetSnapshotsSheetEl(doc, badge.path ? "button" : "span", "bob-prose-snapshot-sheet-chip", badge.label);
      chip.title = badge.title;
      if (badge.path) {
        chip.type = "button";
        chip.setAttribute("aria-label", `Open reading copy: ${badge.label}`);
        chip.addEventListener("click", (event) => {
          event?.preventDefault?.();
          cabinetSnapshotsOpenReference(this.snapshotPlugin, badge.path, this.snapshotPath, event);
          this.close();
        });
      }
      holder.appendChild(chip);
    }
    header.appendChild(holder);
  }

  // Kept bytes wear no live note's reading look.
  snapshotReadingClasses() {
    return "";
  }

  // Every load supersedes any answer still on its way, even one that settles
  // at once (a first version's Changes in, a cached view).
  snapshotLoadCurrentView() {
    this.snapshotRequest += 1;
    if (this.snapshotView === "contents") return this.snapshotLoadContents();
    if (this.snapshotView === "full" || this.snapshotView === "outline") return this.snapshotLoadText();
    return this.snapshotLoadDiff(this.snapshotView);
  }

  snapshotClearBody() {
    if (this.snapshotBodyEl) snapshotVersionClear(this.snapshotBodyEl);
  }

  async snapshotLoadText() {
    const version = this.snapshotCurrentVersion();
    if (!version || version.text === "damaged") {
      this.snapshotSetStatus("Bob marked this kept text as damaged.");
      this.snapshotClearBody();
      return { ok: false, code: "damaged" };
    }
    if (typeof this.snapshotText === "string") {
      this.snapshotSetStatus("");
      await this.snapshotRenderMarkdown(this.snapshotText);
      return { ok: true, text: this.snapshotText };
    }
    const request = ++this.snapshotRequest;
    this.snapshotSetStatus("Loading kept text…");
    let result = null;
    try {
      result = await this.snapshotPlugin.snapshotServiceShow(this.snapshotPath, version.id);
    } catch (error) {
      result = { ok: false, code: "show-failed", message: String(error?.message || "Bob could not read this kept version.") };
    }
    if (!this.snapshotIsCurrent(request)) return result;
    if (!result || result.ok !== true || typeof result.text !== "string") {
      this.snapshotSetStatus(result?.message || "Bob could not read this kept version.");
      return result || { ok: false, code: "bad-result" };
    }
    this.snapshotText = result.text;
    this.snapshotSetStatus("");
    await this.snapshotRenderMarkdown(result.text);
    return result;
  }

  // Inert: never Obsidian's renderer, so nothing in the kept text runs.
  async snapshotRenderMarkdown(markdown) {
    const body = this.snapshotBodyEl;
    if (!body || !["full", "outline"].includes(this.snapshotView)) return false;
    const page = snapshotInertRender(body.ownerDocument, markdown, { className: `bob-prose-snapshot-page is-${this.snapshotView}` });
    snapshotVersionClear(body);
    body.appendChild(page);
    return true;
  }

  // The version before this one in the whole history, even on a track or
  // record sheet that lists only its own prints.
  snapshotPreviousInHistory(version) {
    const all = this.snapshotData?.subject?.versions || this.snapshotData?.versions || [];
    const index = all.findIndex((item) => item.id === version?.id);
    return index > 0 ? all[index - 1] : null;
  }

  snapshotRenderComparison(view, diff) {
    this.snapshotSetStatus("");
    snapshotVersionRenderChanges(this.snapshotBodyEl?.ownerDocument, this.snapshotBodyEl, diff, cabinetSnapshotsDiffEmptyMessage(view));
    return { ok: true, report: diff };
  }

  async snapshotLoadDiff(view) {
    const version = this.snapshotCurrentVersion();
    const previous = this.snapshotPreviousInHistory(version);
    const blocked = cabinetSnapshotsDiffUnavailable(view, version, previous);
    if (blocked) {
      this.snapshotSetStatus(blocked);
      this.snapshotClearBody();
      return { ok: false, code: "unavailable" };
    }
    const cached = this.snapshotDiffCache[view];
    if (view === "in" && cached?.diff) return this.snapshotRenderComparison(view, cached.diff);
    const request = ++this.snapshotRequest;
    this.snapshotSetStatus("Loading comparison…");
    let options = { from: previous?.id || "", to: version.id };
    let buffer = null;
    if (view === "since") {
      // A single-file note compares with its editor's unsaved text; an album
      // compares with its saved files.
      if (this.snapshotData?.kind !== "album") buffer = await cabinetSnapshotsLiveBuffer(this.snapshotPlugin, this.snapshotSubjectPath());
      if (!this.snapshotIsCurrent(request)) return { ok: false, code: "stale" };
      if (typeof buffer === "string" && cached?.buffer === buffer && cached.diff) return this.snapshotRenderComparison(view, cached.diff);
      options = typeof buffer === "string" ? { from: version.id, stdin: buffer } : { from: version.id };
    }
    let result = null;
    try {
      result = await this.snapshotPlugin.snapshotServiceDiff(this.snapshotPath, options);
    } catch (error) {
      result = { ok: false, code: "diff-failed", message: String(error?.message || "Bob could not compare these versions.") };
    }
    if (!this.snapshotIsCurrent(request)) return result;
    if (!result || result.ok !== true) {
      this.snapshotSetStatus(result?.message || "Bob could not compare these versions.");
      return result || { ok: false, code: "bad-result" };
    }
    const diff = snapshotVersionDecodeDiff(result.report);
    if (!diff) {
      this.snapshotSetStatus("Bob returned an incomplete comparison.");
      return { ok: false, code: "bad-shape" };
    }
    this.snapshotDiffCache[view] = view === "since" ? { buffer, diff } : { diff };
    return this.snapshotRenderComparison(view, diff);
  }

  // Contents is this version compared with itself: every record in edition
  // order, with its title and groups, and no body until one is opened.
  async snapshotLoadContents() {
    const version = this.snapshotCurrentVersion();
    if (!version || version.text === "damaged") {
      this.snapshotSetStatus("Bob marked this kept text as damaged.");
      this.snapshotClearBody();
      return { ok: false, code: "damaged" };
    }
    const render = (diff) => {
      this.snapshotSetStatus("");
      const scoped = this.snapshotData?.target && this.snapshotData.target !== this.snapshotData.subject?.route;
      snapshotVersionRenderContents(this.snapshotBodyEl?.ownerDocument, this.snapshotBodyEl, diff, {
        title: scoped ? this.snapshotPageName() : "",
        openMember: (path, body) => { void this.snapshotLoadMember(version, path, body); },
      });
      return { ok: true, report: diff };
    };
    const cached = this.snapshotContentsCache.get(version.id);
    if (cached) return render(cached);
    const request = ++this.snapshotRequest;
    this.snapshotSetStatus("Loading contents…");
    let result = null;
    try {
      result = await this.snapshotPlugin.snapshotServiceDiff(this.snapshotPath, { from: version.id, to: version.id });
    } catch (error) {
      result = { ok: false, code: "diff-failed", message: String(error?.message || "Bob could not list this version's records.") };
    }
    if (!this.snapshotIsCurrent(request)) return result;
    if (!result || result.ok !== true) {
      this.snapshotSetStatus(result?.message || "Bob could not list this version's records.");
      return result || { ok: false, code: "bad-result" };
    }
    const diff = snapshotVersionDecodeDiff(result.report);
    if (!diff || diff.engine !== "records") {
      this.snapshotSetStatus("Bob returned no contents for this version.");
      return { ok: false, code: "bad-shape" };
    }
    this.snapshotContentsCache.set(version.id, diff);
    return render(diff);
  }

  // One record's (or the album note's) kept text, fetched the first time its
  // row opens.
  async snapshotLoadMember(version, path, body) {
    if (!body?.ownerDocument) return { ok: false, code: "no-body" };
    const doc = body.ownerDocument;
    const key = `${version.id}\n${path}`;
    const paint = (text) => {
      snapshotVersionClear(body);
      body.appendChild(snapshotInertRender(doc, text, { className: "bob-snapshot-member-page" }));
    };
    if (this.snapshotMemberCache.has(key)) {
      paint(this.snapshotMemberCache.get(key));
      return { ok: true };
    }
    snapshotVersionClear(body);
    const status = cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-sheet-status", "Loading kept text…");
    status.setAttribute("role", "status");
    body.appendChild(status);
    let result = null;
    try {
      result = await this.snapshotPlugin.snapshotServiceShow(this.snapshotPath, version.id, { file: path });
    } catch (error) {
      result = { ok: false, message: String(error?.message || "Bob could not read this kept file.") };
    }
    if (this.snapshotPlugin?.proseSnapshotVersionModal !== this) return result;
    if (!result || result.ok !== true || typeof result.text !== "string") {
      status.textContent = result?.message || "Bob could not read this kept file.";
      return result || { ok: false };
    }
    this.snapshotMemberCache.set(key, result.text);
    paint(result.text);
    return result;
  }

  async snapshotSourceText() {
    if (typeof this.snapshotText === "string") return this.snapshotText;
    const version = this.snapshotCurrentVersion();
    if (version?.text !== "kept" || typeof this.snapshotPlugin?.snapshotServiceShow !== "function") return null;
    const result = await this.snapshotPlugin.snapshotServiceShow(this.snapshotPath, version.id);
    if (result?.ok !== true || typeof result.text !== "string") return null;
    if (this.snapshotCurrentVersion() === version) this.snapshotText = result.text;
    return result.text;
  }
}

// Opens the version sheet on one kept version of a service history: `data`
// as cabinetSnapshotsSubjectData shapes it, `options.view` a first view.
function snapshotVersionOpen(plugin, data, version, options = {}) {
  try {
    if (!plugin || !data || !version || version.text === "not_kept") return false;
    try { plugin.proseSnapshotVersionModal?.close?.(); } catch (_) {}
    const modal = new NoteSnapshotVersionModal(plugin.app, { plugin, data, versionId: version.id, view: options.view || "" });
    plugin.proseSnapshotVersionModal = modal;
    if (typeof modal.open === "function") modal.open();
    else modal.onOpen?.();
    return true;
  } catch (_) {
    return false;
  }
}
