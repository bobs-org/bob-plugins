// Links between a bound prose note and its album (bob-cli-y7 album-links):
// the Outline header's `📇 <album>` link, the Beats sheet's album title, and
// the Album Card's `📝 Feeds <post>` strip. They read the cached
// `prose_albums_v1` report and never ask bob for anything.
//
// Each link is an `a.internal-link` with `href` and `data-href`, so Ctrl+L
// link hints and page previews find it. A click opens the note (Mod opens a
// new tab) and stops there, so a cabinet head behind it never toggles.
// Truncation lives on an inner label. The link itself never clips, because
// a hint badge is appended inside it.

function proseAlbumLinkText(doc, parent, value) {
  if (value) parent.appendChild(doc.createTextNode(String(value)));
}

// `spec`: { path, text, icon?, className?, focusKey?, onOpen(path, event),
// onHover?(event, link, path) }. Returns null without a path or a label.
function proseAlbumLinkEl(doc, spec = {}) {
  try {
    const path = typeof spec.path === "string" ? spec.path.trim() : "";
    const text = typeof spec.text === "string" ? spec.text.trim() : "";
    if (!doc || typeof doc.createElement !== "function" || !path || !text) return null;
    const link = doc.createElement("a");
    link.setAttribute("class", ["internal-link", "bob-album-link", spec.className || ""].filter(Boolean).join(" "));
    link.setAttribute("href", path);
    link.setAttribute("data-href", path);
    if (spec.focusKey) link.setAttribute("data-album-header-focus", String(spec.focusKey));
    if (spec.icon) {
      const icon = doc.createElement("span");
      icon.setAttribute("class", "bob-album-link-icon");
      icon.setAttribute("aria-hidden", "true");
      proseAlbumLinkText(doc, icon, spec.icon);
      link.appendChild(icon);
    }
    const label = doc.createElement("span");
    label.setAttribute("class", "bob-album-link-label");
    proseAlbumLinkText(doc, label, text);
    link.appendChild(label);
    const open = (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      try { event?.stopPropagation?.(); } catch (_) {}
      try { spec.onOpen?.(path, event); } catch (_) {}
    };
    link.addEventListener?.("click", open);
    // A middle click opens a tab, as it does on any vault link.
    link.addEventListener?.("auxclick", (event) => {
      if (event?.button === 1) open(event);
    });
    if (typeof spec.onHover === "function") {
      link.addEventListener?.("mouseover", (event) => {
        try { spec.onHover(event, link, path); } catch (_) {}
      });
    }
    return link;
  } catch (_) {
    return null;
  }
}

// `{ path, title }` of the album that feeds a note, from its decoded plan.
function proseAlbumLinkModel(plan) {
  const album = plan?.album;
  const path = typeof album?.path === "string" ? album.path : "";
  const title = typeof album?.title === "string" && album.title.trim() ? album.title.trim() : String(album?.stem || "");
  return path && title ? { path, title } : null;
}

// The Outline header's album link. It sits in the head's trail, outside
// the toggle button, so it shows while the cabinet is closed.
function proseNoteCardAlbumLinkEl(doc, album, options = {}) {
  if (!album) return null;
  return proseAlbumLinkEl(doc, {
    path: album.path,
    text: album.title,
    icon: "📇",
    className: "bob-cabinet-album-link",
    onOpen: options.onOpenAlbum,
    onHover: options.onHoverAlbum,
  });
}

// The Album Card strip: `📝 Feeds <note> · 5/71 placed`, or `⚠ held`
// while bob holds the binding. Null when the album feeds no note.
function proseAlbumStripModel(prose) {
  if (!prose || typeof prose !== "object") return null;
  const title = typeof prose.title === "string" ? prose.title.trim() : "";
  if (!title) return null;
  const ready = prose.ready === true;
  const counted = ready && Number.isInteger(prose.placed) && Number.isInteger(prose.active);
  return {
    note: typeof prose.note === "string" ? prose.note : "",
    title,
    ready,
    progress: counted ? (prose.active > 0 ? `${prose.placed}/${prose.active} placed` : "no beats yet") : "",
  };
}

function proseAlbumStripEl(doc, prose, handlers = {}) {
  try {
    const model = proseAlbumStripModel(prose);
    if (!model || !doc || typeof doc.createElement !== "function") return null;
    const strip = doc.createElement("div");
    strip.setAttribute("class", "bob-album-prose-strip");
    strip.setAttribute("data-album-prose-strip", "true");
    strip.setAttribute("data-state", model.ready ? "ready" : "held");
    proseAlbumLinkText(doc, strip, "📝 Feeds ");
    const link = typeof handlers.openPath === "function"
      ? proseAlbumLinkEl(doc, {
        path: model.note,
        text: model.title,
        className: "bob-album-prose-strip-note",
        focusKey: "prose-strip",
        onOpen: (path, event) => handlers.openPath(path, event),
        onHover: typeof handlers.hoverNote === "function"
          ? (event, node, path) => handlers.hoverNote(event, node, path)
          : null,
      })
      : null;
    if (link) {
      strip.appendChild(link);
    } else {
      const name = doc.createElement("span");
      name.setAttribute("class", "bob-album-prose-strip-note");
      proseAlbumLinkText(doc, name, model.title);
      strip.appendChild(name);
    }
    if (model.progress) {
      proseAlbumLinkText(doc, strip, " · ");
      const progress = doc.createElement("span");
      progress.setAttribute("class", "bob-album-prose-strip-progress");
      proseAlbumLinkText(doc, progress, model.progress);
      strip.appendChild(progress);
    } else if (!model.ready) {
      proseAlbumLinkText(doc, strip, " · ");
      const held = doc.createElement("span");
      held.setAttribute("class", "bob-album-prose-strip-held");
      held.setAttribute("title", typeof schemaProseHeldText === "function"
        ? schemaProseHeldText(prose)
        : "Bob can't use this binding yet.");
      proseAlbumLinkText(doc, held, "⚠ held");
      strip.appendChild(held);
    }
    return strip;
  } catch (_) {
    return null;
  }
}
