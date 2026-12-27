// Performance for the marks of agents that wait for another task, on the
// budgets of test-ledger-tools-task-link-agent-marks-performance.cjs: a
// 1,000-line note with 200 waiting tasks, and 200 more in other notes that
// wait for tasks of this one. Scrolling and moving the caret must cost nothing.
const assert = require("node:assert/strict");
const test = require("node:test");
const { agentNote, helpers: h, makeWaitsEnv } = require("./agent-waits-harness.cjs");

const TASKS = 200;
const each = (make) => Array.from({ length: TASKS }, (_, i) => make(i)).join("\n");
const note = [
  each((i) => `- [/] #task Fix part ${i} [[agents/2026/k${i % 5}|🤖 k${i % 5}]] ^a${i}\n\t- detail ${i}`),
  each((i) => `- [ ] #task Write part ${i} #agent ^b${i}\n\t- detail ${i}\n\t- 🪢 **LINKS:** starts after [[plan#^p${i}]]`),
].join("\n");
const notes = {
  "note.md": note,
  "plan.md": each((i) => `- [ ] #task Plan part ${i} ^p${i}`),
  "work.md": each((i) => `- [ ] #task Test part ${i} #agent ^c${i}\n\t- 🪢 **LINKS:** starts after [[note#^a${i}]]`),
  ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`agents/2026/k${i}.md`, agentNote("running")])),
};

const cpuMs = () => { const used = process.cpuUsage(); return (used.user + used.system) / 1000; };
function bestOf(times, run) {
  let best = Infinity;
  for (let i = 0; i < times; i += 1) {
    const started = cpuMs();
    run(i);
    best = Math.min(best, cpuMs() - started);
  }
  return best;
}

test("waiting marks hold the keystroke and refresh budgets, and scrolling costs nothing", async (t) => {
  const env = await makeWaitsEnv(notes);
  const { plugin } = env;
  const pane = env.pane("note.md").focus();
  await env.settle();
  assert.equal(pane.marks().length, 2 * TASKS);

  const marks = pane.set();
  pane.dispatch({ selection: { anchor: 40 } });
  assert.equal(pane.set(), marks, "a caret move rebuilds nothing");

  // One typed character, beyond the note's shared model, which the capsules on
  // the page need anyway.
  const typed = Array.from({ length: 20 }, (_, i) => {
    const { state } = pane.view.state.update({ changes: { from: 20, insert: "x".repeat(i + 1) } });
    h.agentRequestsForDoc(state.doc);
    return state;
  });
  const typeMs = bestOf(20, (i) => assert.equal(plugin.buildAgentWaitDecorations(typed[i]).size, 2 * TASKS));
  t.diagnostic(`keystroke ${typeMs.toFixed(1)}ms`);
  assert.ok(typeMs < 25, `a keystroke took ${typeMs.toFixed(1)}ms`);

  // Everything again, as after a change to some agent's note.
  const refreshMs = bestOf(5, () => {
    plugin.agentWaitsEpoch += 1;
    assert.equal(plugin.refreshAgentWaits(), false, "nothing to repaint");
  });
  t.diagnostic(`refresh ${refreshMs.toFixed(1)}ms`);
  assert.ok(refreshMs < 100, `a refresh took ${refreshMs.toFixed(1)}ms`);
});
