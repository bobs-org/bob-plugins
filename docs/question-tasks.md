---
title: "Question tasks"
description: "How the Obsidian plugins draw a task's answer, show which questions are ready to close, and keep a question's type in every Pomodoro gesture."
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
| The end of an open question's title, once it has an answer | A small green `ANSWERED` pill |

Any task can hold an answer, so the A doesn't depend on the type. The pill does:
it marks questions only.

In Live Preview, put the cursor on the answer to see its source. The A and the
pill are drawings. They change nothing in the note.

Hover over the pill to read the answer. There is no pill when:

- the answer is empty or holds only its date
- the task holds two answers, which you have to reduce to one first
- the task is done or cancelled

With forced colors, such as Windows High Contrast, both marks use the system
text color and the pill gets an outline.

**Toggle task anatomy marks** hides the A and the pill together with the marks for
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

## On mobile

Obsidian on a phone or tablet can't read Bob's config. The A still shows, but there is
no `ANSWERED` pill and gestures treat a question as any other task.

## Related

- [Question tasks](https://bobs-org.github.io/questions/) — the contract.
- [The answer](https://bobs-org.github.io/task-anatomy/#answer) — how an answer is
  written.
- [Task types](https://bobs-org.github.io/task-types/) — how Bob picks a task's type.
