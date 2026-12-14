// Prose has one formatting-aware toggle: save the desired numbering setting
// through the typed contract, then ask Bob Prose to format the open buffer.
function propertyEditorProseSectionNumbersNext(entry) {
  const row = entry && entry.row;
  if (!row || row.settingId !== "section_numbers") return null;
  const current = typeof row.effectiveValue === "boolean" ? row.effectiveValue : true;
  return !current;
}

async function propertyEditorFormatProseSectionNumbers(modal, enabled) {
  const plugin = modal && modal.propertyPlugin;
  const app = (plugin && plugin.app) || (modal && modal.app);
  const path = modal && modal.filePath;
  if (!app || !path) return false;
  let articles = null;
  try { articles = app.plugins && app.plugins.getPlugin?.("bob-articles"); } catch (_) {}
  if (!articles || typeof articles.articleFormatView !== "function") return false;
  let leaves = [];
  try { leaves = app.workspace?.getLeavesOfType?.("markdown") || []; } catch (_) {}
  let leaf = leaves.find((item) => item?.view?.file?.path === path) || null;
  if (!leaf) {
    try {
      const active = app.workspace?.activeLeaf;
      if (active?.view?.file?.path === path) leaf = active;
    } catch (_) {}
  }
  if (!leaf?.view?.editor) return false;
  try {
    return await articles.articleFormatView(leaf.view, { sectionNumbers: enabled ? "on" : "off" });
  } catch (_) {
    return false;
  }
}

async function propertyEditorToggleProseSectionNumbers(entry) {
  if (this.closed || this.pendingApply) return this.propertyEditorRefuseWhileSaving?.();
  const enabled = propertyEditorProseSectionNumbersNext(entry);
  if (enabled === null) return { ok: false, message: "Section numbers are unavailable." };
  const session = this.editorEnsureSession();
  if (!session || typeof session.applyOps !== "function") {
    return propertyEditorSettingsNotice(this, "unavailable", "Property editing is unavailable.");
  }
  this.pendingApply = true;
  this.status = propertyEditorStatusChecking();
  this.paintPropertyEditor();
  let result;
  try { result = await session.applyOps([propertyEditorSettingSetOp("section_numbers", enabled)]); }
  catch (error) { result = { ok: false, message: error?.message || "The property update failed." }; }
  finally { this.pendingApply = false; }
  if (this.closed) return result;
  if (!result || result.ok !== true) {
    const refusal = propertyEditorStatusRefusal(result && result.report && result.report.error ? result.report.error : result || {});
    this.refusal = refusal;
    this.status = { kind: "refusal", text: refusal.message };
    this.announce = refusal.message;
    this.paintPropertyEditor();
    return result;
  }
  this.refusal = null;
  const formatted = await propertyEditorFormatProseSectionNumbers(this, enabled);
  this.announce = formatted
    ? "Section numbers saved and headings formatted."
    : "Section numbers saved; any remaining heading updates will follow the next format.";
  this.status = { kind: "saved", text: this.announce };
  this.paintPropertyEditor();
  return { ...result, formatted };
}

const propertyEditorActivateBeforeProseNumbering = PropertyEditorModal.prototype.propertyEditorActivate;
Object.assign(PropertyEditorModal.prototype, {
  async propertyEditorActivate(entry) {
    if (entry && entry.row && entry.row.settingId === "section_numbers") {
      return propertyEditorToggleProseSectionNumbers.call(this, entry);
    }
    return propertyEditorActivateBeforeProseNumbering.call(this, entry);
  },
});
