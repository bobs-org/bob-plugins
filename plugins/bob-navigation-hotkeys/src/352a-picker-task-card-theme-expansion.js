// Task Card Type-stage expansion controller: shadow-literal rewrite, identity
// ranking, ARIA combobox, hue-tinted search chrome, and batch consequences.
// Sibling of 352 so that fragment stays under the 1000-line cap.
const TASK_CARD_THEME_LISTBOX_ID = "bob-task-card-theme-listbox";
const TASK_CARD_THEME_PULSE_MS = 160;

function setTaskCardThemeStageClass(picker, active) {
  const elements = picker
    ? [...new Set([picker.containerEl, picker.modalEl].filter(Boolean))]
    : [];
  for (const element of elements) {
    try {
      if (active && typeof element.addClass === "function") {
        element.addClass("bob-task-card-theme-stage");
      } else if (!active && typeof element.removeClass === "function") {
        element.removeClass("bob-task-card-theme-stage");
      } else if (element.classList) {
        if (active) element.classList.add("bob-task-card-theme-stage");
        else element.classList.remove("bob-task-card-theme-stage");
      }
    } catch (_error) {
      // Visibility is best-effort for older modal hosts.
    }
  }
}

class BulletPropertyPickerTaskCardThemeExpansionMixin extends FilteredPickerModal {
  taskCardThemeExpansionState() {
    if (!this.taskCardThemeExpansion || typeof this.taskCardThemeExpansion !== "object") {
      this.taskCardThemeExpansion = createTaskCardThemeExpansionState();
    }
    return this.taskCardThemeExpansion;
  }

  getTaskCardThemeAccMap() {
    try {
      const api = this.getTaskCardThemeApi();
      if (api && typeof api.typeAccelerators === "function") {
        const map = api.typeAccelerators();
        return map && typeof map === "object" ? map : {};
      }
    } catch (_error) {
      // Older ledger-tools builds omit typeAccelerators.
    }
    return {};
  }

  resolveTaskCardThemeExpansion(query) {
    try {
      const api = this.getTaskCardThemeApi();
      if (api && typeof api.resolveTypeExpansion === "function") {
        return api.resolveTypeExpansion(query);
      }
    } catch (_error) {
      // Expansion is additive; missing helpers fall back to ranked filtering.
    }
    return null;
  }

  rankedTaskCardThemeItems(items, query) {
    return rankTaskCardThemeItems(items, query, { accMap: this.getTaskCardThemeAccMap() });
  }

  visibleTaskCardThemeItems(items, query) {
    const ranked = this.rankedTaskCardThemeItems(items, query);
    const armed = this.taskCardThemeExpansionState().armed;
    if (armed && armed.targetKey) {
      const confirmed = ranked.filter((item) => item && item.themeKey === armed.targetKey);
      if (confirmed.length > 0) {
        return confirmed.slice(0, 1);
      }
    }
    return ranked;
  }

  setTaskCardThemeInputValue(value) {
    if (!this.inputEl) {
      return;
    }
    const text = value == null ? "" : String(value);
    this.inputEl.value = text;
    try {
      this.inputEl.selectionStart = text.length;
      this.inputEl.selectionEnd = text.length;
    } catch (_error) {
      // Caret restore is best-effort on host inputs.
    }
    this.taskCardThemeQuery = text;
  }

  applyTaskCardThemeStageChrome(active) {
    setTaskCardThemeStageClass(this, active === true);
    if (active !== true) {
      this.clearTaskCardThemeArmedChrome();
      this.clearTaskCardThemeCombobox();
    }
  }

  clearTaskCardThemeStageChrome() {
    this.applyTaskCardThemeStageChrome(false);
    this.taskCardThemeExpansion = createTaskCardThemeExpansionState();
    if (this.taskCardThemePulseTimer) {
      try {
        window.clearTimeout(this.taskCardThemePulseTimer);
      } catch (_error) {
        // Timer cleanup is best-effort.
      }
      this.taskCardThemePulseTimer = null;
    }
  }

  clearTaskCardThemeCombobox() {
    if (this.inputEl) {
      try {
        this.inputEl.removeAttribute("role");
        this.inputEl.removeAttribute("aria-expanded");
        this.inputEl.removeAttribute("aria-controls");
        this.inputEl.removeAttribute("aria-activedescendant");
      } catch (_error) {
        // Attribute cleanup is best-effort.
      }
    }
    if (this.resultsEl) {
      try {
        this.resultsEl.removeAttribute("id");
      } catch (_error) {
        // Attribute cleanup is best-effort.
      }
    }
  }

  clearTaskCardThemeArmedChrome() {
    const searchEl = this.searchEl;
    if (searchEl) {
      try {
        if (typeof searchEl.removeClass === "function") searchEl.removeClass("is-type-expanded");
        else if (searchEl.classList) searchEl.classList.remove("is-type-expanded");
        searchEl.removeAttribute("data-type-hue");
        if (typeof searchEl.removeClass === "function") searchEl.removeClass("is-type-pulse");
        else if (searchEl.classList) searchEl.classList.remove("is-type-pulse");
      } catch (_error) {
        // Chrome cleanup is best-effort.
      }
    }
    if (this.taskCardThemePeelBadgeEl && this.taskCardThemePeelBadgeEl.parent) {
      try {
        const parent = this.taskCardThemePeelBadgeEl.parent;
        parent.children = parent.children.filter((child) => child !== this.taskCardThemePeelBadgeEl);
        this.taskCardThemePeelBadgeEl.parent = null;
      } catch (_error) {
        // Badge detach is best-effort.
      }
    } else if (this.taskCardThemePeelBadgeEl && this.taskCardThemePeelBadgeEl.parentNode) {
      try {
        this.taskCardThemePeelBadgeEl.parentNode.removeChild(this.taskCardThemePeelBadgeEl);
      } catch (_error) {
        // Badge detach is best-effort.
      }
    }
    this.taskCardThemePeelBadgeEl = null;
  }

  pulseTaskCardThemeArmedChrome() {
    const searchEl = this.searchEl;
    if (!searchEl) {
      return;
    }
    try {
      if (typeof searchEl.addClass === "function") searchEl.addClass("is-type-pulse");
      else if (searchEl.classList) searchEl.classList.add("is-type-pulse");
    } catch (_error) {
      return;
    }
    if (this.taskCardThemePulseTimer) {
      try {
        window.clearTimeout(this.taskCardThemePulseTimer);
      } catch (_error) {
        // Replace the outstanding pulse timer.
      }
    }
    this.taskCardThemePulseTimer = window.setTimeout(() => {
      this.taskCardThemePulseTimer = null;
      try {
        if (typeof searchEl.removeClass === "function") searchEl.removeClass("is-type-pulse");
        else if (searchEl.classList) searchEl.classList.remove("is-type-pulse");
      } catch (_error) {
        // Pulse removal is best-effort.
      }
    }, TASK_CARD_THEME_PULSE_MS);
  }

  syncTaskCardThemeArmedChrome() {
    const armed = this.taskCardThemeExpansionState().armed;
    const searchEl = this.searchEl;
    if (!searchEl) {
      return;
    }
    if (!armed) {
      this.clearTaskCardThemeArmedChrome();
      return;
    }
    let hue = null;
    try {
      hue = navigationPomodoroThemeHue(this.getTaskCardThemeApi(), armed.targetKey, armed.targetName);
    } catch (_error) {
      hue = null;
    }
    try {
      if (typeof searchEl.addClass === "function") searchEl.addClass("is-type-expanded");
      else if (searchEl.classList) searchEl.classList.add("is-type-expanded");
      searchEl.setAttribute("data-type-hue", hue || "none");
    } catch (_error) {
      // Hue tint is decorative.
    }
    const badgeText = `${armed.literal} → ⌫`;
    if (!this.taskCardThemePeelBadgeEl && typeof searchEl.createSpan === "function") {
      this.taskCardThemePeelBadgeEl = searchEl.createSpan({
        cls: "bob-task-card-type-peel-badge",
        attr: { "aria-hidden": "true" },
      });
    }
    if (this.taskCardThemePeelBadgeEl) {
      this.taskCardThemePeelBadgeEl.textContent = badgeText;
      try {
        this.taskCardThemePeelBadgeEl.setAttribute("aria-hidden", "true");
      } catch (_error) {
        // Badge is decorative.
      }
    }
  }

  syncTaskCardThemeFooter() {
    const armed = this.taskCardThemeExpansionState().armed;
    this.footerHints = armed
      ? taskCardThemeArmedFooterHints(armed.targetName)
      : taskCardThemeDefaultFooterHints();
    if (typeof this.renderFooter === "function") {
      this.renderFooter();
    }
  }

  syncTaskCardThemeStageResults() {
    const input = this.inputEl;
    const results = this.resultsEl;
    if (!input || !results) {
      return;
    }
    try {
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-expanded", "true");
      input.setAttribute("aria-controls", TASK_CARD_THEME_LISTBOX_ID);
      results.setAttribute("id", TASK_CARD_THEME_LISTBOX_ID);
      results.id = TASK_CARD_THEME_LISTBOX_ID;
    } catch (_error) {
      // Combobox attributes are best-effort.
    }
    const accMap = this.getTaskCardThemeAccMap();
    const rawChildren = results.children;
    const rows = Array.isArray(rawChildren)
      ? rawChildren
      : (rawChildren && typeof rawChildren.length === "number"
        ? Array.prototype.slice.call(rawChildren)
        : []);
    const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
    for (let index = 0; index < visible.length; index += 1) {
      const rowEl = rows[index];
      if (!rowEl) {
        continue;
      }
      const optionId = `bob-task-card-theme-opt-${index}`;
      try {
        rowEl.id = optionId;
        rowEl.setAttribute("id", optionId);
        const label = taskCardThemeRowAriaLabel(visible[index], accMap);
        if (label) {
          rowEl.setAttribute("aria-label", label);
        }
      } catch (_error) {
        // Option attributes are best-effort.
      }
    }
    try {
      if (visible.length > 0 && this.selectedIndex >= 0 && this.selectedIndex < visible.length) {
        input.setAttribute("aria-activedescendant", `bob-task-card-theme-opt-${this.selectedIndex}`);
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    } catch (_error) {
      // Active descendant is best-effort.
    }
    this.syncTaskCardThemeArmedChrome();
    this.syncTaskCardThemeFooter();
  }

  revalidateTaskCardThemeExpansion() {
    const items = Array.isArray(this.taskCardThemeStageRows) ? this.taskCardThemeStageRows : [];
    const result = taskCardThemeExpansionRevalidate(
      this.taskCardThemeExpansionState(),
      (query) => this.resolveTaskCardThemeExpansion(query),
      taskCardThemeVisibleKeySet(items),
    );
    this.taskCardThemeExpansion = result.state;
    if (result.action === "keep" && result.target) {
      this.setTaskCardThemeInputValue(result.state.armed.targetName);
      return result;
    }
    if (result.action === "disarm") {
      this.setTaskCardThemeInputValue(result.inputValue == null ? "" : result.inputValue);
      this.clearTaskCardThemeArmedChrome();
      return result;
    }
    return result;
  }

  refreshTaskCardThemeExpansionView() {
    if (typeof this.renderResults === "function") {
      this.renderResults();
    }
    this.syncTaskCardThemeStageResults();
    if (typeof this.updateSubtitle === "function") {
      this.updateSubtitle();
    }
  }

  commitTaskCardThemeEnter() {
    if (this.opening || this.taskCardThemeCommitInFlight) {
      return true;
    }
    if (this.taskCardThemeCommitBlocked === true) {
      return true;
    }
    if (typeof this.openSelectedItem === "function") {
      this.openSelectedItem();
    }
    return true;
  }

  handlePickerInput(event) {
    if (!(this.stage === "value" && this.taskCardThemeStageRows)) {
      return false;
    }
    const value = this.inputEl && typeof this.inputEl.value === "string" ? this.inputEl.value : "";
    const result = taskCardThemeExpansionOnInput(this.taskCardThemeExpansionState(), value);
    this.taskCardThemeExpansion = result.state;
    this.taskCardThemeQuery = value;
    this.selectedIndex = 0;
    this.taskCardThemeCommitBlocked = false;
    this.clearTaskCardThemeArmedChrome();
    if (typeof this.renderResults === "function") {
      this.renderResults();
    }
    this.syncTaskCardThemeStageResults();
    return true;
  }

  handleTaskCardThemeKeydown(event) {
    if (!event) {
      return false;
    }
    const composing = event.isComposing === true || event.keyCode === 229;
    if (composing) {
      const consume = event.key === "Enter" || isCtrlKey(event, "d");
      if (consume) {
        event.preventDefault();
        event.stopPropagation();
      }
      return consume;
    }
    if (this.stage === "value" && this.taskCardThemeStageRows) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || isCtrlKey(event, "n") || isCtrlKey(event, "p")) {
        this.taskCardThemeCommitBlocked = false;
        return false;
      }
      const ch = taskCardThemeLivePrintableKey(event, this.inputEl);
      if (ch !== null) {
        const items = Array.isArray(this.taskCardThemeStageRows) ? this.taskCardThemeStageRows : [];
        const currentValue = this.inputEl && typeof this.inputEl.value === "string" ? this.inputEl.value : "";
        const result = taskCardThemeExpansionLiveKey(this.taskCardThemeExpansionState(), {
          ch,
          currentValue,
          items,
          visibleKeys: taskCardThemeVisibleKeySet(items),
          resolve: (query) => this.resolveTaskCardThemeExpansion(query),
        });
        this.taskCardThemeExpansion = result.state;
        if (result.action !== "none") {
          event.preventDefault();
          event.stopPropagation();
          this.setTaskCardThemeInputValue(result.inputValue == null ? "" : result.inputValue);
          this.selectedIndex = 0;
          this.taskCardThemeCommitBlocked = false;
          if (result.action === "arm" || result.action === "redirect") {
            this.syncTaskCardThemeArmedChrome();
            this.pulseTaskCardThemeArmedChrome();
          } else if (result.action === "absorb") {
            this.syncTaskCardThemeArmedChrome();
          } else {
            this.clearTaskCardThemeArmedChrome();
          }
          this.refreshTaskCardThemeExpansionView();
          return true;
        }
      }
      if (event.key === "Backspace" && this.taskCardThemeExpansionState().armed) {
        event.preventDefault();
        event.stopPropagation();
        const peeled = taskCardThemeExpansionPeel(this.taskCardThemeExpansionState());
        this.taskCardThemeExpansion = peeled.state;
        this.setTaskCardThemeInputValue(peeled.inputValue == null ? "" : peeled.inputValue);
        this.selectedIndex = 0;
        this.taskCardThemeCommitBlocked = false;
        this.clearTaskCardThemeArmedChrome();
        this.refreshTaskCardThemeExpansionView();
        return true;
      }
      if (event.key === "Enter" && event.altKey !== true && event.shiftKey !== true) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat === true) {
          return true;
        }
        return this.commitTaskCardThemeEnter();
      }
    }
    if (this.stage === "value" && this.taskCardThemeStageRows && isCtrlKey(event, "d")) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat === true || this.opening || this.taskCardThemeCommitInFlight) {
        return true;
      }
      this.opening = true;
      void this.applyTaskCardThemeDefault().then((applied) => {
        if (applied === true && this.pickerOpen) {
          this.close();
        }
      }).catch(() => {
        new Notice("Could not clear the type");
      }).finally(() => {
        this.opening = false;
      });
      return true;
    }
    if (this.stage === "value" && this.taskCardThemeStageRows && event.key === "Escape") {
      this.clearTaskCardThemeStage();
      return false;
    }
    return false;
  }

  taskCardTypeConsequenceForSelection(selection) {
    try {
      const projection = this.taskCardThemeStageProjection;
      const api = this.getTaskCardThemeApi();
      if (!projection || !api) return "Checking live link…";
      const plan = planTaskCardThemeEdits(projection, selection, api, { ledgerApi: this.getTaskCardLedgerApi() });
      if (!plan.valid) return plan.error || "That type cannot be set on a task";
      const edits = Array.isArray(plan.edits) ? plan.edits : [];
      const actionable = edits.filter((edit) => edit && (edit.action === "set" || edit.action === "clear"));
      if (actionable.length === 0) return "No type change · ledger unchanged";
      const preview = this.taskCardTypeLedgerPreview;
      if (!preview || preview.loading === true) return "Checking live link…";
      if (!preview || typeof preview.content !== "string") return "no live link · ledger unchanged";
      const built = taskCardTypeLedgerEntries(preview.content);
      if (actionable.length > 1) {
        const inspections = actionable.map((edit) => taskCardTypeInspectLiveLink(
          edit,
          built,
          api,
          preview,
          taskCardTypeLinkTargetPathResolver(this.plugin),
        ));
        return taskCardTypeBatchConsequence(inspections);
      }
      const first = actionable[0];
      const newType = taskCardTypeNewTypeForEdit(first);
      const found = taskCardTypeFindLiveLink(
        built.details,
        first.target && first.target.identity,
        preview.snapshot && preview.snapshot.dailyPath,
        taskCardTypeLinkTargetPathResolver(this.plugin),
      );
      if (!found || found.multiple === true) return "no live link · ledger unchanged";
      if (!newType) {
        const sourceName = built.entries[found.entryIndex] && built.entries[found.entryIndex].name;
        return `already under ${sourceName || "ledger"}`;
      }
      let relocation = null;
      try {
        relocation = api.planRelocation({
          entries: built.entries,
          liveLink: found.entryIndex,
          typeKey: newType.key,
          typeName: newType.name,
        });
      } catch (_error) {
        relocation = null;
      }
      const sourceName = built.entries[found.entryIndex] && built.entries[found.entryIndex].name;
      return taskCardTypeConsequence(first, {
        relocation,
        hasLiveLink: true,
        sourceEntryName: sourceName,
        newType,
      });
    } catch (_error) {
      return "no live link · ledger unchanged";
    }
  }

  renderTaskCardThemeStageItem(item, rowEl, query) {
    if (!rowEl || typeof rowEl.createDiv !== "function") {
      return;
    }
    rowEl.empty();
    addElementClasses(rowEl, "bob-task-card-theme-option", `is-${item.themeKind}`);
    const text = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const title = text.createDiv({ cls: "bob-cnp-row-title" });
    const accMap = this.getTaskCardThemeAccMap();
    if (item.themeKind === "default") {
      title.textContent = "Use default";
    } else {
      let hue = null;
      try {
        hue = navigationPomodoroThemeHue(this.getTaskCardThemeApi(), item.themeKey, item.themeName);
      } catch (_error) {
        // Color is decorative; an unavailable hue stays grey.
      }
      const hueClass = hue ? `is-${hue}` : "is-muted";
      const pill = title.createSpan({
        cls: `bob-task-card-theme-option-pill ${hueClass}`,
        attr: { "data-theme-hue": hue || "none" },
      });
      pill.createSpan({
        cls: `bob-cnp-theme-swatch ${hueClass}`,
        attr: { "aria-hidden": "true", title: hue ? `Type hue: ${hue}` : "No type color" },
      });
      const name = pill.createSpan({ cls: "bob-task-card-theme-option-name" });
      let acceleratorRange = null;
      const configured = item.themeKind === "today" || item.themeKind === "recent";
      const acc = configured ? taskCardThemeAccEntry(accMap, item.themeKey) : null;
      if (acc && acc.accelerator && Object.keys(accMap).length > 0) {
        try {
          const api = this.getTaskCardThemeApi();
          if (api && typeof api.acceleratorRange === "function") {
            acceleratorRange = api.acceleratorRange(item.title || item.themeName || item.themeKey, acc.accelerator);
          }
        } catch (_error) {
          acceleratorRange = null;
        }
      }
      appendHighlightedWithAccelerator(
        name,
        item.title || item.themeName || item.themeKey,
        query,
        acceleratorRange,
      );
    }
    const detail = item.themeKind === "default" ? item.detail
      : item.themeKind === "new" ? "New type"
        : item.themeKind === "inherited-unknown" ? "current default · not in catalog"
          : item.inheritedDefault && item.inheritedFrom
            ? item.inheritedFrom === "reading tasks" ? "default for reading tasks" : `inherited from ${item.inheritedFrom}`
            : null;
    if (detail) text.createDiv({ cls: "bob-cnp-row-path", text: detail });
    const label = { today: "Today", recent: "Recent", new: "New", "inherited-unknown": "Not in catalog" }[item.themeKind];
    if (label || item.inheritedDefault) {
      const badges = rowEl.createDiv({ cls: "bob-cnp-row-badges" });
      if (label) badges.createSpan({ cls: "bob-cnp-row-status", text: label });
      if (item.inheritedDefault) badges.createSpan({
        cls: "bob-cnp-row-status",
        text: "Default",
        attr: { title: "Inherited default; choosing it removes this task's override" },
      });
    }
  }
}
