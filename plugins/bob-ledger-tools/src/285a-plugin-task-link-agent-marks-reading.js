// --- Task link agent marks: Reading view, embeds, popovers, query rows ---
// Owned by docs/agent-chips.md#task-link-agent-marks (dev-1d.1 phase reading).
// Candidate anchors use the ring's Reading exclusions except dedicated
// Pomodoro ledger rows, which qualify under ledger_rows = show. Trailing
// after-link hosts skip `.bob-task-link-agent` so the robot stays first.
// Query-row retries are independent of Toggle task link marks.

const TASK_LINK_AGENT_MARK_READING_DETACHED_RETRIES = 3;
const TASK_LINK_AGENT_MARK_READING_PENDING_RETRIES = 60;
const TASK_LINK_AGENT_MARK_READING_TRACK_MAX = 2000;
const TASK_LINK_AGENT_MARK_READING_TRACK_SLACK = 250;
const TASK_LINK_AGENT_MARK_READING_ATTR = "data-bob-task-link-agent-src";
const TASK_LINK_AGENT_MARK_READING_CLASS = "bob-task-link-agent";

class BobLedgerToolsTaskLinkAgentMarksReadingMixin {
  setupTaskLinkAgentMarksReading() {
    try {
      this.taskLinkAgentMarkReadingQueue = [];
      this.taskLinkAgentMarkReadingPending = false;
      this.setupTaskLinkAgentMarkReadingReturn();
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor(
          (el, ctx) => this.renderTaskLinkAgentMarksIn(el, ctx),
          56,
        );
      }
      if (typeof this.register === "function") {
        this.register(() => this.cancelTaskLinkAgentMarkReadingQueryRows());
        this.register(() => this.teardownTaskLinkAgentMarkReadingReturn());
      }
    } catch (error) {
      // Reading-view wiring never blocks plugin startup.
    }
  }

  setupTaskLinkAgentMarkReadingReturn() {
    try {
      this.taskLinkAgentMarkReadingPainting = false;
      this.taskLinkAgentMarkReadingReturnObservers = [];
      this.taskLinkAgentMarkReadingReturnDetached = [];
      this.taskLinkAgentMarkReadingReturnWatching = new WeakSet();
    } catch (error) {
      // Return observation is best-effort.
    }
  }

  teardownTaskLinkAgentMarkReadingReturn() {
    try {
      this.taskLinkAgentMarkReadingDisconnectReturn();
      this.taskLinkAgentMarkReadingReturnDetached = [];
      this.taskLinkAgentMarkReadingPainting = false;
    } catch (error) {
      // Unload cleanup is best-effort.
    }
  }

  taskLinkAgentMarkReadingDisconnectReturn() {
    try {
      const observers = this.taskLinkAgentMarkReadingReturnObservers;
      if (Array.isArray(observers)) {
        for (const observer of observers) {
          try {
            if (observer && typeof observer.disconnect === "function") observer.disconnect();
          } catch (error) {
            // A dead observer is already gone.
          }
        }
      }
      this.taskLinkAgentMarkReadingReturnObservers = [];
    } catch (error) {
      this.taskLinkAgentMarkReadingReturnObservers = [];
    }
  }

  taskLinkAgentMarkReadingObserverCtor(doc) {
    try {
      const view = doc && doc.defaultView;
      if (view && typeof view.MutationObserver === "function") return view.MutationObserver;
    } catch (error) {
      // Missing defaultView is common in tests.
    }
    try {
      if (typeof MutationObserver === "function") return MutationObserver;
    } catch (error) {
      return null;
    }
    return null;
  }

  taskLinkAgentMarkReadingSyncReturnObserver() {
    try {
      this.taskLinkAgentMarkReadingDisconnectReturn();
      const watching = new WeakSet();
      const detached = [];
      const docs = new Set();
      for (const anchor of this.taskLinkAgentMarkReadingTrackedAnchors()) {
        try {
          if (anchor && anchor.isConnected === false) {
            watching.add(anchor);
            detached.push(new WeakRef(anchor));
            if (anchor.ownerDocument) docs.add(anchor.ownerDocument);
          }
        } catch (error) {
          continue;
        }
      }
      this.taskLinkAgentMarkReadingReturnWatching = watching;
      this.taskLinkAgentMarkReadingReturnDetached = detached;
      if (!docs.size) return;
      const observers = [];
      for (const doc of docs) {
        try {
          const Ctor = this.taskLinkAgentMarkReadingObserverCtor(doc);
          if (!Ctor) continue;
          const observer = new Ctor(() => this.taskLinkAgentMarkReadingNoteReturn());
          const root = doc.body || doc.documentElement || doc;
          observer.observe(root, { childList: true, subtree: true });
          observers.push(observer);
        } catch (error) {
          continue;
        }
      }
      this.taskLinkAgentMarkReadingReturnObservers = observers;
    } catch (error) {
      // Observation is best-effort.
    }
  }

  taskLinkAgentMarkReadingNoteReturn() {
    try {
      if (this.taskLinkAgentMarkReadingPainting) return;
      const refs = Array.isArray(this.taskLinkAgentMarkReadingReturnDetached)
        ? this.taskLinkAgentMarkReadingReturnDetached : [];
      const watching = this.taskLinkAgentMarkReadingReturnWatching instanceof WeakSet
        ? this.taskLinkAgentMarkReadingReturnWatching : null;
      let returned = false;
      const still = [];
      for (const ref of refs) {
        let node = null;
        try {
          node = ref && typeof ref.deref === "function" ? ref.deref() : null;
        } catch (error) {
          node = null;
        }
        if (!node) continue;
        let connected = true;
        try {
          connected = node.isConnected !== false;
        } catch (error) {
          connected = true;
        }
        if (!connected) {
          still.push(ref);
          continue;
        }
        if (watching && watching.has(node)) watching.delete(node);
        returned = true;
      }
      this.taskLinkAgentMarkReadingReturnDetached = still;
      if (!returned) return;
      if (typeof this.scheduleTaskLinkAgentMarksRestore === "function") {
        this.scheduleTaskLinkAgentMarksRestore();
        return;
      }
      if (typeof this.scheduleTaskLinkAgentMarksRefresh === "function") {
        this.scheduleTaskLinkAgentMarksRefresh();
      }
    } catch (error) {
      // A missed return leaves the next user gesture to refresh.
    }
  }

  taskLinkAgentMarkReadingInsideEditor(node) {
    try {
      let current = node;
      let guard = 0;
      while (current && guard < 100) {
        guard += 1;
        const classes = String(
          typeof current.getAttribute === "function"
            ? current.getAttribute("class") || ""
            : typeof current.className === "string" ? current.className : "",
        ).split(/\s+/).filter(Boolean);
        if (classes.includes("cm-editor")) return true;
        current = current.parentNode || null;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  taskLinkAgentMarkReadingIsOwnedHost(host, scope) {
    try {
      if (typeof taskLinkAgentMarkReadingIsHost !== "function" || !taskLinkAgentMarkReadingIsHost(host)) {
        return false;
      }
      const stamp = typeof this.taskLinkMarkReadingAttribute === "function"
        ? this.taskLinkMarkReadingAttribute(host, TASK_LINK_AGENT_MARK_READING_ATTR)
        : (typeof host.getAttribute === "function"
          ? host.getAttribute(TASK_LINK_AGENT_MARK_READING_ATTR)
          : null);
      if (!stamp) return false;
      if (this.taskLinkAgentMarkReadingInsideEditor(host)) return false;
      if (scope) {
        try {
          if (typeof scope.contains === "function" && !scope.contains(host)) return false;
        } catch (error) {
          return false;
        }
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  taskLinkAgentMarkReadingIsExcluded(anchor, sourcePath) {
    try {
      if (typeof this.taskLinkMarkReadingIsLedgerRow === "function" &&
        this.taskLinkMarkReadingIsLedgerRow(anchor, sourcePath)) {
        return this.taskLinkAgentMarkReadingContainerExcluded(anchor);
      }
      return typeof this.taskLinkMarkReadingIsExcluded === "function"
        ? this.taskLinkMarkReadingIsExcluded(anchor, sourcePath)
        : true;
    } catch (error) {
      return true;
    }
  }

  // Code, properties, embed chrome, and bob-* cards — the ring's
  // ancestor walk without treating the ledger row itself as excluded.
  // View roots and property-card title ownership are the note surface,
  // not wrapping cards; daily Reading preview carries them.
  taskLinkAgentMarkReadingContainerExcluded(anchor) {
    try {
      let current = anchor || null;
      let guard = 0;
      while (current && guard < 100) {
        guard += 1;
        const tag = typeof this.taskLinkMarkReadingTag === "function"
          ? this.taskLinkMarkReadingTag(current)
          : String((current && (current.tagName || current.nodeName)) || "").toUpperCase();
        if (tag === "CODE" || tag === "PRE") return true;
        const classes = String(
          typeof current.getAttribute === "function"
            ? current.getAttribute("class") || ""
            : typeof current.className === "string" ? current.className : "",
        ).split(/\s+/).filter(Boolean);
        if (
          classes.includes("markdown-preview-view") ||
          classes.includes("markdown-source-view") ||
          classes.includes("markdown-reading-view") ||
          classes.includes("cm-editor")
        ) return false;
        if (
          classes.includes("metadata-container") ||
          classes.includes("markdown-embed-link") ||
          classes.includes("internal-embed-link") ||
          classes.includes("markdown-embed-title") ||
          classes.includes("internal-embed-title") ||
          classes.includes("embed-title")
        ) return true;
        if (
          tag !== "BODY" &&
          tag !== "HTML" &&
          classes.some((name) => name.startsWith("bob-") &&
            name !== "bob-daily-note-view" &&
            !name.startsWith("bob-property-card-owns-"))
        ) {
          return true;
        }
        current = current.parentNode || null;
      }
      return false;
    } catch (error) {
      return true;
    }
  }

  taskLinkAgentMarkReadingNextHosts(placement) {
    const hosts = [];
    try {
      let node = placement && placement.nextSibling;
      while (node && typeof taskLinkAgentMarkReadingIsHost === "function" &&
        taskLinkAgentMarkReadingIsHost(node)) {
        hosts.push(node);
        node = node.nextSibling;
      }
    } catch (error) {
      // The first adjacent host remains removable.
    }
    return hosts;
  }

  taskLinkAgentMarkReadingRemoveHost(anchor) {
    try {
      const placement = typeof this.taskLinkMarkReadingPlacement === "function"
        ? this.taskLinkMarkReadingPlacement(anchor)
        : anchor;
      for (const host of this.taskLinkAgentMarkReadingNextHosts(placement)) {
        try {
          if (host.parentNode && typeof host.parentNode.removeChild === "function") {
            host.parentNode.removeChild(host);
          } else if (typeof host.remove === "function") {
            host.remove();
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Removing a stale mark is best-effort.
    }
  }

  taskLinkAgentMarkReadingRemoveNode(host) {
    try {
      if (!host) return;
      if (typeof disarmAgentChipCard === "function") {
        try { disarmAgentChipCard(host); } catch (error) { /* best-effort */ }
      }
      if (host.parentNode && typeof host.parentNode.removeChild === "function") {
        host.parentNode.removeChild(host);
      } else if (typeof host.remove === "function") {
        host.remove();
      }
    } catch (error) {
      // A stale host is harmless.
    }
  }

  taskLinkAgentMarkReadingTrack(anchor) {
    try {
      if (!anchor || typeof WeakRef !== "function" || typeof WeakSet !== "function") return;
      if (!(this.taskLinkAgentMarkReadingTrackedSet instanceof WeakSet)) {
        this.taskLinkAgentMarkReadingTrackedSet = new WeakSet();
      }
      if (this.taskLinkAgentMarkReadingTrackedSet.has(anchor)) return;
      this.taskLinkAgentMarkReadingTrackedSet.add(anchor);
      if (!Array.isArray(this.taskLinkAgentMarkReadingTracked)) this.taskLinkAgentMarkReadingTracked = [];
      this.taskLinkAgentMarkReadingTracked.push(new WeakRef(anchor));
      if (this.taskLinkAgentMarkReadingTracked.length >
        TASK_LINK_AGENT_MARK_READING_TRACK_MAX + TASK_LINK_AGENT_MARK_READING_TRACK_SLACK) {
        this.taskLinkAgentMarkReadingTrackedAnchors();
        const overflow = this.taskLinkAgentMarkReadingTracked.length - TASK_LINK_AGENT_MARK_READING_TRACK_MAX;
        if (overflow > 0) this.taskLinkAgentMarkReadingTracked.splice(0, overflow);
      }
    } catch (error) {
      // Tracking is best-effort: the document sweep still covers the page.
    }
  }

  taskLinkAgentMarkReadingTrackedAnchors() {
    const anchors = [];
    try {
      const alive = [];
      for (const ref of Array.isArray(this.taskLinkAgentMarkReadingTracked)
        ? this.taskLinkAgentMarkReadingTracked : []) {
        const anchor = ref && typeof ref.deref === "function" ? ref.deref() : null;
        if (!anchor) continue;
        alive.push(ref);
        anchors.push(anchor);
      }
      this.taskLinkAgentMarkReadingTracked = alive;
    } catch (error) {
      // A failed prune leaves the list as it was.
    }
    return anchors;
  }

  taskLinkAgentMarkReadingOpener(host) {
    return (event) => this.openTaskLinkAgentMarkFromReading(host, event);
  }

  // Walk back from the robot past decoration hosts and whitespace to the
  // task link it was inserted after. Later processors can land between
  // the link and the robot even when they skip `.bob-task-link-agent`.
  taskLinkAgentMarkReadingAnchorForHost(host) {
    try {
      let node = host ? host.previousSibling : null;
      let guard = 0;
      while (node && guard < 24) {
        guard += 1;
        if (node.nodeType === 3) {
          node = node.previousSibling;
          continue;
        }
        const tag = typeof this.taskLinkMarkReadingTag === "function"
          ? this.taskLinkMarkReadingTag(node)
          : String((node.tagName || node.nodeName) || "").toUpperCase();
        const isInternal = (candidate) => {
          const candidateTag = typeof this.taskLinkMarkReadingTag === "function"
            ? this.taskLinkMarkReadingTag(candidate)
            : String((candidate && (candidate.tagName || candidate.nodeName)) || "").toUpperCase();
          return candidateTag === "A" && (typeof this.taskLinkMarkReadingHasClass === "function"
            ? this.taskLinkMarkReadingHasClass(candidate, "internal-link")
            : false);
        };
        if (isInternal(node)) return node;
        if (["DEL", "S", "STRIKE"].includes(tag)) {
          const children = node.childNodes || [];
          if (children.length === 1 && isInternal(children[0])) return children[0];
        }
        node = node.previousSibling;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarkReadingArm(host, model) {
    try {
      if (!host || !model) return false;
      if (model.armed && typeof armAgentChipCard === "function") {
        return armAgentChipCard(host, this.taskLinkAgentMarkReadingOpener(host));
      }
      if (typeof disarmAgentChipCard === "function") {
        disarmAgentChipCard(host);
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  // Re-resolve the mark under `host` at activation. A Dataview innerHTML
  // replacement keeps attributes and loses listeners; the sweep re-arms.
  openTaskLinkAgentMarkFromReading(host, event) {
    try {
      if (typeof this.agentChipsEnabled === "boolean" && !this.agentChipsEnabled) return null;
      let isMac = false;
      try {
        isMac = Boolean(Platform && Platform.isMacOS);
      } catch (error) {
        isMac = false;
      }
      const action = typeof taskLinkAgentMarkActivation === "function"
        ? taskLinkAgentMarkActivation(event, isMac)
        : "card";
      if (!action) return null;
      const anchor = this.taskLinkAgentMarkReadingAnchorForHost(host);
      if (!anchor) return null;
      const sourcePath = (typeof this.taskLinkMarkReadingAttribute === "function"
        ? this.taskLinkMarkReadingAttribute(host, TASK_LINK_AGENT_MARK_READING_ATTR) ||
          this.taskLinkMarkReadingAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR)
        : "") || "";
      const spec = typeof this.taskLinkMarkReadingLinkSpec === "function"
        ? this.taskLinkMarkReadingLinkSpec(anchor)
        : null;
      if (!sourcePath || !spec) return null;
      const hit = typeof this.taskLinkAgentTargetResolve === "function"
        ? this.taskLinkAgentTargetResolve({
          linkpath: spec.linkpath,
          blockId: spec.blockId,
          sourcePath,
        })
        : null;
      if (!hit) return null;
      const memo = new Map();
      const agents = [];
      for (const token of Array.isArray(hit.agents) ? hit.agents : []) {
        try {
          const facts = typeof this.agentNoteFacts === "function"
            ? this.agentNoteFacts(token.pathPart, hit.targetPath, memo)
            : null;
          agents.push({ token, facts });
        } catch (error) {
          continue;
        }
      }
      const now = typeof this.taskLinkAgentMarksNow === "function"
        ? this.taskLinkAgentMarksNow()
        : new Date();
      const mark = typeof taskLinkAgentMarkModel === "function"
        ? taskLinkAgentMarkModel({ agents, now, clickPolicy: "every_run" })
        : null;
      if (!mark || !mark.armed) return null;
      if (action === "note") {
        if (typeof this.taskLinkAgentMarkOpenLink === "function") {
          this.taskLinkAgentMarkOpenLink(mark.agent.pathPart, hit.targetPath);
        }
        return mark;
      }
      if (typeof this.openAgentCard === "function") {
        return this.openAgentCard({
          pathPart: mark.agent.pathPart,
          stem: mark.agent.stem,
          sourcePath: hit.targetPath,
          lineText: hit.lineText,
        });
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarkReadingEntry(spec, sourcePath, options) {
    try {
      const resolved = options && options.resolved instanceof Map ? options.resolved : null;
      const cacheKey = String(sourcePath) + "\u0000" + spec.linkpath + "\u0000" + spec.blockId;
      if (resolved && resolved.has(cacheKey)) return resolved.get(cacheKey);
      let hit = null;
      try {
        hit = typeof this.taskLinkAgentTargetResolve === "function"
          ? this.taskLinkAgentTargetResolve({
            linkpath: spec.linkpath,
            blockId: spec.blockId,
            sourcePath,
          })
          : null;
      } catch (error) {
        hit = null;
      }
      if (!hit) {
        try { this.taskLinkAgentMarksAwaitingIndex = true; } catch (error) { /* best-effort */ }
        if (resolved) resolved.set(cacheKey, null);
        return null;
      }
      const agentMemo = options && options.agentMemo instanceof Map ? options.agentMemo : new Map();
      const agents = [];
      let waited = false;
      for (const token of Array.isArray(hit.agents) ? hit.agents : []) {
        try {
          const facts = typeof this.agentNoteFacts === "function"
            ? this.agentNoteFacts(token.pathPart, hit.targetPath, agentMemo)
            : null;
          if (!facts || facts.unindexed === true) waited = true;
          agents.push({ token, facts });
        } catch (error) {
          continue;
        }
      }
      const now = options && options.now || (typeof this.taskLinkAgentMarksNow === "function"
        ? this.taskLinkAgentMarksNow()
        : new Date());
      let mark = null;
      try {
        mark = typeof taskLinkAgentMarkModel === "function"
          ? taskLinkAgentMarkModel({ agents, now, clickPolicy: "every_run" })
          : null;
      } catch (error) {
        mark = null;
      }
      if (waited) {
        try { this.taskLinkAgentMarksAwaitingIndex = true; } catch (error) { /* best-effort */ }
      }
      const entry = mark ? { hit, mark } : null;
      if (resolved) resolved.set(cacheKey, entry);
      return entry;
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarkReadingReconcile(anchor, sourcePath, options = {}) {
    try {
      const placement = typeof this.taskLinkMarkReadingPlacement === "function"
        ? this.taskLinkMarkReadingPlacement(anchor)
        : anchor;
      const existing = this.taskLinkAgentMarkReadingNextHosts(placement)[0] || null;
      const spec = typeof this.taskLinkMarkReadingLinkSpec === "function"
        ? this.taskLinkMarkReadingLinkSpec(anchor)
        : null;
      const candidate = typeof this.taskLinkMarkReadingIsCandidate === "function"
        ? this.taskLinkMarkReadingIsCandidate(anchor)
        : false;
      if (!candidate) {
        if (typeof this.taskLinkMarkReadingRemoveAttribute === "function") {
          this.taskLinkMarkReadingRemoveAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR);
        }
        this.taskLinkAgentMarkReadingRemoveHost(anchor);
        return;
      }
      if (
        this.agentChipsEnabled === false ||
        !spec ||
        !sourcePath ||
        this.taskLinkAgentMarkReadingIsExcluded(anchor, sourcePath)
      ) {
        this.taskLinkAgentMarkReadingRemoveHost(anchor);
        return;
      }
      const entry = this.taskLinkAgentMarkReadingEntry(spec, sourcePath, options);
      if (!entry) {
        this.taskLinkAgentMarkReadingRemoveHost(anchor);
        return;
      }
      const doc = anchor && anchor.ownerDocument;
      let host = existing;
      if (!host) {
        host = typeof buildTaskLinkAgentMarkElement === "function"
          ? buildTaskLinkAgentMarkElement(doc, entry.mark)
          : null;
        if (!host || !placement || !placement.parentNode ||
          typeof placement.parentNode.insertBefore !== "function") {
          return;
        }
        placement.parentNode.insertBefore(host, placement.nextSibling || null);
      } else if (typeof paintTaskLinkAgentMarkElement === "function") {
        paintTaskLinkAgentMarkElement(host, entry.mark);
      }
      if (typeof this.taskLinkMarkReadingSetAttribute === "function") {
        this.taskLinkMarkReadingSetAttribute(host, TASK_LINK_AGENT_MARK_READING_ATTR, sourcePath);
        this.taskLinkMarkReadingSetAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR, sourcePath);
      }
      this.taskLinkAgentMarkReadingArm(host, entry.mark);
      if (options && options.seen instanceof Set) options.seen.add(host);
      try {
        let connected = true;
        try {
          if (anchor && anchor.isConnected === false) connected = false;
          else if (host && host.isConnected === false) connected = false;
        } catch (error) {
          connected = true;
        }
        if (typeof this.taskLinkAgentMarksNoteModel === "function") {
          this.taskLinkAgentMarksNoteModel(entry.mark, {
            connected,
            quiet: Boolean(options && options.quiet),
          });
        }
      } catch (error) {
        // Liveness bookkeeping is best-effort.
      }
      for (const duplicate of this.taskLinkAgentMarkReadingNextHosts(placement).slice(1)) {
        this.taskLinkAgentMarkReadingRemoveNode(duplicate);
      }
    } catch (error) {
      // A bad link never breaks the note renderer.
    }
  }

  // Nested Tasks query rows keep their own origin. Nested dedicated
  // ledger rows under a Tasks-styled parent checkbox still belong to
  // this note and must keep their robots when that parent is retried.
  taskLinkAgentMarkReadingSkipNestedQueryRow(anchor, renderRow) {
    try {
      if (!renderRow || typeof this.taskLinkMarkReadingAnchorBelongsToRow !== "function") {
        return false;
      }
      if (this.taskLinkMarkReadingAnchorBelongsToRow(anchor, renderRow)) return false;
      const owner = typeof this.taskLinkMarkReadingClosestListItem === "function"
        ? this.taskLinkMarkReadingClosestListItem(anchor)
        : null;
      if (!owner || owner === renderRow) return false;
      return Boolean(
        typeof this.taskLinkMarkReadingHasClass === "function" &&
        this.taskLinkMarkReadingHasClass(owner, "plugin-tasks-list-item"),
      );
    } catch (error) {
      return true;
    }
  }

  renderTaskLinkAgentMarksIn(el, ctx, skipQuerySchedule = false) {
    this.taskLinkAgentMarkReadingPainting = true;
    try {
      if (!el || !ctx) return;
      const anchors = typeof this.taskLinkMarkReadingAnchors === "function"
        ? this.taskLinkMarkReadingAnchors(el, "a.internal-link")
        : [];
      const resolved = new Map();
      const agentMemo = new Map();
      const now = typeof this.taskLinkAgentMarksNow === "function"
        ? this.taskLinkAgentMarksNow()
        : new Date();
      const seen = new Set();
      const renderRow = (typeof this.taskLinkMarkReadingTag === "function"
        ? this.taskLinkMarkReadingTag(el) : "") === "LI" &&
        typeof this.taskLinkMarkReadingIsQueryRow === "function" &&
        this.taskLinkMarkReadingIsQueryRow(el, el)
        ? el
        : null;
      for (const anchor of anchors) {
        try {
          if (this.taskLinkAgentMarkReadingSkipNestedQueryRow(anchor, renderRow)) {
            continue;
          }
          const candidate = typeof this.taskLinkMarkReadingIsCandidate === "function"
            ? this.taskLinkMarkReadingIsCandidate(anchor)
            : false;
          if (!candidate) {
            if (typeof this.taskLinkMarkReadingRemoveAttribute === "function") {
              this.taskLinkMarkReadingRemoveAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR);
            }
            this.taskLinkAgentMarkReadingRemoveHost(anchor);
            continue;
          }
          let sourcePath = typeof this.taskLinkMarkReadingSourcePathFor === "function"
            ? this.taskLinkMarkReadingSourcePathFor(anchor, ctx, el)
            : (ctx && ctx.sourcePath) || "";
          if (!sourcePath && typeof this.taskLinkMarkReadingAttribute === "function") {
            // A document-level pass cannot prove a Tasks parent origin.
            // Nested ledger rows already stamped from a child pass keep it.
            sourcePath = this.taskLinkMarkReadingAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR) || "";
          }
          if (!sourcePath) continue;
          if (typeof this.taskLinkMarkReadingSetAttribute === "function") {
            this.taskLinkMarkReadingSetAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR, sourcePath);
          }
          this.taskLinkAgentMarkReadingTrack(anchor);
          this.taskLinkAgentMarkReadingReconcile(anchor, sourcePath, { resolved, agentMemo, now, seen });
        } catch (error) {
          continue;
        }
      }
      try {
        const hosts = el && typeof el.querySelectorAll === "function"
          ? Array.from(el.querySelectorAll("." + TASK_LINK_AGENT_MARK_READING_CLASS))
          : [];
        for (const host of hosts) {
          if (seen.has(host)) continue;
          if (!this.taskLinkAgentMarkReadingIsOwnedHost(host, el)) continue;
          if (renderRow) {
            const hostAnchor = this.taskLinkAgentMarkReadingAnchorForHost(host);
            if (hostAnchor && typeof this.taskLinkMarkReadingAnchorBelongsToRow === "function" &&
              !this.taskLinkMarkReadingAnchorBelongsToRow(hostAnchor, renderRow)) {
              continue;
            }
          }
          this.taskLinkAgentMarkReadingRemoveNode(host);
        }
      } catch (error) {
        // Orphan cleanup is best-effort.
      }
      if (!skipQuerySchedule) this.scheduleTaskLinkAgentMarkReadingQueryRows(el, ctx);
    } catch (error) {
      // The post-processor is synchronous and never throws.
    } finally {
      this.taskLinkAgentMarkReadingPainting = false;
    }
  }

  taskLinkAgentMarkReadingRequestFrame(callback) {
    try {
      if (typeof callback !== "function") return;
      if (typeof this.taskLinkAgentMarkReadingFrame === "function") {
        this.taskLinkAgentMarkReadingFrame(callback);
        return;
      }
      if (typeof this.taskLinkMarkReadingRequestFrame === "function") {
        this.taskLinkMarkReadingRequestFrame(callback);
        return;
      }
      const scope = typeof window !== "undefined" && window
        ? window
        : typeof globalThis !== "undefined" ? globalThis : null;
      if (scope && typeof scope.requestAnimationFrame === "function") {
        scope.requestAnimationFrame(callback);
      } else {
        setTimeout(callback, 16);
      }
    } catch (error) {
      // A missed query-row frame leaves native links untouched.
    }
  }

  // Independent of Toggle task link marks: late Tasks/Dataview rows still
  // receive agent marks when the ring's query retries are gated off.
  scheduleTaskLinkAgentMarkReadingQueryRows(el, ctx) {
    try {
      if (this.agentChipsEnabled === false || !el || typeof el !== "object") return;
      const row = typeof taskThemeClosestRow === "function" ? taskThemeClosestRow(el) : null;
      const query = typeof this.taskLinkMarkReadingIsQueryRow === "function"
        ? this.taskLinkMarkReadingIsQueryRow(row, el)
        : false;
      let detached = false;
      try {
        detached = el.isConnected === false;
      } catch (error) {
        detached = false;
      }
      if (!query && !detached) return;
      if (!Array.isArray(this.taskLinkAgentMarkReadingQueue)) this.taskLinkAgentMarkReadingQueue = [];
      this.taskLinkAgentMarkReadingQueue.push({ el, ctx: ctx || null, frames: 0, waits: 0 });
      if (this.taskLinkAgentMarkReadingPending) return;
      this.taskLinkAgentMarkReadingPending = true;
      this.taskLinkAgentMarkReadingRequestFrame(() => this.runTaskLinkAgentMarkReadingQueryRows());
    } catch (error) {
      // Query-row retries are best-effort.
    }
  }

  cancelTaskLinkAgentMarkReadingQueryRows() {
    try {
      this.taskLinkAgentMarkReadingQueue = [];
      this.taskLinkAgentMarkReadingPending = false;
    } catch (error) {
      // Queue cleanup is best-effort.
    }
  }

  runTaskLinkAgentMarkReadingQueryRows() {
    try {
      this.taskLinkAgentMarkReadingPending = false;
      if (this.agentChipsEnabled === false) {
        this.cancelTaskLinkAgentMarkReadingQueryRows();
        return;
      }
      const queued = Array.isArray(this.taskLinkAgentMarkReadingQueue)
        ? this.taskLinkAgentMarkReadingQueue : [];
      this.taskLinkAgentMarkReadingQueue = [];
      let again = false;
      const done = new Set();
      for (const entry of queued) {
        try {
          if (!entry || !entry.el) continue;
          const row = typeof taskThemeClosestRow === "function"
            ? taskThemeClosestRow(entry.el) : null;
          if (!row) {
            const frames = (entry.frames || 0) + 1;
            if (frames <= TASK_LINK_AGENT_MARK_READING_DETACHED_RETRIES) {
              this.taskLinkAgentMarkReadingQueue.push({ ...entry, frames });
              again = true;
            }
            continue;
          }
          if (typeof this.taskLinkMarkReadingIsQueryRow === "function" &&
            !this.taskLinkMarkReadingIsQueryRow(row, entry.el)) continue;
          const marker = typeof this.taskLinkMarkReadingAttribute === "function"
            ? this.taskLinkMarkReadingAttribute(row, "data-task")
            : null;
          if (marker === null || marker === undefined) {
            const waits = (entry.waits || 0) + 1;
            if (waits <= TASK_LINK_AGENT_MARK_READING_PENDING_RETRIES) {
              this.taskLinkAgentMarkReadingQueue.push({ ...entry, waits });
              again = true;
            }
            continue;
          }
          if (done.has(row)) continue;
          done.add(row);
          this.renderTaskLinkAgentMarksIn(row, entry.ctx, true);
        } catch (error) {
          continue;
        }
      }
      if (again && this.taskLinkAgentMarkReadingQueue.length) {
        this.taskLinkAgentMarkReadingPending = true;
        this.taskLinkAgentMarkReadingRequestFrame(() => this.runTaskLinkAgentMarkReadingQueryRows());
      }
    } catch (error) {
      // A failed query frame never affects ordinary Reading links.
    }
  }

  sweepTaskLinkAgentMarksReading() {
    this.taskLinkAgentMarkReadingPainting = true;
    try {
      const resolved = new Map();
      const agentMemo = new Map();
      const now = typeof this.taskLinkAgentMarksNow === "function"
        ? this.taskLinkAgentMarksNow()
        : new Date();
      const seen = new Set();
      const docs = typeof this.taskLinkMarkReadingDocuments === "function"
        ? this.taskLinkMarkReadingDocuments()
        : (typeof document !== "undefined" && document ? [document] : []);
      for (const doc of docs) {
        const stamped = typeof this.taskLinkMarkReadingAnchors === "function"
          ? this.taskLinkMarkReadingAnchors(doc, "a[" + TASK_LINK_AGENT_MARK_READING_ATTR + "]")
          : [];
        for (const anchor of stamped) {
          try {
            const sourcePath = typeof this.taskLinkMarkReadingAttribute === "function"
              ? this.taskLinkMarkReadingAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR)
              : "";
            if (!sourcePath) {
              this.taskLinkAgentMarkReadingRemoveHost(anchor);
              continue;
            }
            this.taskLinkAgentMarkReadingReconcile(anchor, sourcePath, {
              resolved, agentMemo, now, seen,
            });
          } catch (error) {
            continue;
          }
        }
        const rows = typeof this.taskLinkMarkReadingQueryRows === "function"
          ? this.taskLinkMarkReadingQueryRows(doc)
          : [];
        for (const row of rows) {
          try {
            const origin = typeof this.taskThemeOriginFor === "function"
              ? this.taskThemeOriginFor(row, row, null)
              : null;
            const ctx = {
              sourcePath: origin && typeof origin.path === "string" ? origin.path : "",
            };
            const anchors = typeof this.taskLinkMarkReadingAnchors === "function"
              ? this.taskLinkMarkReadingAnchors(row, "a.internal-link")
              : [];
            for (const anchor of anchors) {
              try {
                if (this.taskLinkAgentMarkReadingSkipNestedQueryRow(anchor, row)) continue;
                if (typeof this.taskLinkMarkReadingAttribute === "function" &&
                  this.taskLinkMarkReadingAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR)) {
                  continue;
                }
                if (typeof this.taskLinkMarkReadingIsCandidate === "function" &&
                  !this.taskLinkMarkReadingIsCandidate(anchor)) continue;
                const sourcePath = typeof this.taskLinkMarkReadingSourcePathFor === "function"
                  ? this.taskLinkMarkReadingSourcePathFor(anchor, ctx, row)
                  : "";
                if (!sourcePath) continue;
                if (typeof this.taskLinkMarkReadingSetAttribute === "function") {
                  this.taskLinkMarkReadingSetAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR, sourcePath);
                }
                this.taskLinkAgentMarkReadingTrack(anchor);
                this.taskLinkAgentMarkReadingReconcile(anchor, sourcePath, {
                  resolved, agentMemo, now, seen,
                });
              } catch (error) {
                continue;
              }
            }
          } catch (error) {
            continue;
          }
        }
        try {
          const hosts = doc && typeof doc.querySelectorAll === "function"
            ? Array.from(doc.querySelectorAll("." + TASK_LINK_AGENT_MARK_READING_CLASS))
            : [];
          for (const host of hosts) {
            if (seen.has(host)) continue;
            if (!this.taskLinkAgentMarkReadingIsOwnedHost(host, doc)) continue;
            this.taskLinkAgentMarkReadingRemoveNode(host);
          }
        } catch (error) {
          // Orphan cleanup is best-effort.
        }
      }
      for (const anchor of this.taskLinkAgentMarkReadingTrackedAnchors()) {
        try {
          if (anchor.isConnected !== false) continue;
          const sourcePath = typeof this.taskLinkMarkReadingAttribute === "function"
            ? this.taskLinkMarkReadingAttribute(anchor, TASK_LINK_AGENT_MARK_READING_ATTR)
            : "";
          if (!sourcePath) {
            this.taskLinkAgentMarkReadingRemoveHost(anchor);
            continue;
          }
          this.taskLinkAgentMarkReadingReconcile(anchor, sourcePath, {
            resolved, agentMemo, now, seen, quiet: true,
          });
        } catch (error) {
          continue;
        }
      }
      this.taskLinkAgentMarkReadingSyncReturnObserver();
    } catch (error) {
      // The cross-window sweep is best-effort.
    } finally {
      this.taskLinkAgentMarkReadingPainting = false;
    }
  }
}
