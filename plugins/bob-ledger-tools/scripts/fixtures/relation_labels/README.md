# Relation-label vectors

`vectors.json` was copied byte-for-byte from bob-cli at commit `abfa8a94`,
from `tests/fixtures/relation_labels/vectors.json`. bob-cli's Rust suite is
the source of truth.

The Obsidian mirror runs every group except `grammar`, which covers capture
drafts:

| Group | Test |
| --- | --- |
| `key`, `catalog`, `fold`, `rank` | `scripts/test-ledger-tools-relation-index.cjs` |
| `fold` sentences, `listing`, `standing`, `closest` | `scripts/test-ledger-tools-relation-labels.cjs` |
| `inverse` | `scripts/test-ledger-tools-relation-chips.cjs` |

`scripts/test-ledger-tools-task-recur-copies.cjs` checks that the copy still
matches when a bob-cli checkout is nearby.
