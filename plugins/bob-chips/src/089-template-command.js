// Starts the template store and registers Ctrl+T.

// Opens Bob's config in the system's editor. Settles why it could not, or null.
async function templateOpenConfig(config) {
  if (!config.signature()) return `There is no config yet. Create ${config.path} first.`;
  const electron = templateNodeModule("electron");
  if (!electron || !electron.shell) return `Open ${config.path} in an editor.`;
  return (await electron.shell.openPath(config.path)) || null;
}

// Off a Mac, Ctrl+T is also Obsidian's own "New tab". Obsidian takes the first
// default that matches, so put this one first. Turning the plugin off removes
// it, and a hotkey that you set yourself still wins.
function templateClaimHotkey(app, commandId) {
  const manager = app.hotkeyManager;
  const own = manager && manager.defaultKeys && manager.defaultKeys[commandId];
  if (!own) return;
  manager.defaultKeys = { [commandId]: own, ...manager.defaultKeys };
  manager.baked = false;
}

function templateOpenCard(plugin, selectedId = null, sourcePath = null) {
  if (plugin.templateCard) return;
  const file = selectedId ? null : plugin.app.workspace.getActiveFile();
  const card = new TaskTemplateModal(plugin.app, {
    store: plugin.templateStore,
    note: file ? file.path : sourcePath,
    selectedId,
    onClosed: () => { plugin.templateCard = null; },
  });
  plugin.templateCard = card;
  card.open();
}

function templateSetup(plugin) {
  const { app } = plugin;
  // Nothing is added on mobile, and there is no bob to ask.
  if (commandChipIsMobile(app) || !app.workspace || !app.workspace.onLayoutReady) return;
  const store = new TaskTemplateStore(app);
  plugin.templateStore = store;
  store.onChange(() => commandChipScheduleHints(plugin));
  plugin.templateCard = null;
  const command = plugin.addCommand({
    id: "add-from-template",
    name: "Add tasks from a template",
    hotkeys: [{ modifiers: ["Ctrl"], key: "T" }],
    callback: () => templateOpenCard(plugin),
  });
  templateClaimHotkey(app, command.id);
  plugin.register(() => {
    if (plugin.templateCard) plugin.templateCard.close();
    store.dispose();
  });
  app.workspace.onLayoutReady(() => {
    if (store.isDisposed) return;
    store.start();
    plugin.registerDomEvent(window, "focus", () => store.wake());
  });
}
