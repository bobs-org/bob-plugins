class BlockIdPromptBlockIdSubmitMixin {
  async submitBlockId(source, newId) {
    this.flushTaskSettlePending();
    if (source.kind === "direct-add") {
      return this.submitDirectBlockAdd(source, newId);
    }

    if (source.kind === "direct-rename") {
      return this.submitDirectBlockRename(source, newId);
    }

    if (source.kind === "link-task-complete") {
      return this.submitLinkTaskBlockId(source, newId);
    }

    if (source.kind === "link-task-pomodoro") {
      return this.submitPomodoroTaskLinkBlockId(source, newId);
    }

    return this.submitLinkedBlockId(source, newId);
  }

  async submitLinkedBlockId(source, newId) {
    if (!this.sourceMarkerStillPresent(source)) {
      return false;
    }

    const destination = await this.readDestinationForValidation(source);
    if (!destination || destination.content === null) {
      new Notice("Block ID rename blocked: target note could not be resolved");
      return false;
    }

    if (newId !== source.oldId) {
      const duplicateMatches = blockTokenMatches(destination.content, newId);
      if (duplicateMatches.length > 0) {
        new Notice(`Block ID '${newId}' already exists in ${destination.file.path}`);
        return false;
      }
    }

    const oldMatches = blockTokenMatches(destination.content, source.oldId);
    if (oldMatches.length !== 1) {
      new Notice(
        `Block ID rename blocked: old ID was not found exactly once in ${destination.file.path}`,
      );
      return false;
    }

    const plan = await this.buildReferenceRewritePlan(source, destination, newId);
    if (!plan) {
      return false;
    }

    if (plan.unsupportedCount > 0) {
      new Notice(
        `Block ID rename blocked: ${plan.unsupportedCount} old ${pluralize(
          plan.unsupportedCount,
          "link",
          "links",
        )} could not be rewritten safely`,
      );
      return false;
    }

    // One write per note: link rewrites and the destination's `^id` land in
    // the same editor transaction (open notes) or compare-and-swap write.
    if (!(await this.applyReferenceRewritePlan(plan, source))) {
      return true;
    }

    if (newId === source.oldId) {
      new Notice(
        `Updated ${plan.editCount} ${pluralize(plan.editCount, "link", "links")}`,
      );
    } else {
      new Notice(
        `Renamed block ID and updated ${plan.editCount} ${pluralize(
          plan.editCount,
          "link",
          "links",
        )}`,
      );
    }

    return true;
  }

  async submitDirectBlockRename(source, newId) {
    if (!this.directRenameSourceStillPresent(source)) {
      return false;
    }

    const destination = await this.readDestinationForValidation(source);
    if (!destination || destination.content === null) {
      new Notice("Block ID rename blocked: target note could not be resolved");
      return false;
    }

    if (newId !== source.oldId) {
      const duplicateMatches = blockTokenMatches(destination.content, newId);
      if (duplicateMatches.length > 0) {
        new Notice(`Block ID '${newId}' already exists in ${destination.file.path}`);
        return false;
      }
    }

    const oldMatches = blockTokenMatches(destination.content, source.oldId);
    if (oldMatches.length !== 1) {
      new Notice(
        `Block ID rename blocked: old ID was not found exactly once in ${destination.file.path}`,
      );
      return false;
    }

    const plan = await this.buildReferenceRewritePlan(
      source,
      destination,
      newId,
      { requireSourceMarker: false },
    );
    if (!plan) {
      return false;
    }

    if (plan.unsupportedCount > 0) {
      new Notice(
        `Block ID rename blocked: ${plan.unsupportedCount} old ${pluralize(
          plan.unsupportedCount,
          "link",
          "links",
        )} could not be rewritten safely`,
      );
      return false;
    }

    // One write per note: link rewrites and the destination's `^id` land in
    // the same editor transaction (open notes) or compare-and-swap write.
    if (!(await this.applyReferenceRewritePlan(plan, source))) {
      return true;
    }

    if (newId === source.oldId) {
      new Notice(
        `Updated ${plan.editCount} ${pluralize(plan.editCount, "link", "links")}`,
      );
    } else {
      new Notice(
        `Renamed block ID and updated ${plan.editCount} ${pluralize(
          plan.editCount,
          "link",
          "links",
        )}`,
      );
    }

    return true;
  }

  submitDirectBlockAdd(source, newId) {
    if (!this.directAddSourceStillPresent(source)) {
      return false;
    }

    const content = source.editor.getValue();
    const duplicateMatches = blockTokenMatches(content, newId);
    if (duplicateMatches.length > 0) {
      new Notice(`Block ID '${newId}' already exists in ${source.sourcePath}`);
      return false;
    }

    this.suppressEditorScans();
    if (source.addMode === "append") {
      source.editor.replaceRange(
        ` ^${newId}`,
        { line: source.line, ch: source.startCh },
        { line: source.line, ch: source.endCh },
      );
    } else {
      source.editor.replaceRange(
        `\n^${newId}`,
        { line: source.line, ch: source.startCh },
        { line: source.line, ch: source.endCh },
      );
    }

    if (!source || source.apiNaming !== true) {
      new Notice("Added block ID");
    }
    return true;
  }

  async submitLinkTaskBlockId(source, newId) {
    if (source.pomodoroTarget || this.taskWikilinkPomodoroContext(source)) {
      return this.taskWikilinkPomodoroCommit(source, source.task || {}, {
        id: newId,
        isNewId: true,
        pomodoroTarget: source.pomodoroTarget,
      });
    }
    if (!this.sourceMarkerStillPresent(source)) {
      return false;
    }

    const destination = await this.readDestinationForValidation(source);
    if (!destination || destination.content === null) {
      new Notice("Task link blocked: target note could not be resolved");
      return false;
    }

    const duplicateMatches = blockTokenMatches(destination.content, newId);
    if (duplicateMatches.length > 0) {
      new Notice(`Block ID '${newId}' already exists in ${destination.file.path}`);
      return false;
    }

    if (source.trigger === "((" && destination.file.path !== source.task.notePath) {
      new Notice("Task link blocked: selected task note no longer resolves");
      return false;
    }

    let task = source.task;
    let plan;
    if (source.trigger === "((") {
      const activationEligible = sourceQualifiesForPomodoroActivation(source);
      const planned = taskWikilinkNamingPlanForContent(
        this,
        destination.content,
        source.task,
        newId,
        { activationEligible },
      );
      if (planned.code === "moved") {
        new Notice(`Task link blocked: selected task moved or changed in ${destination.file.path}`);
        return false;
      }
      if (planned.code === "identified") {
        new Notice(`Task link stopped: selected task already has a block ID in ${destination.file.path}`);
        return false;
      }
      task = planned.task;
      plan = planned.plan;
    } else if (!this.taskLineStillPresent(destination.content, source.task, destination.file.path)) {
      return false;
    }

    if (!plan) {
      plan = planTargetTaskUpdate(destination.content, task.line, {
        newBlockId: newId,
        activationEligible: sourceQualifiesForPomodoroActivation(source),
        now: this.now(),
        stampLine: this.getFreshnessStampLine(),
        freshDateText: this.getFreshnessDateText(),
      });
    }
    if (!plan) {
      new Notice(`Task link stopped: selected task changed in ${destination.file.path}`);
      return false;
    }

    if (
      !(await this.applyTargetTaskPlan(destination.file, source, plan, destination.content))
    ) {
      return false;
    }

    const completionSource = this.adjustSourceForPlan(source, destination.file.path, plan);
    const completion = await this.completeTaskSourceLink(
      completionSource,
      newId,
      destination.file.path,
    );
    if (!completion) {
      const parts = activationPartialFailureParts(plan);
      new Notice(
        `Task block ID added${parts.length ? ` and ${parts.join(", ")}` : ""}, but the source link changed before completion`,
      );
      return true;
    }

    if (source.trigger === "((") {
      new Notice(`Added ^${newId} to ${destination.file.path}`);
    } else {
      new Notice(
        `Added block ID and linked task${activationSuccessSuffix(plan)}${this.futureLinkCleanupNoticeSuffix(completion.removedCount)}`,
      );
    }
    return true;
  }

}
