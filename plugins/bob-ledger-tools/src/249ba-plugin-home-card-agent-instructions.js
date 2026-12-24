// Standing agent instructions on an Area or Project note. Bob adds the text to
// every bead drafted at or below the note and refuses a value it cannot read
// safely. A dropped `#` comment, an anchor, or a repeated key still parses into
// plausible text, so the raw source is checked as well as the parsed value:
// the card never counts an instruction that Bob would refuse.
const HOME_CARD_AGENT_INSTRUCTIONS_KEY = "agent_instructions";

// Nonblank, trimmed items from one string or a list of strings. Null, empty,
// and blank mean "nothing here"; null is returned for a value Bob refuses.
function homeCardAgentInstructionItems(value) {
  const items = [];
  for (const item of Array.isArray(value) ? value : [value]) {
    if (item === null || item === undefined) continue;
    if (typeof item !== "string") return null;
    const text = item.trim();
    if (/[\r\n]/.test(text)) return null;
    if (text) items.push(text);
  }
  return items;
}

// The raw YAML after the key's colon, up to the next top-level key.
function homeCardAgentInstructionLines(scan) {
  const entries = scan.entries.filter((entry) => entry.key === HOME_CARD_AGENT_INSTRUCTIONS_KEY);
  if (entries.length !== 1) return null;
  const [entry] = entries;
  const lines = [scan.yamlLines[entry.yamlLine].slice(entry.colon + 1)];
  for (let index = entry.yamlLine + 1; index < scan.yamlLines.length; index += 1) {
    const line = scan.yamlLines[index];
    if (line.trim() && !/^(?:\s|#|-(?:\s|$))/.test(line)) break;
    lines.push(line);
  }
  return lines;
}

// False when a comment cuts an unquoted item short (even to nothing), or a
// value starts with an anchor, alias, or tag. Comments after a quoted item or on their own line,
// and any `#` inside quotes or a block scalar, are fine.
function homeCardAgentInstructionLinesSafe(lines) {
  let quote = "";
  let depth = 0;
  let plain = false;
  let block = -1;
  for (let row = 0; row < lines.length; row += 1) {
    const line = lines[row];
    const indent = line.search(/\S/);
    if (indent < 0) continue;
    if (block >= 0) {
      if (indent > block) continue;
      block = -1;
    }
    let index = indent;
    if (!quote) {
      if (line[index] === "#" && (row > 0 || index > 0)) {
        plain = false;
        continue;
      }
      while (row > 0 && depth === 0 && /^-(?:\s|$)/.test(line.slice(index))) {
        plain = false;
        index += 1;
        while (/\s/.test(line[index] || "")) index += 1;
        if (line[index] === "#") return false;
      }
    }
    for (; index < line.length; index += 1) {
      const char = line[index];
      if (quote === "\"") {
        if (char === "\\") index += 1;
        else if (char === "\"") quote = "";
        continue;
      }
      if (quote === "'") {
        if (char === "'" && line[index + 1] === "'") index += 1;
        else if (char === "'") quote = "";
        continue;
      }
      if (/\s/.test(char)) continue;
      if (char === "#" && index > 0 && /\s/.test(line[index - 1])) {
        if (plain) return false;
        break;
      }
      if (depth > 0 && /[\]},]/.test(char)) {
        plain = false;
        if (char !== ",") depth -= 1;
        continue;
      }
      if (plain) continue;
      if (char === "&" || char === "*" || char === "!") return false;
      if (char === "\"" || char === "'") quote = char;
      else if (char === "[" || char === "{") depth += 1;
      else if (depth === 0 && (char === "|" || char === ">")) {
        block = row === 0 ? 0 : indent;
        break;
      } else plain = true;
    }
  }
  return true;
}

function homeCardAgentInstructionsRead(sourceText, parser) {
  if (typeof sourceText !== "string" || typeof parser !== "function") return null;
  try {
    const scan = propertyCardScanFrontmatter(sourceText);
    if (!scan || scan.state !== "closed") return null;
    const lines = homeCardAgentInstructionLines(scan);
    if (!lines || !homeCardAgentInstructionLinesSafe(lines)) return null;
    const parsed = propertyCardInventoryParserResult(parser, scan.yaml);
    return parsed.ok ? homeCardAgentInstructionItems(parsed.value[HOME_CARD_AGENT_INSTRUCTIONS_KEY]) : null;
  } catch (_) {
    return null;
  }
}

function homeCardAgentInstructionsChip(authored, options = {}) {
  if (!authored || !authored.has(HOME_CARD_AGENT_INSTRUCTIONS_KEY)) return null;
  const parser = typeof options.parseYaml === "function"
    ? options.parseYaml
    : typeof parseYaml === "function" ? parseYaml : null;
  const items = homeCardAgentInstructionsRead(options.sourceText, parser);
  if (!items || !items.length) return null;
  return {
    id: "agent-instructions",
    key: HOME_CARD_AGENT_INSTRUCTIONS_KEY,
    settingKey: HOME_CARD_AGENT_INSTRUCTIONS_KEY,
    text: `${items.length} agent instruction${items.length === 1 ? "" : "s"}`,
    hue: "",
    warning: false,
    tooltip: items.length === 1 ? items[0] : items.map((item) => `• ${item}`).join("\n"),
  };
}
