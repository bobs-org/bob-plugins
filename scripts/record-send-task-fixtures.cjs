// Records what `bob` answers for the Send task to… picker, from the scratch
// vault in fixtures/send-task/vault.json, into fixtures/send-task/bob.json.
// Run it after bob's completion rows or merge report change:
//
//   node scripts/record-send-task-fixtures.cjs [path to bob]
//
// It never reads the real vault. The typed text below is the source of truth:
// the picker model decides what to ask bob for each one.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { helpers } = require("./navigation-hotkeys-harness.cjs");

const FIXTURES = path.join(__dirname, "fixtures", "send-task");
const BOB = process.argv[2] || "bob";
const SOURCE = "dev";

// Note -> the text typed after `#`.
const TYPED = {
  dev: [
    "", "futur", "future work", "Future Work", "futre work", "Futre Work", "work",
    "plans", "new thing", "iOS stuff", "C++", "éclair", "tasks", "-ideas",
    '"futur"', '"iOS stu', 'say "hi"', "a\\b", "2026",
  ],
  // Bob offers no row for a quoted title with a `+`.
  sase: ["", "notes", "C++"],
  food: ["ideas"],
  travel: ["ideas"],
  "home/garage": ["shelves"],
  dev_ideas: ["", "git", "gi", "dockr", "Dockr", "plans"],
  dev_empty: ["", "ideas"],
  dev_tools: ["", "git"],
  essay: ["", "cau", "fixs", "fixes"],
  "question/disk_life": ["", "read", "readngs", "notes"],
  "question/doubles": ["ideas"],
  "question/album_names": [""],
};

const MERGES = {
  plain: ["-i", "dev_ideas", "dev:noodle"],
  several: ["-i", "travel", "-s", "Ideas", "dev:noodle", "dev:paper"],
  reading: ["-i", "travel", "-s", "Ideas", "dev:paper"],
  waits: ["-i", "dev_ideas", "dev:waiting"],
  project: ["-i", "travel", "-s", "Ideas", "garden_fence:prj"],
  refused: ["-i", "dev_ideas", "dev:disk"],
  heading: ["-i", "dev", "-s", '"iOS stuff"', "dev:noodle"],
  record: ["-i", "question/disk_life", "dev:noodle"],
  prose: ["-i", "essay", "-s", '"Fixes"', "dev:noodle"],
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "send-task-"));
const vault = path.join(scratch, "vault");
const env = { ...process.env, BOB_DIR: vault };

function bob(args) {
  return new Promise((resolve, reject) => {
    execFile(BOB, args, { env, encoding: "utf8" }, (error, stdout, stderr) => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(error || new Error(`bob ${args.join(" ")}: ${stdout}${stderr}`));
      }
    });
  });
}

async function recordNote(note, typed) {
  const replies = new Map();
  for (const text of typed) {
    const section = helpers.readSendTaskSection(text);
    let selector;
    while ((selector = helpers.nextSendTaskSectionRequest(section, replies)) !== null) {
      const draft = `@${SOURCE}+x > @${note}#${selector}`;
      const reply = await bob([
        "capture-complete", "-b", vault, "-c", String(Buffer.byteLength(draft)),
        "-f", "json", "--", draft,
      ]);
      replies.set(selector, reply);
    }
  }
  return [note, Object.fromEntries(replies)];
}

async function main() {
  const files = JSON.parse(fs.readFileSync(path.join(FIXTURES, "vault.json"), "utf8"));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(vault, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const version = await new Promise((resolve, reject) =>
    execFile(BOB, ["--version"], { env, encoding: "utf8" }, (error, stdout) =>
      error ? reject(error) : resolve(stdout.trim())));
  const [sections, merges] = await Promise.all([
    Promise.all(Object.entries(TYPED).map(([note, typed]) => recordNote(note, typed))),
    Promise.all(Object.entries(MERGES).map(async ([name, args]) => [
      name,
      await bob(["task", "merge", "-d", "-f", "json", ...args]),
    ])),
  ]);
  const out = {
    recorded_from: version,
    typed: TYPED,
    sections: Object.fromEntries(sections),
    merges: Object.fromEntries(merges),
  };
  fs.writeFileSync(path.join(FIXTURES, "bob.json"), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`Recorded ${sections.length} notes and ${merges.length} merges from ${version}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(scratch, { recursive: true, force: true }));
