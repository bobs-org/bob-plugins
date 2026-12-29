# Took eligibility vectors

`eligibility.json` was copied byte-for-byte from bob-cli's
`tests/fixtures/took/eligibility.json`, as changed for bead `bob-cli-1a4`
(the Took card with a running timer). bob-cli is the source of truth; the
Obsidian mirror consumes every case that is not marked `rust_only`.

Pin: `ambiguous-basename-is-unresolved` stays `rust_only` because only the
Rust `SnapshotCloseVault` plus the vault note index can distinguish a unique
basename from an ambiguous one. The remaining vectors use explicit or local
links that this plugin resolves from the staged notes map.
