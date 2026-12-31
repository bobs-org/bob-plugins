// Obsidian's own jumps (a followed link, a Tasks query link, a file opened at a
// line) all reach MarkdownView.setEphemeralState, which centers the line. This
// hook runs after it and lifts a task's headline to the top.
class BobNavigationHotkeysLinkLandingScrollMixin {
  installLinkLandingScrollHook() {
    try {
      const prototype = MarkdownView && MarkdownView.prototype;
      const original = prototype && prototype.setEphemeralState;
      if (typeof original !== "function") {
        console.debug("Bob link landing: setEphemeralState is unavailable");
        return;
      }
      const plugin = this;
      const hook = {
        prototype,
        original,
        own: Object.prototype.hasOwnProperty.call(prototype, "setEphemeralState"),
        active: true,
        wrapper: null,
      };
      hook.wrapper = function setEphemeralState(...args) {
        const result = original.apply(this, args);
        if (hook.active) {
          try {
            // Obsidian fills in `line` for a `#^block` link during the call.
            plugin.landLinkedTaskHeadline(this, args[0]);
          } catch (error) {
            console.warn("Bob link landing: could not scroll to the task", error);
          }
        }
        return result;
      };
      prototype.setEphemeralState = hook.wrapper;
      this.linkLandingScrollHook = hook;

      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function") {
        for (const name of ["file-open", "layout-change", "active-leaf-change"]) {
          this.registerEvent(workspace.on(name, () => pruneTaskHeadlines(this)));
        }
      }
    } catch (error) {
      console.warn("Bob link landing: could not install the hook", error);
    }
  }

  restoreLinkLandingScrollHook() {
    const hook = this.linkLandingScrollHook;
    this.linkLandingScrollHook = null;
    if (hook) {
      // Another plugin may have wrapped ours; then it stays, doing nothing.
      hook.active = false;
      if (hook.prototype.setEphemeralState === hook.wrapper) {
        if (hook.own) {
          hook.prototype.setEphemeralState = hook.original;
        } else {
          delete hook.prototype.setEphemeralState;
        }
      }
    }
    teardownTaskHeadlines(this);
  }

  landLinkedTaskHeadline(view, state) {
    // Tab switches and Back/Forward carry no line.
    const line = state && state.line;
    if (
      !Number.isInteger(line) ||
      !view ||
      !view.editor ||
      typeof view.getMode !== "function" ||
      view.getMode() !== "source"
    ) {
      return false;
    }
    if (holdTaskHeadlineIfTask(this, view.editor, line)) {
      return true;
    }
    cancelTaskHeadlineHold(this, view.editor);
    return false;
  }
}
