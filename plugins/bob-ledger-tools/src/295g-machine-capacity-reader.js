// --- Machine capacity: reader and `api.machineCapacity` v1 ---------------------
// Reads `bob agents capacity` for the surfaces that show it, and only while one
// of them listens. Today that is the Task Card's Agent stage, so Obsidian runs
// no capacity process until it opens. The first listener asks once, then the
// shared minute tick asks again while the window is visible. One request runs at
// a time, and a failed one leaves the last answer up until each row's
// `stale_at`. Desktop only; never writes.

const MACHINE_CAPACITY_TICK = "machine-capacity";
const MACHINE_CAPACITY_TIMEOUT_MS = 15 * 1000;
// A stage that closes and opens again, or a caught-up tick, is one request.
const MACHINE_CAPACITY_COALESCE_MS = 2 * 1000;

// Call `run` once the next frame is on screen, and return its cancel. A bare
// zero-delay timer can come before that frame, and starting a process holds it up.
function machineCapacityAfterPaint(run) {
  let timer = null;
  const soon = () => { timer = setTimeout(run, 0); };
  const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(soon) : soon();
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

class BobLedgerToolsMachineCapacityMixin {
  // `rows()` is what holds right now, and never asks. `onChange` keeps the rows
  // fresh until its unsubscribe runs, and tells the listener when they differ,
  // by a new answer or because a number ran out.
  machineCapacityApi() {
    const reader = {
      machines: [],
      listeners: new Set(),
      told: null,
      running: false,
      readAt: -Infinity,
      cancelFirst: null,
      expiryTimer: null,
    };
    this.machineCapacityReader = reader;
    return Object.freeze({
      version: 1,
      rows: () => machineCapacityRows(reader.machines, Date.now()),
      onChange: (listener) => {
        if (typeof listener !== "function" || !keepInboxIsDesktop() || this.machineCapacityReader !== reader) return () => {};
        // A wrapper of its own, so one function can subscribe twice.
        const entry = (rows) => listener(rows);
        reader.listeners.add(entry);
        if (reader.listeners.size === 1) this.machineCapacityStart(reader);
        return () => {
          if (reader.listeners.delete(entry) && !reader.listeners.size) this.machineCapacityStop(reader);
        };
      },
    });
  }

  machineCapacityStart(reader) {
    // With nobody listening, no timer saw a number run out. The new listener
    // knows the rows as they hold now, so a change is one from here on.
    reader.told = machineCapacityKey(machineCapacityRows(reader.machines, Date.now()));
    this.machineCapacitySettle(reader);
    this.subscribeMinuteTick(MACHINE_CAPACITY_TICK, () => {
      // A number may have run out while the window was hidden.
      this.machineCapacitySettle(reader);
      this.machineCapacityRequest(reader);
    });
    reader.cancelFirst = machineCapacityAfterPaint(() => this.machineCapacityRequest(reader));
  }

  // An answer still on its way is kept for the next listener.
  machineCapacityStop(reader) {
    this.unsubscribeMinuteTick(MACHINE_CAPACITY_TICK);
    reader.cancelFirst?.();
    clearTimeout(reader.expiryTimer);
    reader.cancelFirst = reader.expiryTimer = null;
  }

  machineCapacityRequest(reader) {
    if (reader.running || this.minuteTickerIsHidden()) return;
    if (Math.abs(Date.now() - reader.readAt) < MACHINE_CAPACITY_COALESCE_MS) return;
    reader.running = true;
    void this.machineCapacityRead().then((result) => {
      reader.running = false;
      if (this.machineCapacityReader !== reader) return;
      reader.readAt = Date.now();
      if (result.ok) reader.machines = result.report;
      // These two say that there is nothing to show, not that bob is slow.
      else if (result.code === "unsupported" || result.code === "config_invalid") reader.machines = [];
      this.machineCapacitySettle(reader);
    });
  }

  machineCapacityRead() {
    return bobSpawnJson(["agents", "capacity", "-f", "json"], machineCapacityDecode, {
      commandLabel: "bob agents capacity",
      resolveBobPath: () => this.apiStatsBobPath(),
      getVaultPath: () => this.statsVaultBasePath(),
      timeout: MACHINE_CAPACITY_TIMEOUT_MS,
    }).catch(() => ({ ok: false, code: "failed", message: "bob agents capacity failed." }));
  }

  // Tell the listeners if what holds now differs from what they know, and come
  // back when the next row runs out.
  machineCapacitySettle(reader) {
    clearTimeout(reader.expiryTimer);
    reader.expiryTimer = null;
    if (!reader.listeners.size) return;
    const now = Date.now();
    const wait = machineCapacityNextExpiry(reader.machines, now);
    if (wait !== null) {
      reader.expiryTimer = setTimeout(() => {
        // A hidden window hears of it from the tick that catches up.
        if (!this.minuteTickerIsHidden()) this.machineCapacitySettle(reader);
      }, Math.max(1, wait));
    }
    const rows = machineCapacityRows(reader.machines, now);
    const key = machineCapacityKey(rows);
    if (key === reader.told) return;
    reader.told = key;
    for (const listener of [...reader.listeners]) {
      try {
        listener(rows);
      } catch (error) {
        // One listener never blocks the others.
      }
    }
  }

  teardownMachineCapacity() {
    const reader = this.machineCapacityReader;
    if (!reader) return;
    this.machineCapacityReader = null;
    reader.listeners.clear();
    reader.machines = [];
    this.machineCapacityStop(reader);
  }
}
