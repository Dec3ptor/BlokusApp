// Only one frame is in flight. Return geometry before doing a new move search.
importScripts("vision.js?v=12", "engine.js", "pieces.js?v=12");
let prior = null,
  last = "",
  cached = "",
  analysis;
// Inspect the central square before grid tracking. A cropped white board can
// still produce a plausible quadrilateral while the camera is over the tray.
function trayFocus(data, colour) {
  const size = 100,
    mask = new Uint8Array(size * size),
    white = new Uint8Array(mask.length);
  let pale = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = 4 * ((4 * y + 2) * 400 + 4 * x + 2),
        j = y * size + x;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      mask[j] = +tileInk(r, g, b, colour);
      white[j] = +(
        Math.min(r, g, b) > 145 && Math.max(r, g, b) - Math.min(r, g, b) < 40
      );
      if (x >= 25 && x < 75 && y >= 25 && y < 75) pale += white[j];
    }
  if (pale > 950) return false;
  let count = 0,
    area = 0,
    central = 0;
  for (const p of blobs(mask, size, 10)) {
    const w = p.x1 - p.x0 + 1,
      h = p.y1 - p.y0 + 1;
    if (Math.min(w, h) < 2 || Math.max(w, h) > 39 || p.size < 0.23 * w * h)
      continue;
    const x = (p.x0 + p.x1) / 2,
      y = (p.y0 + p.y1) / 2;
    if (Math.hypot(x - 50, y - 50) > 44) continue;
    let light = 0,
      total = 0;
    for (let a = Math.max(0, p.x0 - 2); a <= Math.min(99, p.x1 + 2); a++)
      for (let b = Math.max(0, p.y0 - 2); b <= Math.min(99, p.y1 + 2); b++) {
        if (a >= p.x0 && a <= p.x1 && b >= p.y0 && b <= p.y1) continue;
        total++;
        light += white[b * size + a];
      }
    if (light > total * 0.24) continue;
    count++;
    area += p.size;
    if (Math.hypot(x - 50, y - 50) < 25) central++;
  }
  return count >= 3 && central >= 1 && area >= 65;
}

// A crowded board looks like a tray of loose pieces. In a match, trust the grid
// whenever it agrees with most of the pieces already played, from any side.
function fits(b, known) {
  const placed = known.flatMap((c, i) => (c ? [i] : []));
  if (placed.length < 5) return true;
  let at = placed.slice();
  for (let k = 0; k < 4; k++) {
    const same = at.filter((i, n) => b[i] === known[placed[n]]).length;
    if (same > placed.length * 0.8) return true;
    at = at.map((i) => (i % 20) * 20 + 19 - Math.floor(i / 20));
  }
  return false;
}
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
    automatic,
    known,
    looseMode,
    boardProbe,
    piecesProbe,
    pieceSize,
    target,
  },
}) => {
  const pixels = new Uint8ClampedArray(buffer);
  if (looseMode) {
    // Stay with the tray while it dominates the centre.
    if (boardProbe) {
      const probe = new Uint8ClampedArray(boardProbe);
      const q = locate(probe, 400, prior) || paleBoard(probe, 400);
      if (q && (known || !trayFocus(probe, colour))) {
        const b = sampleGrid(probe, 400, q);
        if (known ? fits(b, known) : [1, 2, 3, 4].every((c) => !inventory(b, c).bad.length)) {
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
  if (!known && automatic && trayFocus(pixels, colour)) {
    prior = null;
    last = "";
    postMessage({ config, state: "trayFocus" });
    return;
  }
  const q = locate(pixels, n, prior) || paleBoard(pixels, n);
  prior = q;
  // With no required piece there is nothing to look for in the tray.
  if (known && target && q && trayFocus(pixels, colour) && !fits(sampleGrid(pixels, n, q), known)) {
    prior = null;
    last = "";
    postMessage({ config, state: "trayFocus" });
    return;
  }
  if (!q) {
    last = "";
    let evidence = false;
    if (piecesProbe && (!known || target)) {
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
  if (known) {
    postMessage({ config, points, state: "board", board: b });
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
