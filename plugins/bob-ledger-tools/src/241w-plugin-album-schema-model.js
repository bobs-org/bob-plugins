// Presentation helpers for the album schema summary, chip rows, and
// YAML jump targets. Report strings stay plain text; counts are optional
// so older list JSON without report-additions still paints.
function albumHeaderSummaryText(model) {
  if (!model) return "";
  if (model.schemaInvalid) {
    const error = (model.issues || []).find((issue) => issue.severity === "error");
    return String(error?.message || "The album schema is invalid.");
  }
  if (model.emptySchema) {
    const sample = model.captureText || "Name @album/";
    return `No fields yet — add one so ${sample} can collect facts.`;
  }
  const parts = [model.schemaLabel || "Album"];
  const count = (model.fields || []).length;
  parts.push(`${count} field${count === 1 ? "" : "s"}`);
  if (model.datedNotes) parts.push("dated notes");
  if (model.groupingClause) parts.push(model.groupingClause);
  return parts.join(" · ");
}

function albumHeaderRecordCountPhrase(model) {
  const count = Number.isInteger(model?.records) ? model.records : 0;
  const noun = String(model?.noun || "record");
  const singular = String(model?.singular || noun);
  const plural = String(model?.plural || `${noun}s`);
  return `${count} ${count === 1 ? singular : plural}`;
}

function albumHeaderStatsText(model) {
  if (!model) return "";
  const parts = [albumHeaderRecordCountPhrase(model)];
  if (model.datedNotes) parts.push("dated notes");
  if (model.groupingClause) parts.push(model.groupingClause);
  return parts.join(" · ");
}

function albumHeaderIssueText(issue) {
  const message = String(issue?.message || issue?.code || "");
  const path = albumHeaderPath(issue?.path);
  return path ? `${path} — ${message}` : message;
}

function albumHeaderIssueKey(issue) {
  return `issue:${encodeURIComponent(JSON.stringify([
    issue?.code || "lint", albumHeaderPath(issue?.path),
    issue?.line || "", issue?.keyPath || issue?.key_path || "",
  ]))}`;
}

function albumHeaderKindText(field) {
  if (!field) return "";
  const bits = [];
  const kind = String(field.kind || "text");
  const hasChoices = Array.isArray(field.choices) && field.choices.length > 0;
  if (!hasChoices) {
    if (field.list) bits.push(`list of ${kind || "text"}`);
    else if (kind === "number" && (field.min != null || field.max != null)) {
      const min = field.min == null ? "…" : String(field.min);
      const max = field.max == null ? "…" : String(field.max);
      bits.push(`number ${min}–${max}`);
    } else bits.push(kind);
  }
  if (field.suggest) bits.push("suggest");
  if (field.numbered) bits.push("numbered");
  return bits.join(" · ");
}

function albumHeaderChoiceDisplay(choice) {
  const label = String(choice?.label || choice?.value || "");
  if (!label) return "";
  return Number.isInteger(choice?.count) ? `${label} ${choice.count}` : label;
}

function albumHeaderFilledText(field, records) {
  if (!Number.isInteger(field?.filled) || !Number.isInteger(records)) return "";
  return `set on ${field.filled} of ${records}`;
}

// The one field that says where a root album's records belong: `area`, or
// `root` on a bob that has it. bob keeps it required and refuses to remove it.
function albumSchemaIsHomeField(model, field) {
  const kind = String(field?.kind || "");
  return model?.rootAlbum === true
    && (kind === "area" || (kind === "root" && model.rootFieldCapable === true));
}

// The notes a home field can name, or null for every other field.
function albumSchemaHomeChoices(model, field) {
  const kind = String(field?.kind || "");
  if (kind === "area") return Array.isArray(model?.areaChoices) ? model.areaChoices : [];
  return kind === "root" && Array.isArray(model?.rootChoices) ? model.rootChoices : null;
}

function albumHeaderPresentField(field, model) {
  const key = String(field?.key || "");
  const indexBy = String(model?.indexBy || "");
  const facets = Array.isArray(model?.indexFacets) ? model.indexFacets : [];
  // groupsWalk names the same effective walk_by key as walksRecords in the
  // cabinet's grouping vocabulary. Both are display-only; the `w` gesture
  // owns the write path, so neither flag queues an op.
  const groupsWalk = Boolean(key) && key === String(model?.walkBy || "");
  const homeField = albumSchemaIsHomeField(model, field);
  const walkModeText = homeField
    ? (model.walkByDisabled === true
      ? "Walk by: Flat (disabled)"
      : (model.walkBy === key
        ? `Walk by: ${field.label || key}${model.walkByOrigin === "root_default" ? " (root default)" : ""}`
        : ""))
    : "";
  const rawChoices = (Array.isArray(field?.choices) ? field.choices : []).map((choice) => ({
    ...choice,
    display: albumHeaderChoiceDisplay(choice),
  }));
  let choices = rawChoices;
  let hasNesting = false;
  if (typeof albumChoiceOutline === "function") {
    const outline = albumChoiceOutline(rawChoices, { list: field?.list === true });
    hasNesting = outline.hasNesting === true;
    if (outline.ok && Array.isArray(outline.nodes) && outline.nodes.length) {
      const byValue = new Map(rawChoices.map((choice) => [String(choice.value || ""), choice]));
      choices = outline.nodes.map((node) => {
        const choice = byValue.get(node.key);
        if (!choice) return null;
        return {
          ...choice,
          display: albumHeaderChoiceDisplay(choice),
          depth: hasNesting ? node.depth : undefined,
          parent: node.parent,
          ancestors: node.ancestors,
          ancestorLabels: node.ancestorLabels,
        };
      }).filter(Boolean);
    }
  }
  return {
    ...field,
    kindText: albumHeaderKindText(field),
    rootLocked: homeField,
    filledText: albumHeaderFilledText(field, model?.records),
    groupsIndex: Boolean(key) && key === indexBy,
    subgroupsIndex: Boolean(key) && key !== indexBy && facets.includes(key),
    walksRecords: Boolean(key) && key === model.walkBy,
    groupsWalk,
    walkModeText,
    hasNesting,
    choices,
  };
}

function albumHeaderYamlLine(model, target = {}) {
  if (Number.isInteger(target.line) && target.line > 0) return target.line;
  if (target.fieldKey) {
    const field = (model?.fields || []).find((item) => item.key === target.fieldKey);
    if (Number.isInteger(field?.line) && field.line > 0) return field.line;
  }
  if (target.issue) {
    if (Number.isInteger(target.issue.line) && target.issue.line > 0) return target.issue.line;
  }
  const firstIssue = (model?.issues || []).find((issue) => Number.isInteger(issue.line) && issue.line > 0);
  if (firstIssue) return firstIssue.line;
  const firstField = (model?.fields || []).find((field) => Number.isInteger(field.line) && field.line > 0);
  return firstField ? firstField.line : null;
}

// Blocking schema issues drive a health-aware session fold. Paths are part of
// each message so a replacement diagnostic gets its own signature; warnings
// remain attention only and never force the schema open.
function albumHeaderFoldProblems(model) {
  if (!model?.schemaInvalid) return "";
  const errors = (model.issues || [])
    .filter((issue) => issue?.severity === "error")
    .map((issue) => albumHeaderIssueText(issue))
    .sort();
  return `schema-invalid:${JSON.stringify(errors)}`;
}

function albumHeaderFoldAttention(model) {
  const errors = (model?.issues || []).filter((issue) => issue?.severity === "error");
  if (model?.schemaInvalid) {
    const count = Math.max(errors.length, 1);
    return {
      icon: "✗",
      word: `${count} ${count === 1 ? "problem" : "problems"}`,
      tone: "error",
      title: errors.map((issue) => albumHeaderIssueText(issue)).filter(Boolean).join(" · ") || "The album schema is invalid.",
    };
  }
  const warnings = (model?.issues || []).filter((issue) => issue?.severity === "warning");
  if (!warnings.length) return null;
  return {
    icon: "⚠",
    word: `${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}`,
    tone: "warn",
    title: warnings.map((issue) => albumHeaderIssueText(issue)).filter(Boolean).join(" · "),
  };
}

// The folded schema line for a healthy schema:
// Schema · N fields[ · grouping][ · dated notes] · <record count>.
function albumHeaderFoldText(model) {
  if (!model) return "";
  const count = (model.fields || []).length;
  const parts = ["Schema", `${count} field${count === 1 ? "" : "s"}`];
  if (model.groupingClause) parts.push(model.groupingClause);
  if (model.datedNotes) parts.push("dated notes");
  parts.push(albumHeaderRecordCountPhrase(model));
  return parts.join(" · ");
}

function albumHeaderIsDesktopPlatform(platform) {
  try {
    const host = platform === undefined ? Platform : platform;
    return Boolean(host && host.isDesktopApp === true);
  } catch (_) {
    return false;
  }
}
