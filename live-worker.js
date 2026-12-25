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
    boardProbe,
    piecesProbe,
    pieceSize,
    target,
  },
}) => {
  const pixels = new Uint8ClampedArray(buffer);
  if (looseMode) {
    // A complete grid takes priority over pieces that happen to be beside it.
    if (boardProbe) {
      const probe = new Uint8ClampedArray(boardProbe);
      const q = locate(probe, 400, prior) || paleBoard(probe, 400);
      if (q) {
        const b = sampleGrid(probe, 400, q);
        if ([1, 2, 3, 4].every((c) => !inventory(b, c).bad.length)) {
          prior = q;
          postMessage({
            config,
            state: "gridCandidate",
            signature: b.join(""),
          });
          return;
        }
      }
    }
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
    let evidence = false;
    if (piecesProbe) {
      const scan = scanLoose(
        new Uint8ClampedArray(piecesProbe),
        pieceSize,
        colour,
        target,
      );
      evidence =
        !!scan.found ||
        (scan.seen >= 4 &&
          scan.seen <= 89 &&
          scan.groups.some((g) => g.id && g.cells.length >= 2));
    }
    postMessage({ config, state: "search", evidence });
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
      move: m && {
        cells: m.cells,
        id: m.id,
        form: m.form,
        block: m.block,
        gain: m.gain,
      },
      left: [1, 2, 3, 4].map((c) => 89 - b.filter((v) => v === c).length),
    };
    cached = key;
  }
  postMessage({ config, points, ...analysis });
};
