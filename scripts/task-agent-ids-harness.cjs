// A vault of note texts behind the parts of Obsidian's API that the agent-ID
// index reads: files, metadata-cache frontmatter, and change events.
"use strict";

// `key: value` lines only. A value Obsidian could not parse loses the note's
// frontmatter, as it does there.
function frontmatterOf(text) {
  const block = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!block) return undefined;
  const frontmatter = {};
  for (const line of block[1].split("\n")) {
    const pair = /^([a-z_]+): *(.*)$/.exec(line);
    if (!pair) continue;
    const value = pair[2];
    if (value.startsWith("[") && !value.endsWith("]")) return undefined;
    frontmatter[pair[1]] = value.startsWith('"') ? JSON.parse(value) : value || null;
  }
  return frontmatter;
}

function agentIdVault(initial = {}) {
  const texts = new Map(Object.entries(initial));
  const files = new Map([...texts.keys()].map((path) => [path, { path, stat: { mtime: 1, size: 1 } }]));
  const handlers = [];
  const on = (source) => (name, handler) => {
    const entry = { event: `${source}:${name}`, handler };
    handlers.push(entry);
    return entry;
  };
  const fire = (event, ...args) => {
    for (const entry of handlers) if (entry.event === event) entry.handler(...args);
  };
  const cacheOf = (path) => ({ frontmatter: frontmatterOf(texts.get(path) || "") });
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: (path) => files.get(path) || null,
      cachedRead: async (file) => texts.get(file.path) || "",
      on: on("vault"),
    },
    metadataCache: { getFileCache: (file) => cacheOf(file.path), on: on("cache") },
  };
  return {
    app,
    handlers,
    text: (path) => texts.get(path),
    registerEvent: (entry) => entry,
    write(path, text) {
      const created = !files.has(path);
      texts.set(path, text);
      if (created) files.set(path, { path, stat: { mtime: 1, size: 1 } });
      if (created) fire("vault:create", files.get(path));
      fire("cache:changed", files.get(path), text, cacheOf(path));
    },
    rename(oldPath, path) {
      const file = files.get(oldPath);
      texts.set(path, texts.get(oldPath));
      texts.delete(oldPath);
      files.delete(oldPath);
      file.path = path;
      files.set(path, file);
      fire("vault:rename", file, oldPath);
    },
    remove(path) {
      const file = files.get(path);
      texts.delete(path);
      files.delete(path);
      fire("vault:delete", file);
    },
  };
}

module.exports = { agentIdVault, frontmatterOf };
