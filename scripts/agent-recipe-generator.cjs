// Deterministic recipes for the Agent composer's property tests. The words
// are neutral on purpose: no recipe here comes from a real note.

function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (odds) => next() < odds,
    pick: (list) => list[Math.floor(next() * list.length)],
    upTo: (max) => Math.floor(next() * (max + 1)),
  };
}

const PROSE = [
  "Tidy the login page", "Check it twice.", "It's fine; don't rush", "Sort list (oldest first)", "50% done",
  "Ask \"why\"", "see note#part", "1 + 2", "naïve café", "a_b-c/d", "Keep C# code", "# Heading",
];
const WORKFLOWS = [
  "#plan", "#tale", "#epic", "#if_so_plan", "#research_swarm", "#plan(depth=2)", "#epic(\"a ) b\", c=(d))",
  "#research_swarm(lead_model=@big,plan=true)", "#research_swarm(topic=[[ one ) two ]],wait='x)y')", "#plan:deep",
  "#tale+", "#plan!!",
];
const CHOICES = ["#beau", "#grill", "#grill(models=x/y)", "#grill:x/y", "%m:opus", "%m:@big", "%model(opus)", "%m:`opus`"];
const OTHERS = [
  "#other", "#other(a, b=\"c, d\")", "#group/item:one,two", "#plans", "#plan_b", "%q(2)", "%auto", "%wait:abc", "%effort:high",
];
const LITERAL = ["`#plan`", "``#beau ` %m:x``", "##plan", "##beau", "{{ #plan }}", "{# %m:x #}", "x#plan", "a/#epic"];
const PROJECTS = ["+garden", "+garden-shed", "#git:garden"];
// Each of these must make every change a refusal, or leave it well placed.
const HARD = [
  "#other:: Read this", "#research_swarm(plan=true):: #beau Read this", "#plan:: Do this", "#plan: Do this", "\"#plan\"", "(#beau)", "#plan.", "%m:opus,", "#other(#plan)",
  "%{#plan | #epic}", "%{one | two}", "%(a, b)", "#other(never", "{{ never", "{% if x %} #plan {% endif %}", "stray ` tick",
  "\n---\n", "%m:%{opus | big}", "#beau:: Do this", "[[#plan]]", "#plan-b", "#plan/", "#plan:", "%m",
];

// `hard` mixes in syntax the composer may refuse.
function generateRecipe(random, { hard = false } = {}) {
  const pieces = [];
  if (random.chance(0.3)) pieces.push(random.pick(PROJECTS));
  const body = [];
  if (random.chance(0.6)) body.push(random.pick(WORKFLOWS));
  const seen = new Set();
  for (let count = random.upTo(3); count > 0; count -= 1) {
    const choice = random.pick(CHOICES);
    const kind = choice.slice(0, 2);
    if (seen.has(kind) && !hard) continue;
    seen.add(kind);
    body.push(choice);
  }
  for (let count = random.upTo(3); count > 0; count -= 1) body.push(random.pick([PROSE, OTHERS, LITERAL][random.upTo(2)]));
  if (random.chance(0.15)) body.push("\n```js\n#plan(\n%m:x\n```\n");
  if (hard) for (let count = 1 + random.upTo(1); count > 0; count -= 1) body.push(random.pick(HARD));
  while (body.length) pieces.push(...body.splice(random.upTo(body.length - 1), 1));
  let text = "";
  for (const piece of pieces) {
    const joined = !text || /\n$/.test(text) || /^\n/.test(piece);
    text += (joined ? "" : random.pick([" ", " ", " ", " ", "\n", "  ", "\n\n"])) + piece;
  }
  return random.chance(0.15) ? text.replace(/\n/g, "\r\n") : text;
}

module.exports = { createRandom, generateRecipe };
