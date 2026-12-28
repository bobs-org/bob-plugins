// --- Agent for-bead: what became of the other bead a run works on ------------
// A run has a bead of its own, and `#for` in the task's sase block can name one
// that existed before. The dispatch host writes that ID and what became of it on
// the agent note (bob-cli `docs/agents.md#for-bead`). The Agent Card says it in
// one row, so that a wrong close is seen in review. The chip and the agent walk
// read none of this. Pure and synchronous; never throws.

const AGENT_FOR_BEAD_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

// The sparse `for_bead` keys, or null for a note without a readable ID.
function agentForBeadFromFrontmatter(frontmatter) {
  try {
    const bead = agentChipString(frontmatter.for_bead);
    if (!AGENT_FOR_BEAD_ID_RE.test(bead)) return null;
    return Object.freeze({ bead, state: agentChipString(frontmatter.for_bead_state).toLowerCase() });
  } catch (error) {
    return null;
  }
}

// The card's `Bead` row, or null. A state that is missing, that this release
// does not know, or that no longer fits an ended run names the bead only.
function agentForBeadRow(facts) {
  try {
    const named = facts && !facts.damaged && !facts.unindexed ? facts.forBead : null;
    if (!named) return null;
    const { bead, state } = named;
    let text = `For ${bead}`;
    if (state === "closed") text = `Also closed ${bead}`;
    else if (state === "closed_elsewhere") text = `${bead} was closed without this run`;
    else if (state === "open") text = `${bead} stays open`;
    else if (state === "working" && AGENT_UNFINISHED_STATES.includes(facts.state)) text = `Working on ${bead}`;
    return Object.freeze({ source: "host", label: "Bead", text, empty: false });
  } catch (error) {
    return null;
  }
}
