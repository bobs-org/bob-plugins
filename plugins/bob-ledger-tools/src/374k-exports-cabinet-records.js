// Test-facing exports for the Track Card Outline cabinet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_OUTLINE_KIND,
      cabinetOutlineAppliesFor,
      cabinetOutlinePaintKeyFor,
      cabinetOutlineBuildBody,
      cabinetOutlineReleaseBody,
      cabinetOutlineReleasePlugin,
      cabinetOutlineRegisterProvider,
      cabinetOutlineTeardownPlugin,
    });
  }
} catch (_) {}
