// A tolerant bullet opener still has plain whitespace continuation lines.
function saseContentPrefix(fence) {
  return fence.list ? " ".repeat(fence.contentColumn) : fence.containerPrefix;
}

// CM6 Text.toString() uses one code unit per line break, even for a CRLF
// file. When given a raw string instead, offsets index that exact string.
function saseFences(source) {
  const text = source.toString();
  if (!/(?:\x60{3}|~{3})[^\S\r\n]*sase\b/i.test(text)) return [];
  const lines = text.split(/\r?\n/);
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return taskSaseFences(lines).map(span => {
    const { openIndex, closeIndex, ownerIndex, payloadOffsets, payloadLines } = span;
    const payloadStarts = payloadOffsets.map((offset, i) => starts[openIndex + 1 + i] + offset);
    return {
      ...span,
      owner: lines[ownerIndex],
      from: starts[openIndex],
      to: starts[closeIndex] + lines[closeIndex].length,
      text: payloadLines.join("\n"),
      payloadStarts,
      contentPrefix: saseContentPrefix(span),
    };
  });
}

function saseOffset(fence, position) {
  const { line, character } = position;
  if (!Number.isInteger(line) || line < 0 || line >= fence.payloadLines.length ||
      !Number.isInteger(character) || character < 0 || character > fence.payloadLines[line].length) return null;
  return fence.payloadStarts[line] + character;
}

function sasePosition(fence, offset) {
  if (!Number.isInteger(offset)) return null;
  const starts = fence.payloadStarts;
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid;
  }
  const line = lo - 1;
  if (line < 0) return null;
  const character = offset - starts[line];
  return character <= fence.payloadLines[line].length ? { line, character } : null;
}

function saseUri(path, openIndex, project) {
  const query = project ? "project=" + encodeURIComponent(project) + "&" : "";
  return "sase-block://" + encodeURIComponent(path) + "#" + (openIndex + 1) + "?" + query + "bob_block=1";
}

function saseProject(preview) {
  return preview?.ok === false ? null : saseProjectLabel(preview?.route?.project);
}

function saseProjectLabel(value) {
  if (typeof value !== "string") return null;
  const label = value.trim();
  return label && !/^gh[_:]/i.test(label) ? label : null;
}
