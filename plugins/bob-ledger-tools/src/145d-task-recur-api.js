// Public taskRecur v1 API and the small vault/config readers shared by close surfaces.
function taskRecurArchivePath(filePath, contents) {
  const source = String(filePath || "").replace(/\\/gu, "/").replace(/^\.\//u, "");
  if (!source || source.startsWith("/") || source.split("/").some((part) => !part || part === "." || part === "..") || source.split("/")[0] === "done") return null;
  const frontmatter = String(contents || "").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u)?.[1] || "";
  const row = frontmatter.split(/\r?\n/u).find((line) => /^\s*done_tasks\s*:/u.test(line));
  if (row) {
    let value = row.replace(/^\s*done_tasks\s*:\s*/u, "").trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (value.startsWith("[[") && value.includes("]]")) value = value.slice(2, value.indexOf("]]"));
    value = value.split("|")[0].split("#")[0].trim().replace(/\\/gu, "/");
    if (value && !value.startsWith("/") && !value.split("/").some((part) => !part || part === "." || part === "..")) {
      if (!/\.md$/iu.test(value)) value += ".md";
      return value;
    }
  }
  const parts = source.split("/");
  const name = parts.pop();
  const stem = name.replace(/\.md$/iu, "");
  return ["done", ...parts, `${stem}_done.md`].join("/");
}
function taskRecurArchiveIds(contents) {
  return [...new Set(taskRecurUsedIds(contents))].sort();
}
function taskRecurAutoLinkScopeFromConfig(config) {
  const recur = config && typeof config === "object" ? config.recur : null;
  const value = recur && typeof recur === "object" ? recur.auto_link : null;
  return ["smart", "all", "non_checklist", "off"].includes(value) ? value : "smart";
}
function createTaskRecurApi(plugin) {
  const api = {
    version: 1,
    parseRule: (text) => taskRecurParseRule(text),
    ruleFromLine: (line) => taskRecurRuleFromLine(line),
    normalizeShorthand: (text) => taskRecurNormalizeShorthand(text),
    describe: (rule) => taskRecurDescribe(rule),
    nextDates: (rule, dates, gestureDay) => taskRecurNextDates(rule, dates, gestureDay),
    upcoming: (rule, dates, gestureDay, count) => taskRecurUpcoming(rule, dates, gestureDay, count),
    firstOnOrAfter: (rule, dates, day) => taskRecurFirstOnOrAfter(rule, dates, day),
    planClose: (input) => taskRecurPlanClose(input),
    planReopenReversal: (input) => taskRecurPlanReopenReversal(input),
    mintOccurrenceId: (description, existingId, date, usedIds) => taskRecurMintOccurrenceId(description, existingId, date, usedIds),
    archiveUsedIds: async (file) => {
      try {
        const app = plugin && plugin.app;
        const vault = app && app.vault;
        const filePath = typeof file === "string" ? file : file && typeof file.path === "string" ? file.path : "";
        let sourceText = file && typeof file.contents === "string" ? file.contents : file && typeof file.content === "string" ? file.content : null;
        let sourceFile = typeof file === "object" ? file : null;
        if (!sourceFile && vault && typeof vault.getAbstractFileByPath === "function") sourceFile = vault.getAbstractFileByPath(filePath);
        if (sourceText === null && vault && sourceFile) {
          const read = typeof vault.cachedRead === "function" ? vault.cachedRead.bind(vault) : typeof vault.read === "function" ? vault.read.bind(vault) : null;
          if (read) sourceText = await read(sourceFile);
        }
        const archivePath = taskRecurArchivePath(filePath, sourceText || "");
        if (!archivePath || !vault || typeof vault.getAbstractFileByPath !== "function") return [];
        const archiveFile = vault.getAbstractFileByPath(archivePath);
        if (!archiveFile) return [];
        const readArchive = typeof vault.cachedRead === "function" ? vault.cachedRead.bind(vault) : typeof vault.read === "function" ? vault.read.bind(vault) : null;
        if (!readArchive) return [];
        return taskRecurArchiveIds(await readArchive(archiveFile));
      } catch (_error) {
        return [];
      }
    },
    autoLinkScope: () => {
      try {
        const env = typeof process !== "undefined" && process.env ? process.env : {};
        const osModule = sharedConfigRequireOptionalNodeModule("os");
        const fsModule = sharedConfigRequireOptionalNodeModule("fs");
        const parse = typeof parseYaml === "function" ? parseYaml : null;
        const configPath = sharedConfigPath({ env, osModule });
        const snapshot = sharedConfigSnapshot({ configPath, env, osModule, fsModule, parseYaml: parse });
        return taskRecurAutoLinkScopeFromConfig(snapshot && snapshot.status === "ok" ? snapshot.parsed : null);
      } catch (_error) {
        return "smart";
      }
    },
  };
  api.commitClose = (request) => taskRecurCommitClose(plugin, api, request);
  api.commitReopenReversal = (request) => taskRecurCommitReopenReversal(plugin, api, request);
  api.formatCloseNotice = (summary, kind, clock) => taskRecurFormatCloseNotice(summary, kind, clock);
  return Object.freeze(api);
}
