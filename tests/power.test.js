// node --test tests/*.test.js
const test = require("node:test"),
  assert = require("node:assert");
const { power, corners, gates, inventory, legal, random } = require("./load.js");

function playOut(g, rnd, each = () => {}) {
  while (!g.done) {
    each(g);
    const list = power.moves(g);
    assert(list.length, "the active colour always has a legal move");
    assert(power.place(g, list[Math.floor(rnd() * list.length)].cells));
  }
}
function give(g, c, ...kinds) {
  g.items[power.ownerOf(g, c)] = kinds.map((kind) => ({ kind, ready: true }));
}
function opened(players = 4, seed = 3, turns = 8) {
  const rnd = random(seed);
  power.seed(rnd);
  const g = power.create({ players });
  g.ups = [];
  for (let i = 0; i < turns; i++) {
    const big = power.moves(g).filter((m) => m.cells.length === 5);
    power.place(g, big[Math.floor(rnd() * big.length)].cells);
  }
  return g;
}

test("opening layout is six squares, balanced between corners", () => {
  for (let s = 0; s < 300; s++) {
    power.seed(random(s));
    const { ups } = power.create();
    assert.equal(new Set(ups.map((u) => u.cell)).size, 6);
    const near = corners.map((k) =>
      ups
        .map((u) => Math.max(Math.abs((u.cell % 20) - (k % 20)), Math.abs(((u.cell / 20) | 0) - ((k / 20) | 0))))
        .sort((a, b) => a - b)[0],
    );
    assert.equal(new Set(near).size, 1);
  }
});
test("move generation agrees with the existing solver", () => {
  const g = opened();
  for (const c of [1, 2, 3, 4]) {
    const old = legal(g.board, c, inventory(g.board, c).used, 0);
    assert.deepEqual(
      power.baseMoves(g, c).map((m) => String(m.cells)).sort(),
      old.map((m) => String(m.cells)).sort(),
    );
  }
});
test("covering collects, waits a turn, and respawns after one round", () => {
  const g = opened();
  const m = power.moves(g)[0];
  g.ups = [{ cell: m.cells[0], kind: "dictate" }];
  power.place(g, m.cells);
  assert.deepEqual(g.items[0], [{ kind: "dictate", ready: false }]);
  assert.equal(g.ups.length, 0);
  for (let i = 0; i < 4; i++) {
    assert.equal(g.ups.length, 0, "not before a full round");
    power.place(g, power.moves(g).find((m) => m.cells.length === 5).cells);
  }
  assert.equal(g.ups.length, 1);
});
test("a third ability is lost, not stored", () => {
  const g = opened();
  give(g, 1, "shield", "steal");
  const m = power.moves(g)[0];
  g.ups = [{ cell: m.cells[0], kind: "dictate" }];
  power.place(g, m.cells);
  assert.equal(g.items[0].length, 2);
  assert(g.log.some((e) => e.type === "lost"));
});
test("dictate forces the piece for one turn only", () => {
  const g = opened();
  give(g, 1, "dictate", "dictate");
  const [option] = power.optionsFor(g, "dictate", 3);
  assert(!power.activate(g, 0, { target: 3, piece: option.piece }).error);
  assert.match(power.activate(g, 0, { target: 2, piece: "1" }).error, /One ability/);
  power.place(g, power.moves(g)[0].cells);
  power.place(g, power.moves(g)[0].cells);
  assert.equal(g.active, 3);
  if (g.effects[3]?.dictate)
    assert(power.moves(g).every((m) => m.id === option.piece));
  power.place(g, power.moves(g)[0].cells);
  assert(!g.effects[3]);
});
test("dictate only offers pieces the victim can place", () => {
  const g = opened();
  for (const { piece, n } of power.optionsFor(g, "dictate", 2)) {
    assert(n > 0);
    assert(!inventory(g.board, 2).used.has(piece));
    assert(power.moves(g, 2).find((m) => m.id === piece).cells.length >= 4);
  }
  // With only small pieces playable, there is nothing to dictate.
  const small = power.moves(g, 2).find((m) => m.cells.length < 4).id;
  g.effects[2] = { dictate: { piece: small } };
  assert.equal(power.moves(g, 2).every((m) => m.cells.length < 4), true);
  assert.deepEqual(power.optionsFor(g, "dictate", 2), []);
});
test("freeze removes a corner and always leaves a move", () => {
  const g = opened();
  give(g, 1, "freeze");
  const [o] = power.optionsFor(g, "freeze", 2);
  assert(gates(g.board, 2).includes(o.cell));
  power.activate(g, 0, { target: 2, cell: o.cell });
  const left = power.moves(g, 2);
  assert.equal(left.length, o.left);
  assert(left.every((m) => !m.cells.includes(o.cell)));
});
test("an effect lapses if it would now cost the turn", () => {
  const g = opened();
  g.effects[2] = { dictate: { by: 1, piece: [...inventory(g.board, 2).used][0] } };
  power.place(g, power.moves(g)[0].cells);
  assert.equal(g.active, 2);
  assert(!g.effects[2].dictate);
  assert(power.moves(g).length);
});
test("shield blocks one attack, including steal", () => {
  const g = opened();
  give(g, 1, "steal");
  give(g, 2, "dictate", "shield");
  const e = power.activate(g, 0, { target: 2, steal: 0 });
  assert.equal(e.type, "blocked");
  assert.deepEqual(g.items[1].map((i) => i.kind), ["dictate"]);
  assert.equal(g.items[0].length, 0);
});
test("steal moves the item and it waits a turn", () => {
  const g = opened();
  give(g, 1, "steal");
  give(g, 4, "reverse");
  power.activate(g, 0, { target: 4, steal: 0 });
  assert.deepEqual(g.items[0], [{ kind: "reverse", ready: false }]);
  assert.equal(g.items[3].length, 0);
});
test("reverse changes who plays next", () => {
  const g = opened();
  give(g, 1, "reverse");
  power.activate(g, 0);
  power.place(g, power.moves(g)[0].cells);
  assert.equal(g.active, 4);
  power.place(g, power.moves(g)[0].cells);
  assert.equal(g.active, 3);
});
test("nobody can target their own colours or the shared colour", () => {
  const two = opened(2);
  assert.deepEqual(power.rivals(two), [2, 4]);
  const three = opened(3);
  assert.deepEqual(power.rivals(three), [2, 3]);
});
test("camera readings work from any side of the table", () => {
  const g = opened();
  const m = power.moves(g).find((m) => m.cells.length === 5);
  for (const n of [0, 1, 2, 3]) {
    const scan = Array(400).fill(0);
    g.board.forEach((v, i) => (scan[power.toView(i, n)] = v));
    assert.deepEqual([power.read(g, scan).state, power.read(g, scan).turns], ["same", n]);
    m.cells.forEach((i) => (scan[power.toView(i, n)] = 1));
    const r = power.read(g, scan);
    assert.equal(r.state, "moves");
    assert.deepEqual(r.moves, [m.cells]);
  }
});
test("camera readings catch up on several turns and reject bad ones", () => {
  const g = opened();
  const copy = JSON.parse(JSON.stringify(g));
  for (let i = 0; i < 3; i++) power.place(copy, power.moves(copy).at(-1).cells);
  assert.equal(power.read(g, copy.board).moves.length, 3);

  const wrong = g.board.slice();
  power.moves(g, 3)[0].cells.forEach((i) => (wrong[i] = 3));
  assert.match(power.read(g, wrong).text, /Red has moved, but it is Blue's turn/);

  const gone = g.board.slice();
  gone[gone.indexOf(1)] = 0;
  assert.equal(power.read(g, gone).state, "differs");

  g.effects[1] = { dictate: { by: 2, piece: power.moves(g)[0].id } };
  const other = power.baseMoves(g, 1).find((m) => m.id !== g.effects[1].dictate.piece);
  const scan = g.board.slice();
  other.cells.forEach((i) => (scan[i] = 1));
  assert.match(power.read(g, scan).text, /must play the/);
});
test("400 random games with random abilities stay valid", () => {
  for (let s = 0; s < 400; s++) {
    const rnd = random(s);
    power.seed(rnd);
    const g = power.create({ players: 2 + (s % 3), count: 4 + (s % 5) });
    playOut(g, rnd, () => {
      const p = power.ownerOf(g, g.active);
      assert(g.ups.every((u) => !g.board[u.cell]));
      assert(g.items.every((l) => l.length <= 2));
      if (p === null) return;
      g.items[p].forEach((item, i) => {
        if (power.whyNot(g, i)) return;
        const all = power.rivals(g).flatMap((target) =>
          power.kinds[item.kind].attack
            ? power.optionsFor(g, item.kind, target).map((o) => ({
                target, piece: o.piece, cell: o.cell, steal: o.index,
              }))
            : [{}],
        );
        assert(!power.activate(g, i, all[Math.floor(rnd() * all.length)]).error);
      });
    });
    for (const c of [1, 2, 3, 4]) {
      assert(!inventory(g.board, c).bad.length);
      assert.equal(power.baseMoves(g, c).length, 0);
    }
  }
});
