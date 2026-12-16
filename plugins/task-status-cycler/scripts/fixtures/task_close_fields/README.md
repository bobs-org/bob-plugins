# Task close-field vectors

`vectors.json` pins the bytes of the plugins' one close-field writer and
remover, the `task-close-fields-twin.js` fragment that the cycler owns and
bob-navigation-hotkeys copies byte for byte. The expected values were recorded
from the pre-twin code paths, so routing a caller through the twin changes no
output:

- `set_reappend` — the cycler's `addOrReplaceCompletionField` (then
  `removeCancelledField`) for `x`, and `addOrReplaceCancelledField` for `-`.
- `set_upsert` — nav's `upsertBulletProperty(line, "cancelled", date)`.
- `clear` — `removeCompletionField` then `removeCancelledField` (`x-`), or
  `removeCancelledField` alone (`-`).
- `dispatcher` — the cycler's `rewriteTaskLineForLocalFallback` for each next
  status symbol.
- `cancel_batch` — nav's `planTaskCancelBatch` on a one-line note with no
  reason; absent where the batch skips the line.

A Done close strips `[cancelled::]`; a Cancelled close strips
`[completion::]` (bob-cli-yl). An unclosed `[key::` is authored text: the
scanner never reads into the next `[` or off the line, and the new close
field is written as if that prefix were absent (bob-cli-yk). Edit the twin
and this file together, never one alone.

The `[closed_at::]` minute companion (task birth and close minutes,
bob-cli-y6) has its own JS-only cases; every `cases` entry above has no
companion and keeps its bytes:

- `minute_cases` — `taskCloseSet(line, status, date, minute, {placement,
  placeInstant})` with the bob-ledger-tools resolver's placer injected
  (`set`), and the same call with a null minute and no placer
  (`date_only`). A witnessed minute lands in canonical order only on a
  closed, non-recurring `#task` line whose close date is the minute's day;
  every other case (another day, a malformed minute, any `repeat`
  spelling, an open or untagged line) equals `date_only`. Every set and
  every re-close first strips any stale `closed_at`.
- `minute_clears` — `taskCloseClear` strips every `closed_at` along with
  the close dates (`x-`), and also when it clears only `cancelled` (`-`),
  because the line it leaves is open.

`minute` is the shared witnessed minute (`date` at `19:42`, the `stamp`).

bob-cli copies this file byte for byte to
`tests/fixtures/task_close_fields/vectors.json`. Rust `set_close(Done)` is
`set_reappend.x`; `set_close(Cancelled)` is `set_upsert["-"]` on lines that
already carry `[completion::`. JS Cancelled upsert trims end-of-line
trailing whitespace and collapses a wide gap before `^id`; Rust keeps
both. `clear["-"]` always tidies in JS; Rust `clear_close_status(Cancelled)`
leaves trailing whitespace when no cancelled field was present. Those
spacing differences stay family-local.
