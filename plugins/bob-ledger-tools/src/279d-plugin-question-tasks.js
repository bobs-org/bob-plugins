// --- Question tasks: the one rule for what counts as a question -------------
// Twin of bob-cli `src/native/questions.rs`; the contract is bob-cli
// `docs/questions.md`. A question is a `#task` whose effective type is
// `questions.type` in the shared Bob config. Everything here that treats a
// question specially asks `questionTaskIsOfType`, so two gestures cannot
// disagree about which types are protected. Without a `questions:` block no
// task is a question. Mobile cannot read the config, so it knows none either.

const QUESTION_TASK_RESERVED_KEYS = new Set([
  ...POMODORO_THEME_RESERVED_CLOCK_NAMES,
  ...POMODORO_THEME_RESERVED_AGENT_NAMES,
]);
const QUESTION_TASK_GTD_RE = /(?:^|[\p{White_Space}([{`])#gtd(?=$|[\p{White_Space}\])}`:.,;!?])/u;
// The type key each parsed config names. Snapshots share one frozen object
// per file version, so a config is judged once.
const QUESTION_TASK_CONFIG_KEYS = new WeakMap();

// The normalized `questions.type` of a parsed config, or null. Only `type`
// matters here: a broken `album` never switches the protection off.
function questionTaskTypeKey(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  if (QUESTION_TASK_CONFIG_KEYS.has(parsed)) return QUESTION_TASK_CONFIG_KEYS.get(parsed);
  const block = parsed.questions;
  const raw = block && typeof block === "object" && !Array.isArray(block) ? block.type : null;
  const name = pomodoroThemeCanonicalName(raw);
  const key = name && !name.includes("+") ? pomodoroThemeNormalizeKey(name) : null;
  const type = key && !QUESTION_TASK_RESERVED_KEYS.has(key) ? key : null;
  QUESTION_TASK_CONFIG_KEYS.set(parsed, type);
  return type;
}

// Mobile has neither the config nor bob.
function questionTaskOnMobile() {
  return typeof Platform !== "undefined" && Boolean(Platform) && Platform.isDesktopApp === false;
}

// Whether this kind of line may be a question at all. Recurring tasks, Event
// Tasks, reading tasks, `^prj` lines and `#gtd` checklist rows keep their own
// close rules whatever their type is.
function questionTaskCanBe(path, line) {
  const task = pomodoroThemeStripBlockquotePrefix(String(line || ""));
  if (pomodoroThemeTaskMark(task) === null || !/#task(?![A-Za-z0-9_-])/.test(task)) return false;
  if (/[[(]repeat::|🔁/u.test(task)) return false;
  if (pomodoroThemeCanonicalDailyPath(path) && questionTaskHasEventSpan(task)) return false;
  return (
    !pomodoroThemeIsReadingTask(task) &&
    pomodoroThemeTrailingBlockId(task) !== "prj" &&
    !QUESTION_TASK_GTD_RE.test(task)
  );
}

function questionTaskHasEventSpan(task) {
  const match = /^[ \t]*- \[[^\]]\][ \t]*#task[ \t]+\*\*(\d{4})-(\d{4})\*\*(?=$|[ \t])/u.exec(task);
  return Boolean(match) && match.slice(1).every(
    (time) => Number(time.slice(0, 2)) < 24 && Number(time.slice(2)) < 60,
  );
}

class BobLedgerToolsQuestionTasksMixin {
  // The configured question type's key, or null while the block is absent.
  // A config that cannot be read right now keeps the last answer: half an
  // edit in the file must not expose a question to a retype.
  questionTaskConfiguredKey() {
    if (questionTaskOnMobile()) return null;
    const snapshot = sharedConfigSnapshotSafe({ configPath: planConfigPath() });
    const status = snapshot ? snapshot.status : "unavailable";
    if (status === "ok") {
      this.questionTaskLastKey = questionTaskTypeKey(snapshot.parsed);
    } else if (status === "missing" || status === "unavailable") {
      this.questionTaskLastKey = null;
    }
    return this.questionTaskLastKey || null;
  }

  // Whether `line`, a task in the note at `path` with this effective type, is
  // a question. Done and cancelled tasks count: an answered question is still
  // a question.
  questionTaskIsOfType(path, line, typeKey) {
    try {
      const key = pomodoroThemeNormalizeKey(typeKey);
      return Boolean(key) && questionTaskCanBe(path, line) && key === this.questionTaskConfiguredKey();
    } catch (error) {
      return false;
    }
  }

  // `suggestion` with `question: true` when its task is a question.
  questionTaskTagSuggestion(suggestion, path, line) {
    if (!suggestion || !suggestion.theme) return suggestion;
    const question = this.questionTaskIsOfType(path, line, suggestion.theme.key);
    return question ? { ...suggestion, question: true } : suggestion;
  }
}
