// Test-facing exports for the Align sheet: decoding, choices, argv, and modal.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      ALIGN_SHEET_AGREE_NOTICE,
      alignSheetArgs,
      alignSheetDecodeReport,
      alignSheetChoices,
      alignSheetAdopt,
      alignSheetOverrides,
      alignSheetNextAction,
      alignSheetSkipAction,
      alignSheetPending,
      alignSheetMatchChoices,
      alignSheetChoose,
      alignSheetSummary,
      alignSheetConfirmFor,
      alignSheetResolve,
      alignSheetPaint,
      proseOutlineAlignChipEl,
      schemaProseModel,
      AlignSheetModal,
      BobLedgerToolsAlignSheetMixin,
    });
  }
} catch (_) {}
