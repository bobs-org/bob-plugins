---
type: "[[album]]"
parent: "[[blog]]"
title: Zettel
summary: Pieces of one post.
tracks: false
prose:
  note: "[[post]]"
  sections:
    intro: preamble
    close: Conclusion
record:
  noun: zettel
  fields:
    status:
      required: true
      values: {seed: Seed, to_write: To write, placed: Placed, later: Later, cut: Cut}
    claim: {required: true}
    role:
      values: {anchor: Anchor, fold: Fold}
    host: {values: link}
    placement: {}
    order: {values: number}
    section:
      values:
        intro: 🪝 Intro
        what: 🧱 What is it?
        parts: 🧩 The Parts
        memory: {label: 🧠 Memory, parent: parts}
        future: 🔮 Future Work
        close: 🏁 Conclusion
---

## Records

> [!records] 2 zettels · 2 to write
>
> - **To write** · 2
>   - [[z/opening intro|opening intro]] — Anchor
>   - [[z/webs memory|webs memory]] — Anchor
