// Derived Prose cabinet (bob-cli-rz prose_cabinet): a passive content
// provider that lists direct child prose notes on area, project, and prose
// cards. No absorption claim, no Sync action, nothing hidden: extracted
// children's authored stubs in the parent stay visible and untouched. The
// label reuses the nav-groups ring label (prose title rule: title:, else
// alias, else stem); the dek is the child's one-line summary: from the
// metadata cache. Synchronous, never throws, never writes, never spawns bob.
const CABINET_PROSE_KIND = "prose";
const CABINET_PROSE_ELIGIBLE_SPECIES = Object.freeze(["area", "project", "prose"]);

// Last painted child digest per host path. `paintKey` and the OnBuilt repaint
// walk read it; a changed membership rebuilds the body. An unpainted or cold
// host counts as empty.
const cabinetProseLastDigests = new Map();

// Last warm child snapshot per host path. Any vault change invalidates the
// tree index until its next build; during that cold window a card that
// repaints (its own edit, a report refresh) keeps the children it last saw
// instead of dropping the cabinet and flashing it back after the build. A
// host never seen warm still gets no cabinet. Bounded; cleared on release.
const cabinetProseWarmChildren = new Map();
const CABINET_PROSE_WARM_LIMIT = 512;

function cabinetProseDigestOf(children, plugin) {
  try {
    if (!Array.isArray(children) || children.length === 0) return "";
    const parts = [];
    for (const child of children) {
      try {
        const path = child && typeof child.path === "string" ? child.path : "";
        if (!path) continue;
        let label = "";
        try {
          label = child && typeof child.label === "string" && child.label
            ? child.label
            : "";
        } catch (_) {
          label = "";
        }
        let dek = "";
        try {
          if (plugin && typeof cabinetProseChildDek === "function") {
            dek = cabinetProseChildDek(plugin, path) || "";
          }
        } catch (_) {
          dek = "";
        }
        try {
          parts.push(JSON.stringify([path, label, dek]));
        } catch (_) {
          parts.push(`${path}\u0000${label}\u0000${dek}`);
        }
      } catch (_) {}
    }
    return parts.join("\n");
  } catch (_) {
    return "";
  }
}

function cabinetProseReadChildren(plugin, path) {
  try {
    if (!plugin || typeof plugin.navGroupsTreeChildrenOf !== "function") return null;
    if (typeof path !== "string" || !path) return null;
    const children = plugin.navGroupsTreeChildrenOf(CABINET_PROSE_KIND, path);
    if (!Array.isArray(children)) {
      const snapshot = cabinetProseWarmChildren.get(path);
      return Array.isArray(snapshot) ? snapshot : null;
    }
    try {
      cabinetProseWarmChildren.delete(path);
      cabinetProseWarmChildren.set(path, children);
      while (cabinetProseWarmChildren.size > CABINET_PROSE_WARM_LIMIT) {
        cabinetProseWarmChildren.delete(cabinetProseWarmChildren.keys().next().value);
      }
    } catch (_) {}
    return children;
  } catch (_) {
    return null;
  }
}

function cabinetProseSummaryFor(count) {
  try {
    const total = Number(count);
    if (!Number.isInteger(total) || total < 0) return "Prose";
    return total === 1 ? "1 prose note" : `${total} prose notes`;
  } catch (_) {
    return "Prose";
  }
}

function cabinetProseMissingCount(plugin, children) {
  try {
    if (!Array.isArray(children)) return 0;
    let missing = 0;
    for (const child of children) {
      try {
        const childPath = child && typeof child.path === "string" ? child.path : "";
        if (!childPath) continue;
        if (!cabinetProseChildDek(plugin, childPath)) missing += 1;
      } catch (_) {}
    }
    return missing;
  } catch (_) {
    return 0;
  }
}

function cabinetProseAttentionFor(missing) {
  try {
    const total = Number(missing);
    if (!Number.isInteger(total) || total <= 0) return null;
    const title = total === 1
      ? "1 prose note needs a one-line summary"
      : `${total} prose notes need a one-line summary`;
    return { icon: "⚠", word: "no summary", count: total, title };
  } catch (_) {
    return null;
  }
}

function cabinetProseProblemsFor(missing) {
  try {
    const total = Number(missing);
    if (!Number.isInteger(total) || total <= 0) return "";
    return `summary-missing:${total}`;
  } catch (_) {
    return "";
  }
}

function cabinetProseOpenSummary(plugin, childPath, hostPath) {
  try {
    const target = typeof childPath === "string" ? childPath : "";
    if (!target || !plugin) return false;
    if (typeof plugin.apiNotebookOpenSummary === "function") {
      void plugin.apiNotebookOpenSummary(target, typeof hostPath === "string" ? hostPath : "");
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

// The provider applies result for one host card, or null when no cabinet
// applies. Synchronous over the warmed index only: a host never seen warm
// (cold index, no snapshot) or an empty ring returns null (no cabinet, no
// flash, nothing latched). A later cold window reuses the last warm snapshot.
function cabinetProseAppliesFor(plugin, context = {}) {
  try {
    const path = typeof context.path === "string" ? context.path : "";
    if (!path) return null;
    const species = String(context.species || "");
    if (!CABINET_PROSE_ELIGIBLE_SPECIES.includes(species)) return null;
    const children = cabinetProseReadChildren(plugin, path);
    if (!Array.isArray(children) || children.length === 0) return null;
    const digest = cabinetProseDigestOf(children, plugin);
    if (!digest) return null;
    cabinetProseLastDigests.set(path, digest);
    const missing = cabinetProseMissingCount(plugin, children);
    return {
      summary: cabinetProseSummaryFor(children.length),
      count: children.length,
      attention: cabinetProseAttentionFor(missing),
      problems: cabinetProseProblemsFor(missing),
    };
  } catch (_) {
    return null;
  }
}

// The paint key reflects the children `applies` and `buildBody` would use
// right now (warm ring, else the last warm snapshot), so it also serves as
// the card-signature digest for this derived cabinet. Pure: it records no
// painted digest; `applies` and `buildBody` do.
function cabinetProsePaintKeyFor(plugin, path) {
  try {
    const key = typeof path === "string" ? path : "";
    if (!key) return "prose-empty";
    const digest = cabinetProseDigestOf(cabinetProseReadChildren(plugin, key), plugin);
    return digest ? `prose:${digest.length}:${digest}` : "prose-empty";
  } catch (_) {
    return "prose-empty";
  }
}

function cabinetProseChildDek(plugin, childPath) {
  try {
    if (!plugin || typeof childPath !== "string" || !childPath) return "";
    const app = plugin.app;
    if (!app) return "";
    let file = null;
    try {
      file = app.vault && typeof app.vault.getAbstractFileByPath === "function"
        ? app.vault.getAbstractFileByPath(childPath)
        : null;
    } catch (_) {
      file = null;
    }
    if (!file) return "";
    let cache = null;
    try {
      cache = app.metadataCache && typeof app.metadataCache.getFileCache === "function"
        ? app.metadataCache.getFileCache(file)
        : null;
    } catch (_) {
      cache = null;
    }
    const frontmatter = cache && cache.frontmatter && typeof cache.frontmatter === "object" && !Array.isArray(cache.frontmatter)
      ? cache.frontmatter
      : {};
    const raw = frontmatter.summary;
    if (raw === null || raw === undefined) return "";
    if (typeof proseNoteCardOneLine === "function") {
      try {
        return proseNoteCardOneLine(raw) || "";
      } catch (_) {}
    }
    try {
      return String(raw).split(/\r?\n/, 1)[0].trim();
    } catch (_) {
      return "";
    }
  } catch (_) {
    return "";
  }
}

// The lazy provider body: one row per child from the same snapshot the
// applies result used. Plain text nodes plus internal links with hover
// preview; click and Mod-click open through the shared cabinet link binder.
// Fully synchronous, so no stale async build can attach after a note switch.
function cabinetProseBuildBody(plugin, options = {}) {
  try {
    const doc = options.doc || null;
    const container = options.container || null;
    const path = typeof options.path === "string" ? options.path : "";
    if (!plugin || !doc || !container || !path) return;
    while (container.firstChild) {
      try { container.removeChild(container.firstChild); } catch (_) { break; }
    }
    const children = cabinetProseReadChildren(plugin, path);
    if (!Array.isArray(children) || children.length === 0) {
      try {
        if (typeof propertyCardCabinetRenderFailureLine === "function") {
          const line = propertyCardCabinetRenderFailureLine(doc, "No prose notes yet");
          if (line) container.appendChild(line);
        }
      } catch (_) {}
      return;
    }
    cabinetProseLastDigests.set(path, cabinetProseDigestOf(children, plugin));
    const list = typeof propertyCardCabinetCreateEl === "function"
      ? propertyCardCabinetCreateEl(doc, "ul", "bob-cabinet-prose-list")
      : null;
    if (!list) return;
    for (const child of children) {
      try {
        const childPath = child && typeof child.path === "string" ? child.path : "";
        if (!childPath) continue;
        const label = child && typeof child.label === "string" && child.label
          ? child.label
          : childPath.split("/").pop().replace(/\.md$/i, "");
        const row = doc.createElement("li");
        try { row.setAttribute("class", "bob-cabinet-prose-row"); } catch (_) {}
        const link = doc.createElement("a");
        try {
          link.setAttribute("class", "internal-link");
          link.setAttribute("data-href", childPath);
          link.setAttribute("href", childPath);
        } catch (_) {}
        try {
          if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(link, label);
          else link.textContent = label;
        } catch (_) {}
        try { row.appendChild(link); } catch (_) {}
        const dek = cabinetProseChildDek(plugin, childPath);
        if (dek) {
          try {
            const dekEl = doc.createElement("span");
            try { dekEl.setAttribute("class", "bob-cabinet-prose-dek"); } catch (_) {}
            try {
              if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(dekEl, ` — ${dek}`);
              else dekEl.textContent = ` — ${dek}`;
            } catch (_) {}
            row.appendChild(dekEl);
          } catch (_) {}
        } else {
          try {
            const ghost = doc.createElement("button");
            try { ghost.setAttribute("class", "bob-cabinet-prose-add-summary"); } catch (_) {}
            try { ghost.setAttribute("type", "button"); } catch (_) {}
            try { ghost.setAttribute("aria-label", `Add summary to ${label}`); } catch (_) {}
            try { ghost.setAttribute("title", "Open this prose note and edit its summary"); } catch (_) {}
            try {
              if (typeof propertyCardCabinetSetText === "function") propertyCardCabinetSetText(ghost, "＋ Add summary");
              else ghost.textContent = "＋ Add summary";
            } catch (_) {}
            try {
              ghost.addEventListener?.("click", (event) => {
                try { event?.preventDefault?.(); } catch (_) {}
                try { event?.stopPropagation?.(); } catch (_) {}
                cabinetProseOpenSummary(plugin, childPath, path);
              });
            } catch (_) {}
            row.appendChild(ghost);
          } catch (_) {}
        }
        try { list.appendChild(row); } catch (_) {}
      } catch (_) {}
    }
    try { container.appendChild(list); } catch (_) {}
    try {
      if (typeof propertyCardCabinetBindBodyLinks === "function") {
        propertyCardCabinetBindBodyLinks(container, path, plugin);
      }
    } catch (_) {}
  } catch (_) {}
}

// Walk registered cabinet mounts on eligible hosts and request a repaint
// wherever the current child digest differs from that mount's last painted
// one. Reconciliation success is tracked per mounted view/stack so one
// sibling's synchronous repaint cannot acknowledge another mount's state.
// Determine affected mounts before callbacks mutate state; a failed repaint
// keeps its own digest stale for retry. Creating, renaming, or reparenting
// a prose note therefore repaints every mounted view of both the old and
// the new parent cards; a cold first paint gains its cabinet once the index
// warms. A repeated built with no visible change requests nothing. Never
// throws.
function cabinetProseHandleBuilt(plugin) {
  try {
    if (!plugin) return 0;
    let mounts = null;
    try {
      mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    } catch (_) {
      mounts = null;
    }
    if (!mounts || typeof mounts[Symbol.iterator] !== "function") return 0;
    const snapshot = Array.from(mounts);
    const pathCurrent = new Map();
    const pathStale = new Map();
    try {
      for (const mount of snapshot) {
        try {
          if (!mount || mount.plugin !== plugin) continue;
          const mountPath = typeof mount.path === "string" ? mount.path : "";
          if (!mountPath || pathStale.has(mountPath)) continue;
          let stale = false;
          try {
            stale = cabinetProseLastDigests.has(mountPath)
              && cabinetProseLastDigests.get(mountPath) === null;
          } catch (_) {
            stale = false;
          }
          pathStale.set(mountPath, stale === true);
        } catch (_) {}
      }
    } catch (_) {}
    const affected = [];
    for (const mount of snapshot) {
      try {
        if (!mount || mount.plugin !== plugin) continue;
        const mountPath = typeof mount.path === "string" ? mount.path : "";
        if (!mountPath) continue;
        let digest;
        if (pathCurrent.has(mountPath)) {
          digest = pathCurrent.get(mountPath);
        } else {
          let current = null;
          try {
            current = cabinetProseReadChildren(plugin, mountPath);
          } catch (_) {
            current = null;
          }
          try {
            digest = cabinetProseDigestOf(current, plugin);
          } catch (_) {
            digest = "";
          }
          if (digest == null) digest = "";
          else digest = String(digest);
          pathCurrent.set(mountPath, digest);
        }
        let stale = false;
        try {
          stale = pathStale.get(mountPath) === true;
        } catch (_) {
          stale = false;
        }
        if (stale) {
          affected.push({ mount, mountPath, digest });
          continue;
        }
        let lastForMount;
        try {
          lastForMount = Object.prototype.hasOwnProperty.call(mount, "__bobProseLastDigest")
            ? mount.__bobProseLastDigest
            : undefined;
        } catch (_) {
          lastForMount = undefined;
        }
        const normLast = lastForMount === undefined || lastForMount === null ? "" : String(lastForMount);
        if (digest === normLast) continue;
        affected.push({ mount, mountPath, digest });
      } catch (_) {}
    }
    if (!affected.length) return 0;
    let requested = 0;
    const succeededPaths = new Map();
    for (const item of affected) {
      let ok = false;
      try {
        if (typeof propertyCardCabinetRequestRepaint === "function") {
          ok = propertyCardCabinetRequestRepaint(item.mount.view, item.mountPath, CABINET_PROSE_KIND) === true;
        }
      } catch (_) {
        ok = false;
      }
      if (ok) {
        requested += 1;
        try {
          item.mount.__bobProseLastDigest = item.digest;
        } catch (_) {}
        if (!succeededPaths.has(item.mountPath)) succeededPaths.set(item.mountPath, item.digest);
      }
    }
    try {
      for (const entry of succeededPaths) {
        try {
          const path = entry[0];
          const digest = entry[1];
          if (digest) cabinetProseLastDigests.set(path, digest);
          else cabinetProseLastDigests.delete(path);
        } catch (_) {}
      }
    } catch (_) {}
    return requested;
  } catch (_) {
    return 0;
  }
}

function cabinetProseScheduleMountedReconcile(plugin) {
  try {
    const reconcile = () => {
      try { cabinetProseHandleBuilt(plugin); } catch (_) {}
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(reconcile);
      return true;
    }
    if (typeof setTimeout === "function") {
      setTimeout(reconcile, 0);
      return true;
    }
    reconcile();
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetProseClearMountDigests(plugin) {
  try {
    let mounts = null;
    try {
      mounts = typeof propertyCardCabinetMounts !== "undefined" ? propertyCardCabinetMounts : null;
    } catch (_) {
      mounts = null;
    }
    if (!mounts || typeof mounts[Symbol.iterator] !== "function") return false;
    for (const mount of Array.from(mounts)) {
      try {
        if (plugin && mount && mount.plugin !== plugin) continue;
        if (mount && Object.prototype.hasOwnProperty.call(mount, "__bobProseLastDigest")) {
          try {
            delete mount.__bobProseLastDigest;
          } catch (_) {
            try {
              mount.__bobProseLastDigest = undefined;
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetProseClearLastDigests() {
  try { cabinetProseLastDigests.clear(); } catch (_) {}
  try { cabinetProseWarmChildren.clear(); } catch (_) {}
  try { cabinetProseClearMountDigests(null); } catch (_) {}
  return true;
}

function cabinetProseResetForTests() {
  return cabinetProseClearLastDigests();
}

// Register the prose provider for one plugin instance. Idempotent per
// plugin; the release unregisters the provider slot and both tree
// subscriptions. Never throws.
function cabinetProseRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetProseUnregister === "function") return plugin.cabinetProseUnregister;
    const provider = {
      // Derived: no stored catalog backs this cabinet, so card signatures
      // fold in its paint key (propertyCardCabinetDerivedDigest).
      derived: true,
      applies: (context) => cabinetProseAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetProsePaintKeyFor(plugin, path),
      // The tree can finish its first build while a card is being assembled,
      // before the stack enters the mount registry. Reconcile once the stack
      // is registered so that build notification cannot be lost in that gap.
      onStackMounted: () => cabinetProseScheduleMountedReconcile(plugin),
      buildBody: ({ doc, path, view, component, container, readingScope }) => {
        cabinetProseBuildBody(plugin, { doc, path, view, component, container, readingScope });
      },
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_PROSE_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    let onChangeRelease = null;
    let onBuiltRelease = null;
    try {
      if (typeof plugin.navGroupsTreeOnChange === "function") {
        onChangeRelease = plugin.navGroupsTreeOnChange(() => {
          try {
            // A card can repaint while the index is cold and temporarily lose
            // this derived cabinet. Mark every known host stale so the next
            // completed build restores it even when membership is unchanged.
            for (const path of cabinetProseLastDigests.keys()) {
              cabinetProseLastDigests.set(path, null);
            }
            try {
              cabinetProseClearMountDigests(plugin);
            } catch (_) {}
            if (typeof plugin.navGroupsTreeScheduleWarm === "function") plugin.navGroupsTreeScheduleWarm();
          } catch (_) {}
        });
      }
    } catch (_) {
      onChangeRelease = null;
    }
    try {
      if (typeof plugin.navGroupsTreeOnBuilt === "function") {
        onBuiltRelease = plugin.navGroupsTreeOnBuilt(() => cabinetProseHandleBuilt(plugin));
      }
    } catch (_) {
      onBuiltRelease = null;
    }
    // The tree index intentionally ignores metadata that does not change
    // membership or a note's label. A Prose row also displays the child's
    // summary, so reconcile mounted bodies on metadata changes even when the
    // index generation stays the same. If the index is cold, its OnBuilt
    // callback will reconcile once the current snapshot is ready.
    // Vault creates can race the metadata cache: the first warm may build
    // before the new file's frontmatter resolves, so retry on a short delay.
    const scheduleDelayedReconcile = (delays, forceRebuild = false) => {
      try {
        for (const delay of delays) {
          setTimeout(() => {
            try {
              // A vault create can win its race with frontmatter parsing: the
              // first warm builds stale and marks itself fresh, so later
              // reconciles see no change. Force a rebuild on the retry path
              // so the new file's parent link resolves once cached.
              if (forceRebuild) {
                try { plugin.navGroupsTreeBumpGeneration?.(); } catch (_) {}
              }
              if (typeof plugin.navGroupsTreeTablesFresh === "function"
                && plugin.navGroupsTreeTablesFresh() !== true) {
                plugin.navGroupsTreeScheduleWarm?.();
              } else if (forceRebuild) {
                try { plugin.navGroupsTreeScheduleWarm?.(); } catch (_) {}
              }
              cabinetProseScheduleMountedReconcile(plugin);
            } catch (_) {}
          }, delay);
        }
      } catch (_) {}
    };
    try {
      const metadataCache = plugin.app?.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        const ref = metadataCache.on("changed", () => {
          try {
            if (typeof plugin.navGroupsTreeTablesFresh === "function"
              && plugin.navGroupsTreeTablesFresh() !== true) {
              plugin.navGroupsTreeScheduleWarm?.();
              scheduleDelayedReconcile([800]);
              return;
            }
            cabinetProseScheduleMountedReconcile(plugin);
            scheduleDelayedReconcile([800]);
          } catch (_) {}
        });
        if (ref) plugin.registerEvent?.(ref);
      }
    } catch (_) {}
    try {
      const vault = plugin.app?.vault;
      if (vault && typeof vault.on === "function") {
        for (const event of ["create", "delete", "rename"]) {
          try {
            const ref = vault.on(event, () => {
              if (typeof cabinetTreeRebuildSchedule === "function") {
                cabinetTreeRebuildSchedule(plugin, { forceRebuild: true });
              } else {
                scheduleDelayedReconcile([1200], true);
              }
            });
            if (ref) plugin.registerEvent?.(ref);
          } catch (_) {}
        }
      }
    } catch (_) {}
    const release = () => {
      let ok = false;
      try { cabinetTreeRebuildClear?.(plugin); } catch (_) {}
      try { ok = unregister() === true; } catch (_) {}
      try {
        if (typeof onChangeRelease === "function") onChangeRelease();
      } catch (_) {}
      try {
        if (typeof onBuiltRelease === "function") onBuiltRelease();
      } catch (_) {}
      // A later plugin generation can mount a host while the tree index is
      // cold. Its OnBuilt repaint must not mistake a prior generation's
      // digest for content that this mount has already painted.
      if (ok) cabinetProseClearLastDigests();
      try {
        if (plugin.cabinetProseUnregister === release) plugin.cabinetProseUnregister = null;
      } catch (_) {}
      return ok;
    };
    try {
      plugin.cabinetProseUnregister = release;
    } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetProseTeardownPlugin(plugin) {
  try {
    if (plugin && typeof plugin.cabinetProseUnregister === "function") {
      const release = plugin.cabinetProseUnregister;
      plugin.cabinetProseUnregister = null;
      try { release(); } catch (_) {}
    }
  } catch (_) {}
  try {
    if (plugin && typeof propertyCardCabinetProvidersReleasePlugin === "function") {
      propertyCardCabinetProvidersReleasePlugin(plugin);
    }
  } catch (_) {}
}

class BobLedgerToolsCabinetProseMixin {
  setupCabinetProse() {
    if (this.cabinetProseSetupDone === true) return false;
    this.cabinetProseSetupDone = true;
    try {
      if (typeof cabinetProseRegisterProvider === "function") cabinetProseRegisterProvider(this);
    } catch (_) {}
    return true;
  }

  teardownCabinetProse() {
    this.cabinetProseSetupDone = false;
    try {
      if (typeof cabinetProseTeardownPlugin === "function") cabinetProseTeardownPlugin(this);
    } catch (_) {}
    return true;
  }
}
