const range = (n) => Array.from({ length: n }, (_, i) => i);
const corners = [0, 19, 399, 380],
  names = ["Empty", "Blue", "Yellow", "Red", "Green"];
const adj = (i, ds) =>
  ds
    .map((d) => i + d)
    .filter((j) => j >= 0 && j < 400 && Math.abs((i % 20) - (j % 20)) <= 1);
const edges = range(400).map((i) => adj(i, [-20, -1, 1, 20]));
const diag = range(400).map((i) => adj(i, [-21, -19, 19, 21]));
const xy = (i) => [i % 20, Math.floor(i / 20)];
const label = (i) => "ABCDEFGHIJKLMNOPQRST"[i % 20] + (1 + Math.floor(i / 20));
function normal(p) {
  const x = Math.min(...p.map((a) => a[0])),
    y = Math.min(...p.map((a) => a[1]));
  return p.map(([a, b]) => a - x + 20 * (b - y)).sort((a, b) => a - b);
}
const shapes = {
  1: "x",
  2: "xx",
  I3: "xxx",
  V3: "xx/x",
  O4: "xx/xx",
  T4: "xxx/.x",
  L4: "xxx/x",
  I4: "xxxx",
  Z4: "xx/.xx",
  F: ".xx/xx/.x",
  I: "xxxxx",
  L: "xxxx/x",
  P: "xxx/xx",
  N: "xx/.xxx",
  T: "xxx/.x/.x",
  U: "x.x/xxx",
  V: "xxx/x/x",
  W: "xx/.xx/..x",
  X: ".x/xxx/.x",
  Y: "xxxx/..x",
  Z: "xx/.x/.xx",
};
const ids = {},
  placements = [];
for (const [id, s] of Object.entries(shapes)) {
  let p = s
    .split("/")
    .flatMap((r, y) => [...r].flatMap((c, x) => (c == "x" ? [[x, y]] : [])));
  for (let t = 0; t < 8; t++) {
    const form = normal(p);
    p = p.map(([x, y]) => (t == 3 ? [x, -y] : [-y, x]));
    if (ids[form]) continue;
    ids[form] = id;
    const w = Math.max(...form.map((i) => i % 20)) + 1;
    for (let i = 0; i + form.at(-1) < 400; i++)
      if ((i % 20) + w <= 20)
        placements.push({ id, cells: form.map((j) => j + i), form });
  }
}
function inventory(b, c) {
  const left = new Set(b.flatMap((v, i) => (v == c ? [i] : []))),
    used = new Set(),
    bad = [];
  const home = corners.filter((i) => left.has(i)),
    connected = new Set(home);
  for (const i of connected)
    for (const j of [...edges[i], ...diag[i]])
      if (left.has(j)) connected.add(j);
  if (home.length > 1) bad.push(...home);
  while (left.size) {
    const group = new Set([left.values().next().value]);
    for (const i of group) {
      left.delete(i);
      for (const j of edges[i]) if (left.has(j)) group.add(j);
    }
    const id = group.size <= 5 && ids[normal([...group].map(xy))];
    if (!id || used.has(id) || !connected.has([...group][0]))
      bad.push(...group);
    used.add(id);
  }
  return { used, bad };
}
function gates(b, c) {
  return b.flatMap((v, i) =>
    !v && !edges[i].some((j) => b[j] == c) && diag[i].some((j) => b[j] == c)
      ? [i]
      : [],
  );
}
function legal(b, c, used, home) {
  const starts = new Set(used.size ? gates(b, c) : [home]);
  const blocked = b.map((v, i) => v || edges[i].some((j) => b[j] == c));
  return placements.filter(
    (m) =>
      !used.has(m.id) &&
      m.cells.some((i) => starts.has(i)) &&
      !m.cells.some((i) => blocked[i]),
  );
}
function solve(b, c, home, players = 4, shared = 4, owner = 1) {
  const inv = names.map((_, k) => (k ? inventory(b, k) : null));
  const bad = inv.slice(1).flatMap((v) => v.bad);
  const { used } = inv[c];
  if (bad.length) return { bad, moves: [], used };
  // In three-player games, the shared colour has no score of its own.
  const neutral = players === 3 ? shared : 0;
  const ally = players === 2 ? ((c + 1) % 4) + 1 : c === neutral ? owner : 0;
  const protect = new Set(ally ? gates(b, ally) : []);
  const enemy = new Set(
    [1, 2, 3, 4]
      .filter((k) => k != c && k != ally && k != neutral)
      .flatMap((k) => gates(b, k)),
  );
  const before = gates(b, c).length;
  const moves = legal(b, c, used, home)
    .map((m) => {
      const next = b.slice();
      m.cells.forEach((i) => (next[i] = c));
      const gain = gates(next, c).length - before;
      const block = m.cells.filter((i) => enemy.has(i)).length;
      const reach = Math.min(
        ...m.cells.map((i) =>
          Math.hypot((i % 20) - 9.5, Math.floor(i / 20) - 9.5),
        ),
      );
      const score =
        m.cells.length * (c === neutral ? 0.25 : 6) -
        7 * m.cells.filter((i) => protect.has(i)).length +
        gain * (c === neutral ? 0 : 1.65) +
        block * (c === neutral ? 9 : 4) -
        reach * (used.size < 6 ? 1.8 : 0.3);
      return { ...m, gain, block, score, next };
    })
    .sort((a, b) => b.score - a.score);
  // Re-rank the shortlist by actual follow-up mobility before opposition replies.
  for (const m of moves.slice(0, 24)) {
    m.follow = legal(m.next, c, new Set([...used, m.id]), home).length;
    if (c !== neutral) m.score += Math.log(1 + m.follow) * 2;
  }
  return { moves: moves.sort((a, b) => b.score - a.score), bad, used };
}
