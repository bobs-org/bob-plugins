// Track Card build fragment (bob-cli-tz track_card): rail, card element,
// foot adapter, stored-header claims, and mount/signature helpers. Same script
// scope as the host core; installed as BobLedgerToolsTrackCardBuildMixin.
class BobLedgerToolsTrackCardBuildMixin {
  trackCardLiveRegionHost(scope) {
    try { return scope?.closest?.(".markdown-source-view") || scope || null; } catch (_) { return scope || null; }
  }

  trackCardEnsureLiveRegion(card, sourcePath, doc, scope) {
    try {
      const path = trackCardPath(sourcePath);
      const host = this.trackCardLiveRegionHost(scope) || card;
      if (!card || !path || !host || typeof doc?.createElement !== "function") return null;
      if (!(this.trackCardMountedLiveRegions instanceof Map)) this.trackCardMountedLiveRegions = new Map();
      let mounted = this.trackCardMountedLiveRegions.get(host);
      if (mounted && mounted.path !== path) {
        try { mounted.region?.remove?.(); } catch (_) {}
        this.trackCardMountedLiveRegions.delete(host);
        mounted = null;
      }
      if (!mounted) {
        const region = doc.createElement("span");
        region.setAttribute("class", "bob-track-card-live-region bob-track-card-visually-hidden");
        region.setAttribute("aria-live", "polite");
        region.setAttribute("aria-atomic", "true");
        mounted = { path, card, host, region };
        this.trackCardMountedLiveRegions.set(host, mounted);
      }
      mounted.card = card;
      if (mounted.region?.parentNode !== host) host.appendChild?.(mounted.region);
      return mounted.region || null;
    } catch (_) {
      return null;
    }
  }

  trackCardReleaseLiveRegionsForScope(scope, sourcePath = "") {
    try {
      const regions = this.trackCardMountedLiveRegions;
      if (!(regions instanceof Map)) return 0;
      const host = this.trackCardLiveRegionHost(scope);
      const path = trackCardPath(sourcePath);
      let removed = 0;
      for (const [mountedHost, mounted] of regions) {
        if (host && mountedHost !== host) continue;
        if (path && mounted.path !== path) continue;
        try { mounted.region?.remove?.(); } catch (_) {
          try { mounted.region?.parentNode?.removeChild?.(mounted.region); } catch (_) {}
        }
        regions.delete(mountedHost);
        removed += 1;
      }
      return removed;
    } catch (_) {
      return 0;
    }
  }

  trackCardReleaseAllLiveRegions() {
    return this.trackCardReleaseLiveRegionsForScope(null);
  }

  trackCardAnnounceSyncOutcome(sourcePath, label, succeeded) {
    try {
      const path = trackCardPath(sourcePath);
      const noun = String(label || "track").trim() || "track";
      const message = succeeded ? `${noun} refreshed` : `Couldn't refresh ${noun}`;
      for (const mounted of this.trackCardMountedLiveRegions?.values?.() || []) {
        if (mounted.path === path && mounted.region) mounted.region.textContent = message;
      }
      return message;
    } catch (_) {
      return "";
    }
  }

  trackCardRailStepItem(stop, direction, model) {
    if (!stop || typeof stop.path !== "string" || !stop.path) return null;
    const label = stop.label || stop.path;
    const tooltip = typeof albumChoiceHoverTitle === "function"
      ? albumChoiceHoverTitle(label, stop.description, stop.count, model?.plural, model?.singular)
      : "";
    return {
      label,
      shortLabel: label,
      ariaLabel: `${direction === "prev" ? "Previous" : "Next"} track: ${label}`,
      target: stop.path.replace(/\.md$/i, ""),
      state: this.trackCardVaultHas(stop.path) ? "exists" : "ghost",
      tooltip: tooltip || undefined,
      ghostReason: this.trackCardVaultHas(stop.path)
        ? null
        : `${stop.label || stop.path} is not in the vault — run Sync albums to generate it`,
    };
  }

  trackCardRailSpec(model, doc) {
    try {
      if (!model || !model.ring) return null;
      const ring = model.ring;
      const onNavigate = (direction, item, event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        void this.trackCardOpenPath(item?.target ? `${item.target}.md` : "", model.path, event);
      };
      const prev = ring.prev ? this.trackCardRailStepItem(ring.prev, "prev", model) : null;
      const next = ring.next ? this.trackCardRailStepItem(ring.next, "next", model) : null;
      const parentTrack = model.parentTrack && typeof model.parentTrack === "object" ? model.parentTrack : null;
      const parentTarget = parentTrack?.path || model.albumPath || "";
      const parentLabel = parentTrack && typeof parentTrack.label === "string" && parentTrack.label.trim()
        ? parentTrack.label.trim()
        : (model.albumTitle || "Album");
      const parent = {
        label: parentTrack ? parentLabel
          : model.ring && Number.isInteger(model.ring.position) && Number.isInteger(model.ring.size)
            ? `${model.albumTitle || "Album"} · ${model.ring.position} of ${model.ring.size}`
            : (model.albumTitle || "Album"),
        shortLabel: parentTrack ? "↑"
          : model.ring && Number.isInteger(model.ring.position) && Number.isInteger(model.ring.size)
            ? `${model.ring.position}/${model.ring.size}`
            : (model.albumTitle || "Album"),
        target: String(parentTarget).replace(/\.md$/i, ""),
        state: "exists",
        ariaLabel: parentTrack
          ? `Open parent track: ${parentLabel}`
          : model.ring && Number.isInteger(model.ring.position) && Number.isInteger(model.ring.size)
            ? `Open ${model.albumTitle || "album"}; this track is ${model.ring.position} of ${model.ring.size} in ${model.fieldLabel || "its field"}`
          : `Open ${model.albumTitle || "album"}`,
        tooltip: parentTrack
          ? `Parent track · ${parentLabel}`
          : model.ring && Number.isInteger(model.ring.position) && Number.isInteger(model.ring.size)
            ? `${model.albumTitle || "Album"} · ${model.ring.position} of ${model.ring.size} in ${model.fieldLabel || "field"}`
          : (model.albumTitle || "Album"),
      };
      let group = null;
      try {
        const answer = typeof navGroupsTrackResolve === "function"
          ? navGroupsTrackResolve(this, { path: model.path })
          : null;
        if (answer && answer.ok === true && answer.group) {
          const arm = (stop, side) => {
            if (!stop) return null;
            return {
              groupLabel: stop.groupLabel || "",
              landingLabel: stop.landingLabel || "",
              shortLabel: stop.shortLabel || stop.landingLabel || "",
              target: String(stop.target || ""),
              state: stop.state === "exists" ? "exists" : "ghost",
              ghostReason: stop.ghostReason || null,
              wraps: stop.wraps === true,
              tooltip: side === "prev"
                ? `[N · previous field: ${stop.groupLabel || ""}${stop.landingLabel ? ` → ${stop.landingLabel}` : ""}`
                : `]N · next field: ${stop.groupLabel || ""}${stop.landingLabel ? ` → ${stop.landingLabel}` : ""}`,
              ariaLabel: side === "prev"
                ? `Previous field group: ${stop.groupLabel || ""}`
                : `Next field group: ${stop.groupLabel || ""}`,
            };
          };
          const prev = arm(answer.prevGroup, "prev");
          const next = arm(answer.nextGroup, "next");
          const sameStop = Boolean(prev && next && prev.target === next.target
            && prev.groupLabel === next.groupLabel);
          if (sameStop) {
            group = {
              label: `Track fields for ${model.albumTitle || "album"}`,
              single: {
                ...next,
                tooltip: `Jump to the ${next.groupLabel} tracklist`,
                ariaLabel: `Open the ${next.groupLabel} tracklist`,
                wraps: false,
              },
              onActivate: (direction, item, event) => {
                try { event?.stopPropagation?.(); } catch (_) {}
                try { event?.preventDefault?.(); } catch (_) {}
                void this.trackCardOpenPath(item?.target ? `${item.target}.md` : "", model.path, event);
              },
            };
          } else if (prev || next) {
            group = {
              label: `Track fields for ${model.albumTitle || "album"}`,
              prev,
              next,
              onActivate: (direction, item, event) => {
                try { event?.stopPropagation?.(); } catch (_) {}
                try { event?.preventDefault?.(); } catch (_) {}
                void this.trackCardOpenPath(item?.target ? `${item.target}.md` : "", model.path, event);
              },
            };
          }
        }
      } catch (_) {
        group = null;
      }
      void doc;
      const spec = { prev, parent, next, onNavigate };
      if (group) spec.group = group;
      if (!prev && !parent && !next && !group) return null;
      return spec;
    } catch (_) {
      return null;
    }
  }

  // The single-flight sync snapshot for the provenance slot: "running" while a
  // flight is queued or running, "failed" after a failed attempt settles with
  // no flight running, else "idle". Reads album state only; never spawns bob.
  trackCardSyncSnapshot() {
    try {
      const state = typeof this.albumReportState === "function" ? this.albumReportState() : null;
      const running = Boolean(this.albumSyncFlight)
        || Boolean(this.albumSyncBusy)
        || Boolean(state && state.syncBusy);
      if (running) return "running";
      if (Boolean(this.albumSyncTrailing) || Boolean(this.albumSyncDebounceTimer)) return "running";
      if (state && state.syncError) return "failed";
      return "idle";
    } catch (_) {
      return "idle";
    }
  }

  trackCardProvenanceFor(model) {
    try {
      if (typeof trackCardProvenanceSlot !== "function") return null;
      return trackCardProvenanceSlot({
        state: model?.state,
        sync: this.trackCardSyncSnapshot(),
        plural: model?.plural,
        fieldLabel: model?.fieldLabel,
        choice: model?.label,
      });
    } catch (_) {
      return null;
    }
  }

  trackCardDekChip(doc, chip, onLink) {
    try {
      const text = chip && typeof chip.text === "string" ? chip.text.trim() : "";
      if (!text) return null;
      const target = chip && typeof chip.target === "string" ? chip.target.trim() : "";
      if (target && typeof doc.createElement === "function") {
        const link = doc.createElement("a");
        link.setAttribute("class", "bob-track-card-dek-chip-link");
        link.setAttribute("data-href", target);
        link.setAttribute("href", target);
        if (typeof link.appendChild === "function" && typeof doc.createTextNode === "function") {
          link.appendChild(doc.createTextNode(text));
        } else {
          link.textContent = text;
        }
        if (typeof link.addEventListener === "function" && typeof onLink === "function") {
          link.addEventListener("click", (event) => {
            try { event?.preventDefault?.(); } catch (_) {}
            void onLink(target, event);
          });
          link.addEventListener("auxclick", (event) => {
            if (event?.button !== 1) return;
            try { event?.preventDefault?.(); } catch (_) {}
            void onLink(target, event);
          });
        }
        return link;
      }
      const node = doc.createElement("span");
      node.setAttribute("class", "bob-track-card-dek-chip");
      if (typeof node.appendChild === "function" && typeof doc.createTextNode === "function") {
        node.appendChild(doc.createTextNode(text));
      } else {
        node.textContent = text;
      }
      return node;
    } catch (_) {
      return null;
    }
  }

  // The dek row: data-driven chips plus one provenance slot, or the quiet
  // teaching strip on an empty track. Links route through onLink so modifier
  // keys keep jump history; buttons run the single-flight sync or Restore.
  trackCardBuildDek(doc, model, options = {}) {
    try {
      if (!doc || typeof doc.createElement !== "function") return null;
      const row = doc.createElement("div");
      row.setAttribute("class", "bob-track-card-dek");
      const isSubtrack = Array.isArray(model?.ancestors) && model.ancestors.length > 0;
      if (isSubtrack) {
        const context = doc.createElement("span");
        context.setAttribute("class", "bob-track-card-subtrack-context");
        if (typeof context.appendChild === "function" && typeof doc.createTextNode === "function") {
          context.appendChild(doc.createTextNode("here · in subtracks"));
        } else {
          context.textContent = "here · in subtracks";
        }
        row.appendChild(context);
      }
      if (model?.isEmpty === true) {
        const strip = doc.createElement("span");
        strip.setAttribute("class", "bob-track-card-empty");
        const text = String(model.emptyStrip || "").trim();
        if (typeof strip.appendChild === "function" && typeof doc.createTextNode === "function") {
          strip.appendChild(doc.createTextNode(text));
        } else {
          strip.textContent = text;
        }
        row.appendChild(strip);
      } else {
        const chips = Array.isArray(model?.chips) ? model.chips : [];
        let first = true;
        if (isSubtrack && chips.length) {
          const sep = doc.createElement("span");
          sep.setAttribute("class", "bob-track-card-dek-sep");
          sep.setAttribute("aria-hidden", "true");
          if (typeof sep.appendChild === "function" && typeof doc.createTextNode === "function") {
            sep.appendChild(doc.createTextNode("·"));
          } else {
            sep.textContent = "·";
          }
          row.appendChild(sep);
        }
        for (const chip of chips) {
          if (!first) {
            const sep = doc.createElement("span");
            sep.setAttribute("class", "bob-track-card-dek-sep");
            sep.setAttribute("aria-hidden", "true");
            if (typeof sep.appendChild === "function" && typeof doc.createTextNode === "function") {
              sep.appendChild(doc.createTextNode("·"));
            } else {
              sep.textContent = "·";
            }
            row.appendChild(sep);
          }
          first = false;
          const node = this.trackCardDekChip(doc, chip, options.onLink);
          if (node) row.appendChild(node);
        }
      }
      const provenance = this.trackCardProvenanceFor(model);
      if (!provenance || provenance.kind === "edited") return row;
      const slot = doc.createElement("span");
      slot.setAttribute("class", "bob-track-card-provenance");
      slot.setAttribute("data-provenance", provenance.kind);
      if (provenance.description) slot.setAttribute("title", provenance.description);
      const cue = doc.createElement("span");
      cue.setAttribute("class", "bob-track-card-provenance-text");
      cue.setAttribute("aria-hidden", provenance.action ? "false" : "true");
      if (typeof cue.appendChild === "function" && typeof doc.createTextNode === "function") {
        cue.appendChild(doc.createTextNode(`${provenance.kind === "generated" ? "◇ " : ""}${provenance.text}`));
      } else {
        cue.textContent = `${provenance.kind === "generated" ? "◇ " : ""}${provenance.text}`;
      }
      slot.appendChild(cue);
      if (provenance.description) {
        const note = doc.createElement("span");
        note.setAttribute("class", "bob-track-card-visually-hidden");
        if (typeof note.appendChild === "function" && typeof doc.createTextNode === "function") {
          note.appendChild(doc.createTextNode(provenance.description));
        } else {
          note.textContent = provenance.description;
        }
        slot.appendChild(note);
      }
      if ((provenance.action === "refresh" || provenance.action === "retry") && typeof options.onSync === "function") {
        const run = doc.createElement("button");
        run.type = "button";
        run.setAttribute("class", "bob-track-card-provenance-action");
        const label = provenance.action === "retry" ? "Retry" : "Refresh";
        if (typeof run.appendChild === "function" && typeof doc.createTextNode === "function") {
          run.appendChild(doc.createTextNode(label));
        } else {
          run.textContent = label;
        }
        run.setAttribute("aria-label", provenance.action === "retry" ? "Retry the albums sync" : "Refresh this track now");
        if (typeof run.addEventListener === "function") {
          run.addEventListener("click", (event) => {
            try { event.preventDefault?.(); event.stopPropagation?.(); } catch (_) {}
            void options.onSync(provenance.action);
          });
        }
        slot.appendChild(run);
      }
      row.appendChild(slot);
      return row;
    } catch (_) {
      return null;
    }
  }

  async trackCardCopyCapture(model, event) {
    try {
      const draft = String(model?.captureDraft || "").trim();
      if (!draft) {
        try { new Notice("The capture route is unavailable."); } catch (_) {}
        return { ok: false, reason: "missing draft" };
      }
      const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== "function") {
        try { new Notice("Clipboard is unavailable."); } catch (_) {}
        return { ok: false, reason: "clipboard is unavailable" };
      }
      await clipboard.writeText(draft);
      const label = String(model?.label || "").trim();
      try { new Notice(`Copied capture draft${label ? ` for ${label}` : ""}: ${draft.replace(/\n/g, " + ")}.`); } catch (_) {}
      return { ok: true, value: draft };
    } catch (_) {
      try { new Notice("Could not copy the capture draft."); } catch (_) {}
      return { ok: false, reason: "clipboard write failed" };
    }
  }

  async trackCardOpenChoiceDescription(model, event) {
    try {
      const albumPath = String(model?.albumPath || "").trim();
      const field = String(model?.field || "").trim();
      const value = String(model?.value || "").trim();
      if (!albumPath || !field || !value) {
        try { new Notice("Could not open the choice description."); } catch (_) {}
        return { ok: false, reason: "missing track" };
      }
      if (typeof this.albumSchemaOpenChoiceDescription === "function") {
        return await this.albumSchemaOpenChoiceDescription(albumPath, field, value);
      }
      if (typeof albumSchemaOpenChoiceDescription === "function") {
        return await albumSchemaOpenChoiceDescription(albumPath, field, value);
      }
    } catch (_) {}
    try { new Notice("Could not open the choice description."); } catch (_) {}
    return { ok: false, reason: "open failed" };
  }

  async trackCardOpenSchemaAt(model, event) {
    try {
      const albumPath = String(model?.albumPath || "").trim();
      const field = String(model?.field || "").trim();
      if (!albumPath || !field) {
        try { new Notice("Could not open the Schema Card."); } catch (_) {}
        return { ok: false, reason: "missing track" };
      }
      const choice = String(model?.value || "").trim();
      if (typeof this.openAlbumSchemaEntry === "function") {
        return await this.openAlbumSchemaEntry({ filePath: albumPath, field, choice });
      }
      if (typeof this.openAlbumSchemaCard === "function") {
        return await this.openAlbumSchemaCard(null, albumPath, { field, choice });
      }
    } catch (_) {}
    try { new Notice("Could not open the Schema Card."); } catch (_) {}
    return { ok: false, reason: "open failed" };
  }

  async trackCardRunSync(action, sourcePath = "") {
    const path = trackCardPath(sourcePath);
    const modelAtStart = path ? this.trackCardModelFor?.(path) : null;
    const syncWasRunning = this.trackCardSyncSnapshot?.() === "running";
    const announceToken = modelAtStart && (modelAtStart.state === "stale" || modelAtStart.state === "missing")
      && typeof this.apiAlbumSync === "function" && !syncWasRunning && !this.trackCardOutcomeFlight
      ? {}
      : null;
    if (announceToken) this.trackCardOutcomeFlight = announceToken;
    const label = modelAtStart?.title || modelAtStart?.label || "track";
    let succeeded = false;
    try {
      if (typeof this.apiAlbumSync !== "function") {
        try { new Notice("Sync is unavailable."); } catch (_) {}
        return { ok: false, reason: "sync unavailable" };
      }
      // apiAlbumSync is single-flight: a running sync returns its flight.
      const result = await this.apiAlbumSync({ automatic: action !== "manual" });
      succeeded = Boolean(result && result.ok !== false);
      try { this.scheduleTrackCardRefresh?.(); } catch (_) {}
      return { ok: succeeded, result };
    } catch (error) {
      try { new Notice("The albums sync failed."); } catch (_) {}
      try { this.scheduleTrackCardRefresh?.(); } catch (_) {}
      return { ok: false, reason: error?.message || "sync failed" };
    } finally {
      if (announceToken) {
        try { this.trackCardAnnounceSyncOutcome?.(path, label, succeeded); } catch (_) {}
        if (this.trackCardOutcomeFlight === announceToken) this.trackCardOutcomeFlight = null;
      }
    }
  }

  trackCardBuildEl(doc, model, options = {}) {
    try {
      if (!doc || typeof doc.createElement !== "function" || typeof doc.createTextNode !== "function") return null;
      if (!model || model.kind !== TRACK_CARD_HOST_KIND || !String(model.title || "").trim()) return null;
      if (typeof propertyCardBuildTitleBlock !== "function") return null;
      const card = doc.createElement("section");
      card.setAttribute("class", "bob-track-card-surface bob-track-card bob-property-card");
      card.setAttribute(TRACK_CARD_MOUNT_ATTR, model.path);
      const depth = Array.isArray(model.ancestors) ? model.ancestors.length : 0;
      if (depth > 0) card.setAttribute("data-track-depth", String(depth));
      try {
        const hue = typeof trackCardAlbumHue === "function" ? trackCardAlbumHue(this, model) : "";
        trackCardApplyHue(card, null, hue);
      } catch (_) {}
      try { propertyCardApplyIdentity?.(card, { kind: TRACK_CARD_HOST_KIND, title: model.title }); } catch (_) {}
      const provenance = this.trackCardProvenanceFor(model);
      const edited = Boolean(provenance && provenance.kind === "edited");
      const subtitleText = String(model.description || "").trim();
      const block = propertyCardBuildTitleBlock(doc, {
        kind: TRACK_CARD_HOST_KIND,
        title: model.title,
        kicker: Array.isArray(model.kicker) ? model.kicker : [],
        tile: { emoji: model.emoji, tabStop: model.tabStop },
        subtitle: subtitleText,
        pill: edited ? { text: provenance.text, tone: "solid" } : undefined,
        onLink: (target, event) => { void this.trackCardOpenPath(target, model.path, event); },
      });
      if (!block) return null;
      if (block.subtitle && subtitleText) {
        try { block.subtitle.setAttribute("title", subtitleText); } catch (_) {}
      }
      try {
        if (!subtitleText && typeof trackCardCanAddDescription === "function"
          && trackCardCanAddDescription(model, this)) {
          const ghost = doc.createElement("button");
          ghost.type = "button";
          ghost.setAttribute("class", "bob-track-card-add-description");
          ghost.setAttribute("aria-label", "Add description");
          ghost.setAttribute("title", "Add a description for this choice");
          if (typeof ghost.appendChild === "function") ghost.appendChild(doc.createTextNode("＋ Add description"));
          else ghost.textContent = "＋ Add description";
          if (typeof ghost.addEventListener === "function") {
            ghost.addEventListener("click", (event) => {
              try { event.preventDefault?.(); event.stopPropagation?.(); } catch (_) {}
              void this.trackCardOpenChoiceDescription(model, event);
            });
          }
          const main = block.main || block.element;
          if (main && typeof main.appendChild === "function") main.appendChild(ghost);
        }
      } catch (_) {}
      if (depth > 0 && block.tile) {
        try {
          block.tile.setAttribute("data-track-depth", String(depth));
          block.tile.style?.setProperty?.("--bob-track-subtab-offset", `${Math.min(depth, 4) * 0.32}em`);
        } catch (_) {}
      }
      // Only the album crumb truncates, with an ellipsis; the kicker never
      // wraps. The crumb is the kicker's one link to the album note.
      try {
        const kickerLinks = block.kicker && Array.isArray(block.kicker.children)
          ? block.kicker.children.filter((node) => node && node.tagName === "a")
          : (typeof block.kicker?.querySelectorAll === "function"
            ? Array.from(block.kicker.querySelectorAll(".bob-property-card-kicker-link"))
            : []);
        for (let index = 0; index < kickerLinks.length; index += 1) {
          try {
            const link = kickerLinks[index];
            const current = typeof link.getAttribute === "function" ? link.getAttribute("class") : link.className;
            const marker = index === 0 ? "bob-track-card-kicker-crumb" : "bob-track-card-kicker-ancestor";
            const next = `${current || ""} ${marker}`.trim();
            if (typeof link.setAttribute === "function") link.setAttribute("class", next);
            else link.className = next;
          } catch (_) {}
        }
      } catch (_) {}
      // Header actions: a capture draft seeded with this choice, and the
      // album Schema Card at this track's field. The per-record `↗` links on
      // each record meta line already open a source record, so the header no
      // longer carries a `↗ Record` action that always opened record #1.
      try {
        if (block.actions) {
          const noun = String(model.noun || "record").trim() || "record";
          const capture = doc.createElement("button");
          capture.type = "button";
          capture.setAttribute("class", "bob-track-card-capture");
          const captureText = `＋ ${noun}`;
          if (typeof capture.appendChild === "function") capture.appendChild(doc.createTextNode(captureText));
          else capture.textContent = captureText;
          const choiceLabel = String(model.label || "").trim();
          capture.setAttribute("aria-label", `Copy a capture draft for ${choiceLabel || noun}`);
          capture.setAttribute("title", `Copy a capture draft seeded with ${choiceLabel || noun}`);
          capture.setAttribute("data-track-card-focus", "capture");
          if (typeof capture.addEventListener === "function") {
            capture.addEventListener("click", (event) => {
              try { event.preventDefault?.(); event.stopPropagation?.(); } catch (_) {}
              void this.trackCardCopyCapture(model, event);
            });
          }
          block.actions.appendChild(capture);
          const schema = doc.createElement("button");
          schema.type = "button";
          schema.setAttribute("class", "bob-track-card-schema");
          if (typeof schema.appendChild === "function") schema.appendChild(doc.createTextNode("⊞ Schema"));
          else schema.textContent = "⊞ Schema";
          const fieldLabel = String(model.fieldLabel || "").trim();
          schema.setAttribute("aria-label", `Open album schema at the ${fieldLabel || "track"} field`);
          schema.setAttribute("title", "Album field settings — edits the album's schema, not this page");
          schema.setAttribute("data-track-card-focus", "schema");
          if (typeof schema.addEventListener === "function") {
            schema.addEventListener("click", (event) => {
              try { event.preventDefault?.(); event.stopPropagation?.(); } catch (_) {}
              void this.trackCardOpenSchemaAt(model, event);
            });
          }
          block.actions.appendChild(schema);
        }
      } catch (_) {}
      if (edited && typeof options.onRestore === "function" && block.pill?.parentNode) {
        const restore = doc.createElement("button");
        restore.type = "button";
        restore.className = "bob-track-card-restore";
        restore.textContent = "Restore";
        restore.setAttribute("aria-label", "Restore generated track");
        restore.addEventListener("click", (event) => {
          try { event.preventDefault?.(); event.stopPropagation?.(); } catch (_) {}
          options.onRestore();
        });
        block.pill.parentNode.appendChild(restore);
      }
      try {
        const main = block.main || block.element;
        const dek = this.trackCardBuildDek(doc, model, options);
        if (dek && main && typeof main.appendChild === "function") main.appendChild(dek);
      } catch (_) {}
      card.appendChild(block.element);
      try {
        options.appendFoot?.(card, model, doc);
      } catch (_) {}
      const railSpec = this.trackCardRailSpec(model, doc);
      if (railSpec && typeof propertyCardBuildRail === "function") {
        try {
          const rail = propertyCardBuildRail(doc, railSpec);
          if (rail && rail.element) {
            rail.element.classList?.add?.("bob-track-card-rail");
            if (typeof propertyCardFloorDock === "function") propertyCardFloorDock(card, rail.element);
            else card.appendChild(rail.element);
          }
        } catch (_) {}
      }
      return card;
    } catch (_) {
      return null;
    }
  }

  trackCardFootSpec(path, model) {
    const filePath = trackCardPath(path);
    const frontmatter = model && model.frontmatter && typeof model.frontmatter === "object"
      ? model.frontmatter
      : this.trackCardFrontmatter(filePath);
    const withFrontmatter = { ...frontmatter };
    const spec = propertyCardFootAdapterSpec({
      path: filePath,
      kind: TRACK_CARD_HOST_KIND,
      sourceText: undefined,
      frontmatter: withFrontmatter,
      where: { title: "title" },
      managed: typeof TRACK_CARD_MANAGED_KEYS !== "undefined" ? TRACK_CARD_MANAGED_KEYS : {},
    });
    const provenance = this.trackCardProvenanceFor(model) || { kind: "generated", description: "Track report state is unavailable." };
    const state = model?.state === "edited" ? "edited by hand"
      : model?.state === "current" ? "current"
        : model?.state === "unknown" || !model?.state ? "report unknown"
          : provenance.kind === "refreshing" ? "refreshing"
            : provenance.kind === "couldnt-refresh" ? "couldn't refresh"
              : provenance.kind === "needs-refresh" ? "needs refresh" : "report unknown";
    spec.stamp = {
      text: state === "edited by hand" ? state : `generated · ${state}`,
      tooltip: provenance.description,
      state: model?.state || "unknown",
    };
    return spec;
  }

  trackCardFootExtra(path, model) {
    try {
      const spec = this.trackCardFootSpec(path, model)
        || { path: trackCardPath(path), inventory: propertyCardFootAdapterPendingInventory(), stamp: null };
      const extra = propertyCardFootAdapterExtra(path, spec, "track");
      return typeof cabinetSnapshotsFoldDigest === "function" ? cabinetSnapshotsFoldDigest(this, trackCardPath(path), extra) : extra;
    } catch (_) {
      return null;
    }
  }

  trackCardFootHandlers(path) {
    const filePath = trackCardPath(path);
    return propertyCardFootAdapterHandlers(this, filePath, {
      species: "track",
      pendingScroll: this.trackCardFootPendingScroll,
      refresh: () => this.scheduleTrackCardRefresh?.(),
      hoverSource: "bob-track-card",
      jumpYaml: (key, line) => { void this.homeCardJumpYaml?.(filePath, key, line); },
      jumpRecovery: () => { void this.homeCardJumpYaml?.(filePath, "", 1); },
      openPath: (target, event) => { void this.trackCardOpenPath?.(target, filePath, event); },
    });
  }

  trackCardTrackFoot(container, path, card) {
    try {
      return propertyCardFootAdapterTrack(container, path, card, this.trackCardFootTracked, "track");
    } catch (_) {
      return null;
    }
  }

  trackCardAppendFoot(card, path, model, doc, footSpec, options = {}) {
    const key = trackCardPath(path);
    if (!card || !key) return null;
    try {
      const spec = footSpec || this.trackCardFootSpec(key, model);
      return propertyCardFootAdapterAppend(
        card,
        key,
        doc,
        options.keyLive === true ? { ...spec, keyLive: true } : spec,
        this.trackCardFootHandlers(key),
        this.trackCardFootPendingScroll,
        {
          plugin: this,
          component: this,
          readingScope: options.readingScope || null,
          view: options.view || null,
          species: "track",
        },
      );
    } catch (_) {
      return null;
    }
  }

  // Claim the stored walk line plus `[!track]` callout for one scope. Called
  // only from accepted frontmatter ownership of the mounted card (onOwned),
  // so a claim never outlives the mount that vouches for it. Live Preview
  // revalidates against the editor document through the absorb StateField;
  // Reading tags only renderer-verified blocks. Any invalid plan, denied
  // scope, detached mount, or failed tag releases the previous claim at once.
  trackCardClaimHeader(scope, editorView, path, sourceText, options = {}) {
    try {
      const key = trackCardPath(path);
      const mount = options.mount || null;
      const live = Boolean(editorView && typeof editorView.dispatch === "function" && editorView.dom === scope);
      const denied = (() => {
        try {
          return Boolean(scope?.closest?.(".markdown-embed, .internal-embed, .hover-popover, .canvas-node, .canvas-node-content, .print"));
        } catch (_) { return true; }
      })();
      const attached = !mount || (mount.isConnected !== false && (typeof scope?.contains !== "function" || scope.contains(mount)));
      if (!scope || !key || this.trackCardActive !== true || denied || !attached || !this.trackCardDesktop()) {
        trackCardReleaseHeaderClaim(scope);
        return null;
      }
      let source = typeof sourceText === "string" ? sourceText : "";
      if (live) {
        try { source = editorView.state.doc.toString(); } catch (_) { source = ""; }
      }
      const plan = trackCardRegionPlanFor(source, key);
      if (!plan) {
        trackCardReleaseHeaderClaim(scope);
        return null;
      }
      const previous = trackCardHeaderClaimFor(scope);
      const entry = {
        plugin: this,
        scope,
        path: key,
        mode: live ? "live" : "reading",
        view: live ? editorView : null,
        fingerprint: plan.fingerprint,
        plan,
        lease: null,
        tagged: [],
        bodyTagged: [],
        released: false,
        generation: ++trackCardHeaderGeneration,
      };
      if (live) {
        const lease = typeof propertyCardCabinetAbsorbInEditor === "function"
          ? propertyCardCabinetAbsorbInEditor(editorView, { path: key, kind: TRACK_CARD_HOST_KIND, fingerprint: plan.fingerprint })
          : null;
        if (typeof lease !== "function") {
          trackCardReleaseHeaderClaim(scope);
          return null;
        }
        entry.lease = lease;
      } else {
        const keep = new Set();
        const tagged = typeof trackHeaderTagReading === "function"
          ? trackHeaderTagReading(scope, plan, { renderer: options.renderer || null, path: key })
          : [];
        if (!tagged.length) {
          trackCardReleaseHeaderClaim(scope);
          return null;
        }
        for (const node of tagged) keep.add(node);
        entry.tagged = tagged;
        const bodyTagged = typeof trackHeaderTagBodyReading === "function"
          ? trackHeaderTagBodyReading(scope, source, { renderer: options.renderer || null, path: key })
          : [];
        entry.bodyTagged = bodyTagged;
        // Untag only what the new claim no longer covers.
        if (previous && !previous.released) {
          previous.tagged = (previous.tagged || []).filter((node) => !keep.has(node));
          const bodyKeep = new Set(bodyTagged);
          previous.bodyTagged = (previous.bodyTagged || []).filter((node) => !bodyKeep.has(node));
        }
      }
      trackCardHeaderClaims.set(scope, entry);
      // Acquire-then-release keeps a Live Preview lease count above zero, so
      // re-asserting the same header never flashes the stored bytes.
      if (previous && previous !== entry) trackCardReleaseHeaderEntry(previous);
      const generation = entry.generation;
      return () => trackCardReleaseHeaderClaim(scope, { generation });
    } catch (_) {
      trackCardReleaseHeaderClaim(scope);
      return null;
    }
  }

  trackCardMountedInSurface(root, sourcePath) {
    const path = trackCardPath(sourcePath);
    if (!root || !path) return false;
    try {
      for (const node of Array.from(root.querySelectorAll?.(`.${TRACK_CARD_HOST_SURFACE_CLASS}`) || [])) {
        if (trackCardPath(node.getAttribute?.(TRACK_CARD_MOUNT_ATTR)) !== path) continue;
        if (node.getAttribute?.("data-cm-widget") === "true") {
          if (root.matches?.(".cm-editor") && root.contains?.(node)) return true;
          continue;
        }
        if (typeof propertyCardNodeBelongs === "function" && propertyCardNodeBelongs(node, root)) return true;
      }
    } catch (_) {}
    return false;
  }

  trackCardReadingCards(root, path, exclude = null) {
    const key = trackCardPath(path);
    try {
      return Array.from(root?.querySelectorAll?.(`.${TRACK_CARD_HOST_SURFACE_CLASS}`) || []).filter((node) => {
        if (node === exclude || (typeof propertyCardNodeBelongs === "function" && !propertyCardNodeBelongs(node, root))) return false;
        if (node.getAttribute?.("data-cm-widget") === "true") return false;
        const owner = trackCardPath(node.getAttribute?.(TRACK_CARD_MOUNT_ATTR));
        return !key || !owner || owner === key;
      });
    } catch (_) {
      return [];
    }
  }

  trackCardReadOptions(path, model, keyLive) {
    return {
      keyLive: keyLive === true,
      onLink: (target, event) => { void this.trackCardOpenPath?.(target, path, event); },
      onRestore: () => this.trackCardConfirmRestore?.(path),
      onSync: (action) => this.trackCardRunSync?.(action, path),
      syncPhase: this.trackCardSyncSnapshot?.(),
    };
  }

  trackCardSignature(model, extra, options) {
    try {
      return JSON.stringify([
        model,
        extra?.footDigest || "",
        extra?.footOpen === true,
        options?.keyLive === true,
        options?.syncPhase || "idle",
      ]);
    } catch (_) {
      return "";
    }
  }

  trackCardFocusKey(node, doc) {
    try {
      const active = doc?.activeElement;
      if (!active || !node?.contains?.(active)) return "";
      return active.getAttribute?.("aria-label") || "";
    } catch (_) {
      return "";
    }
  }

  trackCardRestoreFocus(node, key) {
    if (!key || !node?.querySelector) return;
    try {
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(key) : key.replace(/["\\]/g, "\\$&");
      node.querySelector(`[aria-label="${escaped}"]`)?.focus?.();
    } catch (_) {}
  }
}
