// Ask before `bob bank flag` arms an #agent task that still has TODOs. bob
// decides whether to ask: it refuses the write with an `agent_todo` report, and
// the card of Bob Navigation Hotkeys (`api.agentTodoGuard`) shows that report.

const BANK_FLAG_TODO_GUARD_MISSING_NOTICE =
  "This #agent task has TODOs, and Bob Navigation Hotkeys is not ready to ask about them. Nothing was flagged.";

// bob's report, or null for anything the card could not show and send back.
function bankFlagAgentTodo(value) {
  const isReport = value && typeof value === "object" && !Array.isArray(value) &&
    /^[0-9a-f]{12}$/.test(value.digest) && bankFlagText(value.title) !== "" && Array.isArray(value.tasks);
  return isReport ? value : null;
}

// The keys that started a write and are still down. A key that came back up
// before the question opens may answer it again.
function bankFlagTrackHeldKeys(node, keys) {
  const held = new Set(keys);
  const doc = node && node.ownerDocument;
  const release = (event) => held.delete(event && event.key);
  if (held.size > 0) doc?.addEventListener?.("keyup", release, true);
  return {
    now: () => Array.from(held),
    stop: () => doc?.removeEventListener?.("keyup", release, true),
  };
}

{
  const mixin = BobLedgerToolsBankFlagMixin.prototype;

  mixin.bankFlagTodoGuardApi = function bankFlagTodoGuardApi() {
    try {
      const guard = this.app.plugins.plugins["bob-navigation-hotkeys"].api.agentTodoGuard;
      return guard && typeof guard.confirmReport === "function" ? guard : null;
    } catch (_) {
      return null;
    }
  };

  // Runs `run(digest)`, first without a digest. Only a yes to bob's report runs
  // bob again, with that report's digest; bob asks again if the TODOs changed
  // meanwhile. `kept` marks a result that needs no further message.
  mixin.bankFlagAskingAboutTodos = async function bankFlagAskingAboutTodos(run, heldKeys = null) {
    let result = await run(null);
    while (result && result.ok !== true && result.agentTodo) {
      const guard = this.bankFlagTodoGuardApi();
      if (!guard) {
        new Notice(BANK_FLAG_TODO_GUARD_MISSING_NOTICE);
        return { ...result, kept: true };
      }
      const { confirmed, asked, digest } = await guard.confirmReport(result.agentTodo, {
        gesture: "arm", openingKeys: heldKeys ? heldKeys() : [],
      });
      if (!asked) return result;
      if (!confirmed) return { ...result, kept: true };
      result = await run(digest);
    }
    return result;
  };
}
