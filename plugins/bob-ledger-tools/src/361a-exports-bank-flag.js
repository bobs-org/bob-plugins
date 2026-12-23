// Test exports for bank-row flagging: session basket, smart title &
// subtotal formatting, CLI envelope/decoder, guarded undo, BankFlagCardModal,
// and live flag chips.
try {
  if (
    typeof module !== "undefined" &&
    module.exports &&
    typeof module.exports === "function"
  ) {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      BANK_BARE_FLAG_TOOLTIP,
      BANK_FLAG_TITLE_CHIP_CHARS,
      bankParseFlagLink,
      bankSubscriptionInsertOffset,
      bankFlagNormalizeHexId,
      bankFlagRowKey,
      bankFlagShortDate,
      bankFlagSafeComponent,
      bankFlagDisplayAmount,
      bankFlagFormatTotals,
      bankFlagSmartTitle,
      bankFlagValidateSingleLineProse,
      bankFlagEntryFromToken,
      bankFlagEntryFromContext,
      bankFlagStagingPillModel,
      BankFlagBasket,
      bankFlagSelectionLines,
      bankFlagCountedRows,
      bankFlagBuildEnvelope,
      bankFlagDecodeResponse,
      bankFlagAgentTodo,
      bankFlagSha256Hex,
      bankFlagBuildUndoPlan,
      bankFlagDefaultHomeFromFrontmatter,
      bankFlagDestinationPills,
      bankFlagDestinationCandidates,
      bankFlagEditorIsVimNormal,
      bankFlagIsValidHomePath,
      bankFlagCleanTaskTitle,
      bankFlagTruncateTitle,
      bankFlagResolveLinkFallback,
      bankFlagChipModelForLink,
      bankFlagChipModelsForRow,
      bankFlagChipModelsFromJsonRow,
      bankFlagChipKey,
      bankFlagChipClass,
      buildBankFlagChipElement,
      bankFlagBindChip,
      bankFlagFindReadingAnchor,
      bankFlagWrapReadingAnchor,
      bankFlagAppendReadingChip,
      bankFlagRowOverlapWarnings,
      bankFlagCollectExistingTasks,
      bankFlagPendingVimRepeat,
      bankFlagResetVimInputState,
      BankFlagCardModal,
      BankFlagChipWidget,
      BankStagedPillWidget,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
