// Framing counts bytes, never JavaScript characters. Keep incomplete headers
// small and fill a body once, even if stdout delivers many partial chunks.
class SaseFrames {
  constructor() {
    this.header = Buffer.alloc(0);
    this.body = null;
  }

  push(chunk, receive) {
    while (chunk.length) {
      if (!this.body) {
        const bytes = this.header.length ? Buffer.concat([this.header, chunk]) : chunk;
        const end = bytes.indexOf("\r\n\r\n");
        if (end > 8192 || (end < 0 && bytes.length > 8192)) throw new Error("Oversized LSP header");
        if (end < 0) {
          this.header = bytes;
          return;
        }
        const match = /^Content-Length:[ \t]*(\d+)[ \t]*$/im.exec(bytes.toString("ascii", 0, end));
        const size = Number(match?.[1]);
        if (!(size > 0 && size <= 16 * 1024 * 1024)) throw new Error("Invalid LSP length");
        this.header = Buffer.alloc(0);
        this.body = Buffer.allocUnsafe(size);
        this.used = 0;
        chunk = bytes.subarray(end + 4);
      }
      const count = chunk.copy(this.body, this.used);
      chunk = chunk.subarray(count);
      this.used += count;
      if (this.used < this.body.length) return;
      const message = JSON.parse(this.body.toString("utf8"));
      this.body = null;
      receive(message);
    }
  }
}

class SaseRpc {
  constructor(child, onClose, onNotification) {
    this.child = child;
    this.onClose = onClose;
    this.onNotification = onNotification;
    this.sequence = 0;
    this.pending = new Map();
    this.keys = new Map();
    const frames = new SaseFrames();
    const fail = error => this.close(error);
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    child.stdout.on("end", () => {
      if (!this.exiting) this.close(new Error("SASE output closed"));
    });
    child.on("close", () => this.close(new Error("SASE server exited")));
    child.stdout.on("data", chunk => {
      if (this.closed) return;
      try {
        frames.push(chunk, message => this.receive(message));
      } catch (error) {
        this.close(error);
      }
    });
  }

  send(message) {
    if (this.closed) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    try {
      this.child.stdin.write("Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body);
    } catch (error) {
      this.close(error);
    }
  }

  notify(method, params) {
    this.send({ method, params });
  }

  request(method, params, { key, timeout = 10000 } = {}) {
    if (this.closed) return Promise.reject(new Error("SASE server unavailable"));
    if (key != null) this.cancel(key);
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.abort(id, method + " timed out"), timeout);
      this.pending.set(id, { resolve, reject, key, timer });
      if (key != null) this.keys.set(key, id);
      this.send({ id, method, params });
    });
  }

  take(id) {
    const entry = this.pending.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      if (entry.key != null) this.keys.delete(entry.key);
    }
    return entry;
  }

  abort(id, reason) {
    const entry = this.take(id);
    if (!entry) return;
    this.notify("$/cancelRequest", { id });
    entry.reject(new Error(reason));
  }

  cancel(key) {
    this.abort(this.keys.get(key), "Request superseded");
  }

  receive(message) {
    if (message.method) {
      if (message.id == null) this.onNotification?.(message.method, message.params);
      else this.send({ id: message.id, error: { code: -32601, message: "Method not supported" } });
      return;
    }
    const entry = this.take(message.id);
    if (!entry) return; // Late response after cancellation.
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  }

  close(error) {
    if (this.closed) return;
    this.closed = true;
    for (const id of this.pending.keys()) this.take(id).reject(error);
    if (this.child.pid && this.child.exitCode == null && this.child.signalCode == null) {
      this.child.kill();
      const timer = setTimeout(() => this.child.kill("SIGKILL"), 1000);
      this.child.once("close", () => clearTimeout(timer));
    }
    this.onClose(error);
  }

  async shutdown() {
    if (this.closed || this.exiting) return;
    this.exiting = true;
    for (const id of this.pending.keys()) this.abort(id, "Shutting down");
    try {
      await this.request("shutdown", null, { timeout: 1000 });
      this.notify("exit");
      this.child.stdin.end();
      const timer = setTimeout(() => this.close(new Error("SASE exit timed out")), 1000);
      this.child.once("close", () => clearTimeout(timer));
    } catch (error) {
      this.close(error);
    }
  }
}
