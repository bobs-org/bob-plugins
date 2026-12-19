// Test exports for the Agents dash (plugins-dash).
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers && typeof module.exports === "function") {
    Object.assign(module.exports.helpers, {
      AGENTS_DASH_PROCESSOR,
      AGENTS_DASH_PAGE,
      AGENTS_DASH_CONFIG_SECTION,
      AGENTS_DASH_CONFIG_KEY,
      AGENTS_DASH_ZERO_TEXT,
      AGENTS_DASH_DISABLED_TEXT,
      AGENTS_DASH_SECTIONS,
      AGENTS_DASH_TERMINAL_STATES,
      AGENTS_STATUS_BAR_CONFIG_KEY,
      AGENTS_STATUS_BAR_CLASS,
      AGENTS_STATUS_BAR_HIDDEN_CLASS,
      AGENTS_STATUS_BAR_DEBOUNCE_MS,
      AGENTS_STATUS_BAR_SEGMENTS,
      agentsDashConfiguredFolder,
      agentsDashEnabled,
      agentsDashRelevantPath,
      agentsDashYearlyPath,
      agentsDashParseTaskTarget,
      agentsDashStemFromNext,
      agentsDashParseNext,
      agentsDashBucketState,
      agentsDashSectionMeta,
      agentsDashNormalizeFilter,
      agentsDashGroupDelegations,
      agentsDashRowFor,
      agentsDashModelFromEntries,
      agentsDashFilterModel,
      agentsStatusBarEnabled,
      agentsStatusBarModel,
      agentsStatusBarIsDesktop,
      agentsStatusBarPaint,
      BobLedgerToolsAgentsDashMixin,
      BobLedgerToolsAgentsStatusBarMixin,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
