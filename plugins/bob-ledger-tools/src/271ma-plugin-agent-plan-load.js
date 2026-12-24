// --- Agent Card plan under review: download and card wiring ----------------
// Downloads the plan a gate carries, always after the gate itself, so an
// answer is pinned to the version on screen. Desktop only: mobile sends
// nothing. The text and tokens stay in memory.

// One bounded text download with the JSON client's timeout and redaction.
// Resolves `{ status, text, body, reason }`: `text` is strict UTF-8 of at most
// `maxBytes`, or null with a `reason`; `body` is the parsed error reply.
function agentGatewayRequestText(transport, request) {
  return agentGatewayRequest(transport, { ...request, accept: "text/markdown, text/plain" }, (response, status) => {
    const result = { status, text: null, body: null, reason: "failed" };
    if (status < 200 || status >= 300) {
      try { result.body = JSON.parse(response.text); } catch (_error) {}
      return result;
    }
    const bytes = response.arrayBuffer;
    if (!bytes || !Number.isInteger(bytes.byteLength)) return result;
    if (bytes.byteLength > request.maxBytes) return { ...result, reason: "too_large" };
    try {
      return { ...result, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), reason: "" };
    } catch (_error) {
      return { ...result, reason: "not_text" };
    }
  });
}

class BobLedgerToolsAgentPlanLoadMixin {
  // Download one `agentPlanSource`. `reason` is "" on success, or `changed`
  // when a fresh gate reply may help: the file changed or its token expired.
  async agentPlanDownload(source, options = {}) {
    const fail = (reason) => ({ text: null, reason });
    const credential = options.credential !== undefined ? options.credential : this.agentGatewayCredential(options.target);
    const transport = agentGatewayTransport(options);
    if (!agentGatewayIsPairedCredential(credential) || typeof transport !== "function") return fail("unpaired");
    try {
      const reply = await agentGatewayRequestText(transport, {
        url: credential.url + "/api/v1/attachments/" + encodeURIComponent(source.token),
        method: "GET",
        token: credential.token,
        secrets: [source.token],
        timeoutMs: options.timeoutMs || AGENT_GATEWAY_GET_TIMEOUT_MS,
        maxBytes: AGENT_PLAN_MAX_BYTES,
      });
      if (reply.text !== null) return { text: reply.text, reason: "" };
      const code = reply.body && reply.body.code;
      const stale = (reply.status === 400 && code === "invalid_request") || reply.status === 410;
      return fail(stale ? "changed" : reply.reason);
    } catch (_error) {
      return fail("offline");
    }
  }

  // The plan for one gate: `{ response, plan }`. `options.response` is a gate
  // reply the caller already has; without one the gate is fetched first. When
  // the download says the file changed, both are fetched once more, and
  // `response` is then the newer reply the card must answer with. `plan` is
  // null when the gate has nothing to read. Null on mobile, with no request.
  async agentPlanLoad(gateId, options = {}) {
    if (agentGatewayIsMobile(options)) return null;
    let response = options.response || null;
    let plan = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt || !response) {
        const fresh = await this.agentGatewayFetchDetail(gateId, options);
        if (!fresh) break;
        response = fresh;
      }
      const source = response.status >= 200 && response.status < 300 ? agentPlanSource(response.body, gateId) : null;
      if (!source) break;
      if (source.state !== "ready") {
        plan = agentPlanFrom(source, source.state);
        break;
      }
      const file = await this.agentPlanDownload(source, options);
      if (file.text !== null) {
        plan = agentPlanParse(source, file.text, options.parseYaml || parseYaml);
        break;
      }
      plan = agentPlanFrom(source, file.reason === "too_large" ? "too_large" : "failed", { reason: file.reason });
      if (file.reason !== "changed") break;
    }
    return { response, plan };
  }
}

// Load the plan behind the gate the card just painted. The card holds it in
// `gatePlan`; a newer gate reply replaces the painted one, so the answer keeps
// the version that was read. A failed reload keeps the text already read.
AgentCardModal.prototype.agentPlanRefresh = async function (response, seq) {
  const target = this.gateTarget;
  const held = this.gatePlan;
  let loaded = null;
  try {
    loaded = await this.agentCardPlugin.agentPlanLoad(this.model.gateId, { target, response });
  } catch (_error) {
    loaded = null;
  }
  if (this.closed || seq !== this.gateRequestSeq) return false;
  const plan = loaded ? loaded.plan : Object.freeze({ ...held, state: "failed" });
  const keep = held.state === "ready" && plan && plan.state === "failed" && agentPlanSameVersion(held, plan);
  if (!keep) this.gatePlan = plan;
  const moved = loaded && loaded.response !== response && !this.gateSubmitInFlight;
  if (moved || !plan || !plan.readable) {
    this.agentGatewayPaintView(
      moved
        ? agentGatewayViewFromResponse(loaded.response.status, loaded.response.body, { gateId: this.model.gateId, paired: true, target })
        : this.gateView,
      "",
    );
  } else if (this.planReader) {
    this.planReader.sync();
  }
  return true;
};
