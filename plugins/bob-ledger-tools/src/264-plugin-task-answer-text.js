// --- What an answer bullet says ---------------------------------------------
// Pure reader twin of bob-cli `src/native/task_answer/content.rs`: the lead,
// text, details and end of the one answer directly under a task. It shows an
// answer before bob replies. bob stays the judge of it: the Answer Card
// compares what it showed with what bob read.

const TASK_ANSWER_NO_RECORD = "❓ no record";
const TASK_ANSWER_NO_RECORD_CLASS = "bob-answer-no-record";
const TASK_ANSWER_NO_RECORD_RE = /\s*·\s*❓ no record$/u;
const TASK_ANSWER_RECORD_RE = /^\[\[\s*[^\s|][^|]*\|\s*❓ record\s*\]\]$/u;

// The words before a record link and the no-record mark. A bullet edited by
// hand can have both, in any order.
function taskAnswerSplitEnd(source) {
  let text = source.trim();
  let linked = false;
  let declined = false;
  for (;;) {
    const open = linked ? -1 : text.lastIndexOf("[[");
    if (!declined && TASK_ANSWER_NO_RECORD_RE.test(text)) {
      text = text.replace(TASK_ANSWER_NO_RECORD_RE, "");
      declined = true;
    } else if (open >= 0 && text[open - 1] !== "!" && TASK_ANSWER_RECORD_RE.test(text.slice(open))) {
      text = text.slice(0, open).trimEnd().replace(/\s*·$/u, "");
      linked = true;
    } else {
      return { text, declined };
    }
  }
}

// A lead without text is still a lead, with or without its dash.
function taskAnswerSplitLead(text) {
  const lead = classifyCanonicalNoteLead(text);
  if (lead) return { stamp: text.slice(1, 17), signer: lead.signer, text: stripNoteStamp(text).trim() };
  const bare = classifyCanonicalNoteLead(`${text.replace(/ —$/u, "")}${NOTE_STAMP_EM_DASH_LEAD}x`);
  return bare ? { stamp: text.slice(1, 17), signer: bare.signer, text: "" } : { stamp: null, signer: null, text };
}

// One answer row as `{ text, stamp, signer, declined }`, or null for any other.
function taskAnswerReadRow(line) {
  const range = taskAnatomyAnswerRange(line);
  if (!range) return null;
  const { text, declined } = taskAnswerSplitEnd(line.slice(range.to));
  return { ...taskAnswerSplitLead(text), declined };
}

// The range of the no-record mark's words in an answer row, or null.
function taskAnswerNoRecordRange(line) {
  const text = String(line == null ? "" : line).trimEnd();
  if (!text.endsWith(TASK_ANSWER_NO_RECORD) || !taskAnswerReadRow(text)?.declined) return null;
  return { from: text.length - TASK_ANSWER_NO_RECORD.length, to: text.length };
}

// The rows beneath the answer at `head`, as `{ depth, text }`. Code and lines
// that continue a row belong to the row above them. A nested task doesn't.
function taskAnswerDetails({ texts, markdown }, head) {
  const { parents, tasks, fences, fenced } = markdown;
  const outdent = (line, width) => line.slice(Math.min(width, /^[ \t]*/.exec(line)[0].length)).trimEnd();
  const width = (line) => /^[ \t]*/.exec(line)[0].length;
  const depths = new Map([[head, 0]]);
  const nested = new Set();
  const details = [];
  for (let at = head + 1; at < texts.length; at += 1) {
    const line = texts[at];
    const fence = fenced.has(at) ? fences.find(({ openIndex, endIndex }) => openIndex < at && at < endIndex) : null;
    const owner = fence ? fence.openIndex : parents[at];
    if (owner === null) {
      if (line.trim()) break;
      continue;
    }
    if (nested.has(owner) || (tasks.has(at) && depths.has(owner))) {
      nested.add(at);
      continue;
    }
    if (!depths.has(owner)) break;
    const item = taskReqListItem(line);
    const continues = fence || (!item && !fenced.has(at) && owner !== head);
    if (continues && details.length) {
      details[details.length - 1].text += `\n${outdent(line, width(texts[owner]))}`;
      continue;
    }
    depths.set(at, depths.get(owner) + 1);
    details.push({ depth: depths.get(at), text: (item ? item.body : line).trim() });
  }
  return details;
}

// The answer of the task on `line` (from 1) of a note, as `{ text, details,
// stamp, signer }`; without one the text is empty. Null when there are two
// answers, or no task.
function taskAnswerRead(source, line) {
  const note = taskAnatomyNoteModel(source);
  if (!note.markdown.tasks.has(line - 1)) return null;
  const heads = note.rows.filter((row) => row.role === "answer" && row.owner === line);
  if (heads.length > 1) return null;
  if (!heads.length) return { text: "", details: [], stamp: null, signer: null };
  const [{ lineIndex }] = heads;
  const { text, stamp, signer } = taskAnswerReadRow(note.texts[lineIndex]);
  return { text, details: taskAnswerDetails(note, lineIndex), stamp, signer };
}

// Reading view: wraps the mark at the end of a row's own words, so CSS can
// mute it.
function taskAnswerWrapNoRecord(li) {
  const host = [...li.childNodes].find((node) => /^P$/i.test(node.tagName || "")) || li;
  const own = [...host.childNodes].filter((node) => !/^(?:UL|OL)$/i.test(node.tagName || ""));
  const node = own.reverse().find(({ nodeType, nodeValue }) => nodeType !== 3 || nodeValue.trim());
  const text = node && node.nodeType === 3 ? node.nodeValue.trimEnd() : "";
  if (!TASK_ANSWER_NO_RECORD_RE.test(text)) return;
  const mark = node.splitText(text.length - TASK_ANSWER_NO_RECORD.length);
  mark.splitText(TASK_ANSWER_NO_RECORD.length);
  const span = li.ownerDocument.createElement("span");
  span.setAttribute("class", TASK_ANSWER_NO_RECORD_CLASS);
  mark.parentNode.insertBefore(span, mark);
  span.appendChild(mark);
}
