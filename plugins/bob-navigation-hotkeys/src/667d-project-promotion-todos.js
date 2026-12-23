// Ask before promoting a task turns its tagged requirements into live agent
// requests that still have TODOs. The new project's own task and any nested
// `#task` row were tasks before, so moving them asks nothing.

// The request, drawn against a preview of the new note's Tasks section: the
// note itself is created only after the answer.
function projectPromotionTodoRequest(conversion, basename) {
  const path = `${basename || "Project"}.md`;
  const head = ["## Tasks", ""];
  const tasks = conversion.bornTaskIndexes.map((index) => ({ path, line: head.length + index + 1 }));
  return agentTodoMadeRequest(
    "promote", {}, { [path]: [...head, ...conversion.taskLines].join("\n") }, tasks,
  );
}

// Resolves to whether the promotion may go on. Everything it will write was
// planned from the note as it was when the card opened, so a note that
// changed under the card stops it.
async function confirmProjectPromotionTodos(plugin, conversion, { editor, view, basename }) {
  const sourceFile = view.file;
  const request = projectPromotionTodoRequest(
    conversion, basename || plugin.getDefaultProjectNoteBasename(sourceFile),
  );
  if (!request) return true;
  const source = editor.getValue();
  const { confirmed, asked } = await agentTodoConfirm(plugin.app, request);
  if (!confirmed) return false;
  if (asked && (view.file !== sourceFile || editor.getValue() !== source)) {
    new Notice("The note changed while the card was open; nothing was promoted");
    return false;
  }
  return true;
}
