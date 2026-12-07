#!/usr/bin/env node
// Offline schema-writer acceptance for the editable album Schema Card.
// Exercises the real `bob albums update` writer against an isolated
// Git-backed scratch vault: preview/apply/Undo, stale-save refusal,
// source validation and repair, typed semantics, no-op/refusal byte
// stability, double-apply, and post-sync failure with vault-only retry.
// Never launches Obsidian and never opens the live vault.
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const album = require("./obsidian-album-ui-e2e-lib.cjs");

function fail(message) {
  throw new Error(message);
}

function awaitSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadLedgerHelpers() {
  const Module = require("node:module");
  const originalLoad = Module._load;
  Module._load = function loadWithObsidianStubs(request, parent, isMain) {
    if (request === "obsidian") {
      return {
        MarkdownView: class {},
        Notice: class {},
        Platform: { isDesktopApp: true },
        Plugin: class {},
        normalizePath: (value) => value,
        parseYaml: () => ({}),
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (value) => value } };
    }
    if (request === "@codemirror/view") {
      return {
        EditorView: { updateListener: { of: (listener) => ({ listener }) } },
        keymap: { of: (value) => value },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
    return LedgerToolsPlugin.helpers;
  } finally {
    Module._load = originalLoad;
  }
}

function writeNote(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function findWorkspaceManifest() {
  let dir = path.resolve(__dirname, "..");
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, "Cargo.toml");
    try {
      const content = fs.readFileSync(candidate, "utf8");
      if (/name\s*=\s*"bob(-cli|-obsidian)?"/.test(content) || /\[workspace\]/.test(content)) return candidate;
    } catch {
      // Keep walking up.
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function findRealBob() {
  const candidates = [];
  if (process.env.BOB_BIN) candidates.push(process.env.BOB_BIN);
  if (process.env.BOB_CLI_BIN) candidates.push(process.env.BOB_CLI_BIN);
  const manifest = findWorkspaceManifest();
  if (manifest) {
    try {
      const meta = spawnSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--manifest-path", manifest], {
        encoding: "utf8",
        timeout: 20_000,
      });
      if (meta.status === 0 && meta.stdout) {
        const parsed = JSON.parse(meta.stdout);
        if (parsed && parsed.target_directory) {
          candidates.push(path.join(parsed.target_directory, "debug", "bob"));
          candidates.push(path.join(parsed.target_directory, "release", "bob"));
        }
      }
    } catch {
      // Fall back to installed bob.
    }
  }
  if (process.env.CARGO_TARGET_DIR) {
    candidates.push(path.join(process.env.CARGO_TARGET_DIR, "debug", "bob"));
  }
  candidates.push(
    path.join(os.homedir(), ".cargo", "bin", "bob"),
    path.join(os.homedir(), ".local", "bin", "bob"),
    "bob",
  );
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (candidate === "bob") {
        const which = spawnSync("which", ["bob"], { encoding: "utf8", timeout: 5_000 });
        if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
        continue;
      }
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Keep looking.
    }
  }
  return "";
}

function bobEnv(vaultDir) {
  const env = { ...process.env };
  env.BOB_DIR = vaultDir;
  env.BOB_NOW = "2026-11-12 12:00:00";
  env.BOB_CONFIG_FILE = "/definitely/missing/bob-cli-test-config.yml";
  env.NO_COLOR = "1";
  return env;
}

function runBob(bobBin, vaultDir, args, stdin) {
  return spawnSync(bobBin, args, {
    encoding: "utf8",
    env: bobEnv(vaultDir),
    timeout: 60_000,
    maxBuffer: 32 * 1024 * 1024,
    input: stdin,
  });
}

function runBobSync(bobBin, vaultDir) {
  return runBob(bobBin, vaultDir, ["albums", "sync", "-f", "json"]);
}

function assertSyncReport(result, label) {
  let parsed = null;
  try {
    parsed = JSON.parse(String(result.stdout || ""));
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.command !== "sync") {
    fail(
      `${label}: status=${result.status} stderr=${String(result.stderr || "").slice(0, 300)} stdout=${String(result.stdout || "").slice(0, 300)}`,
    );
  }
  return parsed;
}

function runJson(bobBin, vaultDir, args, stdin) {
  const result = runBob(bobBin, vaultDir, args, stdin);
  let parsed = null;
  try {
    parsed = JSON.parse(String(result.stdout || ""));
  } catch (error) {
    fail(`bob ${args.slice(0, 2).join(" ")} did not emit JSON: status=${result.status} stderr=${String(result.stderr || "").slice(0, 300)}`);
  }
  return { result, parsed };
}

function ensureGitWorktree(vaultDir) {
  if (fs.existsSync(path.join(vaultDir, ".git"))) return;
  const run = (args, cwd) => spawnSync("git", args, { cwd: cwd || vaultDir, encoding: "utf8", timeout: 20_000 });
  const origin = `${vaultDir}.origin.git`;
  if (!fs.existsSync(origin)) {
    spawnSync("git", ["init", "-q", "--bare", origin], { encoding: "utf8", timeout: 20_000 });
    spawnSync("git", ["--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/master"], { encoding: "utf8", timeout: 20_000 });
  }
  run(["init", "-q"]);
  run(["symbolic-ref", "HEAD", "refs/heads/master"]);
  run(["config", "user.email", "schema-writer-e2e@example.com"]);
  run(["config", "user.name", "Schema Writer E2E"]);
  run(["remote", "add", "origin", origin]);
  run(["add", "."]);
  run(["commit", "-q", "-m", "schema writer e2e fixture"]);
  run(["push", "-q", "-u", "origin", "master"]);
}

function gitCount(vaultDir) {
  const run = spawnSync("git", ["rev-list", "--count", "HEAD"], { cwd: vaultDir, encoding: "utf8", timeout: 20_000 });
  return Number(String(run.stdout || "").trim());
}

function gitSubjects(vaultDir, count) {
  const run = spawnSync("git", ["log", `--max-count=${count}`, "--format=%s"], {
    cwd: vaultDir,
    encoding: "utf8",
    timeout: 20_000,
  });
  return String(run.stdout || "").split("\n").filter(Boolean);
}

function hashNotes(vaultDir) {
  const out = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".obsidian" || entry.name === ".git" || entry.name.startsWith(".tmp")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.endsWith(".origin.git")) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out[path.relative(vaultDir, full)] = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
      }
    }
  };
  walk(vaultDir);
  return out;
}

function albumFingerprint(bobBin, vaultDir, stem) {
  const { parsed } = runJson(bobBin, vaultDir, ["albums", "list", "-f", "json"]);
  const entry = (parsed.albums || []).find((item) => item && item.stem === stem);
  if (!entry) fail(`report is missing the ${stem} album`);
  return { entry, fingerprint: entry.schema_fingerprint, report: parsed };
}

function check(shaped, label) {
  if (!shaped.ok) fail(`${label}: ${shaped.reason}`);
}

async function selfTest(options = {}) {
  const reparentOnly = Boolean(options.reparentOnly);
  const bobBin = process.env.BOB_BIN ? path.resolve(process.env.BOB_BIN) : "";
  if (!bobBin) {
    process.stdout.write("UNRUN: offline schema-writer self-test skipped real-bob assertions (set BOB_BIN)\n");
    return;
  }
  try { fs.accessSync(bobBin, fs.constants.X_OK); }
  catch { fail(`BOB_BIN is not executable: ${bobBin}`); }

  // Acceptance fixtures: healthy grouped, empty schema, invalid schema,
  // unrelated `record` property, record-note parent entry, typed album.
  const notes = album.writerFixtureNotes();
  notes["outline.md"] = [
    "---",
    'type: "[[album]]"',
    'parent: "[[body]]"',
    "summary: Nested choice arrangement checks.",
    "record:",
    "  noun: chapter",
    "  fields:",
    "    section:",
    "      values:",
    "        moved: {label: Moved, parent: parent}",
    "        parent: Parent",
    "        grand: {label: Grand, parent: moved}",
    "        destination: Destination",
    "        existing: {label: Existing, parent: destination}",
    "        second: {label: Second, parent: parent}",
    "        other: Other",
    "---",
    "",
    "# Outline",
    "",
  ].join("\n");
  for (const [file, title, section] of [
    ["moved.md", "Moved record", "moved"],
    ["grand.md", "Grand record", "grand"],
    ["second.md", "Second record", "second"],
    ["existing.md", "Existing record", "existing"],
  ]) {
    notes[`outline/${file}`] = [
      "---",
      'parent: "[[outline]]"',
      'type: "[[chapter]]"',
      `title: ${JSON.stringify(title)}`,
      `section: ${section}`,
      "created: 2026-11-01",
      "---",
      "",
      `# ${title}`,
      "",
    ].join("\n");
  }
  for (const name of album.writerRequiredNoteNames()) {
    if (!notes[name] || !String(notes[name]).trim()) fail(`missing writer fixture note ${name}`);
  }
  if (!notes["eat.md"].includes('type: "[[album]]"')) fail("eat must be an album note");
  if (!notes["empty.md"].includes('type: "[[album]]"')) fail("empty must be an album note");
  if (!notes["broken.md"].includes("record: []")) fail("broken must carry the invalid record schema");
  if (!notes["unrelated.md"].includes("record:") || notes["unrelated.md"].includes("[[album]]")) {
    fail("unrelated must carry a stray record property without being an album");
  }
  if (!notes["movies/m-one.md"].includes('parent: "[[movies]]"')) fail("m-one must resolve its record parent to the movies album");
  if (!notes["typed.md"].includes("values: number")) fail("typed must carry a numeric field");

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bob-schema-writer-e2e-"));
  try {
    const vaultDir = path.join(scratch, "vault");
    fs.mkdirSync(vaultDir, { recursive: true });
    for (const [name, body] of Object.entries(notes)) writeNote(path.join(vaultDir, name), body);
    ensureGitWorktree(vaultDir);

    const synced = runBob(bobBin, vaultDir, ["albums", "sync", "-f", "json"]);
    try {
      const syncReport = JSON.parse(String(synced.stdout || ""));
      if (!syncReport || syncReport.command !== "sync") fail("not a sync report");
    } catch {
      fail(`fixture sync failed: ${String(synced.stderr || "").slice(0, 300)}`);
    }

    // Healthy grouped album, empty schema, invalid schema stay distinct.
    const eat = albumFingerprint(bobBin, vaultDir, "eat");
    if (!eat.fingerprint || !eat.fingerprint.startsWith("sha256:")) fail("eat must report a semantic fingerprint");
    const empty = albumFingerprint(bobBin, vaultDir, "empty");
    const broken = albumFingerprint(bobBin, vaultDir, "broken");
    if (!Array.isArray(broken.entry.issues) || !broken.entry.issues.length) fail("broken must report schema issues");
    const typed = albumFingerprint(bobBin, vaultDir, "typed");
    if (!typed.fingerprint) fail("typed must report a semantic fingerprint");
    const listed = runJson(bobBin, vaultDir, ["albums", "list", "-f", "json"]).parsed;
    if (listed.albums.some((item) => item && item.stem === "unrelated")) {
      fail("the unrelated note must not appear as an album");
    }

    const commitCount = () => gitCount(vaultDir);
    const update = (stem, envelope) =>
      runJson(bobBin, vaultDir, ["albums", "update", stem, "-f", "json", "-i", "-"], JSON.stringify(envelope));
    const preview = (stem, envelope) =>
      runJson(bobBin, vaultDir, ["albums", "update", stem, "-d", "-f", "json", "-i", "-"], JSON.stringify(envelope));

    const outlineYamlPath = path.join(vaultDir, "outline.md");
    const outlineChoices = () => {
      const { entry } = albumFingerprint(bobBin, vaultDir, "outline");
      return entry.fields.find((field) => field?.key === "section");
    };
    const assertCompileRoundTrip = (label, envelope, { tracksMove = null, tracksRewrite = null, sync = false } = {}) => {
      const beforeYaml = fs.readFileSync(outlineYamlPath, "utf8");
      const beforeFingerprint = albumFingerprint(bobBin, vaultDir, "outline").fingerprint;
      const beforeHashes = hashNotes(vaultDir);
      const commitsBeforePreview = commitCount();
      const dry = preview("outline", envelope);
      check(album.assertUpdateShape(dry.parsed, { dryRun: true }), `${label} preview shape`);
      if (dry.parsed.ok !== true || dry.parsed.changed !== true) {
        fail(`${label} preview failed: ${JSON.stringify(dry.parsed.error)}`);
      }
      const moves = tracksMove
        ? (dry.parsed.tracks || []).flatMap((field) => field?.moves || [])
        : [];
      const rewrites = tracksRewrite
        ? (dry.parsed.tracks || []).flatMap((field) => field?.rewrites || [])
        : [];
      if (tracksMove) {
        if (!moves.some((move) => move.key === tracksMove)) {
          fail(`${label} preview omitted the ${tracksMove} track move: ${JSON.stringify(dry.parsed.tracks)}`);
        }
      }
      if (tracksRewrite) {
        const rewriteHit = rewrites.some((rewrite) => String(rewrite).endsWith(`/${tracksRewrite}.md`));
        const choiceHit = (dry.parsed.tracks || []).some((field) =>
          (field?.choices || []).some((choice) => choice?.key === tracksRewrite),
        );
        if (!rewriteHit && !choiceHit) {
          fail(`${label} preview omitted the ${tracksRewrite} track rewrite: ${JSON.stringify(dry.parsed.tracks)}`);
        }
      }
      if (JSON.stringify(hashNotes(vaultDir)) !== JSON.stringify(beforeHashes)) fail(`${label} preview wrote vault bytes`);
      if (commitCount() !== commitsBeforePreview) fail(`${label} preview changed the commit count`);
      if (fs.readFileSync(outlineYamlPath, "utf8") !== beforeYaml) fail(`${label} preview wrote album bytes`);
      const commitsBeforeApply = commitCount();
      const applied = update("outline", envelope);
      if (applied.parsed.ok !== true || applied.parsed.changed !== true) {
        fail(`${label} apply failed: ${JSON.stringify(applied.parsed.error)}`);
      }
      if (commitCount() !== commitsBeforeApply + 1) fail(`${label} must apply as one commit`);
      if (sync) {
        assertSyncReport(runBobSync(bobBin, vaultDir), `${label} track sync`);
        for (const move of moves) {
          if (!fs.existsSync(path.join(vaultDir, move.to))) {
            fail(`${label}: sync must place the ${move.key} track at ${move.to}`);
          }
        }
        for (const rewrite of rewrites) {
          if (!fs.existsSync(path.join(vaultDir, rewrite))) {
            fail(`${label}: sync must write the ${tracksRewrite} track at ${rewrite}`);
          }
        }
        if (
          tracksRewrite
          && !rewrites.some((rewrite) => String(rewrite).endsWith(`/${tracksRewrite}.md`))
        ) {
          const needle = `${path.sep}${tracksRewrite}.md`;
          const found = [];
          const walk = (dir) => {
            for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
              const next = path.join(dir, ent.name);
              if (ent.isDirectory()) walk(next);
              else if (next.endsWith(needle)) found.push(next);
            }
          };
          walk(vaultDir);
          if (!found.length) fail(`${label}: sync must write the ${tracksRewrite} track`);
        }
      }
      const choicesAfterApply = outlineChoices();
      const appliedYaml = fs.readFileSync(outlineYamlPath, "utf8");
      const afterFingerprint = applied.parsed.after_fingerprint;
      const commitsBeforeUndo = commitCount();
      const undone = update("outline", { schema_version: 1, expect: afterFingerprint, ops: applied.parsed.inverse_ops });
      if (undone.parsed.ok !== true || undone.parsed.after_fingerprint !== beforeFingerprint) {
        fail(`${label} inverse failed to restore the schema fingerprint`);
      }
      if (commitCount() !== commitsBeforeUndo + 1) fail(`${label} undo must apply as one commit`);
      if (sync) assertSyncReport(runBobSync(bobBin, vaultDir), `${label} undo track sync`);
      if (fs.readFileSync(outlineYamlPath, "utf8") !== beforeYaml) {
        fail(`${label} undo did not restore the original YAML bytes`);
      }
      return { dry: dry.parsed, applied: applied.parsed, choicesAfterApply, appliedYaml };
    };

    // Preview a new choice: consequence names the derived value, the dry
    // run writes nothing and makes no commit.
    const beforePreview = hashNotes(vaultDir);
    const commitsBeforePreview = commitCount();
    const dryAdd = preview("eat", {
      schema_version: 1,
      expect: eat.fingerprint,
      ops: [{ op: "choice.add", field: "status", label: "Regular", emoji: "🔁", position: 2, description: "A regular repeat visit." }],
    });
    check(album.assertUpdateShape(dryAdd.parsed, { dryRun: true }), "dry-run shape");
    if (dryAdd.parsed.ok !== true || dryAdd.parsed.changed !== true) fail("dry run must succeed with changes");
    if (!String(dryAdd.parsed.consequence || "").includes("regular")) {
      fail(`consequence must name the derived value: ${dryAdd.parsed.consequence}`);
    }
    if (JSON.stringify(dryAdd.parsed.derived_keys) !== JSON.stringify(["regular"])) {
      fail(`derived keys must be ["regular"]: ${JSON.stringify(dryAdd.parsed.derived_keys)}`);
    }
    const dryOp = (dryAdd.parsed.per_op || [])[0] || {};
    if (!Number.isInteger(dryOp.count)) fail("preview per-op must report complete scan counts");
    if (!Array.isArray(dryAdd.parsed.inverse_ops) || !dryAdd.parsed.inverse_ops.length) {
      fail("preview must return inverse ops for Undo");
    }
    if (dryAdd.parsed.commit !== null && dryAdd.parsed.commit !== undefined) fail("dry run must not commit");
    const afterPreview = hashNotes(vaultDir);
    for (const name of Object.keys(beforePreview)) {
      if (beforePreview[name] !== afterPreview[name]) fail(`preview wrote vault bytes: ${name}`);
    }
    if (commitCount() !== commitsBeforePreview) fail("preview must not change the commit count");

    // Apply once: one scoped commit, rebuilt index, record bytes unchanged.
    const recordBefore = hashNotes(vaultDir);
    const addEnvelope = {
      schema_version: 1,
      expect: eat.fingerprint,
      ops: [{ op: "choice.add", field: "status", label: "Regular", emoji: "🔁", position: 2, description: "A regular repeat visit." }],
    };
    const applied = update("eat", addEnvelope);
    check(album.assertUpdateShape(applied.parsed, { dryRun: false }), "apply shape");
    if (applied.parsed.ok !== true || applied.parsed.changed !== true) fail("apply must succeed with changes");
    if (!applied.parsed.commit || !/^albums: update eat\.md \(.+\)$/.test(applied.parsed.commit.subject || "")) {
      fail(`apply must make one scoped commit: ${JSON.stringify(applied.parsed.commit)}`);
    }
    if (commitCount() !== commitsBeforePreview + 1) fail("one envelope is one commit");
    const afterFp = applied.parsed.after_fingerprint;
    if (!afterFp || afterFp === eat.fingerprint) fail("apply must advance the fingerprint");
    if (JSON.stringify(applied.parsed.inverse_ops) !== JSON.stringify(dryAdd.parsed.inverse_ops)) {
      fail("apply inverse ops must match the preview");
    }
    for (const name of Object.keys(recordBefore)) {
      if (name.startsWith("eat/") && recordBefore[name] !== hashNotes(vaultDir)[name]) {
        fail(`apply changed record bytes: ${name}`);
      }
    }
    const eatAfterApply = fs.readFileSync(path.join(vaultDir, "eat.md"), "utf8");
    check(album.assertHasCallout(eatAfterApply, "records"), "apply rebuilds the index");
    if (!eatAfterApply.includes("description: A regular repeat visit.")) {
      fail("apply must write the choice description line");
    }

    // Double Enter repeats the exact envelope: the second apply is stale
    // and no second mutation is committed.
    const commitsBeforeDouble = commitCount();
    const repeated = update("eat", addEnvelope);
    check(album.assertRefusal(repeated.parsed, "stale_schema"), "double apply");
    if (repeated.result.status !== 2) fail(`stale refusal must exit 2, saw ${repeated.result.status}`);
    if (commitCount() !== commitsBeforeDouble) fail("double apply must not duplicate the mutation");

    // Relabel keeps stored keys: the value survives and record bytes stay put.
    const relabelEnvelope = {
      schema_version: 1,
      expect: afterFp,
      ops: [{ op: "choice.set", field: "status", value: "regular", set: { label: "Reg" } }],
    };
    const relabeled = update("eat", relabelEnvelope);
    if (!relabeledOk(relabeled)) fail("relabel must succeed");
    const relabelYaml = fs.readFileSync(path.join(vaultDir, "eat.md"), "utf8");
    if (!relabelYaml.includes("regular:")) fail("relabel must keep the stored choice key");
    for (const name of Object.keys(recordBefore)) {
      if (name.startsWith("eat/") && recordBefore[name] !== hashNotes(vaultDir)[name]) {
        fail(`relabel changed record bytes: ${name}`);
      }
    }
    const relabelFp = relabeled.parsed.after_fingerprint;

    // Undo previews and commits inverse ops, restoring the fingerprint and
    // preserving linear history.
    const undoPreview = preview("eat", {
      schema_version: 1,
      expect: relabelFp,
      ops: relabeled.parsed.inverse_ops,
    });
    check(album.assertUpdateShape(undoPreview.parsed, { dryRun: true }), "undo preview shape");
    const undone = update("eat", {
      schema_version: 1,
      expect: relabelFp,
      ops: relabeled.parsed.inverse_ops,
    });
    if (undone.parsed.ok !== true) fail("undo apply must succeed");
    if (undone.parsed.after_fingerprint !== afterFp) fail("undo must restore the pre-relabel fingerprint");
    check(album.assertLinearHistory(gitSubjects(vaultDir, 12)), "undo history");
    // Undo the choice.add itself to leave eat exactly as the fixture found it.
    const undoneAdd = update("eat", { schema_version: 1, expect: afterFp, ops: applied.parsed.inverse_ops });
    if (undoneAdd.parsed.ok !== true) fail("undo of the add must succeed");
    if (undoneAdd.parsed.after_fingerprint !== eat.fingerprint) {
      fail("undo of the add must restore the original fingerprint");
    }

    // Schema Card field-add payload: a described text field lands
    // `description:` under the new field through bob albums update.
    const fieldSeed = albumFingerprint(bobBin, vaultDir, "eat");
    const fieldEnvelope = {
      schema_version: 1,
      expect: fieldSeed.fingerprint,
      ops: [{
        op: "field.add",
        label: "Notes",
        kind: "text",
        description: "Scratch notes that do not belong in another field.",
      }],
    };
    const fieldPreview = preview("eat", fieldEnvelope);
    check(album.assertUpdateShape(fieldPreview.parsed, { dryRun: true }), "field.add preview shape");
    if (fieldPreview.parsed.ok !== true || fieldPreview.parsed.changed !== true) {
      fail("described field.add dry run must succeed with changes");
    }
    const fieldApplied = update("eat", fieldEnvelope);
    check(album.assertUpdateShape(fieldApplied.parsed, { dryRun: false }), "field.add apply shape");
    if (fieldApplied.parsed.ok !== true || fieldApplied.parsed.changed !== true) {
      fail("described field.add apply must succeed with changes");
    }
    const eatAfterField = fs.readFileSync(path.join(vaultDir, "eat.md"), "utf8");
    if (!/notes:[\s\S]*?description: Scratch notes that do not belong in another field/.test(eatAfterField)) {
      fail("field.add must write the field description line under the new field");
    }
    const undoneField = update("eat", {
      schema_version: 1,
      expect: fieldApplied.parsed.after_fingerprint,
      ops: fieldApplied.parsed.inverse_ops,
    });
    if (undoneField.parsed.ok !== true) fail("undo of the described field.add must succeed");
    if (undoneField.parsed.after_fingerprint !== fieldSeed.fingerprint) {
      fail("undo of the described field.add must restore the prior fingerprint");
    }

    // walk_by.set → Undo: one album commit and the inverse restores the
    // original walk_by YAML slot (and any record bytes the writer touched).
    const walkSeed = albumFingerprint(bobBin, vaultDir, "eat");
    const eatWalkPath = path.join(vaultDir, "eat.md");
    const albumYamlBeforeWalk = fs.readFileSync(eatWalkPath, "utf8");
    if (/^walk_by:/m.test(albumYamlBeforeWalk)) fail("eat must start without walk_by");
    const recordBeforeWalk = hashNotes(vaultDir);
    const commitsBeforeWalk = commitCount();
    const walkEnvelope = {
      schema_version: 1,
      expect: walkSeed.fingerprint,
      ops: [{ op: "walk_by.set", field: "status" }],
    };
    const walkPreview = preview("eat", walkEnvelope);
    check(album.assertUpdateShape(walkPreview.parsed, { dryRun: true }), "walk_by.set preview shape");
    if (walkPreview.parsed.ok !== true || walkPreview.parsed.changed !== true) {
      fail(`walk_by.set preview must succeed: ${JSON.stringify(walkPreview.parsed.error)}`);
    }
    if (!Array.isArray(walkPreview.parsed.inverse_ops) || !walkPreview.parsed.inverse_ops.length) {
      fail("walk_by.set preview must return inverse ops");
    }
    const walkApplied = update("eat", walkEnvelope);
    check(album.assertUpdateShape(walkApplied.parsed, { dryRun: false }), "walk_by.set apply shape");
    if (walkApplied.parsed.ok !== true || walkApplied.parsed.changed !== true) {
      fail(`walk_by.set apply must succeed: ${JSON.stringify(walkApplied.parsed.error)}`);
    }
    if (commitCount() !== commitsBeforeWalk + 1) fail("walk_by.set must make exactly one commit");
    const albumAfterWalk = fs.readFileSync(eatWalkPath, "utf8");
    if (!/^walk_by: status$/m.test(albumAfterWalk)) fail("walk_by.set must write walk_by: status");
    const walkCommitFiles = String(spawnSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"], {
      cwd: vaultDir, encoding: "utf8", timeout: 20_000,
    }).stdout || "").split("\n").filter(Boolean);
    if (!walkCommitFiles.includes("eat.md")) fail(`walk_by.set commit must include eat.md, saw ${JSON.stringify(walkCommitFiles)}`);
    const walkUndone = update("eat", {
      schema_version: 1,
      expect: walkApplied.parsed.after_fingerprint,
      ops: walkApplied.parsed.inverse_ops,
    });
    if (walkUndone.parsed.ok !== true) fail("walk_by.set undo must succeed");
    if (walkUndone.parsed.after_fingerprint !== walkSeed.fingerprint) {
      fail("walk_by.set undo must restore the original fingerprint");
    }
    if (commitCount() !== commitsBeforeWalk + 2) fail("walk_by.set undo must make one additional commit");
    const albumAfterWalkUndo = fs.readFileSync(eatWalkPath, "utf8");
    if (/^walk_by:/m.test(albumAfterWalkUndo)) fail("walk_by.set undo must restore the original walk_by YAML slot");
    const recordAfterWalkUndo = hashNotes(vaultDir);
    for (const name of Object.keys(recordBeforeWalk)) {
      if (name.startsWith("eat/") && recordBeforeWalk[name] !== recordAfterWalkUndo[name]) {
        fail(`walk_by.set undo must restore record bytes: ${name}`);
      }
    }

    // The schema UI must preserve whole grapheme clusters through Bob's
    // writer and report: a ZWJ sequence, a flag, and a leading digit keycap.
    const unicodeOps = [
      { op: "choice.add", field: "status", label: "Dev", emoji: "👩🏽‍💻", position: 2, description: "A development choice." },
      { op: "choice.add", field: "status", label: "United Nations", emoji: "🇺🇳", position: 3, description: "A united choice." },
      { op: "choice.add", field: "status", label: "1️⃣ First", position: 4, description: "A first choice." },
    ];
    const unicodeEnvelope = { schema_version: 1, expect: eat.fingerprint, ops: unicodeOps };
    const unicodePreview = preview("eat", unicodeEnvelope);
    if (unicodePreview.parsed.ok !== true || unicodePreview.parsed.changed !== true) {
      fail(`Unicode choice preview must succeed: ${JSON.stringify(unicodePreview.parsed.error)}`);
    }
    const commitsBeforeUnicode = commitCount();
    const unicodeApplied = update("eat", unicodeEnvelope);
    if (unicodeApplied.parsed.ok !== true || unicodeApplied.parsed.changed !== true) {
      fail(`Unicode choice apply must succeed: ${JSON.stringify(unicodeApplied.parsed.error)}`);
    }
    if (commitCount() !== commitsBeforeUnicode + 1) fail("Unicode choice envelope must make one commit");
    const unicodeAlbum = albumFingerprint(bobBin, vaultDir, "eat");
    const statusChoices = unicodeAlbum.entry.fields.find((field) => field.key === "status")?.choices || [];
    for (const expected of ["👩🏽‍💻 Dev", "🇺🇳 United Nations", "1️⃣ First"]) {
      if (!statusChoices.some((choice) => choice.label === expected)) {
        fail(`Bob report must round-trip ${JSON.stringify(expected)} exactly: ${JSON.stringify(statusChoices.map((choice) => choice.label))}`);
      }
    }
    const unicodeYaml = fs.readFileSync(path.join(vaultDir, "eat.md"), "utf8");
    for (const expected of ["👩🏽‍💻 Dev", "🇺🇳 United Nations", "1️⃣ First"]) {
      if (!unicodeYaml.includes(expected)) fail(`stored YAML must preserve ${JSON.stringify(expected)} bytes`);
    }
    const unicodeUndo = update("eat", {
      schema_version: 1,
      expect: unicodeAlbum.fingerprint,
      ops: unicodeApplied.parsed.inverse_ops,
    });
    if (unicodeUndo.parsed.ok !== true || unicodeUndo.parsed.after_fingerprint !== eat.fingerprint) {
      fail("Unicode choice inverse ops must restore the original schema fingerprint");
    }

    // No-op and refusals leave vault bytes and commit counts unchanged.
    const stableHashes = hashNotes(vaultDir);
    const stableCommits = commitCount();
    const noop = update("eat", { schema_version: 1, expect: eat.fingerprint, ops: [] });
    check(album.assertUpdateShape(noop.parsed, { dryRun: false }), "no-op shape");
    if (noop.parsed.ok !== true || noop.parsed.changed !== false) fail("empty envelope must be a no-op success");
    const likedCount = Object.entries(notes).filter(
      ([name, body]) => name.startsWith("eat/") && /^status: liked$/m.test(String(body)),
    ).length;
    const statusCount = Object.entries(notes).filter(
      ([name, body]) => name.startsWith("eat/") && /^status: /m.test(String(body)),
    ).length;
    const usedChoice = preview("eat", {
      schema_version: 1,
      expect: eat.fingerprint,
      ops: [{ op: "choice.remove", field: "status", value: "liked" }],
    });
    check(album.assertRefusal(usedChoice.parsed, "choice_used"), "used choice removal");
    if (usedChoice.parsed.error.affected !== likedCount) {
      fail(`used removal must report complete counts, saw ${usedChoice.parsed.error.affected}, want ${likedCount}`);
    }
    const usedField = preview("eat", {
      schema_version: 1,
      expect: eat.fingerprint,
      ops: [{ op: "field.remove", field: "status" }],
    });
    check(album.assertRefusal(usedField.parsed, "field_used"), "used field removal");
    if (usedField.parsed.error.affected !== statusCount) {
      fail(`used field removal must report complete counts, saw ${usedField.parsed.error.affected}, want ${statusCount}`);
    }
    if (!/YAML/.test(String(usedField.parsed.error.hint || ""))) fail("used removal must hint the YAML route");
    const stale = update("eat", {
      schema_version: 1,
      expect: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      ops: [{ op: "choice.add", field: "status", label: "Ghost", position: 0, description: "A ghost choice." }],
    });
    check(album.assertRefusal(stale.parsed, "stale_schema"), "stale expect");
    if (stale.result.status !== 2) fail("stale refusal must exit 2");
    const stableAfter = hashNotes(vaultDir);
    for (const name of Object.keys(stableHashes)) {
      if (stableHashes[name] !== stableAfter[name]) fail(`refusal path wrote vault bytes: ${name}`);
    }
    if (commitCount() !== stableCommits) fail("no-op/refusal paths must not commit");

    // Reparent a used choice, sync, and see the track page move.
    const eatNow = albumFingerprint(bobBin, vaultDir, "eat");
    const nestPreview = preview("eat", {
      schema_version: 1,
      expect: eatNow.fingerprint,
      ops: [{ op: "choice.set", field: "status", value: "liked", set: { parent: "to_try" } }],
    });
    if (nestPreview.parsed.ok !== true) {
      fail(`reparent preview must succeed: ${JSON.stringify(nestPreview.parsed.error)}`);
    }
    const tracks = Array.isArray(nestPreview.parsed.tracks) ? nestPreview.parsed.tracks : [];
    const statusTracks = tracks.find((item) => item && item.field === "status") || tracks[0];
    if (!statusTracks) fail(`reparent preview must include tracks: ${JSON.stringify(nestPreview.parsed)}`);
    const likedMove = (Array.isArray(statusTracks.moves) ? statusTracks.moves : [])
      .find((item) => item && item.key === "liked");
    if (!likedMove) fail(`reparent preview must move liked: ${JSON.stringify(statusTracks)}`);
    if (!String(likedMove.to || "").includes("to_try/liked")) {
      fail(`nested track path must include to_try/liked, got ${likedMove.to}`);
    }
    const nestApply = update("eat", {
      schema_version: 1,
      expect: eatNow.fingerprint,
      ops: [{ op: "choice.set", field: "status", value: "liked", set: { parent: "to_try" } }],
    });
    if (nestApply.parsed.ok !== true) {
      fail(`reparent apply must succeed: ${JSON.stringify(nestApply.parsed.error)}`);
    }
    const nestedSync = runBobSync(bobBin, vaultDir);
    assertSyncReport(nestedSync, "nested tracks sync");
    const nestedPath = path.join(vaultDir, "eat/tracks/status/to_try/liked.md");
    const rootPath = path.join(vaultDir, "eat/tracks/status/liked.md");
    if (!fs.existsSync(nestedPath)) fail("sync must create the nested liked track page");
    if (fs.existsSync(rootPath)) fail("sync must move liked off the root track path");
    const eatNested = albumFingerprint(bobBin, vaultDir, "eat");
    const clearApply = update("eat", {
      schema_version: 1,
      expect: eatNested.fingerprint,
      ops: [{ op: "choice.set", field: "status", value: "liked", set: { parent: null } }],
    });
    if (clearApply.parsed.ok !== true) {
      fail(`clear parent apply must succeed: ${JSON.stringify(clearApply.parsed.error)}`);
    }
    const clearSync = runBobSync(bobBin, vaultDir);
    assertSyncReport(clearSync, "restored tracks sync");
    if (!fs.existsSync(rootPath)) fail("clearing parent must restore the root liked track");
    if (fs.existsSync(nestedPath)) fail("clearing parent must remove the nested liked track");

    // Run the Schema Card's tree compiler against real bob. This fixture is
    // deliberately out of outline order, so the first compiled nudge also
    // proves tidy-on-write; its inverse must restore the original YAML bytes.
    const helpers = loadLedgerHelpers();
    const outlineReport = albumFingerprint(bobBin, vaultDir, "outline");
    if (!outlineReport.report.capabilities?.includes("album_subtracks_v1")) {
      fail("bob must advertise album_subtracks_v1 for the nested arrangement checks");
    }
    const model = { fields: [outlineChoices()], subtracksCapable: true };
    const siblingScope = helpers.schemaArrangeChoiceScope("section", "parent");
    const nudgeArrangement = helpers.createArrangement({
      scopes: helpers.schemaArrangeScopesFromAlbumModel(model),
    });
    if (!nudgeArrangement.nudge(siblingScope, "moved", 1).ok) fail("nested child nudge must move within its sibling group");
    const nudgeOps = helpers.compileAlbumArrangement(nudgeArrangement, { model });
    if (!Array.isArray(nudgeOps) || !nudgeOps.length || !nudgeOps.every((op) => op.field === "section")) {
      fail(`nested nudge must compile a field-scoped choice envelope: ${JSON.stringify(nudgeOps)}`);
    }
    const nudge = assertCompileRoundTrip("nested child nudge and tidy", {
      schema_version: 1, expect: outlineReport.fingerprint, ops: nudgeOps,
    });
    const nudgeTree = helpers.choiceTree.fromChoices(nudge.choicesAfterApply.choices);
    if (helpers.choiceTree.isFlat(nudgeTree) || JSON.stringify(helpers.choiceTree.preorder(nudgeTree))
      !== JSON.stringify(["parent", "second", "moved", "grand", "destination", "existing", "other"])) {
      fail(`nested nudge must save outline pre-order: ${JSON.stringify(helpers.choiceTree.preorder(nudgeTree))}`);
    }
    if (!/parent:\s*Parent[\s\S]*?second:[\s\S]*?moved:/.test(nudge.appliedYaml)) {
      fail("first nested reorder must tidy choices into outline order");
    }

    // The ghost's sibling gap is compiled into a pre-order declared position
    // after the preceding sibling's entire subtree.
    const addField = outlineChoices();
    const addOps = helpers.schemaArrangeCompileChoiceAdd(addField, {
      op: "choice.add", field: "section", label: "New child", description: "A new nested chapter.",
    }, { scope: siblingScope, gap: 1 });
    if (!Array.isArray(addOps) || addOps.at(-1)?.op !== "choice.add"
      || addOps.at(-1).parent !== "parent" || addOps.at(-1).position !== 3) {
      fail(`nested add must follow the selected subtree in declared order: ${JSON.stringify(addOps)}`);
    }
    const addNested = assertCompileRoundTrip("nested child add", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: addOps,
    });
    const added = addNested.choicesAfterApply.choices.find((choice) => choice.value === "new_child");
    if (!added || added.parent !== "parent") fail("nested add must keep the selected sibling's parent");

    // The C stage uses this same compiler at the destination parent's last
    // child gap, and the writer's inverse must remove the new track cleanly.
    const subtrackField = outlineChoices();
    const parentChildren = helpers.choiceTree.fromChoices(subtrackField.choices).childrenOf.parent || [];
    const subtrackOps = helpers.schemaArrangeCompileChoiceAdd(subtrackField, {
      op: "choice.add", field: "section", label: "Writer child",
      description: "A chapter inside Parent.",
    }, {
      scope: helpers.schemaArrangeChoiceScope("section", "parent"),
      gap: parentChildren.length,
    });
    if (!Array.isArray(subtrackOps) || subtrackOps.at(-1)?.op !== "choice.add"
      || subtrackOps.at(-1).parent !== "parent" || subtrackOps.at(-1).position !== 4) {
      fail(`C must compile a last child in outline pre-order: ${JSON.stringify(subtrackOps)}`);
    }
    const subtrackAdd = assertCompileRoundTrip("C last-child add", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: subtrackOps,
    }, { tracksRewrite: "writer_child", sync: true });
    const writerChild = subtrackAdd.choicesAfterApply.choices.find((choice) => choice.value === "writer_child");
    if (!writerChild || writerChild.parent !== "parent"
      || writerChild.description !== "A chapter inside Parent.") {
      fail(`C add must write the new child and its description: ${JSON.stringify(writerChild)}`);
    }

    // The edit stage combines label, description, and a loud parent move in
    // one envelope. Its inverse restores the original schema bytes and track.
    const parentField = outlineChoices();
    const parentOps = helpers.schemaArrangeCompileParent(parentField, "moved", "destination");
    if (!parentOps?.ok || parentOps.ops[0]?.op !== "choice.set"
      || parentOps.ops[0]?.set?.parent !== "destination") {
      fail(`subtree reparent must compile parent first: ${JSON.stringify(parentOps)}`);
    }
    const editOps = parentOps.ops.map((op) => ({ ...op }));
    const editSet = editOps.find((op) => op.op === "choice.set" && op.value === "moved");
    editSet.set = {
      ...editSet.set,
      label: "Moved chapter",
      description: "A chapter moved under Destination.",
    };
    const parentMove = assertCompileRoundTrip("subtree reparent last", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: editOps,
    }, { tracksMove: "moved", sync: true });
    const movedTree = helpers.choiceTree.fromChoices(parentMove.choicesAfterApply.choices);
    if (JSON.stringify(movedTree.childrenOf.destination) !== JSON.stringify(["existing", "moved"])) {
      fail(`reparented subtree must land last: ${JSON.stringify(movedTree.childrenOf.destination)}`);
    }
    const movedChoice = parentMove.choicesAfterApply.choices.find((choice) => choice.value === "moved");
    if (movedChoice?.label !== "Moved chapter"
      || movedChoice?.description !== "A chapter moved under Destination.") {
      fail(`edit stage must save label, description, and Parent together: ${JSON.stringify(movedChoice)}`);
    }
    if (!fs.existsSync(path.join(vaultDir, "outline/tracks/section/parent/moved.md"))) {
      fail("undo sync must restore the original track path");
    }

    // Nest (`>`): second becomes last child of the previous sibling moved.
    const nestField = outlineChoices();
    const nestModel = { fields: [nestField], subtracksCapable: true };
    const nestArrangement = helpers.createArrangement({
      scopes: helpers.schemaArrangeScopesFromAlbumModel(nestModel),
    });
    const nestFrom = helpers.schemaArrangeChoiceScope("section", "parent");
    const nestTo = helpers.schemaArrangeChoiceScope("section", "moved");
    if (!nestArrangement.transfer(nestFrom, nestTo, "second", (nestArrangement.projected(nestTo) || []).length).ok) {
      fail("nest transfer must succeed");
    }
    const nestOps = helpers.compileAlbumArrangement(nestArrangement, { model: nestModel });
    if (!Array.isArray(nestOps) || !nestOps.length) fail(`nest must compile: ${JSON.stringify(nestOps)}`);
    const nested = assertCompileRoundTrip("nest under previous sibling", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: nestOps,
    }, { tracksMove: "second", sync: true });
    const nestedTree = helpers.choiceTree.fromChoices(nested.choicesAfterApply.choices);
    if (JSON.stringify(nestedTree.childrenOf.moved) !== JSON.stringify(["grand", "second"])) {
      fail(`nest must land last under moved: ${JSON.stringify(nestedTree.childrenOf.moved)}`);
    }

    // Lift (`<`): grand becomes the parent's next sibling.
    const liftField = outlineChoices();
    const liftModel = { fields: [liftField], subtracksCapable: true };
    const liftArrangement = helpers.createArrangement({
      scopes: helpers.schemaArrangeScopesFromAlbumModel(liftModel),
    });
    const liftFrom = helpers.schemaArrangeChoiceScope("section", "moved");
    const liftTo = helpers.schemaArrangeChoiceScope("section", "parent");
    const liftParentSlot = (liftArrangement.projected(liftTo) || []).indexOf("moved");
    if (!liftArrangement.transfer(liftFrom, liftTo, "grand", liftParentSlot + 1).ok) {
      fail("lift transfer must succeed");
    }
    const liftOps = helpers.compileAlbumArrangement(liftArrangement, { model: liftModel });
    if (!Array.isArray(liftOps) || !liftOps.length) fail(`lift must compile: ${JSON.stringify(liftOps)}`);
    const lifted = assertCompileRoundTrip("lift out of parent", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: liftOps,
    }, { tracksMove: "grand", sync: true });
    const liftedTree = helpers.choiceTree.fromChoices(lifted.choicesAfterApply.choices);
    if (JSON.stringify(liftedTree.childrenOf.parent) !== JSON.stringify(["moved", "grand", "second"])) {
      fail(`lift must insert after the former parent: ${JSON.stringify(liftedTree.childrenOf.parent)}`);
    }

    // Mixed batch: nest second under moved, then lift grand beside moved.
    const mixField = outlineChoices();
    const mixModel = { fields: [mixField], subtracksCapable: true };
    const mixArrangement = helpers.createArrangement({
      scopes: helpers.schemaArrangeScopesFromAlbumModel(mixModel),
    });
    if (!mixArrangement.transfer(
      helpers.schemaArrangeChoiceScope("section", "parent"),
      helpers.schemaArrangeChoiceScope("section", "moved"),
      "second",
      (mixArrangement.projected(helpers.schemaArrangeChoiceScope("section", "moved")) || []).length,
    ).ok) fail("mixed nest transfer must succeed");
    const mixLiftTo = helpers.schemaArrangeChoiceScope("section", "parent");
    const mixMovedSlot = (mixArrangement.projected(mixLiftTo) || []).indexOf("moved");
    if (!mixArrangement.transfer(
      helpers.schemaArrangeChoiceScope("section", "moved"),
      mixLiftTo,
      "grand",
      mixMovedSlot + 1,
    ).ok) fail("mixed lift transfer must succeed");
    const mixOps = helpers.compileAlbumArrangement(mixArrangement, { model: mixModel });
    if (!Array.isArray(mixOps) || !mixOps.length) fail(`mixed batch must compile: ${JSON.stringify(mixOps)}`);
    const mixed = assertCompileRoundTrip("mixed nest and lift batch", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: mixOps,
    }, { tracksMove: "second", sync: true });
    const mixedTree = helpers.choiceTree.fromChoices(mixed.choicesAfterApply.choices);
    if (JSON.stringify(mixedTree.childrenOf.moved) !== JSON.stringify(["second"])) {
      fail(`mixed nest must keep second under moved: ${JSON.stringify(mixedTree.childrenOf.moved)}`);
    }
    if (JSON.stringify(mixedTree.childrenOf.parent) !== JSON.stringify(["moved", "grand"])) {
      fail(`mixed lift must place grand after moved: ${JSON.stringify(mixedTree.childrenOf.parent)}`);
    }

    // Ctrl+D parent: lift children then remove the parent as one envelope.
    const removeField = outlineChoices();
    const removeCompiled = helpers.schemaArrangeCompileLiftRemove(removeField, "parent");
    if (!removeCompiled?.ok || removeCompiled.ops.at(-1)?.op !== "choice.remove") {
      fail(`lift-and-remove must compile: ${JSON.stringify(removeCompiled)}`);
    }
    const removed = assertCompileRoundTrip("lift children and remove parent", {
      schema_version: 1,
      expect: albumFingerprint(bobBin, vaultDir, "outline").fingerprint,
      ops: removeCompiled.ops,
    }, { tracksMove: "moved", sync: true });
    const removedTree = helpers.choiceTree.fromChoices(removed.choicesAfterApply.choices);
    if (removedTree.declared.includes("parent")) fail("lift-and-remove must drop the parent choice");
    if (JSON.stringify(removedTree.childrenOf[""]?.slice(0, 2)) !== JSON.stringify(["moved", "second"])) {
      fail(`lifted children must take the parent's slot: ${JSON.stringify(removedTree.childrenOf[""])}`);
    }
    if (removedTree.parentOf.grand !== "moved") fail("grand must stay under moved after parent removal");

    if (reparentOnly) {
      const version = spawnSync(bobBin, ["--version"], { encoding: "utf8", timeout: 10_000 });
      process.stdout.write(`offline schema-writer reparent complete (BOB_BIN=${bobBin}; ${String(version.stdout || version.stderr || "").trim()})\n`);
      return;
    }

    // Typed semantics: 0 distinct from absent, unset removes the key, list
    // and text defaults write distinctly, invalid defaults refuse.
    const typedBefore = typed.fingerprint;
    const typedSet = update("typed", {
      schema_version: 1,
      expect: typedBefore,
      ops: [
        { op: "field.set", field: "count", set: { default: 0 }, unset: ["min"] },
        { op: "field.set", field: "flag", set: { default: "n/a" } },
        { op: "field.set", field: "tags", set: { default: [] } },
      ],
    });
    if (typedSet.parsed.ok !== true) fail(`typed edits must succeed: ${JSON.stringify(typedSet.parsed.error)}`);
    const typedYaml = fs.readFileSync(path.join(vaultDir, "typed.md"), "utf8");
    if (!/default: 0\b/.test(typedYaml)) fail("numeric 0 must write as a number, not absent");
    if (/min:/.test(typedYaml)) fail("unset must remove the min key");
    if (!/default: \[\]/.test(typedYaml)) fail("empty list default must write distinctly");
    const typedFp = typedSet.parsed.after_fingerprint;
    const typedInvalid = update("typed", {
      schema_version: 1,
      expect: typedFp,
      ops: [{ op: "field.set", field: "flag", set: { default: "" } }],
    });
    check(album.assertRefusal(typedInvalid.parsed, "invalid_default"), "invalid default");
    const typedUnset = update("typed", {
      schema_version: 1,
      expect: typedFp,
      ops: [{ op: "field.set", field: "count", unset: ["default"] }],
    });
    if (typedUnset.parsed.ok !== true) fail("default unset must succeed");
    if (/default: 0\b/.test(fs.readFileSync(path.join(vaultDir, "typed.md"), "utf8"))) {
      fail("unset default must remove the key");
    }
    const typedFresh = albumFingerprint(bobBin, vaultDir, "typed");
    if (typedFresh.fingerprint !== typedUnset.parsed.after_fingerprint) {
      fail("typed semantics must survive a fresh report");
    }

    // Post-sync failure keeps the local success; retry is vault-sync only.
    const origin = `${vaultDir}.origin.git`;
    const hookPath = path.join(origin, "hooks", "pre-receive");
    fs.writeFileSync(
      hookPath,
      "#!/bin/sh\nwhile read old new ref; do\n  for c in $(git rev-list \"$old\"..\"$new\" 2>/dev/null); do\n    if git log -1 --format=%s $c | grep -q 'albums: update'; then\n      echo 'pre-receive: simulated post-sync transport failure' >&2\n      exit 1\n    fi\n  done\ndone\nexit 0\n",
      { mode: 0o755 },
    );
    const postSync = update("eat", {
      schema_version: 1,
      expect: eat.fingerprint,
      ops: [{ op: "choice.add", field: "status", label: "PostSync", position: 0, description: "A post-sync choice." }],
    });
    check(album.assertUpdateShape(postSync.parsed, { dryRun: false }), "post-sync shape");
    if (postSync.parsed.ok !== true || postSync.parsed.changed !== true) fail("post-sync failure must keep local success");
    if (!postSync.parsed.commit) fail("post-sync failure must keep the local commit");
    if (!postSync.parsed.sync || postSync.parsed.sync.post !== "failed") {
      fail(`post-sync must report failed, saw ${JSON.stringify(postSync.parsed.sync)}`);
    }
    if (!/vault-sync/.test((postSync.parsed.warnings || []).join(" "))) {
      fail("post-sync failure must point at vault-sync, not op replay");
    }
    const postSyncCommits = commitCount();
    fs.rmSync(hookPath, { force: true });
    const syncedRetry = runBob(bobBin, vaultDir, ["vault-sync"]);
    if (syncedRetry.status !== 0) fail(`vault-sync retry failed: ${String(syncedRetry.stderr || "").slice(0, 300)}`);
    if (commitCount() !== postSyncCommits) fail("vault-sync retry must create no second schema edit");
    const diverged = spawnSync("git", ["-c", "color.status=false", "status", "-sb"], { cwd: vaultDir, encoding: "utf8", timeout: 20_000 });
    if (/\[/.test(String(diverged.stdout || "").split("\n")[0] || "")) {
      fail(`vault must be in sync after retry: ${String(diverged.stdout || "").slice(0, 120)}`);
    }

    // Source validation: corrupt the schema, confirm the invalid report,
    // repair it, and confirm the valid report returns.
    const eatPath = path.join(vaultDir, "eat.md");
    const eatValid = fs.readFileSync(eatPath, "utf8");
    fs.writeFileSync(eatPath, eatValid.replace("  fields:", "  fields: []\n  orphan: true\n  fields:"));
    const corruptList = runJson(bobBin, vaultDir, ["albums", "list", "-f", "json"]).parsed;
    const corruptEat = (corruptList.albums || []).find((item) => item && item.stem === "eat");
    if (!corruptEat || !Array.isArray(corruptEat.issues) || !corruptEat.issues.length) {
      fail("corrupt source must surface schema issues");
    }
    fs.writeFileSync(eatPath, eatValid);
    const repairedEat = albumFingerprint(bobBin, vaultDir, "eat");
    if (!repairedEat.fingerprint) fail("repaired source must report a valid fingerprint");
    const repairedErrors = (Array.isArray(repairedEat.entry.issues) ? repairedEat.entry.issues : [])
      .filter((issue) => issue && issue.severity === "error");
    if (repairedErrors.length) {
      fail(`repaired source must report no error-severity issues: ${JSON.stringify(repairedErrors)}`);
    }

    // Undo is tied to the after-fingerprint that produced its inverse ops.
    // If another writer changes the schema first, Bob must refuse the saved
    // Undo envelope without replaying or rebasing it.
    const undoSeed = albumFingerprint(bobBin, vaultDir, "eat");
    const undoable = update("eat", {
      schema_version: 1,
      expect: undoSeed.fingerprint,
      ops: [{ op: "choice.add", field: "status", label: "ExternalRace", position: 2, description: "A racing choice." }],
    });
    if (undoable.parsed.ok !== true || !undoable.parsed.inverse_ops?.length) fail("Undo race fixture must first apply");
    const undoAfterFingerprint = undoable.parsed.after_fingerprint;
    const externalText = fs.readFileSync(eatPath, "utf8").replace("  noun: restaurant", "  noun: diner");
    if (externalText === fs.readFileSync(eatPath, "utf8")) fail("external Undo race edit target missing");
    fs.writeFileSync(eatPath, externalText);
    const externalState = albumFingerprint(bobBin, vaultDir, "eat");
    if (externalState.fingerprint === undoAfterFingerprint) fail("external edit must advance Undo's after-fingerprint");
    const beforeStaleUndo = hashNotes(vaultDir);
    const commitsBeforeStaleUndo = commitCount();
    const staleUndo = update("eat", {
      schema_version: 1,
      expect: undoAfterFingerprint,
      ops: undoable.parsed.inverse_ops,
    });
    check(album.assertRefusal(staleUndo.parsed, "stale_schema"), "stale Undo fingerprint");
    if (staleUndo.result.status !== 2) fail("stale Undo must exit 2");
    const afterStaleUndo = hashNotes(vaultDir);
    for (const name of Object.keys(beforeStaleUndo)) {
      if (beforeStaleUndo[name] !== afterStaleUndo[name]) fail(`stale Undo changed vault bytes: ${name}`);
    }
    if (commitCount() !== commitsBeforeStaleUndo) fail("stale Undo must not create another commit");
    // The Undo race leaves the external writer's eat.md edit uncommitted.
    // Settle it through vault-sync so later commit-count stanzas start from a
    // clean, synced tree instead of absorbing that edit as a pre-sync commit.
    const settledRace = runBob(bobBin, vaultDir, ["vault-sync"]);
    if (settledRace.status !== 0) fail(`vault-sync after the Undo race failed: ${String(settledRace.stderr || "").slice(0, 300)}`);
    const raceStatus = spawnSync("git", ["status", "--porcelain"], { cwd: vaultDir, encoding: "utf8", timeout: 20_000 });
    if (String(raceStatus.stdout || "").trim()) fail(`vault must be clean after settling the Undo race: ${String(raceStatus.stdout).slice(0, 200)}`);

    const flock = spawnSync("which", ["flock"], { encoding: "utf8", timeout: 5_000 });
    if (flock.status !== 0) {
      process.stdout.write("UNRUN: held-lock session wait skipped (flock unavailable)\n");
    } else {
      const helpers = loadLedgerHelpers();
      const lockFile = path.join(scratch, "bob_sync.lock");
      const holder = spawn("flock", ["-x", lockFile, "sleep", "6"], { stdio: "ignore" });
      await awaitSleep(250);
      const beforeLockCommits = commitCount();
      const envForLock = () => {
        const env = bobEnv(vaultDir);
        env.BOB_VAULT_SYNC_LOCK_FILE = lockFile;
        return env;
      };
      const spawnUpdate = (dryRun) => (stem, envelopeText) => {
        const args = ["albums", "update", stem, "-f", "json", "-i", "-"];
        if (dryRun === true) args.push("-d");
        const result = spawnSync(bobBin, args, {
          encoding: "utf8",
          env: envForLock(),
          timeout: 60_000,
          maxBuffer: 32 * 1024 * 1024,
          input: envelopeText,
        });
        let parsed = null;
        try { parsed = JSON.parse(String(result.stdout || "")); }
        catch {
          return { ok: false, code: "bad-json", message: String(result.stderr || "bad json") };
        }
        return { ok: true, report: parsed };
      };
      const waits = [];
      const session = helpers.createAlbumUpdateSession({
        stem: "eat",
        expect: eat.fingerprint,
        debounceMs: 0,
      }, {
        saveEditors: async () => ({ ok: true }),
        getGeneration: () => 0,
        spawnPreview: spawnUpdate(true),
        spawnApply: spawnUpdate(false),
        onChange: (state) => { if (state.lockWait) waits.push({ ...state.lockWait }); },
      });
      try {
        const fresh = albumFingerprint(bobBin, vaultDir, "eat");
        session.rebase(fresh.fingerprint);
        session.setDraft([{ op: "choice.add", field: "status", label: "HeldLock", position: 0, description: "A held-lock choice." }]);
        await session.previewNow();
        if (session.getState().status !== "preview-ready") {
          fail(`held-lock preview did not ready: ${session.getState().status} ${JSON.stringify(session.getState().refusal)}`);
        }
        const result = session.apply();
        const applied = await result;
        if (!applied || applied.ok !== true || applied.changed !== true) {
          fail(`held-lock apply must succeed after the wait: ${JSON.stringify(applied)}`);
        }
        if (!waits.length) fail("held-lock apply must paint a lock wait");
        if (commitCount() !== beforeLockCommits + 1) {
          fail(`held-lock apply must create exactly one commit, saw ${commitCount() - beforeLockCommits}`);
        }
      } finally {
        try { session.close(); } catch { /* ignore */ }
        try { holder.kill("SIGTERM"); } catch { /* ignore */ }
      }
    }

    const version = spawnSync(bobBin, ["--version"], { encoding: "utf8", timeout: 10_000 });
    process.stdout.write(`offline schema-writer self-test complete (BOB_BIN=${bobBin}; ${String(version.stdout || version.stderr || "").trim()})\n`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function relabeledOk({ result, parsed }) {
  return result.status === 0 && parsed && parsed.ok === true && parsed.changed === true;
}

function main(argv) {
  const list = Array.isArray(argv) ? argv.slice() : [];
  const reparentOnly = list.includes("--reparent-only");
  const args = album.parseArgs(list.filter((token) => token !== "--reparent-only"));
  args.reparentOnly = reparentOnly;
  if (args.help) {
    process.stdout.write(
      [
        "Usage: node scripts/obsidian-album-schema-writer-e2e.cjs [OPTIONS]",
        "",
        "Offline schema-writer acceptance against the real bob writer in an",
        "isolated Git-backed scratch vault. Never launches Obsidian.",
        "",
        "Options:",
        "  -h, --help          Print this help and exit",
        "  -s, --self-test     Run offline checks (no Obsidian needed)",
        "      --reparent-only With --self-test, stop after nested-track reparent",
      ].join("\n") + "\n",
    );
    return;
  }
  if (args.selfTest) {
    return selfTest({ reparentOnly: args.reparentOnly });
  }
  fail("no CDP walkthrough here: real-Obsidian schema-card proof lives in scripts/obsidian-album-ui-e2e.cjs; rerun with -s/--self-test");
}

Promise.resolve(main(process.argv.slice(2))).catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exitCode = 1;
});
