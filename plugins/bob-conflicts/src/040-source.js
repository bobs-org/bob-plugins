// The one place that runs bob. Runs wait for each other, so an answer never
// races a list and the newest list always wins. The last good report stays up
// when bob fails, with `failure` beside it.

class ConflictSource {
  constructor({ run, now = () => new Date(), log = (text) => console.info(text), later, cancel }) {
    this.run = run;
    this.now = now;
    this.log = log;
    this.later = later || ((work, ms) => setTimeout(work, ms));
    this.cancel = cancel || ((timer) => clearTimeout(timer));
    this.report = null;
    this.checkedAt = null;
    this.failure = null;
    this.failures = 0;
    this.listeners = new Set();
    this.lane = Promise.resolve();
    this.waiting = null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed() {
    for (const listener of this.listeners) listener();
  }

  // One process at a time, in order.
  next(work) {
    const turn = this.lane.then(work);
    this.lane = turn.catch(() => {});
    return turn;
  }

  // Reads the list. A list that has not started yet serves everyone who asks.
  refresh() {
    this.waiting ||= this.next(() => {
      this.waiting = null;
      return this.read();
    });
    return this.waiting;
  }

  async read() {
    if (this.closed) return;
    const reply = await this.run([], CONFLICTS_LIST_TIMEOUT_MS);
    if (this.closed) return;
    this.cancel(this.retry);
    if (reply.ok) {
      this.report = conflictsReport(reply.json);
      this.checkedAt = this.now();
      this.failure = null;
      this.failures = 0;
    } else {
      this.fail(reply);
    }
    this.changed();
  }

  fail(reply) {
    this.failure = reply;
    this.failures += 1;
    if (this.absent) {
      // Nothing to warn about: this machine's bob has no conflicts to show.
      this.report = null;
      if (!this.hinted) this.log(`Bob Conflicts is off. ${reply.message}`);
      this.hinted = true;
    } else if (this.failures < 3) {
      this.retry = this.later(() => this.refresh(), CONFLICTS_RETRY_MS);
    }
  }

  // No bob here, or one from before `bob conflicts`.
  get absent() {
    return this.failure?.code === "missing" || this.failure?.code === "unsupported";
  }

  // One timeout is a busy machine. Bob saying that it cannot tell is news.
  get worrying() {
    const passing = ["timeout", "failed"].includes(this.failure?.code);
    return Boolean(this.failure) && !this.absent && (!passing || this.failures > 1);
  }

  // The Recently removed list has a revision of its own, and only the card
  // asks for it.
  async readRemoved() {
    const reply = await this.next(() => this.run(["-r"], CONFLICTS_LIST_TIMEOUT_MS));
    return reply.ok ? { ok: true, report: conflictsReport(reply.json) } : reply;
  }

  // `resolve` or `undo`. `preview` writes nothing.
  async answer(args, { preview = false } = {}) {
    const timeout = preview ? CONFLICTS_LIST_TIMEOUT_MS : CONFLICTS_WRITE_TIMEOUT_MS;
    const reply = await this.next(() => this.run(preview ? [...args, "-d"] : args, timeout));
    return reply.ok ? { ok: true, answer: conflictsAnswer(reply.json) } : reply;
  }

  // What was just answered is gone, even if the next list fails.
  settle({ answered, remaining }) {
    if (!this.report) return;
    const gone = new Set(answered.map(({ id }) => id));
    this.report = { ...this.report, open: remaining, items: this.report.items.filter(({ id }) => !gone.has(id)) };
  }

  close() {
    this.closed = true;
    this.cancel(this.retry);
    this.listeners.clear();
  }
}
