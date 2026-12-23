// Task TODO detector and mark helpers, exported beside the anatomy surface.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      TASK_TODO_MAX_EXCERPT,
      TASK_TODOS_API_EVENT,
      taskTodoMaskLine,
      taskTodoHeaders,
      taskTodoHasAgentTag,
      taskTodoNewlyArms,
      taskTodosScan,
      taskTodosForDoc,
      taskTodoTitleEnd,
      taskTodoPillModel,
      taskTodoSplitSelected,
      taskTodoJumpInEditor,
      TASK_TODO_STORE_NOTES,
      taskTodoNoteForText,
      taskTodoLinkModel,
      taskTodoPaintChip,
      ensureTaskTodoLinksRefresh,
      answeredPillTasks,
      questionTaskTypeKey,
      questionTaskCanBe,
      BobLedgerToolsAnsweredPillsMixin,
      BobLedgerToolsQuestionTasksMixin,
      BobLedgerToolsTaskTodosMixin,
      BobLedgerToolsTaskTodosReadingMixin,
      BobLedgerToolsTaskTodoStoreMixin,
      BobLedgerToolsTaskTodoLinksMixin,
      BobLedgerToolsTaskTodoLinksReadingMixin,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
