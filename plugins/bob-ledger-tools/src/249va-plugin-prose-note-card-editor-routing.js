// Prose Card `=` routes to typed settings only after this bob path confirms
// props_prose_contract_v1. Older bobs keep the generic editor, opened on its
// list so a missing title can never turn the next key into YAML input.
function proseNoteCardEditorRoute(capabilities) {
  try {
    const list = Array.isArray(capabilities) ? capabilities : [];
    return list.includes("props_prose_contract_v1") ? "settings" : "list";
  } catch (_) {
    return "list";
  }
}

function proseNoteCardEditorCapabilityConfirmed(plugin) {
  try {
    return Boolean(plugin && typeof plugin.propertyCapabilityState === "function"
      && plugin.propertyCapabilityState().proseContract === "confirmed");
  } catch (_) {
    return false;
  }
}

function proseNoteCardEditorOpen(plugin, path) {
  const target = typeof proseNoteCardPath === "function" ? proseNoteCardPath(path) : "";
  if (!target || !plugin || typeof plugin.openPropertyEditor !== "function") return false;
  try {
    if (proseNoteCardEditorCapabilityConfirmed(plugin)) {
      void plugin.openPropertyEditor({ filePath: target, noteKind: "prose", focusSettings: true });
    } else {
      // Keep older bobs usable without requesting focus-or-add on `title`.
      void plugin.openPropertyEditor({ filePath: target });
    }
    return true;
  } catch (_) {
    return false;
  }
}
