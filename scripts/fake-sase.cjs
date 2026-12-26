#!/usr/bin/env node
// Stand-in executable for synthetic-vault tests. Never loads the user's
// configuration. Keep the framing independent of the implementation under test.
"use strict";
const args = process.argv.slice(2);
if (args[0] === "bob" && args[1] === "preview") {
  const line = Number(args[args.indexOf("--line") + 1]);
  const card = args[args.indexOf("--note") + 1] === "Cards.md";
  const override = card && line === 3;
  let digest;
  if (card) {
    // The Cards.md fixture has tab-indented bare and bullet recipes.
    const rows = require("node:fs").readFileSync("Cards.md", "utf8").split("\n");
    const prefix = rows[line].includes("- ") ? "\t  " : "\t";
    const end = rows.findIndex((row, i) => i > line && /^(?:```|~~~)$/.test(row.trim()));
    const body = rows.slice(line + 1, end).map(row => row.slice(prefix.length)).join("\n");
    digest = "sha256:" + require("node:crypto").createHash("sha256").update(body).digest("hex");
  }
  console.log(JSON.stringify({
    schema_version: 1, ok: true,
    route: { project: override ? "demo" : "demo-" + line, via: override ? "sase_block" : "stem" },
    visibility: override ? "public" : "private",
    sase_block: { present: true, digest, requires_cmdsub_gate: override },
  }));
  process.exit(0);
}
if (args[0] !== "lsp") process.exit(2);
// Tests choose a mode through FAKE_SASE or the parameters of test/release.
//   immediate  complete rows with real edit ranges, not the resolve-only pair
//   holdInit   keep the initialize reply until test/release
//   hold       keep completion and resolve replies until test/release
//   projects   names a URI project may use, everything else is rejected
//   wide       offer one macro whatever comes before the caret
//   many       offer this many made-up macros instead of the usual three
//   terse      publish like sase 0.19: no version, and an empty list on close
//   holdIssues keep every publish until test/release
//   issues     publish these diagnostics as well, whatever the text
const config = JSON.parse(process.env.FAKE_SASE || "{}");
const held = [];
const messages = [];
let accepted;
const documents = new Map();
const tokenTypes = ["function", "macro", "saseProjectTag", "string", "operator", "parameter", "namespace", "number", "keyword"];
const tokenModifiers = ["sigil", ...Array.from({ length: 18 }, (_, i) => "accent" + i), "alternation", "separator"];
const palette = [
  "#C5547D", "#CA545A", "#C75A31", "#B46817", "#A17204", "#8B7B02",
  "#6F8312", "#3F8B2C", "#1B8B5D", "#108A79", "#1E878C", "#1485A1",
  "#0982BE", "#4379D3", "#6E70D4", "#8E67CA", "#A65EB7", "#B9589C",
];
const capabilities = {
  completionProvider: { triggerCharacters: [...'#!/%.@:(,+<={|'], resolveProvider: true },
  documentOnTypeFormattingProvider: { firstTriggerCharacter: "(" },
  semanticTokensProvider: { legend: { tokenTypes, tokenModifiers } },
  experimental: { sase: { projectTagPalette: palette } },
};
function frame(message) {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  return Buffer.from("Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
}
// Shapes copied from sase-macro-lsp 0.46.14, with made-up names.
const macros = [
  ["#print", "#print:${1:name}$0", "(name: word)", "**Print** the sketch.\n\n- `name` picks the paper\n- one copy per page\n- margins stay as they are\n- color follows `#paint`\n- the last page may be short\n- a proof comes first\n- nothing is saved"],
  ["#paint", "#paint $0", undefined, "Pick a palette for this sketch."],
  ["#patch", "#patch($1)$0", "(target: word)"],
];
function rows(text, { line, character }, automatic) {
  const source = text.split("\n")[line];
  const before = source.slice(0, character);
  const suffix = /^[\w@-]*/.exec(source.slice(character))[0];
  const at = (from, to = character + suffix.length) => ({ start: { line, character: from }, end: { line, character: to } });
  if (config.wide) {
    const from = before.search(/\S*$/);
    return [{ label: "#paint", filterText: before.slice(from), kind: 15, textEdit: { range: at(from), newText: "#paint " } }];
  }
  const value = /%(m|model|effort):([\w@-]*)$/.exec(before);
  if (value) {
    const names = value[1] === "effort" ? ["low", "high"] : ["opal", "onyx", "@xlarge"];
    return names.filter(name => name.startsWith(value[2])).map((name, i) => ({
      label: name, kind: 12, filterText: name, sortText: "0:" + String(i).padStart(4, "0"),
      labelDetails: { description: "model" }, textEdit: { range: at(character - value[2].length), newText: name },
    }));
  }
  const name = /(?:^|\s|[(,])([#%+])(\w*)$/.exec(before);
  if (!name) return automatic ? [] : ["sketch.md", "palette.md"].map(label => ({
    label, kind: 1, filterText: label, textEdit: { range: at(character, character), newText: label },
  }));
  const from = character - name[2].length - 1;
  if (name[1] === "#") {
    const known = !config.many ? macros : Array.from({ length: config.many }, (_, i) => {
      const label = "#tint" + String(i).padStart(4, "0");
      return [label, label + " ", "(shade: word)", i % 2 ? "Mix shade " + i + "." : undefined];
    });
    return known.filter(([label]) => label.startsWith("#" + name[2])).map(([label, newText, detail, docs]) => ({
      label, kind: 15, detail, insertTextFormat: 2, textEdit: { range: at(from), newText },
      documentation: docs && { kind: "markdown", value: docs },
      command: detail ? undefined : { command: "sase.macroLsp.acceptCompletion", title: "Accept", arguments: [{ uri: "" }] },
    }));
  }
  if (name[1] === "%") {
    return ["model", "effort"].filter(label => label.startsWith(name[2])).map(label => ({
      label: "%" + label, kind: 1, filterText: label, textEdit: { range: at(from), newText: "%" + label + ":" },
    }));
  }
  // A project tag belongs at the start. Elsewhere the primary edit only
  // removes the trigger and a second edit puts the tag where it goes.
  const move = before.slice(0, from).trim();
  return ["demo", "delta"].filter(label => label.startsWith(name[2])).map((label, i) => ({
    label, kind: 9, filterText: "+" + label, sortText: String(i).padStart(4, "0"),
    textEdit: { range: at(from), newText: move ? "" : "+" + label + " " },
    additionalTextEdits: move ? [{ range: at(0, 0), newText: "+" + label + " " }] : undefined,
  }));
}
function reply(id, result, hold = config.hold) {
  const send = () => process.stdout.write(frame({ id, result }));
  if (hold) held.push(send);
  else send();
}
function publish(uri, version, diagnostics) {
  const params = config.terse ? { uri, diagnostics } : { uri, version, diagnostics };
  const send = () => process.stdout.write(frame({ method: "textDocument/publishDiagnostics", params }));
  if (config.holdIssues) held.push(send);
  else send();
}
function analyze(text) {
  const diagnostics = [];
  const data = [];
  let row = 0;
  let column = 0;
  const types = { "#": 0, "%": 1, "+": 2, "@": 6 };
  for (const [line, source] of text.split("\n").entries()) {
    for (const token of source.matchAll(/[+#%@]\w+/g)) {
      const sigil = token[0][0];
      const start = token.index;
      const end = start + token[0].length;
      const emit = (from, length, bits) => {
        data.push(line - row, line === row ? from - column : from, length, types[sigil], bits);
        row = line;
        column = from;
      };
      const accent = sigil === "+" ? 1 << tokenModifiers.indexOf("accent17") : 0;
      if (accent) emit(start, 1, accent | 1);
      emit(start + 1, end - start - 1, accent);
      if (token[0] === "#bad" || token[0] === "#warn") {
        diagnostics.push({
          severity: token[0] === "#bad" ? 1 : 2, message: "Check " + token[0],
          range: { start: { line, character: start }, end: { line, character: end } },
        });
      } else if (token[0].startsWith("#nope")) {
        diagnostics.push({
          severity: 2, code: "unknown_macro", source: "sase-macro", message: "Unknown macro `" + token[0].slice(1) + "`",
          range: { start: { line, character: start }, end: { line, character: end } },
        });
      }
    }
  }
  return { diagnostics, data };
}

function dispatch(message) {
  const { id, method, params } = message;
  if (method === "test/messages") {
    process.stdout.write(frame({ id, result: messages }));
    return;
  }
  if (method === "test/release") {
    Object.assign(config, params);
    const count = held.length;
    for (const send of held.splice(0)) send();
    process.stdout.write(frame({ id, result: count }));
    return;
  }
  messages.push(message);
  if (method === "initialize") {
    if (args.includes("--crash")) process.exit(1);
    reply(id, { capabilities }, !!config.holdInit);
  } else if (method === "textDocument/didOpen" || method === "textDocument/didChange") {
    const { uri, version } = params.textDocument;
    const text = params.textDocument.text ?? params.contentChanges[0].text;
    documents.set(uri, text);
    const { diagnostics } = analyze(text);
    const project = /[?&]project=([^&]*)/.exec(uri)?.[1];
    if (config.projects && project && !config.projects.includes(decodeURIComponent(project))) diagnostics.push({
      severity: 1, code: "invalid_virtual_project", source: "sase-macro-lsp", message: "Not a known project.",
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    });
    publish(uri, version, diagnostics.concat(config.issues ?? []));
  } else if (method === "textDocument/didClose") {
    documents.delete(params.textDocument.uri);
    if (config.terse) publish(params.textDocument.uri, null, []);
  } else if (method === "textDocument/semanticTokens/full") {
    const { data } = analyze(documents.get(params.textDocument.uri));
    process.stdout.write(frame({ id, result: { data } }));
  } else if (method === "textDocument/hover") {
    const { line, character } = params.position;
    const source = documents.get(params.textDocument.uri).split("\n")[line];
    const match = [...source.matchAll(/#plan/g)].find(m => m.index <= character && character < m.index + 5);
    const result = match ? {
      range: { start: { line, character: match.index }, end: { line, character: match.index + 5 } },
      contents: { kind: "markdown", value: "**#plan** \u0060(scope)\u0060\n\nCreate a plan." },
    } : null;
    process.stdout.write(frame({ id, result }));
  } else if (method === "textDocument/completion") {
    const { uri } = params.textDocument;
    const { line, character } = params.position;
    const prefix = documents.get(uri).split("\n")[line].slice(0, character);
    if (config.immediate) {
      const items = rows(documents.get(uri), params.position, params.context?.triggerKind === 2);
      for (const { command } of items) if (command) command.arguments[0].uri = uri;
      return reply(id, { items: items.slice(0, config.limit) });
    }
    const fragment = prefix.match(/[#%]\w*$/)?.[0] ?? (/\S$/.test(prefix) ? null : "");
    const range = { start: { line, character: character - (fragment?.length ?? 0) }, end: params.position };
    const items = fragment == null ? [] : ["#plan", "#taskdemo"].map(label => ({
      label, detail: "macro", data: { range, uri },
    })).filter(item => item.label.startsWith(fragment));
    reply(id, { items, isIncomplete: true });
  } else if (method === "completionItem/resolve") {
    const { range, uri } = params.data;
    const result = { ...params, insertTextFormat: 2 };
    if (params.label === "#plan") {
      result.textEdit = { range, newText: "#plan(${1:scope})\n🙂 $2!$0" };
    } else {
      result.textEdit = { range, newText: "#taskdemo " };
      result.command = { command: "sase.macroLsp.acceptCompletion", title: "Accept", arguments: [{ uri }] };
    }
    reply(id, result);
  } else if (method === "workspace/executeCommand") {
    const { uri } = params.arguments[0];
    if (params.command === "sase.macroLsp.acceptCompletion" && documents.get(uri)?.includes("#taskdemo ")) {
      accepted = uri;
    }
    process.stdout.write(frame({ id, result: null }));
  } else if (method === "textDocument/onTypeFormatting") {
    const { uri } = params.textDocument;
    const { line, character } = params.position;
    const prefix = documents.get(uri).split("\n")[line].slice(0, character);
    const result = accepted === uri && params.ch === "(" && prefix.endsWith("#taskdemo (") ? [{
      range: { start: { line, character: character - 2 }, end: { line, character: character - 1 } },
      newText: "",
    }] : null;
    accepted = null;
    process.stdout.write(frame({ id, result }));
  } else if (method === "textDocument/codeAction") {
    const { uri } = params.textDocument;
    const result = [{ title: "Refresh", command: "sase.macroLsp.refreshCatalog" }];
    for (const issue of params.context.diagnostics) {
      result.push({
        title: "Replace with #plan", kind: "quickfix", isPreferred: true,
        edit: { documentChanges: [{
          textDocument: { uri, version: null }, edits: [{ range: issue.range, newText: "#plan" }],
        }] },
      });
    }
    process.stdout.write(frame({ id, result }));
  } else if (method === "test/echo") {
    process.stdout.write(frame({ id, result: params }));
  } else if (method === "test/crash") {
    process.exit(1);
  } else if (method === "shutdown") {
    process.stdout.write(frame({ id, result: null }));
  } else if (method === "exit") {
    process.exit(messages.at(-2)?.method === "shutdown" ? 0 : 2);
  }
  // test/hang intentionally never returns a response.
}

let bytes = Buffer.alloc(0);
process.stdin.on("data", chunk => {
  bytes = Buffer.concat([bytes, chunk]);
  for (;;) {
    const split = bytes.indexOf("\r\n\r\n");
    if (split < 0) return;
    const length = Number(bytes.subarray(0, split).toString().split(":")[1]);
    const end = split + 4 + length;
    if (bytes.length < end) return;
    dispatch(JSON.parse(bytes.subarray(split + 4, end).toString()));
    bytes = bytes.subarray(end);
  }
});
