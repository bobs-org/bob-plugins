function bankFlagCleanTaskTitle(raw) {
  let text = String(raw || "");
  text = text.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[^\]\n]\][ \t]*/u, "");
  text = text.replace(/\s+\^[A-Za-z0-9-]+$/u, "");
  text = text.replace(/\[[A-Za-z][A-Za-z0-9_-]*\s*::[^\]]*\]/g, "");
  text = text.replace(/(?:^|\s)#task(?=$|\s)/gu, " ");
  if (typeof dependencyCleanTaskText === "function") {
    try { text = dependencyCleanTaskText(text); } catch (_) {}
  }
  return text.replace(/\s+/gu, " ").trim();
}

function bankFlagTruncateTitle(title, maxChars = BANK_FLAG_TITLE_CHIP_CHARS) {
  const clean = bankFlagCleanTaskTitle(title);
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

function bankFlagStatusFromSymbol(symbol) {
  if (symbol === "x" || symbol === "X") return "done";
  if (symbol === "-") return "cancelled";
  return "open";
}

function bankFlagResolveLinkFallback(flagLink, sourcePath, app, memoIndex = null) {
  if (!flagLink || !flagLink.target || !flagLink.blockId) return null;
  const cacheApi = app && app.metadataCache;
  if (!cacheApi || typeof cacheApi.getFirstLinkpathDest !== "function") {
    return {
      target: flagLink.target,
      path: `${flagLink.target.replace(/\.md$/i, "")}.md`,
      id: flagLink.blockId,
      status: "missing",
      title: "",
    };
  }
  const dest = cacheApi.getFirstLinkpathDest(flagLink.target, sourcePath || "");
  if (!dest || typeof dest.path !== "string") {
    return {
      target: flagLink.target,
      path: `${flagLink.target.replace(/\.md$/i, "")}.md`,
      id: flagLink.blockId,
      status: "missing",
      title: "",
    };
  }
  const path = bankFlagPath(dest.path);
  let title = "";
  let status = null;
  if (memoIndex instanceof Map) {
    const memoTask = memoIndex.get(`${path}\u0000${flagLink.blockId}`);
    if (memoTask) {
      const sym = typeof planTaskStatusSymbol === "function" ? planTaskStatusSymbol(memoTask) : " ";
      status = bankFlagStatusFromSymbol(sym);
      const rawDesc = typeof memoTask.originalMarkdown === "string"
        ? memoTask.originalMarkdown
        : (typeof memoTask.description === "string" ? memoTask.description : "");
      title = bankFlagCleanTaskTitle(rawDesc);
    }
  }
  const fileCache = typeof cacheApi.getFileCache === "function"
    ? cacheApi.getFileCache(dest)
    : (typeof cacheApi.getCache === "function" ? cacheApi.getCache(path) : null);
  const blockLine = typeof taskLinkMarkCachedBlockLine === "function"
    ? taskLinkMarkCachedBlockLine(fileCache, flagLink.blockId)
    : null;
  if (blockLine === null && !status) {
    return {
      target: flagLink.target,
      path,
      id: flagLink.blockId,
      status: "missing",
      title: "",
    };
  }
  if (!status && fileCache && Array.isArray(fileCache.listItems)) {
    const item = fileCache.listItems.find((entry) => entry?.position?.start?.line === blockLine);
    const sym = item && typeof item.task === "string" && item.task ? item.task[0] : null;
    if (sym === null) {
      status = "missing";
    } else {
      status = bankFlagStatusFromSymbol(sym);
    }
  }
  return {
    target: flagLink.target,
    path,
    id: flagLink.blockId,
    status: status || "open",
    title,
  };
}

function bankFlagChipModelForLink(token, flagLink, jsonRow, resolveFallback) {
  if (!flagLink) return null;
  const tasks = jsonRow && Array.isArray(jsonRow.flag_tasks) ? jsonRow.flag_tasks : [];
  let matched = tasks.find((entry) => entry && entry.id === flagLink.blockId &&
    (entry.target === flagLink.target || bankFlagRouteFromPath(entry.path) === bankFlagRouteFromPath(flagLink.target)));
  if (!matched) {
    matched = tasks.find((entry) => entry && entry.id === flagLink.blockId) || null;
  }
  if (!matched && typeof resolveFallback === "function") {
    matched = resolveFallback(flagLink, token && token.path ? token.path : "");
  }
  const status = matched && ["open", "done", "cancelled", "missing"].includes(matched.status)
    ? matched.status
    : "missing";
  const path = (matched && matched.path) || `${flagLink.target.replace(/\.md$/i, "")}.md`;
  const cleanTitle = bankFlagCleanTaskTitle(matched && matched.title ? matched.title : "");
  let label = "";
  let tone = "muted";
  let tooltip = "";
  if (status === "open") {
    const shortTitle = bankFlagTruncateTitle(cleanTitle);
    label = shortTitle ? `⚑ ${shortTitle}` : "⚑ open";
    tone = "amber";
    tooltip = cleanTitle ? `${cleanTitle} · Open flag task — click to open` : `${flagLink.target}#^${flagLink.blockId} · Open flag task — click to open`;
  } else if (status === "done") {
    label = "⚑ ✓";
    tone = "done";
    tooltip = cleanTitle ? `${cleanTitle} · Done` : `${flagLink.target}#^${flagLink.blockId} · Done`;
  } else if (status === "cancelled") {
    label = "⚑ ✕";
    tone = "cancelled";
    tooltip = cleanTitle ? `${cleanTitle} · Cancelled` : `${flagLink.target}#^${flagLink.blockId} · Cancelled`;
  } else {
    label = "⚑ missing?";
    tone = "missing";
    tooltip = `Flag task missing: ${flagLink.target}#^${flagLink.blockId}`;
  }
  return {
    target: flagLink.target,
    path,
    blockId: flagLink.blockId,
    status,
    title: cleanTitle,
    label,
    tone,
    tooltip,
    ariaLabel: tooltip,
    span: flagLink.span || null,
    rowPath: token && token.path ? token.path : "",
  };
}

function bankFlagChipModelsForRow(token, jsonRow, resolveFallback) {
  const links = token && Array.isArray(token.flagLinks) ? token.flagLinks : [];
  if (links.length === 0) return [];
  return links
    .map((link) => bankFlagChipModelForLink(token, link, jsonRow, resolveFallback))
    .filter(Boolean);
}

function bankFlagChipModelsFromJsonRow(row) {
  if (!row || !Array.isArray(row.flag_tasks) || row.flag_tasks.length === 0) return [];
  const token = {
    path: row.path || "",
    flagLinks: row.flag_tasks
      .map((task) => ({
        target: task && task.target ? String(task.target) : "",
        blockId: task && task.id ? String(task.id) : "",
      }))
      .filter((link) => link.target && link.blockId),
  };
  return bankFlagChipModelsForRow(token, row);
}

function bankFlagChipKey(model) {
  if (!model) return "";
  return [model.path, model.blockId, model.status, model.label, model.rowPath].join("|");
}

function bankFlagChipClass(model, options = {}) {
  const parts = ["bob-bank-mark-chip", "bob-bank-mark-flag-chip"];
  if (model && model.tone === "amber") parts.push("is-amber");
  if (model && model.tone === "done") parts.push("is-done");
  if (model && model.tone === "cancelled") parts.push("is-cancelled");
  if (model && model.tone === "missing") parts.push("is-missing");
  if (options && options.appended === true) parts.push("is-appended");
  return parts.join(" ");
}

function buildBankFlagChipElement(doc, model, options = {}) {
  if (!model || !doc || typeof doc.createElement !== "function") return null;
  return bankMarkEl(doc, "button", {
    type: "button",
    class: bankFlagChipClass(model, options),
    title: model.tooltip || "",
    "aria-label": model.ariaLabel || model.label,
    "data-flag-status": model.status,
    "data-flag-target": `${bankFlagRouteFromPath(model.path)}#^${model.blockId}`,
  }, model.label);
}

function bankFlagBindChip(node, model, plugin) {
  if (!node || !model) return node;
  if (typeof node.addEventListener === "function") {
    node.addEventListener("click", (event) => {
      try {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        if (plugin && typeof plugin.bankFlagChipActivate === "function") {
          void plugin.bankFlagChipActivate(model, event);
        }
      } catch (_) {}
    });
  }
  return node;
}

function bankFlagFindReadingAnchor(rowEl, model) {
  if (!rowEl || !model || typeof rowEl.querySelectorAll !== "function") return null;
  let anchors = [];
  try {
    anchors = Array.from(rowEl.querySelectorAll("a.internal-link"));
  } catch (_) {
    return null;
  }
  const wantId = `#^${model.blockId}`.toLowerCase();
  const wantTarget = bankFlagRouteFromPath(model.target).toLowerCase();
  const wantPath = bankFlagRouteFromPath(model.path).toLowerCase();
  for (const anchor of anchors) {
    if (!anchor) continue;
    const parent = anchor.parentNode;
    if (bankNodeHasClass(parent, "bob-bank-mark-native") || bankNodeHasClass(parent, "bob-bank-mark-host")) {
      continue;
    }
    const rawHref = String(
      (typeof anchor.getAttribute === "function" && (anchor.getAttribute("data-href") || anchor.getAttribute("href"))) || "",
    ).trim();
    const pipe = rawHref.indexOf("|");
    const dest = (pipe >= 0 ? rawHref.slice(0, pipe) : rawHref).toLowerCase();
    if (!dest.endsWith(wantId)) continue;
    const destTarget = dest.slice(0, dest.length - wantId.length).replace(/\.md$/i, "").replace(/^\.\//, "");
    if (!destTarget || destTarget === wantTarget || destTarget === wantPath || destTarget.endsWith(`/${wantTarget}`)) {
      return anchor;
    }
  }
  return null;
}

function bankFlagWrapReadingAnchor(rowEl, model, plugin) {
  try {
    const anchor = bankFlagFindReadingAnchor(rowEl, model);
    if (!anchor || !anchor.parentNode) return false;
    const parent = anchor.parentNode;
    const doc = rowEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    const host = bankMarkEl(doc, "span", { class: "bob-bank-mark-host" });
    const native = bankMarkEl(doc, "span", { class: "bob-bank-mark-native" });
    const chip = buildBankFlagChipElement(doc, model);
    if (!host || !native || !chip) return false;
    bankFlagBindChip(chip, model, plugin);
    if (typeof parent.insertBefore !== "function" || typeof native.appendChild !== "function") return false;
    parent.insertBefore(host, anchor);
    native.appendChild(anchor);
    host.appendChild(native);
    host.appendChild(chip);
    return true;
  } catch (_) {
    return false;
  }
}

function bankFlagAppendReadingChip(rowEl, model, plugin) {
  try {
    if (!rowEl || !model) return false;
    const doc = rowEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    const chip = buildBankFlagChipElement(doc, model, { appended: true });
    if (!chip || typeof rowEl.appendChild !== "function") return false;
    bankFlagBindChip(chip, model, plugin);
    rowEl.appendChild(chip);
    return true;
  } catch (_) {
    return false;
  }
}

function bankFlagRowOverlapWarnings(row) {
  const tasks = row && Array.isArray(row.flagTasks) ? row.flagTasks : [];
  return tasks.filter((task) => task && task.status === "open");
}

function bankFlagCollectExistingTasks(options = {}) {
  const byKey = new Map();
  const selectedRows = Array.isArray(options.selectedRows) ? options.selectedRows : [];
  const selectedIdsByKey = new Map();
  for (const row of selectedRows) {
    for (const task of Array.isArray(row?.flagTasks) ? row.flagTasks : []) {
      if (task && task.path && task.id) {
        const key = `${bankFlagPath(task.path)}#${task.id}`;
        const set = selectedIdsByKey.get(key) || new Set();
        set.add(bankFlagRowKey(row));
        selectedIdsByKey.set(key, set);
      }
    }
    for (const link of Array.isArray(row?.flagLinks) ? row.flagLinks : []) {
      if (link && link.target && link.blockId) {
        const path = `${bankFlagRouteFromPath(link.target)}.md`;
        const key = `${path}#${link.blockId}`;
        const set = selectedIdsByKey.get(key) || new Set();
        set.add(bankFlagRowKey(row));
        selectedIdsByKey.set(key, set);
      }
    }
  }
  const absorbReportRows = (report) => {
    for (const day of Array.isArray(report?.days) ? report.days : []) {
      for (const row of Array.isArray(day?.rows) ? day.rows : []) {
        const rowId = bankFlagRowKey({ ...row, path: row.path || day.path, lineText: "" }) || `${row.path || day.path}:${row.line}`;
        for (const task of Array.isArray(row?.flag_tasks) ? row.flag_tasks : []) {
          if (!task || task.status !== "open" || !task.path || !task.id) continue;
          const path = bankFlagPath(task.path);
          const key = `${path}#${task.id}`;
          let item = byKey.get(key);
          if (!item) {
            item = {
              key,
              path,
              route: bankFlagRouteFromPath(path),
              id: task.id,
              targetSpec: `${bankFlagRouteFromPath(path)}#^${task.id}`,
              title: bankFlagCleanTaskTitle(task.title || "") || `${bankFlagRouteFromPath(path)}#^${task.id}`,
              rowKeys: new Set(),
            };
            byKey.set(key, item);
          }
          item.rowKeys.add(rowId);
        }
      }
    }
  };
  absorbReportRows(options.flaggedListReport);
  absorbReportRows(options.monthReport);
  for (const report of Array.isArray(options.reports) ? options.reports : []) {
    absorbReportRows(report);
  }
  for (const task of Array.isArray(options.memoTasks) ? options.memoTasks : []) {
    if (!task || typeof task !== "object") continue;
    const rawPath = (typeof planTaskPath === "function" ? planTaskPath(task) : "") || task.path || "";
    const id = (typeof planTaskBlockId === "function" ? planTaskBlockId(task) : null) || task.id || task.blockId || "";
    if (!rawPath || !id || !String(id).startsWith("flag-")) continue;
    const sym = typeof planTaskStatusSymbol === "function" ? planTaskStatusSymbol(task) : " ";
    if (sym === "x" || sym === "X" || sym === "-") continue;
    const path = bankFlagPath(rawPath);
    const key = `${path}#${id}`;
    if (!byKey.has(key)) {
      const rawDesc = typeof task.originalMarkdown === "string"
        ? task.originalMarkdown
        : (typeof task.description === "string" ? task.description : "");
      byKey.set(key, {
        key,
        path,
        route: bankFlagRouteFromPath(path),
        id,
        targetSpec: `${bankFlagRouteFromPath(path)}#^${id}`,
        title: bankFlagCleanTaskTitle(rawDesc) || `${bankFlagRouteFromPath(path)}#^${id}`,
        rowKeys: new Set(),
      });
    }
  }
  const out = [];
  for (const item of byKey.values()) {
    const linked = selectedIdsByKey.get(item.key);
    const alreadyLinkedToSelected = Boolean(
      linked && selectedRows.length > 0 && selectedRows.some((row) => linked.has(bankFlagRowKey(row))),
    );
    out.push({
      key: item.key,
      path: item.path,
      route: item.route,
      id: item.id,
      targetSpec: item.targetSpec,
      title: item.title,
      rowCount: item.rowKeys.size,
      alreadyLinkedToSelected,
    });
  }
  out.sort((a, b) => Number(a.alreadyLinkedToSelected) - Number(b.alreadyLinkedToSelected) ||
    a.route.localeCompare(b.route) ||
    a.title.localeCompare(b.title));
  return out;
}
