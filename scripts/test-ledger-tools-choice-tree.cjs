const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin } = require("./ledger-tools-harness.cjs");

const {
  choiceTree,
  createArrangement,
  compileAlbumArrangement,
  schemaArrangeAbsoluteOrderOps,
} = LedgerToolsPlugin.helpers;

function entries(rows) {
  return rows.map((row) => (typeof row === "string" ? { value: row, label: row } : row));
}

function treeFrom(rows, options) {
  return choiceTree.fromChoices(entries(rows), options);
}

function assertTree(result) {
  assert.equal(result?.refused, undefined, JSON.stringify(result));
  assert.ok(result && Array.isArray(result.declared), JSON.stringify(result));
  return result;
}

function parentsOf(tree) {
  const out = {};
  for (const key of choiceTree.preorder(tree)) out[key] = tree.parentOf[key] ?? null;
  return out;
}

function saseZettelDeclared() {
  // Out-of-convention: TUI (and its children) sit after the unrelated Future root,
  // while sibling order under What is SASE? keeps TUI before Tools.
  return [
    { value: "intro", label: "Intro", emoji: "👋" },
    { value: "what", label: "What is SASE?", emoji: "🧱" },
    { value: "config", label: "Config, Plugins, and Services", emoji: "⚙️", parent: "what" },
    { value: "macros", label: "Macros", emoji: "🧩", parent: "what" },
    { value: "future", label: "Future", emoji: "🔭" },
    { value: "tui", label: "TUI", emoji: "🖥️", parent: "what" },
    { value: "keymaps", label: "Keymaps", emoji: "⌨️", parent: "tui" },
    { value: "themes", label: "Themes", emoji: "🎨", parent: "tui" },
    { value: "tools", label: "Tools + Compute", emoji: "🛠️", parent: "what" },
  ];
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function shuffle(rng, list) {
  const next = list.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    [next[index], next[other]] = [next[other], next[index]];
  }
  return next;
}

function randomTree(rng, { size, maxDepth, flat }) {
  const keys = Array.from({ length: size }, (_, index) => `k${index}`);
  const order = shuffle(rng, keys);
  const parentOf = {};
  const placed = [];
  const depth = {};
  for (const key of order) {
    const candidates = placed.filter((item) => (depth[item] || 0) + 1 <= maxDepth);
    if (flat || !candidates.length || rng() < 0.4) {
      parentOf[key] = null;
      depth[key] = 0;
    } else {
      const parent = pick(rng, candidates);
      parentOf[key] = parent;
      depth[key] = (depth[parent] || 0) + 1;
    }
    placed.push(key);
  }
  const declared = rng() < 0.5 ? order : shuffle(rng, order);
  return treeFrom(declared.map((key) => ({
    value: key,
    label: key,
    parent: parentOf[key],
  })));
}

function randomGesture(rng, tree) {
  const keys = choiceTree.preorder(tree);
  if (!keys.length) return null;
  const key = pick(rng, keys);
  const kind = pick(rng, ["reorder", "nest", "lift", "reparent", "transfer", "liftChildren"]);
  if (kind === "reorder") {
    const siblings = choiceTree.siblingsOf(tree, key);
    return choiceTree.reorderSibling(tree, key, Math.floor(rng() * siblings.length));
  }
  if (kind === "nest") return choiceTree.nest(tree, key);
  if (kind === "lift") return choiceTree.lift(tree, key);
  if (kind === "liftChildren") return choiceTree.liftChildren(tree, key);
  if (kind === "reparent") {
    const rows = choiceTree.parentCandidates(tree, key).filter((row) => !row.none);
    const dest = rng() < 0.2 ? null : (rows.length ? pick(rng, rows).value : null);
    return choiceTree.reparentLast(tree, key, dest);
  }
  const rows = choiceTree.parentCandidates(tree, key);
  const destRow = pick(rng, rows);
  const dest = destRow.none ? null : destRow.value;
  const destSiblings = dest == null
    ? (tree.childrenOf[""] || [])
    : (tree.childrenOf[dest] || []);
  const count = destSiblings.includes(key) ? destSiblings.length : destSiblings.length + 1;
  return choiceTree.transfer(tree, key, dest, Math.floor(rng() * Math.max(1, count)));
}

test("fromChoices builds sibling groups in declared relative order", () => {
  const tree = treeFrom(saseZettelDeclared());
  assert.equal(tree.held, false);
  assert.deepEqual(choiceTree.preorder(tree), [
    "intro", "what", "config", "macros", "tui", "keymaps", "themes", "tools", "future",
  ]);
  assert.deepEqual(tree.declared, [
    "intro", "what", "config", "macros", "future", "tui", "keymaps", "themes", "tools",
  ]);
  assert.deepEqual(tree.childrenOf[""], ["intro", "what", "future"]);
  assert.deepEqual(tree.childrenOf.what, ["config", "macros", "tui", "tools"]);
  assert.deepEqual(tree.childrenOf.tui, ["keymaps", "themes"]);
  assert.equal(choiceTree.depthOf(tree, "themes"), 2);
  assert.equal(choiceTree.subtreeHeight(tree, "what"), 2);
  assert.equal(choiceTree.slotOf(tree, "tui"), 2);
  assert.deepEqual(choiceTree.siblingsOf(tree, "macros"), ["config", "macros", "tui", "tools"]);
});

test("held outlines refuse every structural gesture", () => {
  const cycle = treeFrom([
    { value: "a", label: "A", parent: "c" },
    { value: "b", label: "B", parent: "a" },
    { value: "c", label: "C", parent: "b" },
  ]);
  assert.equal(cycle.held, true);
  assert.ok(cycle.problems.some((problem) => problem.kind === "cycle"));
  assert.equal(choiceTree.nest(cycle, "a").reason, "held-outline");
  assert.equal(choiceTree.lift(cycle, "a").reason, "held-outline");
  assert.equal(choiceTree.reorderSibling(cycle, "a", 0).reason, "held-outline");
  assert.equal(choiceTree.compile(cycle, cycle).code, "held-outline");

  const list = treeFrom(saseZettelDeclared(), { list: true });
  assert.equal(list.held, true);
  assert.equal(choiceTree.planAdd(list, { root: true }).reason, "list-field");
  assert.equal(choiceTree.planAdd(list, { root: true }).copy, "Subtracks need a single-value field");
});

test("list fields without parents stay flat and compilable", () => {
  const tree = treeFrom(["alpha", "beta", "gamma"], { list: true });
  assert.equal(tree.held, false);
  const target = assertTree(choiceTree.reorderSibling(tree, "alpha", 2));
  const compiled = choiceTree.compile(tree, target);
  assert.equal(compiled.ok, true);
  assert.equal(compiled.parentChanges, 0);
});

test("reorderSibling clamps within the sibling group", () => {
  const tree = treeFrom(saseZettelDeclared());
  const first = assertTree(choiceTree.reorderSibling(tree, "tui", -3));
  assert.deepEqual(first.childrenOf.what, ["tui", "config", "macros", "tools"]);
  const last = assertTree(choiceTree.reorderSibling(tree, "config", 99));
  assert.deepEqual(last.childrenOf.what, ["macros", "tui", "tools", "config"]);
  const unchanged = choiceTree.reorderSibling(tree, "future", 2);
  assert.equal(unchanged, tree);
});

test("reparentLast lands as the destination's last child", () => {
  const tree = treeFrom(saseZettelDeclared());
  const moved = assertTree(choiceTree.reparentLast(tree, "macros", "tui"));
  assert.equal(choiceTreeParentOrNull(moved, "macros"), "tui");
  assert.deepEqual(moved.childrenOf.tui, ["keymaps", "themes", "macros"]);
  assert.deepEqual(moved.childrenOf.what, ["config", "tui", "tools"]);
  const rooted = assertTree(choiceTree.reparentLast(tree, "macros", null));
  assert.equal(choiceTreeParentOrNull(rooted, "macros"), null);
  assert.equal(rooted.childrenOf[""].at(-1), "macros");
});

function choiceTreeParentOrNull(tree, key) {
  const parent = tree.parentOf[key];
  return parent == null || parent === "" ? null : parent;
}

test("planAdd covers sibling, child, and root landings", () => {
  const tree = treeFrom(saseZettelDeclared());
  assert.deepEqual(choiceTree.planAdd(tree, { after: "macros" }), { parent: "what", siblingIndex: 2 });
  assert.deepEqual(choiceTree.planAdd(tree, { childOf: "what" }), { parent: "what", siblingIndex: 4 });
  assert.deepEqual(choiceTree.planAdd(tree, { root: true }), { parent: null, siblingIndex: 3 });
});

test("nest and lift refuse at the edges with teaching copy", () => {
  const tree = treeFrom(saseZettelDeclared());
  const nestRefuse = choiceTree.nest(tree, "intro");
  assert.equal(nestRefuse.reason, "no-previous-sibling");
  assert.equal(nestRefuse.copy, "Nothing above Intro to nest under");
  const liftRefuse = choiceTree.lift(tree, "future");
  assert.equal(liftRefuse.reason, "already-top-level");
  assert.equal(liftRefuse.copy, "Future is already top level");
  const nested = assertTree(choiceTree.nest(tree, "future"));
  assert.equal(choiceTreeParentOrNull(nested, "future"), "what");
  assert.equal(nested.childrenOf.what.at(-1), "future");
  const lifted = assertTree(choiceTree.lift(tree, "tui"));
  assert.equal(choiceTreeParentOrNull(lifted, "tui"), null);
  assert.deepEqual(lifted.childrenOf[""], ["intro", "what", "tui", "future"]);
  assert.deepEqual(lifted.childrenOf.tui, ["keymaps", "themes"]);
});

test("liftChildren puts children in the parent's slot and leaves the key", () => {
  const tree = treeFrom(saseZettelDeclared());
  const lifted = assertTree(choiceTree.liftChildren(tree, "tui"));
  assert.deepEqual(lifted.childrenOf.what, ["config", "macros", "keymaps", "themes", "tui", "tools"]);
  assert.deepEqual(lifted.childrenOf.tui, []);
  assert.equal(choiceTreeParentOrNull(lifted, "keymaps"), "what");
  const replayRemove = choiceTree.replay(choiceTree.entries(lifted), [{ op: "choice.remove", value: "tui" }]);
  assert.equal(replayRemove.ok, true);
  assert.ok(!replayRemove.tree.declared.includes("tui"));
  const blocked = choiceTree.replay(choiceTree.entries(tree), [{ op: "choice.remove", value: "tui" }]);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "choice_has_children");
});

test("transfer is the general form nest, lift, and reparent use", () => {
  const tree = treeFrom(saseZettelDeclared());
  const nested = assertTree(choiceTree.nest(tree, "tools"));
  const viaTransfer = assertTree(choiceTree.transfer(tree, "tools", "tui", 2));
  assert.deepEqual(parentsOf(nested), parentsOf(viaTransfer));
  assert.deepEqual(nested.childrenOf.tui, viaTransfer.childrenOf.tui);
});

test("parentCandidates lead with No parent and report exclusions", () => {
  const tree = treeFrom(saseZettelDeclared());
  const rows = choiceTree.parentCandidates(tree, "what");
  assert.equal(rows[0].none, true);
  assert.equal(rows[0].label, "No parent · top level");
  assert.deepEqual(rows.map((row) => row.value), ["", "intro", "future"]);
  assert.equal(rows.excludedSubtree, 7);
  assert.equal(rows.hiddenForDepth, 0);
  assert.ok(rows.every((row) => row.code));
  const fresh = choiceTree.parentCandidates(tree, "brand-new");
  assert.ok(fresh.some((row) => row.value === "what"));
  assert.equal(fresh.excludedSubtree, 0);
});

test("depth cap 16 matches bob's ancestor_depth + subtree_height arithmetic", () => {
  const chain = [{ value: "n0", label: "N0" }];
  for (let index = 1; index <= 16; index += 1) {
    chain.push({ value: `n${index}`, label: `N${index}`, parent: `n${index - 1}` });
  }
  const tree = treeFrom(chain);
  assert.equal(tree.held, false);
  assert.equal(choiceTree.depthOf(tree, "n16"), 16);
  const add = choiceTree.planAdd(tree, { childOf: "n16" });
  assert.equal(add.reason, "depth-cap");
  assert.equal(add.copy, "Already 16 levels deep");
  const reparent = choiceTree.reparentLast(tree, "n0", "n16");
  assert.equal(reparent.reason, "choice_parent_invalid");
  const withLeaf = treeFrom([{ value: "leaf", label: "leaf" }, ...chain]);
  const leafUnder15 = assertTree(choiceTree.reparentLast(withLeaf, "leaf", "n15"));
  assert.equal(choiceTree.depthOf(leafUnder15, "leaf"), 16);
  const withBranch = treeFrom([
    { value: "mid", label: "mid" },
    { value: "twig", label: "twig", parent: "mid" },
    ...chain,
  ]);
  const tooDeep = choiceTree.reparentLast(withBranch, "mid", "n15");
  assert.equal(tooDeep.reason, "depth-cap");
  const rows = choiceTree.parentCandidates(tree, "brand-new");
  assert.ok(rows.hiddenForDepth >= 1);
  assert.ok(!rows.some((row) => row.value === "n16"));
});

test("replay mirrors bob choice.add / set / move validation", () => {
  const tree = treeFrom(["a", "b", "c"]);
  const added = choiceTree.replay(choiceTree.entries(tree), [{
    op: "choice.add",
    label: "D",
    parent: "a",
    position: 1,
    restore_value: "d",
    description: null,
  }]);
  assert.equal(added.ok, true);
  assert.deepEqual(added.tree.declared, ["a", "d", "b", "c"]);
  assert.equal(choiceTreeParentOrNull(added.tree, "d"), "a");
  const moved = choiceTree.replay(choiceTree.entries(tree), [
    { op: "choice.move", value: "a", position: 2 },
  ]);
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.tree.declared, ["b", "c", "a"]);
  const badParent = choiceTree.replay(choiceTree.entries(tree), [{
    op: "choice.set", value: "a", set: { parent: "missing" },
  }]);
  assert.equal(badParent.code, "choice_parent_invalid");
  const oob = choiceTree.replay(choiceTree.entries(tree), [
    { op: "choice.move", value: "a", position: 3 },
  ]);
  assert.equal(oob.code, "position_out_of_range");
});

test("compile tidies the SASE zettel fixture without changing sibling order", () => {
  const saved = treeFrom(saseZettelDeclared());
  const compiled = choiceTree.compile(saved, saved);
  assert.equal(compiled.ok, true);
  assert.equal(compiled.tidied, true);
  assert.equal(compiled.parentChanges, 0);
  assert.ok(compiled.moveCount > 0);
  const replayed = choiceTree.replay(choiceTree.entries(saved), compiled.ops);
  assert.equal(replayed.ok, true);
  assert.deepEqual(replayed.tree.declared, choiceTree.preorder(saved));
  assert.deepEqual(replayed.tree.childrenOf.what, ["config", "macros", "tui", "tools"]);
  assert.deepEqual(replayed.tree.childrenOf[""], ["intro", "what", "future"]);
  assert.deepEqual(replayed.tree.childrenOf.tui, ["keymaps", "themes"]);
});

test("compile emits parent sets top-down then declared-space moves, then add", () => {
  const saved = treeFrom(saseZettelDeclared());
  const nested = assertTree(choiceTree.nest(saved, "future"));
  const compiled = choiceTree.compile(saved, nested);
  assert.equal(compiled.ok, true);
  assert.ok(compiled.parentChanges >= 1);
  assert.equal(compiled.ops[0].op, "choice.set");
  assert.equal(compiled.ops[0].value, "future");
  assert.equal(compiled.ops[0].set.parent, "what");
  const replayed = choiceTree.replay(choiceTree.entries(saved), compiled.ops);
  assert.equal(replayed.ok, true);
  assert.deepEqual(replayed.tree.declared, choiceTree.preorder(replayed.tree));
  assert.deepEqual(parentsOf(replayed.tree), parentsOf(nested));

  const plan = choiceTree.planAdd(saved, { after: "macros" });
  const withAdd = assertTree(choiceTree.placeAdd(saved, plan, {
    key: "cli",
    label: "CLI",
    emoji: "🧰",
    description: null,
  }));
  const added = choiceTree.compile(saved, withAdd, { add: { key: "cli", label: "CLI", emoji: "🧰", description: null } });
  assert.equal(added.ok, true);
  assert.equal(added.ops.at(-1).op, "choice.add");
  assert.equal(added.ops.at(-1).restore_value, "cli");
  assert.equal(added.ops.at(-1).parent, "what");
  const replayAdd = choiceTree.replay(choiceTree.entries(saved), added.ops);
  assert.equal(replayAdd.ok, true);
  assert.ok(replayAdd.tree.declared.includes("cli"));
  assert.equal(choiceTreeParentOrNull(replayAdd.tree, "cli"), "what");
});

test("flat fields compile identically to the legacy absolute-order compiler", () => {
  const savedKeys = ["alpha", "beta", "gamma", "delta", "epsilon"];
  const targets = [
    savedKeys.slice(),
    ["epsilon", "delta", "gamma", "beta", "alpha"],
    ["gamma", "alpha", "epsilon", "beta", "delta"],
    ["beta", "alpha", "gamma", "delta", "epsilon"],
  ];
  for (const targetKeys of targets) {
    const saved = treeFrom(savedKeys);
    const target = treeFrom(targetKeys);
    const compiled = choiceTree.compile(saved, target);
    assert.equal(compiled.ok, true, JSON.stringify({ targetKeys, compiled }));
    const legacy = schemaArrangeAbsoluteOrderOps(savedKeys, targetKeys, (id, position) => ({
      op: "choice.move",
      value: id,
      position,
    }));
    assert.deepEqual(compiled.ops, legacy);
    const arrangement = createArrangement({ scopes: { "choices:section": savedKeys } });
    for (let index = 0; index < targetKeys.length; index += 1) {
      const current = arrangement.projected("choices:section");
      const from = current.indexOf(targetKeys[index]);
      if (from !== index) arrangement.nudge("choices:section", targetKeys[index], index - from);
    }
    const envelope = compileAlbumArrangement(arrangement);
    assert.deepEqual(
      compiled.ops.map((op) => ({ op: op.op, value: op.value, position: op.position })),
      envelope.map((op) => ({ op: op.op, value: op.value, position: op.position })),
    );
  }
});

test("seeded property: compile then replay equals the target for 500 random trees", () => {
  const rng = mulberry32(20261206);
  let compiled = 0;
  for (let trial = 0; trial < 500; trial += 1) {
    const size = 3 + Math.floor(rng() * 8);
    const saved = randomTree(rng, {
      size,
      maxDepth: 6,
      flat: trial % 7 === 0,
    });
    assert.equal(saved.held, false, `trial ${trial} held: ${JSON.stringify(saved.problems)}`);
    let target = saved;
    const steps = 1 + Math.floor(rng() * 6);
    for (let step = 0; step < steps; step += 1) {
      const next = randomGesture(rng, target);
      if (next && !next.refused) target = next;
    }
    if (trial % 11 === 0 && choiceTree.preorder(target).length < 12) {
      const plan = choiceTree.planAdd(target, rng() < 0.5 ? { root: true } : { after: pick(rng, choiceTree.preorder(target)) });
      if (!plan.refused) {
        const placed = choiceTree.placeAdd(target, plan, {
          key: `new${trial}`,
          label: `New ${trial}`,
          description: null,
        });
        if (!placed.refused) target = placed;
      }
    }
    const addKey = target.declared.find((key) => !saved.declared.includes(key));
    const result = choiceTree.compile(saved, target, addKey ? { add: { key: addKey, description: null } } : {});
    assert.equal(result.ok, true, JSON.stringify({ trial, code: result.code, ops: result.ops }));
    let cursor = choiceTree.entries(saved);
    for (const op of result.ops) {
      const step = choiceTree.replay(cursor, [op]);
      assert.equal(step.ok, true, JSON.stringify({ trial, op, code: step.code }));
      cursor = step.entries;
    }
    const replayed = choiceTree.replay(choiceTree.entries(saved), result.ops);
    assert.equal(replayed.ok, true, JSON.stringify({ trial, code: replayed.code }));
    assert.deepEqual(parentsOf(replayed.tree), parentsOf(target));
    assert.deepEqual(replayed.tree.declared, choiceTree.preorder(replayed.tree));
    assert.deepEqual(replayed.tree.declared, choiceTree.preorder(target));
    if (choiceTree.isFlat(saved) && choiceTree.isFlat(target) && saved.declared.length === target.declared.length) {
      const legacy = schemaArrangeAbsoluteOrderOps(
        saved.declared,
        choiceTree.preorder(target),
        (id, position) => ({ op: "choice.move", value: id, position }),
      );
      assert.deepEqual(result.ops, legacy);
    }
    compiled += 1;
  }
  assert.ok(compiled >= 500, `compiled ${compiled} trials`);
});
