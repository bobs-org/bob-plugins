// What the Conflict Card's preview and its real-Obsidian test both look for:
// text that is hard to read, and anything that spills out of its frame. The
// plan reader's preview uses it too. `scrolls` selects boxes that scroll
// sideways by design, so what is inside them may be wider than the frame, and
// `app` selects controls whose colors are Obsidian's own.
const LOOKS = [["light", false], ["dark", false], ["light", true]];

const audit = (root, { scrolls = "", app = "" } = {}) => `(() => {
  const root = document.querySelector(${JSON.stringify(root)});
  if (!root) return ["nothing at ${root}"];
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
  const behind = (el) => {
    const layers = [];
    for (let at = el; at; at = at.parentElement) {
      layers.unshift(rgba(getComputedStyle(at).backgroundColor));
      if (layers[0][3] === 1) break;
    }
    return layers.reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
  };
  const light = ([r, g, b]) => {
    const [R, G, B] = [r, g, b].map((value) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * R + 0.7152 * G + 0.0722 * B;
  };
  const frame = root.getBoundingClientRect();
  const problems = new Set();
  for (const el of root.querySelectorAll("*")) {
    if (!el.getClientRects().length) continue;
    const name = el.className || el.tagName;
    const box = el.getBoundingClientRect();
    const inside = (selector) => Boolean(selector) && el.parentElement.closest(selector) !== null;
    if (!inside(${JSON.stringify(scrolls)}) && (box.left < frame.left - 1 || box.right > frame.right + 1)) problems.add("spills: " + name);
    if (!Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.data.trim())) continue;
    if (${JSON.stringify(app)} && el.closest(${JSON.stringify(app)})) continue;
    const under = behind(el);
    const [low, high] = [light(over(rgba(getComputedStyle(el).color), under)), light(under)].sort((a, b) => a - b);
    const ratio = (high + 0.05) / (low + 0.05);
    if (ratio < 4.5) problems.add(name + " contrast " + ratio.toFixed(2));
  }
  if (frame.top < 0 || frame.bottom > innerHeight || frame.left < 0 || frame.right > innerWidth) problems.add("does not fit the window");
  return Array.from(problems);
})()`;

module.exports = { LOOKS, audit };
