// Project lifecycle gestures delegate the cascade to bob-cli. Plugins only
// preview and apply; bob remains the sole lifecycle planner and writer.
const PROJECT_LIFECYCLE_API_VERSION = 1;
const PROJECT_LIFECYCLE_MOBILE_MESSAGE = "Project lifecycle changes need the desktop app";
const PROJECT_LIFECYCLE_UPDATE_BOB_MESSAGE = "Update bob to manage project lifecycles.";

function projectLifecycleDecodeReport(stdout, stderr) {
  const label = "bob projects";
  let body;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_error) {
    return { ok: false, code: "unsupported", message: PROJECT_LIFECYCLE_UPDATE_BOB_MESSAGE, detail: statsFirstLine(stderr) };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "bad-shape", message: `${label} returned an unexpected JSON shape.`, detail: statsFirstLine(stderr) };
  }
  if (body.schema_version !== PROJECT_LIFECYCLE_API_VERSION) {
    return { ok: false, code: "bad-version", message: `${label} returned an unsupported schema version.`, detail: statsFirstLine(stderr) };
  }
  if (body.ok === false) {
    const error = body.error && typeof body.error === "object" && !Array.isArray(body.error) ? body.error : {};
    const refusal = body.refusal && typeof body.refusal === "object" && !Array.isArray(body.refusal) ? body.refusal : {};
    return {
      ok: false,
      code: String(error.code || refusal.code || "bob-error"),
      message: String(error.message || refusal.message || `${label} reported an error.`),
      detail: String(error.hint || refusal.hint || statsFirstLine(stderr) || ""),
      error: body.error,
      refusal: body.refusal,
      // bob's report on a reopen that needs a yes; its digest goes back as `agentTodos`.
      agentTodo: body.agent_todo || null,
    };
  }
  return { ok: true, report: body };
}

function projectLifecycleDecodeHelp(stdout, stderr, exitCode) {
  const text = String(stdout === undefined ? "" : stdout);
  if ((exitCode === null || exitCode === 0) && /projects (?:cancel|reopen|sync)/i.test(text)) {
    return { ok: true, report: { present: true } };
  }
  return { ok: false, code: "unsupported", message: PROJECT_LIFECYCLE_UPDATE_BOB_MESSAGE, detail: statsFirstLine(stderr) };
}

function projectLifecyclePathArg(path) {
  const value = typeof path === "string" ? path.trim() : "";
  return value ? ["--", value] : null;
}

function projectLifecycleArgs(action, path, options = {}) {
  const input = options && typeof options === "object" ? options : {};
  if (action === "sync") return ["projects", "sync", "-o", "-f", "json"];
  const positionals = projectLifecyclePathArg(path);
  if (!positionals) return null;
  if (action === "preview") return ["projects", "cancel", "-d", "-f", "json", ...positionals];
  if (action === "cancel") {
    const args = ["projects", "cancel", "-o", "-f", "json"];
    const reason = input.reason === undefined || input.reason === null ? "" : String(input.reason);
    if (reason) args.push("-r", reason);
    return [...args, ...positionals];
  }
  if (action === "reopen") {
    const args = ["projects", "reopen"];
    if (input.dryRun === true) args.push("-d");
    else args.push("-o");
    if (input.agentTodos) args.push("-A", String(input.agentTodos));
    args.push("-f", "json", ...positionals);
    return args;
  }
  return null;
}

class BobLedgerToolsProjectLifecycleMixin {
  projectLifecycleApi() {
    if (!this.projectLifecycleApiValue) {
      const plugin = this;
      this.projectLifecycleApiValue = Object.freeze({
        version: PROJECT_LIFECYCLE_API_VERSION,
        capability: () => plugin.apiProjectLifecycleCapability(),
        preview: (path) => plugin.apiProjectLifecycleRun("preview", path),
        cancel: (path, reason) => plugin.apiProjectLifecycleRun("cancel", path, { reason }),
        reopen: (path, options) => plugin.apiProjectLifecycleRun("reopen", path, options),
        settle: () => plugin.apiProjectLifecycleRun("sync"),
      });
    }
    return this.projectLifecycleApiValue;
  }

  projectLifecycleIsDesktop() {
    try { return typeof Platform !== "undefined" && Platform && Platform.isDesktopApp === true; }
    catch (_error) { return false; }
  }

  projectLifecycleSpawn(args, decode = projectLifecycleDecodeReport, label = "bob projects") {
    if (!this.projectLifecycleIsDesktop()) {
      return Promise.resolve({ ok: false, code: "desktop_only", message: PROJECT_LIFECYCLE_MOBILE_MESSAGE });
    }
    return bobSpawnJson(args, decode, {
      commandLabel: label,
      resolveBobPath: () => typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" },
      getVaultPath: () => this.statsVaultBasePath(),
      timeout: BOB_SPAWN_TIMEOUT_MS,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  apiProjectLifecycleCapability() {
    if (!this.projectLifecycleCapabilityPromise) {
      this.projectLifecycleCapabilityPromise = this.projectLifecycleIsDesktop()
        ? this.projectLifecycleSpawn(["projects", "cancel", "--help"], projectLifecycleDecodeHelp, "bob projects cancel --help")
        : Promise.resolve({ ok: false, code: "desktop_only", message: PROJECT_LIFECYCLE_MOBILE_MESSAGE });
    }
    return this.projectLifecycleCapabilityPromise;
  }

  async projectLifecycleSaveOpenMarkdownViews() {
    try {
      const workspace = this.app && this.app.workspace;
      if (!workspace || typeof workspace.iterateAllLeaves !== "function") {
        return { ok: false, code: "save-unsupported", message: "Open Markdown views could not be confirmed saved." };
      }
      const views = [];
      workspace.iterateAllLeaves((leaf) => {
        const view = leaf && leaf.view;
        if (view && typeof view.getViewType === "function" && view.getViewType() === "markdown" && typeof view.save === "function") views.push(view);
      });
      for (const view of views) await view.save();
      return { ok: true };
    } catch (_error) {
      return { ok: false, code: "save-failed", message: "Open Markdown views could not be saved; save them and try again." };
    }
  }

  async apiProjectLifecycleRun(action, path, options = {}) {
    try {
      const args = projectLifecycleArgs(action, path, options);
      if (!args) return { ok: false, code: "missing", message: "Project lifecycle changes need a project path." };
      if (!this.projectLifecycleIsDesktop()) {
        return { ok: false, code: "desktop_only", message: PROJECT_LIFECYCLE_MOBILE_MESSAGE };
      }
      if (action !== "preview") {
        const saved = await this.projectLifecycleSaveOpenMarkdownViews();
        if (!saved || saved.ok !== true) return saved || { ok: false, code: "save-failed", message: "Open Markdown views could not be saved." };
      }
      const label = action === "sync" ? "bob projects sync" : `bob projects ${action === "preview" ? "cancel" : action}`;
      return await this.projectLifecycleSpawn(args, projectLifecycleDecodeReport, label);
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob project lifecycle request failed." };
    }
  }
}
