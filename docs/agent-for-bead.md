---
title: "An agent for an existing bead"
description: "How a task's recipe names a bead that already exists, what the Task Card says about it before a launch, and where the Agent Card shows whether that bead closed."
---

An agent that SASE starts for a task always gets a bead of its own. A recipe can also name
a bead that existed before, such as a bug that is already filed:

````text
- [ ] #task Fix the flaky monitor tests ^fix-monitor-flake
	```sase
	#for:sase-lk
	#plan
	```
````

The agent then works on `sase-lk`, and that bead closes together with the agent's own once
the work is done. `#for(sase-lk, keep=true)` leaves it open.

You write `#for` in the note. The Task Card's [Agent stage](task-card.md#agent) has no key
for it, and `e` puts the caret in the recipe. Switching the workflow, an extra, the model
or the machine there keeps `#for` exactly as you wrote it.

## On the Task Card {#task-card}

The launch check names the bead under the destination, and says what becomes of it when
the agent is done:

```text
🔒 SASE · private · large                               ✓ Ready
For sase-lk · Flaky under the full parallel lane · closes when done
```

The line can also end in `stays open`, or in `stays open · research only` for a research
swarm that doesn't plan. A bead that could not be read shows only its ID.

- The sentence comes from `sase bob preview`, word for word. It is about the saved recipe,
  so after you pick another workflow the ending is an estimate, like the size above it.
- A bead that can't take an agent blocks the launch, and the line below says why:
  `sase-lk is already closed · reopen it, or remove #for`.
- A sase-bob that doesn't report the bead shows no line.

## On the Agent Card {#card}

The [Agent Card](agent-chips.md#agent-card) has a **Bead** row for such a run. The bead at
the top of the card is the agent's own.

| Row | Meaning |
| --- | --- |
| `Working on sase-lk` | The run is not over yet |
| `Also closed sase-lk` | This run delivered the bead |
| `sase-lk was closed without this run` | Someone or something else closed the bead |
| `sase-lk stays open` | The run has ended, and that bead is still open |
| `For sase-lk` | The note names the bead but doesn't say what became of it |

If the bead closed without this run, check whether you still want the run's work.
If this run closed the bead and the work doesn't settle it, use **Request changes**
or reopen the bead yourself.

The row is in the same solid box as Host-attested, because the dispatch host writes it from
what SASE says about the bead, not from what the agent says. It reads the sparse
[`for_bead` and `for_bead_state` keys](https://bobs-org.github.io/agents/#for-bead) of the
agent note. The chip on the task doesn't change.
