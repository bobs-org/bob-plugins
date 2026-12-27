// The bead that a task works on, named with `#for` in its recipe. `sase bob
// preview` finishes the sentence about it, so the card never builds one of its
// own. It is about the saved recipe, like the rest of the preview.

// `payload` is the preview report. "" without a bead, and from a sase-bob
// that does not report one.
function taskCardAgentForLine(payload) {
  const named = payload && payload.for;
  return named && typeof named === "object" && typeof named.line === "string" ? named.line.trim() : "";
}
