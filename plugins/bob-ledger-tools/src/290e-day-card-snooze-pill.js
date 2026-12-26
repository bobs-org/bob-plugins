// The snoozed meter's home: a pill beside TODAY on today's day card
// (`docs/snooze-marks.md` in bob-cli, "Plan chip"). The chip in the `bob-plan`
// block (`290c`) is the fallback, and styles.css hides it while a pill is
// mounted in the same pane. An empty queue must therefore remove the pill
// rather than hide it: the rule only asks whether the node exists.
//
// The meter reads the snoozed cache, its text included, so it never reads the
// note a second time and the cache's stale-read guard covers it too. It stays
// out of the card's signature: a tick updates this button, never the card.
const DAY_CARD_SNOOZE_CLASS = "bob-day-card-snooze";
const DAY_CARD_SNOOZE_TEXT_CLASS = "bob-day-card-snooze-text";

function dayCardSnoozeSet(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

class BobLedgerToolsDayCardSnoozeMixin {
  // Null when nothing is snoozed, and while Tasks or the caches are loading.
  dayCardSnoozeFace(now) {
    const { content, dailyPath } = this.snoozedCache || {};
    if (typeof content !== "string") return null;
    const data = this.snoozedPlanDataForRender(planBlockTasks(this.app), content, dailyPath, now);
    return snoozedMeterFace(snoozePlanMeterModel({
      available: data.snoozedAvailable,
      queue: data.snoozedQueue,
      today_count: data.snoozedTodayCount,
    }));
  }

  // The card has to be the one that says TODAY, and today's note has to be the
  // note it stands for. Around midnight only one of the two may hold.
  dayCardIsToday(card, now) {
    const daily = this.currentTodayDailyPath(now);
    return Boolean(daily)
      && card.getAttribute("data-intention-state") === "current"
      && sameVaultPath(card.getAttribute("data-intention-source"), daily);
  }

  // Every mounted card, in every window. A slot entry holds its card even while
  // Reading has the header parked; a body fallback leaves it in the note.
  dayCardSnoozeCards() {
    const cards = new Set();
    for (const { node, scope } of this.intentionCardSlotMap().values()) {
      if (node) cards.add(node);
      else for (const card of scope?.querySelectorAll?.("[data-intention-source]") || []) cards.add(card);
    }
    return cards;
  }

  dayCardSnoozeButton(card) {
    const doc = card.ownerDocument;
    const button = intentionCardDomEl(doc, "button", "");
    button.setAttribute("type", "button");
    const glyph = intentionCardDomEl(doc, "span", "bob-snooze-plan-glyph");
    glyph.setAttribute("aria-hidden", "true");
    button.appendChild(glyph);
    button.appendChild(intentionCardDomEl(doc, "span", DAY_CARD_SNOOZE_TEXT_CLASS));
    // CodeMirror must never take the click (or the caret) from the button.
    button.addEventListener("mousedown", (event) => { event.preventDefault(); });
    // A native button turns Enter and Space into this same click.
    button.addEventListener("click", (event) => {
      this.openSnoozedMeter(event, card.getAttribute("data-intention-source"));
    });
    return button;
  }

  paintDayCardSnoozeFace(card, face) {
    const mounted = card.querySelector(`.${DAY_CARD_SNOOZE_CLASS}`);
    if (!face) {
      mounted?.remove();
      return null;
    }
    // Without the kit's title row there is no TODAY to sit beside.
    const row = mounted ? null : card.querySelector(".bob-property-card-title-row");
    if (!mounted && !row) return null;
    const button = mounted || this.dayCardSnoozeButton(card);
    dayCardSnoozeSet(button, "class", `${DAY_CARD_SNOOZE_CLASS}${face.due ? " is-due" : ""}`);
    dayCardSnoozeSet(button, "title", face.label);
    dayCardSnoozeSet(button, "aria-label", face.label);
    const text = button.querySelector(`.${DAY_CARD_SNOOZE_TEXT_CLASS}`);
    if (text.textContent !== face.text) text.textContent = face.text;
    if (row) row.appendChild(button);
    return button;
  }

  // One new card, before it is mounted.
  paintDayCardSnooze(card, now = new Date()) {
    try {
      return this.paintDayCardSnoozeFace(card, this.dayCardIsToday(card, now) ? this.dayCardSnoozeFace(now) : null);
    } catch (error) {
      return null;
    }
  }

  // Runs with every plan-block repaint, plan block or not. The meter is only
  // worked out when today's card is mounted.
  refreshDayCardSnooze(now = new Date()) {
    try {
      let face;
      for (const card of this.dayCardSnoozeCards()) {
        const today = this.dayCardIsToday(card, now);
        if (today && face === undefined) face = this.dayCardSnoozeFace(now);
        this.paintDayCardSnoozeFace(card, today ? face : null);
      }
    } catch (error) {
      // The pill keeps its last text; the plan blocks still repaint.
    }
  }
}
