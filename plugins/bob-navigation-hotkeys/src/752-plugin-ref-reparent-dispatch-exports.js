// Test exports for reference reparent dispatch (reparent-surfaces phase
// of plan:202612/ref_reparent_obsidian_gestures.md). Sibling fragment so
// src/700-exports.js stays under the 1000-line cap.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      BobNavigationHotkeysNotesMoveMixin,
      BobNavigationHotkeysParentChangeMixin,
      NAV_REF_REPARENT_PLUGIN_ID,
      NAV_REF_REPARENT_API_VERSION,
      navRefReparentNoCapabilityNotice,
      navRefReparentTypeNames,
      isRefLibraryNoteForReparent,
      lookupNavRefReparentApi,
      refReparentEmbedTargetOnLine,
      refReparentSplitBodyLines,
      findRefManagedEmbedLine,
      BobNavigationHotkeysRefReparentDispatchMixin,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
