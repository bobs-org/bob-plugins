// --- Agents dash: pure delegation model (bob-plugins-dash) ------------------
// Pure, never-throwing grouping and attention sorting for the `bob-agents`
// Markdown block. Reads cached Agent Note frontmatter only (bob-cli
// `docs/agents.md` v1): zero polling, zero subprocesses. Grouped by
// delegation (folding superseded `next:` redo chains), ordered Needs you /
// Failed / Ready to review / Held / Running, calm zero state with no badge,
// and keyboard-first Agent Card openers. Display names only, never `gh_*`.

const AGENTS_DASH_PROCESSOR = "bob-agents";
const AGENTS_DASH_PAGE = "dash_agents";
const AGENTS_DASH_CONFIG_SECTION = "agents_dash";
const AGENTS_DASH_CONFIG_KEY = "enabled";
const AGENTS_DASH_ZERO_TEXT = "No active delegations";
const AGENTS_DASH_DISABLED_TEXT = "Agents Dash is off. Set agents_dash.enabled: true in bob/config.yml to enable it.";

function agentsDashConfiguredFolder(options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule = opts.fsModule === undefined
      ? (typeof sharedConfigRequireOptionalNodeModule === "function"
        ? sharedConfigRequireOptionalNodeModule("fs")
        : (typeof planRequireOptionalNodeModule === "function" ? planRequireOptionalNodeModule("fs") : null))
      : opts.fsModule;
    const parser = opts.parseYaml === undefined
      ? (typeof parseYaml !== "undefined" ? parseYaml : null)
      : opts.parseYaml;
    if (!fsModule || typeof parser !== "function" || typeof sharedConfigSnapshotSafe !== "function") return "agents";
    const configPath = opts.configPath || (typeof sharedConfigPath === "function" ? sharedConfigPath(opts) : "");
    const snapshot = sharedConfigSnapshotSafe({
      configPath,
      env: opts.env,
      osModule: opts.osModule,
      fsModule,
      parseYaml: parser,
    });
    const configured = snapshot && snapshot.status === "ok" && snapshot.parsed &&
      snapshot.parsed.agents && snapshot.parsed.agents.folder;
    if (typeof configured !== "string" || !configured.trim()) return "agents";
    const folder = configured.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!folder || folder.split("/").some((part) => !part || part === "." || part === "..")) return "agents";
    return folder;
  } catch (_error) {
    return "agents";
  }
}

const AGENTS_DASH_SECTIONS = Object.freeze([
  Object.freeze({ id: "needs_you", name: "Needs you", states: Object.freeze(["needs_you"]) }),
  Object.freeze({ id: "failed", name: "Failed", states: Object.freeze(["failed"]) }),
  Object.freeze({ id: "review", name: "Ready to review", states: Object.freeze(["review", "review_thin"]) }),
  Object.freeze({ id: "held", name: "Held", states: Object.freeze(["held"]) }),
  Object.freeze({ id: "running", name: "Running", states: Object.freeze(["running", "claimed", "queued"]) }),
]);

const AGENTS_DASH_TERMINAL_STATES = Object.freeze(["accepted", "dropped", "declined", "unknown"]);

function agentsDashSectionMeta(sectionId) {
  try {
    const key = typeof sectionId === "string" ? sectionId.trim().toLowerCase() : "";
    if (!key) return null;
    return AGENTS_DASH_SECTIONS.find((section) => section.id === key) || null;
  } catch (_error) {
    return null;
  }
}

function agentsDashNormalizeFilter(sectionId) {
  const meta = agentsDashSectionMeta(sectionId);
  return meta ? meta.id : null;
}

// Gate behind shared Bob config `agents_dash.enabled`. Defaults false so the
// dash stays inert even after a `bob plugins sync`. Never throws.
function agentsDashEnabled(options) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule = opts.fsModule === undefined
      ? (typeof sharedConfigRequireOptionalNodeModule === "function"
        ? sharedConfigRequireOptionalNodeModule("fs")
        : (typeof planRequireOptionalNodeModule === "function" ? planRequireOptionalNodeModule("fs") : null))
      : opts.fsModule;
    if (!fsModule) return false;
    const parser = opts.parseYaml === undefined
      ? (typeof parseYaml !== "undefined" ? parseYaml : null)
      : opts.parseYaml;
    if (typeof parser !== "function" || typeof sharedConfigBooleanViaSnapshot !== "function") return false;
    const configPath = opts.configPath || (typeof sharedConfigPath === "function" ? sharedConfigPath(opts) : "");
    const result = sharedConfigBooleanViaSnapshot(
      { configPath, env: opts.env, osModule: opts.osModule, fsModule, parseYaml: parser },
      (parsed) => parsed && parsed[AGENTS_DASH_CONFIG_SECTION] && parsed[AGENTS_DASH_CONFIG_SECTION][AGENTS_DASH_CONFIG_KEY],
      false,
    );
    return Boolean(result && result.handled && result.value === true);
  } catch (_error) {
    return false;
  }
}

// True for a vault path (or file) inside the agents folder.
function agentsDashRelevantPath(file, folder) {
  try {
    const raw = typeof file === "string" ? file : String((file && file.path) || "");
    const root = typeof folder === "string" && folder ? folder.replace(/\/+$/, "") : "agents";
    return raw.toLowerCase().startsWith(root.toLowerCase() + "/");
  } catch (_error) {
    return false;
  }
}

function agentsDashYearlyPath(file, folder) {
  try {
    const raw = typeof file === "string" ? file : String((file && file.path) || "");
    const root = typeof folder === "string" && folder ? folder.replace(/\/+$/, "") : "agents";
    const prefix = root + "/";
    return raw.toLowerCase().startsWith(prefix.toLowerCase()) &&
      /^\d{4}\/[^/]+\.md$/i.test(raw.slice(prefix.length));
  } catch (_error) {
    return false;
  }
}

// Keep the task's note and block identity separate from its display title.
function agentsDashParseTaskTarget(value) {
  try {
    const raw = String(value || "").trim();
    const match = /^\[\[([^\]#|]+)#\^([A-Za-z0-9-]+)(?:\|[^\]]*)?\]\]$/.exec(raw);
    if (!match) return null;
    const path = match[1].trim().replace(/\.md$/i, "");
    const blockId = match[2].trim();
    return path && blockId ? Object.freeze({ path, blockId }) : null;
  } catch (_error) {
    return null;
  }
}

// Normalize one `next:` pointer to a bare stem. Accepts `stem`,
// `agents/<YYYY>/<stem>`, `agents/<YYYY>/<stem>.md`, and `[[...]]` spellings.
function agentsDashStemFromNext(value) {
  try {
    let text = String(value == null ? "" : value).trim();
    if (!text) return "";
    if (text.startsWith("[[") && text.endsWith("]]")) text = text.slice(2, -2).trim();
    const pipe = text.indexOf("|");
    if (pipe !== -1) text = text.slice(0, pipe).trim();
    const hash = text.search(/[#^]/);
    if (hash !== -1) text = text.slice(0, hash).trim();
    if (/\.md$/i.test(text)) text = text.slice(0, -3);
    text = text.replace(/^\/+/, "");
    const parts = text.split("/").filter(Boolean);
    if (parts.length === 0) return "";
    if (parts.length >= 3 && /^agents$/i.test(parts[0])) return parts[parts.length - 1];
    if (parts.length === 1) return parts[0];
    if (parts.length === 2 && /^\d{4}$/.test(parts[0])) return parts[1];
    if (parts.length >= 2 && /^agents$/i.test(parts[0])) return parts[parts.length - 1];
    return parts[parts.length - 1];
  } catch (_error) {
    return "";
  }
}

// Every `next:` successor stem named by one frontmatter, in order.
function agentsDashParseNext(frontmatter) {
  try {
    if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) return Object.freeze([]);
    const raw = frontmatter.next;
    const list = Array.isArray(raw) ? raw : [raw];
    const out = [];
    for (const entry of list) {
      const stem = agentsDashStemFromNext(entry);
      if (stem && !out.includes(stem)) out.push(stem);
    }
    return Object.freeze(out);
  } catch (_error) {
    return Object.freeze([]);
  }
}

function agentsDashFactsState(facts) {
  try {
    return String((facts && facts.state) || "").trim().toLowerCase();
  } catch (_error) {
    return "";
  }
}

// The bucket id for one lowercase state, or null when the dash never shows it.
function agentsDashBucketState(state) {
  try {
    const key = String(state || "").trim().toLowerCase();
    for (const section of AGENTS_DASH_SECTIONS) {
      if (section.states.indexOf(key) !== -1) return section.id;
    }
    return null;
  } catch (_error) {
    return null;
  }
}

function agentsDashStateSinceMs(facts) {
  try {
    const text = facts ? String(facts.stateSince || facts.state_since || "") : "";
    const ms = Date.parse(text);
    return Number.isFinite(ms) ? ms : 0;
  } catch (_error) {
    return 0;
  }
}

// Group raw note entries by delegation: follow `next:` pointers so
// superseded generations fold into their head generation. `entries` items are
// `{ stem, frontmatter, facts, taskClosed, taskLine }`; `facts` may be omitted
// and is derived from frontmatter when possible. Never throws.
function agentsDashGroupDelegations(entries) {
  try {
    const list = Array.isArray(entries) ? entries : [];
    const byStem = new Map();
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const stem = String(entry.stem || "").trim();
      if (!stem || byStem.has(stem)) continue;
      let facts = entry.facts !== undefined ? entry.facts : null;
      if (facts === undefined || facts === null) {
        try {
          if (entry.frontmatter && typeof agentCardFactsFromFrontmatter === "function") {
            facts = agentCardFactsFromFrontmatter(entry.frontmatter);
          } else {
            facts = null;
          }
        } catch (_error) {
          facts = null;
        }
      }
      byStem.set(stem, {
        stem,
        path: String(entry.path || ""),
        frontmatter: entry.frontmatter || null,
        facts,
        taskClosed: entry.taskClosed === true,
        taskLine: String(entry.taskLine || ""),
        taskPath: String(entry.taskPath || ""),
        taskBlockId: String(entry.taskBlockId || ""),
        taskResolved: entry.taskResolved === true,
      });
    }
    const headOf = (stem) => {
      try {
        let current = stem;
        const seen = new Set([stem]);
        for (let hops = 0; hops < 50; hops += 1) {
          const node = byStem.get(current);
          if (!node) return current;
          const successors = agentsDashParseNext(node.frontmatter);
          const target = successors.length > 0 ? successors[0] : "";
          if (!target || !byStem.has(target) || seen.has(target)) return current;
          seen.add(target);
          current = target;
        }
        return current;
      } catch (_error) {
        return stem;
      }
    };
    const groups = new Map();
    for (const stem of byStem.keys()) {
      const head = headOf(stem);
      if (!groups.has(head)) groups.set(head, []);
      groups.get(head).push(stem);
    }
    const out = [];
    for (const [headStem, members] of groups) {
      const head = byStem.get(headStem);
      if (!head) continue;
      const facts = head.facts;
      if (!facts || facts.damaged || facts.unindexed) continue;
      if (String(facts.origin || "").toLowerCase() !== "dispatch") continue;
      if (!String(facts.bead || facts.request || "").trim()) continue;
      const state = agentsDashFactsState(facts);
      if (!state || AGENTS_DASH_TERMINAL_STATES.indexOf(state) !== -1) continue;
      if (!agentsDashBucketState(state)) continue;
      if (head.taskClosed === true) continue;
      out.push(Object.freeze({
        stem: headStem,
        path: head.path || "",
        facts,
        taskLine: head.taskLine,
        taskPath: head.taskPath,
        taskBlockId: head.taskBlockId,
        taskResolved: head.taskResolved,
        taskClosed: false,
        generations: members.length,
        members: Object.freeze(members.slice().sort()),
      }));
    }
    return Object.freeze(out);
  } catch (_error) {
    return Object.freeze([]);
  }
}

function agentsDashRowLabel(state, chipText, machineName) {
  try {
    const key = String(state || "").trim().toLowerCase();
    // The chip's own words already name the machine.
    if (machineName) return key === "review_thin" ? "✓ Review · " + machineName + " · thin" : String(chipText || "");
    if (key === "review_thin") return "✓ Review · thin";
    if (key === "review") return String(chipText || "✓ review");
    if (key === "claimed" || key === "queued") return "◌ Queued";
    return String(chipText || "");
  } catch (_error) {
    return String(chipText || "");
  }
}

// One display row from a grouped delegation. Never throws.
function agentsDashRowFor(delegation, now) {
  try {
    if (!delegation || typeof delegation !== "object") return null;
    const facts = delegation.facts;
    if (!facts) return null;
    const stem = String(delegation.stem || facts.agent || "");
    let chip = null;
    try {
      chip = typeof agentChipModel === "function" ? agentChipModel(facts, now, stem) : null;
    } catch (_error) {
      chip = null;
    }
    const state = agentsDashFactsState(facts);
    const sectionId = agentsDashBucketState(state);
    if (!sectionId) return null;
    let project = "";
    let projectLabel = "";
    try {
      project = typeof agentChipString === "function" ? agentChipString(facts.project) : String(facts.project || "");
      projectLabel = typeof agentCardProjectLabel === "function" ? agentCardProjectLabel(facts.project) : project;
    } catch (_error) {
      project = "";
      projectLabel = "";
    }
    let visibility = "";
    try {
      visibility = typeof agentCardVisibility === "function" ? agentCardVisibility(facts.visibility) : String(facts.visibility || "").toLowerCase();
    } catch (_error) {
      visibility = "";
    }
    const visibilityGlyph = visibility === "private" ? "🔒" : visibility === "public" ? "🌐" : "";
    let modeLabel = "";
    try {
      modeLabel = typeof agentCardModeLabel === "function" ? agentCardModeLabel(facts.mode) : "";
    } catch (_error) {
      modeLabel = "";
    }
    let taskTitle = "";
    try {
      taskTitle = typeof agentCardTaskTitle === "function" ? agentCardTaskTitle(delegation.taskLine) : String(delegation.taskLine || "").trim();
    } catch (_error) {
      taskTitle = "";
    }
    let elapsed = "";
    try {
      elapsed = typeof agentChipElapsed === "function" ? agentChipElapsed(facts.stateSince || facts.launchedAt, now) : "";
    } catch (_error) {
      elapsed = "";
    }
    let seen = "";
    try {
      seen = typeof agentChipElapsed === "function" ? agentChipElapsed(facts.observedAt, now) : "";
    } catch (_error) {
      seen = "";
    }
    // A change to the task is news that the short labels leave out.
    const pillText = chip && chip.changes
      ? chip.text
      : agentsDashRowLabel(state, chip ? chip.text : "", chip && chip.machine ? chip.machine.name : "");
    const pillTone = chip ? String(chip.tone || "neutral") : "neutral";
    const progress = state === "running" && !(chip && chip.tone === "checking")
      ? String(facts.progress || "")
      : "";
    return Object.freeze({
      stem,
      path: String(delegation.path || ""),
      taskPath: String(delegation.taskPath || ""),
      taskBlockId: String(delegation.taskBlockId || ""),
      taskResolved: delegation.taskResolved === true,
      bead: String(facts.bead || ""),
      project,
      projectLabel,
      visibility,
      visibilityGlyph,
      mode: String(facts.mode || ""),
      modeLabel,
      taskTitle,
      taskLine: String(delegation.taskLine || ""),
      state,
      sectionId,
      pillText,
      pillTone,
      elapsed,
      seen,
      progress,
      generations: Number(delegation.generations) || 1,
      stateSinceMs: agentsDashStateSinceMs(facts),
    });
  } catch (_error) {
    return null;
  }
}

// Full dash model from raw note entries. Exact five-section order, newest
// `state_since` first with stem tie-break, empty sections omitted, real zero
// state when nothing is active. Never throws.
function agentsDashModelFromEntries(entries, now) {
  try {
    const clock = now === undefined ? new Date() : now;
    const grouped = agentsDashGroupDelegations(entries);
    const rows = [];
    for (const delegation of grouped) {
      const row = agentsDashRowFor(delegation, clock);
      if (row) rows.push(row);
    }
    const bySection = new Map();
    for (const section of AGENTS_DASH_SECTIONS) bySection.set(section.id, []);
    for (const row of rows) {
      const bucket = bySection.get(row.sectionId);
      if (bucket) bucket.push(row);
    }
    const sections = [];
    for (const section of AGENTS_DASH_SECTIONS) {
      const list = (bySection.get(section.id) || []).slice().sort((a, b) => {
        const time = (Number(b.stateSinceMs) || 0) - (Number(a.stateSinceMs) || 0);
        if (time !== 0) return time;
        return String(a.stem).localeCompare(String(b.stem));
      });
      if (list.length === 0) continue;
      sections.push(Object.freeze({ id: section.id, name: section.name, rows: Object.freeze(list) }));
    }
    const count = sections.reduce((total, section) => total + section.rows.length, 0);
    if (count === 0) return Object.freeze({ empty: true, count: 0, sections: Object.freeze([]) });
    return Object.freeze({ empty: false, count, sections: Object.freeze(sections) });
  } catch (_error) {
    return Object.freeze({ empty: true, count: 0, sections: Object.freeze([]) });
  }
}

// Filtered dash view for one valid section (`needs_you`, `failed`, `review`,
// `held`, `running`), or the full model when unfiltered. Never throws.
function agentsDashFilterModel(model, sectionId) {
  try {
    const base = model && typeof model === "object" && Array.isArray(model.sections)
      ? model
      : Object.freeze({ empty: true, count: 0, sections: Object.freeze([]) });
    const meta = agentsDashSectionMeta(sectionId);
    if (!meta) return base;
    const matched = base.sections.find((section) => section && section.id === meta.id) || null;
    const rows = matched && Array.isArray(matched.rows) ? matched.rows : [];
    const sections = rows.length > 0 ? Object.freeze([matched]) : Object.freeze([]);
    return Object.freeze({
      empty: rows.length === 0,
      count: rows.length,
      sections,
      filter: meta.id,
      filterName: meta.name,
      totalCount: Number(base.count) || 0,
    });
  } catch (_error) {
    return Object.freeze({ empty: true, count: 0, sections: Object.freeze([]) });
  }
}
