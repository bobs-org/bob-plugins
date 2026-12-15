// --- Requirement birth minutes: document context and `api.reqInstants` ------
// bob-ledger-tools' side of bob-cli `docs/task-instants.md` §Requirements,
// over the byte-identical req-instants twin (`081a-req-instants-twin.js`),
// the display req forest (`taskReqForest`, `139-task-reqs.js`), and the
// task-instant resolver (`taskInstants`, `081-task-instants.js`). A req
// field renders only here, so a writer in another plugin stamps a req only
// while this namespace is loaded (`docs/develop/plugin-apis.md`).

// The write context for a new req head whose structural parent is the line
// at 0-based `parentIndex` of `contents` (the owner task or a req):
// `{ ownerIndex, ownerBirth, ownerRecurring, reference }`, where `reference`
// is R (`req_reference_minute`: the parent's effective birth minute, ending
// at the owner's valid `created_at`). `rows` may pass a precomputed
// `taskReqForest(contents)`. Null when the parent is neither a task line
// nor a req. Never throws.
function reqInstantsWriteContext(contents, parentIndex, rows) {
  try {
    const text = String(contents == null ? "" : contents).replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    if (!Number.isInteger(parentIndex) || parentIndex < 0 || parentIndex >= lines.length) {
      return null;
    }
    const forest = Array.isArray(rows) ? rows : taskReqForest(text);
    const parentRow = forest.find((row) => row && row.lineIndex === parentIndex) || null;
    let ownerIndex = null;
    if (parentRow) {
      ownerIndex = parentRow.ownerLine - 1;
    } else {
      const item = taskReqListItem(lines[parentIndex]);
      const checkbox = item && taskReqParseCheckbox(item.body);
      if (checkbox && taskReqCarriesGlobalFilter(checkbox.rest)) {
        ownerIndex = parentIndex;
      }
    }
    if (!Number.isInteger(ownerIndex) || ownerIndex < 0 || ownerIndex >= lines.length) {
      return null;
    }
    const ownerLine = lines[ownerIndex];
    const resolved = taskInstants(ownerLine);
    const ownerBirth = resolved && resolved.created ? resolved.created.minute || null : null;
    return Object.freeze({
      ownerIndex,
      ownerBirth,
      ownerRecurring: reqBirthIsRecurringLine(ownerLine),
      reference: reqBirthReferenceMinute(forest, ownerBirth, parentRow ? parentIndex : null),
    });
  } catch (error) {
    return null;
  }
}

// Gate one new req head written under the line at 0-based `parentIndex`
// of `contents` with the gesture minute `minute` (`reqBirthStamp` over
// `reqInstantsWriteContext`). `options.inCreationSession` exempts a head
// written in its owner's creation session. A parent without an owner keeps
// the head plain. Never throws: on failure the head comes back unchanged.
function reqInstantsGateIn(contents, parentIndex, head, minute, options) {
  const text = String(head == null ? "" : head);
  try {
    const context = reqInstantsWriteContext(contents, parentIndex);
    if (context === null) {
      return text;
    }
    const settings = options && typeof options === "object" ? options : {};
    return reqBirthStamp(
      text,
      minute,
      context.reference,
      context.ownerRecurring,
      settings.inCreationSession === true,
    );
  } catch (error) {
    return text;
  }
}

// The `api.reqInstants` namespace (v1): the req-mode resolver, placer,
// remover, semantic-text peel, and write gate. Every member is synchronous
// and never throws.
function createReqInstantsApi() {
  const asText = (value) => (typeof value === "string" ? value : "");
  return Object.freeze({
    version: 1,
    key: REQ_INSTANTS_KEY,
    resolve: (line) => {
      try {
        return reqBirth(line);
      } catch (error) {
        return null;
      }
    },
    peel: (text) => {
      try {
        return reqBirthPeel(text);
      } catch (error) {
        return asText(text);
      }
    },
    place: (line, minute) => {
      try {
        return reqBirthPlace(line, minute);
      } catch (error) {
        return { line: asText(line), changed: false, refused: REQ_INSTANTS_ISSUE.misplaced };
      }
    },
    remove: (line) => {
      try {
        return reqBirthRemove(line);
      } catch (error) {
        return asText(line);
      }
    },
    stamp: (head, minute, reference, ownerRecurring, inCreationSession) => {
      try {
        return reqBirthStamp(head, minute, reference, ownerRecurring, inCreationSession);
      } catch (error) {
        return asText(head);
      }
    },
    context: (contents, parentIndex) => reqInstantsWriteContext(contents, parentIndex),
    gate: (contents, parentIndex, head, minute, options) =>
      reqInstantsGateIn(contents, parentIndex, head, minute, options),
  });
}
