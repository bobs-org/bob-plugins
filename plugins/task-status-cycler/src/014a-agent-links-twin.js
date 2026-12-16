// Shared agent-link stripper (bob-agent-links-twin-v1). Byte-identical copies
// live in block-id-prompt, bob-navigation-hotkeys, bob-ledger-tools, and
// task-status-cycler.
// Port of bob-cli `strip_agent_links_in` (`src/native/agents/links.rs`).
// `bob agents bind` writes `[[agents/<YYYY>/<stem>|🤖 <name>]]` on the bound
// task's line. The link names who works the task, not what the task is, so
// every derived task title drops it. Each non-embed wikilink whose target
// sits under `<folder>/` is removed together with the one space before it.
// Embeds (`![[…]]`), links inside inline code, and other wikilinks stay. The
// result is not trimmed; callers tidy whitespace as they already do.
// `folder` defaults to `agents`, bob-cli's `agents.folder` default. The
// agent-chip fragments in bob-ledger-tools tokenize the raw line instead.

const AGENT_LINK_STRIP_DEFAULT_FOLDER = "agents";

// `text` with every inline code span blanked to spaces (same length), so a
// wikilink written inside backticks is never seen as a link.
function agentLinkStripMaskCode(text) {
  if (text.indexOf("`") === -1) {
    return text;
  }
  let out = "";
  let inCode = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "`") {
      inCode = !inCode;
      out += ch;
    } else {
      out += inCode ? " " : ch;
    }
  }
  return out;
}

// A wikilink's note path: the inner text before any `|` alias and `#`
// heading or block fragment, trimmed.
function agentLinkStripTarget(inner) {
  const pipe = inner.indexOf("|");
  const beforeAlias = pipe === -1 ? inner : inner.slice(0, pipe);
  const hash = beforeAlias.indexOf("#");
  return (hash === -1 ? beforeAlias : beforeAlias.slice(0, hash)).trim();
}

// `text` with every agent link under `folder/` removed, plus the one space
// before each. Never throws: bad input comes back as a string unchanged.
function stripAgentLinks(text, folder) {
  const value = typeof text === "string" ? text : String(text == null ? "" : text);
  try {
    if (value.indexOf("[[") === -1) {
      return value;
    }
    const root =
      typeof folder === "string" && folder !== ""
        ? folder
        : AGENT_LINK_STRIP_DEFAULT_FOLDER;
    const prefix = root.replace(/\/+$/, "") + "/";
    if (value.indexOf(prefix) === -1) {
      return value;
    }
    const masked = agentLinkStripMaskCode(value);
    let out = "";
    let cursor = 0;
    let offset = 0;
    let found = false;
    for (;;) {
      const open = masked.indexOf("[[", offset);
      if (open === -1) {
        break;
      }
      const close = masked.indexOf("]]", open + 2);
      if (close === -1) {
        break;
      }
      const embed = open > 0 && value[open - 1] === "!";
      const target = agentLinkStripTarget(value.slice(open + 2, close));
      if (!embed && target.startsWith(prefix)) {
        let start = open;
        if (start > cursor && value[start - 1] === " ") {
          start -= 1;
        }
        out += value.slice(cursor, start);
        cursor = close + 2;
        found = true;
      }
      offset = close + 2;
    }
    return found ? out + value.slice(cursor) : value;
  } catch (error) {
    return value;
  }
}
