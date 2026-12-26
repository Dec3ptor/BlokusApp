// The tracker against a drawn board, so no photos need to live in the repo.
const test = require("node:test"),
  assert = require("node:assert"),
  fs = require("fs"),
  path = require("path"),
  vm = require("vm");
const { power, random } = require("./load.js");
const code = ["vision.js", "tracker.js"].map((f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8")).join("\n");
const { createTracker, boardMath } = vm.runInThisContext("(() => {" + code + "\nreturn { createTracker, boardMath };})()");
const W = 360, H = 480, INK = [[236, 236, 232], [70, 70, 185], [238, 204, 30], [170, 14, 40], [22, 158, 76]];

function view(turn, x, y, size, tilt) {
  const c = Math.cos(turn), s = Math.sin(turn), q = [[0, 0], [20, 0], [20, 20], [0, 20]].map(([a, b]) => {
    const u = (a - 10) * c - (b - 10) * s, v = (a - 10) * s + (b - 10) * c, z = 1 - (v * tilt) / 20;
    return [a, b, W / 2 + x + (u * size) / z, H / 2 + y + (v * size) / z, 1];
  });
  return boardMath.fit(q);
}
function picture(board, P) {
  const back = boardMath.fit([[0, 0], [20, 0], [20, 20], [0, 20]].map(([a, b]) => [...boardMath.at(P, a, b), a, b, 1]));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let v = 0; v < H; v++)
    for (let u = 0; u < W; u++) {
      const [x, y] = boardMath.at(back, u, v);
      let c = [96, 58, 38];
      if (x > -0.35 && y > -0.35 && x < 20.35 && y < 20.35) c = INK[0];
      if (x > 0 && y > 0 && x < 20 && y < 20) {
        c = INK[board[(y | 0) * 20 + (x | 0)]];
        const near = Math.min(x % 1, 1 - (x % 1), y % 1, 1 - (y % 1));
        if (near < 0.07) c = c.map((k) => k * 0.84);
      }
      out.set([...c, 255], 4 * (v * W + u));
    }
  return out;
}
function played(turns) {
  power.seed(random(11));
  const g = power.create();
  for (let i = 0; i < turns; i++) {
    const l = power.moves(g).filter((m) => m.cells.length === 5);
    power.place(g, l[(i * 37) % l.length].cells);
  }
  return g;
}
const miss = (A, B) => Math.max(...[[0, 0], [20, 0], [20, 20], [0, 20], [10, 10]].map(([x, y]) => {
  const [a, b] = boardMath.at(A, x, y), [c, d] = boardMath.at(B, x, y);
  return Math.hypot(a - c, b - d);
}));

for (const turns of [0, 1, 16])
  test("follows a moving, partly hidden board after " + turns + " turns", () => {
    const g = played(turns), t = createTracker();
    for (let i = 0; i < 45; i++) {
      const P = view(0.3 * Math.sin(i / 14), 95 * Math.sin(i / 12), 60 * Math.sin(i / 17), 14 + 2 * Math.sin(i / 9), 0.25);
      const r = t.step(picture(g.board, P), W, H, g.board);
      assert.equal(r.state, "good", "frame " + i);
      assert(miss(r.H, P) < 9, "frame " + i + " is " + miss(r.H, P).toFixed(1) + " px out");
      assert.deepEqual(r.cells, g.board);
    }
  });
test("reads a new piece within a few frames", () => {
  const g = played(12), t = createTracker(), P = view(0.1, 5, 0, 14, 0.2);
  t.step(picture(g.board, P), W, H, g.board);
  const next = g.board.slice();
  power.moves(g)[0].cells.forEach((i) => (next[i] = g.active));
  let r;
  for (let i = 0; i < 6; i++) r = t.step(picture(next, view(0.1 + i / 90, 5 + i, 0, 14, 0.2)), W, H, g.board);
  assert.deepEqual(r.cells, next);
});
