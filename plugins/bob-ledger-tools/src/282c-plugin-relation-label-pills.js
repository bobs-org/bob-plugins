// --- What a relation label means, on its pill ------------------------------
// `BobLedgerToolsRelationLabelPillsMixin`, installed in
// `310-install-methods.js`. A label pill on a LINKS or LINKED FROM row says on
// hover which way the link is stored, then the label's sentence. Obsidian
// draws its tooltip from `aria-label`, so a screen reader gets the same text.
//
// Live Preview rebuilds its rows when the label journal changes. Reading view
// draws a pill once, so those pills are remembered weakly, including the ones
// Obsidian scrolled away, and are painted again in place.

const RELATION_LABEL_PILL_PRUNE_MIN = 500;

// `this task — duplicate of → “Plan the trip”`, then the sentence when there
// is one. LINKED FROM shows the inverse phrase on the pill, but the sentence
// is about the task that holds the link, so that task always comes first.
function relationLabelPillHover(chip) {
  const other = chip.broken ? `^${chip.blockId}` : `“${relationShortText(chip.fullText)}”`;
  const link = chip.direction === "from"
    ? `${other} — ${chip.label} → this task`
    : `this task — ${chip.label} → ${other}`;
  return chip.meaning ? `${link}\n${chip.meaning}` : link;
}

function paintRelationLabelPill(pill, chip) {
  pill.setAttribute("role", "img");
  pill.setAttribute("aria-label", relationLabelPillHover(chip));
  pill.setAttribute("data-tooltip-position", "top");
  // An empty title keeps the row's own title from showing as a second tooltip.
  pill.setAttribute("title", "");
}

function buildRelationLabelPill(doc, chip, text) {
  const pill = doc.createElement("span");
  pill.setAttribute("class", "bob-relation-pill");
  pill.appendChild(doc.createTextNode(String(text || "")));
  paintRelationLabelPill(pill, chip);
  return pill;
}

class BobLedgerToolsRelationLabelPillsMixin {
  relationLabelMeaning(label) {
    return relationLabelDescription(this.relationLabelsPrefs(), relationLabelKey(label));
  }

  // The sentence is part of the model, so a Live Preview widget is replaced
  // when it changes.
  markRelationLabelMeanings(model) {
    for (const chip of (model && model.chips) || []) {
      if (chip.label) chip.meaning = this.relationLabelMeaning(chip.label);
    }
  }

  relationReadingLabelPill(doc, chip, text) {
    const pill = buildRelationLabelPill(doc, chip, text);
    this.relationLabelPills = this.relationLabelPills || [];
    this.relationLabelPillChips = this.relationLabelPillChips || new WeakMap();
    this.relationLabelPillChips.set(pill, chip);
    this.relationLabelPills.push(new WeakRef(pill));
    if (this.relationLabelPills.length > (this.relationLabelPillLimit || RELATION_LABEL_PILL_PRUNE_MIN)) {
      this.pruneRelationLabelPills();
    }
    return pill;
  }

  // Drop the pills that are gone. Waiting until the list doubles keeps this
  // cheap however many are left.
  pruneRelationLabelPills() {
    this.relationLabelPills = this.relationLabelPills.filter((ref) => ref.deref());
    this.relationLabelPillLimit = Math.max(
      RELATION_LABEL_PILL_PRUNE_MIN,
      this.relationLabelPills.length * 2,
    );
  }

  refreshRelationLabelPills() {
    for (const ref of this.relationLabelPills || []) {
      const pill = ref.deref();
      if (!pill) continue;
      const chip = this.relationLabelPillChips.get(pill);
      chip.meaning = this.relationLabelMeaning(chip.label);
      paintRelationLabelPill(pill, chip);
    }
    this.scheduleDependencyChipsRefresh();
  }
}
