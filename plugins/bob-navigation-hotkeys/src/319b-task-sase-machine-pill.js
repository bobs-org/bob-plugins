// Task SASE machine pill: shared display model for `sase @machine` fences.
// Keep this fragment byte-identical in bob-sase, bob-ledger-tools and
// bob-navigation-hotkeys (only the numeric filename prefix differs). It is
// deliberately self-contained: no twin, snapshot, or plugin helper is
// required, so the recipe card, the anatomy opener row and the Delegate view
// share one pill rule. Reads `agents.machines` and `agents.writer` from the
// shared Bob config (`bob/config.yml`); every entry point never throws.
//
// A machine is always `@name` in its configured hue, as a fence spells it: a
// named fence shows its machine, an armed task with a hostless fence shows a
// dim, borderless `@<default>`, `@auto` shows a muted, dashed pill until Bob picks
// the machine, and an unknown name shows a warning style. `●`
// means a running agent, so no recipe wears it. An unarmed draft
// shows a pill only when it names a machine. Without the machines list (or
// without a readable config) there is no pill at all.

// bob-cli `pomodoro_homes::palette::Hue` to the Obsidian color variable the
// pill tints. Identity is shape plus the word, never color alone.
const TASK_SASE_MACHINE_HUE_COLORS = Object.freeze({
  blue: "blue",
  orange: "orange",
  aqua: "cyan",
  yellow: "yellow",
  magenta: "pink",
  green: "green",
  violet: "purple",
  red: "red",
});

const TASK_SASE_MACHINE_CONFIG_BASENAME = "bob/config.yml";

// bob-cli `sase_opener::AUTO_MACHINE`: the word of a fence whose machine Bob
// picks once the agent can start. It is never a machine's own name.
const TASK_SASE_MACHINE_AUTO = "auto";

function taskSaseMachineIsAuto(machine) {
  return String(machine || "").toLowerCase() === TASK_SASE_MACHINE_AUTO;
}

// An armed task is open and carries a live `#agent` on its own line, by the
// dispatch rule (bob-cli `agent_tags::line_tags`): code spans, Markdown links,
// and wikilinks hide a tag, because a link's label can be the subject of a
// stranger's email. The retired `#agent_plan` spellings never arm.
const TASK_SASE_TAG_HIDDEN_SPANS = /(`+)(?!`)[^]*?[^`]\1(?!`)|\[\[.*?\]\]|\[[^\]]*\]\([^)]*\)/g;

function taskSaseOwnerArmed(ownerText) {
  try {
    const text = String(ownerText == null ? "" : ownerText);
    if (!/^\s*- \[[^xX-]\] /.test(text)) return false;
    // A wikilink leaves no space behind: a tag glued to it stays glued.
    const shown = text.replace(TASK_SASE_TAG_HIDDEN_SPANS,
      (hidden) => (hidden.endsWith("]]") ? "x" : " ").repeat(hidden.length));
    return /(?:^|\p{White_Space})#agent(?=$|[\p{White_Space}\])}:.,;!?])/iu.test(shown);
  } catch (_error) {
    return false;
  }
}

// bob-cli `writer_pin::host_slug`: how host names compare. "" for a non-string.
function taskSaseMachineHostSlug(value) {
  try {
    if (typeof value !== "string") return "";
    return value.replace(/[^A-Za-z0-9_-]/gu, "-").toLowerCase().replace(/^-+|-+$/g, "");
  } catch (_error) {
    return "";
  }
}

// A row's `hosts` as slugs: the names its machine goes by besides `name`, a
// retired one included. Null when it is not a list of nonempty host names.
function taskSaseMachineHosts(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return null;
  const hosts = value.map((host) => taskSaseMachineHostSlug(host));
  return hosts.every(Boolean) ? hosts : null;
}

// The row a written name means, by its `name` or one of its `hosts`, or null.
// Letter case aside the match is exact, so a misspelled name stays unknown.
function taskSaseMachineRow(name, config) {
  try {
    const written = String(name || "").toLowerCase();
    if (!written || !config || !Array.isArray(config.machines)) return null;
    return config.machines.find((row) =>
      row.name === written || (Array.isArray(row.hosts) && row.hosts.includes(written))) || null;
  } catch (_error) {
    return null;
  }
}

// Normalize one parsed `agents:` mapping to the display model, mirroring
// bob-cli `config::agents` but forgiving nothing structural: a malformed
// machines list invalidates every row, so dispatch refuses and every named
// fence reads as unknown. Returns null when machine addressing is off.
function taskSaseMachinesNormalize(agents) {
  try {
    if (!agents || typeof agents !== "object" || Array.isArray(agents)) return null;
    const rawMachines = agents.machines;
    if (rawMachines === undefined || rawMachines === null) return null;
    if (!Array.isArray(rawMachines)) return { machines: [], defaultName: null, invalid: true };
    const machines = [];
    const names = new Set();
    const keys = new Set();
    for (const row of rawMachines) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        return { machines: [], defaultName: null, invalid: true };
      }
      const name = typeof row.name === "string" ? row.name.trim() : "";
      if (!/^[a-z][a-z0-9_-]*$/.test(name) || names.has(name)) {
        return { machines: [], defaultName: null, invalid: true };
      }
      const hosts = taskSaseMachineHosts(row.hosts);
      if (!hosts) return { machines: [], defaultName: null, invalid: true };
      const label = typeof row.label === "string" ? row.label.trim() : "";
      const color = typeof row.color === "string" ? row.color.trim().toLowerCase() : "";
      if (!label || !Object.prototype.hasOwnProperty.call(TASK_SASE_MACHINE_HUE_COLORS, color)) {
        return { machines: [], defaultName: null, invalid: true };
      }
      let key = null;
      if (row.key !== undefined && row.key !== null) {
        if (typeof row.key !== "string") return { machines: [], defaultName: null, invalid: true };
        const letter = row.key.trim().toLowerCase();
        if (!/^[a-z]$/.test(letter) || !name.includes(letter) || keys.has(letter)) {
          return { machines: [], defaultName: null, invalid: true };
        }
        key = letter;
      }
      const gatewayUrl = typeof row.gateway_url === "string" && row.gateway_url.trim()
        ? row.gateway_url.trim()
        : null;
      names.add(name);
      if (key) keys.add(key);
      machines.push({ name, hosts, label, color, key, gateway_url: gatewayUrl });
    }
    // A host has to say which machine it is, so no two rows may claim it.
    if (machines.some((row) => row.hosts.some((host) => machines.some((other) =>
      other !== row && (other.name === host || other.hosts.includes(host)))))) {
      return { machines: [], defaultName: null, invalid: true };
    }
    const writer = typeof agents.writer === "string" ? agents.writer.trim().toLowerCase() : "";
    const defaultName = writer && names.has(writer) ? writer : null;
    return { machines, defaultName, invalid: false };
  } catch (_error) {
    return null;
  }
}

// Decide the pill for a fence machine (a lowercase slug or null) on a task
// that is armed or not, against a normalized config. Returns null when no
// pill applies. A machine's old name shows the name it has now.
function taskSaseMachinePillFor(machine, armed, config) {
  try {
    if (!config || !Array.isArray(config.machines)) return null;
    if (taskSaseMachineIsAuto(machine)) return { kind: "auto", name: TASK_SASE_MACHINE_AUTO, color: null };
    if (machine) {
      const known = taskSaseMachineRow(machine, config);
      if (known) return { kind: "named", name: known.name, color: known.color };
      return { kind: "unknown", name: String(machine).toLowerCase(), color: null };
    }
    if (armed && config.defaultName) {
      const fallback = config.machines.find((entry) => entry.name === config.defaultName);
      return { kind: "default", name: config.defaultName, color: fallback ? fallback.color : null };
    }
    return null;
  } catch (_error) {
    return null;
  }
}

function taskSaseMachinesRequireModule(name) {
  try {
    if (typeof require === "function") return require(name);
  } catch (_error) {}
  return null;
}

// Read and normalize `agents` from the shared Bob config. Explicit `parsed`
// config (tests) wins over every file read. Bundles carrying the twin prefer
// sharedConfigSnapshot — the one audited config path — and bundles without
// it (bob-sase, which must stay require-free on its render paths) fall back
// to a direct, mtime-cached read in `taskSaseMachinesReadFile`. Null when
// machine addressing is off or unreadable. Never throws.
function taskSaseMachinesLive(options = {}) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    if (opts.parsed && typeof opts.parsed === "object") {
      return taskSaseMachinesNormalize(opts.parsed.agents);
    }
    if (typeof sharedConfigSnapshot === "function") {
      const args = {};
      if (typeof opts.configPath === "string" && opts.configPath) args.configPath = opts.configPath;
      if (opts.env && typeof opts.env === "object") args.env = opts.env;
      if (opts.osModule !== undefined) args.osModule = opts.osModule;
      if (opts.fsModule !== undefined) args.fsModule = opts.fsModule;
      if (opts.parseYaml !== undefined) args.parseYaml = opts.parseYaml;
      const snapshot = sharedConfigSnapshot(args);
      if (!snapshot || typeof snapshot.parsed !== "object" || snapshot.parsed === null) return null;
      return taskSaseMachinesNormalize(snapshot.parsed.agents);
    }
    return taskSaseMachinesReadFile(opts);
  } catch (_error) {
    return null;
  }
}

function taskSaseMachinesConfigPath(options = {}) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    if (typeof opts.configPath === "string" && opts.configPath) return opts.configPath;
    const env = opts.env || (typeof process !== "undefined" && process.env ? process.env : {});
    const xdg = typeof env.XDG_CONFIG_HOME === "string" ? env.XDG_CONFIG_HOME.trim() : "";
    if (xdg) return xdg.replace(/\/+$/, "") + "/" + TASK_SASE_MACHINE_CONFIG_BASENAME;
    const osModule = opts.osModule === undefined ? taskSaseMachinesRequireModule("os") : opts.osModule;
    let home = "";
    try {
      if (osModule && typeof osModule.homedir === "function") home = osModule.homedir() || "";
    } catch (_error) {}
    if (!home && env && typeof env.HOME === "string") home = env.HOME.trim();
    if (!home) return null;
    return home.replace(/\/+$/, "") + "/.config/" + TASK_SASE_MACHINE_CONFIG_BASENAME;
  } catch (_error) {
    return null;
  }
}

let taskSaseMachinesCache = { key: null, value: null };

function taskSaseMachinesCacheKey(fsModule, configPath) {
  try {
    if (!fsModule || typeof fsModule.statSync !== "function") return null;
    const stat = fsModule.statSync(configPath);
    const mtime = stat && stat.mtimeMs != null ? stat.mtimeMs : stat && stat.mtime ? Number(stat.mtime) : "?";
    const size = stat && stat.size != null ? stat.size : "?";
    return configPath + "|" + mtime + ":" + size;
  } catch (_error) {
    return null;
  }
}

// Direct file read for bundles without the snapshot twin, cached by the
// file's mtime and size. Null when machine addressing is off or unreadable.
// Pass `configPath` with `fsModule` and `parseYaml` in tests; production
// defaults read the vault host's file. Never throws.
function taskSaseMachinesReadFile(options = {}) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule = opts.fsModule === undefined ? taskSaseMachinesRequireModule("fs") : opts.fsModule;
    if (!fsModule || typeof fsModule.readFileSync !== "function") return null;
    // Never name this `parseYaml`: the shadowed `typeof` would throw.
    const obsidianModule = opts.parseYaml === undefined ? taskSaseMachinesRequireModule("obsidian") : null;
    const parser = opts.parseYaml === undefined ? obsidianModule && obsidianModule.parseYaml : opts.parseYaml;
    if (typeof parser !== "function") return null;
    const configPath = taskSaseMachinesConfigPath(opts);
    if (!configPath) return null;
    const key = taskSaseMachinesCacheKey(fsModule, configPath);
    if (key !== null && taskSaseMachinesCache.key === key) return taskSaseMachinesCache.value;
    let value = null;
    try {
      value = taskSaseMachinesNormalize(parser(fsModule.readFileSync(configPath, "utf8")).agents);
    } catch (_error) {
      value = null;
    }
    // A missing file disables the pill without poisoning later reads; any
    // other outcome is pinned to the file's identity.
    if (key !== null) taskSaseMachinesCache = { key, value };
    return value;
  } catch (_error) {
    return null;
  }
}

// Read and normalize `agents` from the shared Bob config. Prefer
// `taskSaseMachinesLive`; this alias stays for call sites that predate it.
function taskSaseMachinesRead(options = {}) {
  try {
    return taskSaseMachinesLive(options);
  } catch (_error) {
    return null;
  }
}

// Tooltip and accessible label for a pill. Identity stays shape plus word.
function taskSaseMachineTitle(pill) {
  try {
    if (!pill) return null;
    if (pill.kind === "named") return "Runs on " + pill.name;
    if (pill.kind === "default") return "Runs on " + pill.name + " (default machine)";
    if (pill.kind === "auto") return "Bob picks the machine when this agent can start";
    return "Unknown machine \"" + pill.name + "\" — write a configured machine on the fence";
  } catch (_error) {
    return null;
  }
}

// One call for render sites: the pill for a fence machine and its owner
// task line. Options reach the config reader; tests usually pass `parsed`.
function taskSaseMachinePill(machine, ownerText, options) {
  try {
    const config = taskSaseMachinesRead(options);
    return taskSaseMachinePillFor(machine || null, taskSaseOwnerArmed(ownerText), config);
  } catch (_error) {
    return null;
  }
}
