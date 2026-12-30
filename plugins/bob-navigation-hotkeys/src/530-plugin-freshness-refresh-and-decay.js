class BobNavigationHotkeysFreshnessDecayMixin {


  // Remember the walk anchor for the session (the Tasks cache lags, so
  // the jump reads the queue fresh but continues from the handled entry's
  // surviving successor or predecessor), then show the adjusted-counts
  // Notice on the upkeep meter. With `extra.deferNotice`, return the text
  // instead of showing it, so the shared advance tail can compose one
  // toast from the preamble and the landing.
  finishFreshStamp(queueBefore, countsBefore, refs, stamped, dateText, extra = {}) {
    this.endReviewWalkCurrentForRefs(refs);
    const matched = matchFreshStampRefs(queueBefore, refs);
    const changedRefs = (Array.isArray(refs) ? refs : []).filter(
      (_ref, index) =>
        Array.isArray(stamped) &&
        stamped[index] &&
        stamped[index].after !== stamped[index].before,
    );
    const changedMatch = matchFreshStampRefs(queueBefore, changedRefs);
    const landing = this.reviewLanding;
    if (
      landing &&
      landing.day === dateText &&
      Array.isArray(changedMatch.keys) &&
      changedMatch.keys.includes(landing.key)
    ) {
      this.recordReviewAnswer(
        { ...landing, rowKey: landing.key, queueBefore },
        (extra && extra.journalOutcome) || "keep",
        changedMatch.keys.map((key) => ({ key })),
      );
    }
    this.reviewAnchor =
      matched.count > 0
        ? buildReviewAnchor(queueBefore, matched.keys, matched.rank, dateText, {
            answered: true,
          })
        : null;
    const changed = stamped.filter(
      (entry) => entry.after !== entry.before,
    ).length;
    const counts =
      countsBefore && typeof countsBefore === "object" ? countsBefore : {};
    const dueBefore = Math.max(
      0,
      Math.floor(numericOrDefault(counts.due, 0)),
    );
    const newBefore = Math.max(
      0,
      Math.floor(numericOrDefault(counts.new, 0)),
    );
    const upkeepBefore = Number.isInteger(counts.upkeepToday)
      ? counts.upkeepToday
      : Math.max(
        0,
        Math.floor(numericOrDefault(counts.refreshedToday, 0)),
      );
    // Lane stamps (Pending/Next) never grow upkeep: only stamped tasks
    // that stay outside the lanes count.
    const newlyUpkept = stamped.filter((entry) => {
      if (freshStampLineHasToday(entry.before, dateText)) {
        return false;
      }
      const status = getObsidianTaskCheckboxStatus(entry.after);
      return status !== "/" && status !== "*";
    }).length;
    // Only actual streak increments tail the notice; preserves, same-day
    // repeats, and stale-cache mismatches report no `kept N×`.
    const kept = countFreshStampKept(stamped);
    const skipTail =
      extra && typeof extra.skipTail === "string" ? extra.skipTail : "";
    const message =
      buildFreshStampNotice({
        changed,
        dueAfter: Math.max(0, dueBefore - matched.count),
        newAfter: Math.max(0, newBefore - matched.newCount),
        refreshedAfter: upkeepBefore + newlyUpkept,
        budget:
          counts.budget === undefined || counts.budget === null
            ? null
            : counts.budget,
        kept,
        workLogWrittenCount: extra && extra.workLogWrittenCount,
        rottenLogWrittenCount: extra && extra.rottenLogWrittenCount,
      }) + skipTail;
    if (extra && extra.deferNotice === true) {
      return message;
    }
    new Notice(message);
    return undefined;
  }

  // Decision card: open, revalidate, and commit (`docs/freshness.md` §2a).
  // The card opens for one exact, due, at-limit source task and writes
  // nothing until approval. Every approval revalidates the task line,
  // the local day, the decay config, the trigger eligibility, the plan
  // inputs (keeps, interval, scheduled and priority values), the task's
  // child block (Schedule Log preimages), and the priority ladder
  // config, then reuses the previewed plan/date through the existing
  // transactional writers — one source-note decision is one undo step.
  // Stale inputs write nothing and rebuild for a fresh choice.

  // Normalized decay policy from the ledger api, with counting defaults
  // when the namespace is old or throwing. Per-rung allowances resolve
  // through the `keeps` fallback, mirroring `freshnessDecayLimitFor`
  // in ledger-tools. Never throws.
  readFreshnessDecayPolicy(api) {
    const rungLimit = (decay, key, fallback) => {
      try {
        const value = decay ? decay[key] : undefined;
        if (value === false) return false;
        if (Number.isInteger(value) && value >= 0 && value <= 999) return value;
        return fallback;
      } catch (error) {
        return fallback;
      }
    };
    const fallback = Object.freeze({
      enabled: true,
      keeps: 3,
      pending: 3,
      next: 3,
      ready: 3,
      enter: null,
      invalid: false,
    });
    try {
      if (api && typeof api.config === "function") {
        const config = api.config();
        const decay =
          config && config.decay && typeof config.decay === "object"
            ? config.decay
            : {};
        const keeps = Number.isInteger(decay.keeps) && decay.keeps >= 0 && decay.keeps <= 999
          ? decay.keeps
          : 3;
        return Object.freeze({
          enabled: decay.enabled !== false,
          keeps,
          pending: rungLimit(decay, "pending", keeps),
          next: rungLimit(decay, "next", keeps),
          ready: rungLimit(decay, "ready", keeps),
          enter:
            typeof decay.enter === "string" && decay.enter !== ""
              ? decay.enter
              : null,
          invalid: config ? config.invalid === true : false,
        });
      }
    } catch (error) {
      // Fall through to the counting defaults below.
    }
    return fallback;
  }

  // One rung's effective keep allowance out of a normalized decay
  // policy: an integer 0-999 ("ask at N") or false (count and log,
  // never ask). `rung` is WIP, Next, Ready, or a P-level label.
  // Never throws.
  freshnessDecayAllowanceFor(policy, rung) {
    try {
      const safe = policy && typeof policy === "object" ? policy : {};
      const fallback = Number.isInteger(safe.keeps) && safe.keeps >= 0 ? safe.keeps : 3;
      const key = rung === "WIP" ? "pending" : rung === "Next" ? "next" : "ready";
      const value = safe[key];
      if (value === false) return false;
      if (Number.isInteger(value) && value >= 0 && value <= 999) return value;
      return fallback;
    } catch (error) {
      return 3;
    }
  }

  // Load the priority ladder through the real config file, never
  // `this.config`. Tests stub `freshnessDecayConfigLoadOptions`.
  loadFreshnessDecayPrioritySnapshot() {
    const options =
      this.freshnessDecayConfigLoadOptions &&
      typeof this.freshnessDecayConfigLoadOptions === "object"
        ? this.freshnessDecayConfigLoadOptions
        : {};
    return loadFreshnessDecayPrioritySnapshot(options);
  }

  getFreshnessDecayCardOpeningKeys(advance) {
    const held = this.reviewRefreshHeldKeys instanceof Set
      ? this.reviewRefreshHeldKeys
      : new Set();
    const required = advance === true ? ["ctrl", "alt", "f"] : ["alt", "f"];
    return Object.freeze(required.filter((key) => held.has(key)));
  }

  // Build the card context for one resolved single-task trigger, or null
  // when the card cannot render (mixed versions, unusable plan) so the
  // caller falls back to counting. Never throws.
  buildFreshnessDecayCardCtx(cm, cursor, content, filePath, resolved, queueBefore, options) {
    try {
      const api = getReviewFreshnessApi(this.app);
      if (!api || !freshnessSupportsDecayDecisions(api)) {
        return null;
      }
      const settings = options && typeof options === "object" ? options : {};
      const dateText = String(settings.dateText || "");
      const line = resolved && resolved.target ? resolved.target.line : NaN;
      const raw = resolved && resolved.target ? String(resolved.target.raw || "") : "";
      if (!Number.isInteger(line) || !raw || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
        return null;
      }
      const match = resolved.match;
      const entry = match && match.entry ? match.entry : null;
      const decay = this.readFreshnessDecayPolicy(api);
      const snapshot = this.loadFreshnessDecayPrioritySnapshot();
      const property = snapshot.property;
      const rung = rottenKeepRungForTarget(raw, entry, property);
      const keeps = parseKeepsCount(raw);
      const limit = this.freshnessDecayAllowanceFor(decay, rung);
      const intervalDays = resolveFreshnessDecayIntervalDays(api, entry, raw, content);
      const schedulesName =
        property && typeof property.schedules === "string" ? property.schedules : "";
      const scheduledField =
        schedulesName ? findBulletPropertyField(raw, schedulesName) : null;
      const currentScheduled = normalizeBulletPropertyValue(
        scheduledField ? scheduledField.value : "",
      );
      const priorityField =
        property && typeof property.name === "string"
          ? findBulletPropertyField(raw, property.name)
          : null;
      const currentValue = normalizeBulletPropertyValue(
        priorityField ? priorityField.value : "",
      );
      const plan = planFreshnessDecayCard({
        keeps,
        intervalDays,
        freshnessDecay: {
          enabled: decay.enabled,
          keeps: decay.keeps,
          pending: decay.pending,
          next: decay.next,
          ready: decay.ready,
          enter: decay.enter,
          invalid: decay.invalid,
        },
        rung,
        property,
        priorityLoadError: snapshot.loadError,
        baseDate: new Date(),
        random: Math.random,
        currentScheduled,
        content: String(content || ""),
        taskLine: line,
      });
      if (!plan || plan.valid !== true) {
        return null;
      }
      const childBlock = snapshotFreshnessDecayChildBlock(
        String(content || ""),
        line,
      );
      const priorityConfig = snapshot.priorityConfig;
      const taskText = cleanTaskDisplayText(raw);
      const noteBase = String(filePath || "").split("/").pop() || String(filePath || "");
      const createdField = findBulletPropertyField(raw, "created");
      const age = formatFreshnessDecayCapturedAge(
        createdField ? createdField.value : "",
        dateText,
      );
      const subtitle = age
        ? `${taskText} · ${noteBase} · ${age}`
        : `${taskText} · ${noteBase}`;
      const rottenHistory = readRottenLog(String(content || ""), line);
      const keepsAfter = Math.min(keeps + 1, 999);
      return Object.freeze({
        cm,
        filePath: String(filePath || ""),
        line,
        rawLine: raw,
        invokeCh: cursor && Number.isInteger(cursor.ch) ? cursor.ch : 0,
        dateText,
        advance: settings.advance === true,
        queueBefore: Array.isArray(queueBefore) ? queueBefore : [],
        entry,
        keeps,
        keepsAfter,
        rottenHistory,
        limit,
        rung,
        intervalDays,
        currentScheduled,
        currentValue,
        childBlock,
        config: snapshot.config,
        property,
        priorityConfig,
        priorityLoadError: snapshot.loadError,
        decay,
        openingKeys: this.getFreshnessDecayCardOpeningKeys(settings.advance === true),
        plan,
        rows: buildFreshnessDecayCardRows(plan),
        subtitle,
      });
    } catch (error) {
      return null;
    }
  }

  // Open the card for one trigger. True when the gesture is consumed
  // (card open, or a notice explains why nothing was written); false
  // when the caller should fall back to counting.
  async maybeOpenFreshnessDecayCard(cm, cursor, content, filePath, resolved, queueBefore, options) {
    try {
      if (this.activeFreshnessDecayCard) {
        new Notice("A decision card is already open");
        return true;
      }
      const cardCtx = this.buildFreshnessDecayCardCtx(
        cm,
        cursor,
        content,
        filePath,
        resolved,
        queueBefore,
        options,
      );
      if (!cardCtx) {
        return false;
      }
      return this.openFreshnessDecayCard(cardCtx);
    } catch (error) {
      return false;
    }
  }

  openFreshnessDecayCard(cardCtx) {
    try {
      if (!cardCtx || this.activeFreshnessDecayCard) {
        return false;
      }
      const modal = new FreshnessDecayCardModal(this.app, {
        title: cardCtx.plan.title || `Kept ${cardCtx.keeps} reviews in a row`,
        subtitle: cardCtx.subtitle,
        rows: cardCtx.rows,
        openingKeys: cardCtx.openingKeys,
        rottenHeader: buildFreshnessDecayRottenHeaderLine(cardCtx.rottenHistory),
        rotten: {
          raw: cardCtx.rawLine,
          entry: cardCtx.entry,
          keepsBefore: cardCtx.keeps,
          keepsAfter: cardCtx.keepsAfter,
          history: cardCtx.rottenHistory,
          dateText: cardCtx.dateText,
          advance: cardCtx.advance,
          sourcePath: cardCtx.filePath,
          line: cardCtx.line,
        },
        onChoose: (action) => {
          if (action === "drop") {
            void (async () => {
              let applied = false;
              try {
                applied = await this.applyFreshnessDecayCardChoice(cardCtx, action);
              } catch (_error) {
                applied = false;
              }
              if (applied === true) {
                try {
                  const modal = this.activeFreshnessDecayCard;
                  this.activeFreshnessDecayCard = null;
                  if (modal) {
                    try { modal.settled = true; } catch (_error) {}
                    if (typeof modal.close === "function") modal.close();
                  }
                } catch (_error) {
                  this.activeFreshnessDecayCard = null;
                }
              } else {
                try {
                  const modal = this.activeFreshnessDecayCard;
                  if (modal) modal.dropDispatched = false;
                } catch (_error) {}
              }
            })();
            return;
          }
          this.activeFreshnessDecayCard = null;
          void this.applyFreshnessDecayCardChoice(cardCtx, action);
        },
        onStayReason: (reason) => {
          // The Stay stage submits asynchronously, so the card context is
          // revalidated again at submit inside the choice path.
          this.activeFreshnessDecayCard = null;
          void this.applyFreshnessDecayCardChoice(cardCtx, "stay", {
            reason,
          });
        },
        onDismiss: () => {
          // Esc changes nothing: no writes, no log entries, no
          // accounting, no walk advance; the anchor is retained.
          this.activeFreshnessDecayCard = null;
        },
      });
      this.activeFreshnessDecayCard = modal;
      modal.open();
      if (
        this.app && this.app.workspace && this.app.workspace.containerEl &&
        !moveFreshnessDecayModalToAppDocument(modal, this.app)
      ) {
        modal.close();
        this.activeFreshnessDecayCard = null;
        return false;
      }
      return true;
    } catch (error) {
      this.activeFreshnessDecayCard = null;
      return false;
    }
  }

  // Revalidate the previewed plan against live state immediately before
  // commit: the task line, the local day, the decay config, the trigger
  // eligibility, the plan inputs (keeps, interval, scheduled and priority
  // values), the task's child block (Schedule Log preimages), and the
  // priority ladder config. Child-log insertion positions are still
  // recomputed at commit; any child-log content change is stale and
  // rebuilds for a fresh choice. Returns `{ ok, live }`.
  revalidateFreshnessDecayCard(cardCtx) {
    const stale = (reason) => ({ ok: false, reason, live: null });
    try {
      if (!cardCtx || !cardCtx.cm || typeof cardCtx.cm.getValue !== "function") {
        return stale("no-editor");
      }
      const cm = cardCtx.cm;
      const liveContent = String(cm.getValue() || "");
      const liveLine = getEditorLine(cm, cardCtx.line);
      if (liveLine === null || liveLine !== cardCtx.rawLine) {
        return stale("task-line");
      }
      if (this.getFreshnessDateText() !== cardCtx.dateText) {
        return stale("local-day");
      }
      const api = getReviewFreshnessApi(this.app);
      if (!api || !freshnessSupportsDecayDecisions(api)) {
        return stale("freshness-api");
      }
      const decay = this.readFreshnessDecayPolicy(api);
      if (
        decay.enabled !== cardCtx.decay.enabled ||
        decay.keeps !== cardCtx.decay.keeps ||
        decay.pending !== cardCtx.decay.pending ||
        decay.next !== cardCtx.decay.next ||
        decay.ready !== cardCtx.decay.ready ||
        decay.enter !== cardCtx.decay.enter ||
        decay.invalid !== cardCtx.decay.invalid
      ) {
        return stale("config");
      }
      const queue = this.readFreshnessQueue(api);
      const match = matchFreshStampExactEntry(queue, {
        path: cardCtx.filePath,
        line: cardCtx.line,
        raw: liveLine,
      }, liveContent);
      if (match.ok !== true || !isFreshnessDecayDecisionEntry(match.entry)) {
        return stale("eligibility");
      }
      // The agent came back while the card was open.
      if (isLineInReviewLane(this.app, liveLine, cardCtx.filePath)) {
        return stale("in-review");
      }
      if (rottenKeepRungForTarget(liveLine, match.entry, cardCtx.property) !== cardCtx.rung) {
        return stale("rung");
      }
      if (parseKeepsCount(liveLine) !== cardCtx.keeps) {
        return stale("keeps");
      }
      if (
        resolveFreshnessDecayIntervalDays(api, match.entry, liveLine, liveContent) !==
        cardCtx.intervalDays
      ) {
        return stale("interval");
      }
      const snapshot = this.loadFreshnessDecayPrioritySnapshot();
      const property = snapshot.property;
      const schedulesName =
        property && typeof property.schedules === "string" ? property.schedules : "";
      const scheduledField =
        schedulesName ? findBulletPropertyField(liveLine, schedulesName) : null;
      if (
        normalizeBulletPropertyValue(scheduledField ? scheduledField.value : "") !==
        cardCtx.currentScheduled
      ) {
        return stale("scheduled");
      }
      const priorityField =
        property && typeof property.name === "string"
          ? findBulletPropertyField(liveLine, property.name)
          : null;
      if (
        normalizeBulletPropertyValue(priorityField ? priorityField.value : "") !==
        cardCtx.currentValue
      ) {
        return stale("priority");
      }
      if (
        snapshot.loadError !== cardCtx.priorityLoadError ||
        snapshot.priorityConfig !== cardCtx.priorityConfig
      ) {
        return stale("priority-config");
      }
      if (
        snapshotFreshnessDecayChildBlock(liveContent, cardCtx.line) !==
        cardCtx.childBlock
      ) {
        return stale("child-log");
      }
      return {
        ok: true,
        reason: null,
        live: Object.freeze({ content: liveContent, lineText: liveLine, queue }),
      };
    } catch (error) {
      return stale("unexpected");
    }
  }

  // Rebuild for a fresh choice after a stale commit: new preview, new
  // card. False when the task no longer decides, as in REVIEW — the next
  // press stamps — or when another task now sits on the card's line.
  async reopenFreshnessDecayCard(cardCtx) {
    try {
      const cm = cardCtx ? cardCtx.cm : null;
      if (!cm || typeof cm.getValue !== "function") {
        return false;
      }
      const content = String(cm.getValue() || "");
      const liveLine = getEditorLine(cm, cardCtx.line);
      if (liveLine === null) {
        return false;
      }
      // The card's own line is still in the note but no longer here: this
      // line is a neighbour. Other changed text may be an edit, which only
      // an in-place queue row can confirm, never the moved-row match.
      const sameLine = liveLine === cardCtx.rawLine;
      if (!sameLine && splitMarkdownContent(content).lines.includes(cardCtx.rawLine)) {
        return false;
      }
      const api = getReviewFreshnessApi(this.app);
      const queue = this.readFreshnessQueue(api);
      const match = matchFreshStampExactEntry(queue, {
        path: cardCtx.filePath,
        line: cardCtx.line,
        raw: liveLine,
      }, sameLine ? content : undefined);
      if (match.ok !== true || !isFreshnessDecayDecisionEntry(match.entry)) {
        return false;
      }
      if (isLineInReviewLane(this.app, liveLine, cardCtx.filePath)) {
        return false;
      }
      const cursor = getEditorCursor(cm) || { line: cardCtx.line, ch: 0 };
      const next = this.buildFreshnessDecayCardCtx(
        cm,
        cursor,
        content,
        cardCtx.filePath,
        {
          target: Object.freeze({
            line: cardCtx.line,
            path: cardCtx.filePath,
            raw: liveLine,
            counted: true,
          }),
          match,
        },
        queue,
        { dateText: cardCtx.dateText, advance: cardCtx.advance },
      );
      if (!next) {
        return false;
      }
      return this.openFreshnessDecayCard(next);
    } catch (error) {
      return false;
    }
  }

  async applyFreshnessDecayCardChoice(cardCtx, action, options = {}) {
    this.activeFreshnessDecayCard = null;
    try {
      const check = this.revalidateFreshnessDecayCard(cardCtx);
      if (!check.ok) {
        // Write nothing; rebuild for a fresh choice rather than applying
        // unseen dates or overwriting another edit.
        new Notice(REVIEW_QUEUE_CHANGED_NOTICE);
        await this.reopenFreshnessDecayCard(cardCtx);
        return false;
      }
      const key = String(action || "");
      const commitNow = options.now instanceof Date ? options.now : new Date();
      let applied = false;
      if (key === "step") {
        applied = await this.applyFreshnessDecayCardStep(cardCtx, check.live, commitNow);
      } else if (key === "stay") {
        const reason = options && typeof options.reason === "string" ? options.reason : "";
        applied = await this.applyFreshnessDecayCardStay(cardCtx, check.live, reason, commitNow);
      } else if (key === "notNow") {
        applied = await this.applyFreshnessDecayCardDeferral(
          cardCtx,
          check.live,
          cardCtx.plan.notNow,
        );
      } else if (key.startsWith("level:")) {
        const index = Number(key.slice("level:".length));
        const pick =
          cardCtx.plan.levels && Number.isInteger(index)
            ? cardCtx.plan.levels[index]
            : null;
        applied = await this.applyFreshnessDecayCardDeferral(cardCtx, check.live, pick);
      } else if (key === "lessOften") {
        // The picker form has not committed yet. The eventual writer records
        // lessOften only after its editor transaction succeeds.
        return await this.applyFreshnessDecayCardLessOften(cardCtx, check.live, commitNow);
      } else if (key === "reword") {
        applied = await this.applyFreshnessDecayCardReword(cardCtx, check.live, commitNow);
      } else if (key === "drop") {
        applied = await this.applyFreshnessDecayCardDrop(cardCtx, check.live, commitNow);
      } else if (key === "keep") {
        const reason =
          options && typeof options.reason === "string" ? options.reason : "";
        applied = await this.applyFreshnessDecayCardKeep(
          cardCtx,
          check.live,
          reason,
          commitNow,
        );
      }
      if (applied) {
        this.recordFreshnessDecayReviewAnswer(cardCtx, key);
      }
      return applied === true;
    } catch (error) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
  }

  // Walk bookkeeping shared by applied decisions: the handled entry keys
  // the walk anchor (the Tasks cache lags, so the jump reads the queue
  // fresh but continues from the surviving successor or predecessor).
  rememberFreshnessDecayCardAnchor(cardCtx) {
    try {
      this.endReviewWalkCurrentForRefs([{ path: cardCtx.filePath, raw: cardCtx.rawLine }]);
      const matched = matchFreshStampRefs(cardCtx.queueBefore, [
        { path: cardCtx.filePath, line: cardCtx.line, raw: cardCtx.rawLine },
      ]);
      this.reviewAnchor =
        matched.count > 0
          ? buildReviewAnchor(
              cardCtx.queueBefore,
              matched.keys,
              matched.rank,
              cardCtx.dateText,
              { answered: true },
            )
          : null;
    } catch (error) {
      this.reviewAnchor = null;
    }
  }

  // Successful Ctrl+Alt+F outcomes advance exactly once after commit —
  // except Reword, which leaves focus for editing, and failed or
  // dismissed secondary pickers, which stay due. The decay notice stays
  // its own toast; the tail lands with anchor-only planning, the lock,
  // and jump recording, and no preamble of its own.
  async maybeAdvanceFreshnessDecayWalk(cardCtx, action) {
    try {
      if (cardCtx && cardCtx.advance === true && action !== "reword") {
        return await this.jumpToDueTask(1, {
          fromStamp: this.reviewAnchor,
          fromAdvance: true,
        });
      }
    } catch (error) {
      return false;
    }
    return true;
  }

  // Resolve a previewed deferral pick to its configured level. Unknown
  // labels (or a missing ladder) refuse rather than inventing a level.
  resolveFreshnessDecayCardLevel(pick, property) {
    try {
      if (!property || !Array.isArray(property.levels)) {
        return null;
      }
      const label = normalizeBulletPropertyValue(pick ? pick.levelLabel : "");
      if (!label) {
        return null;
      }
      return (
        property.levels.find(
          (level) =>
            level && normalizeBulletPropertyValue(level.label) === label,
        ) || null
      );
    } catch (error) {
      return null;
    }
  }

  // Ready priority picks: preview and apply a deferral
  // through the existing priority writer. The previewed date persists
  // (what you see is what you get); Enter never cancels, including past
  // the last ladder level, where the planner already substituted a
  // same-level roll for this card only. Stamps and clears keeps through
  // the writer's own freshness step. One undo step.
  async applyFreshnessDecayCardDeferral(cardCtx, live, pick) {
    try {
      if (!pick || pick.available !== true) {
        new Notice("That choice is unavailable; nothing was written");
        return false;
      }
      const property = cardCtx.property;
      if (!property) {
        new Notice(
          `${cardCtx.priorityLoadError || "no `priority` property in bob/config.yml"}; nothing was written`,
        );
        return false;
      }
      const level = this.resolveFreshnessDecayCardLevel(pick, property);
      if (!level) {
        new Notice(REVIEW_QUEUE_CHANGED_NOTICE);
        return false;
      }
      const ok = await this.setBulletPriorityValue(
        cardCtx.cm,
        { line: cardCtx.line, ch: 0 },
        cardCtx.filePath,
        cardCtx.rawLine,
        property,
        level,
        {
          baseDate: getLocalDateStart(new Date()),
          precomputedRoll: { date: pick.date, offset: pick.offset },
          scheduleReasonOverride: pick.reason,
          settleNav: true,
          settleNavIdentity: cardCtx.advance !== true,
          today: cardCtx.dateText,
        },
      );
      if (!ok) {
        return false;
      }
      this.rememberFreshnessDecayCardAnchor(cardCtx);
      await this.maybeAdvanceFreshnessDecayWalk(cardCtx, "deferral");
      return true;
    } catch (error) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
  }

  // Less often (L): the next refresh preset strictly above the current
  // interval, stamped and cleared, with a dated review-reason Schedule
  // Log entry. At 90+ the existing custom refresh picker takes over,
  // constrained to a longer value ≤365; at 365 the row is unavailable.
  // One source-note decision is one undo step.
  async applyFreshnessDecayCardLessOften(cardCtx, live, now) {
    try {
      const lessOften = cardCtx.plan.lessOften;
      if (!lessOften || lessOften.available !== true) {
        new Notice("That choice is unavailable; nothing was written");
        return false;
      }
      if (lessOften.mode === "picker") {
        this.openFreshnessDecayLessOftenPicker(cardCtx);
        return true;
      }
      if (lessOften.mode !== "refresh" || !Number.isInteger(lessOften.afterDays)) {
        new Notice("That choice is unavailable; nothing was written");
        return false;
      }
      return await this.applyFreshnessDecayLessOftenDays(
        cardCtx,
        live,
        lessOften.beforeDays,
        lessOften.afterDays,
        now,
      );
    } catch (error) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
  }

  // Commit a Less often interval: refresh-set (which stamps and clears)
  // plus the dated review-reason entry in one editor transaction.
  async applyFreshnessDecayLessOftenDays(cardCtx, live, beforeDays, days, now) {
    try {
      if (
        !Number.isInteger(days) ||
        days <= beforeDays ||
        days < 1 ||
        days > 365
      ) {
        new Notice("That choice is unavailable; nothing was written");
        return false;
      }
      const refresher = this.getFreshnessRefreshLine();
      if (typeof refresher !== "function") {
        new Notice(REVIEW_FRESHNESS_API_REQUIRED_NOTICE);
        return false;
      }
      const reason = formatFreshnessDecisionLessOftenReason({
        beforeDays,
        afterDays: days,
        keeps: cardCtx.keeps,
        rung: cardCtx.rung,
      });
      if (!reason) {
        new Notice("Could not update task; no tasks were updated");
        return false;
      }
      if (isPomodoroFreshnessLedgerEntry(live.content, cardCtx.line)) {
        new Notice("Pomodoro ledger row · not updated");
        return false;
      }
      const nextLine = applyFreshRefreshLine(
        live.lineText,
        refresher,
        days,
        cardCtx.dateText,
        { content: live.content, line: cardCtx.line },
      );
      if (nextLine === live.lineText) {
        new Notice("Refresh unchanged; nothing was written");
        return false;
      }
      const stampText = formatTaskLogStamp(now instanceof Date ? now : new Date());
      const logPlan = planScheduleLogEntry(live.content, cardCtx.line, {
        stamp: stampText,
        from: cardCtx.currentScheduled,
        to: cardCtx.currentScheduled,
        reason,
      });
      const split = splitMarkdownContent(live.content);
      const lines = split.lines.slice();
      lines[cardCtx.line] = nextLine;
      applyScheduleLogEntryToLines(lines, logPlan);
      const content = lines.join(split.lineEnding);
      const settled = this.applyNavSettledEditorWrite(cardCtx.cm, cardCtx.filePath, {
        expected: live.content,
        contents: content,
        cursor: {
          line: cardCtx.line,
          ch: Math.min(cardCtx.invokeCh, nextLine.length),
        },
        identity: cardCtx.advance === true
          ? null
          : navTaskSettleIdentityAtLine(content, cardCtx.line),
        today: cardCtx.dateText,
      });
      if (!settled || settled.applied !== true) {
        new Notice("Could not update task; no tasks were updated");
        return false;
      }
      this.recordFreshnessDecayReviewAnswer(cardCtx, "lessOften");
      this.rememberFreshnessDecayCardAnchor(cardCtx);
      new Notice(`Less often · every ${beforeDays} → ${days} days · kept ${cardCtx.keeps}×`);
      await this.maybeAdvanceFreshnessDecayWalk(cardCtx, "lessOften");
      return true;
    } catch (error) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
  }
}
