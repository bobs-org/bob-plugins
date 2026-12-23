"use strict";

// The inert renderer's test DOM as HTML, so a test can compare a whole page.
const escape = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function inertHtml(node) {
  if (node.nodeType === 3) return escape(node.nodeValue);
  const tag = node.tagName.toLowerCase();
  const attributes = [...node.attributes].map(([name, value]) => ` ${name}="${escape(value)}"`).join("");
  return `<${tag}${attributes}>${node.children.map(inertHtml).join("")}</${tag}>`;
}

module.exports = { inertHtml };
