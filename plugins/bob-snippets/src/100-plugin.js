class BobSnippetsPlugin extends SnippetsPluginBase {
  async onload() {
    let stored = null;
    try {
      stored = typeof this.loadData === "function" ? await this.loadData() : null;
    } catch (error) {
      stored = null;
    }
    this.settings = Object.assign({}, snippetsDefaultSettings(), stored && typeof stored === "object" ? stored : {});
    this.store = snippetsCreateStore({
      settings: this.settings,
      onChange: () => {
        this.snapshot = this.store.snapshot;
        this.status = this.store.status;
      },
    });
    this.snapshot = this.store.snapshot;
    this.status = this.store.status;
    try {
      await snippetsStartStore(this.store);
    } catch (error) {
      // Catalog reload is best-effort; the fallback snapshot stays live.
    }
    this.snapshot = this.store.snapshot;
    this.status = this.store.status;
  }

  onunload() {
    try {
      if (this.store && typeof this.store.dispose === "function") this.store.dispose();
    } catch (error) {
      // Teardown is best-effort.
    }
  }
}
