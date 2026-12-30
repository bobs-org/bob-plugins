# bob-plugins

Source repository for the custom Obsidian plugins used with Bob. Use
[bob-cli](https://github.com/bobs-org/bob-cli) to deploy them into a vault.

<!-- BEGIN GENERATED: requirements -->
## Requirements

The plugins require Obsidian 1.8.7 or later.
<!-- END GENERATED: requirements -->

## Install

Install and configure Bob CLI for the vault, then run:

```bash
bob plugins sync
```

The sync command copies the managed plugin files from the configured
bob-plugins checkout. It leaves runtime settings and data files alone, and
it retires stamped leftovers listed in `retired-plugins.json`.

## Documentation

- [Get started](https://bobs-org.github.io/start/obsidian/)
- [Reference](https://bobs-org.github.io/reference/plugins/)
- [Develop](https://bobs-org.github.io/develop/plugins/)
- Public background: [why you can review an agent's plan inside its card](https://github.com/bugyi-life/dev--research/blob/main/202612/public_repositories.md#bobs-orgbob-plugins)

Source navigation is available on GitHub even when the site is unavailable:

- [Plugin reference hub](https://github.com/bobs-org/bob-plugins/blob/master/docs/index.md) · [reference navigation](https://github.com/bobs-org/bob-plugins/blob/master/docs/nav.yml)
- [Plugin development hub](https://github.com/bobs-org/bob-plugins/blob/master/docs/develop/index.md) · [development navigation](https://github.com/bobs-org/bob-plugins/blob/master/docs/develop/nav.yml)

## Source and license

- [Repository](https://github.com/bobs-org/bob-plugins)
- [MIT License](https://github.com/bobs-org/bob-plugins/blob/master/LICENSE)
