---
title: "Agent plan reader"
description: "Read an agent's plan, change its decisions, and approve, reject, or send feedback, all in its Agent Card."
---

When an agent asks you to approve a plan, its [Agent Card](agent-chips.md#agent-card)
shows a row with the plan's file name, how many decisions it has, and its size. Choose
**Read plan** (`p`), and the window widens into a reader. This needs
[answers through the gateway](agent-chips.md#agent-card-gateway), which are off by
default.


- On the left is the plan: its title and goal, the phases of an epic, then the text.
  Its raw properties are folded at the end.
- On the right are its decisions, the answer buttons, the feedback box, and an
  outline. The buttons stay in view while the decisions and the outline scroll.
  Below 900 pixels wide, all of this moves under the plan.

## Decide {#decide}

Each decision starts at the plan's default. Pick another choice, and the passages
that depend on it change from "not selected" to "selected". The approve button counts
your changes, such as **Tale · 1 of 2 decisions changed**, and an answer sends a value
for every decision. Your choices and your place in the text stay when you go back to
the card, until you close it.

Because the card itself does not show decisions, you approve a plan that has any only
in the reader. The card still offers **Reject**, and **Send Feedback** opens the reader
at the feedback box. A plan without decisions can be approved from either. After
you answer, one notice confirms it and the window closes.

## Keys {#keys}

| Key | In the reader |
| --- | --- |
| `j` / `k` | Scroll down or up |
| `Space` / `Shift+Space` | Scroll a screen down or up |
| `y` | Copy the Markdown |
| `p` | Back to the card |
| `Esc`, `q`, or Ctrl+[ | Leave one layer: the feedback box, then the reader, then the card |

In the feedback box, letters are just typed, and Ctrl+Enter (Cmd+Enter on a Mac)
sends the feedback. **Accept & close**, **Request changes**,
and **Drop** are off while you read, and no key approves a plan.

## When something is wrong {#problems}

Some plans cannot be answered here as usual:

| What happened | What you see |
| --- | --- |
| The plan did not download | "Couldn't load the plan" and **Retry**. A plan with decisions cannot be approved until it loads. |
| The plan changed while you read it | "This plan changed" and **Reload**. The new version keeps your feedback, and its decisions start at their defaults. |
| The decisions cannot be read, or their count differs from the gate's own note | The plan, **Reject**, and **Send Feedback**. Approve it in SASE. |
| The plan is larger than 1 MiB, or the gate has no file | "Read this plan in SASE". A plan with decisions must be approved there too. |

## Other gates and privacy {#other-gates}

Any other kind of gate with exactly one Markdown file gets the same row and reader,
with **Read file** and no decisions.

The text is shown as plain formatting: links, embeds, queries, and HTML in it never
run. It is downloaded after the gate and kept in memory only, never in a note, a
setting, or a log.

For why reading happens in the card's own window, see the
[plan review study](https://github.com/bugyi-life/dev--research/blob/main/202612/obsidian_plan_review/obsidian_plan_review.md).

## Related

- [Agent Card](agent-chips.md#agent-card) — what the card shows, and its other actions.
- [Gateway answers](agent-chips.md#agent-card-gateway) — turning answers on, pairing, and
  every error message.
