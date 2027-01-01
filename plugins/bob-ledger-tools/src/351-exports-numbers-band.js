// Test and preview entry points for the daily numbers band. Kept in its own
// fragment so the generated 350-exports registry stays within its 1000-line
// budget.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      numbersBandDayModel,
      numbersBandPeriodModel,
      numbersBandLineWords,
      numbersBandNoteHandlers,
      paintNumbersBand,
    });
  }
} catch (_) {}
