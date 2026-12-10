// Test-facing exports for the `#task #chapter` bookmark mark.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CHAPTER_TASK_TAG_TEXT,
      CHAPTER_TASK_MARK_TOOLTIP,
      CHAPTER_TASK_MARK_LABEL,
      CHAPTER_TASK_MARK_CLASS,
      CHAPTER_TASK_HIDDEN_CLASS,
      chapterTaskPairEnd,
      isChapterTaskTagAnchor,
      chapterTaskPairAnchor,
      annotateChapterTaskMark,
      stripChapterTaskHidden,
      buildChapterTaskTagElement,
      ChapterTaskMarkWidget,
    });
  }
} catch (_) {}
