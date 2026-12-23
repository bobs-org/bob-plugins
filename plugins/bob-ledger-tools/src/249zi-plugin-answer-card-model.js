// --- Answer Card model ------------------------------------------------------
// What the Answer Card knows without a DOM: how to ask bob for the form of
// one question, how to read the reply, and what to say. `bob questions file
// -d` owns every fact on the card (bob-cli `docs/questions.md`, "The form").

const ANSWER_CARD_LABEL = "bob questions file";
const ANSWER_CARD_NO_DIGEST = "none";
const ANSWER_CARD_UNSUPPORTED =
  "This bob can't file answers yet. Update bob, then close the question again.";

// The argv of one call. `request` is what the card holds; an empty value is
// left out, so bob reports it as missing instead of refusing it. Every value
// is joined to its option, and the locator follows `--`, so typed text can
// never be read as an option.
function answerCardArgs(request, dryRun) {
  const args = ["questions", "file", "--format=json"];
  if (dryRun) args.push("--dry-run");
  const add = (name, value) => {
    if (value) args.push(`--${name}=${value}`);
  };
  add("expect", request.expect);
  add("answer", request.answer);
  for (const detail of request.details || []) add("note", detail);
  add("topic", request.topic);
  add("topic-description", request.topicDescription);
  add("title", request.title);
  args.push("--", request.locator);
  return args;
}

// bob's reply as `{ ok, report }` or `{ ok: false, code, message }`, for
// `bobSpawnJson`. An older bob has no `questions file` and prints clap's
// usage error instead of JSON.
function answerCardDecode(stdout, stderr) {
  let report = null;
  try {
    report = JSON.parse(String(stdout || ""));
  } catch (_error) {
    const text = String(stderr || "");
    return /unrecognized subcommand|unexpected argument/i.test(text)
      ? { ok: false, code: "unsupported", message: ANSWER_CARD_UNSUPPORTED }
      : { ok: false, code: "bad-json", message: "bob gave no readable answer.", detail: statsFirstLine(text) };
  }
  if (!report || report.ok !== true) {
    const error = (report && report.error) || {};
    return {
      ok: false,
      code: String(error.code || "failed"),
      message: answerCardSentence(error.message) || "bob could not read this question.",
    };
  }
  if (!answerCardReportIsWhole(report)) {
    return { ok: false, code: "bad-shape", message: "bob returned a form this card can't read. Update Bob Ledger Tools." };
  }
  return { ok: true, report };
}

function answerCardReportIsWhole(report) {
  const { question, form } = report;
  return Boolean(
    question && typeof question.locator === "string" &&
    form && Array.isArray(form.missing) && Array.isArray(form.topics) &&
    form.record && form.new_topic,
  );
}

// bob's refusals start in lower case and carry no full stop.
function answerCardSentence(message) {
  const text = String(message || "").trim();
  if (!text) return "";
  const sentence = text[0].toUpperCase() + text.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function answerCardDigest(report) {
  const answer = report.question.answer;
  return (answer && answer.digest) || ANSWER_CARD_NO_DIGEST;
}

// The same key bob gives a topic's name: case, emoji and punctuation do not
// make two topics.
function answerCardTopicKey(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function answerCardFindTopic(topics, name) {
  const wanted = answerCardTopicKey(name);
  if (!wanted) return null;
  return topics.find((topic) => answerCardTopicKey(topic.key) === wanted) ||
    topics.find((topic) => answerCardTopicKey(topic.label) === wanted) || null;
}

function answerCardAreaName(area) {
  const link = /^\[\[([^\]|]+)/.exec((area && area.link) || "");
  return link ? link[1] : (area && area.title) || "";
}

// The rows under the topic field for what was typed: matching topics in bob's
// order, name matches before description matches, then the offer to create
// the typed name. A topic of that name leaves nothing to create.
function answerCardTopicRows(form, query) {
  const typed = String(query || "").trim();
  const wanted = answerCardTopicKey(typed);
  const byName = [];
  const byDescription = [];
  for (const topic of form.topics) {
    const row = { kind: "topic", topic };
    if (!wanted || `${answerCardTopicKey(topic.key)} ${answerCardTopicKey(topic.label)}`.includes(wanted)) {
      byName.push(row);
    } else if (answerCardTopicKey(topic.description).includes(wanted)) {
      byDescription.push(row);
    }
  }
  const rows = [...byName, ...byDescription];
  if (!wanted || answerCardFindTopic(form.topics, typed)) return rows;
  const { allowed, area, reason } = form.new_topic;
  rows.push(allowed
    ? { kind: "create", label: typed, area: answerCardAreaName(area) }
    : { kind: "refused", reason: answerCardSentence(`you can't create a topic here: ${reason || "this question can't"}`) });
  return rows;
}

// The row to highlight for what was typed: the topic of exactly that name,
// else the first one. Nothing typed highlights nothing (-1), so a bare Enter
// never picks a topic by accident.
function answerCardTopicPreferred(rows, query) {
  if (!answerCardTopicKey(query)) return -1;
  const exact = answerCardFindTopic(rows.filter((row) => row.kind === "topic").map((row) => row.topic), query);
  return rows.findIndex((row) => row.kind !== "refused" && (!exact || row.topic === exact));
}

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
  topic: "topic",
  topic_description: "description",
  title: "title",
  invalid_answer: "answer",
  invalid_topic: "topic",
  no_new_topic: "topic",
  invalid_title: "title",
  title_taken: "title",
});

const ANSWER_CARD_NEEDS = Object.freeze({
  answer: "Write an answer in one line.",
  topic: "Pick a topic, or type a new one.",
  description: "Say in one sentence what this topic covers.",
  title: "Give the record a title of its own.",
});
