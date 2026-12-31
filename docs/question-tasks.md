---
title: "Question tasks"
description: "How the Obsidian plugins draw a task's answer, file it or close without a record, and keep a question's type in every Pomodoro gesture."
---

A [question task](https://bobs-org.github.io/questions/) holds one answer. In
Obsidian you can see which questions are ready to close, and naming a Pomodoro
never turns a question into something else.

A task is a question when its type is the one named by `questions.type` in Bob's
config. Without a `questions:` block no task is a question. The `ANSWERED` pill
never shows, and every gesture retypes as it does for other tasks.

## What you see

| Where | Mark |
| --- | --- |
| The answer, `🅰️ **ANSWER:** …` directly under a task | A letter **A** in place of the bullet and the emoji |
| The answer of a done or cancelled task | The same A, faded |
| `❓ no record` at the end of an answer, when you [closed it without a record](https://bobs-org.github.io/questions/#declining) | The words in muted text |
| The end of an open question's title, once it has an answer | A small green `ANSWERED` pill |

Any task can hold an answer, so the A doesn't depend on the type. The pill does:
it marks questions only.

In Live Preview, put the cursor on the answer to see its source. The A and the
pill are drawings. They change nothing in the note.

Hover over the pill to read the answer. There is no pill when:

- the answer is empty or holds only its date, with or without `❓ no record`
- the task holds two answers, which you have to reduce to one first
- the task is done or cancelled

With forced colors, such as Windows High Contrast, these marks use the system
text color and the pill gets an outline.

**Toggle task anatomy marks** hides the A, the pill, and the muting together with the marks for
[logs and links](https://bobs-org.github.io/task-anatomy/).

## A question keeps its type {#type}

Naming a Pomodoro usually retypes the tasks under it. A question keeps its type,
and the Pomodoro's name grows to hold it. Before you press Enter, the picker's
footer shows the result, such as `→ BUILD + QUESTION · keeps QUESTION`.

| Gesture | What happens to a question |
| --- | --- |
| [Link a task](block-id-prompt.md) to a Pomodoro with Enter or `Alt+Enter` | The name grows |
| Link a task to a new Pomodoro | The new Pomodoro is named `BUILD + QUESTION` |
| [Move bullets](bob-navigation-hotkeys.md) to an open or new Pomodoro, or split one off | The name grows |
| Rename a Pomodoro | The new name grows. If that gives the old name back, nothing is written and a notice says why |
| Retarget a [successor offer](task-status-cycler.md) with `Alt+Enter` | The name grows |
| Move the task to another note, from the inbox for example | A type that came from the note's default is written on the task as `[type:: QUESTION]` |

`Alt+Enter` and `Tab` offer no other type for a question. Ordinary tasks in the same
gesture still take the name you chose, without the part a question added.

A MEET entry's name never grows. A question under MEET keeps both: the entry stays
MEET and the task stays a question. The footer and the notice say
`stays QUESTION under MEET`, and the entry gets no mismatch mark.

To make a question an ordinary task, change its type on the
[Task Card](task-card.md) or in the text.

## Closing a question {#closing}

A question becomes Done only once it is settled: its answer is filed, or you chose to
[keep no record](#no-record). That is Bob's
[close rule](https://bobs-org.github.io/questions/#closing), and it holds for every
gesture here. Closing one question shows its cards in this order:

1. The [Mail Close Card](bob-navigation-hotkeys.md), if the question is a Gmail Task.
2. The [Answer Card](#answer-card).
3. The Took card, if the close asks how long the task took.

Then Bob writes the record, Obsidian adds its link to the task in the open editor, and the
task becomes Done. Successors are offered last, as for any task. `Esc` on the Answer Card
or the Took card leaves every file as it was.

| Gesture | What happens |
| --- | --- |
| `Ctrl+Enter` on a question, its Task Link, or its embed | The card opens |
| Cycling a question to Done, or clicking its checkbox | The card opens |
| Marking an offered question Done on the successor card | The card opens |
| **Accept & close** on the [Agent Card](agent-chips.md) | The card opens. Bob accepts the run once the question is settled |
| Closing several tasks at once: a counted cycle, a Pomodoro, or several offers | Nothing closes while one of them is an unsettled question. A notice names it |
| Adding a relation that completes a question | Nothing is written until the question is settled |
| Cancelling a question | No card. A cancelled question needs no record |
| Cycling a cancelled question back to Done | Refused until you reopen it, because Bob files no answer for a cancelled question |

A group whose questions are all settled closes without the card. A settled question that you
close alone still opens it, so you can correct the record or change your mind.

### Closing without a record {#no-record}

Some answers aren't worth a note. `Ctrl+D` on the Answer Card closes the question without a
record. Bob writes nothing. The answer gets the words `❓ no record`, and the task becomes
Done. A question without an answer can close this way too, and gets an answer line that says
only when you closed it. You can still
[file the answer later](https://bobs-org.github.io/questions/#declining).

A question that already has a record has no such choice.

### Undo, and closing again {#close-again}

Undo in the question's note takes back the checkbox first, then the link or the
`❓ no record`. The record stays. Close the question again, and Bob finds that record and
updates it instead of writing a second one. The same holds when a task can't close after its
answer was filed.

### When the note changes meanwhile {#note-changed}

You can go on typing while Bob files. If you edit another part of the note, the question
still closes. It stays open, with a notice that says why, when:

- its answer changed. The card shows the new one and asks again.
- the task was closed, moved, or rewritten in the meantime
- the note is open in two panes that show different text. Close one of them first

The record needs a block ID to link back to. A question without one gets it after the last
card, just before Bob files.

Two cases need care:

- Clicking a checkbox in Tasks or Dataview results is not covered. The question becomes
  Done without a filed answer, and `bob questions check` lists it.
- If Bob Ledger Tools is missing or too old, a question stays open and a notice says why.
  Other tasks close as usual.

## The Answer Card {#answer-card}

The Answer Card shows a question's answer and its
[root](https://bobs-org.github.io/questions/#root), the area or project it belongs to, and
files both with one Enter. The question then has a
[record](https://bobs-org.github.io/questions/), linked from the task. The answer shows at
once, and the root follows when Bob has replied. Until you confirm, nothing in the vault
changes.

Other plugins open it through
[`api.answers`](../../develop/plugins/plugin-apis.md#answer-card-v4).

| On the card | When it shows |
| --- | --- |
| The answer, with who wrote it and when | Always. An answer you change is marked `edited by you` |
| The answer's detail lines | When the task has some, or you add one. They go into the record's notes |
| **Root**, with `from the task` or `from the record` beside it when Bob chose it | Always |
| Why the task has no root to use | Under an empty **Root**, until you pick one |
| **Title** | When another note already has the record's filename |
| The answers on the task and on the record | When the two differ. Pick one, or edit the box: the box holds the one that stays |

### Keys {#answer-card-keys}

| Key | Action |
| --- | --- |
| `Enter` | Go to the next empty field, or file when nothing is missing |
| `Ctrl+D` | [Close without a record](#no-record). Not there when the question has one |
| `Shift+Enter` | Add a detail line |
| `Backspace` in an empty detail line | Remove the line |
| `Tab`, `Shift+Tab` | Move between fields |
| `Up`, `Down`, `Ctrl+P`, `Ctrl+N` in Root | Move through the roots |
| `[[` in the answer or a detail | Complete a link |
| `Esc`, `Ctrl+[` | Close an open list first, then the card. The task stays open |
| `q` outside a text field | The same as `Esc` |

An answered question opens with nothing left to fill in, so you read it and press
`Enter`. The keypress that opened the card never files it, and neither does a held key.
An `Enter` or `Ctrl+D` before Bob has replied waits for the reply. It does nothing if that holds
an answer the card had not shown, or if something is missing.

### The root {#answer-card-root}

Bob takes the root from the task, or from the record when the answer was filed before. To
file under another one, type part of a title, a note's name, or an area's name, and take a
row with `Enter` or `Tab`. The list holds every open area and root project, each project
after its area. Case, emoji, and punctuation don't matter.

A question in an inbox has no root to use. The card opens with **Root** empty, says why,
and waits there once the question has an answer. It never creates a root: for a new one,
make the area or project note first.

### When something goes wrong {#answer-card-errors}

- **You close the card.** What you typed is back when you open the card for that
  question again. Restarting Obsidian clears it.
- **Bob refuses.** The card shows the reason, keeps your text, and moves to the field
  that needs a change. It comes back even when Bob refuses after the Took card.
- **The answer on the task changed** while the card was open. The card loads the new
  answer and asks you to read it again.
- **The question's root changed** while the card was open, because the task or its project
  moved. The card shows the new root and asks you to check it.
- **Bob is too old** to file answers or to leave the note to Obsidian, or files them by
  topic. The card says to update Bob, and the task stays open.
- **The question album still has topics.** Bob says so on the card, and files nothing until
  the album has a `root` field.

## On mobile

Obsidian on a phone or tablet can't read Bob's config. The A still shows, but there is
no `ANSWERED` pill and gestures treat a question as any other task.

There is no `bob` to file with either. A question whose type is named `QUESTION` closes
without the card, and a notice says that its answer is not filed. On the desktop,
`bob questions check` lists it.

## Related

- [Question tasks](https://bobs-org.github.io/questions/) — the contract.
- [The answer](https://bobs-org.github.io/task-anatomy/#answer) — how an answer is
  written.
- [Task types](https://bobs-org.github.io/task-types/) — how Bob picks a task's type.
