// Copy Moment parser, markdown, and close-key contract for videos Ref Cards.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {}
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {
      constructor(message) { TestNotice.messages.push(String(message)); }
    }, Plugin: TestPlugin,
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
class TestNotice {}
TestNotice.messages = [];
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const VIDEO_ID = "dQw4w9WgXcQ";

function field(tag = "input") {
  return {
    tagName: String(tag).toUpperCase(),
    closest(selector) {
      const parts = String(selector || "").split(",").map((part) => part.trim().toLowerCase());
      return parts.includes(String(tag).toLowerCase()) ? this : null;
    },
  };
}

function panel(containsTarget = true) {
  return {
    contains() { return containsTarget; },
  };
}

function keyEvent(key, extra = {}) {
  return {
    key,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    defaultPrevented: false,
    ...extra,
  };
}

test("Copy moment parser accepts clocks, seconds, and matching YouTube URLs", () => {
  assert.deepEqual(H.refNoteCardParseCopyMoment("1:23", VIDEO_ID), { ok: true, seconds: 83 });
  assert.deepEqual(H.refNoteCardParseCopyMoment("1:02:03", VIDEO_ID), { ok: true, seconds: 3723 });
  assert.deepEqual(H.refNoteCardParseCopyMoment("83", VIDEO_ID), { ok: true, seconds: 83 });
  assert.deepEqual(
    H.refNoteCardParseCopyMoment(`https://www.youtube.com/watch?v=${VIDEO_ID}&t=83s`, VIDEO_ID),
    { ok: true, seconds: 83 },
  );
  assert.deepEqual(
    H.refNoteCardParseCopyMoment(`https://youtu.be/${VIDEO_ID}?t=1h2m3s`, VIDEO_ID),
    { ok: true, seconds: 3723 },
  );
  assert.equal(H.refNoteCardParseCopyMoment("", VIDEO_ID).ok, false);
  assert.equal(H.refNoteCardParseCopyMoment("nope", VIDEO_ID).ok, false);
  assert.match(H.refNoteCardParseCopyMoment("0:83", VIDEO_ID).error, /Use 1:23/);
  assert.match(
    H.refNoteCardParseCopyMoment("https://www.youtube.com/watch?v=aaaaaaaaaaa&t=10s", VIDEO_ID).error,
    /different video/,
  );
  assert.match(
    H.refNoteCardParseCopyMoment(`https://www.youtube.com/watch?v=${VIDEO_ID}`, VIDEO_ID).error,
    /no timestamp/,
  );
  assert.equal(
    H.refNoteCardMomentMarkdown(VIDEO_ID, 83),
    `[1:23](https://www.youtube.com/watch?v=${VIDEO_ID}&t=83s)`,
  );
  assert.equal(
    H.refNoteCardMomentMarkdown(VIDEO_ID, 3723),
    `[1:02:03](https://www.youtube.com/watch?v=${VIDEO_ID}&t=3723s)`,
  );
});

test("Copy moment close keys dismiss outside the input and let q type inside it", () => {
  const box = panel(true);
  assert.equal(H.refNoteCardCopyMomentShouldClose(keyEvent("Escape"), box), true);
  assert.equal(H.refNoteCardCopyMomentShouldClose(keyEvent("[", { ctrlKey: true, code: "BracketLeft" }), box), true);
  assert.equal(H.refNoteCardCopyMomentShouldClose(keyEvent("q", { target: box }), box), true);
  assert.equal(H.refNoteCardCopyMomentShouldClose(keyEvent("q", { target: field("input") }), box), false);
  assert.equal(H.refNoteCardCopyMomentShouldClose(keyEvent("a"), box), false);
});

test("Copy moment copies markdown and reports invalid input inline", async () => {
  const copied = [];
  const modal = new H.RefNoteCardCopyMomentModal({}, {
    videoId: VIDEO_ID,
    sharedAtSeconds: 83,
    copyText: async (text) => { copied.push(text); return true; },
  });
  let closed = 0;
  modal.close = () => { closed += 1; };
  modal.inputEl = { value: "1:23" };
  modal.errorEl = { textContent: "" };
  await modal.copyMoment();
  assert.deepEqual(copied, [`[1:23](https://www.youtube.com/watch?v=${VIDEO_ID}&t=83s)`]);
  assert.equal(closed, 1);

  modal.inputEl.value = "nope";
  await modal.copyMoment();
  assert.match(modal.errorEl.textContent, /Use 1:23/);
  assert.equal(closed, 1);

  closed = 0;
  modal.handleCopyMomentKey(keyEvent("Escape"));
  assert.equal(closed, 1);
  modal.handleCopyMomentKey(keyEvent("[", { ctrlKey: true, code: "BracketLeft" }));
  assert.equal(closed, 2);
  modal.handleCopyMomentKey(keyEvent("q", { target: field("div") }));
  assert.equal(closed, 3);
  modal.handleCopyMomentKey(keyEvent("q", { target: field("input") }));
  assert.equal(closed, 3, "q types in the timestamp field");
});
