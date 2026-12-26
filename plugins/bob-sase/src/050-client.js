// One resident process per plugin instance. Rehydrate from current documents
// after initialize, including edits that arrived while starting or backing off.
class SaseClient {
  constructor(runtime, { onNotification, onSync, onAnalysis, onReady, onLost, giveUp, retryMs = 500 } = {}) {
    this.runtime = runtime;
    this.onNotification = onNotification;
    this.onSync = onSync;
    this.onAnalysis = onAnalysis;
    this.onReady = onReady;
    this.onLost = onLost;
    this.giveUp = giveUp;
    this.retryMs = retryMs;
    this.failures = 0;
    this.documents = new Map();
    this.drafts = new Map();
    this.draftMs = 2000;
  }

  // Only the idle warm start runs without a document.
  async start(idle = false) {
    if (this.stopped || this.rpc || this.retry || !(idle || this.documents.size)) return;
    let rpc;
    try {
      rpc = new SaseRpc(this.runtime.spawn(), error => this.lost(error), (method, params) => {
        if (rpc !== this.rpc || this.stopped) return;
        if (method === "textDocument/publishDiagnostics") this.publish(params);
        this.onNotification?.(method, params);
      });
      this.rpc = rpc;
      const result = await rpc.request("initialize", {
        processId: process.pid,
        rootUri: null,
        capabilities: {
          workspace: { workspaceEdit: { documentChanges: true } },
          textDocument: {
            hover: { contentFormat: ["markdown", "plaintext"] },
            publishDiagnostics: { versionSupport: true, dataSupport: true },
            codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix"] } } },
            completion: { completionItem: { snippetSupport: true } },
            semanticTokens: { requests: { full: true }, tokenTypes: [], tokenModifiers: [], formats: ["relative"] },
          },
        },
      }, { timeout: 20000 });
      if (this.stopped || rpc !== this.rpc) return;
      const caps = result.capabilities;
      this.legend = caps.semanticTokensProvider?.legend;
      this.triggerCharacters = caps.completionProvider?.triggerCharacters || [];
      this.resolveCompletion = !!caps.completionProvider?.resolveProvider;
      const formatting = caps.documentOnTypeFormattingProvider;
      this.formatOnParen = formatting?.firstTriggerCharacter === "(" || !!formatting?.moreTriggerCharacter?.includes("(");
      this.projectTagPalette = caps.experimental?.sase?.projectTagPalette;
      rpc.notify("initialized", {});
      if (rpc.closed) return;
      this.ready = true;
      // A server that initializes but immediately dies still spends a retry.
      this.stable = setTimeout(() => { this.failures = 0; }, 60000);
      for (const document of this.documents.values()) this.open(document);
      this.onReady?.();
    } catch (error) {
      if (!rpc) this.lost(error);
      else if (!this.stopped) rpc.close(error);
    }
  }

  lost(error) {
    clearTimeout(this.stable);
    this.ready = false;
    this.rpc = null;
    this.dropDrafts();
    if (this.stopped) return;
    for (const document of this.documents.values()) {
      delete document.tokens;
      delete document.diagnostics;
    }
    this.onAnalysis?.();
    if (error.code === "ENOENT" || error.code === "EACCES") {
      this.stopped = true;
    } else if (++this.failures > 4) {
      this.stopped = true;
      this.giveUp?.();
    } else {
      this.retry = setTimeout(() => {
        this.retry = null;
        this.start();
      }, this.retryMs * 2 ** (this.failures - 1));
    }
    this.onLost?.();
  }

  open(document) {
    if (!this.ready) return;
    const { uri, text, version } = document;
    this.rpc.notify("textDocument/didOpen", { textDocument: { uri, text, version, languageId: "sase" } });
    this.synced(document);
  }

  publish(params) {
    const document = this.documents.get(params?.uri) ?? this.drafts.get(params?.uri);
    if (!document || !Array.isArray(params.diagnostics) ||
        (params.version != null && document.version !== params.version)) return;
    if (document.settle) {
      document.settle(params.diagnostics);
      return;
    }
    document.diagnostics = params.diagnostics;
    this.onAnalysis?.();
  }

  // The diagnostics for text that is in no note, or null without an answer in
  // time. A draft stays out of `documents`, so a new connection never reopens
  // it, and it ends with the first reply, an abort or the connection.
  draft(uri, text, signal) {
    if (!this.ready || signal?.aborted) return Promise.resolve(null);
    const { rpc } = this;
    const version = 1;
    return new Promise(resolve => {
      const settle = diagnostics => {
        if (!this.drafts.delete(uri)) return;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        rpc.notify("textDocument/didClose", { textDocument: { uri } });
        resolve(diagnostics);
      };
      const cancel = () => settle(null);
      const timer = setTimeout(cancel, this.draftMs);
      signal?.addEventListener("abort", cancel);
      this.drafts.set(uri, { version, settle });
      rpc.notify("textDocument/didOpen", { textDocument: { uri, text, version, languageId: "sase" } });
    });
  }

  dropDrafts() {
    for (const { settle } of this.drafts.values()) settle(null);
  }

  synced(document) {
    this.onSync?.(document);
    if (!this.onAnalysis || !this.legend) return;
    const { uri, version } = document;
    const rpc = this.rpc;
    this.request("textDocument/semanticTokens/full", { textDocument: { uri } },
      { key: "tokens:" + uri }).then(result => {
      // A route change or a close/reopen can reuse both URI and version.
      if (rpc !== this.rpc || this.documents.get(uri) !== document || document.version !== version) return;
      const tokens = saseDecodeTokens(result?.data, this.legend, this.projectTagPalette);
      if (tokens) {
        document.tokens = tokens;
        this.onAnalysis();
      }
    }).catch(() => {}); // Timeout or supersession leaves mapped marks in place.
  }

  sync(uri, text) {
    let document = this.documents.get(uri);
    if (!document) {
      document = { uri, text, version: 1 };
      this.documents.set(uri, document);
      this.open(document);
      this.start();
    } else if (document.text !== text) {
      document.text = text;
      document.version++;
      delete document.tokens;
      delete document.diagnostics;
      if (this.ready) {
        this.rpc.notify("textDocument/didChange", {
          textDocument: { uri, version: document.version },
          contentChanges: [{ text }],
        });
        this.synced(document);
      }
    }
  }

  close(uri) {
    if (this.documents.delete(uri) && this.ready) {
      this.rpc.cancel("tokens:" + uri);
      this.rpc.cancel("hover:" + uri);
      this.rpc.notify("textDocument/didClose", { textDocument: { uri } });
    }
  }

  request(method, params, options) {
    if (!this.ready) return Promise.reject(new Error("SASE server unavailable"));
    return this.rpc.request(method, params, options);
  }

  shutdown() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.stable);
    for (const uri of this.documents.keys()) this.close(uri);
    this.dropDrafts();
    this.ready = false;
    return this.rpc?.shutdown();
  }
}
