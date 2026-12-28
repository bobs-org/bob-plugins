// Records what `bob` answers for the Send task to… picker, from the scratch
// vault in fixtures/send-task/vault.json, into fixtures/send-task/bob.json.
// Run it after bob's completion rows, merge or demotion reports change:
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

// The notes whose tasks `+` lists.
const TASKS = ["dev", "garden", "garden_fence", "sase", "dev_ideas", "dev_empty", "essay"];

// Task -> the text typed after its `#`.
const DRAWERS = {
  "garden:beds": ["", "sho", "shops", "Sho", '"Sho"', "tools", "paint"],
  "dev:noodle": [""],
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
  task: ["-i", "garden:beds", "dev:noodle"],
  drawer: ["-i", "garden:beds", "-D", "SHOPS", "dev:noodle"],
  new_drawer: ["-i", "garden:beds", "-D", "PAINT", "dev:noodle"],
  task_waits: ["-i", "garden:beds", "dev:disk"],
  task_today: ["-i", "garden:beds", "garden:water"],
  task_project: ["-i", "garden:beds", "garden_fence:prj"],
  note_bullet: ["-i", "dev_ideas:old", "dev:noodle"],
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "send-task-"));
const vault = path.join(scratch, "vault");
// Today is the one day note of the vault.
const env = { ...process.env, BOB_DIR: vault, BOB_NOW: "2026-12-24 12:00:00" };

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

function complete(draft, options = []) {
  return bob([
    "capture-complete", ...options, "-b", vault, "-c", String(Buffer.byteLength(draft)),
    "-f", "json", "--", draft,
  ]);
}

async function recordNote(note, typed) {
  const replies = new Map();
  for (const text of typed) {
    const section = helpers.readSendTaskSection(text);
    let selector;
    while ((selector = helpers.nextSendTaskSectionRequest(section, replies)) !== null) {
      replies.set(selector, await complete(`@${SOURCE}+x > @${note}#${selector}`));
    }
  }
  return [note, Object.fromEntries(replies)];
}

async function recordDrawers(task, typed) {
  const replies = new Map();
  for (const text of typed) {
    const { selector } = helpers.readSendTaskSection(text);
    const draft = `@${SOURCE}+x > @${task.replace(":", "+")}#${selector}`;
    replies.set(selector, await complete(draft));
  }
  return [task, Object.fromEntries(replies)];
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
  const [sections, tasks, drawers, merges, demotions] = await Promise.all([
    Promise.all(Object.entries(TYPED).map(([note, typed]) => recordNote(note, typed))),
    Promise.all(TASKS.map(async (note) => [note, await complete(`@${note}+`, ["-a"])])),
    Promise.all(Object.entries(DRAWERS).map(([task, typed]) => recordDrawers(task, typed))),
    Promise.all(Object.entries(MERGES).map(async ([name, args]) => [
      name,
      await bob(["task", "merge", "-d", "-f", "json", ...args]),
    ])),
    Promise.all(["task", "task_waits", "task_today", "task_project"].map(async (name) => [
      name,
      await bob(["task", "demote", "-d", "-f", "json", ...MERGES[name]]),
    ])),
  ]);
  const out = {
    recorded_from: version,
    typed: TYPED,
    sections: Object.fromEntries(sections),
    tasks: Object.fromEntries(tasks),
    drawers: Object.fromEntries(drawers),
    merges: Object.fromEntries(merges),
    demotions: Object.fromEntries(demotions),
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
