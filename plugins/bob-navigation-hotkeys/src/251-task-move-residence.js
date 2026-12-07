// Pure JavaScript twin of bob-cli's ref_residence::apply_residence_text.
// Keep this byte-preserving rule pinned by the mirrored golden vectors.
function parseTaskMoveReadingTaskLine(line) {
  const text = String(line || "");
  if (!REF_AFTER_TASK_RE.test(text)) return null;
  const blockId = getTrailingBlockId(text);
  if (!blockId || !blockId.startsWith("ref-")) return null;
  const link = /\[\[([^\]\n]*)\]\]/.exec(text);
  if (!link) return null;
  const inside = String(link[1] || "");
  const target = inside.split("|")[0].split("#")[0].trim();
  if (!target) return null;
  const alias = inside.includes("|") ? inside.slice(inside.indexOf("|") + 1).trim() : "";
  return Object.freeze({ target, blockId, alias });
}

function taskMoveResidenceSplitLines(value) {
  const text = String(value || "");
  const lines = [];
  let offset = 0;
  while (offset < text.length) {
    const newline = text.indexOf("\n", offset);
    if (newline === -1) {
      lines.push({ text: text.slice(offset), ending: "" });
      break;
    }
    const crlf = newline > offset && text[newline - 1] === "\r";
    const end = crlf ? newline - 1 : newline;
    lines.push({ text: text.slice(offset, end), ending: crlf ? "\r\n" : "\n" });
    offset = newline + 1;
  }
  return lines;
}

function taskMoveResidenceJoinLines(lines) {
  return (Array.isArray(lines) ? lines : [])
    .map((line) => String(line.text || "") + String(line.ending || ""))
    .join("");
}

function taskMoveResidenceDelimiter(line) {
  return /^\s*(?:---|\.\.\.)\s*$/.test(String(line || ""));
}

function taskMoveResidenceFrontmatter(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return { state: "none", close: -1 };
  const first = String(lines[0].text || "").replace(/^\uFEFF/, "").trimEnd();
  if (first !== "---") return { state: "none", close: -1 };
  for (let index = 1; index < lines.length; index += 1) {
    if (taskMoveResidenceDelimiter(lines[index].text)) {
      return { state: "closed", close: index };
    }
  }
  return { state: "unclosed", close: -1 };
}

function taskMoveResidenceSplitComment(after) {
  const text = String(after || "");
  let quote = null;
  let escaped = false;
  let commentAt = -1;
  for (let index = 0; index < text.length; index += 1) {
    const cell = text[index];
    if (quote === '"' && escaped) {
      escaped = false;
      continue;
    }
    if (quote === '"' && cell === "\\") {
      escaped = true;
      continue;
    }
    if (quote && cell === quote) {
      quote = null;
      continue;
    }
    if (!quote && (cell === '"' || cell === "'")) {
      quote = cell;
      continue;
    }
    if (cell === "#" && (index === 0 || /[ \t]/.test(text[index - 1]))) {
      commentAt = index;
      break;
    }
  }
  const beforeComment = commentAt === -1 ? text : text.slice(0, commentAt);
  const commentText = commentAt === -1 ? "" : text.slice(commentAt);
  const gap = /^[ \t]*/.exec(beforeComment)[0];
  const valueAndTrailing = beforeComment.slice(gap.length);
  const trailing = /[ \t]*$/.exec(valueAndTrailing)[0];
  const value = valueAndTrailing.slice(0, valueAndTrailing.length - trailing.length);
  return {
    gap,
    value,
    trailing,
    comment: commentText ? trailing + commentText : "",
  };
}

function taskMoveResidenceNormalizeParent(value) {
  let text = String(value || "").trim();
  if (text.length >= 2) {
    const first = text[0];
    if ((first === '"' || first === "'") && text[text.length - 1] === first) {
      text = text.slice(1, -1).trim();
    }
  }
  if (text.startsWith("[[") && text.endsWith("]]")) text = text.slice(2, -2);
  return text.split("|")[0].split("#")[0].trim();
}

function taskMoveResidenceParentEdit(lines, close, route, ending) {
  const exact = [];
  let fuzzy = false;
  for (let index = 1; index < close; index += 1) {
    const text = String((lines[index] && lines[index].text) || "");
    if (!text.trim() || /^\s*#/.test(text) || /^[ \t]/.test(text)) continue;
    const colon = text.indexOf(":");
    if (colon < 0) continue;
    const key = text.slice(0, colon).trim();
    if (key === "parent") {
      exact.push({ index, keyPart: text.slice(0, colon + 1), after: text.slice(colon + 1) });
    } else if (key.toLowerCase() === "parent") {
      fuzzy = true;
    }
  }
  if (exact.length > 1) return { ok: false, reason: "ambiguous_parent" };
  const quoted = '"[[' + route + ']]"';
  if (exact.length === 0) {
    if (fuzzy) return { ok: false, reason: "ambiguous_parent" };
    lines.splice(close, 0, { text: "parent: " + quoted, ending });
    return { ok: true, changed: true, before: null, bodyIndex: close + 2 };
  }

  const entry = exact[0];
  const parts = taskMoveResidenceSplitComment(entry.after);
  const rawValue = parts.value.trim();
  if (!rawValue) {
    let child = entry.index + 1;
    while (child < close) {
      const text = String(lines[child].text || "");
      if (!text.trim() || /^\s*#/.test(text)) {
        child += 1;
        continue;
      }
      break;
    }
    if (child < close && /^[ \t]/.test(String(lines[child].text || ""))) {
      return { ok: false, reason: "list_parent" };
    }
    lines[entry.index].text = entry.keyPart + (parts.gap || " ") + quoted + parts.comment;
    return { ok: true, changed: true, before: null, bodyIndex: close + 1 };
  }

  const bare = rawValue.length >= 2 &&
    ((rawValue[0] === '"' && rawValue.endsWith('"')) ||
      (rawValue[0] === "'" && rawValue.endsWith("'")))
    ? rawValue.slice(1, -1).trim()
    : rawValue;
  const singleWikilink = bare.startsWith("[[") && bare.endsWith("]]");
  if (bare.includes(",") || bare.startsWith("|") || bare.startsWith(">") ||
      (bare.startsWith("[") && !singleWikilink)) {
    return { ok: false, reason: "list_parent" };
  }
  const before = taskMoveResidenceNormalizeParent(rawValue);
  if (before === route) {
    return { ok: true, changed: false, before: before || null, bodyIndex: close + 1 };
  }
  lines[entry.index].text = entry.keyPart + parts.gap + quoted + parts.comment;
  return { ok: true, changed: true, before: before || null, bodyIndex: close + 1 };
}

function taskMoveResidenceFenceSet(lines, start, end) {
  const fenced = new Set();
  let active = null;
  for (let index = start; index < end; index += 1) {
    const text = String((lines[index] && lines[index].text) || "");
    if (!active) {
      const opener = /^ {0,3}(\x60{3,}|~{3,})/.exec(text);
      if (opener) {
        active = { marker: opener[1][0], length: opener[1].length };
        fenced.add(index);
      }
      continue;
    }
    fenced.add(index);
    const close = new RegExp("^ {0,3}" + active.marker + "{" + active.length + ",}\\s*$");
    if (close.test(text)) active = null;
  }
  return fenced;
}

function taskMoveResidenceHeadingLevel(line) {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(String(line || ""));
  return match ? match[1].length : 0;
}

function taskMoveResidenceEmbed(line) {
  const text = String(line || "").trim();
  const match = /^!\[\[([^\]\n]*)\]\]$/.exec(text);
  if (!match || match[1].includes("|")) return null;
  const block = /^(.*?)#\^([A-Za-z0-9-]+)$/.exec(match[1]);
  if (!block || !block[1].trim()) return null;
  return { target: block[1].trim(), blockId: block[2], text };
}

function taskMoveResidenceFindManagedEmbed(lines, bodyIndex) {
  const start = Math.max(0, bodyIndex);
  const fenced = taskMoveResidenceFenceSet(lines, start, lines.length);
  let h1 = -1;
  let end = lines.length;
  for (let index = start; index < lines.length; index += 1) {
    if (fenced.has(index)) continue;
    const text = String(lines[index].text || "");
    if (text.includes("<!-- highlights:begin -->")) {
      end = index;
      break;
    }
    const level = taskMoveResidenceHeadingLevel(text);
    if (level === 1 && h1 === -1) {
      h1 = index;
      continue;
    }
    if (h1 !== -1 && level === 2) {
      end = index;
      break;
    }
  }
  const from = h1 === -1 ? start : h1 + 1;
  if (h1 === -1) {
    end = lines.length;
    for (let index = start; index < lines.length; index += 1) {
      if (fenced.has(index)) continue;
      const text = String(lines[index].text || "");
      if (text.includes("<!-- highlights:begin -->") ||
          taskMoveResidenceHeadingLevel(text) === 2) {
        end = index;
        break;
      }
    }
  }
  for (let index = from; index < end; index += 1) {
    if (fenced.has(index)) continue;
    const text = String(lines[index].text || "");
    if (text.includes("<!-- highlights:begin -->")) break;
    const level = taskMoveResidenceHeadingLevel(text);
    if (level >= 2 || (h1 !== -1 && level > 0)) break;
    const trimmed = text.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("![[" ) && trimmed.endsWith("]]")) {
      const embed = taskMoveResidenceEmbed(trimmed);
      if (embed) return { ...embed, lineIndex: index };
      continue;
    }
    break;
  }
  if (h1 !== -1) return null;
  for (let index = from; index < end; index += 1) {
    if (fenced.has(index)) continue;
    const embed = taskMoveResidenceEmbed(lines[index].text);
    if (embed) return { ...embed, lineIndex: index };
  }
  return null;
}

function taskMoveResidenceHealEmbed(lines, bodyIndex, route, blockId) {
  const expected = "![["
    + route + "#^" + blockId + "]]";
  const found = taskMoveResidenceFindManagedEmbed(lines, bodyIndex);
  if (found) {
    if (found.target === route && found.blockId === blockId) return false;
    lines[found.lineIndex].text = expected;
    return true;
  }
  const fenced = taskMoveResidenceFenceSet(lines, bodyIndex, lines.length);
  let h1 = -1;
  for (let index = bodyIndex; index < lines.length; index += 1) {
    if (!fenced.has(index) && taskMoveResidenceHeadingLevel(lines[index].text) === 1) {
      h1 = index;
      break;
    }
  }
  if (h1 === -1) return false;
  const ending = (lines[h1] && lines[h1].ending) || "\n";
  const blank = () => ({ text: "", ending });
  if (!lines[h1 + 1] || String(lines[h1 + 1].text || "").trim()) {
    lines.splice(h1 + 1, 0, blank());
  }
  if (!lines[h1 + 2] || String(lines[h1 + 2].text || "").trim() !== expected) {
    lines.splice(h1 + 2, 0, { text: expected, ending });
  } else {
    return false;
  }
  if (!lines[h1 + 3] || String(lines[h1 + 3].text || "").trim()) {
    lines.splice(h1 + 3, 0, blank());
  }
  return true;
}

function taskMoveResidenceSkip(reason, embedBefore = null) {
  return Object.freeze({
    outcome: "skipped",
    reason,
    parentBefore: null,
    parentAfter: null,
    embedBefore,
    embedAfter: null,
    embedUpdated: false,
    noteAfter: null,
  });
}

function applyTaskMoveResidenceText(refNoteContents, movedLine, route, oldBlockId = null) {
  let lines = taskMoveResidenceSplitLines(refNoteContents);
  const fence = taskMoveResidenceFrontmatter(lines);
  const originalBodyIndex = fence.state === "closed" ? fence.close + 1 : 0;
  const originalEmbed = taskMoveResidenceFindManagedEmbed(lines, originalBodyIndex);
  const embedBefore = originalEmbed ? originalEmbed.text : null;
  const task = parseTaskMoveReadingTaskLine(movedLine);
  if (!task) return taskMoveResidenceSkip("not_reading_task", embedBefore);
  const oldId = oldBlockId && oldBlockId !== task.blockId ? String(oldBlockId) : null;
  if (fence.state === "unclosed") return taskMoveResidenceSkip("unclosed_frontmatter", embedBefore);
  if (originalEmbed && originalEmbed.blockId !== task.blockId && originalEmbed.blockId !== oldId) {
    return taskMoveResidenceSkip("embed_disagree", embedBefore);
  }

  const text = String(refNoteContents || "");
  const ending = text.includes("\r\n") ? "\r\n" : "\n";
  let parentBefore = null;
  let parentChanged = false;
  let bodyIndex = 0;
  if (fence.state === "none") {
    const bom = lines.length && String(lines[0].text || "").startsWith("\uFEFF") ? "\uFEFF" : "";
    const body = lines.slice();
    if (bom && body.length) body[0] = { ...body[0], text: body[0].text.slice(1) };
    lines = [
      { text: bom + "---", ending },
      { text: 'parent: "[[' + route + ']]"', ending },
      { text: "---", ending },
      ...body,
    ];
    parentChanged = true;
    bodyIndex = 3;
  } else {
    const parent = taskMoveResidenceParentEdit(lines, fence.close, route, ending);
    if (!parent.ok) return taskMoveResidenceSkip(parent.reason, embedBefore);
    parentBefore = parent.before;
    parentChanged = parent.changed;
    bodyIndex = parent.bodyIndex;
  }
  const embedUpdated = taskMoveResidenceHealEmbed(lines, bodyIndex, route, task.blockId);
  if (!parentChanged && !embedUpdated) {
    return Object.freeze({
      outcome: "unchanged",
      reason: null,
      parentBefore: null,
      parentAfter: null,
      embedBefore,
      embedAfter: null,
      embedUpdated: false,
      noteAfter: null,
    });
  }
  return Object.freeze({
    outcome: "updated",
    reason: null,
    parentBefore,
    parentAfter: route,
    embedBefore,
    embedAfter: embedUpdated ? "![["
      + route + "#^" + task.blockId + "]]" : null,
    embedUpdated,
    noteAfter: taskMoveResidenceJoinLines(lines),
  });
}

function taskMoveResidenceResolveNotePath(target, contents) {
  const raw = String(target || "").trim().replace(/\\/g, "/");
  if (!raw) return null;
  const paths = Array.from(contents.keys())
    .map((path) => normalizeVaultRelativePath(path))
    .filter(Boolean);
  if (raw.includes("/")) {
    if (raw.split("/")[0] !== "ref") return null;
    const normalized = normalizeVaultRelativePath(raw.replace(/\.md$/i, "") + ".md");
    if (!normalized || !normalized.startsWith("ref/")) return null;
    if (contents.has(normalized)) return normalized;
    return paths.find((path) => path.toLowerCase() === normalized.toLowerCase()) || null;
  }
  const basename = raw.replace(/\.md$/i, "").toLowerCase();
  const hits = paths.filter((path) =>
    path.startsWith("ref/") &&
    path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "").toLowerCase() === basename,
  );
  return hits.length === 1 ? hits[0] : null;
}

function taskMoveResidenceCollectClaimants(refPath, contents) {
  const claimants = [];
  for (const [path, content] of contents.entries()) {
    const normalizedPath = normalizeVaultRelativePath(path);
    if (!normalizedPath || normalizedPath === "done" || normalizedPath.startsWith("done/")) continue;
    const lines = splitMarkdownContent(String(content || "")).lines;
    for (let index = 0; index < lines.length; index += 1) {
      const task = parseTaskMoveReadingTaskLine(lines[index]);
      if (!task || taskMoveResidenceResolveNotePath(task.target, contents) !== refPath) continue;
      claimants.push({
        path: normalizedPath,
        lineIndex: index,
        blockId: task.blockId,
        open: isOpenObsidianTaskLine(lines[index]),
      });
    }
  }
  return claimants;
}

function taskMoveResidenceTitle(noteContents, task) {
  const fallback = task.alias ||
    String(task.target || "").split("/").pop().replace(/\.md$/i, "") ||
    "Reference";
  const lines = taskMoveResidenceSplitLines(noteContents);
  const frontmatter = taskMoveResidenceFrontmatter(lines);
  if (frontmatter.state !== "closed") return fallback;
  const source = lines.slice(1, frontmatter.close).map((line) => line.text).join("\n");
  try {
    const parsed = typeof parseYaml === "function" ? parseYaml(source) : null;
    const title = parsed && typeof parsed.title === "string" ? parsed.title.trim() : "";
    if (title) return title;
  } catch (_error) {
    // The task link alias remains a safe display fallback.
  }
  const titleLine = /^title:[ \t]*(.*)$/m.exec(source);
  if (!titleLine) return fallback;
  const title = titleLine[1].trim().replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_match, double, single) => double == null ? single : double).trim();
  return title || fallback;
}

function planTaskMoveReferenceResidence(options = {}) {
  const changes = options.changes instanceof Map ? options.changes : new Map();
  const movedBlocks = Array.isArray(options.movedBlocks) ? options.movedBlocks : [];
  const destinationPath = normalizeVaultRelativePath(options.destinationPath);
  const otherContents = options.otherContents instanceof Map ? options.otherContents : new Map();
  const contents = new Map(otherContents);
  for (const [path, change] of changes.entries()) {
    if (change && typeof change.after === "string") contents.set(path, change.after);
  }
  const updates = [];
  const warnings = [];
  if (!destinationPath || destinationPath.includes("/")) {
    if (movedBlocks.some((block) => parseTaskMoveReadingTaskLine(block && block[0]))) {
      warnings.push({ reason: "list_parent" });
    }
    return { updates, warnings };
  }
  const route = destinationPath.replace(/\.md$/i, "");
  const replacements = options.idReplacements instanceof Map ? options.idReplacements : new Map();
  for (const block of movedBlocks) {
    const line = String((block && block[0]) || "");
    const task = parseTaskMoveReadingTaskLine(line);
    if (!task) continue;
    const refPath = taskMoveResidenceResolveNotePath(task.target, contents);
    if (!refPath) continue;
    const claimants = taskMoveResidenceCollectClaimants(refPath, contents);
    const openClaimants = claimants.filter((claimant) => claimant.open);
    const movedClaimant = claimants.find((claimant) =>
      claimant.path === destinationPath && claimant.blockId === task.blockId,
    );
    if (openClaimants.length > 1) {
      warnings.push({ note: refPath, reason: "ambiguous_parent" });
      continue;
    }
    if (!movedClaimant ||
        (openClaimants.length === 1 && openClaimants[0] !== movedClaimant) ||
        (!movedClaimant.open && claimants.length !== 1)) {
      warnings.push({ note: refPath, reason: "ambiguous_parent" });
      continue;
    }
    if (!movedClaimant.open && claimants.length > 1) {
      warnings.push({ note: refPath, reason: "ambiguous_parent" });
      continue;
    }
    const current = contents.get(refPath);
    if (typeof current !== "string") continue;
    const replacement = Array.from(replacements.entries()).find((entry) => entry[1] === task.blockId);
    const oldBlockId = replacement ? replacement[0] : null;
    const outcome = applyTaskMoveResidenceText(current, line, route, oldBlockId);
    if (outcome.outcome === "updated") {
      const prior = changes.get(refPath);
      changes.set(refPath, Object.freeze({
        before: prior && typeof prior.before === "string" ? prior.before : current,
        after: outcome.noteAfter,
      }));
      contents.set(refPath, outcome.noteAfter);
      updates.push(Object.freeze({
        note: refPath,
        from: outcome.parentBefore,
        to: route,
        blockId: task.blockId,
        embedUpdated: outcome.embedUpdated,
        title: taskMoveResidenceTitle(current, task),
      }));
    } else if (outcome.outcome === "skipped") {
      warnings.push({ note: refPath, reason: outcome.reason });
    }
  }
  updates.sort((left, right) => left.note.localeCompare(right.note));
  return { updates, warnings };
}

function formatTaskMoveReferenceResidenceNotice(updates, destinationName) {
  const rows = Array.isArray(updates) ? updates : [];
  if (rows.length === 0) return "";
  const names = rows.slice(0, 2).map((row) => String((row && row.title) || "Reference").trim());
  const destination = String(destinationName || "the destination");
  if (rows.length === 1) return " · 📖 " + names[0] + " now lives under " + destination;
  if (rows.length === 2) return " · 📖 " + names[0] + " and " + names[1] + " now live under " + destination;
  return " · 📖 " + names[0] + " and " + (rows.length - 1) + " more references now live under " + destination;
}

function formatTaskMoveDestinationPickerSubtitle(options = {}) {
  const selectedCount = Math.max(0, Math.floor(numericOrDefault(options.selectedCount, 0)));
  const visibleCount = Math.max(0, Math.floor(numericOrDefault(options.visibleCount, 0)));
  const allCount = Math.max(0, Math.floor(numericOrDefault(options.allCount, 0)));
  const shown = visibleCount === allCount
    ? allCount + " destination" + (allCount === 1 ? "" : "s")
    : "showing " + visibleCount + " of " + allCount + " destinations";
  const clampedText = options.clamped === true
    ? " · requested " + Math.max(0, Math.floor(numericOrDefault(options.requestedCount, selectedCount))) + "; reached end of note"
    : "";
  const referenceText = options.referenceFollows === true ? " · 📖 reference follows" : "";
  return selectedCount + " selected task" + (selectedCount === 1 ? "" : "s") +
    " · " + shown + clampedText + referenceText;
}
