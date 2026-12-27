// Reads bob-cli's AW vectors the way Obsidian would: note text by path, agent
// notes as metadata-cache frontmatter, and config text as the object
// `parseYaml` returns.
const fs = require("node:fs");
const path = require("node:path");

const AGENT_WAITS_FIXTURE = path.join(
  __dirname, "../plugins/bob-ledger-tools/scripts/fixtures/agent_waits/vectors.json",
);
const agentWaitsFixture = JSON.parse(fs.readFileSync(AGENT_WAITS_FIXTURE, "utf8"));

// The YAML the vectors' configs use: nested block mappings and lists, flow
// mappings and lists, and plain or quoted scalars.
function parseVectorConfig(text) {
  const lines = String(text || "").split("\n").filter((line) => line.trim() && !line.trim().startsWith("#"));
  let at = 0;
  const indentOf = (line) => line.length - line.trimStart().length;
  const scalar = (raw) => {
    const word = raw.trim();
    if (/^(["']).*\1$/.test(word)) return word.slice(1, -1);
    if (word === "" || word === "~" || word === "null") return null;
    if (word === "true" || word === "false") return word === "true";
    return /^-?\d+$/.test(word) ? Number(word) : word;
  };
  const flow = (source) => {
    let cursor = 0;
    const skip = () => { while (source[cursor] === " ") cursor += 1; };
    const value = () => {
      skip();
      const open = source[cursor];
      if (open !== "[" && open !== "{") {
        const from = cursor;
        while (cursor < source.length && !",]}".includes(source[cursor]) &&
          !(source[cursor] === ":" && source[cursor + 1] === " ")) cursor += 1;
        return scalar(source.slice(from, cursor));
      }
      const result = open === "[" ? [] : {};
      cursor += 1;
      for (skip(); source[cursor] !== "]" && source[cursor] !== "}"; skip()) {
        const item = value();
        skip();
        if (open === "[") result.push(item);
        else {
          cursor += 1;
          result[item] = value();
          skip();
        }
        if (source[cursor] === ",") cursor += 1;
      }
      cursor += 1;
      return result;
    };
    return value();
  };
  const blockAt = (indent) => {
    const isList = lines[at].trimStart().startsWith("- ");
    const result = isList ? [] : {};
    while (at < lines.length && indentOf(lines[at]) === indent) {
      const line = lines[at].trim();
      at += 1;
      if (isList) {
        result.push(flow(line.slice(2)));
        continue;
      }
      const split = line.indexOf(":");
      const rest = line.slice(split + 1).trim();
      const nests = !rest && at < lines.length && indentOf(lines[at]) > indent;
      result[line.slice(0, split)] = nests ? blockAt(indentOf(lines[at])) : flow(rest);
    }
    return result;
  };
  return lines.length ? blockAt(indentOf(lines[0])) : null;
}

// Every step of a vector as `{ where, step, notes, config, configText }`: its notes and
// config overlay the previous step's.
function agentWaitSteps(vector) {
  const notes = {};
  let configText = agentWaitsFixture.defaults.config;
  return vector.steps.map((step) => {
    if (step.config !== undefined) configText = step.config;
    for (const [notePath, text] of Object.entries(step.notes)) {
      if (text === null) delete notes[notePath];
      else notes[notePath] = text;
    }
    return {
      where: `${vector.id} ${step.name}`,
      step,
      notes: { ...notes },
      configText,
      config: parseVectorConfig(configText),
    };
  });
}

module.exports = { AGENT_WAITS_FIXTURE, agentWaitSteps, agentWaitsFixture, parseVectorConfig };
