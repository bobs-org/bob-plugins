// `]c` and `[c` in Vim normal mode. They are registered here, so there is
// nothing to paste into a Vimrc. Vimrc support can swap the Vim adapter or
// clear its maps at any time, so the keys are checked again whenever an editor
// becomes active and as each bracket goes down, before Vim reads it.
const CONFLICTS_VIM_KEYS = Object.freeze([
  Object.freeze({ keys: "]c", action: "bobConflictsFirst", which: "first" }),
  Object.freeze({ keys: "[c", action: "bobConflictsLast", which: "last" }),
]);

// Whether `keys` already do something of their own: true, false when only
// Vim's stock `]<character>` motion answers, or null when this adapter cannot
// say. The keys go to a detached editor state and nothing is run.
function conflictsVimMapped(vim, keys) {
  if (typeof vim.findKey !== "function") return null;
  try {
    const probe = { state: {} };
    vim.findKey(probe, keys[0], "mapping");
    const input = probe.state.vim.inputState;
    vim.findKey(probe, keys[1], "mapping");
    return probe.state.vim.inputState === input && input.selectedCharacter !== keys[1];
  } catch (error) {
    return null;
  }
}

class ConflictKeys {
  constructor(open, adapter = () => window.CodeMirrorAdapter?.Vim) {
    this.open = open;
    this.adapter = adapter;
    // Vim adapter -> Map of the keys mapped there to the context naming them.
    this.owned = new Map();
  }

  // A key someone else mapped, before or after this, stays theirs.
  ensure() {
    const vim = this.adapter();
    if (typeof vim?.defineAction !== "function" || typeof vim.mapCommand !== "function") return;
    try {
      let owned = this.owned.get(vim);
      if (!owned) {
        owned = new Map();
        for (const { action, which } of CONFLICTS_VIM_KEYS) vim.defineAction(action, () => this.open(which));
        this.owned.set(vim, owned);
      }
      for (const { keys, action } of CONFLICTS_VIM_KEYS) {
        const mapped = conflictsVimMapped(vim, keys);
        if (mapped === null ? owned.has(keys) : mapped) continue;
        if (owned.has(keys)) vim.unmap(keys, owned.get(keys));
        // Vim matches a context loosely but unmaps it by identity, so a String
        // object is a normal-mode mapping that only this plugin can remove.
        const context = new String("normal");
        vim.mapCommand(keys, "action", action, {}, { context });
        owned.set(keys, context);
      }
    } catch (error) {
      // The palette commands and the chip still open the card.
    }
  }

  release() {
    for (const [vim, owned] of this.owned) {
      for (const [keys, context] of owned) {
        try {
          vim.unmap(keys, context);
        } catch (error) {
          // This adapter cannot unmap. The key does nothing without the plugin.
        }
      }
    }
    this.owned.clear();
  }
}
