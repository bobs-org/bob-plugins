// Area and root picks and choice-rule cascades for the Record Card. Bob owns every
// validation and write through the existing guarded record update session.
function recordCardAreaPath(value) {
  return String(typeof value === "string" ? value : value?.path || "")
    .replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
}

function recordCardAreaChoices(report, album) {
  const areas = Array.isArray(report?.areas) ? report.areas : [];
  const byPath = new Map(areas.map((area) => [recordCardAreaPath(area.path), area]));
  const inbox = new Set(areas.filter((area) => String(area.stem || "").toLowerCase() === "inbox"
    || recordCardAreaPath(area.path).toLowerCase() === "inbox.md")
    .map((area) => recordCardAreaPath(area.path)));
  const countByPath = new Map((Array.isArray(album?.slices) ? album.slices : [])
    .map((slice) => [recordCardAreaPath(slice.area_path), Number(slice.count)]));
  const isInboxDescendant = (area) => {
    let parent = recordCardAreaPath(area.parent);
    const seen = new Set();
    while (parent && !seen.has(parent)) {
      if (inbox.has(parent)) return true;
      seen.add(parent);
      parent = recordCardAreaPath(byPath.get(parent)?.parent);
    }
    return false;
  };
  const allowed = areas.filter((area) => {
    if (inbox.has(recordCardAreaPath(area.path)) || String(area.stem || "").toLowerCase() === "inbox") return false;
    return !isInboxDescendant(area);
  });
  const roots = allowed.filter((area) => Number.isInteger(area?.depth) && area.depth === 1);
  const children = allowed.filter((area) => Number.isInteger(area?.depth) && area.depth > 1);
  const unplaced = allowed.filter((area) => area?.depth == null);
  return [...roots, ...children, ...unplaced].map((area, index) => {
    const ancestors = [];
    let parent = recordCardAreaPath(area.parent);
    const seen = new Set();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const row = byPath.get(parent);
      if (!row) break;
      ancestors.unshift(String(row.title || row.stem || ""));
      parent = recordCardAreaPath(row.parent);
    }
    const path = recordCardAreaPath(area.path);
    const count = countByPath.get(path);
    return {
      value: typeof albumAreaWikilink === "function" ? albumAreaWikilink(area) : String(area.link || `[[${area.stem}]]`),
      label: String(area.title || area.stem || area.path || ""),
      code: String(index + 1),
      hue: String(area.hue || ""),
      description: String(area.summary || ""),
      ancestorLabels: ancestors,
      count: Number.isInteger(count) && count >= 0 ? count : null,
    };
  });
}

// The open roots in bob's order, for a `values: root` field. Codes are padded:
// a vault has more than nine.
function recordCardRootChoices(report, album, options = {}) {
  const roots = albumRootChoices(report);
  if (!roots) return null;
  // Either the walk or the index can group by another field.
  const counts = new Map([album?.groups, album?.walk?.groups].flatMap((groups) => (Array.isArray(groups) ? groups : []))
    .map((group) => [group?.value, group?.count]));
  const width = String(roots.length).length;
  return roots.map((root, index) => {
    const count = counts.get(root.value);
    return {
      ...root,
      code: String(index + 1).padStart(width, "0"),
      hue: notebookHostHueName(root.note, options.metadataCache, options.vault) || "",
      description: "",
      count: Number.isInteger(count) ? count : null,
    };
  });
}

// The modal's roots, rebuilt only when a new album report arrives. Null when
// this bob has no root field.
function recordCardModalRoots(modal) {
  const report = modal?.recordPlugin?.albumReportState?.()?.report || null;
  if (modal.rootChoicesReport !== report) {
    const app = modal.recordPlugin?.app;
    modal.rootChoicesReport = report;
    modal.rootChoices = recordCardRootChoices(report, recordWalkReportAlbum(report, modal.albumPath), {
      metadataCache: app?.metadataCache, vault: app?.vault,
    });
  }
  return modal.rootChoices || null;
}

// The row to start on when the stored root is not on offer. A project that
// moved starts on the root above it. A closed or deleted root starts on no
// row, so Enter cannot move the record to whichever root comes first.
function recordCardStoredRootPick(modal, target) {
  const choices = target?.field?.kind === "root" ? target.field.homeChoices : null;
  if (!choices || recordCardIsEmptyRuleTarget(target)
    || choices.some((choice) => choice.value === target.value)) return null;
  const album = recordWalkReportAlbum(modal.rootChoicesReport, modal.albumPath);
  const above = recordWalkReportedGroups(album).get(recordWalkStem(modal.recordPath));
  return choices.some((choice) => choice.value === above) ? above : "";
}

function recordCardRulesEnabled(modal) {
  const caps = Array.isArray(modal?.latestReport?.capabilities) ? modal.latestReport.capabilities : [];
  return modal?.sheetModel?.gate?.album?.choiceRulesCapable === true || caps.includes("album_choice_rules_v1");
}

function recordCardChoiceFor(field, value) {
  return (Array.isArray(field?.choices) ? field.choices : [])
    .find((choice) => String(choice?.value || "") === String(value || "")) || null;
}

function recordCardActiveRule(targets, fieldKey) {
  for (const source of targets || []) {
    if (source?.kind !== "choices" || source.field?.list === true) continue;
    const choice = recordCardChoiceFor(source.field, source.value);
    const set = choice?.rules?.set;
    if (set && typeof set === "object" && Object.prototype.hasOwnProperty.call(set, fieldKey)) {
      return { key: source.key, label: source.label || source.key, choice: choice.label || choice.value };
    }
  }
  return null;
}

function recordCardIsEmptyRuleTarget(target) {
  return !target || target.ghost || target.state === "missing" || target.state === "none"
    || target.value == null || String(target.value).trim() === "";
}

function recordCardRuleOps(target, choice, value) {
  const ops = [{ op: "field.set", field: target.key, value: String(value) }];
  const set = choice?.rules?.set;
  if (set && typeof set === "object" && !Array.isArray(set)) {
    for (const [field, literal] of Object.entries(set)) ops.push({ op: "field.set", field, value: literal });
  }
  return ops;
}

function recordCardRuleGloss(choice, fields, homes) {
  const rules = choice?.rules || {};
  const rows = [];
  const set = rules.set && typeof rules.set === "object" ? rules.set : {};
  for (const [key, value] of Object.entries(set)) {
    const field = (fields || []).find((row) => row?.key === key);
    let label = String(value ?? "");
    if (field?.kind === "area" || field?.kind === "root") label = homes.find((row) => row.value === label)?.label || label;
    else {
      const item = (field?.choices || []).find((row) => String(row.value || "") === label);
      if (item) label = String(item.label || item.value);
    }
    rows.push(`→ ● ${label || field?.label || key}`);
  }
  for (const key of Array.isArray(rules.require) ? rules.require : []) {
    rows.push(`✦ ${(fields || []).find((row) => row?.key === key)?.label || key}`);
  }
  return rows;
}

function recordCardPrefixOps(ops, prefix) {
  const before = Array.isArray(prefix) ? prefix : [];
  const after = Array.isArray(ops) ? ops : (ops ? [ops] : []);
  if (before.length <= after.length && before.every((op, i) => JSON.stringify(op) === JSON.stringify(after[i]))) return after;
  return [...before, ...after];
}

function recordCardRedirectRule(modal, target) {
  if (!target?.ruleBy) return false;
  const source = recordCardTargetByKey(modal.recordTargets(), target.ruleBy.key);
  if (!source) return false;
  modal.stage = null;
  modal.rulePendingOps = null;
  modal.rulePendingFields = [];
  modal.rulePendingSource = null;
  modal.selectedKey = source.key;
  modal.selectedIndex = modal.recordTargets().findIndex((row) => row.key === source.key);
  modal.statusKind = "refusal";
  modal.refusalMessage = `${target.label} is set by ${source.label} — choose ${source.label} to change it.`;
  modal.refusalHint = "";
  modal.paintRecordCard();
  return true;
}

function recordCardOpenRequired(modal, source, ops, keys) {
  const targets = modal.recordTargets();
  const next = keys.map((key) => recordCardTargetByKey(targets, key)).find(Boolean);
  if (!next) return false;
  modal.rulePendingOps = ops.slice();
  modal.rulePendingSource = source;
  modal.rulePendingField = next.key;
  modal.rulePendingFields = keys.filter((key) => key !== next.key);
  modal.ruleStageNote = `Required by ${source.label} · choose ${next.label}; both fields save together.`;
  modal.session?.setDraft?.(ops);
  modal.sessionState = modal.session?.getState?.() || modal.sessionState;
  modal.recordOpenStage(next.stageKind || recordCardStageKindFor(next.field), next.key);
  modal.stageNote = modal.ruleStageNote;
  modal.paintRecordCard();
  return true;
}

(function recordCardAreaRulesWire() {
  try {
    const proto = RecordCardModal.prototype;
    const baseStageKind = recordCardStageKindFor;
    recordCardStageKindFor = (field) => (field?.kind === "area" || Array.isArray(field?.homeChoices)) && field.list !== true
      ? "choices" : baseStageKind(field);
    const baseChoices = recordCardChoiceList;
    recordCardChoiceList = function recordCardChoiceListAreas(field, reportField) {
      if (Array.isArray(field?.homeChoices)) return field.homeChoices.slice();
      return baseChoices(field, reportField);
    };
    const baseTargets = proto.recordTargets;
    proto.recordTargets = function recordTargetsWithAreaRules() {
      const rows = baseTargets.call(this);
      const enabled = recordCardRulesEnabled(this);
      return rows.map((target) => {
        const homeChoices = target.field?.kind === "area" ? this.areaChoices || []
          : target.field?.kind === "root" ? recordCardModalRoots(this) : null;
        const field = homeChoices ? { ...target.field, homeChoices } : target.field;
        return {
          ...target,
          field,
          stageKind: homeChoices && field.list !== true ? "choices" : target.stageKind,
          ruleBy: enabled ? recordCardActiveRule(rows, target.key) : null,
        };
      });
    };

    const open = proto.recordOpenStage;
    proto.recordOpenStage = function recordOpenAreaRule(kind, key = this.selectedKey, options = {}) {
      if (recordCardRedirectRule(this, recordCardTargetByKey(this.recordTargets(), key))) return false;
      const result = open.call(this, kind, key, options);
      if (result && this.stage?.kind === "choices" && !options.filter && !options.prefix && !options.selectedChoice) {
        const pick = recordCardStoredRootPick(this, recordCardTargetByKey(this.recordTargets(), key));
        if (pick !== null && pick !== this.selectedChoice) {
          this.selectedChoice = pick;
          this.paintRecordCard();
        }
      }
      if (result && this.rulePendingSource && this.rulePendingField === key) {
        this.stageNote = this.ruleStageNote;
        this.paintRecordCard();
      }
      return result;
    };

    const applyChoice = proto.recordApplyChoice;
    proto.recordApplyChoice = async function recordApplyChoiceWithRules(value) {
      const target = this.stage ? recordCardTargetByKey(this.recordTargets(), this.stage.field) : this.recordSelected();
      if (!target || !value) return null;
      if (recordCardRedirectRule(this, target)) return null;
      const picked = String(value);
      if (this.rulePendingSource && this.rulePendingField === target.key) {
        const ops = recordCardPrefixOps([{ op: "field.set", field: target.key, value: picked }], this.rulePendingOps);
        const remaining = (this.rulePendingFields || []).filter((key) => recordCardIsEmptyRuleTarget(recordCardTargetByKey(this.recordTargets(), key)));
        if (remaining.length) return recordCardOpenRequired(this, this.rulePendingSource, ops, remaining);
        this.rulePendingOps = null;
        this.rulePendingFields = [];
        this.rulePendingSource = null;
        this.rulePendingField = "";
        return this.recordApplyOps(ops);
      }
      const choice = recordCardRulesEnabled(this) && target.kind === "choices" ? recordCardChoiceFor(target.field, picked) : null;
      if (choice) {
        const ops = recordCardRuleOps(target, choice, picked);
        const required = Array.isArray(choice.rules?.require) ? choice.rules.require : [];
        const missing = required.filter((key) => recordCardIsEmptyRuleTarget(recordCardTargetByKey(this.recordTargets(), key)));
        if (missing.length) return recordCardOpenRequired(this, target, ops, missing);
        return this.recordApplyOps(ops);
      }
      return applyChoice.call(this, picked);
    };

    const cancel = proto.recordCancelStage;
    proto.recordCancelStage = function recordCancelAreaRule(...args) {
      const source = this.rulePendingSource;
      this.rulePendingOps = null;
      this.rulePendingFields = [];
      this.rulePendingField = "";
      this.rulePendingSource = null;
      this.ruleStageNote = "";
      this.stageNote = "";
      const result = cancel.apply(this, args);
      if (source) {
        this.selectedKey = source.key;
        this.selectedIndex = this.recordTargets().findIndex((row) => row.key === source.key);
        this.paintRecordCard();
      }
      return result;
    };

    const clear = proto.recordClear;
    if (typeof clear === "function") proto.recordClear = function recordClearLocked(...args) {
      if (recordCardRedirectRule(this, this.recordSelected())) return null;
      return clear.apply(this, args);
    };
    const today = proto.recordApplyToday;
    if (typeof today === "function") proto.recordApplyToday = function recordApplyTodayLocked(...args) {
      if (recordCardRedirectRule(this, this.recordSelected())) return null;
      return today.apply(this, args);
    };

    let activeModal = null;
    const buildOps = recordCardBuildOps;
    recordCardBuildOps = function recordCardBuildRuleOps(target, draft, ...args) {
      const built = buildOps(target, draft, ...args);
      if (!built?.ok || !activeModal?.rulePendingOps?.length || activeModal.stage?.field !== target?.key) return built;
      return { ...built, ops: recordCardPrefixOps(built.ops, activeModal.rulePendingOps) };
    };
    for (const method of ["recordTypedInput", "recordSaveTyped"]) {
      const base = proto[method];
      if (typeof base !== "function") continue;
      proto[method] = function recordTypedWithRuleContext(...args) {
        const before = activeModal;
        activeModal = this;
        try { return base.apply(this, args); } finally { activeModal = before; }
      };
    }
    const retryOps = proto.recordTypedOpsForRetry;
    if (retryOps) proto.recordTypedOpsForRetry = function recordRetryOpsWithRules(...args) {
      const ops = retryOps.apply(this, args);
      return this.rulePendingOps?.length ? recordCardPrefixOps(ops, this.rulePendingOps) : ops;
    };
    const settle = proto.recordSettleApplyResult;
    if (settle) proto.recordSettleApplyResult = async function recordSettleRuleCascade(...args) {
      const result = await settle.apply(this, args);
      if (result?.ok) {
        this.rulePendingOps = null;
        this.rulePendingFields = [];
        this.rulePendingField = "";
        this.rulePendingSource = null;
        this.ruleStageNote = "";
        this.stageNote = "";
      }
      return result;
    };

    const paint = proto.recordPaintOptions;
    proto.recordPaintOptions = function recordPaintAreaRuleOptions(...args) {
      const options = paint.apply(this, args) || {};
      const target = this.stage ? recordCardTargetByKey(this.recordTargets(), this.stage.field) : this.recordSelected();
      if (target?.field?.homeChoices && this.stage?.kind === "choices") {
        const roots = target.field.kind === "root";
        options.choiceListLabel = roots ? "Roots" : "Areas";
        options.choiceFilterLabel = roots ? "Filter roots" : "Filter areas";
        const homes = recordCardChoiceList(target.field, options.reportField);
        options.visibleChoices = recordCardFilterChoices(homes, this.choiceFilter, this.choiceDigitPrefix);
      }
      if (this.rulePendingSource && target?.key === this.rulePendingField) options.stageNote = this.ruleStageNote;
      const album = this.sheetModel?.gate?.album;
      const fields = Array.isArray(album?.fields) ? album.fields : [];
      const homes = [...(this.areaChoices || []), ...(recordCardModalRoots(this) || [])];
      options.visibleChoices = (options.visibleChoices || []).map((choice) => ({
        ...choice, ruleGloss: recordCardRulesEnabled(this) ? recordCardRuleGloss(choice, fields, homes) : [],
      }));
      return options;
    };

    const onOpen = proto.onOpen;
    proto.onOpen = function recordOpenAreaChoices(...args) {
      this.areaChoices = [];
      const result = onOpen.apply(this, args);
      const hasArea = this.sheetModel?.gate?.album?.fields?.some((field) => field?.kind === "area");
      if (hasArea && typeof this.recordPlugin?.apiAreasReport === "function") {
        Promise.resolve(this.recordPlugin.apiAreasReport({ wait: true })).then((state) => {
          if (this.closed || !state?.report) return;
          const allAlbums = this.recordPlugin?.albumReportState?.()?.report || null;
          const album = typeof recordWalkReportAlbum === "function"
            ? recordWalkReportAlbum(allAlbums, this.albumPath)
            : (allAlbums?.albums || []).find((row) => recordCardAreaPath(row.path) === this.albumPath);
          this.areaChoices = recordCardAreaChoices(state.report, album);
          if (this.stage?.kind === "choices") this.paintRecordCard();
        }).catch(() => {});
      }
      return result;
    };
  } catch (_) {}
})();
