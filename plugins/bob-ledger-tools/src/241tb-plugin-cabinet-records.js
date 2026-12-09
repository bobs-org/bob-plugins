// Track Card Records cabinet (bob-cli-tz track_card): the provider for
// stored member sections. Album `[!records]` indexes paint inline through
// the records painter; this provider never intercepts them. Never writes
// the vault or spawns bob.
const CABINET_RECORDS_KIND = "records";

function cabinetRecordsAppliesFor(plugin, context = {}) {
  try {
    if (String(context.species || "") !== "track") return null;
    return typeof trackRecordsAppliesFor === "function"
      ? trackRecordsAppliesFor(plugin, context)
      : null;
  } catch (_) {
    return null;
  }
}

function cabinetRecordsPaintKeyFor(plugin, path) {
  try {
    return typeof trackRecordsPaintKeyFor === "function"
      ? trackRecordsPaintKeyFor(plugin, path)
      : "pending";
  } catch (_) {
    return "pending";
  }
}

function cabinetRecordsBuildBody(plugin, options = {}) {
  try {
    if (typeof trackRecordsBuildBody === "function") trackRecordsBuildBody(plugin, options);
  } catch (_) {}
}

function cabinetRecordsReleaseBody(view, path) {
  try {
    return typeof trackRecordsReleaseBody === "function"
      ? trackRecordsReleaseBody(view, path)
      : false;
  } catch (_) {
    return false;
  }
}

function cabinetRecordsReleasePlugin(plugin) {
  let count = 0;
  try {
    if (plugin && typeof plugin.cabinetRecordsUnregister === "function") {
      const unregister = plugin.cabinetRecordsUnregister;
      plugin.cabinetRecordsUnregister = null;
      if (unregister() === true) count += 1;
    } else if (typeof propertyCardCabinetProvidersReleasePlugin === "function" && plugin) {
      count += propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
  try {
    if (typeof trackRecordsReleasePlugin === "function") count += trackRecordsReleasePlugin(plugin);
  } catch (_) {}
  return count;
}

function cabinetRecordsRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetRecordsUnregister === "function") return plugin.cabinetRecordsUnregister;
    const provider = {
      applies: (context) => cabinetRecordsAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetRecordsPaintKeyFor(plugin, path),
      buildBody: (options) => cabinetRecordsBuildBody(plugin, options || {}),
      onClose: ({ path, view } = {}) => cabinetRecordsReleaseBody(
        view && typeof view.dispatch === "function" ? view : null,
        path,
      ),
      onBuildError: ({ path, view } = {}) => cabinetRecordsReleaseBody(view || null, path),
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_RECORDS_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    const release = () => {
      let ok = false;
      try { ok = unregister() === true; } catch (_) {}
      try {
        if (plugin.cabinetRecordsUnregister === release) plugin.cabinetRecordsUnregister = null;
      } catch (_) {}
      return ok;
    };
    try { plugin.cabinetRecordsUnregister = release; } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetRecordsTeardownPlugin(plugin) {
  try { cabinetRecordsReleasePlugin(plugin); } catch (_) {}
  try {
    if (plugin && typeof plugin.cabinetRecordsUnregister === "function") {
      const release = plugin.cabinetRecordsUnregister;
      plugin.cabinetRecordsUnregister = null;
      release();
    }
  } catch (_) {}
}

// Test-facing exports for the Track Card Records cabinet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_RECORDS_KIND,
      cabinetRecordsAppliesFor,
      cabinetRecordsPaintKeyFor,
      cabinetRecordsBuildBody,
      cabinetRecordsReleaseBody,
      cabinetRecordsReleasePlugin,
      cabinetRecordsRegisterProvider,
      cabinetRecordsTeardownPlugin,
    });
  }
} catch (_) {}
