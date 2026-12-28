// Task-merge writes through bob (`docs/task-merge.md`). The Links stage merges
// a task into a task (`docs/task-relations.md` §21 ML1–ML8), and Send task to…
// files one as a note. Both preview and apply through `bob task merge` JSON,
// the way `api.relationLabels.rename` runs `bob relations rename`.
// Desktop-only: elsewhere every call resolves `desktop_only` and writes
// nothing.
const TASK_MERGE_API_VERSION = 1;
const TASK_MERGE_API_VIA = "bob-ledger-tools";
const TASK_MERGE_MOBILE_MESSAGE = "⤵ merging needs the desktop app";
const TASK_MERGE_FILING_MOBILE_MESSAGE = "Filing a task as a note needs the desktop app";
const TASK_MERGE_UPDATE_BOB_MESSAGE = "Update bob to file tasks as notes";
// Bob waits this long for its lock, 60 s by default. BOB_SPAWN_TIMEOUT_MS ends
// the run at 20 s, and a longer wait could write after that failure showed.
const TASK_MERGE_RETRY_SECONDS = "10";
// The rows of a picker are no use after this long.
const TASK_MERGE_PLACES_TIMEOUT_MS = 10000;
// What `bob` calls a task with no block ID: `inbox.md@4f1c09ab`, or
// `inbox.md@4f1c09ab~2` for the second one with the same text.
const TASK_MERGE_KEY_RE = /^[^@]+@[0-9a-f]{8}(?:~\d+)?$/u;

function taskMergeDecodeReport(stdout, stderr) {
  return taskFilingDecodeReport(stdout, stderr, "merge");
}

// Both commands use the same filing envelope, including refusals and partial
// writes. Preserve the whole error (in particular demote's merge_works).
function taskFilingDecodeReport(stdout, stderr, verb) {
  const label = `bob task ${verb}`;
  let body;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_error) {
    return {
      ok: false,
      code: "unsupported",
      message: `Update bob to ${verb} tasks.`,
      detail: statsFirstLine(stderr),
    };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: "bad-shape",
      message: `${label} returned an unexpected JSON shape.`,
      detail: statsFirstLine(stderr),
    };
  }
  if (body.schema_version !== TASK_MERGE_API_VERSION) {
    return {
      ok: false,
      code: "bad-version",
      message: `${label} returned an unsupported schema version.`,
      detail: statsFirstLine(stderr),
    };
  }
  if (body.ok === false) {
    const error = body.error && typeof body.error === "object" && !Array.isArray(body.error)
      ? body.error
      : {};
    // A run can fail after it wrote notes: at the commit, or partway. Its
    // report still says which ones.
    const wrote = Array.isArray(body.applied_paths) && body.applied_paths.length > 0;
    return {
      ok: false,
      code: typeof error.code === "string" && error.code ? error.code : "bob-error",
      message: typeof error.message === "string" && error.message
        ? error.message
        : `${label} reported an error.`,
      detail: statsFirstLine(stderr),
      error,
      ...(wrote ? { report: body } : {}),
    };
  }
  if (verb === "demote") {
    const { task, home, planned_paths: paths, write_images: images } = body;
    if (body.ok !== true || !task?.block_id || !home?.block_id || !home.path ||
        !Number.isInteger(home.line) || home.line < 1 || !home.text ||
        !Array.isArray(body.rows) || !body.rows.length || !Array.isArray(body.dropped) ||
        !Array.isArray(body.renamed_block_ids) || !Array.isArray(paths) ||
        !paths.includes(home.path) || !paths.includes(task.path) ||
        !Array.isArray(images) || !paths.every((path) => images.some((image) =>
          image?.path === path && image.before_sha256 && image.after_sha256))) {
      return { ok: false, code: "bad-shape", message: `${label} returned an incomplete plan.` };
    }
  } else if (!Array.isArray(body.merges)) {
    return {
      ok: false,
      code: "bad-shape",
      message: `${label} returned a report without merges.`,
      detail: statsFirstLine(stderr),
    };
  }
  return { ok: true, report: body };
}

// A vault task reference as the `bob task merge` locator spelling:
// `note:block-id` (the `.md` suffix is not part of the route).
function taskMergeLocatorText(ref) {
  const rawPath = String((ref && ref.path) || "").trim();
  const blockId = String((ref && ref.blockId) || "").trim();
  if (!rawPath || !blockId) return "";
  const note = rawPath.replace(/\.md$/u, "");
  if (!note) return "";
  return `${note}:${blockId}`;
}

// A source as `bob task merge` takes it: a task with a block ID, or the stable
// `key` of one without. Other keys, such as the Links stage's own, are ignored.
function taskMergeSourceText(ref) {
  const locator = taskMergeLocatorText(ref);
  if (locator) return locator;
  const key = String((ref && ref.key) || "").trim();
  return TASK_MERGE_KEY_RE.test(key) ? key : "";
}

// Every source once, or none at all when one of them can't be named, so a
// merge never leaves a task behind without saying so.
function taskMergeLocatorList(refs) {
  const list = (Array.isArray(refs) ? refs : []).map(taskMergeSourceText);
  return list.includes("") ? [] : [...new Set(list)];
}

// The destination as options, or null when it names none:
//
//   { path, blockId }          a task, or a note inside a notebook
//   { path, blockId, drawer }  a drawer of that task
//   { note }                   a notebook, or a record's Notes
//   { note, section }          a section, created when it is missing
//
// `section` is text as `-s` takes it: quotes keep the exact spelling. A ref
// with a `path` always means a task. The Links stage's rows also carry `note`
// and `section`, for the place the task itself is in.
function taskMergeIntoArgs(into) {
  const ref = into && typeof into === "object" ? into : {};
  const titled = (option, value) => {
    if (value === undefined || value === null) return [];
    const title = String(value).trim();
    return title ? [`--${option}=${title}`] : null;
  };
  if (ref.path !== undefined) {
    const task = taskMergeLocatorText(ref);
    const drawer = titled("drawer", ref.drawer);
    return task && drawer ? ["-i", task, ...drawer] : null;
  }
  const note = String(ref.note || "").trim().replace(/\.md$/u, "");
  const section = titled("section", ref.section);
  return note && section ? ["-i", note, ...section] : null;
}

function taskMergeRequest(sources, into) {
  const from = taskMergeLocatorList(sources);
  const to = taskMergeIntoArgs(into);
  if (from.length === 0 || !to) {
    return { ok: false, code: "missing", message: "Merging needs source tasks and one target task." };
  }
  // An older bob can merge a task into a task, and nothing more is asked of
  // it. The rest needs what a newer one takes and reports.
  const filing = into.path === undefined || to.length > 2 ||
    from.some((text) => TASK_MERGE_KEY_RE.test(text));
  return { ok: true, filing, args: [...to, ...from] };
}

function taskMergePickArgs(picks) {
  const keys = (Array.isArray(picks) ? picks : [])
    .map((pick) => String((pick && pick.key) || "").trim())
    .filter(Boolean);
  return keys.length > 0 ? ["-p", [...new Set(keys)].join(",")] : [];
}

// Bob files tasks as notes when its report has the fields that a client needs
// to show and undo that. A refusal has them too.
function taskMergeDecodeCapability(stdout, stderr) {
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_error) {
    // No JSON at all: a bob from before `task merge`.
  }
  if (body && Array.isArray(body.planned_paths) && Array.isArray(body.write_images)) {
    return { ok: true, report: { present: true } };
  }
  return {
    ok: false,
    code: "unsupported",
    message: TASK_MERGE_UPDATE_BOB_MESSAGE,
    detail: statsFirstLine(stderr),
  };
}

// The capture draft whose completions are the places inside one note:
// `@dev+x > @sase#ide`. The source need not exist, so `x` stands in for a task
// or a note that a draft can't name.
//
// Tasks are the exception. After `>`, bob leaves out a task with no block ID,
// because a merge can't name it. A picker can give it one first, so ask for the
// tasks of a note as a draft that starts there: `@sase+upg`.
function taskMergePlacesDraft(request) {
  const input = request && typeof request === "object" ? request : {};
  const route = (path) => String(path || "").trim().replace(/\.md$/u, "");
  const note = route(input.note);
  const mark = { section: "#", task: "+" }[input.place];
  if (!note || !mark) return "";
  const text = String(input.text === undefined || input.text === null ? "" : input.text);
  if (taskMergePlacesAreTasks(input)) return `@${note}+${text}`;
  const source = input.source && typeof input.source === "object" ? input.source : {};
  const from = route(source.path);
  const id = String(source.blockId || "").trim() || "x";
  return `@${/^\S+$/u.test(from) ? from : "x"}+${id} > @${note}${mark}${text}`;
}

// The tasks of a note, not the drawers of one (`id#drawer`).
function taskMergePlacesAreTasks(request) {
  return request.place === "task" && !String(request.text || "").includes("#");
}

function taskMergeDecodePlaces(stdout, stderr) {
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_error) {
    // Fall through to the refusal.
  }
  const failed = (code, message) => ({ ok: false, code, message, detail: statsFirstLine(stderr) });
  if (body && body.ok === false && typeof body.error === "string" && body.error) {
    return failed("bob-error", body.error);
  }
  if (!body || body.ok !== true || body.schema_version !== 1 || !Array.isArray(body.candidates)) {
    return failed("unsupported", TASK_MERGE_UPDATE_BOB_MESSAGE);
  }
  // Bob read the draft as plain text: the note's name has a space, say.
  if (!body.context) {
    return failed("no-places", "Bob can't look inside this note");
  }
  return { ok: true, report: body };
}

class BobLedgerToolsTaskMergeMixin {
  taskMergeApi() {
    if (!this.taskMergeApiValue) {
      const plugin = this;
      this.taskMergeApiValue = Object.freeze({
        version: TASK_MERGE_API_VERSION,
        preview: (sources, into, options) =>
          plugin.apiTaskMergePreview(sources, into, options),
        apply: (sources, into, picks, options) =>
          plugin.apiTaskMergeApply(sources, into, picks, options),
        capability: () => plugin.apiTaskMergeCapability(),
        places: (request) => plugin.apiTaskMergePlaces(request),
      });
    }
    return this.taskMergeApiValue;
  }

  taskDemoteApi() {
    if (!this.taskDemoteApiValue) {
      this.taskDemoteApiValue = Object.freeze({
        version: 1,
        preview: (source, into) => this.apiTaskDemote(source, into, true),
        apply: (source, into) => this.apiTaskDemote(source, into, false),
      });
    }
    return this.taskDemoteApiValue;
  }

  // A row is one-based, just as in bob's report. Never fall back to looking
  // for a home when the caller could not name the one the user picked.
  async apiTaskDemote(source, into, dryRun) {
    try {
      if (!this.taskMergeIsDesktop()) {
        return { ok: false, code: "desktop_only", message: "Bringing a task back needs the desktop app." };
      }
      const task = taskMergeLocatorText(source);
      const row = into?.line !== undefined;
      const target = row
        ? Number.isInteger(into.line) && into.line > 0 && !into.blockId &&
          taskMergeLocatorText({ path: into.path, blockId: into.line })
        : taskMergeLocatorText(into);
      if (!task || !target || into.drawer || into.section) {
        return { ok: false, code: "missing", message: "Choose one task and a row or owner." };
      }
      return await this.taskMergeSpawn([
        "task", "demote", ...(dryRun ? ["--dry-run"] : ["-o", "-r", TASK_MERGE_RETRY_SECONDS]),
        "-f", "json", row ? "--row" : "--into", target, "--", task,
      ], {
        commandLabel: "bob task demote",
        decode: (stdout, stderr) => taskFilingDecodeReport(stdout, stderr, "demote"),
      });
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob task demote failed." };
    }
  }

  taskMergeIsDesktop() {
    try {
      return typeof Platform !== "undefined" && Platform && Platform.isDesktopApp === true;
    } catch (_error) {
      return false;
    }
  }

  taskMergeBobPath() {
    return typeof this.apiStatsBobPath === "function"
      ? this.apiStatsBobPath()
      : { path: "bob", source: "path" };
  }

  taskMergeSpawn(args, options = {}) {
    if (!this.taskMergeIsDesktop()) {
      return Promise.resolve({
        ok: false,
        code: "desktop_only",
        message: TASK_MERGE_MOBILE_MESSAGE,
      });
    }
    return bobSpawnJson(args, options.decode || taskMergeDecodeReport, {
      commandLabel: options.commandLabel || "bob task merge",
      resolveBobPath: () => this.taskMergeBobPath(),
      getVaultPath: () => this.statsVaultBasePath(),
      timeout: options.timeout || BOB_SPAWN_TIMEOUT_MS,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  // Whether this bob can file a task as a note: `{ ok: true }`, or `{ ok:
  // false, code, message }` with what is missing. An empty pick is refused
  // before bob reads the vault, so asking is cheap and writes nothing. Only a
  // yes is remembered: bob can be updated while Obsidian runs.
  async apiTaskMergeCapability() {
    try {
      if (!this.taskMergeIsDesktop()) {
        return { ok: false, code: "desktop_only", message: TASK_MERGE_FILING_MOBILE_MESSAGE };
      }
      const { path } = this.taskMergeBobPath();
      if (path && this.taskMergeFilingBob === path) return { ok: true };
      const result = await this.taskMergeSpawn(
        ["task", "merge", "--dry-run", "-f", "json", "-p", ",", "-i", "x", "x:x"],
        { decode: taskMergeDecodeCapability },
      );
      if (!result || result.ok !== true) return result;
      this.taskMergeFilingBob = path;
      return { ok: true };
    } catch (_error) {
      return { ok: false, code: "failed", message: "Could not ask bob whether it files tasks." };
    }
  }

  // Resolves `{ ok: true, report }` or `{ ok: false, code, message }`.
  // `options.picks` plans the offers that `apply` would take.
  async apiTaskMergePreview(sources, into, options = {}) {
    try {
      const request = taskMergeRequest(sources, into);
      if (!request.ok) return request;
      const able = request.filing ? await this.apiTaskMergeCapability() : null;
      if (able && !able.ok) return able;
      const opts = options && typeof options === "object" ? options : {};
      const result = await this.taskMergeSpawn([
        "task", "merge", "--dry-run", "-f", "json",
        ...taskMergePickArgs(opts.picks), ...request.args,
      ]);
      if (opts.via !== undefined && result && typeof result === "object") {
        return { ...result, via: TASK_MERGE_API_VIA };
      }
      return result;
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob task merge preview failed." };
    }
  }

  // As `preview`, but writes. A failure that still wrote notes has a `report`.
  // After `code: "timeout"` nobody knows whether bob wrote.
  async apiTaskMergeApply(sources, into, picks, options = {}) {
    try {
      const request = taskMergeRequest(sources, into);
      if (!request.ok) return request;
      const able = request.filing ? await this.apiTaskMergeCapability() : null;
      if (able && !able.ok) return able;
      return await this.taskMergeSpawn([
        "task", "merge", "-o", "-r", TASK_MERGE_RETRY_SECONDS, "-f", "json",
        ...taskMergePickArgs(picks), ...request.args,
      ]);
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob task merge failed." };
    }
  }

  // The places inside one note, as `bob capture-complete` lists them after `>`:
  //
  //   places({ source: { path, blockId }, note, place: "section", text })
  //
  // `place` is "section" for H2s and "task" for tasks and their drawers
  // (`text` is then `id` or `id#drawer`). `report.candidates` holds the rows.
  // The tasks include the source, and the ones that still need a block ID
  // (`requires_block_id`).
  // One bob runs at a time. While it does, only the newest request waits, and
  // the one it replaces resolves `code: "superseded"`.
  apiTaskMergePlaces(request) {
    const draft = taskMergePlacesDraft(request);
    if (!draft) {
      return Promise.resolve({
        ok: false,
        code: "missing",
        message: "Listing places needs a note, and “section” or “task”.",
      });
    }
    return new Promise((resolve) => {
      if (this.taskMergePlacesNext) {
        this.taskMergePlacesNext.resolve({
          ok: false,
          code: "superseded",
          message: "A newer request replaced this one.",
        });
      }
      this.taskMergePlacesNext = {
        draft,
        options: taskMergePlacesAreTasks(request) ? ["-a"] : [],
        resolve,
      };
      void this.runTaskMergePlaces();
    });
  }

  async runTaskMergePlaces() {
    if (this.taskMergePlacesRunning) return;
    this.taskMergePlacesRunning = true;
    while (this.taskMergePlacesNext) {
      const { draft, options, resolve } = this.taskMergePlacesNext;
      this.taskMergePlacesNext = null;
      let result;
      try {
        const cursor = String(new TextEncoder().encode(draft).length);
        result = await this.taskMergeSpawn(
          ["capture-complete", ...options, "-c", cursor, "-f", "json", "--", draft],
          {
            commandLabel: "bob capture-complete",
            decode: taskMergeDecodePlaces,
            timeout: TASK_MERGE_PLACES_TIMEOUT_MS,
          },
        );
      } catch (_error) {
        result = { ok: false, code: "failed", message: "bob capture-complete failed." };
      }
      resolve(result);
    }
    this.taskMergePlacesRunning = false;
  }
}
