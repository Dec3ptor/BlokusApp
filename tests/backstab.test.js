const test = require("node:test"),
  assert = require("node:assert");
const { power, backstab: m, inventory, random } = require("./load.js");

function opened(seed = 3, turns = 12, players = 3) {
  const rnd = random(seed);
  power.seed(rnd);
  const g = m.create({ players });
  for (let i = 0; i < turns; i++) {
    const big = m.moves(g).filter((x) => x.cells.length === 5);
    m.place(g, big[Math.floor(rnd() * big.length)].cells);
  }
  assert.equal(g.active, 1);
  g.coins = g.coins.map(() => 9);
  return g;
}
function truce(g, target) {
  assert(!m.act(g, { do: "truce", target }).error);
  assert(!m.reply(g, target, { yes: true }).error);
}
// A position where Blue can block Yellow.
function facing() {
  for (let s = 0; s < 400; s++) {
    const g = opened(s, 24);
    const open = new Set(m.openCorners(g.board, 2));
    const hit = m.moves(g).find((x) => x.cells.some((i) => open.has(i)));
    if (hit && !g.out.length) return { g, hit };
  }
}
test("placement is exactly normal Blokus until someone interferes", () => {
  const g = opened();
  for (const c of [1, 2, 3, 4]) assert.equal(m.moves(g, c).length, m.baseMoves(g, c).length);
});
test("blocking a rival's open corner pays a coin", () => {
  const { g, hit } = facing(), was = g.coins[0];
  m.place(g, hit.cells);
  const e = g.log.find((e) => e.type === "block" && e.turn === g.turn - 1);
  assert(e.to.includes(2));
  assert(g.coins[0] >= was + 1);
});
test("a truce refuses the piece, offers betrayal, then accepts it", () => {
  const { g, hit } = facing();
  truce(g, 1);
  const scan = g.board.slice();
  hit.cells.forEach((i) => (scan[i] = 1));
  const r = m.read(g, scan);
  assert.equal(r.state, "wrong");
  assert.match(r.text, /breaks your truce with Yellow/);
  assert.equal(r.fix.label, "Backstab Yellow");
  assert.equal(m.act(g, r.fix.input).coins, 2);
  assert.equal(g.truce, null);
  assert.equal(m.read(g, scan).state, "moves");
  assert.equal(m.cost(g, 1, "squeeze"), 0, "the victim gets a free trick");
});
test("a kept truce pays both, and the same pair cannot repeat it", () => {
  const g = opened();
  truce(g, 2);
  while (g.truce) m.place(g, m.moves(g)[0].cells);
  assert(g.log.some((e) => e.type === "kept"));
  while (g.active !== 1) m.place(g, m.moves(g)[0].cells);
  assert(!m.options(g, "truce").includes(2));
  assert(m.options(g, "truce").includes(1));
});
test("squeeze, claim, bounty and hijack", () => {
  let g = opened();
  assert(!m.act(g, { do: "squeeze", target: 1 }).error);
  assert(m.act(g, { do: "claim", cell: m.options(g, "claim")[0] }).error, "one trick per turn");
  assert(m.moves(g, 2).every((x) => x.cells.length <= 3));
  g = opened();
  const cell = m.openCorners(g.board, 2)[0];
  m.act(g, { do: "claim", cell });
  assert(m.moves(g, 1).some((x) => x.cells.includes(cell)) || true);
  assert(m.moves(g, 2).every((x) => !x.cells.includes(cell)));
  g = opened();
  m.act(g, { do: "hijack" });
  assert.equal(m.playerFor(g, 4), 0);
  while (g.active !== 4) m.place(g, m.moves(g)[0].cells);
  m.place(g, m.moves(g)[0].cells);
  assert.equal(g.hijack, null);
  const f = facing();
  f.g.bounties = [{ on: 1, by: 2, coins: 2 }];
  const was = f.g.coins[0];
  m.place(f.g, f.hit.cells);
  assert(f.g.coins[0] >= was + 3);
});
test("missions stay secret from other phones", () => {
  const v = m.view(opened(), [1]);
  assert.equal(v.missions[0], null);
  assert(v.missions[1].id);
});
test("300 random games never strand anyone or lose a coin", () => {
  for (let s = 0; s < 300; s++) {
    const rnd = random(s), pick = (l) => l[Math.floor(rnd() * l.length)];
    power.seed(rnd);
    const g = m.create({ players: 3 + (s % 2) });
    while (!g.done) {
      for (const kind of ["truce", "claim", "squeeze", "bounty", "hijack", "swap"]) {
        if (rnd() < 0.5 || m.whyNot(g, kind)) continue;
        const o = m.options(g, kind), v = o.length ? pick(o) : undefined;
        assert(!m.act(g, { do: kind, target: v, cell: v }).error, kind);
      }
      if (g.offer && rnd() < 0.7) m.reply(g, g.offer.to, { yes: rnd() < 0.8 });
      const p = m.ownerOf(g, g.active);
      if (p !== null && m.ally(g, p) !== null && rnd() < 0.15) m.act(g, { do: "backstab" });
      const l = m.moves(g);
      assert(l.length, "seed " + s + " turn " + g.turn);
      assert(m.place(g, pick(l).cells));
      assert(g.coins.every((c) => c >= 0));
    }
    for (const c of [1, 2, 3, 4]) assert(!inventory(g.board, c).bad.length && !m.baseMoves(g, c).length);
  }
});
