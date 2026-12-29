function installBulletPropertyPickerMixins(pluginClass, mixins) {
  const installedNames = new Set(
    Reflect.ownKeys(pluginClass.prototype).filter((name) => name !== "constructor"),
  );
  for (const Mixin of mixins) {
    const descriptors = Object.getOwnPropertyDescriptors(Mixin.prototype);
    const names = Reflect.ownKeys(descriptors).filter((name) => name !== "constructor");
    for (const name of names) {
      if (installedNames.has(name)) {
        throw new Error("Duplicate BulletPropertyPickerModal method: " + String(name));
      }
    }
    for (const name of names) {
      Object.defineProperty(pluginClass.prototype, name, descriptors[name]);
      installedNames.add(name);
    }
  }
}

installBulletPropertyPickerMixins(BulletPropertyPickerModal, [
  BulletPropertyPickerTaskCardMixin,
  BulletPropertyPickerTaskCardThemeStageMixin,
  BulletPropertyPickerTaskCardThemeExpansionMixin,
  BulletPropertyPickerTaskCardTagsCommitMixin,
  BulletPropertyPickerTaskCardTagsStageMixin,
  BulletPropertyPickerTaskCardAgentStageMixin,
  BulletPropertyPickerTaskCardAgentRunsMixin,
  BulletPropertyPickerTaskCardAgentLogMixin,
  BulletPropertyPickerTaskCardAgentTargetMixin,
  BulletPropertyPickerQuickRollMixin,
  BulletPropertyPickerScheduleReviewMixin,
  BulletPropertyPickerScheduleWorkLogMixin,
  BulletPropertyPickerCancelLaneMixin,
  BulletPropertyPickerSkipStopMixin,
  BulletPropertyPickerRepeatMixin,
  BulletPropertyPickerProjectCancelMixin,
  BulletPropertyPickerRollWriteMixin,
  BulletPropertyPickerLocalTaskMixin,
  BulletPropertyPickerMintConfirmMixin,
  BulletPropertyPickerFilterRenderMixin,
  BulletPropertyPickerCountedDependencyMixin,
  BulletPropertyPickerCountedRemovalMixin,
  BulletPropertyPickerBlocksStageMixin,
  BulletPropertyPickerRelationStageMixin,
  BulletPropertyPickerRelationStageViewMixin,
  BulletPropertyPickerRelationLabelRowsMixin,
  BulletPropertyPickerRelationLabelVocabularyMixin,
  BulletPropertyPickerRelationLabelQuestionMixin,
  BulletPropertyPickerRelationMovePreviewMixin,
  BulletPropertyPickerRelationClosePreviewMixin,
  BulletPropertyPickerRelationSuccessorPreviewMixin,
  BulletPropertyPickerRelationLabelManagementMixin,
  BulletPropertyPickerRelationMergeMixin,
  BulletPropertyPickerRelationMoveCommitMixin,
  BulletPropertyPickerVaultBatchMixin,
  BulletPropertyPickerVaultCommitMixin,
  BulletPropertyPickerKeydownMixin,
  BulletPropertyPickerInboxRouteGateMixin,
]);
