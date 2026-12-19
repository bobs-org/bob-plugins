// Test exports for the Agent Card gateway answers (epic 5, plugins-card-gateway).
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers && typeof module.exports === "function") {
    Object.assign(module.exports.helpers, {
      AGENT_GATEWAY_CONFIG_SECTION,
      AGENT_GATEWAY_ANSWERS_KEY,
      AGENT_GATEWAY_URL_KEY,
      AGENT_GATEWAY_STORAGE_KEY,
      AGENT_GATEWAY_SCHEMA_VERSION,
      AGENT_GATEWAY_GET_TIMEOUT_MS,
      AGENT_GATEWAY_POST_TIMEOUT_MS,
      AGENT_GATEWAY_FEEDBACK_MAX,
      AGENT_GATEWAY_ID_MAX,
      AGENT_GATEWAY_ID_RE,
      AGENT_GATEWAY_VIEW_STATES,
      AGENT_GATEWAY_PAIR_MODAL_CLASS,
      AGENT_GATEWAY_SECTION_CLASS,
      AGENT_GATEWAY_ACTION_ATTR,
      agentGatewayIsMobile,
      agentGatewayTrimUrl,
      agentGatewayNormalizeUrl,
      agentCardGatewayConfig,
      agentGatewayValidateCredential,
      agentGatewayLoadCredential,
      agentGatewayRedact,
      agentGatewayValidId,
      agentGatewayNewIdempotencyKey,
      agentGatewayGateActionBody,
      agentGatewayQuestionActionBody,
      agentGatewayAnswerableOption,
      agentGatewayAnswerableQuestionOption,
      agentGatewayFeedbackRequired,
      agentGatewayViewFromResponse,
      agentGatewayMobileFallback,
      agentGatewayDetailPath,
      agentGatewayAnswerPath,
      agentGatewayTransport,
      agentGatewayIsPairedCredential,
      agentGatewayStorageAdapter,
      agentGatewayRequestJson,
      AgentGatewayPairModal,
      BobLedgerToolsAgentGatewayMixin,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
