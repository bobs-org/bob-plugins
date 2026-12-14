// The Prose settings editor needs this exact binary feature. It stays
// independent of the area/project and reference contract cache slots.
const PROPERTY_CAPABILITY_PROSE_CONTRACT = "props_prose_contract_v1";

function propertyCapabilityClassifyProseCatalogOutcome(outcome) {
  if (outcome && outcome.ok === true && outcome.report && outcome.report.ok === true
    && outcome.report.protocol === 1 && Array.isArray(outcome.report.features)) {
    return outcome.report.features.includes(PROPERTY_CAPABILITY_PROSE_CONTRACT)
      ? { status: "confirmed" }
      : { status: "absent", reason: "missing-contract" };
  }
  if (outcome && outcome.code === "needs-bob") return { status: "absent", reason: "needs-bob" };
  return { status: "unconfirmed", reason: outcome && outcome.code || "probe-failed" };
}

function propertyCapabilityReportHasProseContract(report) {
  return Boolean(report && Array.isArray(report.capabilities)
    && report.capabilities.includes(PROPERTY_CAPABILITY_PROSE_CONTRACT));
}

function propertyCapabilitySettleProseContract(entry, outcome) {
  if (!entry || typeof entry !== "object") return "unconfirmed";
  const classified = propertyCapabilityClassifyProseCatalogOutcome(outcome);
  if (classified.status === "confirmed" || classified.status === "absent") {
    entry.proseContract = classified.status;
  } else if (entry.proseContract !== "confirmed") {
    entry.proseContract = "unconfirmed";
  }
  return entry.proseContract;
}
