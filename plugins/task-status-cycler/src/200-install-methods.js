function installTaskStatusCyclerMixins(pluginClass, mixins) {
  const installedNames = new Set(
    Reflect.ownKeys(pluginClass.prototype).filter((name) => name !== "constructor"),
  );
  for (const Mixin of mixins) {
    const descriptors = Object.getOwnPropertyDescriptors(Mixin.prototype);
    const names = Reflect.ownKeys(descriptors).filter((name) => name !== "constructor");
    for (const name of names) {
      if (installedNames.has(name)) {
        throw new Error("Duplicate TaskStatusCyclerPlugin method: " + String(name));
      }
    }
    for (const name of names) {
      Object.defineProperty(pluginClass.prototype, name, descriptors[name]);
      installedNames.add(name);
    }
  }
}

installTaskStatusCyclerMixins(TaskStatusCyclerPlugin, [
  TaskStatusCyclerDependencyIdsMixin,
  TaskStatusCyclerReferencesMixin,
  TaskStatusCyclerSuccessorsMixin,
  TaskStatusCyclerSuccessorReceiptMixin,
  TaskStatusCyclerCloseAfterMixin,
  TaskStatusCyclerOfferCloseApplyMixin,
  TaskStatusCyclerSuccessorOfferCloseIntegrationMixin,
  TaskStatusCyclerSuccessorProjectMixin,
  TaskStatusCyclerSuccessorOfferCloseApiMixin,
  TaskStatusCyclerRelationSuccessorRuntimeMixin,
  TaskStatusCyclerSuccessorAgentsMixin,
  TaskStatusCyclerSuccessorParkedMixin,
  TaskStatusCyclerVimMixin,
  TaskStatusCyclerOpenLineMixin,
  TaskStatusCyclerOpenLineReqsMixin,
  TaskStatusCyclerTaskSettleMixin,
  TaskStatusCyclerCloseSettleMixin,
  TaskStatusCyclerStructureSettleMixin,
  TaskStatusCyclerAgentTodoGuardMixin,
  TaskStatusCyclerAgentTodoReopenMixin,
  TaskStatusCyclerCycleSettleMixin,
  TaskStatusCyclerProjectLifecycleMixin,
  TaskStatusCyclerCommandsMixin,
  TaskStatusCyclerCompletionMixin,
  TaskStatusCyclerMovedNoticeMixin,
  TaskStatusCyclerCompletionLinksMixin,
  TaskStatusCyclerCompletionRestoreMixin,
  TaskStatusCyclerTookCaptureMixin,
  TaskStatusCyclerTookCaptureSettleMixin,
  TaskStatusCyclerTookLifecycleMixin,
  TaskStatusCyclerTodayLinksMixin,
  TaskStatusCyclerSnoozedCompletionMixin,
  TaskStatusCyclerEventTaskClockMixin,
  TaskStatusCyclerPomodoroClockMixin,
  TaskStatusCyclerPomodoroMixin,
  TaskStatusCyclerGapNotePromptsMixin,
  TaskStatusCyclerPomodoroNamesMixin,
  TaskStatusCyclerEditorEditsMixin,
  TaskStatusCyclerTaskRecurCloseMixin,
  TaskStatusCyclerMailCloseMixin,
  TaskStatusCyclerQuestionCloseMixin,
  TaskStatusCyclerTargetsMixin,
  TaskStatusCyclerBankGuardMixin,
  TaskStatusCyclerReqGuardMixin,
  TaskStatusCyclerReqDropMixin,
  TaskStatusCyclerReqToggleMixin,
  TaskStatusCyclerReqTypingMixin,
  TaskStatusCyclerDrawerTypingMixin,
  TaskStatusCyclerReqCloseApplyMixin,
  TaskStatusCyclerReqCloseIntegrationMixin,
  TaskStatusCyclerReqCloseIdlessMixin,
  TaskStatusCyclerTaskInstantsMixin,
  TaskStatusCyclerTasksCommandInstantsMixin,
  TaskStatusCyclerTaskTextKeysMixin,
]);
