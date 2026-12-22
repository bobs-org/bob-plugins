// Agent-walk Vim keys. The other walks' keys are lines in the vault's Vimrc;
// these four are registered here, so there is nothing to paste. Vimrc support
// can swap the Vim adapter or clear its maps at any time, so the keys are
// checked again whenever an editor becomes active and as each bracket key
// goes down, before Vim reads it.
const AGENT_WALK_VIM_KEYS = Object.freeze([
  Object.freeze({ keys: "]a", action: "bobNavigationNextAgentTask", direction: 1, groupJump: false }),
  Object.freeze({ keys: "[a", action: "bobNavigationPrevAgentTask", direction: -1, groupJump: false }),
  Object.freeze({ keys: "]A", action: "bobNavigationNextAgentGroup", direction: 1, groupJump: true }),
  Object.freeze({ keys: "[A", action: "bobNavigationPrevAgentGroup", direction: -1, groupJump: true }),
]);

// Whether `keys` reach a mapping of their own: true, false when only Vim's
// stock `]<character>` motion or nothing answers, or null when this adapter
// cannot say. The keys go to a detached editor state, and the command they
// find is never run.
function agentWalkVimKeysMapped(vim, keys) {
  if (typeof vim.findKey !== "function") return null;
  try {
    const probe = { state: {} };
    vim.findKey(probe, keys[0], "mapping");
    const input = probe.state.vim.inputState;
    vim.findKey(probe, keys[1], "mapping");
    // An unmatched key resets the input state; the stock motion takes the
    // second key as its character.
    return probe.state.vim.inputState === input && input.selectedCharacter !== keys[1];
  } catch (error) {
    return null;
  }
}

class BobNavigationHotkeysAgentWalkKeysMixin {
  registerAgentWalkKeys() {
    // Vim adapter -> Map of the keys this plugin mapped there to the context
    // object that names them.
    this.agentWalkVims = new Map();
    const ensure = () => this.ensureAgentWalkKeys();
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.onLayoutReady === "function") workspace.onLayoutReady(ensure);
    if (workspace && typeof workspace.on === "function") {
      this.registerEvent(workspace.on("active-leaf-change", ensure));
    }
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const onKeydown = (event) => {
      if (event && (event.key === "]" || event.key === "[") && !event.ctrlKey && !event.metaKey) ensure();
    };
    window.addEventListener("keydown", onKeydown, true);
    this.register(() => window.removeEventListener("keydown", onKeydown, true));
  }

  // Maps whichever of the four keys has no mapping on the live adapter. A key
  // someone else mapped, before or after ours, is theirs.
  ensureAgentWalkKeys() {
    const vim = this.getVimAdapter();
    if (!vim || typeof vim.defineAction !== "function" || typeof vim.mapCommand !== "function") return false;
    try {
      let owned = this.agentWalkVims.get(vim);
      if (!owned) {
        owned = new Map();
        for (const { action, direction, groupJump } of AGENT_WALK_VIM_KEYS) {
          vim.defineAction(action, wrapNavFunctionForSettleFlush(this, (_cm, actionArgs) => {
            const repeat = resolveVimJumpCount(actionArgs);
            return this.walkAgents(direction, groupJump ? { groupJump, repeat } : { repeat });
          }));
        }
        this.agentWalkVims.set(vim, owned);
      }
      for (const { keys, action } of AGENT_WALK_VIM_KEYS) {
        const mapped = agentWalkVimKeysMapped(vim, keys);
        if (mapped === null ? owned.has(keys) : mapped) continue;
        if (owned.has(keys)) vim.unmap(keys, owned.get(keys));
        // Vim matches a context loosely but unmaps it by identity. A String
        // object is therefore a normal-mode mapping only we can remove, even
        // when a later mapping of the same keys sits in front of it.
        const context = new String("normal");
        vim.mapCommand(keys, "action", action, {}, { context });
        owned.set(keys, context);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  releaseAgentWalkKeys() {
    for (const [vim, owned] of this.agentWalkVims || []) {
      for (const [keys, context] of owned) {
        try {
          vim.unmap(keys, context);
        } catch (error) {
          // An adapter that cannot unmap keeps a key whose plugin is gone.
        }
      }
    }
    this.agentWalkVims = new Map();
  }
}
