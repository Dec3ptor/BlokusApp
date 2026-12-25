// Only one frame is in flight. Return geometry before doing a new move search.
importScripts("vision.js?v=12", "engine.js", "pieces.js?v=12");
let prior = null,
  last = "",
  cached = "",
  analysis;
onmessage = ({
  data: {
    buffer,
    n,
    colour,
    home,
    players,
    shared,
    owner,
    config,
    looseMode,
    target,
  },
}) => {
  const pixels = new Uint8ClampedArray(buffer);
  if (looseMode) {
    prior = null;
    last = "";
    const { seen, found } = scanLoose(pixels, n, colour, target);
    postMessage({ config, state: "pieces", seen, found });
    return;
  }
  const q = locate(pixels, n, prior) || paleBoard(pixels, n);
  prior = q;
  if (!q) {
    last = "";
    postMessage({ config, state: "search" });
    return;
  }
  const b = sampleGrid(pixels, n, q);
  const key = b.join("") + "/" + config;
  const points = q.map((p) => p.map((v) => (v * 1100) / n));
  if (key !== last) {
    last = key;
    postMessage({ config, points, state: "verify" });
    return;
  }
  if (key !== cached) {
    postMessage({ config, points, state: "solving", busy: true });
    const start = b[home] ? (corners.find((i) => !b[i]) ?? home) : home;
    const r = solve(b, colour, start, players, shared, owner);
    const m = r.moves[0];
    analysis = {
      state: r.bad.length ? "invalid" : "ready",
      board: b,
      bad: r.bad,
      count: r.moves.length,
      remaining: 21 - r.used.size,
      open: gates(b, colour).length,
      start,
      first: !b.includes(colour),
      move: m && { cells: m.cells, id: m.id, block: m.block, gain: m.gain },
      left: [1, 2, 3, 4].map((c) => 89 - b.filter((v) => v === c).length),
    };
    cached = key;
  }
  postMessage({ config, points, ...analysis });
};
