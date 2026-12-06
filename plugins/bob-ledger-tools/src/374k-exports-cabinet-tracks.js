// Test-facing exports for the album Tracks cabinet (bob-cli-tz entry points).
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_TRACKS_KIND,
      albumTracksHeadingField,
      albumTrackItemForKey,
      albumTrackItemForLabel,
      albumTrackLabelPath,
      albumTrackItemForLabelPath,
      cabinetTracksAppliesFor,
      cabinetTracksPaintKeyFor,
      cabinetTracksBuildBody,
      cabinetTracksFieldHoverTitle,
      cabinetTracksChoiceHoverTitle,
      cabinetTracksRegisterProvider,
      cabinetTracksTeardownPlugin,
    });
  }
} catch (_) {}
