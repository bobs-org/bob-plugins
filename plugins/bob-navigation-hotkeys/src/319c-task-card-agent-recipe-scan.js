// Pure scan of a SASE recipe for the Task Card's Agent composer. It follows
// sase-core `editor/sase_block/scan.rs`, but only to find tokens the composer
// may change. Whatever it cannot place with certainty is reported, never
// guessed, so the composer can leave that recipe for manual editing.
//
// Offsets are UTF-16 offsets into the recipe text.

const AGENT_RECIPE_FENCE_RE = /[ \t]*(?:(?:[-*+>]|\d+[.)])[ \t]+)*(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})[^\n]*/y;
const AGENT_RECIPE_DISABLED_RE = /[ \t]*%(?:xprompts|macros)_enabled:false[ \t]*\r?\n/y;
const AGENT_RECIPE_ENABLED_RE = /%(?:xprompts|macros)_enabled:true[ \t]*/g;
const AGENT_RECIPE_SEPARATOR_RE = /---[ \t]*(?=\r?\n|$)/y;
const AGENT_RECIPE_TOKEN_RE = /(#!?|%)([A-Za-z_]\w*(?:\/[A-Za-z_]\w*)*)/y;
const AGENT_RECIPE_PROJECT_RE = /\+([A-Za-z](?:[\w.-]*\w)?)[.-]*(?=[\s|}]|$)/y;
// `:: ` before a payload, `::` at a line end, and the `: ` shorthand.
const AGENT_RECIPE_FRAMING_RE = /::(?!:)(?:[ \t]*(?:\r?\n|$)| )|: /y;

function agentRecipeMatchAt(pattern, text, index) {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

// The offset of the bracket that closes `open`, or -1. Characters in `quotes`
// toggle a literal run, and a `[[...]]` text block hides its contents.
function agentRecipeClose(text, open, quotes) {
  const opener = text[open];
  const closer = opener === "{" ? "}" : ")";
  let quote = "";
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (quotes.includes(ch)) {
      quote = ch;
    } else if (text.startsWith("[[", i)) {
      const close = text.indexOf("]]", i + 2);
      if (close < 0) return -1;
      i = close + 1;
    } else if (ch === opener) {
      depth += 1;
    } else if (ch === closer && (depth -= 1) === 0) {
      return i;
    }
  }
  return -1;
}

// SASE's own readers disagree about a bracket inside backticks, so accept a
// closing parenthesis only when both readings find the same one.
function agentRecipeArgsClose(text, open) {
  const close = agentRecipeClose(text, open, "\"'");
  return close === agentRecipeClose(text, open, "\"'`") ? close : -1;
}

// Read `:value` at `colon`. `sure` is false when SASE's readers could end the
// value somewhere else.
function agentRecipeColonValue(text, colon) {
  const start = colon + 1;
  if (text[start] === "`") {
    const close = text.indexOf("`", start + 1);
    return close < 0 ? null : { end: close + 1, sure: true };
  }
  if (text.startsWith("%{", start)) {
    const close = agentRecipeClose(text, start + 1, "`");
    return close < 0 ? null : { end: close + 1, sure: false };
  }
  const value = agentRecipeMatchAt(/\S*/y, text, start)[0];
  return {
    end: start + value.length,
    sure: value !== "" && !/^:|["'`(){}[\]]|[.,;!?]$/.test(value),
  };
}

// One `#macro` or `%directive` with its arguments. `end` stops before any
// `::` framing, because the text behind it belongs to the person. Returns
// null when the arguments never close.
function agentRecipeToken(text, start, [marker, sigil, rawName]) {
  const directive = sigil === "%";
  const nameEnd = start + marker.length;
  let end = nameEnd;
  let sure = true;
  if (!directive && /^(?:!!|\?\?)/.test(text.slice(end, end + 2))) end += 2;
  if (text[end] === "+") {
    end += 1;
  } else {
    if (text[end] === "(") {
      const close = agentRecipeArgsClose(text, end);
      if (close < 0) return null;
      end = close + 1;
    }
    if (text[end] === ":" && !agentRecipeMatchAt(AGENT_RECIPE_FRAMING_RE, text, end)) {
      const value = agentRecipeColonValue(text, end);
      if (!value) return null;
      ({ end, sure } = value);
    }
  }
  const framed = text[end - 1] !== "+" && Boolean(agentRecipeMatchAt(AGENT_RECIPE_FRAMING_RE, text, end));
  const name = rawName.replace(/__/g, "/");
  return {
    kind: directive ? "directive" : name === "gh" || name === "git" ? "project" : "macro",
    name,
    start,
    nameEnd,
    end,
    framed,
    sure: sure && (start === 0 || /\s/.test(text[start - 1])) &&
      (framed || end === text.length || /\s/.test(text[end])),
  };
}

// A whole-line construct at `start`: a code block or a disabled region.
function agentRecipeLineBlock(text, start) {
  const fence = agentRecipeMatchAt(AGENT_RECIPE_FENCE_RE, text, start);
  if (fence) {
    const run = fence[1];
    const closer = new RegExp(`\\n[ \\t>]*${run[0]}{${run.length},}[ \\t]*(?=\\r?\\n|$)`, "g");
    const close = agentRecipeMatchAt(closer, text, start + fence[0].length);
    return close
      ? { kind: "fence", start, end: close.index + close[0].length }
      : { broken: "A code block never closes" };
  }
  const disabled = agentRecipeMatchAt(AGENT_RECIPE_DISABLED_RE, text, start);
  if (!disabled) return null;
  const close = agentRecipeMatchAt(AGENT_RECIPE_ENABLED_RE, text, start + disabled[0].length);
  return close
    ? { kind: "disabled", start, end: close.index + close[0].length }
    : { broken: "A disabled region never closes" };
}

// `%{a | b}`, `%(a, b)` and `%alt(a, b)` fan out into several prompts.
function agentRecipeAlternation(text, start) {
  const opener = agentRecipeMatchAt(/%(?:alt)?([({])/y, text, start);
  if (!opener || opener[0] === "%alt{") return null;
  if (opener[1] === "(" && start > 0 && !/[\s([{"':]/.test(text[start - 1])) return null;
  // SASE's analyzer reads `%{#` as an open Jinja comment and stops there.
  if (text.startsWith("%{#", start)) return { broken: "%{# hides the text after it" };
  const close = agentRecipeClose(text, start + opener[0].length - 1, "`");
  return close < 0
    ? { broken: `${opener[0]} never closes` }
    : { kind: "alternation", start, end: close + 1 };
}

function agentRecipeJinja(text, start) {
  const closer = { "{{": "}}", "{%": "%}", "{#": "#}" }[text.slice(start, start + 2)];
  // `{%{` and `{%(` open an alternation, which SASE fans out before Jinja.
  if (!closer || (closer === "%}" && /^(?:[({]|alt\()/.test(text.slice(start + 2)))) return null;
  const close = text.indexOf(closer, start + 2);
  return close < 0
    ? { broken: `${text.slice(start, start + 2)} never closes` }
    : { kind: closer === "%}" ? "statement" : "jinja", start, end: close + 2 };
}

// A code span closes on its own line with a run of the same length.
function agentRecipeCodeSpan(text, start) {
  const run = agentRecipeMatchAt(/`+/y, text, start)[0];
  const eol = text.indexOf("\n", start);
  const line = text.slice(start + run.length, eol < 0 ? text.length : eol);
  for (const next of line.matchAll(/`+/g)) {
    if (next[0].length === run.length) {
      // In "a ` b %m:`opus`" the second backtick opens a value instead.
      if (/\s[#%][\w/]+:$/.test(line.slice(0, next.index))) break;
      return { kind: "code", start, end: start + run.length + next.index + run.length };
    }
  }
  return { kind: "stray", start, end: start + run.length };
}

// Returns `{ text, tokens, opaque, broken, segmented }`. `tokens` are the live
// macros, directives and project overrides in source order. `opaque` spans
// hide their contents. `broken` names syntax that never closes, after which
// nothing can be placed. `segmented` marks `---`, which splits prompts.
function scanAgentRecipe(value) {
  const text = String(value == null ? "" : value);
  const tokens = [];
  const opaque = [];
  let broken = "";
  let segmented = false;
  let i = 0;
  while (i < text.length && !broken) {
    const ch = text[i];
    let span = null;
    if (i === 0 || text[i - 1] === "\n") {
      if (agentRecipeMatchAt(AGENT_RECIPE_SEPARATOR_RE, text, i)) segmented = true;
      span = agentRecipeLineBlock(text, i);
    }
    if (!span && ch === "`") span = agentRecipeCodeSpan(text, i);
    if (!span && ch === "{") span = agentRecipeJinja(text, i);
    if (!span && ch === "%") span = agentRecipeAlternation(text, i);
    if (span) {
      if (span.broken) {
        broken = span.broken;
      } else {
        opaque.push(span);
        i = span.end;
      }
      continue;
    }
    const before = i ? text[i - 1] : " ";
    if (ch === "#" || ch === "%") {
      const boundary = ch === "#" ? /[\s([{"']|[^\x00-\x7F]/ : /[\s([{"']/;
      const marker = boundary.test(before) && agentRecipeMatchAt(AGENT_RECIPE_TOKEN_RE, text, i);
      if (marker) {
        const token = agentRecipeToken(text, i, marker);
        if (token) {
          tokens.push(token);
          i = token.end;
        } else {
          broken = `${marker[0]} never closes`;
        }
        continue;
      }
    } else if (ch === "+" && /[\s{|]/.test(before)) {
      const project = agentRecipeMatchAt(AGENT_RECIPE_PROJECT_RE, text, i);
      if (project) {
        const end = i + project[0].length;
        tokens.push({
          kind: "project", name: project[1], start: i, nameEnd: end, end, framed: false,
          sure: /\s/.test(before) && (end === text.length || /\s/.test(text[end])),
        });
        i = end;
        continue;
      }
    }
    i += 1;
  }

  // A stray backtick, or Jinja statements on both sides, can change what a
  // token means.
  const statements = opaque.filter((span) => span.kind === "statement");
  const strays = opaque.filter((span) => span.kind === "stray");
  for (const token of tokens) {
    const conditional = statements.length > 1 && token.start > statements[0].start &&
      token.start < statements[statements.length - 1].start;
    const stray = strays.some((span) =>
      !text.slice(Math.min(span.start, token.start), Math.max(span.start, token.start)).includes("\n"));
    if (conditional || stray) token.sure = false;
  }
  return { text, tokens, opaque, broken, segmented };
}

// Leading `+project` overrides pick where the recipe runs, so nothing may go
// in front of them. Returns the end of the last one, or 0.
function agentRecipeLeadingProjectEnd({ text, tokens }) {
  let end = 0;
  for (const token of tokens) {
    if (token.kind !== "project" || !token.sure || text.slice(end, token.start).trim()) break;
    end = token.end;
  }
  return end;
}
