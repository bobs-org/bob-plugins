// One resident process per plugin instance. Rehydrate from current documents
// after initialize, including edits that arrived while starting or backing off.
class SaseClient {
  constructor(runtime, { onNotification, onSync, giveUp, retryMs = 500 } = {}) {
    this.runtime = runtime;
    this.onNotification = onNotification;
    this.onSync = onSync;
    this.giveUp = giveUp;
    this.retryMs = retryMs;
    this.failures = 0;
    this.documents = new Map();
  }

  async start() {
    if (this.stopped || this.rpc || this.retry || !this.documents.size) return;
    let rpc;
    try {
      rpc = new SaseRpc(this.runtime.spawn(), error => this.lost(error), this.onNotification);
      this.rpc = rpc;
      const result = await rpc.request("initialize", {
        processId: process.pid,
        rootUri: null,
        capabilities: {
          textDocument: {
            completion: { completionItem: { snippetSupport: true } },
            semanticTokens: { requests: { full: true }, tokenTypes: [], tokenModifiers: [], formats: ["relative"] },
          },
        },
      }, { timeout: 20000 });
      if (this.stopped || rpc !== this.rpc) return;
      const caps = result.capabilities;
      this.legend = caps.semanticTokensProvider?.legend;
      this.triggerCharacters = caps.completionProvider?.triggerCharacters || [];
      this.projectTagPalette = caps.experimental?.sase?.projectTagPalette;
      rpc.notify("initialized", {});
      if (rpc.closed) return;
      this.ready = true;
      // A server that initializes but immediately dies still spends a retry.
      this.stable = setTimeout(() => { this.failures = 0; }, 60000);
      for (const document of this.documents.values()) this.open(document);
    } catch (error) {
      if (!rpc) this.lost(error);
      else if (!this.stopped) rpc.close(error);
    }
  }

  lost(error) {
    clearTimeout(this.stable);
    this.ready = false;
    this.rpc = null;
    if (this.stopped) return;
    if (error.code === "ENOENT" || error.code === "EACCES") {
      this.stopped = true;
      return;
    }
    if (++this.failures > 4) {
      this.stopped = true;
      this.giveUp?.();
      return;
    }
    this.retry = setTimeout(() => {
      this.retry = null;
      this.start();
    }, this.retryMs * 2 ** (this.failures - 1));
  }

  open(document) {
    if (!this.ready) return;
    this.rpc.notify("textDocument/didOpen", { textDocument: { ...document, languageId: "sase" } });
    this.onSync?.(document);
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
      if (this.ready) {
        this.rpc.notify("textDocument/didChange", {
          textDocument: { uri, version: document.version },
          contentChanges: [{ text }],
        });
        this.onSync?.(document);
      }
    }
  }

  close(uri) {
    if (this.documents.delete(uri) && this.ready) {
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
    this.ready = false;
    return this.rpc?.shutdown();
  }
}
