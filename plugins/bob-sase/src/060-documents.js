// The URI identifies a physical opener in a vault-relative note. Share one
// entry across split panes. A move or route change closes the old URI first.
class SaseDocuments {
  constructor(runtime, options = {}) {
    this.runtime = runtime;
    this.client = new SaseClient(runtime, {
      ...options,
      onNotification: (method, params) => {
        if (method === "textDocument/publishDiagnostics") this.checkProject(params);
        options.onNotification?.(method, params);
      },
      onLost: () => {
        // Another server may know these projects.
        this.rejected.clear();
        this.reroute();
        options.onLost?.();
      },
    });
    this.notes = new Map();
    this.rejected = new Set();
    this.queued = new Set();
    this.running = 0;
    this.previewDelay = options.previewDelay ?? 350;
  }

  update(path, fences, refresh = false) {
    const old = this.notes.get(path) || new Map();
    const next = new Map();
    for (const fence of fences) {
      const previous = old.get(fence.openIndex);
      if (previous && previous.fence.ownerIndex === fence.ownerIndex && previous.fence.owner === fence.owner) {
        old.delete(fence.openIndex);
        next.set(fence.openIndex, previous);
      }
    }
    for (const entry of old.values()) {
      this.cancelPreview(entry);
      this.client.close(entry.uri);
    }
    if (fences.length) this.notes.set(path, next);
    else this.notes.delete(path);

    for (const fence of fences) {
      let entry = next.get(fence.openIndex);
      if (!entry) {
        entry = { path, uri: saseUri(path, fence.openIndex), project: null };
        next.set(fence.openIndex, entry);
      }
      const changed = entry.fence?.text !== fence.text;
      if (changed) entry.preview = null;
      entry.fence = fence;
      this.client.sync(entry.uri, fence.text);
      if (changed || refresh) this.schedulePreview(entry);
    }
  }

  cancelPreview(entry) {
    clearTimeout(entry.timer);
    this.queued.delete(entry);
    entry.controller?.abort();
  }

  schedulePreview(entry) {
    this.cancelPreview(entry);
    entry.timer = setTimeout(() => {
      this.queued.add(entry);
      this.drain();
    }, this.previewDelay);
  }

  // Bound subprocess concurrency on notes with many tasks. Cache the whole
  // result (including digest and visibility) for the card as long as it lives.
  drain() {
    while (this.running < 2 && this.queued.size) {
      const entry = this.queued.values().next().value;
      this.queued.delete(entry);
      this.running++;
      this.resolve(entry).finally(() => {
        this.running--;
        this.drain();
      });
    }
  }

  async resolve(entry) {
    const controller = new AbortController();
    entry.controller = controller;
    let preview;
    try {
      preview = await this.runtime.preview(entry.path, entry.fence.ownerIndex, controller.signal);
    } catch {
      preview = null;
    }
    if (controller.signal.aborted) return;
    entry.controller = null;
    // A preview reads the saved file. Don't put a previous recipe's
    // visibility or gate on a newer, unsaved draft at the same task line.
    const digest = preview?.sase_block?.digest;
    entry.preview = digest && saseMatchesDigest(entry.fence.text, digest) ? preview : null;
    this.client.onAnalysis?.();
    entry.project = saseProject(preview);
    this.route(entry);
  }

  // Bob can name a project this server has not registered. An unknown one
  // turns the whole catalog off, so ask without it instead. This only
  // touches the URI, never a +project in the recipe.
  route(entry) {
    const project = this.rejected.has(entry.project) ? null : entry.project;
    const uri = saseUri(entry.path, entry.fence.openIndex, project);
    if (uri === entry.uri) return;
    this.client.close(entry.uri);
    entry.uri = uri;
    this.client.sync(uri, entry.fence.text);
  }

  reroute() {
    for (const entries of this.notes.values()) {
      for (const entry of entries.values()) this.route(entry);
    }
  }

  checkProject({ uri, diagnostics } = {}) {
    // The client keeps only diagnostics for the version it last sent.
    if (!diagnostics || this.client.documents.get(uri)?.diagnostics !== diagnostics ||
        !diagnostics.some(issue => issue?.code === "invalid_virtual_project")) return;
    for (const entries of this.notes.values()) {
      for (const { uri: current, path, fence, project } of entries.values()) {
        if (current === uri && uri !== saseUri(path, fence.openIndex)) this.rejected.add(project);
      }
    }
    this.reroute();
  }

  // Keep just the current digest per (path, task line). Lookup uses the
  // opener index shared with the LSP and checks the exact pane snapshot.
  previewFor(path, fence) {
    const entry = this.notes.get(path)?.get(fence.openIndex);
    if (entry?.fence.ownerIndex !== fence.ownerIndex || entry.fence.owner !== fence.owner ||
        entry.fence.text !== fence.text) return null;
    return entry.preview;
  }

  effectiveProject(path, line) {
    const entries = this.notes.get(path);
    if (!entries) return null;
    for (const { fence, project } of entries.values()) {
      if (line === fence.ownerIndex || (line >= fence.openIndex && line <= fence.closeIndex)) return project;
    }
    return null;
  }

  shutdown() {
    for (const entries of this.notes.values()) {
      for (const entry of entries.values()) this.cancelPreview(entry);
    }
    this.notes.clear();
    return this.client.shutdown();
  }
}
