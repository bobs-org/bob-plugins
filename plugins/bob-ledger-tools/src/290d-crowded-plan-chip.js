// Daily `bob-plan` CROWDED chip: the dash's shared CROWDED anchor,
// painted after READY only while it is red (at least one note strictly
// over its Ready cap). Zero, unavailable, and any failure paint nothing.
// Repaint-driven like the daily lane badges: never registered in
// `crowdedWidgets`, so each plan-block repaint decides afresh. `summary` is the
// block whose accessible label lists the counts.
class BobLedgerToolsCrowdedPlanChipMixin {
  paintCrowdedPlanChip(container, sourcePath, now, summary = container) {
    try {
      if (!container || typeof container.createEl !== "function") {
        return null;
      }
      if (typeof this.noteReadyEnsureSnapshot !== "function") {
        return null;
      }
      let snapshot = null;
      try {
        snapshot = this.noteReadyEnsureSnapshot(
          now instanceof Date ? now : new Date(),
        );
      } catch (error) {
        return null;
      }
      const model = noteReadyCrowdedChipModel(snapshot);
      if (
        !model ||
        model.available !== true ||
        model.over !== true ||
        model.placeholder === true
      ) {
        return null;
      }
      const anchor = this.paintCrowdedChipElement(container, model, {
        sourcePath: typeof sourcePath === "string" ? sourcePath : "",
      });
      if (!anchor) {
        return null;
      }
      try {
        if (
          typeof summary.getAttribute === "function" &&
          typeof summary.setAttribute === "function"
        ) {
          const label = summary.getAttribute("aria-label");
          const chipText = `${model.label} ${model.valueText}`;
          summary.setAttribute(
            "aria-label",
            typeof label === "string" && label ? `${label}, ${chipText}` : chipText,
          );
        }
      } catch (error) {
        // The block summary stays as painted; the chip keeps its own aria.
      }
      return anchor;
    } catch (error) {
      return null;
    }
  }
}
