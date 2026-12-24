// Inbox routing core (route-core): pure, Obsidian-free helpers for routing
// tasks out of inbox notes. Nothing here touches the vault, the editor, or
// the walk; the plugin mixin (`655-plugin-inbox-route.js`) and the route
// picker modal (`205-inbox-route-picker-modal.js`) consume these. Nothing
// here throws.
const INBOX_NOTE_PATH = "inbox.md";

const INBOX_ROUTE_TASK_SUBTITLE_LIMIT = 80;

// A note is an inbox note when it is the inbox note itself (`inbox.md` at
// the vault root) or an area note whose frontmatter `parent` resolves to
// it. Only direct children count: a project filed under an inbox is not an
// inbox note. `inboxFile` is the vault file for `inbox.md` (null when the
// vault has none) and `pointsToInbox(frontmatter)` resolves the note's
// `parent` field against it. Never cached across gestures.
function classifyInboxNote(note, inboxFile, pointsToInbox) {
  try {
    const path = normalizeVaultRelativePath(note && note.path);
    if (!path) {
      return false;
    }
    if (path === INBOX_NOTE_PATH) {
      return true;
    }
    if (
      !inboxFile ||
      normalizeVaultRelativePath(inboxFile.path) !== INBOX_NOTE_PATH ||
      typeof pointsToInbox !== "function"
    ) {
      return false;
    }
    const info = getChildNoteInfo(note && note.frontmatter);
    if (!info || info.kind !== "area") {
      return false;
    }
    return pointsToInbox(note && note.frontmatter) === true;
  } catch (error) {
    return false;
  }
}

// Identity text for one task line: the display description with inline
// fields, status, and block ID stripped, so a re-discovered line still
// matches after an action rewrote its metadata.
function normalizeInboxRouteTaskIdentity(line) {
  try {
    return cleanTaskDisplayText(line);
  } catch (error) {
    return String(line || "").trim();
  }
}

// Snapshot the pre-gesture identity of route targets
// (`discoverMovableObsidianTaskTargets` rows): `{ line, raw, blockId, text }`.
function captureInboxRouteExpected(targets) {
  const list = Array.isArray(targets) ? targets : [];
  return Object.freeze(
    list.map((target) => {
      const raw = String((target && (target.rawLine ?? target.raw)) || "");
      let blockId = null;
      try {
        blockId = getTrailingBlockId(raw);
      } catch (error) {
        blockId = null;
      }
      return Object.freeze({
        line: target && Number.isInteger(target.line) ? target.line : null,
        raw,
        blockId,
        text: normalizeInboxRouteTaskIdentity(raw),
      });
    }),
  );
}

// Re-find routed tasks by identity after the action's in-place write, which
// can regroup a task under a new status heading (`### Blocked`,
// `### Next & In Progress`) and move its line. `expected` is the frozen
// `captureInboxRouteExpected` rows (`{ line, raw, blockId, text }`). Never
// throws and never guesses: returns `{ valid: true, error: null, targets }`
// with frozen `{ line, rawLine }` rows sorted by line, or
// `{ valid: false, error, reason }` with `reason` `"missing"` or
// `"ambiguous"`. A supplied block ID stays authoritative with no text
// fallback (like `resolveNavTaskIdentity`); an ID-less entry matches the one
// open movable task row with the same identity text. Closed rows never
// match, and `^prj` rows never match.
function relocateInboxRouteTargets(content, expected) {
  const invalid = (error, reason) =>
    Object.freeze({ valid: false, error, reason, targets: Object.freeze([]) });
  try {
    const want = Array.isArray(expected) ? expected : [];
    if (want.length === 0) {
      return invalid("Routed tasks changed; nothing was moved", "missing");
    }
    const text = String(content || "");
    const source = splitMarkdownContent(text);
    const contexts = getMarkdownLineContexts(text);
    const candidates = [];
    for (let line = 0; line < source.lines.length; line += 1) {
      const rawLine = String(source.lines[line] || "");
      if (!isObsidianTaskAtLine(text, line, contexts, source.lines)) {
        continue;
      }
      if (!isOpenObsidianTaskLine(rawLine)) {
        continue;
      }
      if (isProjectLifecycleTaskLine(rawLine)) {
        continue;
      }
      let blockId = null;
      try {
        blockId = getTrailingBlockId(rawLine);
      } catch (error) {
        blockId = null;
      }
      candidates.push({ line, rawLine, blockId });
    }
    const claimed = new Set();
    const resolved = new Array(want.length).fill(null);
    // Block-ID entries first: the ID is authoritative, with no text fallback.
    for (let index = 0; index < want.length; index += 1) {
      const entry = want[index] || {};
      const wantId = entry.blockId || null;
      if (!wantId) {
        continue;
      }
      const matches = candidates.filter(
        (candidate) => candidate.blockId === wantId && !claimed.has(candidate.line),
      );
      // Also consider an already-claimed line with the same ID ambiguous:
      // two rows cannot share one identity.
      const total = candidates.filter((candidate) => candidate.blockId === wantId);
      if (total.length === 0 || matches.length === 0) {
        return invalid("Routed tasks changed; nothing was moved", "missing");
      }
      if (total.length > 1) {
        return invalid(
          "Routed task matches more than one inbox task; nothing was moved",
          "ambiguous",
        );
      }
      claimed.add(matches[0].line);
      resolved[index] = matches[0];
    }
    // ID-less entries: the one unclaimed open row with the same identity text.
    for (let index = 0; index < want.length; index += 1) {
      const entry = want[index] || {};
      if (entry.blockId) {
        continue;
      }
      const identity = String(entry.text || "");
      const matches = candidates.filter((candidate) => {
        if (claimed.has(candidate.line)) {
          return false;
        }
        return normalizeInboxRouteTaskIdentity(candidate.rawLine) === identity;
      });
      if (matches.length === 0) {
        return invalid("Routed tasks changed; nothing was moved", "missing");
      }
      if (matches.length > 1) {
        return invalid(
          "Routed task matches more than one inbox task; nothing was moved",
          "ambiguous",
        );
      }
      claimed.add(matches[0].line);
      resolved[index] = matches[0];
    }
    const targets = Object.freeze(
      resolved
        .map((candidate) =>
          Object.freeze({ line: candidate.line, rawLine: candidate.rawLine }),
        )
        .sort((left, right) => left.line - right.line),
    );
    return Object.freeze({ valid: true, error: null, reason: null, targets });
  } catch (error) {
    return invalid("Routed tasks changed; nothing was moved", "missing");
  }
}

// Verify re-discovered route targets against the pre-gesture snapshot: same
// count, and the same block ID when one existed, otherwise the same task
// description. Never guesses: any mismatch refuses.
function verifyInboxRouteTargets(expected, rediscovered) {
  try {
    const want = Array.isArray(expected) ? expected : [];
    const got = Array.isArray(rediscovered) ? rediscovered : [];
    if (want.length === 0 || want.length !== got.length) {
      return false;
    }
    for (let index = 0; index < want.length; index += 1) {
      const entry = want[index] || {};
      const found = got[index] || {};
      const raw = String(found.rawLine ?? found.raw ?? "");
      if (!raw) {
        return false;
      }
      const wantId = entry.blockId || null;
      if (wantId) {
        let gotId = null;
        try {
          gotId = getTrailingBlockId(raw);
        } catch (error) {
          gotId = null;
        }
        if (gotId !== wantId) {
          return false;
        }
        continue;
      }
      if (normalizeInboxRouteTaskIdentity(raw) !== String(entry.text || "")) {
        return false;
      }
    }
    return true;
  } catch (error) {
    return false;
  }
}

// Route destinations are the task-move destinations minus every inbox note.
// The source and template notes are dropped too, so a raw file list still
// routes safely. `isInbox(path, entry)` mirrors `isInboxNotePath`.
function filterInboxRouteDestinations(destinations, isInbox, sourcePath) {
  const source = normalizeVaultRelativePath(sourcePath || "");
  const test = typeof isInbox === "function" ? isInbox : null;
  return Object.freeze(
    (Array.isArray(destinations) ? destinations : []).filter((entry) => {
      const path = normalizeVaultRelativePath(entry && entry.file && entry.file.path);
      if (!path) {
        return false;
      }
      if (source && path === source) {
        return false;
      }
      if (TASK_MOVE_TEMPLATE_PATHS.has(path)) {
        return false;
      }
      if (test) {
        let inbox = false;
        try {
          inbox = test(path, entry) === true;
        } catch (error) {
          inbox = true;
        }
        if (inbox) {
          return false;
        }
      }
      return true;
    }),
  );
}

// Preflight a route against live source content and a destination snapshot:
// destination still an area or open project, a `## Tasks` section where a
// project needs one, and no block-ID collision, counting block IDs the
// pending action is about to assign (`reservedBlockIds`). Wraps
// `planTaskMoveAcrossFiles` with empty `otherContents` and adds the
// reserved-ID collision check. Returns `{ ok, reason }`.
function preflightInboxRoute(options = {}) {
  try {
    const reserved =
      options.reservedBlockIds instanceof Set
        ? options.reservedBlockIds
        : new Set(options.reservedBlockIds || []);
    if (reserved.size > 0) {
      const destinationIds = collectTaskMoveBlockIds(options.destinationContent);
      for (const id of reserved) {
        if (id && destinationIds.has(id)) {
          return Object.freeze({
            ok: false,
            reason: `Destination already contains block ID: ${id}`,
          });
        }
      }
    }
    const plan = planTaskMoveAcrossFiles({
      sourcePath: options.sourcePath,
      destinationPath: options.destinationPath,
      sourceContent: options.sourceContent,
      destinationContent: options.destinationContent,
      otherContents: new Map(),
      targets: options.targets,
      stampLine: options.stampLine,
      freshDateText: options.freshDateText,
    });
    if (!plan.valid) {
      return Object.freeze({ ok: false, reason: plan.error });
    }
    return Object.freeze({ ok: true, reason: null });
  } catch (error) {
    return Object.freeze({ ok: false, reason: "Route preflight failed" });
  }
}

// Lane action label for the route picker subtitle, for example
// `commit to Next` or `release to Ready`. `mode` is the `planTaskLaneBatch`
// mode (`"commit"` or `"release"`); anything else maps to `toggle lane`.
function formatLaneRouteActionLabel(mode) {
  try {
    const text = String(mode || "").trim().toLowerCase();
    if (text === "commit") {
      return "commit to Next";
    }
    if (text === "release") {
      return "release to Ready";
    }
  } catch (error) {
    // Fall through to the generic label below.
  }
  return "toggle lane";
}

// Short lower-case action label for the route picker subtitle and footer,
// for example `set P2`, `schedule Fri Oct 9`, or `link to today`. Gates
// pass `{ label }` (or a plain string); `{ verb, detail }` composes.
function formatInboxRouteActionLabel(action) {
  if (typeof action === "string") {
    const text = action.trim();
    return text || "apply";
  }
  if (action && typeof action === "object") {
    if (typeof action.label === "string" && action.label.trim()) {
      return action.label.trim();
    }
    const verb = String(action.verb || "").trim();
    const detail = String(action.detail || "").trim();
    if (verb && detail) {
      return `${verb} ${detail}`;
    }
    if (verb) {
      return verb;
    }
  }
  return "apply";
}

// Move notice appended after a routed action: `Moved to <dest>`,
// counted `Moved <N> tasks to <dest>`, each with a `· N Blocked ·
// M Ready again` suffix when the destination project blocked or recovered
// residents (§13.10).
function formatInboxRouteMoveNotice(options = {}) {
  const name = String(options.destinationName || "destination");
  const count = Math.max(1, Math.floor(numericOrDefault(options.count, 1)) || 1);
  const suffix = formatTaskMoveProjectCountsNotice(
    options.blocked,
    options.recovered,
  );
  const moved = count === 1
    ? "Moved to " + name + suffix
    : "Moved " + count + " tasks to " + name + suffix;
  const residence = formatTaskMoveReferenceResidenceNotice(options.refParents, name);
  const warning = Array.isArray(options.refWarnings) && options.refWarnings.length > 0
    ? " · reference residence needs scan"
    : "";
  return moved + residence + warning;
}

function truncateInboxRouteText(text, limit = INBOX_ROUTE_TASK_SUBTITLE_LIMIT) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= limit) {
    return cleaned || "(untitled task)";
  }
  return `${cleaned.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

// Picker subtitle: `<task text, cleaned and truncated> · then <action>`,
// counted `<N> tasks · then <action>`.
function formatInboxRouteTaskSubtitle(options = {}) {
  const count = Math.max(1, Math.floor(numericOrDefault(options.count, 1)) || 1);
  const head =
    count === 1
      ? truncateInboxRouteText(options.taskText)
      : `${count} tasks`;
  return `${head} · then ${formatInboxRouteActionLabel(options.actionLabel)}`;
}

// The first routed task's settled place in its new note, as a frozen
// `{ path, line, blockId, text }` with a one-based `line`, or null.
function inboxRouteDestinationAnchor(result) {
  const anchor = result && result.destinationAnchor;
  if (!anchor || typeof anchor.path !== "string" || !Number.isInteger(anchor.line)) {
    return null;
  }
  return Object.freeze({
    path: anchor.path,
    line: anchor.line,
    blockId: anchor.blockId || null,
    text: String(anchor.text || ""),
  });
}

// nav `inboxRoute` v1 (`docs/task-dependencies.md` §9, additive): the
// inbox-routing contract for Space and Ctrl+Shift+Enter gates.
// `api.version` stays 3; consumers feature-detect
// `api.inboxRoute?.version >= 1`. `isInboxNote` is sync and never throws;
// `prompt` and `commit` return Promises that never reject. With a null plugin
// (after unload), `isInboxNote` returns false, `prompt` resolves
// `{ kind: "stay" }` (today's behavior), and `commit` resolves
// `{ ok: false, reason: "unavailable" }`.
function createInboxRouteApi(plugin) {
  const safeIsInboxNote = (path) => {
    try {
      if (!plugin || typeof plugin.isInboxNotePath !== "function") {
        return false;
      }
      return plugin.isInboxNotePath(path) === true;
    } catch (error) {
      return false;
    }
  };
  const safePrompt = (request) => {
    try {
      if (!plugin || typeof plugin.promptInboxRoute !== "function") {
        return Promise.resolve({ kind: "stay" });
      }
      return Promise.resolve(plugin.promptInboxRoute(request || {})).then(
        (outcome) => {
          if (
            outcome &&
            outcome.kind === "move" &&
            typeof outcome.path === "string" &&
            outcome.path
          ) {
            return {
              kind: "move",
              path: outcome.path,
              name: String(outcome.name || ""),
            };
          }
          if (outcome && outcome.kind === "stay") {
            return { kind: "stay" };
          }
          return { kind: "cancel" };
        },
        () => ({ kind: "stay" }),
      );
    } catch (error) {
      return Promise.resolve({ kind: "stay" });
    }
  };
  const safeCommit = (request) => {
    const unavailable = () =>
      Object.freeze({
        ok: false,
        name: "",
        count: 0,
        notice: "",
        handledRefs: Object.freeze([]),
        reason: "unavailable",
      });
    try {
      if (!plugin || typeof plugin.commitInboxRoute !== "function") {
        return Promise.resolve(unavailable());
      }
      return Promise.resolve(plugin.commitInboxRoute(request || {})).then(
        (result) => {
          if (result && result.ok === true) {
            return Object.freeze({
              ok: true,
              name: String(result.destinationName || result.name || ""),
              count: Math.max(
                0,
                Math.floor(numericOrDefault(result.count, 0)) || 0,
              ),
              notice: String(result.notice || ""),
              handledRefs: Object.freeze(
                Array.isArray(result.handledRefs) ? result.handledRefs : [],
              ),
              destinationAnchor: inboxRouteDestinationAnchor(result),
              reason: null,
            });
          }
          return Object.freeze({
            ok: false,
            name: "",
            count: 0,
            notice: String((result && result.notice) || ""),
            handledRefs: Object.freeze([]),
            reason: String((result && result.reason) || "route-failed"),
          });
        },
        () => unavailable(),
      );
    } catch (error) {
      return Promise.resolve(unavailable());
    }
  };
  return Object.freeze({
    version: 1,
    isInboxNote: safeIsInboxNote,
    prompt: safePrompt,
    commit: safeCommit,
  });
}
