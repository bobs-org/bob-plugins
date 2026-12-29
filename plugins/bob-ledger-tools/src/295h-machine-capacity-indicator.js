// --- Machine capacity: footer item, refresh rules and `api.machineCapacity` ----
// The `bob-capacity` item at the far right of the status bar. It reads
// `bob agents capacity` on the shared minute tick while the window is visible,
// and at once when the window shows or gets focus. bob's own cache answers a
// repeat within 20 seconds, so only a click or the command asks with `-r`. One
// request runs at a time, and a failed one leaves the last answer up until each
// row's `stale_at`. Desktop only; never writes.

const MACHINE_CAPACITY_TICK = "machine-capacity";
const MACHINE_CAPACITY_TIMEOUT_MS = 15 * 1000;
// Showing a window fires visibility, focus and a caught-up tick together.
const MACHINE_CAPACITY_COALESCE_MS = 2 * 1000;
// With no machine to show, look again this often for a new bob or a new config.
const MACHINE_CAPACITY_IDLE_MS = 10 * 60 * 1000;

class BobLedgerToolsMachineCapacityMixin {
  setupMachineCapacity() {
    if (!keepInboxIsDesktop() || typeof this.addStatusBarItem !== "function" || this.machineCapacityEl) return;
    const el = this.addStatusBarItem();
    if (!el) return;
    keepInboxToggleClass(el, "bob-capacity", true);
    this.machineCapacityEl = el;
    this.machineCapacityParts = machineCapacityCreateDom(el);
    this.machineCapacityMachines = [];
    this.machineCapacityFailure = null;
    this.machineCapacityRunning = null;
    this.machineCapacityForceQueued = false;
    this.machineCapacityReadAt = -Infinity;
    this.machineCapacityTimer = null;
    this.machineCapacityPopover = null;
    const button = this.machineCapacityParts?.button;
    button?.addEventListener("click", () => this.openMachineCapacity());
    // Keep the caret where it is: the popover hands focus back to it.
    button?.addEventListener("mousedown", (event) => event.preventDefault());
    button?.addEventListener("mouseenter", () => this.machineCapacityUpdateTooltip());
    this.addCommand({
      id: "show-machine-capacity",
      name: "Show machine capacity",
      callback: () => this.openMachineCapacity(),
    });
    this.machineCapacityUpdateView();
    this.app?.workspace?.onLayoutReady?.(() => void this.machineCapacityRequest());
    this.subscribeMinuteTick?.(MACHINE_CAPACITY_TICK, () => void this.machineCapacityRequest());
    if (typeof this.registerDomEvent === "function" && typeof window !== "undefined" && typeof document !== "undefined") {
      const wake = () => {
        if (this.minuteTickerIsHidden()) return;
        // An old number may have run out while nobody could see it.
        this.machineCapacityUpdateView();
        void this.machineCapacityRequest();
      };
      this.registerDomEvent(window, "focus", wake);
      this.registerDomEvent(document, "visibilitychange", wake);
    }
    // The walk footer gets the width that is left, so it refits whenever this
    // item grows, shrinks, or trades its names for dots.
    if (typeof ResizeObserver === "function") {
      this.machineCapacityObserver = new ResizeObserver(() => this.machineCapacityRefitFooter());
      this.machineCapacityObserver.observe(el);
    }
  }

  machineCapacityNow() {
    return Date.now();
  }

  machineCapacityCurrentRows() {
    return machineCapacityRows(this.machineCapacityMachines, this.machineCapacityNow());
  }

  // Resolves when the answer is in. `force` asks the machines themselves; if a
  // request is already under way, one forced request follows it.
  machineCapacityRequest({ force = false } = {}) {
    if (!this.machineCapacityEl) return Promise.resolve();
    if (this.machineCapacityRunning) {
      if (force && !this.machineCapacityRunning.force) this.machineCapacityForceQueued = true;
      return this.machineCapacityRunning.done;
    }
    if (!force) {
      const since = Math.abs(this.machineCapacityNow() - this.machineCapacityReadAt);
      const idle = this.machineCapacityReadAt !== -Infinity && !this.machineCapacityMachines.length
        && (!this.machineCapacityFailure || this.machineCapacityFailure.code === "unsupported");
      if (this.minuteTickerIsHidden() || since < (idle ? MACHINE_CAPACITY_IDLE_MS : MACHINE_CAPACITY_COALESCE_MS)) {
        return Promise.resolve();
      }
    }
    const run = { force, done: null };
    this.machineCapacityRunning = run;
    run.done = this.machineCapacityRead(force).then((result) => {
      if (this.machineCapacityRunning !== run) return undefined;
      this.machineCapacityRunning = null;
      this.machineCapacityReadAt = this.machineCapacityNow();
      this.machineCapacityFailure = result.ok ? null : result;
      if (result.ok) this.machineCapacityMachines = result.report;
      // These two say that there is nothing to show, not that bob is slow.
      else if (result.code === "unsupported" || result.code === "config_invalid") this.machineCapacityMachines = [];
      const again = this.machineCapacityForceQueued;
      this.machineCapacityForceQueued = false;
      const next = again ? this.machineCapacityRequest({ force: true }) : undefined;
      this.machineCapacityUpdateView();
      return next;
    });
    return run.done;
  }

  machineCapacityRead(force) {
    return bobSpawnJson(["agents", "capacity", "-f", "json", ...(force ? ["-r"] : [])], machineCapacityDecode, {
      commandLabel: "bob agents capacity",
      resolveBobPath: () => this.apiStatsBobPath(),
      getVaultPath: () => this.statsVaultBasePath(),
      timeout: MACHINE_CAPACITY_TIMEOUT_MS,
    }).catch(() => ({ ok: false, code: "failed", message: "bob agents capacity failed." }));
  }

  // Paint what holds now, tell the other plugins if it differs, and come back
  // when the next row runs out.
  machineCapacityUpdateView() {
    if (!this.machineCapacityEl) return;
    const rows = this.machineCapacityCurrentRows();
    machineCapacityPaint(this.machineCapacityEl, this.machineCapacityParts, machineCapacityView(rows));
    this.machineCapacityUpdateTooltip();
    this.machineCapacityPopover?.capacityPaint();
    clearTimeout(this.machineCapacityTimer);
    this.machineCapacityTimer = null;
    const wait = machineCapacityNextExpiry(this.machineCapacityMachines, this.machineCapacityNow());
    if (wait !== null) {
      this.machineCapacityTimer = setTimeout(() => {
        // A hidden window repaints when it shows again.
        if (!this.minuteTickerIsHidden()) this.machineCapacityUpdateView();
      }, Math.max(1, wait));
    }
    const key = machineCapacityKey(rows);
    if (key === (this.machineCapacityToldKey || "[]")) return;
    this.machineCapacityToldKey = key;
    for (const listener of [...(this.machineCapacityListeners || [])]) {
      try {
        listener(rows);
      } catch (error) {
        // One listener never blocks the others.
      }
    }
  }

  machineCapacityUpdateTooltip() {
    machineCapacityPaintTooltip(
      this.machineCapacityParts,
      machineCapacityTooltip(this.machineCapacityCurrentRows(), this.machineCapacityNow()),
    );
  }

  machineCapacityRefitFooter() {
    try {
      const el = this.freshnessStatusEl;
      if (!el) return;
      if (el.classList?.contains("bob-walker-footer-overlay-active")) {
        const overlay = el.querySelector(".bob-walker-footer-overlay");
        if (overlay) walkerFooterOverlayFit(overlay, el);
        return;
      }
      const view = this.freshnessFooterLastView;
      const parts = this.freshnessFooterParts || el._bobFreshnessParts;
      if (view && view.visible && parts) freshnessFooterFit(el, parts, view);
    } catch (error) {
      // Width fitting is best-effort.
    }
  }

  openMachineCapacity() {
    if (!this.machineCapacityEl || this.machineCapacityPopover) return;
    void this.machineCapacityRequest({ force: true });
    const popover = new MachineCapacityPopover(this.app, {
      read: () => {
        const rows = this.machineCapacityCurrentRows();
        const checking = Boolean(this.machineCapacityRunning);
        const failure = this.machineCapacityFailure;
        const message = checking ? "" : failure ? failure.message
          : rows.length ? "" : "No machines in agents.machines.";
        return { rows, checking, message, now: this.machineCapacityNow() };
      },
      onClosed: () => { this.machineCapacityPopover = null; },
    });
    this.machineCapacityPopover = popover;
    popover.open();
  }

  // --- api.machineCapacity v1 --------------------------------------------------

  // `rows()` is what the footer shows now; `onChange` runs after it changed, by
  // a new answer or because a number ran out, and returns its unsubscribe.
  machineCapacityApi() {
    return Object.freeze({
      version: 1,
      rows: () => this.machineCapacityCurrentRows(),
      onChange: (listener) => {
        if (typeof listener !== "function") return () => {};
        const listeners = (this.machineCapacityListeners ||= new Set());
        // A wrapper of its own, so one function can subscribe twice.
        const entry = (rows) => listener(rows);
        listeners.add(entry);
        return () => { listeners.delete(entry); };
      },
    });
  }

  teardownMachineCapacity() {
    this.machineCapacityObserver?.disconnect();
    this.machineCapacityObserver = null;
    this.unsubscribeMinuteTick?.(MACHINE_CAPACITY_TICK);
    clearTimeout(this.machineCapacityTimer);
    this.machineCapacityTimer = null;
    this.machineCapacityPopover?.close();
    this.machineCapacityListeners?.clear();
    this.machineCapacityRunning = null;
    this.machineCapacityForceQueued = false;
    this.machineCapacityMachines = [];
    this.machineCapacityEl = null;
    this.machineCapacityParts = null;
  }
}
