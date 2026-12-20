// Offsets here are UTF-16 columns within the dedented payload. Only the
// editor projection needs to know about Markdown indentation and line breaks.
const SASE_TOKEN_ROLES = new Map([
  ["function", "macro"], ["macro", "directive"], ["namespace", "artifact"],
  ["type", "type"], ["string", "string"], ["number", "number"],
  ["parameter", "parameter"], ["operator", "operator"], ["keyword", "keyword"],
  ["saseProjectTag", "project"], ["variable", "variable"],
  ["jinjaDelimiter", "delimiter"], ["jinjaVariable", "variable"],
]);

function saseDecodeTokens(data, legend, palette) {
  if (!Array.isArray(data) || data.length % 5 || !Array.isArray(legend?.tokenTypes)) return null;
  const tokens = [];
  const modifiers = legend.tokenModifiers || [];
  let line = 0;
  let from = 0;
  for (let i = 0; i < data.length; i += 5) {
    const [rows, columns, length, type, bits] = data.slice(i, i + 5);
    if (![rows, columns, length, type, bits].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
    line += rows;
    from = (rows ? 0 : from) + columns;
    const role = SASE_TOKEN_ROLES.get(legend.tokenTypes[type]);
    if (!role || !length) continue;
    let style = role;
    let accent;
    for (let bit = 0; bit < Math.min(32, modifiers.length); bit++) {
      if (!(bits & (1 << bit))) continue;
      const name = modifiers[bit];
      if (role === "project" && /^accent(?:[0-9]|1[0-7])$/.test(name)) {
        const color = palette?.[Number(name.slice(6))];
        if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) accent = color;
      } else if (name === "alternation" || name === "separator" || name === "documentation" ||
          name === "unknown" || name === "disabled" || name === "deprecated" || name === "sigil") {
        style += " bob-sase-" + name;
      }
    }
    tokens.push({ line, from, to: from + length, style, accent });
  }
  return tokens;
}

// The current server has no Jinja token type. Keep these lexical spans
// available even when semantic results cover the rest of a line.
function saseLexicalTokens(lines, jinjaOnly = false) {
  const tokens = [];
  const roles = { "+": "project", "#": "macro", "%": "directive" };
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line];
    if (jinjaOnly && !text.includes("{")) continue;
    const add = (from, to, style) => tokens.push({ line, from, to, style });
    const pattern = /\{\{[^{}]*\}\}|\{%[^{}]*%\}|(?:^|[\s([,])([+#%][\w.-]+)/g;
    for (const match of text.matchAll(pattern)) {
      const from = match.index;
      const to = from + match[0].length;
      if (match[1]) {
        if (!jinjaOnly) add(to - match[1].length, to, roles[match[1][0]]);
        continue;
      }
      add(from, from + 2, "delimiter");
      for (const variable of match[0].slice(2, -2).matchAll(/[A-Za-z_][\w.]*/g)) {
        const start = from + 2 + variable.index;
        add(start, start + variable[0].length, "variable");
      }
      add(to - 2, to, "delimiter");
    }
  }
  return tokens;
}

// A multi-line range must never underline a continuation indent or a
// newline. Expand point diagnostics to one character on the same row.
function saseDiagnosticSpans(fence, diagnostics) {
  const spans = [];
  for (const diagnostic of diagnostics || []) {
    const { start, end } = diagnostic?.range || {};
    if (!start || !end || (diagnostic.severity !== 1 && diagnostic.severity !== 2)) continue;
    const a = saseOffset(fence, start);
    const b = saseOffset(fence, end);
    if (a == null || b == null || b < a) continue;
    for (let line = start.line; line <= end.line; line++) {
      const text = fence.payloadLines[line];
      let from = line === start.line ? start.character : 0;
      let to = line === end.line ? end.character : text.length;
      if (a === b && text.length) {
        if (from === text.length) from--;
        if (from && /[\uDC00-\uDFFF]/.test(text[from])) from--;
        to = from + (text.codePointAt(from) > 0xffff ? 2 : 1);
      }
      const offset = fence.payloadStarts[line];
      if (to > from) spans.push({ from: offset + from, to: offset + to, diagnostic });
    }
  }
  return spans;
}
