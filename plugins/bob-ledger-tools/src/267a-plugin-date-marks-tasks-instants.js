// --- Task date marks in Tasks query results: minute companions ------------
// Owned by bob-cli `docs/date-marks.md` §Tasks query results. Companions
// are not Tasks fields, so Tasks renders them inside `.task-description`,
// where the order-50 pass wrapped each grammar-matching one in an
// unconfirmed (visible) carrier. `decorateTasksResultDates` calls
// `tasksDateMarkRowInstants` once per complete row, before it builds the
// host marks. A row without a carrier returns null and never reaches the
// resolver. Otherwise the row's line is synthesized from the DOM as
// `- [S] #task <description source> <suffix>` and judged by the one
// resolver, `taskInstants` (through `dateMarkInstantSources`):
// - `S` is the row's `data-task`, a space when empty;
// - the description source copies text nodes verbatim, gives each carrier
//   `[key:: minute]`, each date mark `[field:: date]`, each repeat mark
//   `[repeat:: rule]`, a fresh mark (which folds `fresh`/`refresh`/`keeps`)
//   the run-key placeholder `[fresh:: mark]`, a priority mark
//   `[priority:: value]`, a Dataview pill `[key:: value]` (or
//   `(key:: value)`), inline code a backtick-fenced span the resolver
//   masks, and any other element its text; nested lists are skipped;
// - the suffix comes from the row's own components: a full-mode inner ISO
//   date gives `[field:: D]`; `.task-recurring` gives
//   `[repeat:: every day]` (only its presence matters). A short-mode
//   component has no date, so its partner date is the companion's own date
//   when Tasks' relative bucket (`data-task-created`, `-done`,
//   `-cancelled`) equals the companion's bucket, else a placeholder the
//   resolver rejects.
// Each valid companion whose partner component exists confirms its
// carriers; in full mode that component's mark also gets the minute. A
// missing component (a query that hides it) leaves the carrier visible.
// Synchronous throughout; never throws.

// The Tasks relative-date attribute on each date component.
const TASKS_DATE_MARK_BUCKET_ATTRIBUTES = Object.freeze({
  created: "data-task-created",
  scheduled: "data-task-scheduled",
  completion: "data-task-done",
  cancelled: "data-task-cancelled",
});

// The run-key placeholder a fresh mark stands for. Only the key matters:
// the trailing run counts any `[fresh:: …]` field.
const TASKS_DATE_MARK_FRESH_PLACEHOLDER = "[fresh:: mark]";

// One row's own parts: `{ description, components }`, where `components`
// lists `{ node, field }` for each direct date or recurrence component of
// the row's `.tasks-list-text`, in order. Nested lists (child rows) are
// never searched. Null when the row has no `.tasks-list-text`.
function tasksDateMarkRowParts(li) {
  try {
    let body = null;
    const stack = [];
    const kids = (li && li.childNodes) || [];
    for (let index = kids.length - 1; index >= 0; index -= 1) {
      stack.push(kids[index]);
    }
    let guard = 0;
    while (stack.length > 0 && guard < 10000 && body === null) {
      guard += 1;
      const node = stack.pop();
      if (!node || node.nodeType !== 1) {
        continue;
      }
      if (dateMarkHasClass(node, "tasks-list-text")) {
        body = node;
        break;
      }
      const tag = String(node.tagName || node.nodeName || "").toUpperCase();
      if (tag === "UL" || tag === "OL") {
        continue;
      }
      const children = node.childNodes || [];
      for (let index = children.length - 1; index >= 0; index -= 1) {
        stack.push(children[index]);
      }
    }
    if (body === null) {
      return null;
    }
    let description = null;
    const components = [];
    for (const child of body.childNodes || []) {
      if (!child || child.nodeType !== 1) {
        continue;
      }
      if (description === null && dateMarkHasClass(child, "task-description")) {
        description = child;
        continue;
      }
      for (const host of TASKS_DATE_MARK_HOSTS) {
        if (dateMarkHasClass(child, host.cls)) {
          components.push({ node: child, field: host.field });
          break;
        }
      }
    }
    return { description, components };
  } catch (error) {
    return null;
  }
}

// The date text Tasks wrote in one component (its own spans only, never a
// Bob mark appended earlier), or null in short mode. Unvalidated: an
// impossible date still marks the component as full mode.
function tasksDateMarkHostDateText(host) {
  try {
    let text = "";
    for (const child of (host && host.childNodes) || []) {
      if (!child) {
        continue;
      }
      if (child.nodeType === 1 && dateMarkHasClass(child, "bob-date-mark")) {
        continue;
      }
      text += tasksDateMarkInnerText(child);
    }
    const match = TASKS_DATE_MARK_PATTERN.exec(text);
    return match ? match[1] : null;
  } catch (error) {
    return null;
  }
}

// A backtick fence longer than any backtick run inside `text`, so the
// resolver masks the span exactly as the source's inline code.
function tasksDateMarkCodeSource(text) {
  try {
    let longest = 0;
    const runs = String(text).match(/`+/g) || [];
    for (const run of runs) {
      longest = Math.max(longest, run.length);
    }
    const fence = "`".repeat(longest + 1);
    return fence + String(text) + fence;
  } catch (error) {
    return "";
  }
}

// A Dataview inline-field pill's source, or null when `node` is not one.
function tasksDateMarkPillSource(node) {
  try {
    if (!dateMarkHasClass(node, "dataview") || !dateMarkHasClass(node, "inline-field")) {
      return null;
    }
    let key = null;
    let standalone = false;
    let value = "";
    for (const child of node.childNodes || []) {
      if (!child || child.nodeType !== 1) {
        continue;
      }
      const childKey = dateMarkReadAttribute(child, "data-dv-key");
      if (dateMarkHasClass(child, "inline-field-key")) {
        key = childKey || tasksDateMarkInnerText(child);
      } else if (dateMarkHasClass(child, "inline-field-standalone-value")) {
        key = childKey;
        standalone = true;
        value = tasksDateMarkInnerText(child);
      } else if (dateMarkHasClass(child, "inline-field-value")) {
        value = tasksDateMarkInnerText(child);
      }
    }
    if (!key) {
      return null;
    }
    const inner = key + ":: " + String(value).trim();
    return standalone ? "(" + inner + ")" : "[" + inner + "]";
  } catch (error) {
    return null;
  }
}

// The source one Bob mark stands for, or null to read its text instead.
function tasksDateMarkBobSource(node) {
  try {
    const carrier = dateMarkInstantCarrierInfo(node);
    if (carrier) {
      const lead = /^ */.exec(tasksDateMarkInnerText(node));
      return (lead ? lead[0] : "") + "[" + carrier.key + ":: " + carrier.minute + "]";
    }
    if (dateMarkHasClass(node, "bob-date-mark")) {
      const field = dateMarkReadAttribute(node, "data-field");
      if (field === "repeat") {
        const rule = dateMarkReadAttribute(node, "data-rule");
        return rule ? "[repeat:: " + rule + "]" : null;
      }
      const date = parseFreshDateStrict(String(dateMarkReadAttribute(node, "data-date") || ""));
      const known = DATE_MARK_FIELDS.some((entry) => entry.key === field);
      return known && date !== null ? "[" + field + ":: " + date + "]" : null;
    }
    if (dateMarkHasClass(node, "bob-fresh-mark")) {
      return TASKS_DATE_MARK_FRESH_PLACEHOLDER;
    }
    if (dateMarkHasClass(node, "bob-priority-mark")) {
      const value = dateMarkReadAttribute(node, "data-priority");
      return value ? "[priority:: " + value + "]" : null;
    }
    return null;
  } catch (error) {
    return null;
  }
}

// The source text a rendered `.task-description` stands for (see the
// header). Never throws; an unreadable node contributes nothing.
function tasksDateMarkDescriptionSource(root) {
  let out = "";
  let budget = 10000;
  const visit = (node, depth) => {
    budget -= 1;
    if (!node || budget < 0 || depth > 200) {
      return;
    }
    try {
      if (node.nodeType === 3) {
        out += typeof node.nodeValue === "string" ? node.nodeValue : "";
        return;
      }
      if (node.nodeType !== 1) {
        return;
      }
      const tag = String(node.tagName || node.nodeName || "").toUpperCase();
      if (tag === "UL" || tag === "OL") {
        return;
      }
      if (tag === "CODE") {
        out += tasksDateMarkCodeSource(tasksDateMarkInnerText(node));
        return;
      }
      const source = tasksDateMarkBobSource(node) || tasksDateMarkPillSource(node);
      if (source !== null) {
        out += source;
        return;
      }
      for (const child of node.childNodes || []) {
        visit(child, depth + 1);
      }
    } catch (error) {
      // Skip an unreadable node.
    }
  };
  for (const child of (root && root.childNodes) || []) {
    visit(child, 0);
  }
  return out;
}

// The synthesized line plus the row's partner components: a frozen
// `{ line, hosts }` where `hosts` maps a date field to
// `{ node, date, short }` (`date` null when unknown), or null when the
// row cannot be read. `carriers` is `dateMarkInstantCarrierInfo` output.
function tasksDateMarkRowLine(li, parts, carriers, todayText) {
  try {
    const status = dateMarkReadAttribute(li, "data-task");
    if (status === null) {
      return null;
    }
    const box = status === "" ? " " : status;
    if ([...box].length !== 1) {
      return null;
    }
    const companionDate = (field) => {
      for (const info of carriers) {
        if (info && dateMarkInstantPartnerFields(info.key).includes(field)) {
          return info.minute.slice(0, 10);
        }
      }
      return null;
    };
    const suffix = [];
    const hosts = new Map();
    for (const component of parts.components) {
      if (component.field === "repeat") {
        suffix.push("[repeat:: every day]");
        continue;
      }
      const text = tasksDateMarkHostDateText(component.node);
      if (text !== null) {
        suffix.push("[" + component.field + ":: " + text + "]");
        if (!hosts.has(component.field)) {
          hosts.set(component.field, {
            node: component.node,
            date: parseFreshDateStrict(text),
            short: false,
          });
        }
        continue;
      }
      // Short mode: only the relative bucket is known.
      const bucket = dateMarkReadAttribute(
        component.node,
        TASKS_DATE_MARK_BUCKET_ATTRIBUTES[component.field],
      );
      const candidate = companionDate(component.field);
      const accepted =
        candidate !== null && dateMarkBucketAccepts(bucket, candidate, todayText);
      suffix.push("[" + component.field + ":: " + (accepted ? candidate : "?") + "]");
      if (!hosts.has(component.field)) {
        hosts.set(component.field, {
          node: component.node,
          date: accepted ? candidate : null,
          short: true,
        });
      }
    }
    const description = tasksDateMarkDescriptionSource(parts.description);
    const line = "- [" + box + "] #task " + description + " " + suffix.join(" ");
    return Object.freeze({ line, hosts });
  } catch (error) {
    return null;
  }
}

// Judge one complete Tasks row: confirm the carriers of its valid
// companions and return the minute options for its full-mode partner
// components as a `Map` from component node to `{ time, lead }`. Null when
// the row has no carrier (the resolver never runs). Idempotent: a second
// call confirms nothing new.
function tasksDateMarkRowInstants(li, todayText) {
  try {
    const parts = tasksDateMarkRowParts(li);
    if (!parts || !parts.description) {
      return null;
    }
    const carrierNodes = dateMarkInstantCarriersUnder(parts.description);
    if (carrierNodes.length === 0) {
      return null;
    }
    const carriers = carrierNodes.map((node) => dateMarkInstantCarrierInfo(node));
    const row = tasksDateMarkRowLine(li, parts, carriers, todayText);
    if (!row) {
      return null;
    }
    const companions = dateMarkInstantSources(row.line);
    const options = new Map();
    for (const companion of companions) {
      try {
        const host = row.hosts.get(companion.partner);
        if (!host || host.date === null || host.date !== companion.minute.slice(0, 10)) {
          continue;
        }
        carrierNodes.forEach((node, index) => {
          const info = carriers[index];
          if (info && info.key === companion.key && info.minute === companion.minute) {
            dateMarkConfirmInstantCarrier(node);
          }
        });
        if (!host.short) {
          const own = dateMarkInstantOptions(companion.partner, host.date, companions);
          if (own) {
            options.set(host.node, own);
          }
        }
      } catch (error) {
        continue;
      }
    }
    return options;
  } catch (error) {
    return null;
  }
}
