// `api.agentTodoGuard` v2: review, ask, then recheck inside the write. The
// order matters. `confirm` answers for the texts it was given; `verify` runs
// synchronously on the exact bytes about to land and says whether that answer
// still covers them.

// Only `confirm` can make an approval, so an unanswered review never passes.
const AGENT_TODO_APPROVALS = new WeakMap();

function agentTodoLedgerScan(app) {
  try {
    const api = app.plugins.plugins["bob-ledger-tools"].api.taskTodos;
    return Number(api.version) >= 1 && typeof api.scan === "function"
      ? (text) => api.scan(text)
      : null;
  } catch (_error) {
    return null;
  }
}

function agentTodoReaderForApp(app) {
  return agentTodoReader(agentTodoLedgerScan(app));
}

function agentTodoApprove(evidence) {
  const approval = Object.freeze({});
  AGENT_TODO_APPROVALS.set(approval, evidence);
  return approval;
}

function agentTodoAsk(app, review, options = {}) {
  return new Promise((resolve) => {
    try {
      new AgentTodoCardModal(app, {
        review,
        recipe: options.recipe,
        openingKeys: options.openingKeys,
        onSettle: resolve,
      }).open();
    } catch (error) {
      console.error("[bob-navigation-hotkeys] TODO card failed", error);
      new Notice("Could not ask about the task's TODOs. Nothing was written.");
      resolve(false);
    }
  });
}

// `{ confirmed, asked, approval }`. Quiet writes are confirmed at once and
// still get an approval: a TODO that arrives before the write must be caught.
async function agentTodoConfirm(app, request, options = {}) {
  const refused = { confirmed: false, asked: false, approval: null };
  let review;
  try {
    review = agentTodoReview(request, options.read || agentTodoReaderForApp(app));
  } catch (error) {
    console.error("[bob-navigation-hotkeys] TODO check failed", error);
    new Notice("Could not check the task for TODOs. Nothing was written.");
    return refused;
  }
  if (!review.ask) return { confirmed: true, asked: false, approval: agentTodoApprove(review.evidence) };
  if (!(await agentTodoAsk(app, review, options))) return { ...refused, asked: true };
  return { confirmed: true, asked: true, approval: agentTodoApprove(review.evidence) };
}

function agentTodoVerify(app, approval, request, { read, partial } = {}) {
  try {
    const approved = approval ? AGENT_TODO_APPROVALS.get(approval) : null;
    if (!approved) return false;
    const { evidence } = agentTodoReview(request, read || agentTodoReaderForApp(app));
    return agentTodoEvidenceHolds(approved, evidence, partial === true);
  } catch (_error) {
    return false;
  }
}

function createAgentTodoGuardApi(plugin) {
  const appOf = () => (plugin && plugin.app) || null;
  return Object.freeze({
    version: 2,
    check(request) {
      try {
        const { evidence: _evidence, ...review } = agentTodoReview(request, agentTodoReaderForApp(appOf()));
        return Object.freeze(review);
      } catch (_error) {
        return null;
      }
    },
    confirm(request, options) {
      const { openingKeys, recipe } = options || {};
      return agentTodoConfirm(appOf(), request, { openingKeys, recipe });
    },
    async confirmReport(report, options) {
      const { gesture, openingKeys } = options || {};
      const review = agentTodoReviewFromReport(report, gesture);
      if (!review) return { confirmed: false, asked: false, digest: null };
      const confirmed = await agentTodoAsk(appOf(), review, { openingKeys });
      return { confirmed, asked: true, digest: confirmed ? review.digest : null };
    },
    verify(approval, request, options) {
      const { partial } = options || {};
      return agentTodoVerify(appOf(), approval, request, { partial });
    },
  });
}
