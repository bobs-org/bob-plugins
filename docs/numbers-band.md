---
title: "Daily Numbers Band"
description: "Reference for the tinted daily-numbers band on day and period notes: states, gaps, and keys."
---

When Bob's config lists [daily numbers](https://bobs-org.github.io/stats/#daily-numbers)
(`stats.numbers`, such as commits or plans), one tinted band sits directly under the
six facts on Day and period strips. Bob supplies every value, total, and comparison;
the plugin adds nothing up and never writes a note.

| Where | What the band shows |
| --- | --- |
| A finished day | The number, a bar for each of the last seven days with that day darker, and `typical` |
| Today | One line with yesterday's numbers: `YESTERDAY · WED 84 commits 17 plans →`. Click it or press Enter to open that note |
| A week, quarter, year, or all time | The total and one bar per day, week, quarter, or year |
| A future day or period, no configured numbers, or an older Bob | Nothing |

Gaps are always stated, and a blank is never a zero:

| You see | It means |
| --- | --- |
| `–` and `⚠ not collected` | Bob could not collect it |
| `–` and `not collected yet` | That day's nightly run has not happened yet |
| `–` and `not entered` | A number you type by hand is blank |
| `6 of 7 days` | The total leaves out a blank day, so there is no comparison |
| `through Wed` | The last day an open period includes |
| `since Sep 28` | Tracking began after the period did |

Click a number, or press Enter on it, to open it on the Stats page with that day or
period. Narrow panes fold the band to two columns. Numbers Bob was not tracking yet
on a day are left out.
