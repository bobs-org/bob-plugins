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

Quirks are pinned on purpose: an unclosed `[cancelled:: …` swallows the
`completion` that a Done close appends, and a Cancelled close keeps any
`completion`. Fixing either is a behavior change: edit the twin and this file
together, never one alone. `closed_at` vectors join when the plugin close
writers land (task birth and close minutes, bob-cli-y6).
