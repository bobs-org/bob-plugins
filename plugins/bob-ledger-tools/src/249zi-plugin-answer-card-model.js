// --- Answer Card model ------------------------------------------------------
// What the Answer Card knows without a DOM: how to ask bob for the form of
// one question, how to read the reply, and what to say. `bob questions file
// -d` owns every fact on the card (bob-cli `docs/questions.md`, "The form").
//
// The marker below tells `scripts/dev/bob-host-currency` (bob-cli) that a vault
// has the card that files by root: bob-question-root-v1

const ANSWER_CARD_LABEL = "bob questions file";
const ANSWER_CARD_NO_DIGEST = "none";
const ANSWER_CARD_UNSUPPORTED =
  "This bob is too old to file answers. Update bob, then close the question again.";
const ANSWER_CARD_DECLINE_LABEL = "bob questions decline";
const ANSWER_CARD_DECLINE_UNSUPPORTED =
  "This bob is too old to close a question without a record. Update bob, or press Enter to file the answer.";
const ANSWER_CARD_ANSWER_MOVED = "The answer on the task just changed. Read it again.";
// How long typing rests before bob is asked about it.
const ANSWER_CARD_PAUSE_MS = 350;

// The argv of one call. `request` is what the card holds; an empty value is
// left out, so bob reports it as missing instead of refusing it. Every value
// is joined to its option, and the locator follows `--`, so typed text can
// never be read as an option. Obsidian makes the change to the note itself for
// a declined record, so `decline` is only ever a dry run.
function answerCardArgs(request, dryRun, verb = "file") {
  const args = ["questions", verb, "--format=json"];
  if (dryRun) args.push("--dry-run");
  if (request.leaveNote) args.push("--leave-note");
  const add = (name, value) => {
    if (value) args.push(`--${name}=${value}`);
  };
  add("expect", request.expect);
  add("guard", request.guard);
  add("answer", request.answer);
  for (const detail of request.details || []) add("note", detail);
  add("root", request.root);
  add("title", request.title);
  args.push("--", request.locator);
  return args;
}

// bob's reply as `{ ok, report }` or `{ ok: false, code, message }`, for
// `bobSpawnJson`. A bob without the command prints clap's usage error instead
// of JSON.
function answerCardReply(stdout, stderr, unsupported) {
  let report = null;
  try {
    report = JSON.parse(String(stdout || ""));
  } catch (_error) {
    const text = String(stderr || "");
    return /unrecognized subcommand|unexpected argument/i.test(text)
      ? { ok: false, code: "unsupported", message: unsupported }
      : { ok: false, code: "bad-json", message: "bob gave no readable answer.", detail: statsFirstLine(text) };
  }
  if (!report || report.ok !== true) {
    const error = (report && report.error) || {};
    return {
      ok: false,
      code: String(error.code || "failed"),
      message: ANSWER_CARD_REFUSALS[error.code] || answerCardSentence(error.message) || "bob could not read this question.",
    };
  }
  return { ok: true, report };
}

// A bob that still files by topic sends a form without `roots`.
function answerCardDecode(stdout, stderr) {
  const reply = answerCardReply(stdout, stderr, ANSWER_CARD_UNSUPPORTED);
  if (!reply.ok) return reply;
  const { report } = reply;
  if (report.form && !Array.isArray(report.form.roots)) {
    return { ok: false, code: "unsupported", message: ANSWER_CARD_UNSUPPORTED };
  }
  if (!answerCardReportIsWhole(report)) {
    return { ok: false, code: "bad-shape", message: "bob returned a form this card can't read. Update Bob Ledger Tools." };
  }
  return reply;
}

function answerCardDecodeDecline(stdout, stderr) {
  const reply = answerCardReply(stdout, stderr, ANSWER_CARD_DECLINE_UNSUPPORTED);
  if (!reply.ok) return reply;
  const { question, note_edit: edit } = reply.report;
  const whole = question && typeof question.locator === "string" &&
    (edit === null || (edit && typeof edit.path === "string" && Array.isArray(edit.before) && Array.isArray(edit.after)));
  return whole ? reply
    : { ok: false, code: "bad-shape", message: "bob returned a change this card can't read. Update Bob Ledger Tools." };
}

function answerCardReportIsWhole(report) {
  const { question, form } = report;
  return Boolean(
    question && typeof question.locator === "string" &&
    form && Array.isArray(form.missing) && Array.isArray(form.roots) && form.record,
  );
}

// bob's refusals start in lower case and carry no full stop. A note's name at
// the start, like `mac_inbox`, keeps its spelling.
function answerCardSentence(message) {
  const text = String(message || "").trim();
  if (!text) return "";
  const sentence = /^[a-z]+(?![\w./-])/.test(text) ? text[0].toUpperCase() + text.slice(1) : text;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function answerCardDigest(report) {
  const answer = report.question.answer;
  return (answer && answer.digest) || ANSWER_CARD_NO_DIGEST;
}

// An answer as the card shows it, from bob, a form or the note itself. Without
// one the text is empty.
function answerCardShown(answer) {
  const { text = "", details = [], stamp = null, signer = null, source = "task" } = answer || {};
  return { text: text || "", details: details || [], stamp, signer, source };
}

// Whether two answers read the same. Who wrote them doesn't matter.
function answerCardSame(one, other) {
  const words = ({ text, details }) => JSON.stringify([text.trim(), details.map((row) => [row.depth, row.text])]);
  return words(one) === words(other);
}

// Case, accents and punctuation never tell two roots apart.
function answerCardRootKey(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// `areas/dev.md` is `dev`, the name `- root:: dev` uses in a capture.
function answerCardRootNote(root) {
  return String(root.note || "").split("/").pop().replace(/\.md$/, "");
}

// What the field can hold, in bob's root order. The form's own root comes
// first when bob doesn't offer it, as for a closed project, so it can be
// picked again.
function answerCardRoots(form) {
  const { root, roots } = form;
  return !root || roots.some(({ link }) => link === root.link) ? roots : [root, ...roots];
}

// The root that `name` names, by its note or its title. A title that two roots
// share names neither.
function answerCardFindRoot(roots, name) {
  const wanted = answerCardRootKey(name);
  if (!wanted) return null;
  const byNote = roots.filter((root) => answerCardRootKey(answerCardRootNote(root)) === wanted);
  const found = byNote.length ? byNote : roots.filter((root) => answerCardRootKey(root.title) === wanted);
  return found.length === 1 ? found[0] : null;
}

// The rows under the field for what was typed: roots of that name, then the
// other projects of an area of that name.
function answerCardRootRows(form, query) {
  const wanted = answerCardRootKey(query);
  const has = (...names) => names.some((name) => answerCardRootKey(name).includes(wanted));
  const roots = answerCardRoots(form);
  const named = roots.filter((root) => has(root.title, answerCardRootNote(root)));
  return [...named, ...roots.filter((root) => !named.includes(root) && has(root.area))];
}

// The row to highlight for what was typed: the root of exactly that name,
// else the first one. Nothing typed highlights nothing (-1), so a bare Enter
// never picks a root by accident.
function answerCardRootPreferred(rows, query) {
  if (!answerCardRootKey(query)) return -1;
  return Math.max(rows.indexOf(answerCardFindRoot(rows, query)), rows.length ? 0 : -1);
}

// What tells a root from its neighbours: the area above a project, and the
// note's name where the title doesn't give it away.
function answerCardRootAside(root) {
  const note = answerCardRootNote(root);
  return [
    root.kind === "project" && root.area,
    answerCardRootKey(note) !== answerCardRootKey(root.title) && note,
  ].filter(Boolean).join(" · ");
}

const ANSWER_CARD_ROOT_SOURCES = Object.freeze({ task: "from the task", record: "from the record" });

// Who wrote the answer on show, and when: the time alone for today.
function answerCardAuthor(answer, today) {
  if (!answer || !answer.text) return { text: "", label: "" };
  if (answer.source === "record") return { text: "from the record", label: "This text comes from the record" };
  const who = answer.signer ? `🤖 ${answer.signer}` : "you";
  const [day, time] = String(answer.stamp || "").split(" ");
  const when = day === today && time ? time : answer.stamp || "";
  return {
    text: when ? `${who} · ${when}` : who,
    label: `Answered by ${answer.signer || "you"}${answer.stamp ? ` at ${answer.stamp}` : ""}`,
  };
}

function answerCardDetailsLine(count) {
  if (!count) return "";
  return count === 1 ? "+ 1 detail goes into the record's notes" : `+ ${count} details go into the record's notes`;
}

// Which field a missing part or a refusal belongs to.
const ANSWER_CARD_FIELD_OF = Object.freeze({
  answer: "answer",
  root: "root",
  title: "title",
  invalid_answer: "answer",
  record_root_inbox_forbidden: "root",
  record_root_invalid: "root",
  record_root_missing: "root",
  record_root_not_root: "root",
  invalid_title: "title",
  title_taken: "title",
});

// Refusals that bob words for a command line.
const ANSWER_CARD_REFUSALS = Object.freeze({
  form_changed: "The question's root or its record just changed. Check it again.",
});

const ANSWER_CARD_NEEDS = Object.freeze({
  answer: "Write an answer in one line.",
  root: "Pick the area or project this question belongs to.",
  title: "Give the record a title of its own.",
});
