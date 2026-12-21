// --- api.taskTags v1: the `%o:` tag catalog cache and clock resolver ---
// Desktop fetch (`bob tags -f json`, stale-while-revalidate, single
// flight), the persisted last-good report, the reserved-three fallback, and
// the `effectiveClock` wrapper over `taskEffectiveOffClock` for the Task
// Card Tags stage. bob-cli owns the vocabulary, the accelerators, the hues,
// and the clock rule; this file only moves JSON. The fallback below is the
// exact `bob tags -f json` output for a config listing exactly the three
// reserved built-ins; `scripts/fixtures/task_tags/fallback.json` (plus the
// `fallback.config.yml` that generated it) is the checked-in source, and
// `scripts/test-ledger-tools-task-tags.cjs` pins the two to each other and
// to the bob-cli checkout. Retired `#agent_plan`/`#agent_research` rows are
// filtered out of desktop and persisted reports before caching.

const TASK_TAGS_SCHEMA_VERSION = 1;
const TASK_TAGS_COMMAND_LABEL = "bob tags";
const TASK_TAGS_PLUGIN_DATA_KEY = "taskTags";

// Mirror of bob-cli `pomodoro_homes::Hue` serialization (lowercase slots),
// like `POMODORO_THEMES_HUE_SLOTS`. Unknown spellings sanitize to null so a
// newer bob never breaks the pills.
const TASK_TAGS_HUE_SLOTS = Object.freeze([
  "blue",
  "orange",
  "aqua",
  "yellow",
  "magenta",
  "green",
  "violet",
  "red",
]);

function taskTagsDeepFreeze(value) {
  try {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const key of Object.keys(value)) {
        taskTagsDeepFreeze(value[key]);
      }
    }
  } catch (error) {
    // Freezing is best-effort; the report stays usable unfrozen.
  }
  return value;
}

// An old bob that predates `bob tags` exits 2 with clap's unrecognized-
// subcommand error and no JSON. That result means _unavailable_: callers
// quietly keep the persisted or fallback catalog and show no notices.
function taskTagsIsUnknownCommand(stderr, exitCode) {
  try {
    if (Number(exitCode) !== 2) return false;
    return /unrecognized subcommand/i.test(
      String(stderr === undefined ? "" : stderr),
    );
  } catch (error) {
    return false;
  }
}

function taskTagsSanitizeRow(entry) {
  try {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return null;
    }
    const name =
      typeof entry.name === "string" && entry.name ? entry.name : null;
    const tag = typeof entry.tag === "string" && entry.tag ? entry.tag : null;
    if (!name || !tag) return null;
    return {
      name,
      tag,
      description:
        typeof entry.description === "string" ? entry.description : "",
      accelerator:
        typeof entry.accelerator === "string" && entry.accelerator
          ? entry.accelerator
          : null,
      origin: entry.origin === "config" ? "config" : "builtin",
      group: typeof entry.group === "string" && entry.group ? entry.group : null,
      hue:
        typeof entry.hue === "string" && TASK_TAGS_HUE_SLOTS.includes(entry.hue)
          ? entry.hue
          : null,
      listed: entry.listed === true,
      reserved: entry.reserved === true,
    };
  } catch (error) {
    return null;
  }
}

function taskTagsSanitizeDeprecated(entry) {
  try {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return null;
    }
    const name =
      typeof entry.name === "string" && entry.name ? entry.name : null;
    const tag = typeof entry.tag === "string" && entry.tag ? entry.tag : null;
    const group =
      typeof entry.group === "string" && entry.group ? entry.group : null;
    const rewrite =
      typeof entry.rewrite === "string" && entry.rewrite ? entry.rewrite : null;
    if (!name || !tag || !group || !rewrite) return null;
    return { name, tag, group, rewrite };
  } catch (error) {
    return null;
  }
}

// Retired agent request spellings stay reserved in bob-cli but never enter
// the catalog. A stale desktop bob (or a persisted last-good report from
// one) can still list them; drop those rows wherever a report enters so the
// Task Card only offers writable tags. Lines carrying the retired spellings
// read as foreign tag text, never as catalog rows.
const TASK_TAGS_RETIRED_AGENT_NAMES = Object.freeze([
  "agent_plan",
  "agent_research",
]);

function taskTagsIsRetiredAgentName(name) {
  try {
    const key = String(name == null ? "" : name).toLowerCase();
    return TASK_TAGS_RETIRED_AGENT_NAMES.some(
      (candidate) => candidate === key,
    );
  } catch (error) {
    return false;
  }
}

function taskTagsWithoutRetiredRows(tags) {
  if (!Array.isArray(tags)) return [];
  return tags.filter(
    (entry) => entry && !taskTagsIsRetiredAgentName(entry.name),
  );
}

function taskTagsSanitizeOwned(entry) {
  try {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return null;
    }
    const name =
      typeof entry.name === "string" && entry.name ? entry.name : null;
    const tag = typeof entry.tag === "string" && entry.tag ? entry.tag : null;
    const owner =
      typeof entry.owner === "string" && entry.owner ? entry.owner : null;
    if (!name || !tag || !owner) return null;
    return { name, tag, owner };
  } catch (error) {
    return null;
  }
}

// Defensive decode of `bob tags -f json`: accept schema 1 reports, reject
// everything else with a named error. Never throws. An old bob without the
// `tags` subcommand decodes to `unknown-command` so the fetch path can treat
// it as unavailable instead of failed.
function taskTagsDecodeReport(stdout, stderr, exitCode) {
  if (taskTagsIsUnknownCommand(stderr, exitCode)) {
    return {
      ok: false,
      code: "unknown-command",
      message: "This bob does not know `bob tags`; update bob for the latest tag catalog.",
      detail: statsFirstLine(stderr),
    };
  }
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (error) {
    return {
      ok: false,
      code: "bad-json",
      message: "bob tags returned output that is not JSON.",
      detail: statsFirstLine(stderr),
    };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: "bad-shape",
      message: "bob tags returned an unexpected JSON shape.",
      detail: statsFirstLine(stderr),
    };
  }
  if (body.schema_version !== TASK_TAGS_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "schema-mismatch",
      message: `bob tags returned schema ${String(body.schema_version)}, this block reads schema ${TASK_TAGS_SCHEMA_VERSION}.`,
      detail: statsFirstLine(stderr),
    };
  }
  for (const key of ["tags", "deprecated", "bob_owned"]) {
    if (!Array.isArray(body[key])) {
      return {
        ok: false,
        code: "bad-shape",
        message: `bob tags returned a report without ${key}.`,
        detail: statsFirstLine(stderr),
      };
    }
  }
  const warnings = Array.isArray(body.warnings)
    ? body.warnings
        .map((entry) => {
          if (typeof entry === "string") return entry;
          if (entry && typeof entry.message === "string") return entry.message;
          return null;
        })
        .filter((message) => typeof message === "string")
        .map((message) => ({ message }))
    : [];
  return {
    ok: true,
    report: taskTagsDeepFreeze({
      schema_version: TASK_TAGS_SCHEMA_VERSION,
      source: body.source === "config" ? "config" : "builtin",
      tags: taskTagsWithoutRetiredRows(
        body.tags.map(taskTagsSanitizeRow).filter(Boolean),
      ),
      deprecated: body.deprecated.map(taskTagsSanitizeDeprecated).filter(Boolean),
      bob_owned: body.bob_owned.map(taskTagsSanitizeOwned).filter(Boolean),
      warnings,
    }),
  };
}

// Maps a `taskEffectiveOffClock` resolution onto the nav-facing shape. Tag
// spellings (including the deprecated clock aliases) report `tag`; a note
// declaration — valid or invalid — reports `note` with the declaring note;
// anything else reports `default`. Never throws.
function taskTagsMapClockResolution(resolution) {
  try {
    const settled =
      resolution && typeof resolution === "object" ? resolution : {};
    const clock = settled.offClock === true ? "off" : "on";
    const note =
      typeof settled.note === "string" && settled.note ? settled.note : null;
    if (settled.source === "on_tag" || settled.source === "off_tag") {
      return { clock, source: "tag", sourceName: null };
    }
    if (settled.source === "note" || settled.source === "invalid_note") {
      return { clock, source: "note", sourceName: note };
    }
    return { clock, source: "default", sourceName: null };
  } catch (error) {
    return { clock: "on", source: "default", sourceName: null };
  }
}

// The reserved-three fallback: the exact `bob tags -f json` output for
// `scripts/fixtures/task_tags/fallback.config.yml` (a config listing exactly
// the three reserved built-ins). Deep-frozen and shared; callers must not
// mutate reports.
const TASK_TAGS_FALLBACK_REPORT = taskTagsDeepFreeze({
  "schema_version": 1,
  "source": "config",
  "tags": [
    {
      "name": "agent",
      "tag": "#agent",
      "description": "Ask Bob to hand this task to a SASE agent",
      "accelerator": "a",
      "origin": "builtin",
      "group": "agent",
      "hue": "violet",
      "listed": true,
      "reserved": true
    },
    {
      "name": "off",
      "tag": "#off",
      "description": "Keep Pomodoros linked only to this task off the work clock",
      "accelerator": "of",
      "origin": "builtin",
      "group": "clock",
      "hue": null,
      "listed": true,
      "reserved": true
    },
    {
      "name": "on",
      "tag": "#on",
      "description": "Keep this task on the work clock where its note or type defaults off",
      "accelerator": null,
      "origin": "builtin",
      "group": "clock",
      "hue": "green",
      "listed": true,
      "reserved": true
    }
  ],
  "deprecated": [
    {
      "name": "offclock",
      "tag": "#offclock",
      "group": "clock",
      "rewrite": "off"
    },
    {
      "name": "off-clock",
      "tag": "#off-clock",
      "group": "clock",
      "rewrite": "off"
    },
    {
      "name": "untracked",
      "tag": "#untracked",
      "group": "clock",
      "rewrite": "off"
    }
  ],
  "bob_owned": [
    {
      "name": "task",
      "tag": "#task",
      "owner": "capture writes `#task` on every task"
    },
    {
      "name": "prj",
      "tag": "#prj",
      "owner": "Bob writes `#prj` on each project note's `^prj` task"
    },
    {
      "name": "prj_is_blocked",
      "tag": "#prj_is_blocked",
      "owner": "project dependencies write `#prj_is_blocked` on a blocked project's tasks"
    },
    {
      "name": "ref",
      "tag": "#ref",
      "owner": "Bob writes `#ref` on reference tasks"
    },
    {
      "name": "chapter",
      "tag": "#chapter",
      "owner": "book projects write `#chapter` on chapter tasks"
    },
    {
      "name": "awaiting_reply",
      "tag": "#awaiting_reply",
      "owner": "Gmail reply holds write `#awaiting_reply`"
    },
    {
      "name": "unacked",
      "tag": "#unacked",
      "owner": "calendar sync writes `#unacked` on unacknowledged event tasks"
    },
    {
      "name": "now",
      "tag": "#now",
      "owner": "Bob retired the `#now` weekly-bet tag for the Next lane"
    }
  ],
  "warnings": []
});

function taskTagsFallbackReport() {
  return TASK_TAGS_FALLBACK_REPORT;
}

class BobLedgerToolsTaskTagsMixin {
  // The tag catalog needs the desktop app, where bob can spawn. On mobile
  // the namespace stays readable through the persisted report and the
  // built-in fallback.
  taskTagsIsDesktop() {
    try {
      if (
        typeof Platform !== "undefined" &&
        Platform &&
        Platform.isDesktopApp === true
      ) {
        return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  apiTaskTagsAvailable() {
    try {
      if (!this.taskTagsIsDesktop()) {
        return { available: false, reason: "mobile" };
      }
      return { available: true, reason: "" };
    } catch (error) {
      return { available: false, reason: "unknown" };
    }
  }

  taskTagsCacheStore() {
    if (!(this.taskTagsCache instanceof Object)) {
      this.taskTagsCache = null;
    }
    return this.taskTagsCache;
  }

  taskTagsPersistedStore() {
    if (!(this.taskTagsPersisted instanceof Object)) {
      this.taskTagsPersisted = null;
    }
    return this.taskTagsPersisted;
  }

  // Synchronous and never null: the live report when fetched this session,
  // else the persisted last-good report (restored once, in the background),
  // else the reserved-five fallback.
  apiTaskTagsSnapshot() {
    try {
      const cached = this.taskTagsCacheStore();
      if (cached && cached.report) {
        return {
          report: cached.report,
          source: "live",
          fetchedAt: cached.fetchedAt,
        };
      }
      const persisted = this.taskTagsPersistedStore();
      if (persisted && persisted.report) {
        return {
          report: persisted.report,
          source: "persisted",
          fetchedAt: persisted.fetchedAt,
        };
      }
      if (!this.taskTagsRestoreAttempted) {
        this.taskTagsRestoreAttempted = true;
        void this.taskTagsRestorePersisted().then((restored) => {
          try {
            if (restored && !this.taskTagsCacheStore()) {
              this.taskTagsPersisted = restored;
              this.taskTagsNotifyChanged("persisted");
            }
          } catch (error) {
            // Background restore never breaks the synchronous snapshot.
          }
        });
      }
      return {
        report: taskTagsFallbackReport(),
        source: "fallback",
        fetchedAt: null,
      };
    } catch (error) {
      return {
        report: taskTagsFallbackReport(),
        source: "fallback",
        fetchedAt: null,
      };
    }
  }

  taskTagsNotifyChanged(reason) {
    try {
      this.taskTagsGeneration = (this.taskTagsGeneration || 0) + 1;
      const listeners = this.taskTagsListeners;
      if (listeners instanceof Set) {
        for (const listener of [...listeners]) {
          try {
            listener(this.apiTaskTagsSnapshot(), reason);
          } catch (error) {
            // One bad listener never breaks the fan-out.
          }
        }
      }
    } catch (error) {
      // Notification is best-effort.
    }
  }

  // Subscribe to catalog changes; returns an unsubscribe function. The
  // callback receives `(snapshot, reason)`.
  onTaskTagsChange(callback) {
    try {
      if (typeof callback !== "function") {
        return () => {};
      }
      if (!(this.taskTagsListeners instanceof Set)) {
        this.taskTagsListeners = new Set();
      }
      this.taskTagsListeners.add(callback);
      return () => {
        try {
          this.taskTagsListeners.delete(callback);
        } catch (error) {
          // Unsubscribe is best-effort.
        }
      };
    } catch (error) {
      return () => {};
    }
  }

  taskTagsSpawnFetch(options = {}) {
    try {
      if (!this.taskTagsIsDesktop()) {
        return Promise.resolve({
          ok: false,
          code: "unavailable",
          message: "The tag catalog needs the desktop app.",
          detail: "",
          tried: [],
        });
      }
      return bobSpawnJson(
        ["tags", "-f", "json"],
        taskTagsDecodeReport,
        {
          ...options,
          commandLabel: TASK_TAGS_COMMAND_LABEL,
          resolveBobPath: () =>
            typeof this.apiStatsBobPath === "function"
              ? this.apiStatsBobPath()
              : { path: "bob", source: "path" },
          getVaultPath: () => this.statsVaultBasePath(),
          timeout: BOB_SPAWN_TIMEOUT_MS,
          maxBuffer: BOB_SPAWN_MAX_BUFFER,
          firstLine: statsFirstLine,
        },
      );
    } catch (error) {
      return Promise.resolve({
        ok: false,
        code: "failed",
        message:
          error && error.message ? String(error.message) : "bob tags failed.",
        detail: "",
      });
    }
  }

  // The last-good report from plugin data, or null. An unknown
  // `schema_version` is ignored so a newer bob never poisons the restore.
  // Never throws.
  async taskTagsRestorePersisted() {
    try {
      const stored =
        typeof this.loadLedgerToolsPluginData === "function"
          ? await this.loadLedgerToolsPluginData()
          : typeof this.loadData === "function"
            ? await this.loadData()
            : null;
      const saved =
        stored && typeof stored === "object"
          ? stored[TASK_TAGS_PLUGIN_DATA_KEY]
          : null;
      const report =
        saved && typeof saved === "object" ? saved.report : null;
      if (
        !report ||
        typeof report !== "object" ||
        report.schema_version !== TASK_TAGS_SCHEMA_VERSION
      ) {
        return null;
      }
      const fetchedAt =
        saved && Number.isFinite(Number(saved.fetchedAt))
          ? Number(saved.fetchedAt)
          : null;
      const filtered = Array.isArray(report.tags)
        ? {
          ...report,
          tags: taskTagsWithoutRetiredRows(report.tags),
        }
        : report;
      return { report: taskTagsDeepFreeze(filtered), fetchedAt };
    } catch (error) {
      return null;
    }
  }

  // Persists the last-good report into plugin data under the shared
  // `taskTags` key. Best-effort: a failed write never fails the fetch.
  async taskTagsPersistReport(report, fetchedAt) {
    try {
      const payload = { report, fetchedAt };
      if (typeof this.saveLedgerToolsPluginDataPatch === "function") {
        await this.saveLedgerToolsPluginDataPatch({
          [TASK_TAGS_PLUGIN_DATA_KEY]: payload,
        });
        return;
      }
      if (typeof this.saveData === "function") {
        let current = {};
        try {
          if (typeof this.loadData === "function") {
            const value = await this.loadData();
            if (value && typeof value === "object" && !Array.isArray(value)) {
              current = value;
            }
          }
        } catch (error) {
          // A missing or unreadable store starts from empty.
        }
        await this.saveData({
          ...current,
          [TASK_TAGS_PLUGIN_DATA_KEY]: payload,
        });
      }
    } catch (error) {
      // Persistence is best-effort.
    }
  }

  taskTagsUnavailableResult() {
    try {
      const snapshot = this.apiTaskTagsSnapshot();
      return {
        report: snapshot.report,
        stale: false,
        error: {
          ok: false,
          code: "unavailable",
          message: "This bob does not know `bob tags`; showing the saved catalog.",
          detail: "",
        },
      };
    } catch (error) {
      return {
        report: taskTagsFallbackReport(),
        stale: false,
        error: {
          ok: false,
          code: "unavailable",
          message: "This bob does not know `bob tags`; showing the saved catalog.",
          detail: "",
        },
      };
    }
  }

  // Fetch the cached `bob tags -f json` report. Resolves
  // `{ report, stale, error }`: a live report returns immediately as stale
  // while one background revalidation refreshes it; a miss spawns bob. At
  // most one spawn is in flight; concurrent callers share the flight. Never
  // rejects. An old bob without the `tags` subcommand resolves unavailable
  // with the persisted or fallback report: no notices, nothing persisted.
  apiTaskTagsFetch() {
    try {
      if (!this.taskTagsIsDesktop()) {
        const snapshot = this.apiTaskTagsSnapshot();
        return Promise.resolve({
          report: snapshot.report,
          stale: false,
          error: {
            ok: false,
            code: "unavailable",
            message: "The tag catalog needs the desktop app.",
            detail: "",
          },
        });
      }
      const cached = this.taskTagsCacheStore();
      if (this.taskTagsFlight) {
        return this.taskTagsFlight;
      }
      const run = async (hadCached) => {
        try {
          const result = await this.taskTagsSpawnFetch();
          if (result && result.ok) {
            const fetchedAt = Date.now();
            this.taskTagsCache = { report: result.report, fetchedAt };
            void this.taskTagsPersistReport(result.report, fetchedAt);
            if (hadCached) {
              this.taskTagsNotifyChanged("fetch");
            }
            return { report: result.report, stale: false, error: null };
          }
          if (result && result.code === "unknown-command") {
            const restored = await this.taskTagsRestorePersisted();
            if (restored) {
              this.taskTagsPersisted = restored;
            }
            return this.taskTagsUnavailableResult();
          }
          const restored = await this.taskTagsRestorePersisted();
          if (restored) {
            this.taskTagsPersisted = restored;
            return { report: restored.report, stale: false, error: result };
          }
          return {
            report: taskTagsFallbackReport(),
            stale: false,
            error: result,
          };
        } catch (error) {
          const failure = {
            ok: false,
            code: "failed",
            message:
              error && error.message
                ? String(error.message)
                : "bob tags failed.",
            detail: "",
          };
          const restored = await this.taskTagsRestorePersisted().catch(
            () => null,
          );
          if (restored) {
            this.taskTagsPersisted = restored;
            return { report: restored.report, stale: false, error: failure };
          }
          return {
            report: taskTagsFallbackReport(),
            stale: false,
            error: failure,
          };
        }
      };
      const flight = run(Boolean(cached && cached.report)).finally(() => {
        if (this.taskTagsFlight === flight) {
          this.taskTagsFlight = null;
        }
      });
      this.taskTagsFlight = flight;
      if (cached && cached.report) {
        return Promise.resolve({
          report: cached.report,
          stale: true,
          error: null,
        });
      }
      return flight;
    } catch (error) {
      return Promise.resolve({
        report: taskTagsFallbackReport(),
        stale: false,
        error: {
          ok: false,
          code: "failed",
          message: "bob tags failed.",
          detail: "",
        },
      });
    }
  }

  // The nav-facing effective clock for one task line: `{ clock: "on" | "off",
  // source: "tag" | "note" | "default", sourceName }`. `sourceName` names the
  // declaring note when the clock is inherited. Never throws.
  taskTagsEffectiveClock(path, line) {
    try {
      const app = this.app || {};
      const resolution = taskEffectiveOffClock(
        path,
        line,
        app.metadataCache,
        app.vault,
      );
      return taskTagsMapClockResolution(resolution);
    } catch (error) {
      return { clock: "on", source: "default", sourceName: null };
    }
  }

  taskTagsApi() {
    return Object.freeze({
      version: 1,
      available: () => this.apiTaskTagsAvailable(),
      fetch: () => this.apiTaskTagsFetch(),
      snapshot: () => this.apiTaskTagsSnapshot(),
      onChange: (callback) => this.onTaskTagsChange(callback),
      effectiveClock: (path, line) => this.taskTagsEffectiveClock(path, line),
    });
  }
}
