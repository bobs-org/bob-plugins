// Synthetic fixtures and assertions for the real-Obsidian Cabinets proof.
"use strict";

const assert = require("node:assert/strict");
const home = require("./obsidian-home-cards-e2e-lib.cjs");
const records = require("./obsidian-record-card-e2e-lib.cjs");
const periods = require("./obsidian-intention-card-e2e-lib.cjs");

const HELP_TEXT = [
  "Usage: node scripts/obsidian-cabinets-e2e.cjs [OPTIONS]",
  "",
  "Verify property-card cabinets in an isolated real Obsidian vault.",
  "The vault contains synthetic notes only. Run the real matrix under xvfb-run on Linux.",
  "--self-test validates fixtures and acceptance inventory without launching Obsidian.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/obsidian/current/app/obsidian)",
  "  -o, --out DIRECTORY    Save PNG screenshots here",
  "  -r, --report PATH      Write the structured JSON report here",
  "  -L, --reload-loop [N]  Reload bob-ledger-tools N times (default 20) on the area Reading fixture and count card misses",
  "  -s, --self-test        Run offline checks only",
  "  -h, --help             Print this help",
].join("\n");

const PATHS = Object.freeze({
  area: "cash.md",
  project: "sase.md",
  leaf: "leaf.md",
  singleArea: "single.md",
  album: "eat.md",
  emptyAlbum: "empty.md",
  subscriptions: "subscriptions.md",
  bank: "bank.md",
  prose: "essay.md",
  notebook: "tools.md",
  record: "eat/place-001.md",
  ref: "ref/attention.md",
  bookRef: "ref/chapters-book.md",
  unknownBookRef: "ref/chapters-unknown.md",
  zeroBookRef: "ref/chapters-zero.md",
  day: "2026/20261120.md",
  week: "2026/2026-W47.md",
  quarter: "2026/2026-Q4.md",
  year: "2026.md",
  untyped: "area.md",
  malformed: "malformed.md",
  duplicate: "duplicate.md",
  ordinary: "ordinary.md",
  embed: "embed-host.md",
  root: "root.md",
  legacyOrg: "legacy_org.md",
  typeNote: "type.md",
  stray: "stray.md",
});

const THRESHOLD_PATHS = Object.freeze({
  love: "love.md",
  dev: "dev.md",
  bob: "bob.md",
  saseBlog: "sase_blog.md",
  saseBlogContents: "sase_blog_contents.md",
  proseGrandchild: "sase_blog_contents_notes.md",
  developmentAlbum: "dev-album.md",
  movies: "movies.md",
  thresholdEdit: "threshold-edit.md",
});

const THRESHOLD_CASES = Object.freeze([
  { key: "love", path: THRESHOLD_PATHS.love, kind: "area", cabinets: ["areas", "notebooks", "properties"], open: { areas: true, notebooks: true } },
  { key: "dev", path: THRESHOLD_PATHS.dev, kind: "area", cabinets: ["projects", "notebooks", "albums", "prose", "properties"], open: { projects: true, notebooks: false, albums: true, prose: true } },
  { key: "development-album", path: THRESHOLD_PATHS.developmentAlbum, kind: "album", cabinets: ["schema", "properties"], open: { schema: true } },
  { key: "sase", path: PATHS.project, kind: "project", cabinets: ["projects", "notebooks", "properties"], open: { projects: false, notebooks: true } },
  { key: "bob", path: THRESHOLD_PATHS.bob, kind: "project", cabinets: ["projects", "properties"], open: { projects: true } },
  { key: "sase-blog", path: THRESHOLD_PATHS.saseBlog, kind: "prose", cabinets: ["prose", "outline", "properties"], open: { prose: true, outline: false } },
  { key: "sase-blog-contents", path: THRESHOLD_PATHS.saseBlogContents, kind: "prose", cabinets: ["prose", "outline", "properties"], open: { prose: true, outline: false } },
  { key: "movies", path: THRESHOLD_PATHS.movies, kind: "album", cabinets: ["schema", "properties"], open: { schema: true } },
  { key: "eat", path: PATHS.album, kind: "album", cabinets: ["schema", "properties"], open: { schema: true } },
  { key: "threshold-edit", path: THRESHOLD_PATHS.thresholdEdit, kind: "area", cabinets: ["notebooks", "properties"], open: { notebooks: false } },
]);

const CABINET_DEFAULTS_YAML = [
  "cabinets:",
  "  all:",
  "    areas: { open_up_to: 5 }",
  "    projects: { open_up_to: 5 } # counts open projects; Closed is excluded",
  "    notebooks: { open_up_to: 5 }",
  "    albums: { open_up_to: 5 }",
  "    prose: { open_up_to: 5 }",
  "  album:",
  "    schema: open",
  "",
].join("\n");

const SPECS = Object.freeze([
  { key: "area", path: PATHS.area, kind: "area", cabinets: ["areas", "projects", "notebooks", "albums", "prose", "properties"] },
  { key: "project", path: PATHS.project, kind: "project", cabinets: ["projects", "notebooks", "properties"] },
  { key: "leaf", path: PATHS.leaf, kind: "project", cabinets: ["properties"] },
  { key: "single-area", path: PATHS.singleArea, kind: "area", cabinets: ["projects", "properties"] },
  { key: "album", path: PATHS.album, kind: "album", cabinets: ["schema", "properties"] },
  { key: "empty-album", path: PATHS.emptyAlbum, kind: "album", cabinets: ["schema", "properties"] },
  { key: "subscriptions", path: PATHS.subscriptions, kind: "album", cabinets: ["schema", "properties"] },
  { key: "bank", path: PATHS.bank, kind: "bank", cabinets: ["setup", "properties"] },
  { key: "prose", path: PATHS.prose, kind: "prose", cabinets: ["outline", "properties"] },
  { key: "notebook", path: PATHS.notebook, kind: "notebook", cabinets: ["properties"] },
  { key: "record", path: PATHS.record, kind: "record", cabinets: ["properties"] },
  { key: "ref", path: PATHS.ref, kind: "ref", cabinets: ["properties"] },
  { key: "book", path: PATHS.bookRef, kind: "ref", cabinets: ["chapters", "properties"] },
  { key: "book-unknown", path: PATHS.unknownBookRef, kind: "ref", cabinets: ["chapters", "properties"] },
  { key: "book-zero", path: PATHS.zeroBookRef, kind: "ref", cabinets: ["chapters", "properties"] },
  { key: "day", path: PATHS.day, kind: "day", cabinets: ["properties"] },
  { key: "week", path: PATHS.week, kind: "week", cabinets: ["properties"] },
  { key: "quarter", path: PATHS.quarter, kind: "quarter", cabinets: ["properties"] },
  { key: "year", path: PATHS.year, kind: "year", cabinets: ["properties"] },
]);

const SCREENSHOT_HOSTS = Object.freeze([
  { key: "area", path: PATHS.area, mode: "live", state: "rest" },
  { key: "area", path: PATHS.area, mode: "live", state: "armed" },
  { key: "album", path: PATHS.album, mode: "live", state: "rest" },
  { key: "bank", path: PATHS.bank, mode: "live", state: "rest" },
  { key: "prose", path: PATHS.prose, mode: "live", state: "rest" },
  { key: "record", path: PATHS.record, mode: "live", state: "rest" },
  { key: "ref", path: PATHS.ref, mode: "live", state: "rest" },
  { key: "book", path: PATHS.bookRef, mode: "live", state: "rest" },
  { key: "footer", path: PATHS.area, mode: "live", state: "armed" },
  { key: "stack-dev", path: THRESHOLD_PATHS.dev, mode: "live", state: "rest" },
]);

const BOOK_ACCEPTANCE_DEFINITIONS = Object.freeze([
  Object.freeze({ path: PATHS.bookRef, title: "Synthetic Book", project: "books/synthetic-book.md", currentId: "ch-02", read: 1, skipped: 1,
    rows: Object.freeze([
      Object.freeze({ blockId: "ch-01", title: "Opening", symbol: "x", status: "Done", minutes: 1, part: "Part I" }),
      Object.freeze({ blockId: "ch-02", title: "The Long One", symbol: "*", status: "Next", minutes: 999, part: "Part I" }),
      Object.freeze({ blockId: "ch-03", title: "Blocked", symbol: "?", status: "Blocked", minutes: 17, part: "Part II" }),
      Object.freeze({ blockId: "ch-04", title: "Skipped", symbol: "-", status: "Skipped", minutes: 5, part: "Part II" }),
    ]) }),
  Object.freeze({ path: PATHS.unknownBookRef, title: "Unknown Lengths", project: "books/unknown-lengths.md", currentId: null, read: 0, skipped: 0,
    rows: Object.freeze([
      Object.freeze({ blockId: "unknown-01", title: "First", symbol: " ", status: "Ready", minutes: null, part: "" }),
      Object.freeze({ blockId: "unknown-02", title: "Second", symbol: "!", status: "Mystery", minutes: null, part: "" }),
    ]) }),
  Object.freeze({ path: PATHS.zeroBookRef, title: "Zero Chapters", project: "books/zero-chapters.md", currentId: null, read: 0, skipped: 0, rows: Object.freeze([]) }),
]);

function bookAcceptanceRows(definition) {
  return definition.rows.map((item) => ({
    block_id: item.blockId,
    title: item.title,
    link: `[[${definition.project}#^${item.blockId}]]`,
    locator: null,
    length: item.minutes == null ? null : { kind: "minutes", value: item.minutes },
    status_symbol: item.symbol,
    status_name: item.status,
  }));
}

function bookAcceptanceReportRows(templateRefRow) {
  return BOOK_ACCEPTANCE_DEFINITIONS.map((definition) => {
    const rows = bookAcceptanceRows(definition);
    const current = definition.currentId ? rows.find((item) => item.block_id === definition.currentId) : null;
    const chapters = {
      total: rows.length, read: definition.read, skipped: definition.skipped,
      current: current ? { ...current } : null,
    };
    return {
      ...templateRefRow,
      path: definition.path,
      link: `[[${definition.path.replace(/\.md$/i, "")}|${definition.title}]]`,
      title: definition.title,
      origin: "local",
      ref_type: "books",
      status: "unread",
      status_sync: "ok",
      reading_state: "unread",
      task: null,
      source_pdf: null,
      audio: null,
      book: { project: definition.project, chapters },
    };
  });
}

function bookAcceptanceDetailReports(refReport) {
  const template = refReport.refs[0];
  return Object.fromEntries(bookAcceptanceReportRows(template).map((summaryRow, index) => {
    const definition = BOOK_ACCEPTANCE_DEFINITIONS[index];
    const detailBook = {
      project: definition.project,
      chapters: {
        ...summaryRow.book.chapters,
        ...(definition.rows.length ? { rows: bookAcceptanceRows(definition) } : {}),
      },
    };
    const row = { ...summaryRow, book: detailBook };
    return [definition.path, { ...refReport, refs: [row] }];
  }));
}

// One live arm / preview / `--` acceptance host per card family.
const FAMILY_LADDER_SPECS = Object.freeze([
  { key: "area", path: PATHS.area, kind: "area" },
  { key: "project", path: PATHS.project, kind: "project" },
  { key: "album", path: PATHS.album, kind: "album" },
  { key: "record", path: PATHS.record, kind: "record" },
  { key: "notebook", path: PATHS.notebook, kind: "notebook" },
  { key: "prose-with-children", path: THRESHOLD_PATHS.saseBlogContents, kind: "prose" },
  { key: "prose-without-children", path: PATHS.prose, kind: "prose" },
  { key: "ref", path: PATHS.ref, kind: "ref" },
  { key: "bank", path: PATHS.bank, kind: "bank" },
  { key: "day", path: PATHS.day, kind: "day", rungless: true },
  { key: "week", path: PATHS.week, kind: "week", rungless: true },
  { key: "quarter", path: PATHS.quarter, kind: "quarter", rungless: true },
  { key: "year", path: PATHS.year, kind: "year", rungless: true },
]);

// The named SASE project host has 23 open and 38 closed sub-projects.
const PROJECT_OPEN_ROWS = 23;
const PROJECT_CLOSED_ROWS = 38;

function quote(value) { return JSON.stringify(String(value)); }

function callout(kind, rows) {
  const lines = [`> [!${kind}]`];
  for (const row of rows) lines.push(`> - ${row}`);
  return lines.join("\n") + "\n";
}

function areaNote({ title, catalogs = "", body = "", parent = "cash" }) {
  return [
    "---", 'type: "[[area]]"', ...(parent ? [`parent: "[[${parent}]]"`] : []), "color: blue", "---", "",
    `# ${title}`, "", catalogs, body, "",
  ].join("\n");
}

function projectNote(title, { parent = "cash", catalogs = "", body = "" } = {}) {
  return [
    "---", 'type: "[[project]]"', `parent: "[[${parent}]]"`, "status: wip", "---", "",
    `# ${title}`, "", catalogs, body, "",
  ].join("\n");
}

function fixtureNotes() {
  const areaCatalogs = [
    "## Areas", "", callout("areas", ["**[[home|Home]]** — Household systems."]), "",
    "## Projects", "", callout("projects", ["**[[sase|SASE]]** — Project catalog sentinel."]), "",
    "## Notebooks", "", callout("notebooks", ["**[[tools|Tools]]** — Notes about tools."]), "",
    "## Albums", "", callout("albums", ["**[[eat|Eat]]** — Places to try."]), "",
  ].join("\n");
  const projectRows = Array.from({ length: PROJECT_OPEN_ROWS + PROJECT_CLOSED_ROWS }, (_, i) =>
    `**[[sase-row-${String(i + 1).padStart(2, "0")}|Project row ${String(i + 1).padStart(2, "0")}]]** — synthetic project row ${i + 1}.`);
  // End the named SASE catalog the way bob's projects writer does: closed rows
  // nest under its link-free `**Closed**` group label, which must still absorb.
  const projectCallout = callout("projects", projectRows.slice(0, PROJECT_OPEN_ROWS))
    + ["> - **Closed**", ...projectRows.slice(PROJECT_OPEN_ROWS).map((row) => `>   - ✅ ${row}`)].join("\n") + "\n";
  const projectCatalog = ["## Projects", "", projectCallout, "", "Authored prose stays visible below this kept heading.", "",
    "## Notebooks", "", callout("notebooks", ["**[[sase-notebook|SASE notebook]]** — Project notes."]), ""]
    .join("\n");
  const linkedRows = (prefix, count, noun) => Array.from({ length: count }, (_, index) =>
    `**[[${prefix}-${String(index + 1).padStart(2, "0")}|${noun} ${index + 1}]]** — ${noun} fixture ${index + 1}.`);
  const loveCatalogs = [
    "## Areas", "", callout("areas", linkedRows("love-area", 5, "Area")), "",
    "## Notebooks", "", callout("notebooks", linkedRows("love-notebook", 5, "Notebook")), "",
  ].join("\n");
  const devCatalogs = [
    "## Projects", "", callout("projects", linkedRows("dev-project", 1, "Project")), "",
    "## Notebooks", "", callout("notebooks", linkedRows("dev-notebook", 18, "Notebook")), "",
    "## Albums", "", callout("albums", ["**[[dev-album|Development]]** — Development records."]), "",
  ].join("\n");
  const bobOpenRows = linkedRows("bob-open", 4, "Open project");
  const bobClosedRows = linkedRows("bob-closed", 4, "Closed project");
  const bobCatalog = callout("projects", bobOpenRows)
    + ["> - **Closed**", ...bobClosedRows.map((row) => `>   - ✅ ${row}`)].join("\n") + "\n";
  const recordFields = {
    status: "{required: true, values: {to_try: To try, liked: Liked}}",
    location: "{required: true, suggest: true}",
    category: "{required: true, suggest: true}",
  };
  const bookRefNote = (definition) => [
    "---", 'type: "[[ref]]"', 'parent: "[[cash]]"', `title: "${definition.title}"`, "---", "",
    `# ${definition.title}`, "", "## Chapters", "", "> [!chapters]+ Chapters",
    ...definition.rows.flatMap((row, index) => [
      ...(row.part && (index === 0 || definition.rows[index - 1]?.part !== row.part) ? [`> ###### ${row.part}`] : []),
      `> - [[${definition.project.replace(/\.md$/i, "")}#^${row.blockId}|${row.title}]]`,
    ]),
    "", "## Highlights", "",
  ].join("\n");
  const notes = {
    [PATHS.area]: areaNote({ title: "Cash", catalogs: areaCatalogs,
      body: "## Notes\n\nCash area body sentinel.\n\n[[cash#Projects|Jump to Projects]]", parent: null }),
    [PATHS.project]: projectNote("SASE", { catalogs: projectCatalog, body: "Project body sentinel." }),
    [PATHS.leaf]: projectNote("Leaf Project", { body: "A project with no catalog cabinet." }),
    [PATHS.singleArea]: areaNote({ title: "Single Catalog", catalogs: "## Projects\n\n" + callout("projects", ["**[[sase|SASE]]** — one direct item."]) }),
    [PATHS.album]: records.albumNote({ title: "Eat", parent: "cash", noun: "restaurant", fields: recordFields,
      extra: "## Notes\n\n[[eat#Records|Jump to Records]]\n\n## Records\n\n"
        + callout("records", Array.from({ length: 106 }, (_, i) =>
          `**[[eat/place-${String(i + 1).padStart(3, "0")}|Place ${String(i + 1).padStart(3, "0")}]]**`)) }),
    [PATHS.emptyAlbum]: records.albumNote({ title: "Empty", parent: "cash", noun: "spot", fields: { status: "{values: {to_try: To try}}" } }),
    [PATHS.subscriptions]: records.albumNote({ title: "Subscriptions", parent: "bank", noun: "subscription", fields: {
      status: "{required: true, values: {active: Active, cancelled: Cancelled}}",
      amount: "{required: true, values: number}", cadence: "{required: true, values: {monthly: Monthly, yearly: Yearly}}",
    }, extra: "## Records\n\n" + callout("records", ["**[[subscriptions/streamco|StreamCo]]**", "**[[subscriptions/music|Music]]**"]) }),
    [PATHS.bank]: '---\ntype: "[[area]]"\nparent: "[[cash]]"\nbank:\n  accounts:\n    checking:\n      kind: checking\n      start: 2026-11-01\n---\n\n# Bank\n\nBank hub body sentinel.\n',
    [PATHS.prose]: '---\ntype: "[[prose]]"\nparent: "[[cash]]"\nsummary: A synthetic prose note.\n---\n\n# Essay\n\n## Outline\n\n- First section\n- Second section\n\n## First section\n\nProse body sentinel.\n',
    [PATHS.notebook]: '---\ntype: "[[notebook]]"\nparent: "[[cash]]"\nsummary: Tools and workflow.\n---\n\n# Tools\n\nNotebook body sentinel.\n',
    [PATHS.ref]: '---\ntype: "[[ref]]"\nparent: "[[cash]]"\ntitle: "A Reference"\nsummary: "A reference card fixture."\nsource_url: "https://example.test/reference"\n---\n\n# A Reference\n\nReference body sentinel.\n',
    [PATHS.bookRef]: bookRefNote(BOOK_ACCEPTANCE_DEFINITIONS[0]),
    [PATHS.unknownBookRef]: bookRefNote(BOOK_ACCEPTANCE_DEFINITIONS[1]),
    [PATHS.zeroBookRef]: bookRefNote(BOOK_ACCEPTANCE_DEFINITIONS[2]),
    "books/synthetic-book.md": "# Synthetic Book\n\n## Chapters\n\nOpening ^ch-01\n\nThe Long One ^ch-02\n\nBlocked ^ch-03\n\nSkipped ^ch-04\n",
    "books/unknown-lengths.md": "# Unknown Lengths\n\n## Chapters\n\nFirst ^unknown-01\n\nSecond ^unknown-02\n",
    "books/zero-chapters.md": "# Zero Chapters\n",
    [PATHS.untyped]: '---\naliases: ["Plain area"]\n---\n\n# Plain area\n\nThis root note remains untyped.\n',
    [PATHS.root]: [
      "---",
      "summary:",
      "  Every note's parent chain ends here — life in areas, time in periods, kinds in",
      "  types.",
      "aliases:",
      "  - org",
      "---",
      "",
      "# Bugyi’s Obsidian",
      "",
      "The root of the Bob vault.\n",
    ].join("\n"),
    [PATHS.legacyOrg]: '---\nparent: "[[root]]"\nsummary: Zorg-era hub notes from the old org.zo root, kept for history.\n---\n\n# Legacy org\n',
    [PATHS.typeNote]: '---\nparent: "[[root]]"\nsummary: The kinds of Bob notes; each child is a type: value other notes point at.\n---\n\n# Type\n',
    [PATHS.stray]: '---\nparent: "[[root]]"\n---\n\n# Stray\n\nA direct child with no summary.\n',
    [PATHS.malformed]: '---\ntype: "[[area]]"\n---\n\n# Malformed\n\n## Projects\n\n> [!projects]\n> - **[[lost|Stored malformed row]]**\n> - not-a-managed-row\n\n',
    [PATHS.duplicate]: '---\ntype: "[[area]]"\n---\n\n# Duplicate\n\n## Projects\n\n' + callout("projects", ["[[one]]"]) + "\n## Projects\n\n" + callout("projects", ["[[two]]"]),
    [PATHS.ordinary]: '---\ntype: "[[note]]"\n---\n\n# Ordinary\n\n![[cash]]\n\n[[cash]]\n',
    [PATHS.embed]: '---\ntype: "[[note]]"\n---\n\n# Embed host\n\n![[cash]]\n\n[[cash]]\n',
    [THRESHOLD_PATHS.love]: areaNote({ title: "Love", catalogs: loveCatalogs }),
    [THRESHOLD_PATHS.dev]: areaNote({ title: "Dev", catalogs: devCatalogs }),
    [THRESHOLD_PATHS.bob]: projectNote("Bob", { catalogs: `## Projects\n\n${bobCatalog}` }),
    [THRESHOLD_PATHS.saseBlog]: '---\ntype: "[[prose]]"\nparent: "[[dev]]"\n---\n\n# SASE Blog\n\n## Outline\n\n- Blog contents\n\n## Blog contents\n\nSASE blog body.\n',
    [THRESHOLD_PATHS.saseBlogContents]: '---\ntype: "[[prose]]"\nparent: "[[sase_blog]]"\n---\n\n# SASE Blog Contents\n\n## Outline\n\n- Posts\n\n## Posts\n\nContents body.\n',
    [THRESHOLD_PATHS.proseGrandchild]: '---\ntype: "[[prose]]"\nparent: "[[sase_blog_contents]]"\n---\n\n# SASE Blog Contents Notes\n\nA child prose note for the Prose cabinet.\n',
    [THRESHOLD_PATHS.developmentAlbum]: records.albumNote({ title: "Development", parent: "dev", noun: "project", fields: recordFields,
      extra: "## Records\n\n" + callout("records", ["**[[dev-album/one|Development record]]**"]) }),
    [THRESHOLD_PATHS.movies]: records.albumNote({ title: "Movies", parent: "cash", noun: "movie", fields: recordFields,
      extra: "## Records\n\n" + callout("records", linkedRows("movies/record", 12, "Movie")) }),
    [THRESHOLD_PATHS.thresholdEdit]: areaNote({ title: "Threshold Edit", catalogs:
      `## Notebooks\n\n${callout("notebooks", linkedRows("threshold-edit-notebook", 6, "Notebook"))}` }),
  };
  const notebookNote = (stem, title, parent) => `---\ntype: "[[notebook]]"\nparent: "[[${parent}]]"\n---\n\n# ${title}\n\nNotebook fixture.\n`;
  for (let index = 1; index <= 5; index += 1) {
    const suffix = String(index).padStart(2, "0");
    notes[`love-area-${suffix}.md`] = areaNote({ title: `Area ${index}`, parent: "love" });
    notes[`love-notebook-${suffix}.md`] = notebookNote(`love-notebook-${suffix}`, `Notebook ${index}`, "love");
  }
  for (let index = 1; index <= 18; index += 1) {
    const suffix = String(index).padStart(2, "0");
    notes[`dev-notebook-${suffix}.md`] = notebookNote(`dev-notebook-${suffix}`, `Notebook ${index}`, "dev");
  }
  notes["dev-project-01.md"] = projectNote("Development project", { parent: "dev" });
  notes["sase-notebook.md"] = notebookNote("sase-notebook", "SASE notebook", "sase");
  for (let index = 1; index <= 4; index += 1) {
    const suffix = String(index).padStart(2, "0");
    notes[`bob-open-${suffix}.md`] = projectNote(`Bob open project ${index}`, { parent: "bob" });
    notes[`bob-closed-${suffix}.md`] = projectNote(`Bob closed project ${index}`, { parent: "bob" });
  }
  notes[PATHS.record] = records.recordNote({
    title: "Place 001", album: "eat", fields: { status: "to_try", location: "Downtown", category: "Dinner" },
    body: "## Notes\n\nRecord body sentinel.",
  });
  notes[PATHS.day] = periods.fixturePlan("2026-11-20").notes[PATHS.day];
  const period = periods.fixturePlan("2026-11-20").notes;
  notes[PATHS.week] = period[PATHS.week];
  notes[PATHS.quarter] = period[PATHS.quarter];
  notes[PATHS.year] = '---\ntype: "[[day]]"\nid: 2026\naliases: ["2026"]\ntags: [yearly]\n---\n\n# 2026\n\nYear body sentinel.\n';
  for (let i = 2; i <= 106; i += 1) {
    const path = `eat/place-${String(i).padStart(3, "0")}.md`;
    notes[path] = records.recordNote({ title: `Place ${String(i).padStart(3, "0")}`, album: "eat",
      fields: { status: i % 3 ? "to_try" : "liked", location: "Downtown", category: "Dinner" } });
  }
  for (const [name, title] of [["streamco", "StreamCo"], ["music", "Music"]]) {
    notes[`subscriptions/${name}.md`] = records.recordNote({ title, album: "subscriptions",
      fields: { status: "active", amount: 12, cadence: "monthly" } });
  }
  notes["home.md"] = areaNote({ title: "Home", body: "Home child area." });
  const canvas = {
    nodes: [{ id: "cash-node", type: "file", file: "cash.md", x: 0, y: 0, width: 400, height: 300 }],
    edges: [],
  };
  notes["cabinet-context.canvas"] = JSON.stringify(canvas, null, 2) + "\n";
  return notes;
}

function screenshotNeeds() {
  const result = [];
  for (const host of SCREENSHOT_HOSTS) {
    for (const theme of ["light", "dark"]) {
      for (const width of ["narrow", "wide"]) {
        for (const mode of ["live", "reading"]) {
          const state = host.state === "armed" ? "-armed" : "";
          result.push(`${host.key}-${mode}-${theme}-${width}${state}`);
        }
      }
    }
  }
  result.push("area-live-light-wide-reduced-motion");
  result.push("area-live-light-wide-forced-colors");
  result.push("book-live-light-wide-reduced-motion");
  result.push("book-live-light-wide-forced-colors");
  result.push("book-live-light-wide-plugin-off");
  result.push("area-source-light-wide");
  result.push("find-strict-inside-reveals-stored-source");
  result.push("outline-pane-reveals-cabinet");
  result.push("records-heading-link-stays-native");
  for (const key of ["love", "dev", "sase", "bob", "sase-blog", "sase-blog-contents", "movies", "eat"]) {
    result.push(`threshold-${key}`);
  }
  for (const spec of FAMILY_LADDER_SPECS) result.push(`family-${spec.key}-armed`);
  return result;
}

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, reloadLoop: 0, selfTest: false, help: false };
  const input = Array.isArray(argv) ? argv.slice() : [];
  for (let i = 0; i < input.length; i += 1) {
    const flag = input[i];
    const take = (label) => {
      const value = input[++i];
      if (!value || value.startsWith("-")) throw new Error(`${flag} requires a ${label} value`);
      return value;
    };
    if (flag === "-e" || flag === "--executable") args.executable = take("PATH");
    else if (flag === "-o" || flag === "--out") args.out = take("DIRECTORY");
    else if (flag === "-r" || flag === "--report") args.report = take("PATH");
    else if (flag === "-L" || flag === "--reload-loop") {
      const next = input[i + 1];
      if (next && !next.startsWith("-") && /^\d+$/.test(next)) args.reloadLoop = Number(take("COUNT"));
      else args.reloadLoop = 20;
    }
    else if (flag === "-s" || flag === "--self-test") args.selfTest = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${flag}`);
  }
  return args;
}

function countCatalogRows(markdown, kind) {
  const re = new RegExp(`^>\\s*[-+*]\\s+.*\\[\\[[^\\]]+\\]\\]`, "gm");
  const section = String(markdown || "").split(new RegExp(`^##\\s+${kind}\\s*$`, "im"))[1] || "";
  return (section.split(/^##\s+/m)[0].match(re) || []).length;
}

// The stored rows of one bob-owned catalog callout (`> [!kind]` plus its
// contiguous `>` lines), parsed from the note's bytes independently of the
// plugin: each linked row's display label and its description after " — ".
function storedCatalogRows(markdown, kind) {
  const lines = String(markdown || "").split(/\r?\n/);
  const head = lines.findIndex((line) => new RegExp(`^>\\s*\\[!${kind}\\][+-]?`, "i").test(line.trim()));
  if (head < 0) return [];
  const rows = [];
  for (let index = head + 1; index < lines.length && /^>/.test(lines[index]); index += 1) {
    const item = /^>\s*[-+*]\s+(.*)$/.exec(lines[index]);
    const link = item && /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/.exec(item[1]);
    if (!link) continue;
    const description = /\s—\s(.+)$/.exec(item[1]);
    rows.push({ label: (link[2] || link[1]).trim(), text: description ? description[1].trim() : "" });
  }
  return rows;
}

function selfTest() {
  const notes = fixtureNotes();
  for (const spec of SPECS) assert.ok(notes[spec.path], `fixture for ${spec.key}`);
  assert.equal(countCatalogRows(notes[PATHS.area], "Areas"), 1);
  assert.equal(countCatalogRows(notes[PATHS.area], "Projects"), 1);
  assert.equal(countCatalogRows(notes[PATHS.project], "Projects"), PROJECT_OPEN_ROWS + PROJECT_CLOSED_ROWS);
  assert.equal(countCatalogRows(notes[PATHS.album], "Records"), 106);
  assert.deepEqual(storedCatalogRows(notes[PATHS.area], "areas"), [{ label: "Home", text: "Household systems." }]);
  for (const kind of ["projects", "notebooks", "albums"]) assert.equal(storedCatalogRows(notes[PATHS.area], kind).length, 1, kind);
  assert.equal(storedCatalogRows(notes[PATHS.project], "projects").length, PROJECT_OPEN_ROWS + PROJECT_CLOSED_ROWS);
  for (const spec of THRESHOLD_CASES) assert.ok(notes[spec.path], `threshold fixture for ${spec.key}`);
  assert.equal(countCatalogRows(notes[THRESHOLD_PATHS.love], "Areas"), 5);
  assert.equal(countCatalogRows(notes[THRESHOLD_PATHS.love], "Notebooks"), 5);
  assert.equal(countCatalogRows(notes[THRESHOLD_PATHS.dev], "Notebooks"), 18);
  assert.equal(countCatalogRows(notes[THRESHOLD_PATHS.developmentAlbum], "Records"), 1);
  assert.equal(countCatalogRows(notes[THRESHOLD_PATHS.thresholdEdit], "Notebooks"), 6);
  assert.doesNotMatch(notes[PATHS.untyped], /^type:/m);
  assert.match(notes[PATHS.root], /Every note's parent chain ends here/);
  assert.match(notes[PATHS.legacyOrg], /parent: "\[\[root\]\]"/);
  assert.match(notes[PATHS.typeNote], /parent: "\[\[root\]\]"/);
  assert.doesNotMatch(notes[PATHS.stray], /^summary:/m);
  assert.match(notes[PATHS.duplicate], /## Projects[\s\S]*## Projects/);
  assert.ok(notes["cabinet-context.canvas"]);
  assert.equal(SPECS.length, 19);
  assert.equal(screenshotNeeds().length, 97 + FAMILY_LADDER_SPECS.length);
  assert.match(notes[PATHS.album], /## Notes\s*\n+\[\[eat#Records\|Jump to Records\]\]/);
  assert.doesNotMatch(notes[PATHS.album].split("## Notes")[0], /\[\[eat#Records/);
  assert.match(notes[PATHS.area], /Project catalog sentinel/);
  assert.equal(new Set(screenshotNeeds()).size, screenshotNeeds().length);
  assert.deepEqual(parseArgs(["-e", "/x/obsidian", "-o", "/tmp/shots", "-r", "/tmp/report.json", "-s"]), {
    executable: "/x/obsidian", out: "/tmp/shots", report: "/tmp/report.json", reloadLoop: 0, selfTest: true, help: false,
  });
  assert.throws(() => parseArgs(["--report"]), /requires/);
  assert.throws(() => parseArgs(["--unknown"]), /Unknown/);
  assert.deepEqual(parseArgs(["--reload-loop"]).reloadLoop, 20);
  assert.deepEqual(parseArgs(["-L", "25"]).reloadLoop, 25);
  assert.deepEqual(SPECS.find((x) => x.key === "area").cabinets, ["areas", "projects", "notebooks", "albums", "prose", "properties"]);
  assert.deepEqual(SPECS.find((x) => x.key === "project").cabinets, ["projects", "notebooks", "properties"]);
  assert.deepEqual(SPECS.find((x) => x.key === "album").cabinets, ["schema", "properties"]);
  return true;
}

module.exports = {
  HELP_TEXT, PATHS, SPECS, THRESHOLD_PATHS, THRESHOLD_CASES, CABINET_DEFAULTS_YAML,
  SCREENSHOT_HOSTS, FAMILY_LADDER_SPECS, BOOK_ACCEPTANCE_DEFINITIONS,
  bookAcceptanceReportRows, bookAcceptanceDetailReports, fixtureNotes, screenshotNeeds, parseArgs,
  countCatalogRows, storedCatalogRows, selfTest,
};
