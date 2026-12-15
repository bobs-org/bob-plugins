// Test exports for the display-only agent chips and alias glyph.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers && typeof module.exports === "function") {
    Object.assign(module.exports.helpers, {
      AGENT_CHIP_SIDE,
      AGENT_CHIP_CLASS,
      AGENT_CHIP_GATE_CLASS,
      AGENT_GLYPH_CLASS,
      AGENT_GLYPH_ATTR,
      AGENT_CHIP_STATES,
      AGENT_CHIPS_LIVE_WINDOW_MS,
      AGENT_CHIPS_TICK_NAME,
      agentLinkTokens,
      agentChipLineClosed,
      agentNoteFactsFromFrontmatter,
      agentChipElapsed,
      agentChipModel,
      buildAgentChipElement,
      paintAgentChipElement,
      agentChipsRelevantPath,
      ensureAgentChipsRefresh,
      AgentChipWidget,
      BobLedgerToolsAgentChipsMixin,
      BobLedgerToolsAgentChipsReadingMixin,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
