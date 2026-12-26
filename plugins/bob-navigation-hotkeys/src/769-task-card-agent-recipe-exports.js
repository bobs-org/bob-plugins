// Task Card Agent recipe exports for unit tests.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      AGENT_RECIPE_WORKFLOWS,
      scanAgentRecipe,
      normalizeAgentRecipeCatalog,
      taskCardAgentRecipeCatalog,
      readAgentRecipe,
      composeAgentRecipe,
      taskCardAgentBlockWrite,
      taskCardAgentBlockEdit,
    });
  }
} catch (_error) {}
