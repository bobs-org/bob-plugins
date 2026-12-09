// Track Card Outline cabinet (bob-cli-tz track_card): the provider for
// the track Outline. Album `[!records]` indexes paint inline through
// the records painter; this provider never intercepts them. Never writes
// the vault or spawns bob.
const CABINET_OUTLINE_KIND = "outline";

function cabinetOutlineAppliesFor(plugin, context = {}) {
  try {
    if (String(context.species || "") !== "track") return null;
    return typeof trackOutlineAppliesFor === "function"
      ? trackOutlineAppliesFor(plugin, context)
      : null;
  } catch (_) {
    return null;
  }
}

function cabinetOutlinePaintKeyFor(plugin, path) {
  try {
    return typeof trackOutlinePaintKeyFor === "function"
      ? trackOutlinePaintKeyFor(plugin, path)
      : "pending";
  } catch (_) {
    return "pending";
  }
}

function cabinetOutlineBuildBody(plugin, options = {}) {
  try {
    if (typeof trackOutlineBuildBody === "function") trackOutlineBuildBody(plugin, options);
  } catch (_) {}
}

function cabinetOutlineReleaseBody(view, path) {
  try {
    return typeof trackOutlineReleaseBody === "function"
      ? trackOutlineReleaseBody(view, path)
      : false;
  } catch (_) {
    return false;
  }
}

function cabinetOutlineReleasePlugin(plugin) {
  let count = 0;
  try {
    if (plugin && typeof plugin.trackOutlineUnregister === "function") {
      const unregister = plugin.trackOutlineUnregister;
      plugin.trackOutlineUnregister = null;
      if (unregister() === true) count += 1;
    } else if (typeof propertyCardCabinetProvidersReleasePlugin === "function" && plugin) {
      count += propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
  try {
    if (typeof trackOutlineReleasePlugin === "function") count += trackOutlineReleasePlugin(plugin);
  } catch (_) {}
  return count;
}

function cabinetOutlineRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.trackOutlineUnregister === "function") return plugin.trackOutlineUnregister;
    const provider = {
      applies: (context) => cabinetOutlineAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetOutlinePaintKeyFor(plugin, path),
      buildBody: (options) => cabinetOutlineBuildBody(plugin, options || {}),
      onClose: ({ path, view } = {}) => cabinetOutlineReleaseBody(
        view && typeof view.dispatch === "function" ? view : null,
        path,
      ),
      onBuildError: ({ path, view } = {}) => cabinetOutlineReleaseBody(view || null, path),
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_OUTLINE_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    const release = () => {
      let ok = false;
      try { ok = unregister() === true; } catch (_) {}
      try {
        if (plugin.trackOutlineUnregister === release) plugin.trackOutlineUnregister = null;
      } catch (_) {}
      return ok;
    };
    try { plugin.trackOutlineUnregister = release; } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetOutlineTeardownPlugin(plugin) {
  try { cabinetOutlineReleasePlugin(plugin); } catch (_) {}
  try {
    if (plugin && typeof plugin.trackOutlineUnregister === "function") {
      const release = plugin.trackOutlineUnregister;
      plugin.trackOutlineUnregister = null;
      release();
    }
  } catch (_) {}
}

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
