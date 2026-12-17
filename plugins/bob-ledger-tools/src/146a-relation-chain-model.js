// Chain (recurrence) chips: date-anchored helpers shared by the relation
// chip model (`146`). Every occurrence shares one title, so the chip
// carries the target's status glyph plus its reference date (due, then
// scheduled, then start): `recurred from [✓ Dec 1]`,
// `[⊘ Dec 1 · skipped]`, and the mirror `recurred to [? Jan 1]`.
// Hover names the close minute and the newest Notes entry when the
// record carries them. Clicking resolves through the stored linktext,
// which the archive repair keeps in its `done/` form, so archived
// targets still open. Every helper is synchronous and never throws.
const RELATION_CHAIN_LABELS = Object.freeze({
  "recurred from": "recurred to",
  "recurred to": "recurred from",
});

function relationIsChainLabel(label) {
  try {
    return Object.prototype.hasOwnProperty.call(
      RELATION_CHAIN_LABELS,
      String(label || "").trim().toLowerCase(),
    );
  } catch (error) {
    return false;
  }
}

function relationChainCanonicalLabel(label) {
  try {
    const key = String(label || "").trim().toLowerCase();
    if (key === "recurred from") return "recurred from";
    if (key === "recurred to") return "recurred to";
    return null;
  } catch (error) {
    return null;
  }
}

function relationChainCoerceIso(value) {
  try {
    if (value === null || value === undefined) return null;
    if (typeof planCoerceDate === "function") {
      const date = planCoerceDate(value);
      if (date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      }
    }
    const text = String(value).trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    return null;
  } catch (error) {
    return null;
  }
}

// Reference date for a chain target: due, then scheduled, then start.
// Reads Tasks-plugin task objects first, then inline `[<field>:: …]`
// fields on the description text. Never throws.
function relationChainReferenceIso(task) {
  try {
    if (task && typeof task === "object") {
      const fields = [
        task.dueDate !== undefined ? task.dueDate : task.due,
        task.scheduledDate !== undefined ? task.scheduledDate : task.scheduled,
        task.startDate !== undefined ? task.startDate : task.start,
      ];
      for (const field of fields) {
        const iso = relationChainCoerceIso(field);
        if (iso) return iso;
      }
    }
    let raw = "";
    try {
      raw = String(planTaskDescription(task) || "");
    } catch (error) {
      raw = "";
    }
    if (!raw && task && typeof task === "object") {
      if (typeof task.text === "string") raw = task.text;
      else if (typeof task.originalMarkdown === "string") raw = task.originalMarkdown;
    }
    if (!raw) return null;
    for (const field of ["due", "scheduled", "start"]) {
      const match = new RegExp(
        "\\[\\s*" + field + "\\s*::\\s*(\\d{4}-\\d{2}-\\d{2})",
        "i",
      ).exec(raw);
      if (match) return match[1];
    }
    return null;
  } catch (error) {
    return null;
  }
}

const RELATION_CHAIN_MONTHS = Object.freeze([
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]);

function relationChainShortDate(iso) {
  try {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!match) return null;
    const month = RELATION_CHAIN_MONTHS[Number(match[2]) - 1];
    if (!month) return null;
    return `${month} ${Number(match[3])}`;
  } catch (error) {
    return null;
  }
}

function relationChainCloseMinute(task) {
  try {
    if (task && typeof task === "object") {
      for (const key of ["closedAt", "closed_at", "completion", "completedAt"]) {
        const value = task[key];
        if (value === null || value === undefined || value === "") continue;
        const text = String(value instanceof Date ? value.toISOString() : value);
        const clock = /(\d{1,2}:\d{2})/.exec(text);
        if (clock) return clock[1];
        if (/^\d{4}-\d{2}-\d{2}$/.test(text.trim())) return text.trim();
      }
    }
    let raw = "";
    try {
      raw = String(planTaskDescription(task) || "");
    } catch (error) {
      raw = "";
    }
    if (task && typeof task === "object" && !raw) {
      if (typeof task.text === "string") raw = task.text;
      else if (typeof task.originalMarkdown === "string") raw = task.originalMarkdown;
    }
    const match = /\[\s*(?:closed_at|completion)\s*::\s*([^\]\r\n]+?)\s*\]/i.exec(raw || "");
    if (!match) return null;
    const clock = /(\d{1,2}:\d{2})/.exec(match[1]);
    return (clock && clock[1]) || match[1].trim() || null;
  } catch (error) {
    return null;
  }
}

function relationChainLatestNote(task) {
  try {
    if (task && typeof task === "object") {
      for (const key of ["latestNote", "newestNote", "lastNote"]) {
        const value = task[key];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
      if (Array.isArray(task.notes)) {
        for (let index = task.notes.length - 1; index >= 0; index -= 1) {
          const entry = task.notes[index];
          const text = typeof entry === "string" ? entry : (entry && entry.text) || "";
          if (String(text).trim()) return String(text).trim();
        }
      }
    }
    return null;
  } catch (error) {
    return null;
  }
}

function relationChainChipText(state, short, task) {
  try {
    if (state === "cancelled") {
      let stopped = false;
      try {
        const raw = String(planTaskDescription(task) || "");
        stopped = /series ended/i.test(raw);
      } catch (error) {
        stopped = false;
      }
      const suffix = stopped ? "stopped" : "skipped";
      return short ? `[⊘ ${short} · ${suffix}]` : `[⊘ · ${suffix}]`;
    }
    const symbol = dependencySymbolForState(state);
    return short ? `[${symbol} ${short}]` : null;
  } catch (error) {
    return null;
  }
}

// Test helpers are exported from `396-chain-display-exports.js` (which
// loads after the central `350-exports.js` replacement) so the names
// survive on `helpers`.
