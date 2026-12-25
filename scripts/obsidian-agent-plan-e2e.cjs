#!/usr/bin/env node
// The Agent Card's plan reader in a real Obsidian, over a scratch vault and a
// stub gateway on loopback. Keys and clicks go through the debugger.
//
//   xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-agent-plan-e2e.cjs --out /tmp/agent-plan-look
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { CTRL, hands, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");
const { gateBody, planFile } = require("./agent-plan-harness.cjs");

const SHIFT = 8;
const TOKEN = "e2e-device-token-never-on-screen";
const SLOW_MS = 15000;
const PROPERTIES = `---
tier: tale
title: Validate imports before replacing data
goal: A bad row leaves the previous dataset in place.
size: small
decisions:
  on_error:
    ask: What happens when a row fails?
    choices:
      abort: Abort and keep the old data
      skip: Skip the row and report it
    default: abort
    why: Readers never see half an import.
  receipt:
    ask: Post a receipt when an import succeeds?
    default: false
---
`;
const READING = `
# Validate imports before replacing data

Validate every row in a staging table first. A naïve swap 🌱 loses the old rows.

> [!decision] on_error = abort
> Stop at the first failed row and keep the old data.

> [!decision] on_error = skip
> Load the good rows, and list the bad ones at the end.

> [!decision] receipt
> A successful import posts one line with the row count.

| File | Change |
| --- | --- |
| \`import/stage.rs\` | Write rows to a staging table |

${Array.from({ length: 6 }, (_, at) => `## Part ${at + 1}\n\n${"One bad row leaves the old dataset in place. ".repeat(14)}\n`).join("\n")}`;
// Everything here runs or loads something when Obsidian draws it.
const live = (url) => `
# Live content

\`\`\`dataviewjs
window.planCodeRan = "dataviewjs";
\`\`\`

An embed ![[Other note]] and an image ![pixel](${url}/leak/image.png).

<img src="${url}/leak/html.png" onerror="window.planCodeRan = 'onerror'">

<iframe src="${url}/leak/frame.html"></iframe>

A [link](obsidian://open?vault=x) and a [page](${url}/leak/page).
`;

const RUNS = ["reader", "inert", "slow", "feedback"];
const TASKS = ["# Work", "", ...RUNS.map((id) => `- [?] #task Import ${id} [[agents/2026/plan-${id}|🤖 plan-${id}]] ^${id}`), ""].join("\n");
const agentNote = (id) => `---
type: "[[agent]]"
parent: "[[work]]"
agent: plan-${id}
run: run-${id}
task: "[[work#^${id}]]"
project: imports
mode: plan
origin: dispatch
request: run-${id}
state: needs_you
state_since: "2026-12-23T19:05:00+00:00"
host: athena
launched_at: "2026-12-23T18:33:00+00:00"
reason: plan approval
gate_id: gate-${id}
evidence: 0
content: agent-authored
---
`;

// One gate per run. Each request is logged; \`leaks\` holds any the card has no
// reason to make.
async function startGateway() {
  const log = [];
  const leaks = [];
  const answered = new Set();
  const plans = {};
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const reply = (status, type, body) => response.writeHead(status, { "Content-Type": type }).end(body);
      const json = (status, body) => reply(status, "application/json", JSON.stringify(body));
      const [, kind, id] = /^\/api\/v1\/(notifications|attachments|actions\/gate)\/(?:gate|plan)-(\w+)$/.exec(request.url) || [];
      if (!kind || !plans[id]) {
        leaks.push(request.url);
        return json(404, {});
      }
      const entry = { kind, id, at: Date.now(), body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null };
      log.push(entry);
      if (request.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { code: "unauthorized" });
      if (kind === "attachments") return reply(200, "text/markdown", plans[id]);
      if (kind === "notifications") {
        const gate = `gate-${id}`;
        return json(200, gateBody({
          notes: ["Tale ready for review: validate_imports.md", "2 decisions · 🧠 0"], notification: { id: gate }, identity: { notification_id: gate },
          gate_id: `req-${id}`, state: answered.has(id) ? "already_handled" : "available",
          attachments: [planFile({ token: `plan-${id}`, byte_size: Buffer.byteLength(plans[id]) })],
        }));
      }
      answered.add(id);
      if (id === "slow") await shared.sleep(SLOW_MS);
      entry.took = Date.now() - entry.at;
      return json(200, { schema_version: 6, ok: true });
    });
  });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const id of RUNS) plans[id] = PROPERTIES + (id === "inert" ? live(url) : READING);
  const of = (id) => log.filter((entry) => entry.id === id);
  return { url, plans, leaks, of, close: () => { server.closeAllConnections(); server.close(); } };
}

function fixture(dir, url) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  shared.writeNote(dir, "home/.config/bob/config.yml", `agent_card:\n  gateway_answers: true\n  gateway_url: ${url}\nstats:\n  bob_path: /bin/false\n`);
  shared.writeNote(vault, "work.md", TASKS);
  shared.writeNote(vault, "Other note.md", "Embedded words.\n");
  shared.writeNote(vault, "control.md", live(url));
  for (const id of RUNS) shared.writeNote(vault, `agents/2026/plan-${id}.md`, agentNote(id));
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

// What a person sees of the card and the reader.
const LOOK = `(() => {
  const modal = document.querySelector(".modal.bob-agent-card-modal");
  if (!modal) return null;
  const all = (selector) => Array.from(modal.querySelectorAll(selector)).filter((el) => el.getClientRects().length);
  const text = (selector) => all(selector).map((el) => el.textContent).join(" | ");
  const page = modal.querySelector(".bob-agent-plan-page");
  const at = document.activeElement;
  return {
    reading: modal.classList.contains("is-reading"), row: text(".bob-agent-plan-row-facts"), read: text(".bob-agent-plan-read"),
    cardAnswers: all(".bob-agent-gateway-button").map((el) => el.textContent), gate: text(".bob-agent-gateway-body"),
    buttons: all(".bob-agent-plan-button").map((el) => (el.disabled ? "off: " : "") + el.textContent),
    status: text(".bob-agent-plan-status"), scroll: page ? page.scrollTop : 0, room: page ? page.scrollHeight - page.clientHeight : 0, height: page ? page.clientHeight : 0,
    selected: Array.from(modal.querySelectorAll("[data-decision].is-selected"), (el) => el.dataset.decision + "=" + el.dataset.branch),
    feedback: (modal.querySelector(".bob-agent-plan-feedback") || {}).value,
    focus: ["bob-agent-plan-page", "bob-agent-plan-feedback", "bob-agent-plan-read", "bob-agent-card"].find((name) => at.classList.contains(name)) || at.className,
  };
})()`;

async function scenarios(client, gateway) {
  const { press, type } = hands(client);
  const look = (label, test = Boolean, ms = 8000) => shared.waitFor(client, LOOK, (card) => Boolean(card && test(card)), label, ms);
  const closed = () => shared.waitFor(client, LOOK, (card) => card === null, "the card to close", 8000);
  const click = async (selector, text = "") => {
    const point = await client.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((node) => node.textContent.includes(${JSON.stringify(text)}) && node.getClientRects().length);
      if (!el) return null;
      el.scrollIntoView({ block: "nearest" });
      const box = el.getBoundingClientRect();
      const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      const top = document.elementFromPoint(at.x, at.y);
      return el === top || el.contains(top) ? at : { covered: top && top.className };
    })()`);
    assert.ok(point && point.x !== undefined, `${selector} ${text}: ${JSON.stringify(point)}`);
    for (const kind of ["mousePressed", "mouseReleased"]) await client.call("Input.dispatchMouseEvent", { type: kind, button: "left", clickCount: 1, ...point });
  };
  // The chip in the task line opens the card, as it does for a person.
  const open = async (id) => {
    const chip = `.cm-line .bob-agent-chip`;
    const at = RUNS.indexOf(id);
    await shared.waitFor(client, `document.querySelectorAll(${JSON.stringify(chip)}).length`, (count) => count === RUNS.length, "the agent chips", 10000);
    await client.evaluate(`document.querySelectorAll(${JSON.stringify(chip)}).forEach((el, index) => { el.id = "e2e-chip-" + index; })`);
    await click(`#e2e-chip-${at}`);
    return look(`the plan on card ${id}`, ({ row, read }) => /2 decisions to review/.test(row) && /Read plan/.test(read));
  };
  const shoot = async (name) => {
    if (!options.out) return;
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      await shared.capture(client, options.out, `${name}-${theme}`, 1280, theme, name);
    }
    await shared.setTheme(client, "light");
  };
  // Obsidian's own close button must not cover part of the card.
  const clearOfClose = async (label, selector) => {
    const found = await client.evaluate(`(() => {
      const modal = document.querySelector(".modal.bob-agent-card-modal");
      const boxes = [".modal-header-button, .modal-close-button", ${JSON.stringify(selector)}].map((name) => modal.querySelector(name)?.getBoundingClientRect());
      if (!boxes.every(Boolean)) return "missing: " + boxes;
      const [close, part] = boxes;
      const overlap = close.left < part.right && part.left < close.right && close.top < part.bottom && part.top < close.bottom;
      return overlap ? JSON.stringify(boxes) : "clear";
    })()`);
    assert.equal(found, "clear", `the close button and ${label}`);
  };
  const pass = (text) => console.log(`PASS ${text}`);
  const sent = (id) => gateway.of(id).filter(({ kind }) => kind === "actions/gate").map(({ body }) => body);
  const values = { decision_on_error: "skip", decision_receipt: false };

  // The compact card, then the reader by key and by click.
  let card = await open("reader");
  assert.deepEqual(card.cardAnswers, ["Reject", "Send Feedback"], "a plan with decisions is approved only in the reader");
  await clearOfClose("the state", ".bob-agent-card-pill");
  await shoot("card");
  await press("p");
  card = await look("the reader by key", ({ reading }) => reading);
  assert.equal(card.focus, "bob-agent-plan-page");
  assert.deepEqual(card.buttons, ["Tale · 2 decisions at their defaults", "Reject", "Send Feedback"]);
  assert.deepEqual(card.selected, ["on_error=abort"]);
  await clearOfClose("the reader's header", ".bob-agent-plan-side-name");
  // Obsidian styles paragraphs of its own, which must not reach these.
  const layout = await client.evaluate(`(() => {
    const page = document.querySelector(".bob-agent-plan-page");
    const left = (selector) => Math.round(page.querySelector(selector).getBoundingClientRect().left);
    return { edges: [".bob-agent-plan-title", ".bob-snapshot-inert", "details"].map(left), above: getComputedStyle(page.querySelector(".bob-snapshot-inert-callout-title")).marginTop };
  })()`);
  assert.equal(new Set(layout.edges).size, 1, "the parts of the page line up: " + layout.edges);
  assert.equal(layout.above, "0px", "a passage's title sits at its top");
  await shoot("reader");
  await shared.setViewport(client, 760, 800); // One column, with the review under the plan.
  await clearOfClose("the plan's title", ".bob-agent-plan-title");
  await shoot("reader-narrow");
  await shared.setViewport(client, 1280, 800);
  await press("p");
  card = await look("the card again", ({ reading }) => !reading);
  assert.equal(card.focus, "bob-agent-plan-read");
  await click(".bob-agent-plan-read");
  await look("the reader by click", ({ reading, focus }) => reading && focus === "bob-agent-plan-page");
  pass("Read plan opens by key and by click, and p goes back to the card");

  card = await look("a page that scrolls", ({ room }) => room > 600);
  assert.equal(card.scroll, 0);
  await press("j");
  await press("j");
  await press("k");
  await look("one step down", ({ scroll }) => scroll === 80);
  await press(" ");
  await look("one screen more", ({ scroll, height }) => Math.abs(scroll - 80 - 0.9 * height) <= 1);
  await press(" ", SHIFT);
  await look("back up a screen", ({ scroll }) => scroll === 80);
  await press("k");
  await press("y");
  await look("the copy notice", ({ status }) => status === "Markdown copied.");
  assert.equal(await client.evaluate("navigator.clipboard.readText()"), gateway.plans.reader);
  pass("j, k, and Space scroll, and y copies the exact Markdown");

  await click(".bob-agent-plan-choice", "Skip the row and report it");
  card = await look("the changed decision", ({ buttons }) => buttons[0] === "Tale · 1 of 2 decisions changed");
  assert.deepEqual(card.selected, ["on_error=skip"]);
  await shoot("reader-changed");
  pass("a changed decision updates the approve button and its passage");

  // Esc and Ctrl+[ go through Obsidian's own scope; q does not type here.
  for (const [name, key, modifiers] of [["Escape", "Escape", 0], ["Ctrl+[", "[", CTRL]]) {
    if (!(await client.evaluate(LOOK))) await open("reader");
    if (!(await client.evaluate(LOOK)).reading) await press("p");
    await look(`the reader before ${name}`, ({ reading }) => reading);
    await click(".bob-agent-plan-feedback");
    await look("the feedback box", ({ focus }) => focus === "bob-agent-plan-feedback");
    await type("jkpqy ");
    await press("q");
    card = await look("the letters as text", ({ feedback }) => feedback.endsWith("jkpqy q"));
    assert.ok(card.reading, "letters in the box are only text");
    await press(key, modifiers);
    await look(`${name} leaves the box`, ({ reading, focus }) => reading && focus === "bob-agent-plan-page");
    await press(key, modifiers);
    card = await look(`${name} leaves the reader`, ({ reading }) => !reading);
    assert.match(card.row, /unsent feedback/);
    await press(key, modifiers);
    await closed();
  }
  assert.equal(sent("reader").length, 0);
  pass("Esc and Ctrl+[ close the box, the reader, and the card, one at a time");

  // The plan made of live content, with a control that proves the traps work.
  await client.evaluate(`(() => {
    const plugin = app.plugins.plugins["bob-ledger-tools"];
    plugin.registerMarkdownCodeBlockProcessor("dataviewjs", () => { window.planCodeRan = "processor"; });
  })()`);
  const loads = [];
  client.on("Network.requestWillBeSent", ({ request }) => { if (/^https?:/.test(request.url)) loads.push(request.url); });
  await client.call("Network.enable");
  await open("inert");
  await press("p");
  await look("the inert reader", ({ reading }) => reading);
  const drawn = await client.evaluate(`(() => {
    const page = document.querySelector(".bob-agent-plan-page");
    return { text: page.textContent, live: Array.from(page.querySelectorAll("a, img, iframe, script, .internal-embed, .block-language-dataviewjs"), (el) => el.outerHTML.slice(0, 80)) };
  })()`);
  for (const words of ['window.planCodeRan = "dataviewjs";', "Other note", "/leak/image.png", "onerror=", "<iframe", "obsidian://open?vault=x", "/leak/page"]) {
    assert.ok(drawn.text.includes(words), `the page does not show ${words}`);
  }
  assert.deepEqual(drawn.live, []);
  await shoot("inert");
  await shared.sleep(1000);
  assert.deepEqual([gateway.leaks, loads, await client.evaluate("window.planCodeRan || null")], [[], [], null]);
  assert.deepEqual(gateway.of("inert").map(({ kind }) => kind), ["notifications", "attachments"]);
  await press("q");
  await press("q");
  await closed();
  await shared.openNote(client, "control.md", "reading");
  await shared.waitFor(client, "window.planCodeRan || null", Boolean, "the control: Obsidian runs the same code block", 8000);
  for (const end = Date.now() + 8000; !gateway.leaks.length && Date.now() < end;) await shared.sleep(100);
  assert.ok(gateway.leaks.some((url) => url.startsWith("/leak/")), "the control: Obsidian loads the same image");
  await client.call("Network.disable");
  await shared.openNote(client, "work.md");
  pass("live content in a plan is text: no request and no code, while Obsidian's own view runs both");

  // Feedback by keyboard, with the decision that was on screen.
  await open("feedback");
  await click(".bob-agent-gateway-button", "Send Feedback");
  await look("the reader at its feedback box", ({ reading, focus }) => reading && focus === "bob-agent-plan-feedback");
  await click(".bob-agent-plan-choice", "Skip the row and report it");
  await click(".bob-agent-plan-feedback");
  await type("Please keep the old data — ✅");
  await press("Enter", CTRL);
  await closed();
  assert.equal(await client.evaluate(LOOK), null, "a confirmed answer closes the card");
  const [{ selected_option_ids: picked, feedback, option_inputs: inputs }, ...more] = sent("feedback");
  assert.deepEqual([picked, feedback, inputs, more.length], [["feedback"], "Please keep the old data — ✅", { feedback: values }, 0]);
  pass("Ctrl+Enter sends the feedback with the values on screen");

  // An approval that outlasts the old ten-second limit. The stub marks the
  // gate handled immediately and replies after 15 seconds; the reader stays
  // locked until the reply, then the window closes.
  await open("slow");
  await press("p");
  await look("the reader", ({ reading }) => reading);
  await click(".bob-agent-plan-choice", "Skip the row and report it");
  await look("the changed decision", ({ buttons }) => buttons[0] === "Tale · 1 of 2 decisions changed");
  await click(".bob-agent-plan-button", "Tale");
  const seen = [];
  for (const end = Date.now() + SLOW_MS + 10000; Date.now() < end;) {
    const card = await client.evaluate(LOOK);
    if (card === null) break;
    const { status, gate, buttons } = card;
    if (status !== seen.at(-1)) {
      seen.push(status);
      if (/still working/.test(status)) await shoot("slow");
    }
    assert.doesNotMatch(status + gate, /disconnected|problem|expired/i);
    assert.ok(buttons.every((button) => button.startsWith("off: ")), "the answers stay locked: " + buttons);
    await shared.sleep(200);
  }
  assert.deepEqual(seen.filter(Boolean), ["Answering…", "SASE is still working. You can close this card."]);
  await closed();
  assert.equal(await client.evaluate(LOOK), null);
  const [approval, ...again] = sent("slow");
  assert.deepEqual([approval.selected_option_ids, approval.option_inputs, again.length], [["approve", "commit"], { approve: values, commit: values }, 0]);
  assert.ok(gateway.of("slow").find(({ kind }) => kind === "actions/gate").took >= SLOW_MS);
  pass("a 15-second approval sends the values on screen once and never reads as an outage");
}

// Every file in the vault but Obsidian's own settings, by path and content.
const secretsIn = (root) => fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.parentPath.includes("/plugins/bob-ledger-tools") || entry.name === "data.json")
  .map((entry) => path.join(entry.parentPath, entry.name))
  .filter((file) => { const text = fs.readFileSync(file, "utf8"); return text.includes(TOKEN) || text.includes("staging table first"); });

async function main() {
  const scratch = createScratch({ prefix: "bob-agent-plan-e2e-" });
  const gateway = await startGateway();
  const files = fixture(scratch.dir, gateway.url);
  const before = shared.markdownFilesHash(files.vault);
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
      await shared.setViewport(client, 1280, 800);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
      // Trusting plugins leaves Settings open, in a window that would get the card.
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
      // As after pairing: the token lives in this device's local storage only.
      const row = { version: 1, url: gateway.url, deviceId: "e2e", displayName: "e2e", token: TOKEN, mobileOptIn: false };
      await client.evaluate(`app.saveLocalStorage("bob-ledger-tools:sase-gateway-auth:v2", ${JSON.stringify({ version: 2, gateways: [row], defaultKey: gateway.url })})`);
      await shared.openNote(client, "work.md");
    });
    await stage("the scenarios", 120000, () => scenarios(client, gateway));
    assert.equal(shared.markdownFilesHash(files.vault), before, "a note changed");
    assert.deepEqual(secretsIn(files.vault), [], "the token or the plan text reached the vault");
    assert.deepEqual(errors, []);
    console.log("PASS no note changed, nothing leaked into the vault, and no renderer exceptions");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 1280, "light", "failure").catch(() => {});
    if (client) console.error("card:", JSON.stringify(await client.evaluate(LOOK).catch(() => null)), errors);
    throw error;
  } finally {
    client?.close();
    gateway.close();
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
