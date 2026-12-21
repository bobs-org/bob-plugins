// Obsidian's tag suggest can claim the keymap scope after our popup opens.
// Keep EditorSuggest out of recipe payloads even without a language server.
function saseGuardSuggestions(plugin) {
  const manager = plugin.app.workspace.editorSuggest;
  if (typeof manager?.trigger !== "function" || typeof manager.close !== "function") return;

  const original = manager.trigger;
  function trigger(editor, ...args) {
    const view = editor?.cm;
    const head = view?.state?.selection?.main?.head;
    if (!plugin.unloaded && head != null && plugin.fenceAt(view, head)) {
      manager.close();
      return;
    }
    return original.call(this, editor, ...args);
  }
  manager.trigger = trigger;
  return () => {
    // Leave later wrappers in place. They can still call through to the original.
    if (manager.trigger === trigger) manager.trigger = original;
  };
}
