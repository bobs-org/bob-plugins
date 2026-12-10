// One semantic router for Properties, delegated folds, and content cabinets.
// It acts only on a cabinet mounted in the supplied view and never throws.
function propertyCardCabinetToggle(view, kind) {
  try {
    if (typeof kind !== "string") return false;
    const collected = propertyCardCabinetsInView(view);
    if (!collected?.path) return false;
    if (kind === "properties") {
      if (typeof propertyCardCanToggleProperties !== "function"
        || propertyCardCanToggleProperties(view) !== true
        || typeof propertyCardToggleProperties !== "function") return false;
      return propertyCardToggleProperties(view) === true;
    }
    if (kind === "details") return typeof propertyCardToggleDetails === "function"
      && propertyCardToggleDetails(view) === true;
    const extra = collected.extras.find((row) => row.kind === kind);
    const spec = PROPERTY_CARD_CABINET_KINDS[kind];
    if (!extra || !spec) return false;
    // A delegated fold is chosen by the mounted disclosure control: only a
    // control whose data-card-fold names a fold mapped to this cabinet kind
    // takes the fold branch. A provider-owned cabinet (like the Track Card's
    // Outline, whose control carries data-card-fold="outline") falls through
    // to the provider check below even though its kind is fold-mapped.
    const mountedFold = extra.element?.getAttribute?.("data-card-fold") || "";
    const foldKind = mountedFold && propertyCardCabinetKindForFold(mountedFold) === kind
      ? mountedFold
      : null;
    if (foldKind) {
      const registration = propertyCardFoldKinds.get(foldKind);
      if (typeof registration?.toggle !== "function") return false;
      if (extra.open) propertyCardCabinetFocusHeadOnClose?.(extra.element, extra.element?.closest?.("[data-cabinet-kind]")?.querySelector?.(".bob-cabinet-drawer"));
      try {
        const result = registration.toggle(collected.path, view);
        return result !== false;
      } catch (_) {
        return false;
      }
    }
    if (spec.role !== "content" || !propertyCardCabinetProviderFor(kind)) return false;
    // Content providers own the full toggle lifecycle on their disclosure
    // button: state, lazy body mount, provider callbacks, and drawer motion.
    // Route keyboard picks through that same control so they cannot update
    // session state without actually repainting the mounted view.
    const control = extra.element;
    if (!control || typeof control.click !== "function") return false;
    const previous = control.getAttribute?.("aria-expanded") === "true";
    try { control.click(); } catch (_) { return false; }
    return control.getAttribute?.("aria-expanded") === String(!previous);
  } catch (_) {
    return false;
  }
}
