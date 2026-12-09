// Track Card model (bob-cli-tz track_card): local-first presentation input
// for one eligible page, with no bob spawn or vault write.
const TRACK_CARD_KIND = "track";
const TRACK_CARD_CAPABILITY = "album_tracks_v1";
// Every stored frontmatter key on a track page is bob-owned and read-only.
const TRACK_CARD_MANAGED_KEYS = Object.freeze({
  parent: true,
  type: true,
  album: true,
  track_field: true,
  track_value: true,
  track_parent: true,
  title: true,
  aliases: true,
  summary: true,
  section_numbers: true,
});
const TRACK_CARD_DESCRIPTIONS_CAPABILITY = "album_choice_descriptions_v1";
// One album-schema choice entry read from album frontmatter (`record.fields.*.values`):
// a plain label string, or the mapping form `{label, parent, description}` from
// the subtrack outline. Delegates to `albumChoiceEntry` so mapping-form
// descriptions stay on the same object the rest of the plugin reads.
function trackCardChoiceEntry(entry) {
  try {
    if (typeof albumChoiceEntry === "function") return albumChoiceEntry(entry);
  } catch (_) {}
  try {
    if (typeof entry === "string") {
      const label = entry.trim();
      return label ? Object.freeze({ label, parent: null, description: null }) : null;
    }
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const label = typeof entry.label === "string" ? entry.label.trim() : "";
      if (!label) return null;
      const parent = typeof entry.parent === "string" && entry.parent.trim() ? entry.parent.trim() : null;
      return Object.freeze({ label, parent, description: null });
    }
    return null;
  } catch (_) {
    return null;
  }
}

// Local album schema first, then the page `summary:` fallback, then a current
// list-report patch. Stale report descriptions never leak onto the card.
function trackCardChoiceDescription(albumFrontmatter, entry, field, value, reportCurrent, pageSummary) {
  try {
    let fromSchema = null;
    if (typeof albumChoiceDescription === "function") {
      const source = {
        frontmatter: albumFrontmatter && typeof albumFrontmatter === "object" ? albumFrontmatter : {},
      };
      if (reportCurrent && entry && typeof entry === "object") {
        source.report = entry;
        source.reportCurrent = true;
      }
      fromSchema = albumChoiceDescription(source, field, value);
    }
    if (fromSchema) return fromSchema;
    if (typeof albumDescriptionText === "function") return albumDescriptionText(pageSummary);
    if (typeof pageSummary === "string") {
      const trimmed = pageSummary.trim();
      return trimmed && !trimmed.includes("\n") && !trimmed.includes("\r") ? trimmed : null;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function trackCardDescriptionsCapability(report) {
  try {
    const capabilities = report && Array.isArray(report.capabilities) ? report.capabilities : [];
    return capabilities.includes(TRACK_CARD_DESCRIPTIONS_CAPABILITY);
  } catch (_) {
    return false;
  }
}

// Ghost only when the Schema Card exposes the opener and the report names
// the descriptions capability. Absent description plus no API is a quiet slot.
function trackCardCanAddDescription(model, host = null) {
  try {
    if (!model || model.description) return false;
    if (model.descriptionsCapability !== true) return false;
    return Boolean(host && typeof host.albumSchemaOpenChoiceDescription === "function");
  } catch (_) {
    return false;
  }
}

function trackCardChoiceLabel(entry, fallback = "") {
  try {
    const normalized = trackCardChoiceEntry(entry);
    if (normalized && normalized.label) return normalized.label;
    if (typeof entry === "string" && entry.trim()) return entry.trim();
    return String(fallback || "");
  } catch (_) {
    return String(fallback || "");
  }
}

function trackCardPath(value) {
  try {
    const raw = value && typeof value === "object" && typeof value.path === "string" ? value.path : value;
    return typeof raw === "string" ? raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "") : "";
  } catch (_) {
    return "";
  }
}

// `<stem>/tracks/<field>/<ancestors…>/<value>.md` with a root album stem:
// at least four segments, no empty parts, `.md` suffix. Stems never contain
// a slash (a root `<stem>.md` note), so anything else is not a track path.
// `ancestors` is the subtrack chain between the field and the value, root
// first; flat tracks carry an empty ancestor list.
function trackCardParsePath(path) {
  try {
    const normalized = trackCardPath(path);
    if (!normalized || !/\.md$/i.test(normalized)) return null;
    const parts = normalized.split("/");
    if (parts.length < 4) return null;
    const stem = parts[0];
    const tracks = parts[1];
    const field = parts[2];
    const file = parts[parts.length - 1];
    if (!stem || tracks !== "tracks" || !field || !file) return null;
    if (parts.some((part) => !part)) return null;
    const value = file.replace(/\.md$/i, "");
    if (!value) return null;
    const ancestors = Object.freeze(parts.slice(3, -1));
    return Object.freeze({ stem, field, value, ancestors });
  } catch (_) {
    return null;
  }
}

function trackCardFrontmatterText(value) {
  if (value === null || value === undefined) return "";
  try {
    return String(value).trim();
  } catch (_) {
    return "";
  }
}

// `[[eat]]`, `[[eat|Restaurants]]`, and `eat` all reduce to the bare stem.
function trackCardLinkStem(value) {
  try {
    let text = trackCardFrontmatterText(value);
    if (!text) return "";
    const wikilink = /^\[\[([^\]]+)\]\]$/.exec(text);
    if (wikilink) text = wikilink[1].split("|")[0].split("#")[0].trim();
    return text.replace(/\.md$/i, "").trim();
  } catch (_) {
    return "";
  }
}

function trackCardAlbumEntry(report, stem) {
  try {
    if (!report || typeof report !== "object" || !stem) return null;
    const byStem = report.albumsByStem;
    if (byStem && typeof byStem.get === "function") {
      const entry = byStem.get(stem);
      if (entry && typeof entry === "object") return entry;
    }
    const albums = Array.isArray(report.albums) ? report.albums : [];
    return albums.find((entry) => entry && entry.stem === stem) || null;
  } catch (_) {
    return null;
  }
}

function trackCardCapabilityOk(report) {
  try {
    const capabilities = report && Array.isArray(report.capabilities) ? report.capabilities : [];
    return capabilities.includes(TRACK_CARD_CAPABILITY);
  } catch (_) {
    return false;
  }
}

function trackCardFieldLabel(entry, field, fallback = "") {
  try {
    const fields = entry && Array.isArray(entry.fields) ? entry.fields : [];
    const match = fields.find((item) => item && item.key === field);
    const label = match && typeof match.label === "string" ? match.label.trim() : "";
    const key = String(field || "").trim();
    const localLabel = String(fallback || "").trim();
    return label && label !== key ? label : localLabel || label || key;
  } catch (_) {
    return field;
  }
}

function trackCardHumanize(value) {
  try {
    if (typeof notebookHeaderHumanizeStem === "function") return notebookHeaderHumanizeStem(String(value || ""));
  } catch (_) {}
  return String(value || "").replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()).trim();
}

function trackCardAlbumFrontmatter(input, stem) {
  try {
    const supplied = input && input.albumFrontmatter;
    if (supplied && typeof supplied === "object" && !Array.isArray(supplied)) return supplied;
    const cache = input && input.metadataCache;
    const vault = input && input.vault;
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(`${stem}.md`)
      : null;
    const entry = file && cache && typeof cache.getFileCache === "function" ? cache.getFileCache(file) : null;
    const frontmatter = entry && entry.frontmatter;
    return frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
  } catch (_) {
    return {};
  }
}

function trackCardLocalAlbumTitle(stem, frontmatter, metadataCache, vault) {
  try {
    const explicit = typeof frontmatter?.title === "string" ? frontmatter.title.trim() : "";
    if (explicit) return explicit;
    const file = vault && typeof vault.getAbstractFileByPath === "function" ? vault.getAbstractFileByPath(`${stem}.md`) : null;
    const cache = file && metadataCache && typeof metadataCache.getFileCache === "function" ? metadataCache.getFileCache(file) : null;
    const heading = Array.isArray(cache?.headings) ? cache.headings.find((item) => Number(item?.level) === 1) : null;
    if (typeof heading?.heading === "string" && heading.heading.trim()) return heading.heading.trim();
  } catch (_) {}
  return trackCardHumanize(stem) || stem;
}

function trackCardLocalFieldLabel(frontmatter, field) {
  try {
    const fields = frontmatter?.record?.fields;
    const definition = fields && typeof fields === "object" ? fields[field] : null;
    const label = typeof definition?.label === "string" ? definition.label.trim() : "";
    if (label) return label;
  } catch (_) {}
  const humanized = trackCardHumanize(field);
  return humanized.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) || field;
}

function trackCardLocalValueLabel(frontmatter, field, value) {
  try {
    const definition = frontmatter?.record?.fields?.[field];
    const values = definition && typeof definition === "object" ? definition.values : null;
    const candidate = values && typeof values === "object" ? values[value] : null;
    if (typeof albumChoiceLabel === "function") {
      const label = albumChoiceLabel(candidate, "");
      if (label) return label;
    }
    if (typeof trackCardChoiceLabel === "function") {
      const label = trackCardChoiceLabel(candidate, "");
      if (label) return label;
    } else {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
      if (typeof candidate?.label === "string" && candidate.label.trim()) return candidate.label.trim();
    }
  } catch (_) {}
  return trackCardHumanize(value) || value;
}

// Track pages have no generated H1. The shared identity kit still owns the
// inline title slot, but this recognizer intentionally matches no body line:
// the walk line hides only with its `[!track]` callout through the one track
// header plan (249zf0), so a malformed header can never lose just its walk
// line through title ownership.
function trackCardTitleRecognizer(path, title) {
  const key = `${trackCardPath(path)}:${trackCardFrontmatterText(title)}`;
  return Object.freeze({
    key: `track:${key}`,
    requireHeading: false,
    heading: () => false,
    follower: () => false,
  });
}

function trackCardEntryPlural(entry) {
  try {
    const plural = entry && typeof entry.plural === "string" ? entry.plural.trim() : "";
    if (plural) return plural;
    const noun = entry && typeof entry.noun === "string" ? entry.noun.trim() : "";
    return noun ? `${noun}s` : "records";
  } catch (_) {
    return "records";
  }
}

// The noun uses entry.singular, never a plural with its trailing s removed:
// some plurals ("glass", "zines") do not round-trip through that rule.
function trackCardEntrySingular(entry, localRecord = {}) {
  try {
    const singular = entry && typeof entry.singular === "string" ? entry.singular.trim() : "";
    if (singular) return singular.toLowerCase();
    const noun = entry && typeof entry.noun === "string" ? entry.noun.trim() : "";
    if (noun) return noun.toLowerCase();
  } catch (_) {}
  try {
    const singular = typeof localRecord?.singular === "string" ? localRecord.singular.trim() : "";
    if (singular) return singular.toLowerCase();
    const noun = typeof localRecord?.noun === "string" ? localRecord.noun.trim() : "";
    if (noun) return noun.toLowerCase();
  } catch (_) {}
  return "record";
}

function trackCardItemFor(entry, field, value) {
  try {
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    return items.find((item) => item && item.field === field && item.value === value) || null;
  } catch (_) {
    return null;
  }
}

function trackCardParentKey(item) {
  try {
    if (!item || typeof item !== "object") return null;
    const parent = item.parent;
    return typeof parent === "string" && parent ? parent : null;
  } catch (_) {
    return null;
  }
}

function trackCardFieldItems(entry, field, parent = undefined) {
  try {
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    const scoped = items.filter((item) => item && item.field === field);
    if (parent === undefined) return scoped;
    const want = typeof parent === "string" && parent ? parent : null;
    return scoped.filter((item) => trackCardParentKey(item) === want);
  } catch (_) {
    return [];
  }
}

// Report and schema labels for the ancestor keys encoded in a nested track's
// path. The path remains the identity; a missing report item still gets a
// local label and a canonical target so the crumb never points elsewhere.
function trackCardAncestorCrumbs(entry, frontmatter, stem, field, ancestors) {
  try {
    const keys = Array.isArray(ancestors) ? ancestors : [];
    return Object.freeze(keys.map((key, index) => {
      const value = String(key || "");
      const item = trackCardItemFor(entry, field, value);
      const prefix = keys.slice(0, index + 1).map((part) => String(part || "")).filter(Boolean);
      const target = trackCardPath(item?.path)
        || `${stem}/tracks/${field}/${prefix.join("/")}.md`;
      const label = typeof item?.label === "string" && item.label.trim()
        ? item.label.trim()
        : trackCardLocalValueLabel(frontmatter, field, value);
      return Object.freeze({ key: value, label, path: target, target, tooltip: target });
    }));
  } catch (_) {
    return Object.freeze([]);
  }
}

function trackCardSiblings(entry, field, value) {
  try {
    const current = trackCardItemFor(entry, field, value);
    const parent = trackCardParentKey(current);
    return trackCardFieldItems(entry, field, parent);
  } catch (_) {
    return trackCardFieldItems(entry, field);
  }
}

function trackCardReportState(entry, item) {
  try {
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const state = item && typeof item.state === "string" ? item.state : "";
    if (["current", "missing", "stale", "edited", "orphan"].includes(state)) return state;
    if (tracks && typeof tracks.state === "string" && tracks.state) return tracks.state;
    return "unknown";
  } catch (_) {
    return "unknown";
  }
}

function trackCardFieldDescription(albumFrontmatter, entry, field, reportCurrent) {
  try {
    if (typeof albumFieldDescription !== "function") return null;
    const source = {};
    if (albumFrontmatter && typeof albumFrontmatter === "object") source.frontmatter = albumFrontmatter;
    if (entry && typeof entry === "object") {
      source.report = entry;
      if (reportCurrent === true) source.reportCurrent = true;
    }
    return albumFieldDescription(source, field);
  } catch (_) { return null; }
}

// The single `TRACK · 📇 <Album> · <Field> · <ancestor>…` kicker; the kit
// prepends the TRACK species word. Album and ancestor entries link to notes.
function trackCardKickerParts(model) {
  try {
    const parts = [];
    if (model.albumTitle) {
      parts.push({
        text: `${model.albumEmoji ? `${model.albumEmoji} ` : ""}${model.albumTitle}`,
        target: model.albumPath || "",
        tooltip: model.albumPath || undefined,
      });
    }
    if (model.fieldLabel) {
      const fieldTip = model.fieldDescription
        ? `${model.fieldLabel} — ${model.fieldDescription}`
        : undefined;
      parts.push({ text: model.fieldLabel, ...(fieldTip ? { tooltip: fieldTip } : null) });
    }
    for (const crumb of Array.isArray(model.ancestorCrumbs) ? model.ancestorCrumbs : []) {
      if (!crumb || !crumb.label || !crumb.target) continue;
      parts.push({ text: crumb.label, target: crumb.target, tooltip: crumb.tooltip || crumb.target });
    }
    return parts;
  } catch (_) {
    return [];
  }
}

// `3 zettels · 🌱 3 seed` — the full tally the stored `[!track]` head
// carries, reused for the dek. The count-only text is the fallback when the
// head is unavailable; the host reads the head from cached source text and
// never spawns bob.
function trackCardDekFromSource(sourceText) {
  try {
    const text = String(sourceText || "");
    if (!text) return "";
    const lines = text.split("\n");
    for (const line of lines) {
      const trimmed = String(line || "").trim();
      const match = /^>\s*\[!track\]\s*(.*)$/.exec(trimmed);
      if (!match) continue;
      let head = String(match[1] || "").trim();
      if (!head) continue;
      const firstLink = head.indexOf("[[");
      if (firstLink >= 0) {
        let every = -1;
        const matcher = /\sEvery\s/ig;
        let matchEvery;
        while ((matchEvery = matcher.exec(head)) && matchEvery.index < firstLink) every = matchEvery.index;
        if (every >= 0) head = head.slice(0, every).trim();
      }
      // Empty-track instructions end with a period; generated tallies do not
      // use punctuation as a delimiter.
      if (/^No\s/i.test(head)) head = head.replace(/\.\s*$/, "").trim();
      try {
        if (typeof trackHeaderParseHeadLede === "function") {
          const parsed = trackHeaderParseHeadLede(head);
          if (parsed && parsed.tallyText) head = parsed.tallyText;
        } else {
          const marker = " _";
          if (head.endsWith("_")) {
            const at = head.lastIndexOf(marker);
            if (at > 0 && head.slice(0, at).trim()) head = head.slice(0, at);
          }
        }
      } catch (_) {}
      if (head) return head;
    }
    return "";
  } catch (_) {
    return "";
  }
}

function trackCardTallyText(count, plural, singular = "record") {
  try {
    const size = Number(count);
    const noun = String(plural || "records").trim() || "records";
    if (!Number.isInteger(size) || size < 0) return `· ${noun}`;
    const word = size === 1 ? String(singular || "record").trim() || "record" : noun;
    return `${size} ${word}`;
  } catch (_) {
    return "";
  }
}

// One provenance slot at the right of the dek row. Exactly one message at a
// time, wired to the report item state and the single-flight sync state:
// `sync` is "running" (queued or running flight), "idle", or "failed" (the
// last attempt failed with no flight running). Unknown and cold items read
// Generated; only a report-confirmed hand edit shows the red Edited pill
// with Restore. Never a Refreshing or Missing label with no operation input.
function trackCardProvenanceSlot(input = {}) {
  try {
    const state = typeof input.state === "string" ? input.state : "unknown";
    const sync = typeof input.sync === "string" ? input.sync : "idle";
    if (state === "edited") {
      return Object.freeze({
        kind: "edited",
        text: "Edited by hand",
        tone: "solid",
        action: "restore",
        description: "This page was edited by hand. Restore moves it to system trash and regenerates it from its records.",
      });
    }
    if (state === "current" || state === "unknown") {
      const plural = String(input.plural || "records").trim() || "records";
      const fieldLabel = String(input.fieldLabel || "field").trim() || "field";
      const choice = String(input.choice || "").trim();
      return Object.freeze({
        kind: "generated",
        text: "Generated",
        tone: "quiet",
        action: null,
        description: `Assembled by bob from the ${plural} whose ${fieldLabel} is ${choice || "this value"}; edit the ${plural}, not this page.`,
      });
    }
    if (sync === "running") {
      return Object.freeze({
        kind: "refreshing",
        text: "Refreshing…",
        tone: "live",
        action: null,
        description: "A sync is refreshing this track.",
      });
    }
    if (sync === "failed") {
      return Object.freeze({
        kind: "couldnt-refresh",
        text: "Couldn't refresh",
        tone: "attention",
        action: "retry",
        description: "The last sync attempt failed. Retry the sync.",
      });
    }
    return Object.freeze({
      kind: "needs-refresh",
      text: "Needs refresh",
      tone: "attention",
      action: "refresh",
      description: "This track is out of date. Refresh runs one albums sync.",
    });
  } catch (_) {
    return Object.freeze({ kind: "generated", text: "Generated", tone: "quiet", action: null, description: "" });
  }
}

// `latest` is YYYY-MM-DD; the dek reads "newest Dec 3". Parsed by hand so a
// timezone never shifts the day.
function trackCardNewestText(latest) {
  try {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(latest || "").trim());
    if (!match) return "";
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!Number.isInteger(month) || month < 1 || month > 12
      || !Number.isInteger(day) || day < 1 || day > 31) return "";
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `newest ${names[month - 1]} ${day}`;
  } catch (_) {
    return "";
  }
}

// The album's record total — the number the Album Card shows — for `of N`.
// Only a report-confirmed entry carries it; otherwise the dek stays silent.
function trackCardOfTotal(entry) {
  try {
    const total = entry && Number(entry.records);
    return Number.isInteger(total) && total >= 0 ? total : null;
  } catch (_) {
    return null;
  }
}

// The stored [!track] head split into chips: the primary tally first, then
// the stored group fragments. Both byte shapes carry the tally; only the
// whole-head line is the tally in the new shape (the parser already strips
// `Every …` for the old shape).
function trackCardStoredChips(head) {
  try {
    const text = String(head || "").trim();
    if (!text) return Object.freeze([]);
    const parts = text.split(/\s*·\s*/).map((part) => part.trim()).filter(Boolean);
    return Object.freeze(parts.map((part) => Object.freeze({ text: part, target: null })));
  } catch (_) {
    return Object.freeze([]);
  }
}

// Group chips from the report breakdown, linking to the sibling track for
// each group value when that field is tracked. Static stored text otherwise:
// a report value never mixes with a stored snapshot.
function trackCardBreakdownChips(entry, item) {
  try {
    const breakdown = item && typeof item === "object" ? item.breakdown : null;
    const groups = breakdown && Array.isArray(breakdown.groups) ? breakdown.groups : [];
    if (!breakdown || !groups.length) return null;
    const field = typeof breakdown.field === "string" ? breakdown.field.trim() : "";
    if (!field) return null;
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    const chips = [];
    for (const group of groups) {
      const value = group && typeof group.value === "string" ? group.value : "";
      const label = group && typeof group.label === "string" ? group.label.trim() : "";
      const count = group && Number(group.count);
      if (!value || !label || !Number.isInteger(count) || count < 0) continue;
      const sibling = items.find((candidate) => candidate
        && candidate.field === field && candidate.value === value
        && typeof candidate.path === "string" && candidate.path);
      chips.push(Object.freeze({
        text: `${count} ${label}`,
        target: sibling ? sibling.path : null,
      }));
    }
    return Object.freeze(chips);
  } catch (_) {
    return null;
  }
}

// The capture draft seeded with this choice: a Name route plus one field
// bullet using the canonical field key and choice key, so `bob capture
// --dry-run` plans a record carrying the track's field value for scalar and
// list Choices fields alike.
function trackCardCaptureDraft(stem, field, value) {
  try {
    const stemText = String(stem || "").trim();
    const fieldKey = String(field || "").trim();
    const choiceKey = String(value || "").trim();
    if (!stemText || !fieldKey || !choiceKey) return "";
    if (!/^[A-Za-z0-9_-]+$/.test(fieldKey)) return "";
    return `Name @${stemText}/\n- ${fieldKey}:: ${choiceKey}`;
  } catch (_) {
    return "";
  }
}

// Quantized divider tab stop from the choice ring position: five stops, and
// the left stop (0) when the position is unknown.
function trackCardTabStop(ring) {
  try {
    const position = Number(ring && ring.position);
    const size = Number(ring && ring.size);
    if (!Number.isInteger(position) || !Number.isInteger(size) || size <= 0) return 0;
    return Math.max(0, Math.min(4, Math.floor(((position - 1) / size) * 5)));
  } catch (_) {
    return 0;
  }
}

// The sibling ring in outline pre-order: position, size, and per-track
// stops for the rail step row. Siblings share the same field and the same
// parent; flat fields keep today's ring over every declared choice.
// Registration order is the ring order — `bob albums sync` reconciles
// `items` in schema, then choice, order. When items carry no parent, every
// item is a sibling, so flat tracks behave identically.
function trackCardRing(items, path) {
  try {
    const all = Array.isArray(items) ? items : [];
    const current = all.find((item) => item && item.path === path) || null;
    const want = typeof trackCardParentKey === "function" ? trackCardParentKey(current) : null;
    const list = current && typeof trackCardParentKey === "function"
      ? all.filter((item) => item && item.field === current.field && trackCardParentKey(item) === want)
      : all.slice();
    const index = list.findIndex((item) => item && item.path === path);
    if (index < 0 || !list.length) return null;
    const stops = list.map((item) => ({
      path: String(item.path || ""),
      label: String(item.label || item.value || ""),
      value: String(item.value || ""),
      count: Number.isInteger(item.count) && item.count >= 0 ? item.count : null,
      description: typeof item.description === "string" && item.description.trim()
        ? item.description.trim() : null,
    }));
    const prev = list.length > 1 ? stops[(index - 1 + list.length) % list.length] : null;
    const next = list.length > 1 ? stops[(index + 1) % list.length] : null;
    return Object.freeze({
      items: Object.freeze(stops),
      position: index + 1,
      size: list.length,
      wraps: list.length > 2,
      prev,
      next,
    });
  } catch (_) {
    return null;
  }
}

// One head per tracked field — the field's first declared track — for `]N`
// / `[N`. Fields arrive in schema order through the report.
function trackCardGroupHeads(entry) {
  try {
    const tracks = entry && entry.tracks && typeof entry.tracks === "object" ? entry.tracks : null;
    const fields = tracks && Array.isArray(tracks.fields) ? tracks.fields : [];
    const items = tracks && Array.isArray(tracks.items) ? tracks.items : [];
    const heads = [];
    for (const field of fields) {
      const key = field && typeof field.key === "string" ? field.key : "";
      if (!key) continue;
      const head = items.find((item) => item && item.field === key);
      if (head && head.path) heads.push(Object.freeze({ field: key, path: String(head.path) }));
    }
    return Object.freeze(heads);
  } catch (_) {
    return Object.freeze([]);
  }
}

// Pure presentation input for one eligible track page, or null when the
// path, type, or capability does not resolve. Never reads the vault.
function trackCardModel(input = {}) {
  try {
    const path = trackCardPath(input.path);
    if (!path) return null;
    const parsed = trackCardParsePath(path);
    if (!parsed) return null;
    const frontmatter = input.frontmatter && typeof input.frontmatter === "object" && !Array.isArray(input.frontmatter)
      ? input.frontmatter
      : {};
    if (typeof noteCardIsTrackKind === "function" && !noteCardIsTrackKind(frontmatter)) return null;
    const report = input.report && typeof input.report === "object" ? input.report : null;
    // A track's stored path is canonical identity. Stale or contradictory
    // frontmatter may make the Properties drawer fail open, but cannot point
    // the card at another album or authorize hiding another page's content.
    const stem = parsed.stem;
    const field = parsed.field;
    const value = parsed.value;
    if (!stem || !field || !value) return null;
    const albumFrontmatter = trackCardAlbumFrontmatter(input, stem);
    const metadataCache = input.metadataCache;
    const vault = input.vault;
    const albumTitleLocal = trackCardLocalAlbumTitle(stem, albumFrontmatter, metadataCache, vault);
    const albumEmojiLocal = typeof albumFrontmatter.emoji === "string" ? albumFrontmatter.emoji.trim() : "";
    const fieldLabelLocal = trackCardLocalFieldLabel(albumFrontmatter, field);
    const rawLabelLocal = trackCardFrontmatterText(frontmatter.title) || trackCardLocalValueLabel(albumFrontmatter, field, value);
    let entry = null;
    let item = null;
    let validPatch = false;
    if (trackCardCapabilityOk(report)) {
      const candidateEntry = trackCardAlbumEntry(report, stem);
      const candidateItem = trackCardItemFor(candidateEntry, field, value);
      const itemPath = trackCardPath(candidateItem?.path);
      if (candidateEntry?.stem === stem && candidateItem && itemPath === path
        && Number.isInteger(candidateItem.count) && candidateItem.count >= 0) {
        entry = candidateEntry;
        item = candidateItem;
        validPatch = true;
      }
    }
    const albumTitle = validPatch && typeof entry.title === "string" && entry.title.trim()
      ? entry.title.trim() : albumTitleLocal;
    const albumEmoji = validPatch && typeof entry.emoji === "string" && entry.emoji.trim()
      ? entry.emoji.trim() : albumEmojiLocal;
    const fieldLabel = validPatch ? trackCardFieldLabel(entry, field, fieldLabelLocal) : fieldLabelLocal;
    const rawLabel = validPatch && typeof item.label === "string" && item.label.trim()
      ? item.label.trim() : rawLabelLocal;
    let emoji = "";
    let title = rawLabel;
    try {
      if (typeof propertyCardSplitLeadingEmoji === "function") {
        const split = propertyCardSplitLeadingEmoji(rawLabel);
        emoji = split.emoji || "";
        title = split.rest || rawLabel;
      }
    } catch (_) {}
    if (!title) return null;
    const count = validPatch ? item.count : null;
    const record = albumFrontmatter.record && typeof albumFrontmatter.record === "object" ? albumFrontmatter.record : {};
    const pluralLocal = typeof record.plural === "string" && record.plural.trim()
      ? record.plural.trim()
      : typeof record.noun === "string" && record.noun.trim() ? `${record.noun.trim()}s` : "records";
    const plural = validPatch ? trackCardEntryPlural(entry) : pluralLocal;
    const singular = trackCardEntrySingular(validPatch ? entry : null, record);
    const storedHead = (() => {
      try {
        return typeof trackCardDekFromSource === "function" ? trackCardDekFromSource(input.sourceText) : "";
      } catch (_) {
        return "";
      }
    })();
    let dek = storedHead;
    if (!dek && validPatch) dek = trackCardTallyText(count, plural, singular);
    const state = validPatch ? trackCardReportState(entry, item) : "unknown";
    const isCurrent = validPatch && state === "current";
    // Dek chips are data, never scraped prose beyond the stored head: the
    // primary tally is the stored title line (the same snapshot the reader
    // sees), and report numbers join only for a current item, so two
    // snapshots never mix.
    const storedChips = trackCardStoredChips(dek);
    let chips = storedChips;
    if (isCurrent) {
      const tallyWord = count === 1 ? singular : plural;
      const ofTotal = trackCardOfTotal(entry);
      const tallyText = ofTotal == null
        ? `${count} ${tallyWord}`
        : `${count} of ${ofTotal} ${tallyWord}`;
      const groupChips = trackCardBreakdownChips(entry, item) || storedChips.slice(1);
      const newestText = trackCardNewestText(item.latest);
      const next = [Object.freeze({ text: tallyText, target: null }), ...groupChips];
      if (newestText) next.push(Object.freeze({ text: newestText, target: null }));
      chips = Object.freeze(next);
    }
    // An empty track is a valid page, never an error: no member records.
    const isEmpty = validPatch ? count === 0 : /^No\s/i.test(dek);
    const noun = singular.charAt(0).toUpperCase() + singular.slice(1);
    const emptyStrip = isEmpty
      ? `No ${plural} in this ${String(fieldLabel || "field").toLowerCase()} yet. Set ${fieldLabel} to ${rawLabel} on a ${singular}, or press ＋ ${noun}.`
      : "";
    const pageSummary = trackCardFrontmatterText(frontmatter.summary);
    const description = trackCardChoiceDescription(
      albumFrontmatter, entry, field, value, isCurrent, pageSummary,
    );
    const fieldDescription = trackCardFieldDescription(albumFrontmatter, entry, field, validPatch);
    const descriptionsCapability = trackCardDescriptionsCapability(report);
    const ringItems = validPatch ? trackCardFieldItems(entry, field).map((sibling) => {
      const siblingDescription = trackCardChoiceDescription(
        albumFrontmatter, entry, field, sibling && sibling.value, isCurrent, null,
      );
      if (!siblingDescription) return sibling;
      return { ...sibling, description: siblingDescription };
    }) : [];
    const ring = validPatch ? trackCardRing(ringItems, path) : null;
    const ancestors = Array.isArray(parsed.ancestors) ? parsed.ancestors.slice() : [];
    const parent = ancestors.length ? ancestors[ancestors.length - 1] : null;
    const ancestorCrumbs = trackCardAncestorCrumbs(entry, albumFrontmatter, stem, field, ancestors);
    const model = {
      kind: TRACK_CARD_KIND,
      path,
      stem,
      albumPath: `${stem}.md`,
      albumTitle,
      albumEmoji,
      field,
      fieldLabel,
      fieldDescription: fieldDescription || null,
      value,
      ancestors: Object.freeze(ancestors),
      ancestorCrumbs,
      depth: ancestors.length,
      parent,
      parentTrack: ancestorCrumbs.length ? ancestorCrumbs[ancestorCrumbs.length - 1] : null,
      label: rawLabel,
      emoji,
      title,
      description: description || null,
      descriptionsCapability,
      dek,
      chips,
      count,
      plural,
      singular,
      noun,
      state,
      isEmpty,
      emptyStrip,
      captureDraft: trackCardCaptureDraft(stem, field, value),
      tabStop: trackCardTabStop(ring),
      ring,
      heads: trackCardGroupHeads(entry),
      managed: TRACK_CARD_MANAGED_KEYS,
    };
    model.kicker = trackCardKickerParts(model);
    return Object.freeze(model);
  } catch (_) {
    return null;
  }
}

// Rows for the track Outline cabinet: the page's record and section headings from
// the metadata cache, in document order, at any level. Flat pages keep only
// H2 record rows; chapter pages add section rows (H2) with their nested
// record rows (H3+) beneath. Classification is by the meta line's first link
// target: under `<album>/tracks/` means a section, a record path means a
// record — it never assumes "every H2 is a record". Each row carries its
// heading level, its depth below the page (record H(2+k) → k, section
// H(1+k) → k), and its kind.
function trackCardMemberLinkKind(target) {
  try {
    const text = String(target || "").replace(/\\/g, "/");
    if (!text) return "record";
    const withoutFragment = text.split("#")[0].split("^")[0];
    if (/\/tracks\//i.test(withoutFragment)) return "section";
    return "record";
  } catch (_) {
    return "record";
  }
}

function trackCardMemberRows(headings, links = [], frontmatter = null) {
  try {
    const numberedPage = trackCardNumberingEnabled(frontmatter);
    const list = Array.isArray(headings) ? headings : [];
    const ordered = list.slice().sort((left, right) => {
      const leftLine = (() => {
        try {
          const start = left?.position?.start;
          if (start && Number.isInteger(start.line)) return start.line;
          if (Number.isInteger(left?.line)) return left.line;
        } catch (_) {}
        return Number.POSITIVE_INFINITY;
      })();
      const rightLine = (() => {
        try {
          const start = right?.position?.start;
          if (start && Number.isInteger(start.line)) return start.line;
          if (Number.isInteger(right?.line)) return right.line;
        } catch (_) {}
        return Number.POSITIVE_INFINITY;
      })();
      return leftLine - rightLine;
    });
    const linkEntries = (Array.isArray(links) ? links : [])
      .map((link) => {
        let line = null;
        try {
          const position = link?.position;
          const start = position && position.start;
          if (start && Number.isInteger(start.line)) line = start.line;
          else if (Number.isInteger(link?.line)) line = link.line;
        } catch (_) {}
        const target = typeof link?.link === "string" ? link.link.trim() : "";
        if (line === null || !target) return null;
        return { line, target };
      })
      .filter(Boolean)
      .sort((left, right) => left.line - right.line);
    const rows = [];
    const occurrences = new Map();
    const headingIndices = new Map();
    for (let index = 0; index < ordered.length; index += 1) {
      const heading = ordered[index];
      const level = heading && Number(heading.level);
      const text = heading && typeof heading.heading === "string" ? heading.heading.trim() : "";
      if (!Number.isInteger(level) || level < 2 || level > 6 || !text) continue;
      let line = null;
      try {
        const position = heading.position;
        const start = position && position.start;
        if (start && Number.isInteger(start.line)) line = start.line;
        else if (Number.isInteger(heading.line)) line = heading.line;
      } catch (_) {}
      if (line === null) continue;
      let nextLine = Number.POSITIVE_INFINITY;
      for (let scan = index + 1; scan < ordered.length; scan += 1) {
        try {
          const candidate = ordered[scan];
          const start = candidate?.position?.start;
          const candidateLine = start && Number.isInteger(start.line) ? start.line
            : Number.isInteger(candidate?.line) ? candidate.line : null;
          if (candidateLine !== null && candidateLine > line) {
            nextLine = candidateLine;
            break;
          }
        } catch (_) {}
      }
      const firstLink = linkEntries.find((entry) => entry.line > line && entry.line < nextLine) || null;
      const kind = firstLink ? trackCardMemberLinkKind(firstLink.target) : "record";
      const strictKind = numberedPage ? trackCardStrictHeadingKind(heading, ordered, links) : "body";
      const number = numberedPage && (strictKind === "section" || strictKind === "record")
        ? trackCardSectionNumber(text)
        : null;
      const title = numberedPage && (strictKind === "section" || strictKind === "record")
        ? trackCardDenumber(text)
        : text;
      const depth = kind === "section" ? Math.max(0, level - 1) : Math.max(0, level - 2);
      const titleKey = `${level}:${title.toLocaleLowerCase()}`;
      const occurrence = (occurrences.get(titleKey) || 0) + 1;
      occurrences.set(titleKey, occurrence);
      const headingIndex = headingIndices.get(level) || 0;
      headingIndices.set(level, headingIndex + 1);
      let linkText = "";
      if (kind === "record") {
        const source = typeof trackCardOpenRecordTarget === "function"
          ? trackCardOpenRecordTarget(ordered, links, line, frontmatter)
          : null;
        linkText = source && typeof source.linkText === "string" ? source.linkText : "";
        if (!linkText && firstLink) {
          linkText = `${firstLink.target.split("#")[0]}#${title}`;
        }
      } else if (firstLink) {
        linkText = firstLink.target.split("#")[0].split("^")[0].trim();
      }
      rows.push(Object.freeze({
        title,
        number,
        line,
        level,
        depth,
        kind,
        occurrence,
        headingIndex,
        linkText,
      }));
    }
    return Object.freeze(rows);
  } catch (_) {
    return Object.freeze([]);
  }
}
