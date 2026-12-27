class BulletPropertyPickerProjectCancelMixin extends FilteredPickerModal {
  patchPendingCancel(fields) {
    const pending = this.pendingCancel;
    if (!pending) {
      return null;
    }
    this.pendingCancel = Object.freeze({ ...pending, ...fields });
    return this.pendingCancel;
  }

  refreshProjectCancelStage() {
    if (this.stage !== "cancel-reason") {
      return;
    }
    if (this.resultsEl && typeof this.renderAll === "function") {
      this.renderAll();
      return;
    }
    try {
      this.visibleItems = this.getFilteredItems();
    } catch (_error) {
      // Headless tests refresh by reading getFilteredItems themselves.
    }
  }

  async beginProjectCancelPreview() {
    const pending = this.pendingCancel;
    if (!pending || pending.cancelKind !== "project") {
      return null;
    }
    const target = describeLoneProjectCancelTarget(this);
    const path = target && target.path;
    if (!path) {
      this.patchPendingCancel({
        delegate: false,
        fallback: true,
        previewStatus: "fallback",
      });
      return this.pendingCancel;
    }
    const api = getProjectLifecycleApi(this);
    this.patchPendingCancel({
      delegate: true,
      path,
      previewStatus: "loading",
      preview: null,
      refusal: "",
      armed: false,
      needsArming: false,
      armingHint: "",
      fallback: false,
    });
    this.refreshProjectCancelStage();
    if (!api) {
      this.patchPendingCancel({
        delegate: false,
        fallback: true,
        previewStatus: "fallback",
      });
      this.refreshProjectCancelStage();
      return this.pendingCancel;
    }
    const generation = (this.projectCancelPreviewGeneration || 0) + 1;
    this.projectCancelPreviewGeneration = generation;
    try {
      const capability = await api.capability();
      if (this.projectCancelPreviewGeneration !== generation) {
        return this.pendingCancel;
      }
      if (!capability || capability.ok !== true) {
        this.patchPendingCancel({
          delegate: false,
          fallback: true,
          previewStatus: "fallback",
        });
        this.refreshProjectCancelStage();
        return this.pendingCancel;
      }
      const result = await api.preview(path);
      if (this.projectCancelPreviewGeneration !== generation) {
        return this.pendingCancel;
      }
      const refusal = projectCancelRefusalMessage(result);
      if (refusal || !result || result.ok !== true || !result.report) {
        this.patchPendingCancel({
          delegate: true,
          previewStatus: "refused",
          preview: result && result.report ? result.report : null,
          refusal: refusal || "bob could not preview this project cancel.",
          needsArming: false,
        });
        this.refreshProjectCancelStage();
        return this.pendingCancel;
      }
      const report = result.report;
      const needsArming = projectCancelNeedsArming(report);
      this.patchPendingCancel({
        delegate: true,
        previewStatus: "ready",
        preview: report,
        refusal: "",
        needsArming,
        armingHint: needsArming ? projectCancelArmingHint(report) : "",
        fallback: false,
      });
      this.refreshProjectCancelStage();
      return this.pendingCancel;
    } catch (_error) {
      if (this.projectCancelPreviewGeneration !== generation) {
        return this.pendingCancel;
      }
      this.patchPendingCancel({
        delegate: false,
        fallback: true,
        previewStatus: "fallback",
      });
      this.refreshProjectCancelStage();
      return this.pendingCancel;
    }
  }

  getProjectCancelStageItems() {
    const pending = this.pendingCancel;
    if (!pending || pending.cancelKind !== "project") {
      return [];
    }
    if (pending.previewStatus === "loading") {
      return [
        Object.freeze({
          kind: "project-cancel-preview",
          title: "Loading cascade preview…",
          detail: "bob is planning which open tasks cancel with this project",
          iconName: "loader",
          status: "loading",
        }),
      ];
    }
    if (pending.previewStatus === "refused") {
      return [
        Object.freeze({
          kind: "project-cancel-preview",
          title: pending.refusal || "bob refused this project cancel.",
          detail: "Fix the tree, then try again",
          iconName: "alert-triangle",
          status: "refused",
          tone: "warn",
        }),
      ];
    }
    if (pending.previewStatus === "ready" && pending.preview) {
      const { rows } = projectCancelCascade(pending.preview);
      return formatProjectCancelStageRows(
        pending.preview, agentStopsForTasks(this, rows), agentsStrandedByCancel(this, rows),
      ).slice();
    }
    return [];
  }

  getProjectCancelReasonSubtitle() {
    const pending = this.pendingCancel;
    if (!pending || pending.cancelKind !== "project") {
      return "";
    }
    const fromStatus = pending.fromStatus || "Project";
    let scope = "takes its work with it";
    if (pending.previewStatus === "ready" && pending.preview) {
      const cascade = projectCancelCascade(pending.preview);
      scope = projectCancelScopePhrase(
        cascade.tasks,
        cascade.subprojects.length,
      );
    }
    return `${fromStatus} → Cancelled · ${scope} · nothing written yet`;
  }

  renderProjectCancelPreviewItem(item, rowEl, query) {
    const state =
      item.status === "refused"
        ? "warning"
        : item.status === "loading"
          ? "empty"
          : item.tone === "warn"
            ? "warning"
            : "valid";
    addElementClasses(rowEl, "bob-cnp-cancel-reason-row", `is-${state}`);
    const rowIcon = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
    applyIcon(
      rowIcon,
      item.iconName ||
        (item.status === "refused" ? "alert-triangle" : "folder"),
    );
    const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const titleEl = textEl.createDiv({ cls: "bob-cnp-row-title" });
    appendHighlighted(titleEl, item.title || "", query);
    if (item.detail) {
      textEl.createDiv({ cls: "bob-cnp-row-meta", text: item.detail });
    }
  }

  async confirmProjectCancelReason(item) {
    const pending = this.pendingCancel;
    if (!pending || !item) {
      return false;
    }
    if (pending.previewStatus === "loading" || pending.previewStatus === "refused") {
      return false;
    }
    if (pending.previewStatus !== "ready" || !pending.preview || !pending.path) {
      return false;
    }
    if (pending.needsArming && pending.armed !== true) {
      this.patchPendingCancel({ armed: true });
      this.refreshProjectCancelStage();
      return false;
    }
    const reasonItem =
      item && item.kind === "cancel-reason-preview"
        ? item
        : (this.getFilteredItems() || []).find(
            (row) => row && row.kind === "cancel-reason-preview",
          ) || item;
    const payload = {
      reason: reasonItem && reasonItem.empty ? "" : String((reasonItem && reasonItem.reason) || ""),
      path: pending.path,
      preview: pending.preview,
    };
    if (!this.plugin || typeof this.plugin.applyProjectLifecycleCancelFromPicker !== "function") {
      return false;
    }
    return await this.plugin.applyProjectLifecycleCancelFromPicker(this, payload);
  }
}
