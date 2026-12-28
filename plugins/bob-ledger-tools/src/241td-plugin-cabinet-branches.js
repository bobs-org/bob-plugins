// Derived Branches cabinet on the path-canonical Root Card. It indexes every
// direct child through nav-groups' warm tree snapshot, then leaves AREAS and
// TIME their own rows. Painting is local and passive: no scan, write, or bob
// spawn.
const CABINET_BRANCHES_KIND = "branches";
const CABINET_BRANCHES_PATH = vaultRootPath();
const CABINET_BRANCHES_WARM_LIMIT = 64;
const cabinetBranchesLastDigests = new Map();
const cabinetBranchesWarmChildren = new Map();

function cabinetBranchesPath(value) {
  try {
    if (typeof vaultRootPathText === "function") return vaultRootPathText(value);
    return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  } catch (_) {
    return "";
  }
}

function cabinetBranchesLabel(child) {
  try {
    if (typeof child?.label === "string" && child.label.trim()) return child.label.trim();
    return cabinetBranchesPath(child?.path).split("/").pop().replace(/\.md$/i, "");
  } catch (_) {
    return "";
  }
}

function cabinetBranchesChildDek(plugin, childPath) {
  try {
    const app = plugin?.app;
    const file = app?.vault?.getAbstractFileByPath?.(childPath);
    if (!file) return "";
    const cache = app?.metadataCache?.getFileCache?.(file);
    const fm = cache?.frontmatter && typeof cache.frontmatter === "object" && !Array.isArray(cache.frontmatter)
      ? cache.frontmatter : {};
    return typeof proseNoteCardOneLine === "function"
      ? proseNoteCardOneLine(fm.summary) || ""
      : String(fm.summary || "").split(/\r?\n/, 1)[0].trim();
  } catch (_) {
    return "";
  }
}

function cabinetBranchesCompare(left, right) {
  const a = String(left?.label || "").toLowerCase();
  const b = String(right?.label || "").toLowerCase();
  if (a < b) return -1;
  if (a > b) return 1;
  const aPath = String(left?.path || "");
  const bPath = String(right?.path || "");
  return aPath < bPath ? -1 : aPath > bPath ? 1 : 0;
}

// A cold index reuses the last warm snapshot; a host never seen warm has no
// cabinet. The index carries kind so local area notes can stay in AREAS.
function cabinetBranchesReadChildren(plugin, path) {
  try {
    const hostPath = cabinetBranchesPath(path);
    if (!plugin || hostPath !== CABINET_BRANCHES_PATH
      || typeof plugin.navGroupsTreeDirectChildrenOf !== "function") return null;
    const indexed = plugin.navGroupsTreeDirectChildrenOf(hostPath);
    if (!Array.isArray(indexed)) {
      const warm = cabinetBranchesWarmChildren.get(hostPath);
      return Array.isArray(warm) ? warm : null;
    }
    const children = [];
    for (const row of indexed) {
      try {
        const childPath = cabinetBranchesPath(row?.path);
        if (!childPath || childPath === "all_time.md" || row?.kind === "area") continue;
        children.push(Object.freeze({
          path: childPath,
          label: cabinetBranchesLabel({ ...row, path: childPath }),
          kind: typeof row?.kind === "string" ? row.kind : null,
          dek: cabinetBranchesChildDek(plugin, childPath),
        }));
      } catch (_) {}
    }
    children.sort(cabinetBranchesCompare);
    const snapshot = Object.freeze(children);
    try {
      cabinetBranchesWarmChildren.delete(hostPath);
      cabinetBranchesWarmChildren.set(hostPath, snapshot);
      while (cabinetBranchesWarmChildren.size > CABINET_BRANCHES_WARM_LIMIT) {
        cabinetBranchesWarmChildren.delete(cabinetBranchesWarmChildren.keys().next().value);
      }
    } catch (_) {}
    return snapshot;
  } catch (_) {
    return null;
  }
}

function cabinetBranchesDigestOf(children) {
  try {
    if (!Array.isArray(children) || children.length === 0) return "";
    return children.map((child) => JSON.stringify([
      child?.path || "", child?.label || "", child?.dek || "",
    ])).join("\n");
  } catch (_) {
    return "";
  }
}

function cabinetBranchesSummaryFor(children) {
  try {
    const rows = Array.isArray(children) ? children : [];
    const count = rows.length;
    if (count === 0) return "Branches";
    const prefix = `${count} ${count === 1 ? "note" : "notes"} · `;
    const max = 96;
    let summary = prefix;
    for (let index = 0; index < rows.length; index += 1) {
      const label = cabinetBranchesLabel(rows[index]);
      const part = `${index ? ", " : ""}${label}`;
      if (summary.length + part.length > max) {
        const room = Math.max(0, max - summary.length - 1);
        summary += `${part.slice(0, room)}…`;
        break;
      }
      summary += part;
    }
    return summary;
  } catch (_) {
    return "Branches";
  }
}

function cabinetBranchesMissingCount(children) {
  try {
    return (Array.isArray(children) ? children : []).reduce((count, child) => count + (child?.dek ? 0 : 1), 0);
  } catch (_) {
    return 0;
  }
}

function cabinetBranchesAttentionFor(missing) {
  try {
    const count = Number(missing);
    if (!Number.isInteger(count) || count <= 0) return null;
    return {
      icon: "⚠",
      word: "no summary",
      count,
      title: count === 1
        ? "1 direct root child needs a one-line summary"
        : `${count} direct root children need a one-line summary`,
    };
  } catch (_) {
    return null;
  }
}

function cabinetBranchesProblemsFor(missing) {
  const count = Number(missing);
  return Number.isInteger(count) && count > 0 ? `summary-missing:${count}` : "";
}

function cabinetBranchesAppliesFor(plugin, context = {}) {
  try {
    const path = cabinetBranchesPath(context.path);
    if (context.species !== "root" || path !== CABINET_BRANCHES_PATH
      || typeof vaultRootIsPath !== "function" || !vaultRootIsPath(path)) return null;
    const children = cabinetBranchesReadChildren(plugin, path);
    if (!Array.isArray(children)) return null;
    const digest = cabinetBranchesDigestOf(children);
    cabinetBranchesLastDigests.set(path, digest);
    if (children.length === 0) return null;
    const missing = cabinetBranchesMissingCount(children);
    return {
      summary: cabinetBranchesSummaryFor(children),
      count: children.length,
      attention: cabinetBranchesAttentionFor(missing),
      problems: cabinetBranchesProblemsFor(missing),
    };
  } catch (_) {
    return null;
  }
}

function cabinetBranchesPaintKeyFor(plugin, path) {
  try {
    const hostPath = cabinetBranchesPath(path);
    if (hostPath !== CABINET_BRANCHES_PATH) return "branches-empty";
    const digest = cabinetBranchesDigestOf(cabinetBranchesReadChildren(plugin, hostPath));
    return digest ? `branches:${digest.length}:${digest}` : "branches-empty";
  } catch (_) {
    return "branches-empty";
  }
}

function cabinetBranchesOpenSummary(plugin, childPath, hostPath) {
  try {
    if (!plugin || !childPath || typeof plugin.apiNotebookOpenSummary !== "function") return false;
    void plugin.apiNotebookOpenSummary(childPath, hostPath || CABINET_BRANCHES_PATH);
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetBranchesBuildBody(plugin, options = {}) {
  try {
    const doc = options.doc || null;
    const container = options.container || null;
    const path = cabinetBranchesPath(options.path);
    if (!plugin || !doc || !container || path !== CABINET_BRANCHES_PATH) return;
    while (container.firstChild) {
      try { container.removeChild(container.firstChild); } catch (_) { break; }
    }
    const children = cabinetBranchesReadChildren(plugin, path);
    if (!Array.isArray(children) || children.length === 0) {
      const line = propertyCardCabinetRenderFailureLine?.(doc, "No branches yet");
      if (line) container.appendChild(line);
      return;
    }
    cabinetBranchesLastDigests.set(path, cabinetBranchesDigestOf(children));
    const list = propertyCardCabinetCreateEl?.(doc, "ul", "bob-cabinet-branches-list") || null;
    if (!list) return;
    for (const child of children) {
      try {
        const label = cabinetBranchesLabel(child);
        const row = doc.createElement("li");
        row.setAttribute("class", "bob-cabinet-branches-row");
        const link = doc.createElement("a");
        link.setAttribute("class", "internal-link");
        link.setAttribute("data-href", child.path);
        link.setAttribute("href", child.path);
        propertyCardCabinetSetText?.(link, label);
        row.appendChild(link);
        if (child.dek) {
          const dek = doc.createElement("span");
          dek.setAttribute("class", "bob-cabinet-branches-dek");
          propertyCardCabinetSetText?.(dek, ` — ${child.dek}`);
          row.appendChild(dek);
        } else {
          const ghost = doc.createElement("button");
          ghost.setAttribute("class", "bob-cabinet-branches-add-summary");
          ghost.setAttribute("type", "button");
          ghost.setAttribute("aria-label", `Add summary to ${label}`);
          ghost.setAttribute("title", "Open this note and edit its summary");
          propertyCardCabinetSetText?.(ghost, "＋ Add summary");
          ghost.addEventListener?.("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            try { event?.stopPropagation?.(); } catch (_) {}
            cabinetBranchesOpenSummary(plugin, child.path, path);
          });
          row.appendChild(ghost);
        }
        list.appendChild(row);
      } catch (_) {}
    }
    container.appendChild(list);
    propertyCardCabinetBindBodyLinks?.(container, path, plugin);
  } catch (_) {}
}

function cabinetBranchesHandleBuilt(plugin) {
  try {
    if (!cabinetBranchesAnyMounted(plugin)) return 0;
    const mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    if (!plugin || !mounts || typeof mounts[Symbol.iterator] !== "function") return 0;
    const children = cabinetBranchesReadChildren(plugin, CABINET_BRANCHES_PATH);
    const digest = cabinetBranchesDigestOf(children);
    const stale = cabinetBranchesLastDigests.get(CABINET_BRANCHES_PATH) === null;
    const affected = [];
    for (const mount of Array.from(mounts)) {
      try {
        if (mount?.plugin !== plugin || cabinetBranchesPath(mount.path) !== CABINET_BRANCHES_PATH) continue;
        const last = mount.__bobBranchesLastDigest == null ? "" : String(mount.__bobBranchesLastDigest);
        if (stale || digest !== last) affected.push(mount);
      } catch (_) {}
    }
    let requested = 0;
    for (const mount of affected) {
      try {
        const ok = propertyCardCabinetRequestRepaint?.(mount.view, CABINET_BRANCHES_PATH, CABINET_BRANCHES_KIND) === true;
        if (!ok) continue;
        mount.__bobBranchesLastDigest = digest;
        requested += 1;
      } catch (_) {}
    }
    if (requested || !stale) cabinetBranchesLastDigests.set(CABINET_BRANCHES_PATH, digest);
    return requested;
  } catch (_) {
    return 0;
  }
}

function cabinetBranchesAnyMounted(plugin) {
  try {
    const mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    if (!plugin || !mounts || typeof mounts[Symbol.iterator] !== "function") return false;
    for (const mount of mounts) {
      try {
        if (mount?.plugin !== plugin) continue;
        if (cabinetBranchesPath(mount.path) === CABINET_BRANCHES_PATH) return true;
      } catch (_) {}
    }
  } catch (_) {}
  return false;
}

let cabinetBranchesRaf = 0;
const cabinetBranchesRafPlugins = new Set();

function cabinetBranchesCancelFrame() {
  if (!cabinetBranchesRaf) return;
  try {
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(cabinetBranchesRaf);
    else clearTimeout(cabinetBranchesRaf);
  } catch (_) {}
  cabinetBranchesRaf = 0;
}

function cabinetBranchesScheduleMountedReconcile(plugin) {
  try {
    if (!cabinetBranchesAnyMounted(plugin)) return false;
    cabinetBranchesRafPlugins.add(plugin);
    if (cabinetBranchesRaf) return true;
    const reconcile = () => {
      cabinetBranchesRaf = 0;
      const plugins = Array.from(cabinetBranchesRafPlugins);
      cabinetBranchesRafPlugins.clear();
      for (const item of plugins) {
        try { cabinetBranchesHandleBuilt(item); } catch (_) {}
      }
    };
    if (typeof requestAnimationFrame === "function") cabinetBranchesRaf = requestAnimationFrame(reconcile);
    else if (typeof setTimeout === "function") cabinetBranchesRaf = setTimeout(reconcile, 0);
    else reconcile();
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetBranchesClearMountDigests(plugin) {
  try {
    const mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    if (!mounts || typeof mounts[Symbol.iterator] !== "function") return false;
    for (const mount of Array.from(mounts)) {
      if (plugin && mount?.plugin !== plugin) continue;
      try { delete mount.__bobBranchesLastDigest; } catch (_) { mount.__bobBranchesLastDigest = undefined; }
    }
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetBranchesClearLastDigests() {
  try { cabinetBranchesLastDigests.clear(); } catch (_) {}
  try { cabinetBranchesWarmChildren.clear(); } catch (_) {}
  try { cabinetBranchesClearMountDigests(null); } catch (_) {}
  return true;
}

function cabinetBranchesResetForTests() {
  try { cabinetBranchesCancelFrame(); } catch (_) {}
  try { cabinetBranchesRafPlugins.clear(); } catch (_) {}
  return cabinetBranchesClearLastDigests();
}

function cabinetBranchesRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object" || typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetBranchesUnregister === "function") return plugin.cabinetBranchesUnregister;
    const provider = {
      derived: true,
      applies: (context) => cabinetBranchesAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetBranchesPaintKeyFor(plugin, path),
      onStackMounted: () => cabinetBranchesScheduleMountedReconcile(plugin),
      buildBody: ({ doc, path, container }) => cabinetBranchesBuildBody(plugin, { doc, path, container }),
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_BRANCHES_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    let onChangeRelease = null;
    let onBuiltRelease = null;
    try {
      onChangeRelease = plugin.navGroupsTreeOnChange?.(() => {
        cabinetBranchesLastDigests.set(CABINET_BRANCHES_PATH, null);
        cabinetBranchesClearMountDigests(plugin);
        plugin.navGroupsTreeScheduleWarm?.();
      }) || null;
    } catch (_) {}
    try {
      onBuiltRelease = plugin.navGroupsTreeOnBuilt?.(() => cabinetBranchesHandleBuilt(plugin)) || null;
    } catch (_) {}
    try {
      const metadataCache = plugin.app?.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        const ref = metadataCache.on("changed", () => cabinetBranchesScheduleMountedReconcile(plugin));
        if (ref) plugin.registerEvent?.(ref);
      }
    } catch (_) {}
    try {
      const vault = plugin.app?.vault;
      if (vault && typeof vault.on === "function") {
        for (const event of ["create", "delete", "rename"]) {
          const ref = vault.on(event, () => {
            if (typeof cabinetTreeRebuildSchedule === "function") {
              cabinetTreeRebuildSchedule(plugin, { forceRebuild: true });
            }
          });
          if (ref) plugin.registerEvent?.(ref);
        }
      }
    } catch (_) {}
    const release = () => {
      let ok = false;
      try { cabinetTreeRebuildClear?.(plugin); } catch (_) {}
      try { cabinetBranchesRafPlugins.delete(plugin); } catch (_) {}
      try { if (cabinetBranchesRafPlugins.size === 0) cabinetBranchesCancelFrame(); } catch (_) {}
      try { ok = unregister() === true; } catch (_) {}
      try { onChangeRelease?.(); } catch (_) {}
      try { onBuiltRelease?.(); } catch (_) {}
      if (ok) cabinetBranchesClearLastDigests();
      try { if (plugin.cabinetBranchesUnregister === release) plugin.cabinetBranchesUnregister = null; } catch (_) {}
      return ok;
    };
    plugin.cabinetBranchesUnregister = release;
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetBranchesTeardownPlugin(plugin) {
  try {
    const release = plugin?.cabinetBranchesUnregister;
    if (typeof release === "function") {
      plugin.cabinetBranchesUnregister = null;
      release();
    }
  } catch (_) {}
  try { propertyCardCabinetProvidersReleasePlugin?.(plugin); } catch (_) {}
}

class BobLedgerToolsCabinetBranchesMixin {
  setupCabinetBranches() {
    if (this.cabinetBranchesSetupDone === true) return false;
    this.cabinetBranchesSetupDone = true;
    try { cabinetBranchesRegisterProvider(this); } catch (_) {}
    return true;
  }

  teardownCabinetBranches() {
    this.cabinetBranchesSetupDone = false;
    try { cabinetBranchesTeardownPlugin(this); } catch (_) {}
    return true;
  }
}
