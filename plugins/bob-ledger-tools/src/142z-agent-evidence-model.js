// --- Agent evidence: the managed region's list, read as rows -------------------
// An agent's return carries evidence: commits, reports, files. Bob writes each
// item as text it has made inert, with at most one suffix of its own behind it
// (bob-cli `docs/agents.md`, "Body"). This follows Bob's reader:
// `parse_region` and `parse_evidence_item` in `src/native/agents/note.rs`.
//
// The note can be edited by anyone, so a suffix proves nothing. An address is
// only a link when it passes Bob's own `validate_evidence_url` again. Nothing
// here is ever Markdown or HTML, and nothing is ever run. Pure; never throws.

const AGENT_EVIDENCE_DEFAULT_HOSTS = Object.freeze(["github.com"]);
const AGENT_EVIDENCE_URL_MAX_BYTES = 2048;
const AGENT_EVIDENCE_UNSAFE_URL_RE = /[\p{White_Space}\p{Cc}\\\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|%(?![0-9A-Fa-f]{2})/u;
const AGENT_EVIDENCE_PROJECT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const AGENT_EVIDENCE_FILE_RE = /^file:(?:default|explicit):([0-9a-f]{24})$/;
const AGENT_EVIDENCE_SHA_RE = /^[0-9a-f]{7,64}$/i;
const AGENT_EVIDENCE_PLACEHOLDERS_MAX = 3;
const AGENT_EVIDENCE_KEYS_MAX = 9;
const AGENT_EVIDENCE_KINDS = Object.freeze({
  plan: "Plan", research: "Research", bead: "Bead", agent: "Agent", stitch: "Commit",
  commit: "Commit", pr: "PR", issue: "Issue", file: "File",
});
// GitHub repositories that hold one kind of document, by the end of their name.
const AGENT_EVIDENCE_SIDECARS = Object.freeze({ plans: "Plan", research: "Research", beads: "Bead", agents: "Agent" });
const AGENT_EVIDENCE_STATUS_WORDS = Object.freeze({
  current: "latest version", unverified: "not checked", missing: "not found",
});

// `parse_evidence_link_hosts`. A list that Bob would refuse allows no host.
function agentEvidenceHostsFromParsed(parsed) {
  const agents = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.agents : null;
  const hosts = agents && typeof agents === "object" ? agents.evidence_link_hosts : null;
  if (hosts === null || hosts === undefined) return AGENT_EVIDENCE_DEFAULT_HOSTS;
  if (!Array.isArray(hosts) || !hosts.every((host) => typeof host === "string" && agentWalkHostIsValid(host))) {
    return Object.freeze([]);
  }
  return Object.freeze(hosts.map((host) => host.trim().toLowerCase()));
}

// The allowed hosts right now. Without a config (mobile has none) the default
// holds, and one that can't be read allows no host.
function agentEvidenceHostsLive(options) {
  const snapshot = sharedConfigSnapshotSafe(options || {});
  if (snapshot && snapshot.status === "ok") return agentEvidenceHostsFromParsed(snapshot.parsed);
  return snapshot && (snapshot.status === "missing" || snapshot.status === "unavailable")
    ? AGENT_EVIDENCE_DEFAULT_HOSTS
    : Object.freeze([]);
}

// The address when it may be opened, or "". The written host must be the
// allowed one letter for letter, so nothing the parser would rewrite passes.
function agentEvidenceUrl(raw, hosts) {
  try {
    const url = String(raw || "");
    if (!url.startsWith("https://") || AGENT_EVIDENCE_UNSAFE_URL_RE.test(url)) return "";
    if (new TextEncoder().encode(url).length > AGENT_EVIDENCE_URL_MAX_BYTES) return "";
    const authority = url.slice("https://".length).split(/[/?#]/, 1)[0].toLowerCase();
    const parsed = new URL(url);
    return hosts.includes(authority) && parsed.protocol === "https:" && parsed.host === authority &&
      !parsed.username && !parsed.password ? url : "";
  } catch (_error) {
    return "";
  }
}

// Undo Bob's `inert_line_body`: its backslashes and its three entities. In one
// pass, so that what an escape leaves behind is never read as another one.
function agentEvidencePlainText(text) {
  const entities = { "&lt;": "<", "&#37;": "%", "&#127813;": "🍅" };
  return String(text || "").replace(/\\([!-/:-@[-`{-~])|&lt;|&#37;|&#127813;/g, (found, escaped) => escaped || entities[found]);
}

// `parse_evidence_item`: `{ text, status, url, project }`. The suffix comes off
// before the escapes, so text that only looks like one stays text.
function agentEvidenceItem(body) {
  const item = (text, status = "", url = "", project = "") =>
    Object.freeze({ text: agentEvidencePlainText(text), status, url, project });
  const missing = " · `not found`";
  if (body.endsWith(missing)) return item(body.slice(0, -missing.length), "missing");
  const at = body.lastIndexOf(" · [");
  const match = at < 0 ? null : /^ · \[(.*?)\]\((https:\/\/[^()]+)\)$/u.exec(body.slice(at));
  if (!match) return item(body);
  const [, label, url] = match;
  const text = body.slice(0, at);
  if (label === "open ↗") return item(text, "linked", url);
  if (label === "current ↗") return item(text, "current", url);
  if (label === "unverified ↗") return item(text, "unverified", url);
  const project = /^open in (.*) ↗$/u.exec(label);
  return project && AGENT_EVIDENCE_PROJECT_RE.test(project[1]) ? item(text, "linked", url, project[1]) : item(body);
}

// `SavedRecipe::read`: how many lines the saved block takes after its heading,
// or 0 when there is no whole one.
function agentEvidenceRecipeLines(lines, start) {
  let at = start;
  while (at < lines.length && lines[at] === "") at += 1;
  const fence = at < lines.length ? taskFenceMarker(lines[at]) : null;
  const opener = fence && taskSaseOpenerInfo(fence.info);
  if (!opener || !opener.sase || opener.invalid) return 0;
  for (let end = at + 1; end < lines.length; end += 1) {
    const { offset, column } = taskFenceIndent(lines[end]);
    if (taskFenceCloses(lines[end].slice(offset), column, fence)) return end + 1 - start;
  }
  return 0;
}

// The evidence of an agent note's text: `{ state, items, reason }`. `state` is
// `items`, `none` (the return says there is none), `unreported`, or
// `unreadable` (no text, no region, or damaged markers).
function agentCardEvidence(text) {
  const result = (state, items = [], reason = "") => Object.freeze({ state, items: Object.freeze(items), reason });
  try {
    const region = agentCardRegion(text);
    if (region.state !== "ok") return result("unreadable");
    const { lines } = region;
    const items = [];
    let section = "callout";
    let state = "unreported";
    let reason = "";
    let recipe = false;
    let contributions = false;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trimEnd();
      if (line === "**SASE block**" && !recipe) {
        const taken = agentEvidenceRecipeLines(lines, index + 1);
        recipe = taken > 0;
        index += taken;
      } else if (!contributions && line.startsWith("> [!abstract]- Contributions (")) {
        contributions = true;
        while (index + 1 < lines.length && lines[index + 1].startsWith(">")) index += 1;
      } else if (line.startsWith("**Evidence** — none")) {
        const rest = line.slice("**Evidence** — none".length);
        section = "evidence";
        state = "none";
        reason = rest.startsWith(": ") ? agentEvidencePlainText(rest.slice(2).trim()) : "";
      } else if (line.startsWith("**Evidence")) {
        section = "evidence";
        state = "items";
      } else if (line === "**Requested changes**") section = "changes";
      else if (line === AGENT_CARD_TIMELINE_HEAD) section = "timeline";
      else if (section === "evidence" && state === "items" && line.startsWith("- ")) items.push(agentEvidenceItem(line.slice(2)));
    }
    if (state === "items") return items.length ? result("items", items) : result("none");
    return result(state, [], reason);
  } catch (_error) {
    return result("unreadable");
  }
}

// A reference or path as its last name, without the folder and `.md`.
function agentEvidenceName(text) {
  const name = String(text).replace(/\/+$/, "").split("/").pop();
  return name.replace(/\.md$/i, "") || String(text);
}

function agentEvidenceDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch (_error) {
    return text;
  }
}

// What an allowed address is: `{ kind, title, repo }`. Only GitHub's own page
// layout is known. Any other page is a Link named by its host and path.
function agentEvidenceAddress(url) {
  const { host, pathname } = new URL(url);
  const path = pathname.replace(/\/+$/, "");
  const [owner, repo, page, id, ...rest] = path.slice(1).split("/").map(agentEvidenceDecode);
  if (host === "github.com" && id) {
    if (page === "commit" && AGENT_EVIDENCE_SHA_RE.test(id)) return { kind: "Commit", title: id.slice(0, 7).toLowerCase(), repo };
    if (page === "pull" && /^\d+$/.test(id)) return { kind: "PR", title: `${owner}/${repo}#${id}`, repo };
    if (page === "issues" && /^\d+$/.test(id)) return { kind: "Issue", title: `${owner}/${repo}#${id}`, repo };
    const sidecar = /--([a-z]+)$/.exec(repo);
    const kind = sidecar && Object.hasOwn(AGENT_EVIDENCE_SIDECARS, sidecar[1]) ? AGENT_EVIDENCE_SIDECARS[sidecar[1]] : "";
    if (page === "blob" && kind && rest.length) {
      // A generated page is named by its folder.
      const file = rest.length > 1 && /^readme\.md$/i.test(rest.at(-1)) ? rest.slice(0, -1) : rest;
      return { kind, title: agentEvidenceName(file.join("/")), repo };
    }
  }
  return { kind: "Link", title: host + agentEvidenceDecode(path), repo: "" };
}

// What the text itself says it is: `{ kind, title }`, with no kind for prose.
function agentEvidenceReference(text) {
  if (AGENT_EVIDENCE_SHA_RE.test(text)) return { kind: "Commit", title: text.slice(0, 7).toLowerCase() };
  const [, prefix = "", rest = ""] = /^([a-z]+):(?!\/\/)(\S+)$/i.exec(text) || [];
  const kind = Object.hasOwn(AGENT_EVIDENCE_KINDS, prefix.toLowerCase()) ? AGENT_EVIDENCE_KINDS[prefix.toLowerCase()] : "";
  if (!kind) return { kind: "", title: /^[^\s/]*(?:\/[^\s/]+)+$/.test(text) ? agentEvidenceName(text) : text };
  if (kind === "Commit" && AGENT_EVIDENCE_SHA_RE.test(rest)) return { kind, title: rest.slice(0, 7).toLowerCase() };
  return { kind, title: ["Plan", "Research", "File"].includes(kind) ? agentEvidenceName(rest) : rest };
}

// One row: `{ kind, title, place, url, copy, tooltip, label }`. With a `url` it
// opens that, and otherwise it copies `copy`. `context` is `{ hosts, host }`:
// the allowed hosts, and where the run was, "" when unknown.
function agentEvidenceRow(item, { hosts = AGENT_EVIDENCE_DEFAULT_HOSTS, host = "" } = {}) {
  const { text, status, project } = item;
  const own = item.url || (status ? "" : text);
  const url = agentEvidenceUrl(own, hosts);
  const file = url || status ? null : AGENT_EVIDENCE_FILE_RE.exec(text);
  const said = agentEvidenceReference(text);
  const address = url ? agentEvidenceAddress(url) : null;
  // An address that is its own text has only the address to be named by.
  const isAddress = Boolean(address) && text.startsWith("https://");
  const kind = file ? "File" : said.kind || (address && address.kind) || "Note";
  const title = file ? file[1].slice(0, 8) : isAddress ? address.title : said.title;
  const place = [
    file ? host && `run on ${host}` : kind === "Commit" && address ? address.repo || project : project,
    item.url && !url ? "" : AGENT_EVIDENCE_STATUS_WORDS[status] || "",
  ].filter(Boolean).join(" · ");
  const copy = url ? "" : file ? `sase artifact open ${text}` : text;
  const action = url ? "Opens in the browser" : file ? "Copies the command that opens it" : "Copies the text";
  const tooltip = [
    text,
    item.url && item.url !== text ? item.url : "",
    item.url && !url ? "This address isn't allowed, so it can't be opened here" : "",
    action,
  ].filter(Boolean).join("\n");
  return Object.freeze({
    kind, title: title || text, place, url, copy, tooltip,
    label: [kind, title || text, place].filter(Boolean).join(", ") + ". " + tooltip.replace(/\n/g, ". "),
  });
}

// What the card's own facts say about the section, before the note is read:
// `{ count, returned, thin, host }`, or null for a note without facts.
function agentEvidenceFacts(facts) {
  if (!facts || facts.damaged || facts.unindexed) return null;
  return Object.freeze({
    count: facts.evidence,
    returned: Boolean(facts.outcome) || facts.state === "review" || facts.state === "review_thin",
    thin: facts.state === "review_thin",
    host: agentChipTrim(facts.seenOn || facts.host, 40),
  });
}

// What the section shows, or null for no section. `evidence` is null until the
// note is read.
function agentEvidenceView(facts, evidence, context = {}) {
  if (!facts) return null;
  const { count, returned, thin } = facts;
  const view = (state, extra = {}) => Object.freeze({ state, count: "", rows: Object.freeze([]), text: "", opensNote: false, thin: false, waiting: 0, ...extra });
  if (!evidence) {
    if (!count && !returned) return null;
    return view("loading", { count: count ? String(count) : "", waiting: Math.min(Math.max(count, 1), AGENT_EVIDENCE_PLACEHOLDERS_MAX) });
  }
  const { state, items, reason } = evidence;
  if (items.length) {
    const rows = Object.freeze(items.map((item) => agentEvidenceRow(item, { ...context, host: facts.host })));
    const short = items.length < count;
    return view("items", {
      count: String(items.length), rows,
      text: short ? `Showing ${items.length} of ${count} reported.` : "", opensNote: short,
    });
  }
  if (count || (state === "unreadable" && returned)) return view("unreadable", { text: "Could not read the evidence.", opensNote: true });
  if (state !== "none" && !returned) return null;
  return view("none", { text: reason ? `None: ${reason}` : "None", thin });
}

function agentEvidenceRowElement(doc, row, index) {
  const el = agentCardEl(doc, row.url ? "a" : "button", "bob-agent-evidence-row");
  el.setAttribute("data-bob-agent-evidence", row.url ? "open" : "copy");
  if (row.url) {
    el.setAttribute("href", row.url);
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  } else {
    el.setAttribute("type", "button");
  }
  el.setAttribute("title", row.tooltip);
  el.setAttribute("aria-label", row.label);
  if (index < AGENT_EVIDENCE_KEYS_MAX) el.setAttribute("aria-keyshortcuts", String(index + 1));
  el.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-number", String(index + 1)));
  el.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-kind", row.kind));
  // Without a place, the title has that room too.
  el.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-title" + (row.place ? "" : " is-wide"), row.title));
  if (row.place) el.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-place", row.place));
  el.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-mark", row.url ? "↗" : "⧉"));
  return el;
}

// The section for one view, or null. `onCopy(row)` runs for a row that copies.
function buildAgentEvidenceSection(doc, view, onCopy) {
  if (!doc || !view) return null;
  const section = agentCardEl(doc, "section", "bob-agent-evidence");
  section.setAttribute(AGENT_CARD_SOURCE_ATTR, "agent");
  section.setAttribute("data-bob-agent-evidence-state", view.state);
  section.setAttribute("aria-labelledby", "bob-agent-evidence-heading");
  if (view.thin) section.setAttribute("data-bob-agent-evidence-tone", "thin");
  if (view.state === "loading") section.setAttribute("aria-busy", "true");
  const head = section.appendChild(agentCardEl(doc, "div", "bob-agent-evidence-head"));
  head.appendChild(agentCardEl(doc, "h3", "bob-agent-evidence-heading", "Evidence")).setAttribute("id", "bob-agent-evidence-heading");
  if (view.count) head.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-count", view.count));
  if (view.state === "none") head.appendChild(agentCardEl(doc, "span", "bob-agent-evidence-text", view.text));
  if (view.rows.length || view.waiting) {
    const list = section.appendChild(agentCardEl(doc, "ol", "bob-agent-evidence-list"));
    view.rows.forEach((row, index) => {
      const el = agentEvidenceRowElement(doc, row, index);
      if (!row.url) el.addEventListener("click", () => onCopy(row));
      list.appendChild(agentCardEl(doc, "li", "bob-agent-evidence-item")).appendChild(el);
    });
    for (let at = 0; at < view.waiting; at += 1) {
      list.appendChild(agentCardEl(doc, "li", "bob-agent-evidence-waiting")).setAttribute("aria-hidden", "true");
    }
  }
  if (view.opensNote) {
    const note = section.appendChild(agentCardEl(doc, "div", "bob-agent-evidence-text", view.text + " "));
    note.appendChild(agentCardEl(doc, "kbd", "bob-agent-card-key", "o"));
    note.appendChild(agentCardEl(doc, "span", "", "opens the note."));
  }
  return section;
}
