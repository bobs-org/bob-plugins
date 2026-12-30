// The shared agent-ID index and ranker (014e twin) against bob-cli's vectors.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { agentIdVault } = require("./task-agent-ids-harness.cjs");

const ROOT = path.join(__dirname, "..");
const TWIN = "014e-task-agent-ids-twin.js";
const PLUGINS = ["block-id-prompt", "bob-navigation-hotkeys"];
const FIXTURE = path.join(__dirname, "fixtures", "task_agent_ids", "vectors.json");
const vectors = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const prompt = require("./block-id-prompt-harness.cjs").helpers;
const nav = require("./navigation-hotkeys-harness.cjs").helpers;

test("the twin is byte-identical, listed after its helpers, and bundled", () => {
  const read = (plugin) => fs.readFileSync(path.join(ROOT, "plugins", plugin, "src", TWIN), "utf8");
  const canonical = read(PLUGINS[0]);
  for (const plugin of PLUGINS) {
    assert.equal(read(plugin), canonical, `${plugin} copy drifted`);
    const files = JSON.parse(fs.readFileSync(path.join(ROOT, "plugins", plugin, "src", "fragments.json"), "utf8"));
    for (const helper of ["011-shared-config-snapshot-twin.js", "014a-agent-links-twin.js"]) {
      assert.ok(files.includes(helper) && files.indexOf(helper) < files.indexOf(TWIN), `${plugin}: ${helper} first`);
    }
    const bundle = fs.readFileSync(path.join(ROOT, "plugins", plugin, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${TWIN} ----\n${canonical}`), `${plugin} bundle is stale`);
  }
});

test("the vectors match bob-cli's, byte for byte", { skip: BOB_CLI_SKIP }, () => {
  assert.ok(fs.readFileSync(FIXTURE).equals(fs.readFileSync(bobCliFixturePath("task_agent_ids", "vectors.json"))));
});

for (const [plugin, helpers] of [["block-id-prompt", prompt], ["bob-navigation-hotkeys", nav]]) {
  test(`${plugin} collects every vector's agent IDs`, () => {
    for (const { name, folder, files, tasks } of vectors.ids) {
      const vault = agentIdVault(files);
      const index = new helpers.TaskAgentIdIndex(vault.app, () => folder).refresh();
      for (const task of tasks) {
        const ids = index.agentIdsForTask({
          path: task.path,
          blockId: task.block_id,
          rawLine: files[task.path].split("\n")[task.line - 1],
        });
        assert.deepEqual(ids, task.agent_ids, `${name}: ${task.path}:${task.line}`);
      }
    }
  });

  test(`${plugin} ranks every vector's term`, () => {
    for (const { id, term, score } of vectors.ranks) {
      assert.equal(helpers.taskAgentIdScore(id, term), score || 0, `${term} against ${id}`);
    }
  });

  test(`${plugin} reads a whole query term by term once it names an ID`, () => {
    const fields = ["cap the queue"];
    const rank = (text) => (fields.some((field) => field.includes(text)) ? 0 : null);
    const match = (query, ids = ["sase-281", "1mx--code"]) => helpers.matchTaskAgentQuery(ids, query, rank);
    assert.deepEqual(match("the queue"), { strong: 0, rank: 0, agent: null });
    assert.deepEqual(match("sase-281"), { strong: 6, rank: 0, agent: { id: "sase-281", start: 0, end: 8 } });
    assert.deepEqual(match("queue 281 cap"), { strong: 0, rank: 0, agent: { id: "sase-281", start: 5, end: 8 } });
    assert.equal(match("sase-281 zebra"), null);
    assert.equal(match("queue cap"), null, "a query that names no ID keeps the picker's own answer");
    assert.equal(match("sase-281", []), null);
    assert.deepEqual(match("🤖 the queue"), { strong: 0, rank: 0, agent: null });
    assert.equal(match("sase-281-x"), null);
    assert.deepEqual(match("1mx--code.f1").agent, { id: "1mx--code", start: 0, end: 9 });
  });

  test(`${plugin} keeps an index current and says so once`, () => {
    const files = {
      "sase.md": "- [ ] #task Cap ^cap\n",
      "agents/2026/k3.md": '---\nagent: k3\nbead: sase-281\ntask: "[[sase#^cap]]"\n---\n',
    };
    const vault = agentIdVault(files);
    const plugin_ = { app: vault.app, registerEvent: vault.registerEvent };
    const index = helpers.openTaskAgentIdIndex(plugin_);
    assert.equal(helpers.openTaskAgentIdIndex(plugin_), index, "one index per plugin");
    const cap = { path: "sase.md", blockId: "cap", rawLine: "- [ ] #task Cap ^cap" };
    let heard = 0;
    const stop = index.subscribe(() => { heard += 1; });
    index.subscribe(() => { throw new Error("a broken picker"); });
    assert.deepEqual(index.agentIdsForTask(cap), ["sase-281", "k3"]);

    vault.write("agents/2026/k3.md", '---\nagent: k3\nbead: sase-300\ntask: "[[sase#^cap]]"\n---\n');
    assert.deepEqual(index.agentIdsForTask(cap), ["sase-300", "k3"]);
    assert.equal(heard, 1);
    vault.write("agents/2026/k3.md", '---\nagent: k3\nbead: sase-300\nstate: done\ntask: "[[sase#^cap]]"\n---\n');
    vault.write("sase.md", "- [ ] #task Cap it ^cap\n");
    assert.equal(heard, 1, "a change that names no ID is quiet");

    vault.rename("agents/2026/k3.md", "agents/2026/k9.md");
    assert.deepEqual(index.agentIdsForTask(cap), ["sase-300", "k3", "k9"]);
    vault.write("other/sase.md", "a second note of that name\n");
    assert.deepEqual(index.agentIdsForTask(cap), ["sase-300", "k3", "k9"], "a root note wins its bare name");
    vault.remove("agents/2026/k9.md");
    assert.deepEqual(index.agentIdsForTask(cap), []);
    const before = heard;
    stop();
    vault.write("agents/2026/k3.md", '---\nagent: k3\ntask: "[[sase#^cap]]"\n---\n');
    assert.equal(heard, before);
    assert.deepEqual(index.agentIdsForTask(cap), ["k3"]);
  });

  test(`${plugin} never throws, and falls back to the line's own link`, () => {
    const line = "- [ ] #task Cap [[agents/2026/sase-281|🤖 sase-281]] ^cap";
    const broken = {
      vault: { getMarkdownFiles() { throw new Error("no vault"); } },
      metadataCache: { getFileCache() { throw new Error("no cache"); } },
    };
    for (const app of [null, {}, broken]) {
      const index = new helpers.TaskAgentIdIndex(app).attach({ registerEvent() {} }).refresh();
      assert.deepEqual(index.agentIdsForTask({ path: "sase.md", blockId: "cap", rawLine: line }), ["sase-281"]);
      assert.deepEqual(index.agentIdsForTask(), []);
    }
    const vault = agentIdVault({ "agents/2026/sase-281.md": '---\nbead: sase-1\n---\n' });
    vault.app.metadataCache.getFileCache = () => null;
    const unindexed = new helpers.TaskAgentIdIndex(vault.app).refresh();
    assert.deepEqual(unindexed.agentIdsForTask({ path: "sase.md", blockId: "cap", rawLine: line }), ["sase-281"]);
  });

  test(`${plugin} reads the folder from bob's config`, () => {
    const read = (parsed) => helpers.taskAgentFolder({
      configPath: "/x/config.yml",
      fsModule: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "x" },
      parseYaml: () => parsed,
    });
    assert.equal(read({ agents: { folder: " runs/bots/ " } }), "runs/bots");
    assert.equal(read({ agents: { folder: 7 } }), "agents");
    assert.equal(read(null), "agents");
  });
}
