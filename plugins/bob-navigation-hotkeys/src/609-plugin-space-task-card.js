// Physical Space in Vim normal mode opens the Task Card. Eligibility is
// decided before any cursor move, modal, or notice. Unclaimed presses leave
// Vim motion, event propagation, and pending input untouched. Note-editor
// fallbacks stay on the palette command and `=`; Space never opens them.

function taskCardSpaceKeyBufferText(value) {
  if (Array.isArray(value)) return value.join("");
  return typeof value === "string" ? value : "";
}

function taskCardSpaceDigitsOnly(value) {
  const text = taskCardSpaceKeyBufferText(value);
  return text.length === 0 || /^[1-9]\d*$/.test(text);
}

function taskCardSpaceHasDigits(value) {
  return /[1-9]/.test(taskCardSpaceKeyBufferText(value));
}

function taskCardSpaceVimSnapshot(cm) {
  const vimState = cm && cm.state && cm.state.vim;
  const inputState = vimState && vimState.inputState;
  if (!vimState || !inputState) {
    return {
      readable: false,
      insertMode: false,
      visualMode: false,
      replaceMode: false,
      operator: null,
      motion: null,
      keyBufferDigitsOnly: false,
      countPending: false,
      motionRepeatPending: false,
      registerPending: false,
      selectedCharacter: null,
    };
  }
  return {
    readable: true,
    insertMode: vimState.insertMode === true,
    visualMode:
      vimState.visualMode === true ||
      vimState.visualBlock === true ||
      vimState.visualLine === true ||
      vimState.mode === "visual" ||
      vimState.mode === "visual-block" ||
      vimState.mode === "visual-line",
    replaceMode: vimState.replaceMode === true || vimState.mode === "replace",
    operator: inputState.operator == null ? null : inputState.operator,
    motion: inputState.motion == null ? null : inputState.motion,
    keyBufferDigitsOnly: taskCardSpaceDigitsOnly(inputState.keyBuffer),
    countPending:
      taskCardSpaceHasDigits(inputState.prefixRepeat) ||
      taskCardSpaceHasDigits(inputState.keyBuffer),
    motionRepeatPending: taskCardSpaceHasDigits(inputState.motionRepeat),
    registerPending: Boolean(inputState.registerName),
    selectedCharacter:
      inputState.selectedCharacter == null ? null : inputState.selectedCharacter,
  };
}

function taskCardSpaceVimClaimable(snap) {
  if (!snap || !snap.readable) return { ok: false, reason: "no-vim" };
  if (snap.insertMode || snap.visualMode || snap.replaceMode) {
    return { ok: false, reason: "not-normal" };
  }
  if (snap.operator != null) return { ok: false, reason: "operator-pending" };
  if (snap.motion != null) return { ok: false, reason: "motion-pending" };
  if (snap.registerPending) return { ok: false, reason: "register" };
  if (snap.selectedCharacter != null && snap.selectedCharacter !== "") {
    return { ok: false, reason: "character-pending" };
  }
  if (!snap.keyBufferDigitsOnly) return { ok: false, reason: "key-buffer" };
  if (snap.motionRepeatPending) return { ok: false, reason: "motion-repeat" };
  return { ok: true, reason: snap.countPending ? "count" : "idle" };
}

function taskCardSpaceIsSpaceKey(event) {
  if (!event) return false;
  return event.key === " " || event.key === "Space" || event.code === "Space";
}

function taskCardSpaceChord(event) {
  if (!taskCardSpaceIsSpaceKey(event)) return false;
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
    return false;
  }
  if (event.repeat) return false;
  if (event.isComposing === true || event.keyCode === 229) return false;
  if (event.defaultPrevented === true) return false;
  return true;
}

function taskCardSpaceOpenPanel(documentObject) {
  if (!documentObject || typeof documentObject.querySelector !== "function") {
    return false;
  }
  try {
    return Boolean(documentObject.querySelector(".modal, .prompt"));
  } catch (_) {
    return false;
  }
}

function taskCardSpaceReadingView(view) {
  try {
    if (view && typeof view.getMode === "function" && view.getMode() === "preview") {
      return true;
    }
  } catch (_) {}
  try {
    const state = view && typeof view.getState === "function" ? view.getState() : null;
    if (state && state.mode === "preview") return true;
  } catch (_) {}
  return false;
}

function taskCardSpaceContentDom(view, cm) {
  try {
    const fromEditor = view && view.editor && view.editor.cm && view.editor.cm.contentDOM;
    if (fromEditor) return fromEditor;
  } catch (_) {}
  try {
    if (cm && cm.cm6 && cm.cm6.contentDOM) return cm.cm6.contentDOM;
  } catch (_) {}
  return null;
}

function taskCardSpaceEventInContent(event, view, cm) {
  const contentDOM = taskCardSpaceContentDom(view, cm);
  const target = event && event.target;
  if (!contentDOM || !target) return false;
  if (target === contentDOM) return true;
  const tag = String(target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return false;
  if (typeof target.closest !== "function") return false;
  try {
    return target.closest("[contenteditable]") === contentDOM;
  } catch (_) {
    return false;
  }
}

function taskCardSpaceHasSelection(editor) {
  try {
    if (editor && typeof editor.getSelection === "function") {
      return String(editor.getSelection() || "").length > 0;
    }
  } catch (_) {}
  return false;
}

function taskCardSpaceLineContextOk(content, line) {
  if (typeof getMarkdownLineContext !== "function") return false;
  try {
    const context = getMarkdownLineContext(content, line);
    return Boolean(context && context.valid && !context.inFrontmatter && !context.inFence);
  } catch (_) {
    return false;
  }
}

function taskCardSpaceTargetKind(content, line, lineText) {
  const text = String(content || "");
  const raw = lineText == null ? "" : String(lineText);
  if (!Number.isInteger(line) || line < 0) return null;
  if (!taskCardSpaceLineContextOk(text, line)) return null;
  try {
    if (typeof isObsidianTaskAtLine === "function" && isObsidianTaskAtLine(text, line)) {
      return "task";
    }
  } catch (_) {}
  try {
    const info = typeof navReqInfoAtLine === "function" ? navReqInfoAtLine(text, line) : null;
    if (info) return "req";
  } catch (_) {}
  try {
    const entry = typeof resolveDependencyStageEntry === "function"
      ? resolveDependencyStageEntry(text, line)
      : null;
    if (entry && entry.ok) return entry.lineKind || "managed";
  } catch (_) {}
  try {
    if (typeof parseLinkPickerTaskLink === "function" && parseLinkPickerTaskLink(raw)) {
      return "task-link";
    }
  } catch (_) {}
  try {
    if (typeof isBulletLine === "function" && isBulletLine(raw)) {
      const fields = typeof parseBulletPropertyFields === "function"
        ? parseBulletPropertyFields(raw)
        : [];
      if (Array.isArray(fields) && fields.length > 0) return "property";
    }
  } catch (_) {}
  return null;
}

class BobNavigationHotkeysSpaceTaskCardMixin {
  isTaskCardSpaceKeydown(event) {
    return taskCardSpaceChord(event);
  }

  taskCardSpaceConsumeEvent(event) {
    if (
      this.handledCountedBulletPropertyEvents &&
      this.handledCountedBulletPropertyEvents.has(event)
    ) {
      return false;
    }
    if (this.handledCountedBulletPropertyEvents) {
      this.handledCountedBulletPropertyEvents.add(event);
    }
    try { event.preventDefault(); } catch (_) {}
    try { event.stopPropagation(); } catch (_) {}
    try {
      if (typeof event.stopImmediatePropagation === "function") {
        event.stopImmediatePropagation();
      }
    } catch (_) {}
    return true;
  }

  handleTaskCardSpacePhysicalKeydown(event) {
    if (!this.isTaskCardSpaceKeydown(event)) {
      return false;
    }
    if (
      this.handledCountedBulletPropertyEvents &&
      this.handledCountedBulletPropertyEvents.has(event)
    ) {
      return false;
    }

    const documentObject = typeof document === "undefined" ? null : document;
    if (taskCardSpaceOpenPanel(documentObject)) {
      return false;
    }

    const view = this.getFocusedMarkdownEditorView(event);
    if (!view || !view.editor) {
      return false;
    }
    if (taskCardSpaceReadingView(view)) {
      return false;
    }
    if (!this.isVimNormalModeEditor(view.editor, view)) {
      return false;
    }

    const cm = this.resolveVimCodeMirror(view.editor, view);
    if (!taskCardSpaceEventInContent(event, view, cm)) {
      return false;
    }

    const vim = taskCardSpaceVimSnapshot(cm);
    const claimable = taskCardSpaceVimClaimable(vim);
    if (!claimable.ok) {
      return false;
    }

    const editor = view.editor;
    const cursor = typeof getEditorCursor === "function" ? getEditorCursor(editor) : null;
    if (!cursor || !Number.isInteger(cursor.line)) {
      return false;
    }
    const content = editor && typeof editor.getValue === "function"
      ? String(editor.getValue() || "")
      : "";
    const lineText = typeof getEditorLine === "function"
      ? getEditorLine(editor, cursor.line)
      : null;
    if (lineText === null) {
      return false;
    }
    if (taskCardSpaceHasSelection(editor)) {
      return false;
    }
    try {
      if (
        typeof editorSelectionSpansTasks === "function" &&
        editorSelectionSpansTasks(editor, content)
      ) {
        return false;
      }
    } catch (_) {}

    const kind = taskCardSpaceTargetKind(content, cursor.line, lineText);
    if (!kind) {
      return false;
    }

    try {
      if (typeof this.albumSchemaFallbackForCursor === "function") {
        const fallback = this.albumSchemaFallbackForCursor(
          editor,
          content,
          cursor,
          lineText,
          { probe: true },
        );
        if (fallback && fallback.handled) {
          return false;
        }
      }
    } catch (_) {}

    if (!this.taskCardSpaceConsumeEvent(event)) {
      return false;
    }

    this.flushPendingNavSettles();
    const pendingRepeat = typeof getPendingVimRepeat === "function"
      ? getPendingVimRepeat(cm)
      : { repeat: 1, explicit: false };
    if (typeof resetPendingVimInputState === "function") {
      resetPendingVimInputState(
        cm,
        pendingRepeat.explicit ? "counted-bullet-property" : "space-task-card",
      );
    }
    const options = pendingRepeat.explicit
      ? {
          countExplicit: true,
          additionalTaskCount: pendingRepeat.repeat,
        }
      : {};
    return this.openBulletPropertyPicker(editor, options);
  }
}
