// A new mode only supplies its own rules. Everything else must keep working.
const test = require("node:test"),
  assert = require("node:assert");
const { power, defineMode, modes, random } = require("./load.js");

const tiny = defineMode({
  id: "test-only",
  name: "Test",
  setup: (g) => (g.secret = [1, 2, 3, 4]),
  allows: (g, c, m) => g.turn < 4 || m.cells.length !== 5,
  why: (g, c, id, cells) => cells.length === 5 && "No five-square pieces.",
  hide: (g, mine) => (g.secret = g.secret.map((v, p) => (mine.includes(p) ? v : null))),
});
test("a mode with only a few hooks can be read, played and hidden", () => {
  assert.equal(modes["test-only"], tiny);
  const g = tiny.create({ players: 4 });
  for (let i = 0; i < 4; i++)
    tiny.place(g, tiny.moves(g).find((m) => m.cells.length === 5).cells);
  assert(tiny.moves(g).every((m) => m.cells.length < 5));
  const bad = tiny.baseMoves(g, 1).find((m) => m.cells.length === 5);
  const scan = g.board.slice();
  bad.cells.forEach((i) => (scan[i] = 1));
  assert.equal(tiny.read(g, scan).text, "No five-square pieces.");
  assert.deepEqual(tiny.view(g, [2]).secret, [null, null, 3, null]);
  assert.deepEqual(g.secret, [1, 2, 3, 4]);
  assert(tiny.act(g, {}).error);
});
test("a private view hides rivals' abilities but still reads the board", () => {
  power.seed(random(5));
  const g = power.create({ players: 4 });
  for (let i = 0; i < 4; i++) power.place(g, power.moves(g).at(-1).cells);
  g.items[1] = [{ kind: "shield", ready: true }];
  power.note(g, { type: "collect", by: 2, kind: "shield" });
  const v = power.view(g, [0]);
  assert.equal(v.items[1][0].kind, null);
  assert(!JSON.stringify([v.items, v.log]).includes("shield"));
  const scan = g.board.slice();
  power.moves(g)[0].cells.forEach((i) => (scan[i] = 1));
  assert.equal(power.read(v, scan).state, "moves");
});
