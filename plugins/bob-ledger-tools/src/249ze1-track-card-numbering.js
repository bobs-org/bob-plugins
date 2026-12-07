// The page gate and strict generated-heading classifier shared by Track Card
// rows and UX. Keep prose's one-token grammar byte-for-byte compatible.
const TRACK_CARD_SECTION_NUMBER = /^(\d{1,3}\.|\d{1,3}(?:\.\d{1,3})+\.?)(?:[ \t]+|$)/;

function trackCardSectionNumber(text) {
  try {
    const match = TRACK_CARD_SECTION_NUMBER.exec(String(text || "").trim());
    return match ? match[1] : null;
  } catch (_) {
    return null;
  }
}

function trackCardDenumber(text) {
  try {
    let title = String(text || "").trim();
    const match = TRACK_CARD_SECTION_NUMBER.exec(title);
    if (match) title = title.slice(match[0].length);
    const candidate = title.replace(/^(\d{1,3})\\\./, "$1.");
    if (candidate !== title && TRACK_CARD_SECTION_NUMBER.exec(candidate)) return candidate;
    return title;
  } catch (_) {
    return String(text || "").trim();
  }
}

function trackCardNumberingEnabled(frontmatter) {
  return Boolean(frontmatter && typeof frontmatter === "object"
    && frontmatter.section_numbers === true);
}

// Generated member metadata sits on heading line + 2, starts in column 0,
// and records carry the `↗` alias. Requiring that exact marker keeps links in
// authored body headings out of the numbering classifier.
function trackCardStrictHeadingKind(heading, headings, links = []) {
  try {
    const line = Number(heading?.position?.start?.line ?? heading?.line);
    if (!Number.isInteger(line)) return "body";
    const nextLine = (Array.isArray(headings) ? headings : [])
      .map((candidate) => Number(candidate?.position?.start?.line ?? candidate?.line))
      .filter((candidateLine) => Number.isInteger(candidateLine) && candidateLine > line)
      .reduce((nearest, candidateLine) => Math.min(nearest, candidateLine), Number.POSITIVE_INFINITY);
    const meta = (Array.isArray(links) ? links : []).filter((entry) => {
      const start = entry?.position?.start;
      const linkLine = Number(start?.line ?? entry?.line);
      const col = Number(start?.col ?? entry?.col ?? 0);
      return linkLine === line + 2 && linkLine < nextLine && col === 0;
    }).sort((left, right) => Number(left?.position?.start?.col || left?.col || 0)
      - Number(right?.position?.start?.col || right?.col || 0))[0];
    if (!meta || typeof meta.link !== "string") return "body";
    if (trackCardMemberLinkKind(meta.link) === "section") return "section";
    const alias = typeof meta.displayText === "string" ? meta.displayText.trim() : "";
    return /^↗(?:\s|$)/u.test(alias) ? "record" : "body";
  } catch (_) {
    return "body";
  }
}
