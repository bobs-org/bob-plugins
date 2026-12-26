// Where the words are on a list line. Bob writes tags, stamps, properties,
// icon links, agent links and block IDs around what Bryan typed, so `I`, `A`,
// Ctrl+A and Ctrl+E (199i-task-text-keys.js) need the edges of the words. Pure
// and single-line: it reports candidate offsets for any list line, and 199i
// decides which rows use them. Offsets are UTF-16.

const CYCLER_TEXT_HEAD_RE = /^[ \t]*(?:>[ \t]*)*(?:[-+*]|\d+[.)])(?:[ \t]+|$)(?:\[[^\]\n]\](?:[ \t]+|$))?/;
const CYCLER_TEXT_TASK_RE = /^[ \t]*(?:>[ \t]*)*(?:[-+*]|\d+[.)])[ \t]+\[[^\]\n]\][ \t]+(?:.*[ \t])?#task(?=[ \t]|$)/;
// `#4` alone is an issue number, never a tag.
const CYCLER_TEXT_TAG = "#(?!\\d+(?:[ \\t]|$))[\\p{L}\\p{N}_/-]+";
// `[key:: value]` and `(key:: value)`; a bracketed value may hold wikilinks.
const CYCLER_TEXT_FIELD = "\\[[A-Za-z][\\w-]*::(?:\\[\\[[^\\]\\n]*\\]\\]|[^\\[\\]\\n])*\\]|\\([A-Za-z][\\w-]*::(?:\\[\\[[^\\]\\n]*\\]\\]|[^()\\n])*\\)";
const CYCLER_TEXT_ICON = "(?:\\p{Extended_Pictographic}[\\uFE0E\\uFE0F\\u200D\\u{1F3FB}-\\u{1F3FF}]*)+";
// A link whose whole label is an icon. A link with words in it is text.
const CYCLER_TEXT_ICON_LINK = `\\[${CYCLER_TEXT_ICON}\\]\\((?:[^\\s()]|\\([^\\s()]*\\))*(?:[ \\t]+"[^"\\n]*")?\\)|\\[\\[[^\\[\\]|\\n]*\\|${CYCLER_TEXT_ICON}\\]\\]`;
const CYCLER_TEXT_AGENT_LINK = "\\[\\[agents/[^\\[\\]\\n]*\\]\\]";
const CYCLER_TEXT_BLOCK_ID = "\\^[A-Za-z0-9-]+";

function cyclerTextLeadRe(source) {
  return new RegExp(`^(?:${source})(?=[ \\t]|$)`, "u");
}

function cyclerTextTailRe(source) {
  return new RegExp(`(?:^|[ \\t])(?:${source})$`, "u");
}

const CYCLER_TEXT_LEAD_TAG = cyclerTextLeadRe(CYCLER_TEXT_TAG);
const CYCLER_TEXT_LEAD_HIDE = cyclerTextLeadRe("#hide");
const CYCLER_TEXT_LEAD_FIELD = cyclerTextLeadRe(CYCLER_TEXT_FIELD);
const CYCLER_TEXT_LEAD_CLOCK = /^\*\*\d{4}-\d{4}\*\*(?=[ \t]|$)/;
const CYCLER_TEXT_TASK_TAILS = [
  CYCLER_TEXT_BLOCK_ID,
  CYCLER_TEXT_FIELD,
  CYCLER_TEXT_TAG,
  CYCLER_TEXT_ICON_LINK,
  CYCLER_TEXT_AGENT_LINK,
].map(cyclerTextTailRe);
// On a note every tag but `#hide` is a word, and so is an agent link.
const CYCLER_TEXT_ITEM_TAILS = [
  CYCLER_TEXT_BLOCK_ID,
  CYCLER_TEXT_FIELD,
  "#hide",
  CYCLER_TEXT_ICON_LINK,
].map(cyclerTextTailRe);

function cyclerTextIsTaskLine(line) {
  return CYCLER_TEXT_TASK_RE.test(line);
}

// The length of a canonical note stamp at the start of `text`, or 0. The
// probe letter lets a stamp with no note after it yet still count.
function cyclerTextStampLength(text) {
  const probe = `${text}x`;
  return probe.length - stripNoteStamp(probe).length;
}

function cyclerTextSkipBlank(line, at) {
  return at + /^[ \t]*/.exec(line.slice(at))[0].length;
}

// `{ start, end }` of the words on a list line, or null when `line` is not a
// list line. `end` is `line.length` when nothing was skipped at the end, so
// trailing blanks behave as they do in stock Vim.
function cyclerTextSpan(line) {
  const head = CYCLER_TEXT_HEAD_RE.exec(line);
  if (!head) return null;
  const isTask = cyclerTextIsTaskLine(line);
  const leadTag = isTask ? CYCLER_TEXT_LEAD_TAG : CYCLER_TEXT_LEAD_HIDE;
  const tails = isTask ? CYCLER_TEXT_TASK_TAILS : CYCLER_TEXT_ITEM_TAILS;
  // One clock leads an Event Task. A second one is part of its title.
  let clockLeft = isTask && parseEventTaskClockSpan(line) !== null;
  let start = head[0].length;
  let leadEnd = start; // where typing goes when no words are left
  for (;;) {
    const rest = line.slice(start);
    const token = leadTag.exec(rest);
    const stamp = token ? 0 : cyclerTextStampLength(rest);
    const clock = !token && !stamp && clockLeft ? CYCLER_TEXT_LEAD_CLOCK.exec(rest) : null;
    if (clock) clockLeft = false;
    const length = token ? token[0].length : stamp || (clock ? clock[0].length : 0);
    if (!length) break;
    leadEnd = Math.min(line.length, start + length + (stamp ? 0 : 1));
    start = cyclerTextSkipBlank(line, start + length);
  }

  let end = line.trimEnd().length;
  let peeled = false;
  while (end > start) {
    const text = line.slice(start, end);
    let hit = null;
    for (const tail of tails) {
      hit = tail.exec(text);
      if (hit) break;
    }
    if (!hit) break;
    peeled = true;
    end = start + text.slice(0, hit.index).trimEnd().length;
  }
  if (end <= start) return { start: leadEnd, end: peeled ? leadEnd : line.length };

  // Leading properties go last, so a task with no words never loses its own
  // stamps to them. Tags and a note stamp can follow a property.
  for (;;) {
    const rest = line.slice(start, end);
    const token = CYCLER_TEXT_LEAD_FIELD.exec(rest) || leadTag.exec(rest);
    const length = token ? token[0].length : cyclerTextStampLength(rest);
    if (!length) break;
    const next = cyclerTextSkipBlank(line, start + length);
    if (next >= end) break;
    start = next;
  }
  return { start, end: peeled ? end : line.length };
}

// The double-press rule for Ctrl+A (`edge` "start") and Ctrl+E ("end"): from
// either end on that side go to, or stay at, the real edge of the line. From
// anywhere else go to the edge of the words.
function cyclerTextEdge(span, edge, ch, lineLength) {
  const text = edge === "start" ? span.start : span.end;
  const real = edge === "start" ? 0 : lineLength;
  return ch === text || ch === real ? real : text;
}
