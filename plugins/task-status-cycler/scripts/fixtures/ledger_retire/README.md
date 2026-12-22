# Ledger retirement vectors

`vectors.json` is copied byte-for-byte from bob-cli, at
`tests/fixtures/ledger_retire/vectors.json`. bob-cli is the source of truth.
Its `README.md` there describes the fields.

`scripts/test-task-status-cycler-today-links.cjs` runs every case through
`planTodayTaskLinkRetirement`, before Pomodoro names are agreed. The plugin
deliberately does less than bob in the cases marked `rust_only`. It strikes a
mention where it stands, leaves completed history alone, and never adds a
final newline. That test pins the plugin's own result for them.

Pin: copy this file again from the bob-cli commit that changes the shared
retirement contract.
