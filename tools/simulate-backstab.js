// Balance simulator for Backstab. Uses the same rules as the page.
//   node tools/simulate-backstab.js [games] [seed]
const { power, backstab: m, gates, names, random } = require("../tests/load.js");
const games = +process.argv[2] || 200, seed0 = +process.argv[3] || 1;
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const margin = (a) => { const k = mean(a); return 1.96 * Math.sqrt(mean(a.map((v) => (v - k) ** 2)) / (a.length || 1)); };
const show = (a) => mean(a).toFixed(2) + " ± " + margin(a).toFixed(2);

// A competent casual player. `spite` is how much blocking someone is worth.
function choose(g, rnd, spite, list = m.moves(g)) {
  const c = g.active, me = m.playerFor(g, c), early = g.board.filter((v) => v === c).length < 30;
  const enemy = new Set([1, 2, 3, 4].filter((k) => k !== c && k !== me + 1).flatMap((k) => gates(g.board, k)));
  const top = list.map((o) => {
    let reach = 99, bonus = 0;
    for (const i of o.cells) {
      reach = Math.min(reach, Math.hypot((i % 20) - 9.5, ((i / 20) | 0) - 9.5));
      if (enemy.has(i)) bonus += spite;
    }
    return { o, s: o.cells.length * 6 + bonus - reach * (early ? 1.8 : 0.3) + rnd() * 3 };
  }).sort((a, b) => b.s - a.s).slice(0, 14);
  for (const t of top) {
    const b = g.board.slice();
    t.o.cells.forEach((i) => (b[i] = c));
    t.s += gates(b, c).length * 1.65;
  }
  return top.sort((a, b) => b.s - a.s)[0].o;
}
const leader = (g, list) => [...list].sort((a, b) => m.squaresLeft(g, a + 1) - m.squaresLeft(g, b + 1))[0];
function politics(g, rnd, faith) {
  const p = m.ownerOf(g, g.active);
  if (p === null) return;
  if (!m.whyNot(g, "truce") && rnd() < 0.25) {
    const target = m.options(g, "truce")[0];
    m.act(g, { do: "truce", target });
    m.reply(g, target, { yes: rnd() < 0.6 });
  }
  if (m.ally(g, p) !== null && rnd() > faith[p]) m.act(g, { do: "backstab" });
  if (rnd() < 0.7)
    for (const kind of ["squeeze", "hijack", "bounty", "claim"].sort(() => rnd() - 0.5)) {
      if (m.whyNot(g, kind)) continue;
      const o = m.options(g, kind);
      const e = m.act(g, kind === "claim" ? { do: kind, cell: o[Math.floor(rnd() * o.length)] } : { do: kind, target: kind === "hijack" ? undefined : leader(g, o) });
      if (!e.error) break;
    }
}
function play(g, rnd, { faith = [0.9, 0.9, 0.9], quiet, stop = Infinity } = {}) {
  while (!g.done && g.turn < stop) {
    if (!quiet) politics(g, rnd, faith);
    m.place(g, choose(g, rnd, 5).cells);
  }
  return g;
}
const start = (s) => { const rnd = random(s); power.seed(rnd); return [m.create({ players: 3 }), rnd]; };

console.log(games + " three-player games\n");
const count = {}, perPlayer = [], left = [], lastCoin = [], wins = [0, 0, 0], rounds = [], done = {};
for (let s = 0; s < games; s++) {
  const [g, rnd] = start(seed0 * 1e6 + s), push = g.log.push.bind(g.log);
  let made = 0;
  g.log.push = (e) => {
    const k = e.type === "trick" ? e.kind : e.type;
    count[k] = (count[k] || 0) + 1;
    if (e.type === "block") made += e.coins;
    if (e.type === "mission") { made += 3; const t = e.text.replace(/Blue|Yellow|Red/g, "X"); done[t] = (done[t] || 0) + 1; }
    return push(e);
  };
  play(g, rnd);
  perPlayer.push(made / 3); lastCoin.push(mean(g.coins)); rounds.push(g.turn / 4);
  const { rows, winners } = m.standings(g);
  winners.forEach((w) => (wins[w.player] += 100 / winners.length / games));
  left.push(mean(rows.map((r) => r.left)));
}
console.log("Per game:", Object.entries(count).map(([k, n]) => k + " " + (n / games).toFixed(1)).join(", "));
console.log("Coins earned per player", show(perPlayer), "  unspent", show(lastCoin), "  rounds", show(rounds), "  squares left", show(left));
console.log("Missions finished per game:", Object.entries(done).map(([k, n]) => k + " " + (n / games).toFixed(2)).join(" | "));
console.log("Wins by seat:", wins.map((w, i) => names[i + 1] + " " + w.toFixed(0) + "%").join(", "));

console.log("\nCost of one trick: squares the victim has left at the end, with minus without");
for (const kind of ["squeeze", "claim", "hijack"]) {
  const cost = [], gain = [], win = [];
  for (let s = 0; s < games; s++) {
    const [g, rnd] = start(seed0 * 2e6 + s);
    play(g, rnd, { quiet: true, stop: 6 + Math.floor(rnd() * 40) });
    while (!g.done && m.ownerOf(g, g.active) === null) m.place(g, choose(g, rnd, 5).cells);
    if (g.done) continue;
    const me = g.active - 1;
    g.coins[me] = 9;
    if (m.whyNot(g, kind)) continue;
    const o = m.options(g, kind), rivals = [0, 1, 2].filter((q) => q !== me && !g.out.includes(q + 1));
    if (!rivals.length) continue;
    let target = kind === "squeeze" ? leader(g, o) : leader(g, rivals), cell;
    if (kind === "claim") {
      const open = m.openCorners(g.board, target + 1).filter((i) => o.includes(i));
      if (!open.length) continue;
      const l = m.moves(g, target + 1);
      cell = open.sort((a, b) => l.filter((x) => x.cells.includes(b)).length - l.filter((x) => x.cells.includes(a)).length)[0];
    }
    const d = [], mine = [], w = [];
    for (let r = 0; r < 4; r++) {
      const [a, b] = [true, false].map((on) => {
        const h = m.copy(g), local = random(s * 31 + r);
        power.seed(local);
        if (on) m.act(h, { do: kind, target, cell });
        play(h, local, { quiet: true });
        const { winners } = m.standings(h);
        return [m.squaresLeft(h, target + 1), m.squaresLeft(h, me + 1), winners.some((x) => x.player === target) ? 100 / winners.length : 0];
      });
      d.push(a[0] - b[0]); mine.push(a[1] - b[1]); w.push(a[2] - b[2]);
    }
    cost.push(mean(d)); gain.push(mean(mine)); win.push(mean(w));
  }
  console.log(kind.padEnd(9), "victim", show(cost), "  attacker", show(gain), "  victim win chance", show(win), "points");
}

console.log("\nDoes betrayal pay? One player breaks truces at different rates per turn, the others rarely");
for (const f of [1, 0.6, 0]) {
  const w = [], coins = [];
  for (let s = 0; s < games; s++) {
    const [g, rnd] = start(seed0 * 3e6 + s), me = s % 3, faith = [0.93, 0.93, 0.93];
    faith[me] = f;
    play(g, rnd, { faith });
    const { winners } = m.standings(g);
    w.push(winners.some((x) => x.player === me) ? 100 / winners.length : 0); coins.push(g.coins[me]);
  }
  console.log(("keeps faith " + f).padEnd(18), "wins", show(w) + "%");
}
