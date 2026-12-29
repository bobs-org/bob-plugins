// Took card model: defensive decoding of Bob's past_record offer plus the
// caller's provisional Today/ribbon snapshot. Bob supplies every window.

function tookCardBead(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name == null ? "" : raw.name).trim();
  const start = String(raw.start == null ? "" : raw.start).trim();
  const end = String(raw.end == null ? "" : raw.end).trim();
  if (!name || !start || !end) return null;
  return {
    name,
    start,
    end,
    clock: typeof raw.clock === "string" ? raw.clock : "on",
    hue: typeof raw.hue === "string" ? raw.hue : "",
    running: raw.running === true,
  };
}

function tookCardNormalizeWindow(value) {
  const text = String(value == null ? "" : value).trim();
  const match = /^(\d{4})-(\d{4})$/.exec(text);
  if (!match) return null;
  const valid = (part) => {
    const hour = Number(part.slice(0, 2));
    const minute = Number(part.slice(2, 4));
    return hour < 24 && minute < 60;
  };
  if (!valid(match[1]) || !valid(match[2])) return null;
  return {
    start: match[1].slice(0, 2) + ":" + match[1].slice(2),
    end: match[2].slice(0, 2) + ":" + match[2].slice(2),
  };
}

function tookCardNormalizeProvisional(input) {
  try {
    const source = input && typeof input === "object" ? input : {};
    const provisional = source.provisional && typeof source.provisional === "object" ? source.provisional : source;
    const task = provisional.task && typeof provisional.task === "object" ? provisional.task : {};
    const ribbon = provisional.ribbon && typeof provisional.ribbon === "object" ? provisional.ribbon : null;
    const segments = ribbon && Array.isArray(ribbon.segments) ? ribbon.segments.slice() : [];
    const safeRibbon = ribbon ? { ...ribbon, segments } : null;
    return {
      title: String(task.title || provisional.title || "Completed task").trim() || "Completed task",
      name: String(task.name || provisional.name || "").trim(),
      clock: String(task.clock || provisional.clock || "on"),
      hue: task.hue || provisional.hue || null,
      asOf: String(provisional.asOf || provisional.as_of || ""),
      slotLabel: typeof provisional.slotLabel === "string" ? provisional.slotLabel.trim() : "",
      ribbon: safeRibbon,
      offer: null,
    };
  } catch (_error) {
    return { title: "Completed task", name: "", clock: "on", hue: null, asOf: "", slotLabel: "", ribbon: null, offer: null };
  }
}

function tookCardNormalizeOffer(raw) {
  try {
    const root = raw && typeof raw === "object" ? raw : {};
    const source = root.past_record && typeof root.past_record === "object"
      ? root.past_record
      : root.offer && typeof root.offer === "object" ? root.offer : root;
    if (source.supported !== true || source.eligible !== true) return null;
    const slots = (Array.isArray(source.slots) ? source.slots : []).slice(0, 6).map((slot) => {
      if (!slot || typeof slot !== "object") return null;
      const options = (Array.isArray(slot.options) ? slot.options : []).filter((option) =>
        option && Number.isInteger(option.n) && option.n >= 1 && option.n <= 9,
      ).map((option) => ({
        n: option.n,
        minutes: Number.isFinite(Number(option.minutes)) ? Number(option.minutes) : option.n * 5,
        verdict: ["ok", "trim", "refuse"].includes(option.verdict) ? option.verdict : "refuse",
        answer: typeof option.answer === "string" ? option.answer : "",
        window: tookCardNormalizeWindow(option.window),
        manual: typeof option.manual === "string" ? option.manual : "",
        trim: option.trim && typeof option.trim === "object"
          ? { name: String(option.trim.name || ""), minutes: Number(option.trim.minutes) || 0 }
          : null,
        code: typeof option.code === "string" ? option.code : "",
        message: typeof option.message === "string" ? option.message : "",
      }));
      const gap = slot.gap && typeof slot.gap === "object" ? {
        start: String(slot.gap.start || ""),
        end: String(slot.gap.end || ""),
        minutes: Number(slot.gap.minutes) || 0,
        note: typeof slot.gap.note === "string" ? slot.gap.note.trim() : "",
      } : null;
      return {
        key: String(slot.key || ""),
        kind: String(slot.kind || ""),
        label: String(slot.label || ""),
        edge: String(slot.edge || ""),
        rounded: Number(slot.rounded) || 0,
        gap,
        options,
      };
    }).filter((slot) => slot && slot.options.length);
    const defaultChoice = source.default && typeof source.default === "object" ? source.default : {};
    const defaultSlot = Math.max(0, Math.min(slots.length - 1, Number(defaultChoice.slot) || 0));
    const defaultN = Number.isInteger(defaultChoice.n) && defaultChoice.n >= 1 && defaultChoice.n <= 9
      ? defaultChoice.n
      : 1;
    const zero = source.zero && typeof source.zero === "object" ? source.zero : {};
    const hue = source.hue && typeof source.hue === "object" ? source.hue : null;
    const ribbon = source.ribbon && typeof source.ribbon === "object" ? {
      before: tookCardBead(source.ribbon.before),
      after: tookCardBead(source.ribbon.after),
    } : { before: null, after: null };
    return {
      name: String(source.name || "").trim(),
      clock: String(source.clock || "on"),
      hue: hue && typeof hue.hue === "string" ? hue.hue : "",
      hueName: hue && typeof hue.display === "string" ? hue.display : "",
      asOf: String(source.as_of || ""),
      default: {
        slot: defaultSlot,
        n: defaultN,
        answer: typeof defaultChoice.answer === "string" ? defaultChoice.answer : String(defaultN),
      },
      zeroLabel: typeof zero.label === "string" ? zero.label.trim() : "",
      slots,
      ribbon,
    };
  } catch (_error) {
    return null;
  }
}

function tookCardOption(offer, slotIndex, n) {
  try {
    const slot = offer && Array.isArray(offer.slots) ? offer.slots[slotIndex] : null;
    return slot && Array.isArray(slot.options) ? slot.options.find((option) => option.n === n) || null : null;
  } catch (_error) {
    return null;
  }
}

function tookCardOptionIsDirty(option, slot) {
  return Boolean(option && option.verdict !== "ok") || Boolean(slot && slot.gap && slot.gap.note);
}

// The caller names the slot itself until Bob's offer arrives, because a
// running Pomodoro can move the first one.
function tookCardPendingSlotLabel(provisional) {
  return provisional && provisional.slotLabel || "ending now";
}

// Bob says what `0` will do. Older offers have no label.
function tookCardFooterText(offer) {
  const zero = offer && offer.zeroLabel || "no session";
  return `Tab / ~ slot · h / l or arrows highlight · Enter / digits accept · dirty choice confirms · 0 ${zero} · = edit · Esc cancel`;
}

function tookCardSlotDescription(slot) {
  if (!slot) return "ending now";
  if (slot.gap && slot.gap.note) return `${slot.label} · ◦ ${slot.gap.note}`;
  return slot.label || "ending now";
}

function tookCardThemeHue(value) {
  const hue = value && typeof value === "object" ? value.hue : value;
  return typeof hue === "string" && /^[a-z]+$/.test(hue) ? hue : "gray";
}

