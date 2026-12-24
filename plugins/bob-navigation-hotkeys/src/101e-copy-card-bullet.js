// Copy card Bullet row: a read-only link for the list item under the cursor.
// Function declarations only; fragments share one scope and this is also the
// model's overflow fragment for template diagnostics.

function copyCardLevenshtein(left, right) {
  const source = String(left);
  const target = String(right);
  const sourceLength = source.length;
  const targetLength = target.length;
  if (sourceLength === 0) {
    return targetLength;
  }
  if (targetLength === 0) {
    return sourceLength;
  }
  const row = new Array(targetLength + 1);
  for (let index = 0; index <= targetLength; index += 1) {
    row[index] = index;
  }
  for (let i = 1; i <= sourceLength; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= targetLength; j += 1) {
      const next = row[j];
      const cost =
        source.charCodeAt(i - 1) === target.charCodeAt(j - 1) ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + cost);
      previous = next;
    }
  }
  return row[targetLength];
}

function formatCopyCardUnknownVariable(name) {
  const token = String(name || "");
  if (Object.prototype.hasOwnProperty.call(COPY_CARD_VARIABLE_ALIASES, token)) {
    const alias = COPY_CARD_VARIABLE_ALIASES[token];
    const hint = alias.includes("{") ? alias : `{${alias}}`;
    return `unknown {${token}} · did you mean ${hint}?`;
  }
  let best = null;
  let bestDistance = 3;
  for (const known of COPY_CARD_VARIABLE_NAMES) {
    const distance = copyCardLevenshtein(token, known);
    if (distance < bestDistance || (distance === bestDistance && best && known < best)) {
      bestDistance = distance;
      best = known;
    }
  }
  if (best && bestDistance <= 2) {
    return `unknown {${token}} · did you mean {${best}}?`;
  }
  const list = COPY_CARD_VARIABLE_NAMES.map((known) => `{${known}}`).join(", ");
  return `unknown {${token}} · valid names: ${list}`;
}

function copyCardBulletDisplayText(line) {
  const text = String(line || "");
  const match = PROJECT_LIST_ITEM_RE.exec(text);
  if (!match) {
    return "(empty bullet)";
  }
  const body = text
    .slice(match[0].length)
    .replace(/^\[[^\]\n]\](?:[ \t]+|$)/, "")
    .replace(BULLET_PROPERTY_TRAILING_BLOCK_ID_RE, "")
    .replace(BULLET_PROPERTY_BLOCK_ID_ONLY_RE, "")
    .replace(BULLET_PROPERTY_TASKS_INLINE_FIELD_RE, "")
    .replace(BULLET_PROPERTY_TASKS_EMOJI_DATE_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return body || "(empty bullet)";
}

function copyCardBulletFenceMap(lines, contexts, blockId) {
  const fenced = new Array(lines.length).fill(false);
  let nestedFence = null;
  let occurrences = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const context = contexts[index];
    const line = String(lines[index] || "");
    if (context && context.inFrontmatter) {
      fenced[index] = true;
      continue;
    }
    if (nestedFence) {
      fenced[index] = true;
      if (copyCardNestedFenceCloses(line, nestedFence)) {
        nestedFence = null;
      }
      continue;
    }
    if (context && context.inFence) {
      fenced[index] = true;
      continue;
    }
    const opening = copyCardNestedFenceOpening(line);
    if (opening) {
      nestedFence = opening;
      fenced[index] = true;
      continue;
    }
    if (blockId && getTrailingBlockId(line) === blockId) {
      occurrences += 1;
    }
  }
  return { fenced, occurrences };
}

function copyCardBulletTaskOwner(lines, line, contexts) {
  const content = lines.join("\n");
  let current = line;
  while (current >= 0 && current < lines.length) {
    if (isObsidianTaskAtLine(content, current, contexts, lines)) {
      return current;
    }
    const parent = findNearestParentListItem(lines, current);
    if (parent === null || parent >= current) {
      return null;
    }
    current = parent;
  }
  return null;
}

function copyCardBulletIsNoteBullet(lines, line, contexts) {
  try {
    const sourceLines = Array.isArray(lines) ? lines : [];
    if (!Number.isInteger(line) || line < 0 || line >= sourceLines.length) {
      return false;
    }
    const sourceContexts = Array.isArray(contexts)
      ? contexts
      : getMarkdownLineContextsForLines(sourceLines);
    const context = sourceContexts[line];
    if (
      !PROJECT_LIST_ITEM_RE.test(String(sourceLines[line] || "")) ||
      !context ||
      !context.valid ||
      context.inFrontmatter ||
      context.inFence ||
      copyCardLineIsInFence(sourceLines, line) ||
      parseLinkPickerTaskLink(sourceLines[line]) ||
      /^\s*(?:>\s*)?(?:[-*+]|\d+[.)])\s+\[[^\]\n]\](?:\s|$)/.test(
        String(sourceLines[line] || ""),
      )
    ) {
      return false;
    }
    const owner = copyCardBulletTaskOwner(sourceLines, line, sourceContexts);
    if (owner === line) {
      return false;
    }
    if (owner === null) {
      return true;
    }
    let directChild = line;
    while (directChild > owner) {
      const parent = findNearestParentListItem(sourceLines, directChild);
      if (parent === owner) {
        break;
      }
      if (parent === null || parent < owner || parent >= directChild) {
        return false;
      }
      directChild = parent;
    }
    if (directChild <= owner) {
      return false;
    }
    const kind = taskBlockClassifyChild(
      sourceLines[directChild],
      null,
      TASK_REQ_GLOBAL_FILTER,
      TASK_REQ_DEFAULT_GMAIL_FOLDER,
    );
    if (["managed-link", "managed-log", "wire", "warning"].includes(kind.type)) {
      return false;
    }
    if (directChild === line) {
      return kind.type === "authored";
    }
    return true;
  } catch (_error) {
    return false;
  }
}

function resolveCopyCardBullet(lines, selections) {
  try {
    const sourceLines = Array.isArray(lines)
      ? lines
      : typeof lines === "string"
        ? lines.split(/\r?\n/)
        : null;
    if (!sourceLines) {
      return COPY_CARD_NONE_BULLET;
    }
    const selected = Array.isArray(selections) ? selections : [];
    if (selected.length !== 1) {
      return COPY_CARD_NONE_BULLET;
    }
    const selection = selected[0] && typeof selected[0] === "object"
      ? selected[0]
      : {};
    const head = copyCardSelectionPoint(selection.head || selection);
    const anchor = copyCardSelectionPoint(selection.anchor || selection.head || selection);
    if (!head || !anchor || head.line !== anchor.line) {
      return COPY_CARD_NONE_BULLET;
    }
    const line = head.line;
    if (line < 0 || line >= sourceLines.length) {
      return COPY_CARD_NONE_BULLET;
    }
    const contexts = getMarkdownLineContextsForLines(sourceLines);
    const context = contexts[line];
    if (
      !context ||
      !context.valid ||
      context.inFrontmatter ||
      !PROJECT_LIST_ITEM_RE.test(String(sourceLines[line] || ""))
    ) {
      return COPY_CARD_NONE_BULLET;
    }
    const blockId = getTrailingBlockId(sourceLines[line]);
    const fenceScan = copyCardBulletFenceMap(sourceLines, contexts, blockId);
    const fenced = fenceScan.fenced;
    if (fenced[line]) {
      return COPY_CARD_NONE_BULLET;
    }
    const content = sourceLines.join("\n");
    if (isObsidianTaskAtLine(content, line, contexts, sourceLines)) {
      return COPY_CARD_NONE_BULLET;
    }
    if (blockId) {
      const occurrences = fenceScan.occurrences;
      return freezeCopyCardValue({
        state: occurrences > 1 ? "duplicate" : "ready",
        line,
        blockId,
        title: copyCardBulletDisplayText(sourceLines[line]),
        occurrences,
        nameable: false,
      });
    }
    if (!copyCardBulletIsNoteBullet(sourceLines, line, contexts)) {
      return COPY_CARD_NONE_BULLET;
    }
    return freezeCopyCardValue({
      state: "no-id",
      line,
      blockId: null,
      title: copyCardBulletDisplayText(sourceLines[line]),
      occurrences: 0,
      nameable: true,
    });
  } catch (_error) {
    return COPY_CARD_NONE_BULLET;
  }
}
