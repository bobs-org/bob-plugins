// Test-facing exports for note stamp shorthands.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      stampNoteText,
      stripNoteStamp,
      classifyNoteText,
      parseNoteStampCalendar,
      isNoteStampAgentName,
      stampTaskNoteText,
      noteStampInBirthMinute,
      STAMP_MARK_FIELD,
      stampParseInside,
      stampLeadParse,
      stampListContentStart,
      stampLeadSources,
      stampLeadRevealed,
      stampTokenLabel,
      stampTokenTooltip,
      stampTokenModel,
      buildStampMarkElement,
      stampReadingLead,
      stampPreviousSiblingsSkippable,
      stampReadingEmQualifies,
      StampWidget,
    });
  }
} catch (_) {}
