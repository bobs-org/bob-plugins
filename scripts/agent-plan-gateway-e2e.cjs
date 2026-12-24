#!/usr/bin/env node
// The Agent Card's plan reader against a real SASE gateway: a private port,
// throwaway SASE state, and a made-up plan with two decisions. The built plugin
// runs in Node through `e2e-epic5-gateway-driver.cjs`. Nothing is approved,
// because approving launches an agent.
//
//   npm run test:e2e:agent-plan-gateway      (SASE_BIN names another `sase`)
"use strict";
const assert = require("node:assert/strict");
const { execFile, execFileSync, spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const DRIVER = path.join(__dirname, "e2e-epic5-gateway-driver.cjs");
const FEEDBACK = "Please keep the old data — ✅ même s'il est vieux.\nAnd say so in the receipt.";
const DEFAULTS = { on_error: "abort", receipt: false };
const CHANGED = { on_error: "skip", receipt: false };
const PLAN = `---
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

# Validate imports before replacing data

Validate every row in a staging table first. A naïve swap 🌱 loses the old rows.

> [!decision] on_error = abort
> Stop at the first failed row and keep the old data.

> [!decision] on_error = skip
> Load the good rows, and list the bad ones at the end.

> [!decision] receipt
> A successful import posts one line with the row count.
`;
const EDITED = PLAN.replace("staging table first", "staging table twice");

// SASE's own code makes the gates, as \`sase plan propose\` does.
const CREATE = `
import json, sys
from sase.notification_gates.service import create_gate
from sase.plan_gate import build_plan_approval_gate_spec
gates = {}
for name, file in json.loads(sys.argv[1]).items():
    gate = create_gate(build_plan_approval_gate_spec(file, "bob-e2e-" + name, agent_name="synthetic"))
    gates[name] = {"file": file, "bundle": str(gate.bundle_path), "notification": gate.notification_id}
print(json.dumps(gates))
`;
// A reviewer's edit in SASE: the plan file changes, and SASE accepts it.
const EDIT = `
import pathlib, sys
from sase.notification_gates.edits import accept_edited_origin
from sase.plan_gate import PLAN_EDIT_OPERATION_ID
pathlib.Path(sys.argv[1]).write_bytes(pathlib.Path(sys.argv[2]).read_bytes())
accept_edited_origin(pathlib.Path(sys.argv[3]), PLAN_EDIT_OPERATION_ID)
`;

// `sase` and the Python that runs it.
function findSase() {
  const bin = process.env.SASE_BIN || spawnSync("which", ["sase"], { encoding: "utf8" }).stdout.trim();
  assert.ok(bin && path.isAbsolute(bin) && fs.existsSync(bin), "install sase, or set SASE_BIN to its absolute path");
  const [, python] = /^#!(\S+)/.exec(fs.readFileSync(bin, "utf8")) || [];
  assert.ok(python && path.isAbsolute(python), `${bin} does not name its Python`);
  return { bin, python };
}

const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const sentTo = (report, route) => report.requests.filter(({ url }) => url.includes(route)).map(({ status }) => status);

async function main() {
  const sase = findSase();
  // Pairing refuses a store that another account can write to, at any level.
  process.umask(0o077);
  const scratch = createScratch({ root: "/tmp", prefix: "bob-agent-plan-gateway-" });
  const at = (...parts) => path.join(scratch.dir, ...parts);
  const state = at("home/.sase");
  const vault = at("vault");
  const env = {
    PATH: [path.dirname(sase.python), "/usr/bin", "/bin"].join(":"), HOME: at("home"), SASE_HOME: state, TMPDIR: "/tmp",
    XDG_CONFIG_HOME: at("home/.config"), XDG_CACHE_HOME: at("home/.cache"), XDG_STATE_HOME: at("home/.state"),
  };
  const python = (code, ...args) => [sase.python, "-I", "-c", code, ...args];
  const run = ([command, ...args]) => execFileSync(command, args, { env, cwd: scratch.dir, encoding: "utf8", timeout: 60000 });
  const secrets = [];
  let gateway;
  let success = false;
  try {
    const port = await shared.freePort();
    const url = `http://127.0.0.1:${port}`;
    const names = ["read", "feedback", "edited", "refused"];
    const files = Object.fromEntries(names.map((name) => [name, at("plans", name, "validate_imports.md")]));
    for (const file of Object.values(files)) shared.writeNote(path.dirname(file), path.basename(file), PLAN);
    const gates = JSON.parse(run(python(CREATE, JSON.stringify(files))));
    fs.writeFileSync(at("edited.md"), EDITED);

    shared.writeNote(vault, "work.md", names.map((name) => `- [?] #task Import ${name} [[agents/2026/plan-${name}|🤖 plan-${name}]] ^${name}\n`).join(""));
    for (const name of names) {
      shared.writeNote(vault, `agents/2026/plan-${name}.md`, [
        "---", 'parent: "[[work]]"', `agent: plan-${name}`, `run: ${crypto.randomUUID()}`, `task: "[[work#^${name}]]"`, "project: imports",
        "mode: plan", "origin: dispatch", "state: needs_you", "state_since: 2026-12-23T09:00:00-05:00", "launched_at: 2026-12-23T08:00:00-05:00",
        "reason: plan approval", "evidence: 0", `gate_id: ${gates[name].notification}`, `bead: plan-${name}`, "content: agent-authored", "---", "",
      ].join("\n"));
    }
    fs.writeFileSync(at("bob.yml"), `agent_card:\n  gateway_answers: true\n  gateway_url: ${url}\n`);
    const before = shared.markdownFilesHash(vault);

    gateway = spawn(sase.bin, ["mobile", "gateway", "start", "-b", "127.0.0.1", "-p", String(port), "-H", state], {
      cwd: scratch.dir, detached: true, env, stdio: ["ignore", fs.openSync(at("gateway.log"), "w"), fs.openSync(at("gateway.err"), "w")],
    });
    for (let tries = 0; ; tries += 1) {
      const health = await fetch(`${url}/api/v1/health`).catch(() => null);
      if (health && health.ok) break;
      assert.ok(tries < 100 && gateway.exitCode === null, "the gateway did not start: " + fs.readFileSync(at("gateway.err"), "utf8"));
      await shared.sleep(150);
    }

    const drive = async (command, name, extra = {}) => {
      const { error, stdout, stderr } = await new Promise((resolve) => {
        const child = execFile(process.execPath, [DRIVER, command], { env: { PATH: process.env.PATH }, cwd: scratch.dir, maxBuffer: 1 << 26, timeout: 60000 },
          (failure, out, err) => resolve({ error: failure, stdout: out, stderr: err }));
        child.stdin.end(JSON.stringify({ vaultDir: vault, storagePath: at("device.json"), configPath: at("bob.yml"), waitMs: 15000, stem: `plan-${name}`, ...extra }));
      });
      for (const secret of secrets) assert.ok(!(stdout + stderr).includes(secret), `${command} printed a gateway secret`);
      assert.equal(error, null, `${name}: ${stderr}`);
      const report = JSON.parse(stdout);
      assert.deepEqual([report.spy.saveDataCalls, report.spy.vaultWriteCalls], [0, 0]);
      return report;
    };
    // What SASE recorded for one gate, or null while it is still open.
    const recorded = (name) => {
      const file = path.join(gates[name].bundle, "response.json");
      if (!fs.existsSync(file)) return null;
      const { selected_option_ids: selected, option_inputs: inputs, feedback } = JSON.parse(fs.readFileSync(file, "utf8"));
      return { selected, inputs, feedback };
    };
    const answer = { optionId: "feedback", feedback: FEEDBACK, decisions: { on_error: "skip" } };
    const accepted = (name) => {
      const { selected, inputs, feedback } = recorded(name) || {};
      assert.deepEqual(selected, ["feedback"]);
      assert.deepEqual({ on_error: inputs.feedback.decision_on_error, receipt: inputs.feedback.decision_receipt }, CHANGED);
      assert.equal(feedback, FEEDBACK);
    };

    const pairing = run([sase.bin, "mobile", "gateway", "pair", "-b", "127.0.0.1", "-p", String(port), "-H", state]);
    const [, code] = /^Pairing code: (\S+)$/m.exec(pairing);
    const [, pairingId] = /^Pairing ID: (\S+)$/m.exec(pairing);
    secrets.push(code);
    assert.ok((await drive("pair", "read", { url, pairingId, code })).ok);
    secrets.push(...Object.values(JSON.parse(fs.readFileSync(at("device.json"), "utf8"))).flatMap(({ gateways }) => gateways.map(({ token }) => token)));
    assert.equal(secrets.length, 2);

    // Each scenario has a gate of its own, so they can run side by side.
    const edit = { argv: python(EDIT, gates.edited.file, at("edited.md"), gates.edited.bundle), env };
    const [read, sent, stale, refused] = await Promise.all([
      drive("plan-read", "read"),
      drive("plan-answer", "feedback", answer),
      drive("plan-answer", "edited", { ...answer, edit, retry: true }),
      drive("plan-answer", "refused", { ...answer, tamper: { decision_on_error: "explode" }, retry: true }),
    ]);

    assert.deepEqual([read.plan.sha256, read.plan.bytes], [sha256(PLAN), Buffer.byteLength(PLAN)]);
    assert.equal(read.plan.name, "validate_imports.md");
    assert.deepEqual(read.plan.decisions, [
      { id: "on_error", kind: "choice", defaultValue: "abort" }, { id: "receipt", kind: "toggle", defaultValue: false },
    ]);
    assert.deepEqual(read.cardOptions, ["Reject", "Send Feedback"], "the card itself must not offer to approve these decisions");
    assert.match(read.reader.buttons[0].label, / · 2 decisions at their defaults$/);
    assert.deepEqual(read.requests.map(({ method, status }) => [method, status]), [["GET", 200], ["GET", 200]]);
    assert.equal(recorded("read"), null);
    console.log("PASS the downloaded plan matches SASE's file byte for byte");

    assert.ok(sent.ok, JSON.stringify(sent.last));
    assert.match(sent.decided.buttons[0].label, / · 1 of 2 decisions changed$/);
    accepted("feedback");
    console.log("PASS SASE records the feedback with the changed decision");

    assert.deepEqual(sentTo(stale, "/actions/"), [410, 200]);
    assert.deepEqual([stale.first.reader.status, stale.first.reader.notice], ["This plan changed.", "Reload"]);
    assert.ok(stale.first.reader.buttons.every(({ disabled }) => disabled), "a changed plan must not be answered");
    assert.equal(stale.first.reader.feedback, FEEDBACK);
    assert.equal(stale.reloaded.plan.sha256, sha256(EDITED));
    assert.notEqual(stale.reloaded.plan.gateVersion, stale.opened.plan.gateVersion);
    assert.equal(stale.reloaded.reader.feedback, FEEDBACK);
    assert.deepEqual(stale.reloaded.reader.values, DEFAULTS);
    accepted("edited");
    console.log("PASS an edit after loading is refused, the text stays, and the new version takes the answer");

    assert.deepEqual(sentTo(refused, "/actions/"), [400, 200]);
    assert.match(refused.first.reader.status, /^invalid value for decision "on_error"; expected one of abort, skip/);
    assert.equal(refused.first.reader.state, "ready");
    assert.ok(refused.first.reader.buttons.every(({ disabled }) => !disabled), "a refusal must leave the answers on");
    assert.deepEqual([refused.first.reader.feedback, refused.first.reader.values], [FEEDBACK, CHANGED]);
    accepted("refused");
    console.log("PASS a bad value shows SASE's reason, and the next answer goes through");

    assert.deepEqual(shared.markdownFilesHash(vault), before, "the vault changed");
    console.log("PASS no vault note changed and no secret was printed");
    success = true;
  } finally {
    try {
      await stopGroup(gateway, { marker: state });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
