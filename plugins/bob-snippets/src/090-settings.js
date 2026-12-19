// Bob Snippets Settings tab: read-only health banner plus Direct Tab and leader controls.
const SNIPPETS_DIRECT_TAB_MODES = ["follow", "suffix-and-allowlist", "picker-only", "off"];
const SNIPPETS_DIRECT_TAB_MODE_LABELS = {
  follow: "Follow snipstop config",
  "suffix-and-allowlist": "Suffix & allowlist only",
  "picker-only": "Picker only",
  off: "Off",
};

function snippetsParseTriggerList(text) {
  return String(text == null ? "" : text)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function snippetsFormatTriggerList(list) {
  if (!Array.isArray(list)) return "";
  return list.filter((item) => typeof item === "string" && item.trim().length > 0).join(", ");
}

function snippetsSettingsStatusText(snapshot, status) {
  const entries = snapshot && Array.isArray(snapshot.entries) ? snapshot.entries.length : 0;
  const profile = snapshot && typeof snapshot.profile === "string" && snapshot.profile ? snapshot.profile : "obsidian";
  const revision = snapshot && typeof snapshot.revision === "string" && snapshot.revision ? snapshot.revision : "";
  const shortRevision = revision.length > 8 ? revision.slice(0, 8) : revision;
  const skipped = snapshot && Number.isInteger(snapshot.skippedCount) ? snapshot.skippedCount : 0;
  const kind = status && typeof status.kind === "string" ? status.kind : "ok";
  if (kind === "stale") {
    return "Stale \u00b7 reload failed (" + entries + " snippets \u00b7 " + profile + (shortRevision ? " \u00b7 " + shortRevision : "") + ")";
  }
  if (kind === "fallback") {
    return "Fallback (-- only)";
  }
  if (kind === "error") {
    return "Catalog error";
  }
  const base = entries + " snippets \u00b7 " + profile + (shortRevision ? " \u00b7 " + shortRevision : "");
  if (skipped > 0) return base + " \u00b7 " + skipped + " quarantined";
  return base;
}

function snippetsNormalizeDirectTabMode(mode) {
  if (SNIPPETS_DIRECT_TAB_MODES.includes(mode)) return mode;
  return "follow";
}

function snippetsSettingsDirectTabModeLabel(mode) {
  return SNIPPETS_DIRECT_TAB_MODE_LABELS[mode] || SNIPPETS_DIRECT_TAB_MODE_LABELS.follow;
}

function snippetsSanitizeSettings(stored) {
  const defaults = snippetsDefaultSettings();
  const next = Object.assign({}, defaults, stored && typeof stored === "object" ? stored : {});
  next.directTabMode = snippetsNormalizeDirectTabMode(next.directTabMode);
  if (!Array.isArray(next.directTabDenylist)) next.directTabDenylist = [];
  if (!Array.isArray(next.directTabAllowlist)) next.directTabAllowlist = [];
  next.directTabDenylist = next.directTabDenylist.filter((item) => typeof item === "string" && item.length > 0);
  next.directTabAllowlist = next.directTabAllowlist.filter((item) => typeof item === "string" && item.length > 0);
  next.enableCtrlGLeader = next.enableCtrlGLeader !== false;
  next.skipTables = next.skipTables !== false;
  next.showTabstopHints = next.showTabstopHints !== false;
  next.showExpansionShimmer = next.showExpansionShimmer !== false;
  next.executablePath = typeof next.executablePath === "string" ? next.executablePath : "";
  next.configPath = typeof next.configPath === "string" ? next.configPath : "";
  return next;
}

class SnippetsSettingTab extends SnippetsPluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const containerEl = this.containerEl;
    if (!containerEl) return;
    if (typeof containerEl.empty === "function") {
      containerEl.empty();
    } else {
      try {
        containerEl.innerHTML = "";
      } catch (error) {
        // Clearing is best-effort in headless stubs.
      }
    }
    if (typeof SnippetsSetting !== "function") return;
    const plugin = this.plugin;
    if (!plugin) return;

    const statusText = snippetsSettingsStatusText(plugin.snapshot, plugin.status);
    const statusSetting = new SnippetsSetting(containerEl)
      .setName("Snippet catalog")
      .setDesc(statusText);
    if (statusSetting && typeof statusSetting.addButton === "function") {
      statusSetting.addButton((button) => {
        try {
          if (button && typeof button.setButtonText === "function") button.setButtonText("Reload");
          if (button && typeof button.onClick === "function") {
            button.onClick(async () => {
              if (typeof plugin.reloadCatalog === "function") await plugin.reloadCatalog();
              this.display();
            });
          }
        } catch (error) {
          // Banner actions are best-effort.
        }
        return button;
      });
      statusSetting.addButton((button) => {
        try {
          if (button && typeof button.setButtonText === "function") button.setButtonText("Open snippets.yml");
          if (button && typeof button.onClick === "function") {
            button.onClick(async () => {
              if (typeof plugin.openSnippetsConfig === "function") await plugin.openSnippetsConfig();
            });
          }
        } catch (error) {
          // Banner actions are best-effort.
        }
        return button;
      });
    }

    const addTextControl = (name, desc, getValue, setValue, reloadsCatalog = false) => {
      const setting = new SnippetsSetting(containerEl).setName(name).setDesc(desc);
      if (setting && typeof setting.addText === "function") {
        // bob-text: literal snippet path and trigger-list setting
        setting.addText((text) => {
          try {
            if (text && typeof text.setValue === "function") text.setValue(getValue());
            if (text && typeof text.setPlaceholder === "function") text.setPlaceholder("");
            const apply = async (value) => {
              await setValue(value);
              if (reloadsCatalog) this.display();
            };
            // Commit paths on change so typing never restarts the watcher or loses focus.
            if (reloadsCatalog && text?.inputEl) {
              text.inputEl.addEventListener("change", () => apply(text.inputEl.value));
            } else {
              text?.onChange?.(apply);
            }
          } catch (error) {
            // Control wiring is best-effort.
          }
          return text;
        });
      }
    };

    const addToggleControl = (name, desc, getValue, setValue) => {
      const setting = new SnippetsSetting(containerEl).setName(name).setDesc(desc);
      if (setting && typeof setting.addToggle === "function") {
        setting.addToggle((toggle) => {
          try {
            if (toggle && typeof toggle.setValue === "function") toggle.setValue(getValue() !== false);
            if (toggle && typeof toggle.onChange === "function") {
              toggle.onChange(async (value) => {
                await setValue(value === true);
              });
            }
          } catch (error) {
            // Control wiring is best-effort.
          }
          return toggle;
        });
      }
    };

    addTextControl(
      "Snipstop executable path",
      "Absolute override for the snipstop CLI. Empty resolves ~/.cargo/bin/snipstop, ~/.local/bin/snipstop, ~/bin/snipstop, Homebrew paths, then PATH.",
      () => String(plugin.settings.executablePath || ""),
      async (value) => plugin.updateSnippetSettings({ executablePath: String(value || "").trim() }),
      true,
    );

    addTextControl(
      "snippets.yml config path",
      "Override for snippets.yml. Empty uses $SNIPSTOP_CONFIG or ${XDG_CONFIG_HOME:-~/.config}/snipstop/snippets.yml.",
      () => String(plugin.settings.configPath || ""),
      async (value) => plugin.updateSnippetSettings({ configPath: String(value || "").trim() }),
      true,
    );

    const modeSetting = new SnippetsSetting(containerEl)
      .setName("Direct Tab mode")
      .setDesc("Follow snipstop config, suffix and allowlist only, Picker only, or Off.");
    if (modeSetting && typeof modeSetting.addDropdown === "function") {
      modeSetting.addDropdown((dropdown) => {
        try {
          if (dropdown && typeof dropdown.addOptions === "function") {
            dropdown.addOptions(Object.assign({}, SNIPPETS_DIRECT_TAB_MODE_LABELS));
          }
          if (dropdown && typeof dropdown.setValue === "function") {
            dropdown.setValue(snippetsNormalizeDirectTabMode(plugin.settings.directTabMode));
          }
          if (dropdown && typeof dropdown.onChange === "function") {
            dropdown.onChange(async (value) => {
              await plugin.updateSnippetSettings({ directTabMode: snippetsNormalizeDirectTabMode(value) });
            });
          }
        } catch (error) {
          // Dropdown wiring is best-effort.
        }
        return dropdown;
      });
    }

    addTextControl(
      "Local direct-Tab denylist",
      "Comma-separated triggers that never expand on direct Tab. They stay available in the Picker.",
      () => snippetsFormatTriggerList(plugin.settings.directTabDenylist),
      async (value) => plugin.updateSnippetSettings({ directTabDenylist: snippetsParseTriggerList(value) }),
    );

    addTextControl(
      "Local direct-Tab allowlist",
      "Shown and active for suffix-and-allowlist mode: word triggers that may expand on direct Tab.",
      () => snippetsFormatTriggerList(plugin.settings.directTabAllowlist),
      async (value) => plugin.updateSnippetSettings({ directTabAllowlist: snippetsParseTriggerList(value) }),
    );

    addToggleControl(
      "Enable Ctrl+G S leader",
      "Arm Ctrl+G then S for the Picker and R for reload in Markdown Insert and Normal modes.",
      () => plugin.settings.enableCtrlGLeader !== false,
      async (value) => plugin.updateSnippetSettings({ enableCtrlGLeader: value === true }),
    );

    addToggleControl(
      "Skip direct Tab in Markdown tables",
      "Veto direct Tab inside Markdown table AST nodes.",
      () => plugin.settings.skipTables !== false,
      async (value) => plugin.updateSnippetSettings({ skipTables: value === true }),
    );

    addToggleControl(
      "Show tabstop hints",
      "Paint tabstop decorations and the idle-hidden status capsule.",
      () => plugin.settings.showTabstopHints !== false,
      async (value) => plugin.updateSnippetSettings({ showTabstopHints: value === true }),
    );

    addToggleControl(
      "Show expansion shimmer",
      "Flash the inserted range for 180 ms after expansion.",
      () => plugin.settings.showExpansionShimmer !== false,
      async (value) => plugin.updateSnippetSettings({ showExpansionShimmer: value === true }),
    );
  }
}
