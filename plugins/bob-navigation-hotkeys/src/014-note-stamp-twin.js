// Shared note-stamp grammar (bob-note-stamp-twin-v1). Byte-identical copies
// live in bob-navigation-hotkeys and block-id-prompt. Port of bob-cli
// `src/native/note_stamp.rs`: dated notes carry the task-log minute as an
// italic lead `*YYYY-MM-DD HH:MM* — body` (human) or
// `*YYYY-MM-DD HH:MM · 🤖 NAME* — body` (agent). Readers drop only a
// canonical lead; date-colon and malformed stamps stay. `stampTaskNoteText`
// adds the birth-minute gate (bob-cli-y6) for notes on an existing task.

const NOTE_STAMP_EM_DASH_LEAD = " — ";
const NOTE_STAMP_SIGNER_SEP = " · 🤖 ";

function parseNoteStampCalendar(value) {
  const text = String(value == null ? "" : value);
  const length = text.length;
  if (length !== 10 && length !== 16) return null;
  if (text.charAt(4) !== "-" || text.charAt(7) !== "-") return null;
  for (let index = 0; index < length; index += 1) {
    if (index === 4 || index === 7) continue;
    if (length === 16 && index === 10) {
      if (text.charAt(index) !== " ") return null;
      continue;
    }
    if (length === 16 && index === 13) {
      if (text.charAt(index) !== ":") return null;
      continue;
    }
    const code = text.charCodeAt(index);
    if (code < 48 || code > 57) return null;
  }
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  if (month < 1 || month > 12) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > monthDays[month - 1]) return null;
  if (length === 16) {
    const hour = Number(text.slice(11, 13));
    const minute = Number(text.slice(14, 16));
    if (hour > 23 || minute > 59) return null;
    return { date: text.slice(0, 10), time: text.slice(11, 16) };
  }
  return { date: text.slice(0, 10), time: null };
}

function isNoteStampAgentName(value) {
  const name = String(value == null ? "" : value).trim();
  if (!name || name.length > 64) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/.test(name)) return false;
  return /[A-Za-z]/.test(name);
}

function classifyCanonicalNoteLead(text) {
  const value = String(text == null ? "" : text);
  if (value.charAt(0) !== "*") return null;
  const rest = value.slice(1);
  if (rest.length < 16) return null;
  const stamp = rest.slice(0, 16);
  const parsed = parseNoteStampCalendar(stamp);
  if (!parsed || !parsed.time) return null;
  const after = rest.slice(16);
  if (after.startsWith(NOTE_STAMP_SIGNER_SEP)) {
    const signed = after.slice(NOTE_STAMP_SIGNER_SEP.length);
    const star = signed.indexOf("*");
    if (star !== -1) {
      const name = signed.slice(0, star);
      const afterStar = signed.slice(star);
      if (
        isNoteStampAgentName(name) &&
        afterStar.charAt(0) === "*" &&
        afterStar.slice(1).startsWith(NOTE_STAMP_EM_DASH_LEAD)
      ) {
        const body = afterStar.slice(1 + NOTE_STAMP_EM_DASH_LEAD.length);
        if (body.trim() !== "") {
          return { kind: "canonical", signer: name };
        }
      }
    }
  }
  if (after.charAt(0) === "*" && after.slice(1).startsWith(NOTE_STAMP_EM_DASH_LEAD)) {
    const body = after.slice(1 + NOTE_STAMP_EM_DASH_LEAD.length);
    if (body.trim() !== "") {
      return { kind: "canonical", signer: null };
    }
  }
  return null;
}

function classifyDateColonNoteLead(text) {
  const value = String(text == null ? "" : text);
  if (value.length >= 16) {
    const parsed = parseNoteStampCalendar(value.slice(0, 16));
    if (parsed && parsed.time && value.slice(16).startsWith(": ")) {
      const body = value.slice(18);
      if (body.trim() !== "") {
        return {
          kind: "date-colon",
          date: parsed.date,
          time: parsed.time,
          body,
        };
      }
    }
  }
  if (value.length >= 10) {
    const parsed = parseNoteStampCalendar(value.slice(0, 10));
    if (parsed && !parsed.time && value.slice(10).startsWith(": ")) {
      const body = value.slice(12);
      if (body.trim() !== "") {
        return {
          kind: "date-colon",
          date: parsed.date,
          time: null,
          body,
        };
      }
    }
  }
  return null;
}

function classifyNoteText(text) {
  const canonical = classifyCanonicalNoteLead(text);
  if (canonical) return canonical;
  return classifyDateColonNoteLead(text);
}

function stampNoteText(text, minute, signer) {
  const value = String(text == null ? "" : text);
  const stamp = String(minute == null ? "" : minute);
  const name = typeof signer === "string" && signer ? signer : null;
  const lead = classifyNoteText(value);
  if (lead && lead.kind === "canonical") return value;
  if (lead && lead.kind === "date-colon") {
    const time = lead.time || "00:00";
    return name
      ? `*${lead.date} ${time}${NOTE_STAMP_SIGNER_SEP}${name}*${NOTE_STAMP_EM_DASH_LEAD}${lead.body}`
      : `*${lead.date} ${time}*${NOTE_STAMP_EM_DASH_LEAD}${lead.body}`;
  }
  return name
    ? `*${stamp}${NOTE_STAMP_SIGNER_SEP}${name}*${NOTE_STAMP_EM_DASH_LEAD}${value}`
    : `*${stamp}*${NOTE_STAMP_EM_DASH_LEAD}${value}`;
}

function stripNoteStamp(text) {
  const value = String(text == null ? "" : text);
  const lead = classifyNoteText(value);
  if (!lead || lead.kind !== "canonical") return value;
  const index = value.indexOf(NOTE_STAMP_EM_DASH_LEAD);
  return index === -1 ? value : value.slice(index + NOTE_STAMP_EM_DASH_LEAD.length);
}

// True iff `minute` (the gesture's `YYYY-MM-DD HH:MM` write minute) is
// exactly `birthMinute`, the owning task's valid `created_at`
// (`YYYY-MM-DDTHH:MM`, from the bob-ledger-tools `taskInstants` resolver).
// The whole minute is compared, never the day or the time alone, and an
// unknown birth (null) never matches.
function noteStampInBirthMinute(birthMinute, minute) {
  const birth = typeof birthMinute === "string" && birthMinute.charAt(10) === "T"
    ? parseNoteStampCalendar(`${birthMinute.slice(0, 10)} ${birthMinute.slice(11)}`)
    : null;
  const write = parseNoteStampCalendar(minute);
  return Boolean(
    birth && birth.time && write && write.time &&
      birth.date === write.date && birth.time === write.time,
  );
}

// Port of bob-cli `stamp_task_note_text`: stamp one first-level note filed
// on an existing task. A backdate, an existing lead, and an agent signer
// keep `stampNoteText`; a plain note a person writes in the task's
// recorded birth minute stays as typed. Callers exempt a note written with
// its task before reaching here.
function stampTaskNoteText(text, minute, signer, birthMinute) {
  const value = String(text == null ? "" : text);
  const name = typeof signer === "string" && signer ? signer : null;
  if (!name && !classifyNoteText(value) && noteStampInBirthMinute(birthMinute, minute)) {
    return value;
  }
  return stampNoteText(value, minute, name);
}
