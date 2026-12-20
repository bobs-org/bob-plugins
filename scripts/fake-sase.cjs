#!/usr/bin/env node
// Stand-in executable for synthetic-vault tests. Never loads the user's
// configuration. Keep the framing independent of the implementation under test.
"use strict";
const args = process.argv.slice(2);
if (args[0] === "bob" && args[1] === "preview") {
  const line = Number(args[args.indexOf("--line") + 1]);
  console.log(JSON.stringify({
    schema_version: 1, ok: true, route: { project: "demo-" + line, via: "note" },
    sase_block: { present: true, digest: "fixture" },
  }));
  process.exit(0);
}
if (args[0] !== "lsp") process.exit(2);
const messages = [];
const capabilities = {
  completionProvider: { triggerCharacters: ["#", "%"] },
  semanticTokensProvider: { legend: { tokenTypes: ["macro"], tokenModifiers: [] } },
  experimental: { sase: { projectTagPalette: ["violet"] } },
};
function frame(message) {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  return Buffer.from("Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
}
function dispatch(message) {
  const { id, method, params } = message;
  if (method === "test/messages") {
    process.stdout.write(frame({ id, result: messages }));
    return;
  }
  messages.push(message);
  if (method === "initialize") {
    if (args.includes("--crash")) process.exit(1);
    process.stdout.write(frame({ id, result: { capabilities } }));
  } else if (method === "textDocument/didOpen") {
    const { uri } = params.textDocument;
    process.stdout.write(frame({ method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [] } }));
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
