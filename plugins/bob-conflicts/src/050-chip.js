// The footer chip. Nothing at all while sync is healthy and nothing is open.

function conflictsChip({ report, failure, worrying, checkedAt }, now) {
  const stale = worrying
    ? `${failure.message} ${checkedAt ? `Last checked ${conflictsWhen(checkedAt, now)}.` : "Nothing is known yet."}`
    : "";
  const open = report ? report.open : 0;
  const count = conflictsPlural(open, "conflict");
  const view = (text, title) => ({
    text, title: [title, stale].filter(Boolean).join("\n"), kind: stale ? "stale" : "alarm",
  });
  if (report?.halted) {
    return view(open ? `Sync stopped · ${count}` : "Sync stopped", report.haltReason || "Vault sync needs your help.");
  }
  if (open) {
    const [first] = report.items;
    const more = open > 1 ? `, and ${open - 1} more` : "";
    return view(count, `${first ? `Set aside: ${first.title}${more}\n` : ""}]c opens the list`);
  }
  return stale ? { text: "Conflicts not checked", title: stale, kind: "unknown" } : null;
}

function conflictsPaintChip(el, view) {
  el.classList.toggle("is-hidden", !view);
  el.replaceChildren();
  if (!view) {
    for (const name of ["data-kind", "aria-label"]) el.removeAttribute(name);
    return;
  }
  const part = (cls, text) => {
    const span = el.ownerDocument.createElement("span");
    span.className = cls;
    span.textContent = text;
    el.appendChild(span);
    return span;
  };
  part("bob-conflicts-chip-icon", "⚠\uFE0E").setAttribute("aria-hidden", "true");
  part("bob-conflicts-chip-text", view.text);
  el.setAttribute("data-kind", view.kind);
  el.setAttribute("data-tooltip-position", "top");
  el.setAttribute("aria-label", `${view.text}\n${view.title}`);
}
