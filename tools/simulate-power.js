// Balance simulator for Power Play. Uses the same rules as the page.
//   node tools/simulate-power.js [games] [seed] [counts,attacks,chase,seats]
const { power, gates, names, random } = require("../tests/load.js");
const games = +process.argv[2] || 200,
  seed0 = +process.argv[3] || 1,
  only = (process.argv[4] || "counts,attacks,chase,seats").split(",");
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
// 95% margin for a mean.
const margin = (a) => {
  const m = mean(a);
  return 1.96 * Math.sqrt(mean(a.map((v) => (v - m) ** 2)) / (a.length || 1));
};
const show = (a) => mean(a).toFixed(2) + " ± " + margin(a).toFixed(2);

// A competent casual player: big pieces, reach the middle, open corners, block.
// Every seat uses it, so differences come from the abilities.
function choose(g, rnd, lure) {
  const c = g.active,
    list = power.moves(g),
    early = g.board.filter((v) => v === c).length < 30;
  const enemy = new Set(
    [1, 2, 3, 4].filter((k) => k !== c).flatMap((k) => gates(g.board, k)),
  );
  const ups = new Set(g.ups.map((u) => u.cell)),
    owner = power.ownerOf(g, c),
    room = owner !== null && g.items[owner].length < g.options.slots;
  const top = list
    .map((m) => {
      let reach = 99,
        bonus = 0;
      for (const i of m.cells) {
        reach = Math.min(reach, Math.hypot((i % 20) - 9.5, ((i / 20) | 0) - 9.5));
        if (enemy.has(i)) bonus += 4;
        if (room && ups.has(i)) bonus += lure;
      }
      return { m, s: m.cells.length * 6 + bonus - reach * (early ? 1.8 : 0.3) + rnd() * 3 };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, 14);
  for (const o of top) {
    const b = g.board.slice();
    o.m.cells.forEach((i) => (b[i] = c));
    o.s += gates(b, c).length * 1.65;
  }
  return top.sort((a, b) => b.s - a.s)[0].m;
}
const size = (id) => (id === "1" ? 1 : id === "2" ? 2 : /[34]$/.test(id) ? +id.at(-1) : 5);
const forcing = {
  // Waste a small, flexible piece that would normally be saved for the end.
  smallest: (o) => [...o].sort((a, b) => size(a.piece) - size(b.piece) || a.n - b.n)[0],
  // The same, if pieces under four squares were protected.
  "smallest, 4+": (o) => forcing.smallest(o.some((p) => size(p.piece) > 3) ? o.filter((p) => size(p.piece) > 3) : o),
  // Force whichever piece has the fewest places to go.
  scarcest: (o) => o[0],
  random: (o, rnd) => o[Math.floor(rnd() * o.length)],
};
function attackWith(g, index, rnd, style) {
  if (power.whyNot(g, index)) return null;
  const { kind } = g.items[power.ownerOf(g, g.active)][index];
  if (kind === "reverse") return rnd() < 0.5 ? {} : null;
  const targets = power
    .rivals(g)
    .filter((c) => power.optionsFor(g, kind, c).length)
    .sort((a, b) => power.squaresLeft(g, a) - power.squaresLeft(g, b));
  const target = targets[0],
    o = power.optionsFor(g, kind, target);
  if (kind === "dictate") return { target, piece: forcing[style](o, rnd).piece };
  if (kind === "freeze") return { target, cell: o[0].cell };
  return { target, steal: 0 };
}
function finish(g, rnd, { lure = 7, style = "smallest", watch } = {}) {
  while (!g.done) {
    const owner = power.ownerOf(g, g.active);
    if (owner !== null)
      for (let i = 0; i < g.items[owner].length; i++) {
        const how = attackWith(g, i, rnd, style);
        if (!how) continue;
        const kind = g.items[owner][i].kind;
        if (watch) watch(g, i, how, kind);
        power.activate(g, i, how);
        break;
      }
    power.place(g, choose(g, rnd, lure).cells);
  }
  return g;
}
const start = (s, options) => {
  const rnd = random(s);
  power.seed(rnd);
  return [power.create(options), rnd];
};

console.log(games + " games per row, four players\n");
if (only.includes("counts")) {
console.log("How many power-ups, how fast they return");
console.log("count  rounds  collected/player  attacks/player  first pickup turn  affected turns  unused at end");
for (const [count, rounds] of [[4, 1], [6, 1], [8, 1], [6, 2], [6, 3]]) {
  const got = [], used = [], first = [], hit = [], idle = [];
  for (let s = 0; s < games; s++) {
    const [g, rnd] = start(seed0 * 1e6 + s, { count, rounds });
    let n = 0, a = 0, f = null, touched = 0, turns = 0;
    const real = g.log.push.bind(g.log);
    g.log.push = (e) => {
      if (e.type === "collect") { n++; f ??= e.turn + 1; }
      if (e.type === "use" || e.type === "blocked") a++;
      if (e.type === "move") turns++;
      if (e.type === "use" && (e.kind === "dictate" || e.kind === "freeze")) touched++;
      return real(e);
    };
    finish(g, rnd);
    got.push(n / 4); used.push(a / 4); if (f) first.push(f);
    hit.push((100 * touched) / turns); idle.push(g.ups.length);
  }
  console.log(
    String(count).padEnd(7) + String(rounds).padEnd(8) + show(got).padEnd(18) + show(used).padEnd(16) +
      show(first).padEnd(19) + (mean(hit).toFixed(0) + "%").padEnd(16) + show(idle));
}
}

if (only.includes("attacks")) {
// Replay the rest of the game twice from the same moment, with and without the
// attack. The difference in the victim's final score is what the attack cost.
console.log("\nCost of one attack: extra squares the victim (and attacker) has left at the end");
const copy = (g) => JSON.parse(JSON.stringify(g));
for (const [kind, style] of [
  ["dictate", "smallest"], ["dictate", "scarcest"], ["dictate", "random"], ["dictate", "smallest, 4+"],
  ["freeze"],
]) {
  const phases = { early: [], middle: [], late: [] }, mine = [], win = [];
  for (let s = 0; s < games; s++) {
    // Abilities off, so only the one attack differs.
    const [g, rnd] = start(seed0 * 2e6 + s, { count: 0 });
    const when = 4 + Math.floor(rnd() * 52);
    while (!g.done && g.turn < when) power.place(g, choose(g, rnd, 0).cells);
    if (g.done) continue;
    const by = g.active;
    g.items[by - 1] = [{ kind, ready: true }];
    const how = attackWith(g, 0, rnd, style || "smallest");
    if (!how) continue;
    const runs = [];
    for (let r = 0; r < 3; r++)
      runs.push([true, false].map((on) => {
        const h = copy(g), local = random(s * 31 + r);
        power.seed(local);
        if (on) power.activate(h, 0, how); else h.items[by - 1] = [];
        while (!h.done) power.place(h, choose(h, local, 0).cells);
        const share = (c) => {
          const { winners } = power.standings(h);
          return winners.some((w) => w.player === c - 1) ? 1 / winners.length : 0;
        };
        return [power.squaresLeft(h, how.target), power.squaresLeft(h, by), share(how.target)];
      }));
    const d = (k) => mean(runs.map(([a, b]) => a[k] - b[k]));
    phases[when < 20 ? "early" : when < 38 ? "middle" : "late"].push(d(0));
    mine.push(d(1)); win.push(100 * d(2));
  }
  const all = Object.values(phases).flat();
  console.log((kind + (style ? " (" + style + ")" : "")).padEnd(24) + "all " + show(all) +
    "   early " + show(phases.early) + "   middle " + show(phases.middle) + "   late " + show(phases.late) +
    "   attacker " + show(mine) + "   victim win chance " + show(win) + " points");
}
}

if (only.includes("chase")) {
console.log("\nDoes chasing power-ups pay? One player (Blue to Green in turn) values pickups differently");
for (const lure of [0, 7, 20]) {
  const wins = [], left = [];
  for (let s = 0; s < games; s++) {
    const [g, rnd] = start(seed0 * 3e6 + s, {});
    const me = 1 + (s % 4);
    while (!g.done) {
      const owner = g.active - 1;
      for (let i = 0; i < g.items[owner].length; i++) {
        const how = attackWith(g, i, rnd, "smallest");
        if (how) { power.activate(g, i, how); break; }
      }
      power.place(g, choose(g, rnd, g.active === me ? lure : 7).cells);
    }
    const { rows, winners } = power.standings(g);
    wins.push(winners.some((w) => w.player === me - 1) ? 100 / winners.length : 0);
    left.push(rows[me - 1].left - mean(rows.filter((r) => r.player !== me - 1).map((r) => r.left)));
  }
  console.log(("pickup weight " + lure).padEnd(20) + "wins " + show(wins) + "%   squares vs others " + show(left));
}
}

if (only.includes("seats")) {
console.log("\nSeat balance (win share by starting colour)");
for (const count of [0, 6]) {
  const wins = [0, 0, 0, 0];
  for (let s = 0; s < games * 2; s++) {
    const [g, rnd] = start(seed0 * 4e6 + s, { count });
    const { winners } = power.standings(finish(g, rnd));
    winners.forEach((w) => (wins[w.player] += 1 / winners.length));
  }
  console.log((count + " power-ups").padEnd(20) + wins.map((w, i) => names[i + 1] + " " + ((100 * w) / games / 2).toFixed(0) + "%").join("   "));
}
}
