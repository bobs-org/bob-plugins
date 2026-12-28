// Root Card model (bob-cli-t6.2 card-core). Pure: path, frontmatter, confirmed
// source, an areas-report snapshot, period helpers, a clock, and an injected
// exists-by-path function. Never throws, never writes, never spawns.
// Marker searched by the areas re-root epic: bob-areas-vault-root-v1
const VAULT_ROOT_CARD_KIND = "root";
const VAULT_ROOT_TIME_WEEKDAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const VAULT_ROOT_TIME_MONTHS = Object.freeze([
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]);

function vaultRootCardStem(path) {
  const normalized = vaultRootPathText(path);
  const base = normalized.split("/").pop() || "";
  return base.replace(/\.md$/i, "");
}

function vaultRootCardOpeningHeadingTextRange(sourceText, headingRange) {
  if (typeof sourceText !== "string" || !headingRange || !Number.isInteger(headingRange.headingLine)) return null;
  const lines = [];
  const separator = /\r\n|\r|\n/g;
  let cursor = 0;
  let match;
  while ((match = separator.exec(sourceText))) {
    lines.push({ text: sourceText.slice(cursor, match.index), from: cursor });
    cursor = match.index + match[0].length;
  }
  lines.push({ text: sourceText.slice(cursor), from: cursor });
  const line = lines[headingRange.headingLine];
  if (!line) return null;
  const bomLength = line.text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const content = line.text.slice(bomLength);
  const prefix = /^ {0,3}#{1,6}[ \t]+/.exec(content);
  if (!prefix) return null;
  const rawTitle = content.slice(prefix[0].length);
  const closing = /[ \t]+#+[ \t]*$/.exec(rawTitle);
  let titleLength = closing ? closing.index : rawTitle.length;
  while (titleLength > 0 && /[ \t]/.test(rawTitle[titleLength - 1])) titleLength -= 1;
  return {
    from: line.from + bomLength + prefix[0].length,
    to: line.from + bomLength + prefix[0].length + titleLength,
  };
}

function vaultRootCardOpeningHeading(sourceText) {
  if (typeof sourceText !== "string" || typeof propertyCardTitleSourceRange !== "function") return null;
  try {
    const range = propertyCardTitleSourceRange(sourceText, {
      key: "root-opening-h1",
      requireHeading: true,
      heading: (cleaned) => Boolean(String(cleaned || "").trim()),
      follower: () => false,
    });
    return range && range.title
      ? { text: range.title, range: vaultRootCardOpeningHeadingTextRange(sourceText, range) || range }
      : null;
  } catch (_) {
    return null;
  }
}

function vaultRootCardTitleModel(sourceText, frontmatter, stem) {
  const heading = vaultRootCardOpeningHeading(sourceText);
  if (heading) return { text: heading.text, source: "h1", range: heading.range };
  let alias = "";
  try {
    alias = typeof propertyCardFirstAlias === "function"
      ? propertyCardFirstAlias(frontmatter && frontmatter.aliases)
      : "";
  } catch (_) {}
  if (!alias) {
    const aliases = frontmatter && frontmatter.aliases;
    alias = typeof aliases === "string" ? aliases.trim()
      : Array.isArray(aliases) && typeof aliases[0] === "string" ? aliases[0].trim() : "";
  }
  if (alias) return { text: alias, source: "alias", range: null };
  return { text: String(stem || ""), source: "stem", range: null };
}

function vaultRootCardHasOwn(frontmatter, key) {
  try {
    return Boolean(frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter)
      && Object.prototype.hasOwnProperty.call(frontmatter, key));
  } catch (_) {
    return false;
  }
}

function vaultRootCardLint(frontmatter) {
  const stem = vaultRootStem();
  const lint = [];
  if (vaultRootCardHasOwn(frontmatter, "type")) {
    lint.push({ key: "type", label: `${stem} has a type` });
  }
  if (vaultRootCardHasOwn(frontmatter, "parent")) {
    lint.push({ key: "parent", label: `${stem} has a parent` });
  }
  return lint;
}

function vaultRootCardClockDate(clock) {
  try {
    if (typeof clock === "function") clock = clock();
    if (clock instanceof Date && Number.isFinite(clock.getTime())) return new Date(clock.getTime());
    if (typeof clock === "number" && Number.isFinite(clock)) {
      const date = new Date(clock);
      if (Number.isFinite(date.getTime())) return date;
    }
    if (typeof clock === "string" && /^\d{4}-\d{2}-\d{2}/.test(clock)) {
      const parts = clock.slice(0, 10).split("-").map(Number);
      const date = new Date(parts[0], parts[1] - 1, parts[2]);
      if (Number.isFinite(date.getTime())) return date;
    }
  } catch (_) {}
  return new Date();
}

function vaultRootCardIsoWeekYear(date) {
  try {
    if (typeof periodNotesIsoWeekYear === "function") {
      const parts = periodNotesIsoWeekYear(date);
      if (parts && Number.isInteger(parts.isoYear) && Number.isInteger(parts.week)) return parts;
    }
  } catch (_) {}
  return null;
}

function vaultRootCardQuarter(week) {
  if (!Number.isInteger(week) || week < 1) return 1;
  return Math.min(4, Math.max(1, Math.ceil(week / 13)));
}

function vaultRootCardDayNotePath(date) {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}/${year}${month}${day}.md`;
}

function vaultRootCardDayLabel(date) {
  const weekday = VAULT_ROOT_TIME_WEEKDAYS[date.getDay()] || "";
  const month = VAULT_ROOT_TIME_MONTHS[date.getMonth()] || "";
  return `${weekday} ${date.getDate()} ${month}`.trim();
}

function vaultRootCardExists(existsByPath, path) {
  try {
    if (typeof existsByPath === "function") return existsByPath(path) === true;
  } catch (_) {}
  return true;
}

function vaultRootCardTimeRow(date, existsByPath) {
  const iso = vaultRootCardIsoWeekYear(date);
  const isoYear = iso && Number.isInteger(iso.isoYear) ? iso.isoYear : date.getFullYear();
  const week = iso && Number.isInteger(iso.week) ? iso.week : 1;
  const quarter = vaultRootCardQuarter(week);
  const weekText = String(week).padStart(2, "0");
  let weekPath = "";
  try {
    if (typeof periodNotesWeekNotePath === "function") weekPath = periodNotesWeekNotePath(date) || "";
  } catch (_) {}
  if (!weekPath) weekPath = `${isoYear}/${isoYear}-W${weekText}.md`;
  const chips = [
    { label: "All time", path: "all_time.md", exists: vaultRootCardExists(existsByPath, "all_time.md"), today: false },
    { label: String(isoYear), path: `${isoYear}.md`, exists: vaultRootCardExists(existsByPath, `${isoYear}.md`), today: false },
    { label: `Q${quarter}`, path: `${isoYear}/${isoYear}-Q${quarter}.md`, exists: vaultRootCardExists(existsByPath, `${isoYear}/${isoYear}-Q${quarter}.md`), today: false },
    { label: `W${week}`, path: weekPath, exists: vaultRootCardExists(existsByPath, weekPath), today: false },
    { label: vaultRootCardDayLabel(date), path: vaultRootCardDayNotePath(date), exists: vaultRootCardExists(existsByPath, vaultRootCardDayNotePath(date)), today: true },
  ];
  return chips;
}

function vaultRootCardHueName(value) {
  const hue = String(value == null ? "" : value).trim().toLowerCase();
  if (hue === "gray") return "grey";
  return hue;
}

function vaultRootCardAreasFromReport(report) {
  if (!report || typeof report !== "object") return null;
  const fromCatalog = [];
  try {
    const catalogs = Array.isArray(report.catalogs) ? report.catalogs : [];
    const rootCatalog = catalogs.find((catalog) => catalog && catalog.kind === "root" && Array.isArray(catalog.rows));
    const areasByPath = report.areasByPath instanceof Map
      ? report.areasByPath
      : new Map((Array.isArray(report.areas) ? report.areas : []).map((entry) => [vaultRootPathText(entry && entry.path), entry]));
    if (rootCatalog) {
      for (const row of rootCatalog.rows) {
        if (!row || row.depth !== 0) continue;
        const path = vaultRootPathText(row.path);
        if (!path) continue;
        const entry = areasByPath.get(path) || null;
        const label = String((entry && (entry.title || entry.link || entry.stem)) || row.link || "").trim();
        if (!label) continue;
        fromCatalog.push({
          label,
          path,
          hue: vaultRootCardHueName(entry && entry.hue),
        });
      }
    }
  } catch (_) {}
  if (fromCatalog.length) return fromCatalog;
  try {
    const areas = Array.isArray(report.areas) ? report.areas : [];
    const chips = [];
    for (const entry of areas) {
      if (!entry || entry.depth !== 1) continue;
      const path = vaultRootPathText(entry.path);
      const label = String(entry.title || entry.link || entry.stem || "").trim();
      if (!path || !label) continue;
      chips.push({ label, path, hue: vaultRootCardHueName(entry.hue) });
    }
    return chips.length ? chips : null;
  } catch (_) {
    return null;
  }
}

function vaultRootCardAreasWarm(snapshot) {
  try {
    if (!snapshot || typeof snapshot !== "object") return false;
    if (snapshot.unavailable === true) return false;
    const report = snapshot.report;
    if (!report || typeof report !== "object") return false;
    if (!Array.isArray(report.areas) && !Array.isArray(report.catalogs)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function vaultRootCardFreezeSpec(spec) {
  try {
    if (spec.title) Object.freeze(spec.title);
    if (Array.isArray(spec.lint)) {
      spec.lint.forEach((item) => Object.freeze(item));
      Object.freeze(spec.lint);
    }
    if (Array.isArray(spec.areas)) {
      spec.areas.forEach((item) => Object.freeze(item));
      Object.freeze(spec.areas);
    }
    if (Array.isArray(spec.time)) {
      spec.time.forEach((item) => Object.freeze(item));
      Object.freeze(spec.time);
    }
    if (Array.isArray(spec.ring)) Object.freeze(spec.ring);
    return Object.freeze(spec);
  } catch (_) {
    return spec;
  }
}

// Frozen spec { title, dek, lint, areas, time, ring } or null. areas and ring
// are null when the areas report is cold or failed — never an empty row.
function vaultRootCardModel(input = {}) {
  try {
    const path = vaultRootPathText(input.path);
    if (!vaultRootIsPath(path)) return null;
    const frontmatter = input.frontmatter && typeof input.frontmatter === "object" && !Array.isArray(input.frontmatter)
      ? input.frontmatter : {};
    const stem = vaultRootCardStem(path);
    const title = vaultRootCardTitleModel(input.sourceText, frontmatter, stem);
    if (!String(title.text || "").trim()) title.text = stem || vaultRootStem();
    const rawSummary = frontmatter.summary;
    const dek = typeof rawSummary === "string" ? rawSummary.trim() : "";
    const snapshot = input.areas && typeof input.areas === "object" ? input.areas : input.areasReport;
    const warm = vaultRootCardAreasWarm(snapshot);
    const areas = warm ? vaultRootCardAreasFromReport(snapshot && snapshot.report) : null;
    const ring = areas && areas.length
      ? areas.map((chip) => chip.hue).filter((hue) => hue && hue !== "grey" && hue !== "gray")
      : null;
    const time = vaultRootCardTimeRow(vaultRootCardClockDate(input.clock), input.existsByPath);
    return vaultRootCardFreezeSpec({
      path,
      stem,
      kind: VAULT_ROOT_CARD_KIND,
      title,
      dek,
      dekMissing: !dek,
      lint: vaultRootCardLint(frontmatter),
      areas: areas && areas.length ? areas : null,
      time,
      ring: ring && ring.length ? ring : null,
      where: {
        parent: "",
        summary: dek ? "dek" : "",
        created: Object.prototype.hasOwnProperty.call(frontmatter, "created") ? "created" : "",
      },
    });
  } catch (_) {
    return null;
  }
}
