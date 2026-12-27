#!/usr/bin/env node
// The marks of an agent that waits for another task, in a real Obsidian over a
// scratch vault (docs/agent-waits.md): the task that waits and the task it waits
// for side by side, in Live Preview and Reading view, while the run between them
// fails, is redone and lands. Then the robots on the rows of the links, and what the
// Agent Card says about agents that already started when it asks for changes.
//
//   xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-agent-waits-e2e.cjs --out /tmp/agent-waits-look
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { hands, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const PLAN = [
  "# Plan", "",
  "- [/] #task Fix the parser [[agents/2026/k1|🤖 k1]] ^parser",
  "\t- 🪢 **LINKED FROM:** [[work#^docs]] (starts after) • [[work#^site]] (starts after) • [[work#^news]] (starts after) • [[work#^ferns]] (see)",
  "- [ ] #task Draft the outline ^outline",
  "\t- 🪢 **LINKED FROM:** [[work#^site]] (starts after)",
  "",
].join("\n");
const WORK = [
  "# Work", "",
  "- [ ] #task Write the docs #agent ^docs",
  "\t- 🪢 **LINKS:** starts after [[plan#^parser]]",
  "- [ ] #task Update the site #agent ^site",
  "\t- 🪢 **LINKS:** starts after [[plan#^parser]] • starts after [[plan#^outline]]",
  "- [ ] #task Water the ferns #agent ^ferns",
  "\t- 🪢 **LINKS:** see [[plan#^parser]]",
  "- [/] #task Announce it [[agents/2026/k2|🤖 k2]] ^news",
  "\t- 🪢 **LINKS:** starts after [[plan#^parser]]",
  "",
].join("\n");
const RUN = "agents/2026/k1.md";
const NEXT_RUN = "agents/2026/k2.md";
const agentNote = (state, extra = {}) => `---\n${Object.entries({
  agent: "k1", run: "run-k1", bead: "k1", task: "[[plan#^parser]]", project: "garden", visibility: "private", mode: "direct", origin: "dispatch", request: "k1",
  dispatch_host: "athena", host: "athena", state, state_since: new Date().toISOString(), evidence: 1, content: "agent-authored", ...extra,
}).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n`;
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const STARTED = agentNote("running", {
  agent: "k2", run: "run-k2", bead: "k2", task: "[[work#^news]]", request: "k2", launched_at: minutesAgo(10), observed_at: minutesAgo(0),
});

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  shared.writeNote(dir, "home/.config/bob/config.yml", [
    "agents:", "  writer: athena", "  machines:", "    - { name: athena, label: home server, color: blue }",
    "agent_card:", "  actions: true",
    "relations:", "  successor_labels: [starts after]", "  agent_wait_labels: [starts after]", "stats:", "  bob_path: /bin/false", "",
  ].join("\n"));
  for (const [note, text] of [["plan.md", PLAN], ["work.md", WORK], [RUN, agentNote("running")], [NEXT_RUN, STARTED]]) shared.writeNote(vault, note, text);
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false });
  json("community-plugins.json", ["bob-ledger-tools"]);
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    shared.writeNote(vault, `.obsidian/plugins/bob-ledger-tools/${file}`, fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools", file)));
  }
  shared.seedProfile(profile, fs.realpathSync(vault));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SASE|AI_AGENT|BOB_)/.test(name)));
  Object.assign(env, {
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "home/.config"), XDG_STATE_HOME: path.join(dir, "state"),
    BOB_DIR: vault, BOB_VAULT_SYNC_LOCK_FILE: path.join(dir, "lock"), TMPDIR: "/tmp", DBUS_SESSION_BUS_ADDRESS: "disabled:",
  });
  return { vault, profile, env };
}

// What each open note shows: every mark, after which text, and what every
// `#agent` capsule says about its run.
const SEEN = `Object.fromEntries(app.workspace.getLeavesOfType("markdown").map(({ view }) => {
  const shown = (selector) => Array.from(view.contentEl.querySelectorAll(selector)).filter((el) => el.getClientRects().length);
  return [view.file.path, {
    marks: shown(".bob-agent-wait, .bob-agent-next").map((el) => el.textContent + (el.dataset.bobAgentWaitTone === "amber" ? " (amber)" : "")),
    after: shown(".bob-agent-wait, .bob-agent-next").map((el) => {
      const before = Array.from(el.closest(".cm-line, li").querySelectorAll(".bob-agent-tag-mark, .bob-agent-chip")).filter((other) =>
        other.getClientRects().length && other.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      return before.length ? (before.at(-1).matches(".bob-agent-chip") ? "chip" : "capsule") : "title";
    }),
    sentences: shown(".bob-agent-tag-mark").map((el) => (el.getAttribute("aria-label") || "").split("\\n")[1] || ""),
  }];
}))`;

// The robots on the rows of links, by note: whose task, the state and the machine.
const ROBOTS = `Object.fromEntries(app.workspace.getLeavesOfType("markdown").map(({ view }) => [view.file.path,
  Array.from(view.contentEl.querySelectorAll(".bob-relation-entry .bob-task-link-agent")).filter((el) => el.getClientRects().length).map((el) => {
    const chip = el.previousElementSibling;
    const [mark, beside] = [el, chip].map((node) => node.getBoundingClientRect());
    const off = Math.abs(mark.top + mark.height / 2 - beside.top - beside.height / 2);
    const tag = el.querySelector(".bob-agent-machine-tag");
    return [chip.textContent.replace(/^\\W*|\\s*↗.*$/g, ""), el.dataset.bobAgentState, tag ? tag.dataset.bobAgentMachine : "", off < 2 ? "" : "not level by " + off];
  })]))`;

async function scenarios(client, vault) {
  const pass = (text) => console.log(`PASS ${text}`);
  const shoot = async (name) => {
    // The toggle's toasts cover the rows.
    await client.evaluate('document.querySelectorAll(".notice").forEach((notice) => notice.remove())');
    if (options.out) await shared.capture(client, options.out, name, 1300, "", name);
  };
  const sees = (label, work, plan) => shared.waitFor(client, SEEN, (seen) =>
    JSON.stringify([seen["work.md"]?.marks, seen["plan.md"]?.marks]) === JSON.stringify([work, plan]), label, 15000);
  const run = (state, extra) => shared.writeNote(vault, RUN, agentNote(state, extra));
  const sideBySide = async (mode) => {
    await client.evaluate("app.workspace.detachLeavesOfType('markdown')");
    await shared.openNote(client, "work.md", mode);
    await client.evaluate(`(async () => {
      const leaf = app.workspace.getLeaf("split");
      await leaf.openFile(app.vault.getAbstractFileByPath("plan.md"));
      await leaf.setViewState({ type: "markdown", state: { file: "plan.md", mode: "${mode === "reading" ? "preview" : "source"}", source: false } });
    })()`);
  };
  // Obsidian scrolls to a line it opens and flashes it, but leaves the caret.
  const OPENED = `(() => {
    const { view } = app.workspace.activeLeaf;
    const lit = view.contentEl.querySelector(".is-flashing");
    return [view.file.path, lit ? (lit.closest(".cm-line") || lit).textContent : ""];
  })()`;
  const click = async (selector) => {
    const { x, y } = await client.evaluate(`(() => {
      // The toggle's toast covers the marks.
      for (const notice of document.querySelectorAll(".notice")) notice.remove();
      const el = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((mark) => mark.getClientRects().length);
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await client.call("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    }
  };
  const PARSER = "after “Fix the parser”";
  const OUTLINE = "after “Draft the outline”";

  for (const mode of ["live", "reading"]) {
    run("running");
    await sideBySide(mode);
    const seen = await sees(`${mode}: running`, [PARSER, `${OUTLINE} +1 · not started`], ["↳ 2 agents next", "↳ 1 agent next"]);
    assert.deepEqual(seen["work.md"].after, ["capsule", "capsule"], mode);
    assert.deepEqual(seen["plan.md"].after, ["chip", "title"], mode);
    const will = "Will run on athena (default machine)";
    const sentences = [`${will} after “Fix the parser” lands`, `${will} after “Draft the outline” and 1 more land`, will];
    assert.deepEqual(seen["work.md"].sentences, sentences, mode);
    for (const theme of ["dark", "light"]) {
      await shared.setTheme(client, theme);
      await shoot(`${mode}-running-${theme}`);
    }
    pass(`${mode}: both ends show the wait, each in its place`);

    const stuck = [[`${PARSER} · needs you (amber)`, `${PARSER} +1 · needs you (amber)`], ["↳ 2 agents wait (amber)", "↳ 1 agent next"]];
    const moving = [[PARSER, `${OUTLINE} +1 · not started`], ["↳ 2 agents next", "↳ 1 agent next"]];
    run("failed", { reason: "launch failed" });
    await sees(`${mode}: failed`, ...stuck);
    await shoot(`${mode}-failed`);
    run("failed", { change_request: "r2" });
    await sees(`${mode}: a redo is asked for`, ...moving);
    run("review", { outcome: "partial" });
    await sees(`${mode}: partial`, ...stuck);
    run("review", { outcome: "done" });
    const landed = await sees(`${mode}: landed`, [`${OUTLINE} · not started`], ["↳ 1 agent next"]);
    assert.deepEqual(landed["work.md"].sentences, [will, `${will} after “Draft the outline” lands`, will], mode);
    pass(`${mode}: a failed run turns both amber, a redo waits, landed work clears both`);

    run("failed");
    await sees(`${mode}: failed again`, ...stuck);
    const setPlan = (text) => client.evaluate(`app.vault.modify(app.vault.getAbstractFileByPath("plan.md"), ${JSON.stringify(text)})`);
    await setPlan(PLAN.replace("[/]", "[x]"));
    await sees(`${mode}: checked off`, [`${OUTLINE} · not started`], ["↳ 1 agent next"]);
    await setPlan(PLAN);
    await sees(`${mode}: open again`, ...stuck);
    pass(`${mode}: checking the task off frees the agent`);

    const toggle = () => client.evaluate('app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips"), true');
    await toggle();
    await sees(`${mode}: chips off`, [], []);
    await toggle();
    await sees(`${mode}: chips on`, ...stuck);
    pass(`${mode}: Toggle agent chips hides and shows both marks`);
  }

  // The open note goes from Live Preview to Reading view, then changes on disk.
  await sideBySide("live");
  await client.evaluate('app.commands.executeCommandById("markdown:toggle-preview"), true');
  shared.writeNote(vault, "plan.md", PLAN.replace("[/]", "[x]"));
  await sees("a change after the switch", [`${OUTLINE} · not started`], ["↳ 1 agent next"]);
  shared.writeNote(vault, "plan.md", PLAN);
  pass("a note that changes on disk after a switch to Reading view is read again");

  await sideBySide("live");
  await sees("before the clicks", [`${PARSER} · needs you (amber)`, `${PARSER} +1 · needs you (amber)`], ["↳ 2 agents wait (amber)", "↳ 1 agent next"]);
  await click(".bob-agent-next");
  // Several tasks: the LINKED FROM row under the parser task.
  await shared.waitFor(client, OPENED, ([note, text]) => note === "plan.md" && /LINKED FROM/.test(text), "the row that lists both", 8000);
  await shared.openNote(client, "work.md");
  await shared.waitFor(client, SEEN, (seen) => seen["work.md"]?.marks.length === 2, "the chip", 8000);
  await click(".bob-agent-wait");
  await shared.waitFor(client, OPENED, ([note, text]) => note === "plan.md" && /Fix the parser/.test(text), "the task the chip names", 8000);
  pass("a click opens the other task, or the row that lists several");

  // --- The rows of the links ---
  const PARSER_ROW = (state) => ["Fix the parser", state, "athena", ""];
  const robots = (label, state) => shared.waitFor(client, ROBOTS, (seen) => JSON.stringify([seen["work.md"], seen["plan.md"]]) === JSON.stringify(state ? [
    [PARSER_ROW(state), PARSER_ROW(state), PARSER_ROW(state)],
    [["Write the docs", "requested", "athena", ""], ["Update the site", "requested", "athena", ""], ["Announce it", "running", "athena", ""], ["Update the site", "requested", "athena", ""]],
  ] : [[], []]), label, 15000);
  const heights = () => client.evaluate(`Array.from(document.querySelectorAll(".bob-relation-row, .bob-relation-group")).map((el) => el.getBoundingClientRect().height)`);
  for (const mode of ["live", "reading"]) {
    run("running");
    await sideBySide(mode);
    await robots(`${mode}: robots on both rows`, "running");
    for (const theme of ["dark", "light"]) {
      await shared.setTheme(client, theme);
      await shoot(`${mode}-rows-${theme}`);
    }
    run("failed");
    await robots(`${mode}: the robots follow the run`, "failed");
    const tall = await heights();
    const toggle = () => client.evaluate('app.commands.executeCommandById("bob-ledger-tools:toggle-agent-chips"), true');
    await toggle();
    await robots(`${mode}: no robots while agent chips are off`, "");
    assert.deepEqual(await heights(), tall, `${mode}: a robot makes its row taller`);
    await toggle();
    await robots(`${mode}: robots again`, "failed");
    pass(`${mode}: each end of the link shows the other task's robot, level with its chip`);
  }

  // The caret on a row shows its text, with the robot after the link.
  await shared.openNote(client, "work.md", "live");
  const RAW = `(() => {
    const { view } = app.workspace.activeLeaf;
    return Array.from(view.contentEl.querySelectorAll(".cm-line")).filter((line) => /LINKS/.test(line.textContent) && !line.querySelector(".bob-relation-entry"))
      .map((line) => [line.querySelectorAll(".bob-task-link-agent").length, line.textContent.trim().slice(-20)]);
  })()`;
  await client.evaluate("(() => { const { editor } = app.workspace.activeLeaf.view; editor.focus(); editor.setCursor(3, 12); return true; })()");
  await shared.waitFor(client, RAW, (seen) => seen.length === 1 && seen[0][0] === 1, "one robot on the row that shows as text", 8000);
  await shoot("live-row-as-text");
  await client.evaluate("(() => { app.workspace.activeLeaf.view.editor.setCursor(0, 0); return true; })()");
  pass("the caret shows the row as text and keeps its one robot");

  // --- Asking for changes ---
  const CARD = `(() => {
    const card = document.querySelector(".bob-agent-card");
    const step = document.querySelector(".bob-agent-card-feedback");
    return [card ? card.textContent.slice(0, 2) : "", step ? step.querySelector(".bob-agent-card-feedback-caution")?.textContent || "none" : ""];
  })()`;
  const press = async (key) => {
    for (const type of ["keyDown", "keyUp"]) {
      await client.call("Input.dispatchKeyEvent", { type, key, code: key === "Escape" ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key === "Escape" ? 27 : key.toUpperCase().charCodeAt(0), ...(type === "keyDown" && key.length === 1 ? { text: key } : {}) });
    }
  };
  const caution = async (launched, said, name) => {
    shared.writeNote(vault, NEXT_RUN, STARTED.replace(/launched_at: .*/, `launched_at: ${JSON.stringify(minutesAgo(launched))}`));
    await shared.waitFor(client, `app.metadataCache.getCache(${JSON.stringify(NEXT_RUN)})?.frontmatter?.launched_at`, (at) => Math.abs(Date.now() - Date.parse(at) - launched * 60000) < 60000, "the other run's note", 8000);
    await click(".bob-relation-entry .bob-task-link-agent");
    await shared.waitFor(client, CARD, ([card]) => card === "k1", "the other task's Agent Card", 8000);
    await press("r");
    await shared.waitFor(client, CARD, ([, step]) => step === said, `the step says: ${said}`, 8000);
    for (const theme of name ? ["dark", "light"] : []) {
      await shared.setTheme(client, theme);
      await shoot(`${name}-${theme}`);
    }
    await press("Escape");
    await press("Escape");
    await shared.waitFor(client, CARD, ([card, step]) => !card && !step, "the card closes", 8000);
  };
  run("review", { outcome: "done", launched_at: minutesAgo(60), ended_at: minutesAgo(30) });
  await shared.waitFor(client, ROBOTS, (seen) => seen["work.md"]?.length === 3 && seen["work.md"].every(([, state]) => state === "review"), "the run is over", 8000);
  await caution(10, "1 agent already started from this work · it won't see the redo", "redo-caution");
  await caution(45, "none");
  pass("a click opens the other agent's card, and asking for changes says who already started");
}

async function main() {
  const scratch = createScratch({ prefix: "bob-agent-waits-e2e-" });
  const files = fixture(scratch.dir);
  const errors = [];
  let child;
  let client;
  let success = false;
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Error(reason)); });
  stopped.catch(() => {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => stop(`Stopped by ${name}`));
  const stage = (label, ms, work) => Promise.race([shared.withTimeout(work(), ms, label), stopped]);
  try {
    client = await stage("open the scratch vault", 60000, async () => {
      const port = await shared.freePort();
      child = spawn(process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian", [
        "--no-sandbox", "--password-store=basic", `--user-data-dir=${files.profile}`,
        `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", files.vault,
      ], { cwd: files.vault, detached: true, stdio: "ignore", env: files.env });
      child.once("error", (error) => stop(error.message));
      return (await shared.selectTarget(port, files.vault, () => child.exitCode == null)).client;
    });
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await stage("enable the plugin", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, 'Boolean(app.plugins.plugins["bob-ledger-tools"])', Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 1300, 500);
      await shared.collapseSidebars(client);
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
    });
    await stage("the scenarios", 90000, () => scenarios(client, files.vault));
    for (const [note, text] of [["plan.md", PLAN], ["work.md", WORK]]) {
      assert.equal(fs.readFileSync(path.join(files.vault, note), "utf8"), text, `${note} changed`);
    }
    assert.deepEqual(errors, []);
    console.log("PASS the task notes are untouched and nothing threw");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 1300, "", "failure").catch(() => {});
    if (client) console.error("seen:", JSON.stringify(await client.evaluate(SEEN).catch(() => null)), errors);
    throw error;
  } finally {
    client?.close();
    try {
      await stopGroup(child, { marker: files.profile });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
