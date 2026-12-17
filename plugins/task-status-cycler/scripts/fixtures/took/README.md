# Took eligibility vectors

`eligibility.json` was copied byte-for-byte from bob-cli commit
`81fe1996cb816d1a580e5b855f3a8408fdfccf4b`, at
`tests/fixtures/took/eligibility.json`. bob-cli is the source of truth; the
Obsidian mirror consumes every case that is not marked `rust_only`.

Pin: `ambiguous-basename-is-unresolved` stays `rust_only` because only the
Rust `SnapshotCloseVault` plus the vault note index can distinguish a unique
basename from an ambiguous one. The remaining vectors use explicit or local
links that this plugin resolves from the staged notes map.
