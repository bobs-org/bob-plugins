#!/usr/bin/env node
// Pure fixture, probe, and assertion helpers for the track UI real-Obsidian e2e.
// Offline self-test imports these so missing fixtures and probe mistakes fail
// without launching Obsidian.
"use strict";

const FIXTURE_TODAY = "2026-11-12";

// The eat status field's rule: the Track Card field crumb and the Tracks
// cabinet field row carry `Status — <rule>` as their tooltip.
const EAT_STATUS_RULE = "Whether we have eaten here yet and whether we would go back.";

// Every evidence suite is implemented. The default `all` runs baseline,
// mounts, ownership, floor, and acceptance in order, each in its own scratch
// vault and owned Obsidian process; reports always name the suites actually run.
const BASELINE_SUITE = "baseline";
const ALL_SUITE = "all";
const ACCEPTANCE_SUITE = "acceptance";
const LOOK_SUITE = "look";
const KNOWN_SUITES = [BASELINE_SUITE, "mounts", "ownership", "floor", ACCEPTANCE_SUITE, LOOK_SUITE];
const IMPLEMENTED_SUITES = [BASELINE_SUITE, "mounts", "ownership", "floor", ACCEPTANCE_SUITE, LOOK_SUITE];

const HELP_TEXT = [
  "Usage: node scripts/obsidian-track-ui-e2e.cjs [OPTIONS]",
  "",
  "Drive Track Card acceptance in an isolated scratch vault through CDP.",
  "Never opens the live vault. Run under xvfb-run -a on Linux.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian executable (default: /snap/obsidian/current/app/obsidian)",
  "  -h, --help              Print this help and exit",
  "  -o, --out DIRECTORY     Screenshot output directory",
  "  -r, --report PATH       Write the structured JSON report to PATH",
  "  -s, --self-test         Run offline self-tests (no Obsidian needed)",
  "  --suite NAME            E2E suite to run: baseline, mounts, ownership, floor, acceptance, look, or all (default: all)",
  "  --theme NAME            Obsidian base theme: light (moonstone) or dark (obsidian) (default: light)",
].join("\n");

// Obsidian appearance.json base themes: moonstone is the light base, obsidian
// is the dark base. Unknown names fall back to light so a typo never runs an
// unthemed matrix entry.
function themeAppearance(theme) {
  const name = String(theme || "light").toLowerCase();
  if (name === "dark" || name === "obsidian") return { cssTheme: "", theme: "obsidian" };
  return { cssTheme: "", theme: "moonstone" };
}

function themeLabel(theme) {
  const appearance = themeAppearance(theme);
  return appearance.theme === "obsidian" ? "dark" : "light";
}

function parseArgs(argv) {
  const args = { executable: null, help: false, out: null, report: null, selfTest: false, suite: ALL_SUITE, theme: "light" };
  const list = Array.isArray(argv) ? argv.slice() : [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    if (token === "-e" || token === "--executable" || token === "--obsidian-bin") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--executable requires a PATH value");
      args.executable = value;
    } else if (token === "-h" || token === "--help") {
      args.help = true;
    } else if (token === "-o" || token === "--out") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--out requires a DIRECTORY value");
      args.out = value;
    } else if (token === "-r" || token === "--report") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--report requires a PATH value");
      args.report = value;
    } else if (token === "-s" || token === "--self-test") {
      args.selfTest = true;
    } else if (token === "--suite") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--suite requires a suite NAME value");
      args.suite = value;
    } else if (token === "--theme") {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error("--theme requires a light|dark NAME value");
      args.theme = themeLabel(value);
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function isImplementedSuite(suite) {
  return IMPLEMENTED_SUITES.includes(suite);
}

// The suites one invocation runs, in order; `all` expands to every suite.
function suitesFor(name) {
  if (name === ALL_SUITE) return IMPLEMENTED_SUITES.slice();
  return isImplementedSuite(name) ? [name] : [];
}

// Resolve the real bob binary: an explicit BOB_BIN override wins when set,
// otherwise fall back to the installed executable. An unset override is not
// a missing dependency. Callers treat "" as genuinely absent (UNRUN); a set
// but non-executable BOB_BIN is a hard failure, not UNRUN.
function resolveBobBin(env) {
  const scope = env || {};
  const override = typeof scope.BOB_BIN === "string" ? scope.BOB_BIN.trim() : "";
  if (override) return override;
  const cliOverride = typeof scope.BOB_CLI_BIN === "string" ? scope.BOB_CLI_BIN.trim() : "";
  if (cliOverride) return cliOverride;
  return "bob";
}

function albumNote({ parent, title, summary, noun, emoji, tracks, fields }) {
  const lines = ["---", 'type: "[[album]]"', `parent: "[[${parent}]]"`, `summary: ${summary}`];
  if (emoji) lines.push(`emoji: ${emoji}`);
  if (tracks) lines.push(`tracks: ${tracks}`);
  lines.push("record:");
  lines.push(`  noun: ${noun}`);
  lines.push(`  plural: ${noun}s`);
  if (fields) {
    lines.push("  fields:");
    for (const [key, body] of Object.entries(fields)) lines.push(`    ${key}: ${body}`);
  }
  lines.push("---", "", `# ${title}`, "");
  return lines.join("\n");
}

function recordNote({ album, title, status, category, extra, body }) {
  const lines = ["---", `parent: "[[${album}]]"`, 'type: "[[restaurant]]"'];
  if (title !== null && title !== undefined) lines.push(`title: ${JSON.stringify(title)}`);
  if (status !== null && status !== undefined) lines.push(`status: ${status}`);
  if (category !== null && category !== undefined) lines.push(`category: ${category}`);
  if (extra) for (const line of extra) lines.push(line);
  lines.push(`created: ${FIXTURE_TODAY}`);
  lines.push("---", "", title ? `# ${title}` : "", "");
  if (body) lines.push(body, "");
  return lines.join("\n");
}

function playRecordNote({ title, turn, mode, difficulty, body }) {
  const lines = ["---", 'parent: "[[play]]"', 'type: "[[game]]"'];
  if (title !== null && title !== undefined) lines.push(`title: ${JSON.stringify(title)}`);
  lines.push(`turn: ${turn}`);
  lines.push(`mode: ${mode}`);
  if (difficulty) lines.push(`difficulty: ${difficulty}`);
  lines.push(`created: ${FIXTURE_TODAY}`);
  lines.push("---", "", title ? `# ${title}` : "", "");
  if (body) lines.push(body, "");
  return lines.join("\n");
}

// A record note for an arbitrary acceptance album: frontmatter carries the
// album link, the noun type, and one line per tracked field value.
function trackRecordNote({ album, type, title, fields, created, body }) {
  const lines = ["---", `parent: "[[${album}]]"`, `type: "[[${type}]]"`];
  if (title !== null && title !== undefined) lines.push(`title: ${JSON.stringify(title)}`);
  if (fields) for (const [key, value] of Object.entries(fields)) lines.push(`${key}: ${value}`);
  lines.push(`created: ${created || FIXTURE_TODAY}`);
  lines.push("---", "", title ? `# ${title}` : "", "");
  if (body) lines.push(body, "");
  return lines.join("\n");
}

// Acceptance albums: the representative track set the acceptance matrix runs
// over. A long walk line, an emoji-less album, a 16-choice field, and an
// 88-record track. Sparse choices double as extra empty-track coverage.
function acceptanceNotes(options = {}) {
  const look = options?.look === true;
  const notes = {
    "saga.md": albumNote({
      parent: "body",
      title: "Sagas of the Turning Seasons",
      summary: "Long walk lines.",
      noun: "tale",
      emoji: "📜",
      tracks: "[phase]",
      fields: {
        phase: "{required: true, values: {turn: Turn of the First Session, session: Session of the Second Clan, clan: Clan of the Third Tribe}}",
      },
    }),
    "subscriptions.md": albumNote({
      parent: "body",
      title: "Subscriptions",
      summary: "An album and labels with no emoji.",
      noun: "subscription",
      tracks: "[cadence]",
      fields: {
        cadence: "{required: true, values: {daily: Daily, weekly: Weekly, monthly: Monthly}}",
      },
    }),
    "palette.md": albumNote({
      parent: "body",
      title: "Palette",
      summary: "Sixteen choices in one field.",
      noun: "color",
      emoji: "🎨",
      tracks: "[hue]",
      fields: {
        hue: "{required: true, values: {vermilion: Vermilion, amber: Amber, gold: Gold, chartreuse: Chartreuse, emerald: Emerald, teal: Teal, cerulean: Cerulean, azure: Azure, indigo: Indigo, violet: Violet, magenta: Magenta, rose: Rose, crimson: Crimson, umber: Umber, slate: Slate, ivory: Ivory}}",
      },
    }),
    "ledger.md": albumNote({
      parent: "body",
      title: "Ledger",
      summary: "Eighty-eight lines.",
      noun: "line",
      emoji: "🧾",
      tracks: "[status]",
      fields: {
        status: look
          ? "{required: true, numbered: true, values: {cleared: Cleared, pending: Pending}}"
          : "{required: true, values: {cleared: Cleared, pending: Pending}}",
      },
    }),
    "nested.md": albumNote({
      parent: "body",
      title: "Nested Chapters",
      summary: "A recursive track outline.",
      noun: "chapter",
      emoji: "📚",
      tracks: "[section]",
      fields: {
        section: look
          ? `{required: true, numbered: true, values: {root: {label: "📚 Root chapter", description: "The spine of the book."}, branch: {label: "📘 Branch chapter", parent: root, description: "A mid-level chapter."}, peer: {label: "📗 Peer chapter", parent: root}, deep: {label: "🧭 Deep section", parent: branch, description: "The nested leaf."}, empty: {label: "🫙 Empty stub", parent: peer}}}`
          : `{required: true, values: {root: {label: "📚 Root chapter", description: "The spine of the book."}, branch: {label: "📘 Branch chapter", parent: root, description: "A mid-level chapter."}, peer: {label: "📗 Peer chapter", parent: root}, deep: {label: "🧭 Deep section", parent: branch, description: "The nested leaf."}, empty: {label: "🫙 Empty stub", parent: peer}}}`,
      },
    }),
  };
  notes["saga/t-one.md"] = trackRecordNote({ album: "saga", type: "tale", title: "First Telling", fields: { phase: "turn" } });
  notes["saga/t-two.md"] = trackRecordNote({ album: "saga", type: "tale", title: "Second Telling", fields: { phase: "session" } });
  notes["saga/t-three.md"] = trackRecordNote({ album: "saga", type: "tale", title: "Third Telling", fields: { phase: "clan" } });
  notes["subscriptions/s-daily.md"] = trackRecordNote({ album: "subscriptions", type: "subscription", title: "Morning Paper", fields: { cadence: "daily" } });
  notes["subscriptions/s-weekly.md"] = trackRecordNote({ album: "subscriptions", type: "subscription", title: "Sunday Review", fields: { cadence: "weekly" } });
  notes["subscriptions/s-monthly.md"] = trackRecordNote({ album: "subscriptions", type: "subscription", title: "Ledger Statement", fields: { cadence: "monthly" } });
  notes["palette/p-vermilion.md"] = trackRecordNote({ album: "palette", type: "color", title: "Vermilion Chip", fields: { hue: "vermilion" } });
  notes["palette/p-azure.md"] = trackRecordNote({ album: "palette", type: "color", title: "Azure Chip", fields: { hue: "azure" } });
  notes["palette/p-ivory.md"] = trackRecordNote({ album: "palette", type: "color", title: "Ivory Chip", fields: { hue: "ivory" } });
  notes["nested/n-root.md"] = trackRecordNote({ album: "nested", type: "chapter", title: "Root record", fields: { section: "root" }, body: "The parent chapter's own record comes first." });
  notes["nested/n-root-two.md"] = trackRecordNote({ album: "nested", type: "chapter", title: "Second root record", fields: { section: "root" } });
  notes["nested/n-branch.md"] = trackRecordNote({ album: "nested", type: "chapter", title: "Branch record", fields: { section: "branch" } });
  notes["nested/n-deep.md"] = trackRecordNote({ album: "nested", type: "chapter", title: "Deep record", fields: { section: "deep" } });
  notes["nested/n-peer.md"] = trackRecordNote({ album: "nested", type: "chapter", title: "Peer record", fields: { section: "peer" } });
  for (let index = 1; index <= 88; index += 1) {
    const stem = `e-${String(index).padStart(2, "0")}`;
    notes[`ledger/${stem}.md`] = trackRecordNote({
      album: "ledger",
      type: "line",
      title: `Line ${String(index).padStart(2, "0")}`,
      fields: { status: index % 2 === 0 ? "cleared" : "pending" },
      created: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
      ...(look && index === 2 ? { body: "## Notes\n- Cleared with care\n- Double-checked" } : {}),
    });
  }
  return notes;
}

function acceptanceNoteNames() {
  return Object.keys(acceptanceNotes());
}

function fixtureNotes(options = {}) {
  const floor = options?.floor === true;
  const acceptance = options?.acceptance === true;
  const look = options?.look === true;
  const featured = "A long, carefully chosen featured value that is rendered as a quote directly beneath this record's generated metadata line for Track Card styling acceptance.";
  const notes = {
    "area.md": '---\nparent: "[[type]]"\n---\n\n# Area\n',
    "type.md": "# Type\n",
    "body.md": '---\ntype: "[[area]]"\nparent: "[[area]]"\n---\n\n# Body\n\n## Albums\n',
    "eat.md": albumNote({
      parent: "body",
      title: "Eat",
      summary: "Places to eat.",
      noun: "restaurant",
      emoji: "🍽️",
      tracks: "[status, category]",
      fields: {
        // `archived` has no records: it exercises the empty-track instruction.
        // The status field itself is described, so the Track Card field
        // crumb and the Tracks cabinet field row paint its rule.
        status: `{required: true, description: ${EAT_STATUS_RULE}, values: {to_try: 🔖 To try, liked: {label: 💚 Liked, description: Places I want to go back to.}, archived: Archived}}`,
        category: "{required: true, values: {ramen: Ramen, pizza: Pizza}}",
        ...(floor ? { review: "{}" } : {}),
      },
    }),
    // Escaped-title record with authored quote content.
    "eat/a-one.md": recordNote({
      album: "eat",
      title: "A One",
      status: "liked",
      category: "ramen",
      ...(floor ? { extra: [`review: ${JSON.stringify(featured)}`] } : {}),
      body: "> [!quote] Recipe note\n> Remember the broth.",
    }),
    "eat/a-two.md": recordNote({ album: "eat", title: floor ? "A One" : "A [bracket] title", status: "liked", category: "ramen" }),
    // Untitled record: stem fallback must survive.
    "eat/a-three.md": recordNote({ album: "eat", title: undefined, status: "liked", category: "pizza" }),
    // A record with several notes, one carrying a wikilink to another
    // record; a record whose only notes are #hide; a record with a Draft
    // body heading. The track Outline shows the first as an N-notes
    // measure and none of their internals as rows.
    ...(floor ? {
      "eat/a-notes.md": recordNote({
        album: "eat", title: "Notes Record", status: "liked", category: "ramen",
        body: "## Notes\n- First note\n- Second note with a [[eat/a-one|A One]] link\n  - a nested detail",
      }),
      "eat/a-hidden.md": recordNote({
        album: "eat", title: "Hidden Notes", status: "liked", category: "ramen",
        body: "## Notes\n- a hidden note #hide",
      }),
      "eat/a-draft.md": recordNote({
        album: "eat", title: "Draft Record", status: "liked", category: "ramen",
        body: "## Draft\nA draft in progress.",
      }),
    } : {}),
    "eat/b-one.md": recordNote({ album: "eat", title: "B One", status: "to_try", category: "pizza" }),
    // Multi-field zettel album carrying the `turn` choice plus the
    // single-value `mode` field (hub-only walk line).
    "play.md": albumNote({
      parent: "body",
      title: "Play",
      summary: "Quick games.",
      noun: "game",
      tracks: floor ? "[turn, mode, difficulty]" : "[turn, mode]",
      fields: {
        turn: "{required: true, values: {first: First, second: Second}}",
        mode: "{required: true, values: {solo: Solo}}",
        ...(floor ? { difficulty: "{required: true, values: {easy: Easy, hard: Hard}}" } : {}),
      },
    }),
    "play/g-one.md": playRecordNote({ title: "G One", turn: "first", mode: "solo", ...(floor ? { difficulty: "easy" } : {}) }),
    "play/g-two.md": playRecordNote({ title: "G Two", turn: "second", mode: "solo", ...(floor ? { difficulty: "hard" } : {}) }),
    ...((acceptance || look) ? acceptanceNotes({ look }) : {}),
  };
  if (floor) {
    notes["quiet.md"] = albumNote({
      parent: "body", title: "Quiet", summary: "One field for the compact rail check.",
      noun: "mood", emoji: "🎧", tracks: "[mood]",
      fields: { mood: '{label: "Long multi-word field label", required: true, values: {calm: Calm}}' },
    });
    notes["quiet/q-one.md"] = [
      "---", 'parent: "[[quiet]]"', 'type: "[[mood]]"', "mood: calm", `created: ${FIXTURE_TODAY}`,
      "---", "", "# Quiet One", "",
    ].join("\n");
  }
  return notes;
}

function requiredNoteNames(options = {}) {
  const names = ["area.md", "type.md", "body.md", "eat.md", "eat/a-one.md", "eat/a-two.md", "eat/a-three.md", "eat/b-one.md", "play.md", "play/g-one.md", "play/g-two.md"];
  if (options?.floor === true) names.push("quiet.md", "quiet/q-one.md");
  if (options?.acceptance === true || options?.look === true) names.push(...acceptanceNoteNames());
  return names;
}

// Turn a freshly generated leaf page into an opt-in numbering fixture while
// preserving bob's generated metadata lines and writer trailer. Only H2
// headings followed by the generated `↗` record meta line are numbered.
function numberedLeafTrackFixture(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const opener = lines.indexOf("---");
  const closer = lines.indexOf("---", opener + 1);
  if (opener !== 0 || closer < 1) throw new Error("numbered track fixture needs frontmatter");
  if (!lines.slice(opener + 1, closer).some((line) => /^section_numbers:\s*true\s*$/.test(line))) {
    lines.splice(closer, 0, "section_numbers: true");
  }
  let number = 0;
  for (let index = closer + 1; index < lines.length; index += 1) {
    const heading = /^## (.+)$/.exec(lines[index]);
    const meta = lines[index + 2] || "";
    if (!heading || !/^\[\[[^\]]+\|↗\s/.test(meta)) continue;
    number += 1;
    lines[index] = `## ${number}. ${heading[1]}`;
  }
  if (!number) throw new Error("numbered track fixture has no generated record headings");
  return { source: lines.join("\n"), count: number };
}

// Number a generated chapter page for the Track Card visual fixture. Its
// heading membership is read from bob's metadata lines, and sibling records
// and sections share one counter at each level as they do in the renderer.
function numberedChapterTrackFixture(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const opener = lines.indexOf("---");
  const closer = lines.indexOf("---", opener + 1);
  if (opener !== 0 || closer < 1) throw new Error("numbered chapter fixture needs frontmatter");
  if (!lines.slice(opener + 1, closer).some((line) => /^section_numbers:\s*true\s*$/.test(line))) {
    lines.splice(closer, 0, "section_numbers: true");
  }
  const headings = [];
  for (let index = closer + 1; index < lines.length; index += 1) {
    const match = /^(#{2,6})\s+(.+)$/.exec(lines[index]);
    if (!match) continue;
    const meta = lines[index + 2] || "";
    const link = /^\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/.exec(meta);
    const target = link ? link[1] : "";
    const alias = link ? String(link[2] || "").trim() : "";
    const kind = /\/tracks\//i.test(target) ? "section" : /^↗(?:\s|$)/u.test(alias) ? "record" : "body";
    headings.push({ index, level: match[1].length, title: match[2], kind });
  }
  const counters = [];
  let count = 0;
  for (const heading of headings) {
    if (heading.kind !== "section" && heading.kind !== "record") continue;
    const depth = heading.level - 1;
    counters[depth] = (counters[depth] || 0) + 1;
    for (let deeper = depth + 1; deeper < counters.length; deeper += 1) counters[deeper] = 0;
    const parts = [];
    for (let level = 1; level <= depth; level += 1) parts.push(counters[level] || 1);
    const token = `${parts.join(".")}${depth === 1 ? "." : ""}`;
    const marks = /^(#{2,6}\s+)/.exec(lines[heading.index]);
    lines[heading.index] = `${marks[1]}${token} ${heading.title}`;
    count += 1;
  }
  const sectionCount = headings.filter((heading) => heading.kind === "section").length;
  const recordCount = headings.filter((heading) => heading.kind === "record").length;
  if (!count || !sectionCount || !recordCount) throw new Error("numbered chapter fixture needs section and record headings");
  return { source: lines.join("\n"), count, sectionCount, recordCount };
}

// Count already-numbered section and record headings in real `bob albums sync`
// bytes. The look suite stays on the writer's own pages, so this replaces the
// hand-numbering fixtures: it proves the synced pages carry `section_numbers`
// numbering without rewriting them.
function countSyncedNumberedHeadings(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const token = /^(\d{1,3}\.|\d{1,3}(?:\.\d{1,3})+\.?)(?:[ \t]+|$)/;
  let count = 0;
  let sections = 0;
  let records = 0;
  let headings = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(#{2,6})\s+(.+)$/.exec(lines[index]);
    if (!match) continue;
    headings += 1;
    if (!token.test(match[2])) continue;
    const meta = lines[index + 2] || "";
    const first = /\[\[([^\]]+)\]\]/.exec(meta);
    if (!first) continue;
    const inside = String(first[1] || "");
    const pipe = inside.indexOf("|");
    const target = pipe < 0 ? inside.trim() : inside.slice(0, pipe).trim();
    const alias = pipe < 0 ? "" : inside.slice(pipe + 1).trim();
    if (/\/tracks\//i.test(target)) {
      count += 1;
      sections += 1;
    } else if (/^↗(?:\s|$)/u.test(alias)) {
      count += 1;
      records += 1;
    }
  }
  return { count, sections, records, headings };
}

function assertHasCallout(content, callout) {
  const text = String(content || "");
  if (!new RegExp(`> \\[!${callout}\\]`).test(text)) return { ok: false, reason: `missing [${callout}] callout` };
  return { ok: true };
}

// Accept both stored header shapes: the tally sharing the title line with
// `Every`, and the tally on its own callout line with `Every` continuing on
// the next quote line. Never require `Every` on the title line itself.
function assertTrackHead(content) {
  const text = String(content || "");
  if (!/> \[!track\]/.test(text)) return { ok: false, reason: "missing [!track] callout" };
  const lines = text.split("\n");
  const headIndex = lines.findIndex((line) => /> \[!track\]/.test(line));
  if (headIndex < 0) return { ok: false, reason: "missing [!track] callout" };
  const window = lines.slice(headIndex, headIndex + 5).join("\n");
  if (!/Every/i.test(window)) return { ok: false, reason: "[!track] head never says Every" };
  if (!/Generated by `bob albums sync`/.test(window)) return { ok: false, reason: "[!track] head misses the generated trailer sentence" };
  return { ok: true };
}

function assertListShape(report) {
  if (!report || !Array.isArray(report.albums)) return { ok: false, reason: "report has no albums array" };
  const caps = Array.isArray(report.capabilities) ? report.capabilities : [];
  if (!caps.includes("album_tracks_v1")) return { ok: false, reason: "report misses album_tracks_v1 capability" };
  const eat = report.albums.find((entry) => entry && entry.stem === "eat");
  if (!eat) return { ok: false, reason: "eat missing from report" };
  if (!eat.tracks || !Array.isArray(eat.tracks.items) || eat.tracks.items.length < 3) {
    return { ok: false, reason: "eat tracks missing or too few" };
  }
  return { ok: true };
}

// The writer's machine trailer. Variants must preserve it so later edit
// classification can tell header/body edits apart from regeneration.
function hasTrackTrailer(content) {
  return /<!-- bob:track v1 [^>]+ -->/.test(String(content || ""));
}

// Derive variants only after generation: callers pass the synced bytes. The
// header edit adds an authored fourth quote line, which no stored header
// grammar admits, so the plugin must leave the walk line and callout visible.
function editedHeaderVariant(trackBody) {
  const text = String(trackBody || "");
  const lines = text.split("\n");
  const head = lines.findIndex((line) => /^> \[!track\]/.test(line));
  if (head < 0) return `${text.trimEnd()}\n\nAuthored header edit.\n`;
  lines.splice(head + 1, 0, "> An authored aside inside the generated header.");
  return lines.join("\n");
}

function editedBodyVariant(trackBody) {
  const text = String(trackBody || "");
  const trailer = "<!-- bob:track v1";
  const at = text.indexOf(trailer);
  if (at < 0) return `${text.trimEnd()}\n\nEdited body note.\n`;
  return `${text.slice(0, at).trimEnd()}\n\nEdited body note.\n\n${text.slice(at)}`;
}

// The two stored [!track] header shapes: `inline` keeps `Every … in
// [[album|Label]]` on the tally line with `whose …` continuing below; `split`
// gives the tally its own line and the whole membership sentence the next.
function trackHeaderShapeOf(trackBody) {
  const lines = String(trackBody || "").split("\n").map((line) => line.replace(/\r$/, ""));
  const head = lines.findIndex((line) => /^> \[!track\] /.test(line));
  if (head < 0) return null;
  const next = lines[head + 1] || "";
  if (/ Every .+ in \[\[[^\]]+\]\]$/.test(lines[head]) && /^> whose /.test(next)) return "inline";
  let membership = next;
  if (/^>\s*$/.test(next)) membership = lines[head + 2] || "";
  if (/^> Every .+ in \[\[[^\]]+\]\] whose /.test(membership)) return "split";
  return null;
}

// Rewrite synced bytes into the other stored header shape, keeping every
// other byte (and the writer trailer) intact. Returns null when the head is
// not one of the two generated shapes.
function convertTrackHeaderShape(trackBody, toShape) {
  const text = String(trackBody || "");
  const from = trackHeaderShapeOf(text);
  if (!from || (toShape !== "inline" && toShape !== "split")) return null;
  if (from === toShape) return text;
  const lines = text.split("\n");
  const head = lines.findIndex((line) => /^> \[!track\] /.test(line));
  if (toShape === "split") {
    const match = /^(> \[!track\] .*?) (Every .+ in \[\[[^\]]+\]\])$/.exec(lines[head]);
    if (!match) return null;
    lines.splice(head, 2, match[1], `> ${match[2]} ${lines[head + 1].replace(/^> /, "")}`);
  } else {
    let membershipIndex = head + 1;
    if (/^>\s*$/.test(lines[head + 1] || "")) membershipIndex = head + 2;
    const match = /^> (Every .+? in \[\[[^\]]+\]\]) (whose .*)$/.exec(lines[membershipIndex]);
    if (!match) return null;
    let headLine = String(lines[head] || "");
    if (headLine.endsWith("_")) {
      const marker = " _";
      const at = headLine.lastIndexOf(marker);
      if (at > 0) headLine = headLine.slice(0, at);
    }
    lines.splice(head, membershipIndex - head + 1, `${headLine} ${match[1]}`, `> ${match[2]}`);
  }
  return lines.join("\n");
}

function otherTrackHeaderShape(shape) {
  if (shape === "inline") return "split";
  if (shape === "split") return "inline";
  return null;
}

// A plain note embedding a generated track: the embed is a denied context,
// so its walk line and callout must render as stored Markdown.
function embedHostNote(trackLink) {
  return `# Embed host\n\nA generated track embedded in another note:\n\n![[${trackLink}]]\n`;
}

// Ownership probe for the active mode only. "Shown" means connected, no
// display:none on the node or any ancestor, not visibility-hidden, not fully
// transparent, and non-empty geometry. `strays` lists visible text outside the
// Track Card that sits above the first record H2: an owned header leaves none.
function trackOwnershipProbe() {
  return `(() => {
    const view = window.app?.workspace?.activeLeaf?.view;
    const container = view?.containerEl || document;
    const mode = typeof view?.getMode === "function" ? view.getMode() : "";
    const state = view?.getState?.() || {};
    const reading = mode === "preview";
    const root = (reading ? container.querySelector(".markdown-reading-view") : container.querySelector(".markdown-source-view")) || container;
    const sizer = reading ? root.querySelector(".markdown-preview-sizer") : root.querySelector(".cm-sizer");
    const why = (node) => {
      if (!node) return "missing";
      if (!node.isConnected) return "detached";
      if (getComputedStyle(node).visibility !== "visible") return "visibility";
      for (let at = node; at && at !== document.documentElement; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.display === "none") return at === node ? "display:none" : "ancestor display:none (" + String(at.className || at.tagName).slice(0, 60) + ")";
        if (Number(style.opacity) === 0) return "opacity:0";
      }
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return "zero geometry";
      return "";
    };
    const shown = (node) => why(node) === "";
    const inCard = (node) => !!node?.closest?.(".bob-track-card");
    const inEmbed = (node) => !!node?.closest?.(".markdown-embed, .internal-embed");
    const cards = Array.from(root.querySelectorAll(".bob-track-card")).filter((node) => !inEmbed(node) && shown(node));
    const card = cards[0] || null;
    const h2s = reading
      ? Array.from(sizer?.querySelectorAll("h2") || []).filter((node) => !inCard(node) && !inEmbed(node))
      : Array.from(root.querySelectorAll(".cm-content .cm-line.HyperMD-header-2"));
    const firstH2 = h2s.find(shown) || null;
    const h2Top = firstH2 ? firstH2.getBoundingClientRect().top : Infinity;
    const strays = [];
    if (sizer) {
      const walker = document.createTreeWalker(sizer, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const value = (text.nodeValue || "").trim();
        const parent = text.parentElement;
        if (!value || !parent || inCard(parent) || inEmbed(parent) || !shown(parent)) continue;
        // A heading's own glyph ink can sit a pixel or two above its element
        // box under a tight line-height. That text is the first record, not
        // text above it, so it is never a stray.
        if (firstH2 && firstH2.contains(text)) continue;
        // The writer trailer is not header chrome; an empty track ends on it.
        const line = parent.closest(".cm-line");
        if (line && /^<!-- bob:track v\\d+ sha256:[0-9a-f]+ -->$/.test(String(line.textContent || "").trim())) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        const rect = range.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.top >= h2Top - 1) continue;
        strays.push(value.slice(0, 80));
      }
    }
    const strayText = strays.join(" ");
    const callout = Array.from(root.querySelectorAll('.callout[data-callout="track"]')).find((node) => !inCard(node) && !inEmbed(node)) || null;
    const properties = Array.from(root.querySelectorAll(".metadata-container")).find((node) => !inCard(node) && !inEmbed(node)) || null;
    const title = Array.from(root.querySelectorAll(".inline-title")).find((node) => !inEmbed(node)) || null;
    const absorbed = Array.from(root.querySelectorAll(".bob-cabinet-absorbed")).filter((node) => !inEmbed(node));
    const scope = reading ? root.querySelector(".markdown-preview-view") : root.querySelector(".cm-editor");
    let doc = "";
    try { doc = view?.editor?.getValue?.() || ""; } catch (_) {}
    const cardRect = card ? card.getBoundingClientRect() : null;
    return {
      path: view?.file?.path || null,
      mode,
      sourceMode: state.source === true,
      cardCount: cards.length,
      cardAboveFirstH2: !!cardRect && (firstH2 ? cardRect.bottom <= h2Top + 1 : true),
      firstH2: firstH2 ? String(firstH2.textContent || "").trim().slice(0, 60) : null,
      strays: strays.slice(0, 16),
      walkVisible: /↑\\s/.test(strayText),
      calloutVisible: shown(callout) || /Generated by|\\[!track\\]|Every [^ ]+ in /.test(strayText),
      calloutWhy: why(callout),
      propertiesVisible: shown(properties),
      propertiesWhy: why(properties),
      inlineTitleVisible: shown(title),
      inlineTitleWhy: why(title),
      absorbedCount: absorbed.length,
      absorbedTags: absorbed.map((node) => node.tagName.toLowerCase() + (node.getAttribute("data-callout") ? "[" + node.getAttribute("data-callout") + "]" : "") + (node.querySelector?.('.callout[data-callout="track"]') ? "[callout]" : "")),
      frontmatterOwned: !!scope?.classList?.contains("bob-property-card-owns-frontmatter"),
      noCreatedDate: /no created date/i.test(card?.textContent || ""),
      docHasWalk: /\\[\\[[^\\]|]+\\|↑ /.test(doc),
      docHasCallout: /^> \\[!track\\]/m.test(doc),
    };
  })()`;
}

// An owned header: one visible card above the first record H2, and none of
// native Properties, the inline title, the walk line, or the [!track] callout
// visible above it. Reading additionally tags exactly the walk block and callout.
function assertOwnedHeaderProbe(result) {
  if (!result) return { ok: false, reason: "no probe result" };
  if (result.cardCount !== 1) return { ok: false, reason: `expected one visible Track Card, found ${result.cardCount}` };
  if (!result.cardAboveFirstH2) return { ok: false, reason: "the Track Card is not above the first record H2" };
  if (result.propertiesVisible) return { ok: false, reason: "native Properties are visible" };
  if (result.inlineTitleVisible) return { ok: false, reason: "the inline title is visible" };
  if (result.walkVisible) return { ok: false, reason: "the stored walk line is visible" };
  if (result.calloutVisible) return { ok: false, reason: "the [!track] callout is visible" };
  if (Array.isArray(result.strays) && result.strays.length) return { ok: false, reason: `visible text above the first record: ${result.strays.join(" | ").slice(0, 160)}` };
  if (result.noCreatedDate) return { ok: false, reason: "the card shows a false no created date stamp" };
  if (result.mode === "preview" && result.absorbedCount !== 2) return { ok: false, reason: `Reading tagged ${result.absorbedCount} nodes, expected the walk block and callout` };
  if (result.mode !== "preview" && (!result.docHasWalk || !result.docHasCallout)) return { ok: false, reason: "Live Preview document lost the stored header bytes" };
  return { ok: true };
}

// Fail-open header: the stored walk line and callout render as Markdown and
// nothing is tagged absorbed.
function assertVisibleHeaderProbe(result) {
  if (!result) return { ok: false, reason: "no probe result" };
  if (!result.walkVisible) return { ok: false, reason: "the stored walk line is hidden" };
  if (!result.calloutVisible) return { ok: false, reason: "the [!track] callout is hidden" };
  if (result.absorbedCount !== 0) return { ok: false, reason: `${result.absorbedCount} nodes stay tagged absorbed` };
  return { ok: true };
}

function trackUiProbe() {
  return [
    "(() => {",
    '  const view = window.app?.workspace?.activeLeaf?.view;',
    // A MarkdownView keeps both mode containers in its DOM; the inactive one
    // is hidden but still carries rendered callouts, Properties, and owner
    // classes. Probe only the active mode so Reading never reads the editor.
    '  const container = view?.containerEl || document;',
    '  const mode = typeof view?.getMode === "function" ? view.getMode() : "";',
    '  const root = (mode === "preview" ? container.querySelector(".markdown-reading-view") : container.querySelector(".markdown-source-view")) || container;',
    '  const visible = (node) => { if (!node) return false; const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0; };',
    '  const cards = Array.from(root.querySelectorAll(".bob-track-card")).filter(visible);',
    '  const card = cards[0] || null;',
    '  const viewState = (typeof view?.getState === "function" ? view.getState() : {}) || {};',
    '  const trackCallout = root.querySelector(\'.callout[data-callout="track"]\');',
    '  const absorbed = !visible(trackCallout);',
    '  const rail = root.querySelector(".bob-property-card-rail");',
    '  const railText = rail ? rail.textContent || "" : "";',
    '  const h2s = card ? card.querySelectorAll(".el-h2, h2").length : 0;',
    '  const tile = card?.querySelector(".bob-property-card-tile") || null;',
    '  const kicker = card?.querySelector(".bob-property-card-kicker") || null;',
    '  const kickerField = card?.querySelector(".bob-property-card-kicker-part") || null;',
    '  const cardTitle = card?.querySelector(".bob-property-card-title") || null;',
    '  const dek = card?.querySelector(".bob-track-card-dek") || null;',
    '  const empty = dek?.querySelector(".bob-track-card-empty") || null;',
    '  const provenance = dek?.querySelector(".bob-track-card-provenance") || null;',
    '  const pill = card?.querySelector(".bob-property-card-pill") || null;',
    '  const captureBtn = card?.querySelector(".bob-track-card-capture") || null;',
    '  const schemaBtn = card?.querySelector(".bob-track-card-schema") || null;',
    '  const headButtons = [captureBtn, schemaBtn].filter(Boolean).map((node) => (node.textContent || "").trim());',
    '  const hasRecordAction = Array.from(card?.querySelectorAll(".bob-property-card-actions button") || []).some((node) => /Record/.test(node.textContent || ""));',
    '  const provenanceButton = provenance?.querySelector("button") || null;',
    '  const cabinets = Array.from(card?.querySelectorAll(".bob-cabinet-panel") || []).map((node) => String(node.getAttribute("class") || ""));',
    '  const hue = card?.getAttribute("data-root-hue") || "";',
    '  const quote = root.querySelector(".bob-track-card-surface .callout[data-callout=\\"quote\\"]");',
    '  const quoteBar = quote ? getComputedStyle(quote).borderInlineStartWidth || "" : "";',
    '  const quoteTitle = quote?.querySelector(".callout-title") || null;',
    '  const title = root.querySelector(".inline-title");',
    '  const nativeProperties = root.querySelector(".metadata-container");',
    '  const scope = mode === "preview" ? root.querySelector(".markdown-preview-view") : root.querySelector(".cm-editor");',
    '  const sourceText = (mode === "preview" ? root.querySelector(".markdown-preview-view") : root.querySelector(".cm-content"))?.innerText || "";',
    '  const cabinetStacks = card?.querySelectorAll(".bob-property-card-cabinets").length || 0;',
    "  return { mode, sourceMode: viewState.source === true, card: !!card, cardCount: cards.length, cabinetStacks, absorbed, trackCalloutVisible: visible(trackCallout), railText, h2s, hue, quoteBar, quoteTitle: quoteTitle?.textContent?.trim() || \"\", quoteTitleVisible: visible(quoteTitle), inlineTitleVisible: visible(title), nativePropertiesVisible: visible(nativeProperties), frontmatterOwned: !!scope?.classList?.contains(\"bob-property-card-owns-frontmatter\"), noCreatedDate: /no created date/i.test(card?.textContent || \"\"), sourceText,",
    "  tileForm: tile?.getAttribute(\"data-tile-form\") || \"\", tabStop: tile?.getAttribute(\"data-tab-stop\") || \"\", kickerText: (kicker?.textContent || \"\").trim(), kickerFieldTip: kickerField?.getAttribute(\"title\") || \"\", cardTitleText: (cardTitle?.textContent || \"\").trim(), dekText: (dek?.textContent || \"\").trim(),",
    "  provenanceKind: provenance?.getAttribute(\"data-provenance\") || \"\", provenanceText: (provenance?.textContent || \"\").trim(), provenanceButton: (provenanceButton?.textContent || \"\").trim(),",
    "  pillText: (pill?.textContent || \"\").trim(), actionLabels: headButtons, hasRecordAction, emptyText: (empty?.textContent || \"\").trim(), cabinets };",
    "})()",
  ].join("\n");
}

function assertTrackProbe(result) {
  if (!result || result.card !== true) return { ok: false, reason: "Track Card did not mount" };
  if (result.absorbed !== true) return { ok: false, reason: "[!track] was not absorbed" };
  if (!/\d+ of \d+/.test(String(result.railText || ""))) return { ok: false, reason: "rail does not read k of n" };
  const labels = Array.isArray(result.actionLabels) ? result.actionLabels : [];
  if (!labels.some((label) => /^＋ /.test(label))) return { ok: false, reason: "capture action is missing" };
  if (!labels.includes("⊞ Schema")) return { ok: false, reason: "Schema action is missing" };
  if (result.hasRecordAction === true) return { ok: false, reason: "the header Record action was not removed" };
  return { ok: true };
}

function matchText(actual, wanted) {
  if (wanted == null) return true;
  const text = String(actual || "");
  return wanted instanceof RegExp ? wanted.test(text) : text.includes(String(wanted));
}

// Header assertions for one mounted card: the divider tile with a quantized
// tab stop, the dek text or teaching strip, the one provenance message, the
// two header actions without the old Record action, the field crumb tooltip,
// and the Outline cabinet presence. `expected` fields: { tileForm, tabStop,
// kickerFieldTip, dek, provenanceKind, provenanceText, provenanceButton,
// actions, pillText, empty, noRecordAction, noOutlineCabinet }. Unset fields
// are not checked.
function assertTrackHeadProbe(result, expected = {}) {
  if (!result || result.card !== true) return { ok: false, reason: "Track Card did not mount" };
  if (expected.tileForm != null && result.tileForm !== expected.tileForm) {
    return { ok: false, reason: `tile form is ${result.tileForm || "(none)"}, expected ${expected.tileForm}` };
  }
  if (expected.tabStop != null && result.tabStop !== String(expected.tabStop)) {
    return { ok: false, reason: `tab stop is ${result.tabStop || "(none)"}, expected ${expected.tabStop}` };
  }
  if (!matchText(result.kickerFieldTip, expected.kickerFieldTip)) {
    return { ok: false, reason: `field crumb tooltip reads ${JSON.stringify(String(result.kickerFieldTip || "").slice(0, 120))}` };
  }
  if (!matchText(result.dekText, expected.dek)) {
    return { ok: false, reason: `dek reads ${JSON.stringify(String(result.dekText || "").slice(0, 120))}` };
  }
  if (expected.provenanceKind != null && result.provenanceKind !== expected.provenanceKind) {
    return { ok: false, reason: `provenance is ${result.provenanceKind || "(none)"}, expected ${expected.provenanceKind}` };
  }
  if (!matchText(result.provenanceText, expected.provenanceText)) {
    return { ok: false, reason: `provenance reads ${JSON.stringify(String(result.provenanceText || "").slice(0, 120))}` };
  }
  if (expected.provenanceButton != null && result.provenanceButton !== expected.provenanceButton) {
    return { ok: false, reason: `provenance button is ${result.provenanceButton || "(none)"}, expected ${expected.provenanceButton}` };
  }
  if (Array.isArray(expected.actions)) {
    const labels = Array.isArray(result.actionLabels) ? result.actionLabels : [];
    for (const wanted of expected.actions) {
      if (!labels.some((label) => label === wanted || (wanted instanceof RegExp && wanted.test(label)))) {
        return { ok: false, reason: `header action missing: ${String(wanted)} (have ${labels.join(" | ")})` };
      }
    }
  }
  if (!matchText(result.pillText, expected.pillText)) {
    return { ok: false, reason: `title pill reads ${JSON.stringify(String(result.pillText || "").slice(0, 80))}` };
  }
  if (expected.empty != null) {
    if (!matchText(result.emptyText, expected.empty)) {
      return { ok: false, reason: `empty strip reads ${JSON.stringify(String(result.emptyText || "").slice(0, 120))}` };
    }
  } else if (expected.noEmpty === true && String(result.emptyText || "")) {
    return { ok: false, reason: `expected no teaching strip, found ${JSON.stringify(String(result.emptyText).slice(0, 80))}` };
  }
  if (expected.noRecordAction === true && result.hasRecordAction === true) {
    return { ok: false, reason: "the header Record action was not removed" };
  }
  if (expected.noOutlineCabinet === true) {
    const cabinets = Array.isArray(result.cabinets) ? result.cabinets : [];
    const outline = cabinets.filter((classes) => classes.includes("bob-cabinet-panel-outline"));
    if (outline.length) return { ok: false, reason: "an empty track keeps an Outline cabinet" };
  }
  return { ok: true };
}

// `quoteTitle` names the authored quote title the page's records carry (the
// liked track's "Recipe note"); pages without authored quotes pass null.
function assertTrackMountProbe(result, options = {}) {
  const quoteTitle = Object.prototype.hasOwnProperty.call(options, "quoteTitle") ? options.quoteTitle : "Recipe note";
  if (!result || result.card !== true) return { ok: false, reason: "Track Card did not mount" };
  if (result.cardCount !== 1) return { ok: false, reason: `expected one Track Card, found ${result.cardCount}` };
  if (result.cabinetStacks !== 1) return { ok: false, reason: `expected one cabinet stack, found ${result.cabinetStacks}` };
  if (result.noCreatedDate) return { ok: false, reason: "Track Card shows a false no created date stamp" };
  if (quoteTitle != null && (result.quoteTitle !== quoteTitle || result.quoteTitleVisible !== true)) {
    return { ok: false, reason: "authored quote title is missing or hidden" };
  }
  return { ok: true };
}

module.exports = {
  HELP_TEXT,
  BASELINE_SUITE,
  ALL_SUITE,
  ACCEPTANCE_SUITE,
  LOOK_SUITE,
  KNOWN_SUITES,
  IMPLEMENTED_SUITES,
  parseArgs,
  isImplementedSuite,
  suitesFor,
  resolveBobBin,
  themeAppearance,
  themeLabel,
  albumNote,
  recordNote,
  playRecordNote,
  trackRecordNote,
  acceptanceNotes,
  acceptanceNoteNames,
  fixtureNotes,
  requiredNoteNames,
  numberedLeafTrackFixture,
  numberedChapterTrackFixture,
  countSyncedNumberedHeadings,
  assertHasCallout,
  assertTrackHead,
  assertListShape,
  hasTrackTrailer,
  editedHeaderVariant,
  editedBodyVariant,
  trackHeaderShapeOf,
  convertTrackHeaderShape,
  otherTrackHeaderShape,
  embedHostNote,
  trackOwnershipProbe,
  assertOwnedHeaderProbe,
  assertVisibleHeaderProbe,
  trackUiProbe,
  assertTrackProbe,
  assertTrackHeadProbe,
  assertTrackMountProbe,
  FIXTURE_TODAY,
  EAT_STATUS_RULE,
};
