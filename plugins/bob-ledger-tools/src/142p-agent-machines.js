// --- Agent machines: which machine a dispatch run is assigned to ------------
// Bob stamps the claiming machine on a dispatch note as sparse
// `dispatch_host`; `host` stays the machine that was observed running it. A
// note without `dispatch_host` belongs to the default machine
// (`agents.writer`), exactly like bob-cli `require_note_owner`. A manual bind
// has no assignment, only the `host` it was seen on. Names and hues come from
// `agents.machines` through the shared pill fragment (`264p`), so a chip, the
// Agent Card, and a recipe fence always agree. Without that list no surface
// names a machine. Pure apart from the one config read; never throws.

const AGENT_MACHINE_CLASS = "bob-agent-machine";
const AGENT_MACHINE_NAME_MAX = 24;

// bob-cli `writer_pin::host_slug`: how host names compare.
function agentMachineSlug(value) {
  return taskSaseMachineHostSlug(value);
}

// The normalized machine list, or null when addressing is off, unreadable, or
// malformed: a broken list must not mark every run as unknown.
function agentMachinesLive(options) {
  try {
    const config = taskSaseMachinesLive(options);
    return config && !config.invalid && config.machines.length ? config : null;
  } catch (_error) {
    return null;
  }
}

// `{ name, kind, color }` for one note's `dispatch_host`, or null when no
// machine can be named. `kind` is `named`, `default` (no stamp), or `unknown`
// (stamped by a machine that is no longer configured). A renamed machine keeps
// its old notes: a stamp in a row's `hosts` takes that row's name.
function agentMachineFor(dispatchHost, config) {
  try {
    if (!config || config.invalid || !Array.isArray(config.machines)) return null;
    const slug = agentMachineSlug(dispatchHost);
    const name = slug || config.defaultName || "";
    if (!name) return null;
    const known = taskSaseMachineRow(name, config);
    return Object.freeze({
      name: known ? known.name : agentChipTrim(name, AGENT_MACHINE_NAME_MAX),
      kind: !known ? "unknown" : slug ? "named" : "default",
      color: known ? known.color : null,
    });
  } catch (_error) {
    return null;
  }
}

// The configured machine a manual bind was seen on. Any other host is nobody's
// mistake (a laptop, say), so it names no machine rather than an unknown one.
function agentBindMachineFor(host, config) {
  const machine = agentMachineSlug(host) ? agentMachineFor(host, config) : null;
  return machine && machine.kind === "named" ? machine : null;
}

// Facts with their `machine`: the one a readable dispatch note is assigned to,
// or the configured one a manual bind was seen on. `seenOn` is the configured
// name of `host`, when it has one.
function agentFactsWithMachine(facts, config) {
  try {
    if (!facts || facts.damaged || facts.unindexed) return facts;
    const machine = facts.origin === "dispatch"
      ? agentMachineFor(facts.dispatchHost, config)
      : facts.origin === "bind" ? agentBindMachineFor(facts.host, config) : null;
    if (!machine) return facts;
    const seen = agentBindMachineFor(facts.host, config);
    return Object.freeze({ ...facts, machine, ...(seen ? { seenOn: seen.name } : {}) });
  } catch (_error) {
    return facts;
  }
}

function agentMachineStyle(machine) {
  const hue = machine && machine.color ? TASK_SASE_MACHINE_HUE_COLORS[machine.color] : "";
  return hue ? "--bob-agent-machine-color: var(--color-" + hue + ")" : "";
}

// A span that carries the machine's hue; an unknown machine warns instead.
function agentMachineEl(doc, machine, text) {
  const el = doc.createElement("span");
  el.setAttribute("class", AGENT_MACHINE_CLASS + (machine.kind === "unknown" ? " is-unknown" : ""));
  const style = agentMachineStyle(machine);
  if (style) el.setAttribute("style", style);
  el.textContent = String(text);
  return el;
}
