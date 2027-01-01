---
title: "Daily Numbers Band"
description: "Reference for the tinted daily-numbers band on day and period notes: the capacity chip, states, gaps, and keys."
---

When Bob's config lists [daily tallies](https://bobs-org.github.io/stats/#daily-tallies)
(`stats.numbers`, such as commits, plans, or average capacity), one tinted band sits
directly under the six facts on Day and period strips. Bob supplies every value, total,
average, and comparison; the plugin adds nothing up and never writes a note.

| Where | What the band shows |
| --- | --- |
| A finished day | The number, a bar for each of the last seven days with that day darker, and `typical` |
| Today | One line with yesterday's numbers: `YESTERDAY · WED 84 commits 17 plans →`. Click it or press Enter to open that note |
| A week, quarter, year, or all time | The total and one bar per day, week, quarter, or year |
| A future day or period, no configured numbers, or an older Bob | Nothing |

## The capacity chip

A percent tally is an average, so it shows as the capture panel's capacity chip
instead of a plain number. The chip fills from the left by the share in use, and its
color runs from blue (nearly all free) to red (nearly full).

| Where | What it shows |
| --- | --- |
| A finished day | `AVG 66%`, seven bars, and `44 queued · 2h 55m avg wait` |
| Today | `44 queued` and `CAP 66%` at the end of the Yesterday line |
| A week, quarter, year, or all time | The mean of its days, all the agents that queued, and their average wait |
| At or over the limit | A solid chip with the real percent, such as `104%` |
| No value | A dashed chip with `–`, and the reason beside or below it |

Its bars always run from 0 to 100%, so a short bar means a quiet day. The queue line
takes the place of `typical`, which moves to the tooltip. A gap or a date takes the
place of the queue line, which then moves to the tooltip. With an older Bob, which
sends no percent tally, the band looks as it did.

## Gaps

Gaps are always stated, and a blank is never a zero:

| You see | It means |
| --- | --- |
| `–` and `⚠ not collected` | Bob could not collect it |
| `–` and `not collected yet` | That day's nightly run has not happened yet |
| `–` and `not entered` | A number you type by hand is blank |
| `6 of 7 days` | The total or average leaves out a blank day, so there is no comparison |
| `through Wed` | The last day an open period includes |
| `since Sep 28` | Tracking began after the period did |

## Keys and narrow panes

Click a number, or press Enter on it, to open it on the Stats page with that day or
period. Narrow panes fold the band to two columns, and
the Yesterday line wraps before its chip. Numbers Bob was not tracking yet
on a day are left out.
