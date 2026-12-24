// Reads bob-cli's A and L vectors the way Obsidian would: notes become Tasks-plugin
// task objects and metadata-cache frontmatter, and config text becomes the
// object `parseYaml` returns.
const fs = require("node:fs");
const path = require("node:path");
const { parseVectorFrontmatter } = require("./pomodoro-clock-vector-helpers.cjs");

const AGENT_WALK_FIXTURE = path.join(
  __dirname, "../plugins/bob-ledger-tools/scripts/fixtures/walks/agent-attention.json",
);
const agentWalkFixture = JSON.parse(fs.readFileSync(AGENT_WALK_FIXTURE, "utf8"));
const reviewLaneFixture = JSON.parse(
  fs.readFileSync(path.join(path.dirname(AGENT_WALK_FIXTURE), "review-lane.json"), "utf8"),
);
const TASK_TYPES = { x: "DONE", X: "DONE", "-": "CANCELLED", "/": "IN_PROGRESS" };

// Task rows as Tasks 8 indexes them under the global filter `#task`: a
// substring match, never inside a fence, and with no path rules of its own.
function vectorTasks(notes) {
  const tasks = [];
  for (const [notePath, text] of Object.entries(notes)) {
    let fenced = false;
    String(text).split("\n").forEach((line, lineNumber) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      const box = /^\s*[-*+] \[(.)\] (.*)$/.exec(line);
      if (fenced || !box || !line.includes("#task")) return;
      const block = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line);
      const field = (name) => (new RegExp(`\\[${name}:: ([^\\]]+)\\]`).exec(line) || [])[1] || null;
      const dependsOn = field("dependsOn");
      tasks.push({
        path: notePath,
        lineNumber,
        status: { symbol: box[1], type: TASK_TYPES[box[1]] || "TODO" },
        description: box[2],
        originalMarkdown: line,
        blockLink: block ? ` ^${block[1]}` : "",
        tags: line.match(/#[A-Za-z/]+/g) || [],
        id: field("id"),
        scheduledDate: field("scheduled"),
        isBlocked: () => Boolean(dependsOn) &&
          tasks.some((other) => other.id === dependsOn && !["DONE", "CANCELLED"].includes(other.status.type)),
      });
    });
  }
  return tasks;
}

// Obsidian caches no frontmatter at all when the YAML does not parse.
function vectorNoteFrontmatter(text) {
  if (!/^---\n/.test(text) || /: \[\s*$/m.test(text.split("\n---")[0])) return undefined;
  return parseVectorFrontmatter(text);
}

// `agents:` with an optional nested `folder:`, and `plan:` caps, are all the
// vectors use.
function vectorConfig(text) {
  if (!text) return null;
  const flat = parseVectorFrontmatter(`---\n${text}---\n`);
  const caps = Object.entries(flat).filter(([key]) => key.startsWith("max_"));
  if (caps.length) return { plan: Object.fromEntries(caps.map(([key, value]) => [key, Number(value)])) };
  return Object.prototype.hasOwnProperty.call(flat, "folder") ? { agents: { folder: flat.folder } } : flat;
}

// The vector's `queue` rows for one built queue. `tokens` is the tokenizer
// behind "Open agent card": a zero `linkCh` must mean its first link.
function vectorQueueRows(entries, tokens) {
  return entries.map((entry) => ({
    path: entry.path,
    line: entry.line,
    group: entry.group,
    link: entry.linkPath,
    link_at: entry.linkCh === 0 ? tokens(entry.originalMarkdown)[0].start : entry.linkCh - 2,
  }));
}

module.exports = {
  AGENT_WALK_FIXTURE,
  agentWalkFixture,
  reviewLaneFixture,
  vectorConfig,
  vectorNoteFrontmatter,
  vectorQueueRows,
  vectorTasks,
};
