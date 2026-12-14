// Test-facing exports for the Beats cabinet and the shared beat plan model.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_BEATS_KIND,
      BEATS_CAPABILITY,
      BEATS_UNSECTIONED,
      beatsText,
      beatsHeadingWords,
      beatsDecodePlan,
      beatsNoteIndex,
      beatsPlanForNote,
      beatsProgressText,
      beatsPillModel,
      beatsAttentionChip,
      beatsParkedGroups,
      beatsBufferHeadings,
      beatsSectionLine,
      beatsCaretSection,
      beatsBuildRow,
      beatsBuildPlan,
      cabinetBeatsState,
      cabinetBeatsApplies,
      cabinetBeatsPaintKey,
      cabinetBeatsBuildBody,
      cabinetBeatsSetStatus,
      cabinetBeatsUndo,
      cabinetBeatsOpen,
      cabinetBeatsOnReport,
      cabinetBeatsResetForTests,
      BobLedgerToolsCabinetBeatsMixin,
    });
  }
} catch (_) {}
