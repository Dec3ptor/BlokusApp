// Unit square to four image corners, in clockwise order.
function projector([[a, b], [c, d], [e, f], [g, h]]) {
  const u = c - e,
    v = g - e,
    s = d - f,
    t = h - f,
    x = a - c + e - g,
    y = b - d + f - h;
  const k = (x * t - v * y) / (u * t - v * s),
    l = (u * y - x * s) / (u * t - v * s);
  return (i, j) => {
    i /= 20;
    j /= 20;
    const z = 1 + k * i + l * j;
    return [
      (a + (c - a + k * c) * i + (g - a + l * g) * j) / z,
      (b + (d - b + k * d) * i + (h - b + l * h) * j) / z,
    ];
  };
}
function classify(r, g, b) {
  const v = Math.max(r, g, b),
    d = v - Math.min(r, g, b);
  if (v < 36 || d < 23 || d / v < 0.29) return 0;
  const hue =
    (((v == r ? (g - b) / d : v == g ? 2 + (b - r) / d : 4 + (r - g) / d) + 6) %
      6) *
    60;
  return hue < 31 || hue > 315
    ? 3
    : hue < 76
      ? 2
      : hue < 171
        ? 4
        : hue < 275
          ? 1
          : 0;
}
// Detect two families of grid lines. For each slope, accumulate contrast at
// the intercept with the middle scanline. Use ridges as well as step edges
// so a raised translucent seam only needs to be lighter on one side.
function gridFamily(luma, n, vertical, prior) {
  const h = n / 2,
    slopeSteps = 65,
    acc = new Float32Array((2 * slopeSteps + 1) * n);
  // During tracking only vote near the last two boundary slopes. If this
  // fails, the next frame performs a full search again.
  let minSlope = -slopeSteps,
    maxSlope = slopeSteps;
  if (prior) {
    const slope = ([a, b], [c, d]) =>
      100 * (vertical ? (a - c) / (b - d) : (b - d) / (a - c));
    const a = slope(prior[0], prior[vertical ? 3 : 1]),
      b = slope(prior[2], prior[vertical ? 1 : 3]);
    minSlope = Math.max(minSlope, Math.floor(Math.min(a, b)) - 10);
    maxSlope = Math.min(maxSlope, Math.ceil(Math.max(a, b)) + 10);
  }
  const across = vertical ? 1 : n,
    along = vertical ? n : 1;
  for (let v = 2; v < n - 2; v++) {
    const dv = (v - h) * 0.01;
    for (let u = 2; u < n - 2; u++) {
      const i = u * across + v * along;
      const a = luma[i - across],
        b = luma[i + across],
        c = luma[i];
      const dx = b - a,
        dy = luma[i + along] - luma[i - along];
      const ridge = Math.abs(2 * c - a - b);
      const strength = Math.max(Math.abs(dx), ridge * 0.8);
      if (strength < 10 || Math.abs(dy) > strength * 1.35) continue;
      const w = Math.min(1, strength / 31);
      for (let t = minSlope; t <= maxSlope; t++) {
        const pos = (u - t * dv + 0.5) | 0;
        if (pos >= 0 && pos < n) acc[(t + slopeSteps) * n + pos] += w;
      }
    }
  }
  const peaks = [];
  for (let u = 2; u < n - 2; u++) {
    let score = 0,
      s = 0;
    for (let t = minSlope; t <= maxSlope; t++) {
      const i = (t + slopeSteps) * n + u,
        v = acc[i] + 0.55 * (acc[i - 1] + acc[i + 1]);
      if (v > score) {
        score = v;
        s = t;
      }
    }
    if (score > n * 0.19) peaks.push({ u, m: s / 100, w: score });
  }
  peaks.sort((a, b) => b.w - a.w);
  const lines = [];
  for (const p of peaks) {
    if (lines.some((l) => Math.abs(l.u - p.u) < 7)) continue;
    lines.push(p);
    if (lines.length >= 26) break;
  }
  if (lines.length < 14) return null;
  const median = lines[Math.floor(lines.length / 2)].w;
  lines.sort((a, b) => a.u - b.u);
  // Fit a projective 1D lattice. Outer lines may be hidden under the rim.
  const nearest = new Array(n).fill(null);
  for (const l of lines) for (let k = -3; k <= 3; k++) nearest[l.u + k] = l;
  let best = null,
    high = 0;
  for (let ai = 0; ai < lines.length - 13; ai++) {
    const a = lines[ai];
    if (a.u > n * 0.4) break;
    for (let bi = ai + 13; bi < lines.length; bi++) {
      const b = lines[bi];
      if (b.u - a.u < n * 0.43 || b.u < n * 0.6 || Math.abs(a.m - b.m) > 0.55)
        continue;
      const slope = (b.m - a.m) / (b.u - a.u);
      for (let skipA = 0; skipA <= 1; skipA++)
        for (let skipB = 0; skipB <= 1; skipB++) {
          const length = 20 - skipA - skipB;
          for (let k = -0.34; k <= 0.52; k += 0.02) {
            const val = (i) => {
              const t = (i - skipA) / length;
              return a.u + ((b.u - a.u) * t * (1 + k)) / (1 + k * t);
            };
            const start = val(0),
              end = val(20);
            if (start < -2 || end > n + 2 || end - start < 0.5 * n) continue;
            if (!nearest[Math.round(val(10))] && !nearest[Math.round(val(9))])
              continue;
            let score = 0,
              hits = 0;
            for (let i = 0; i <= 20; i++) {
              const p = val(i),
                l = nearest[Math.round(p)];
              if (i - hits > 6) break;
              if (!l) continue;
              const err = Math.abs(l.u - p),
                tilt = Math.abs(l.m - a.m - slope * (p - a.u));
              if (tilt > 0.065 || err > 3.1) continue;
              hits++;
              if (i > 0 && i < 20) score += 0.12;
              score +=
                (1 - err * 0.18 - tilt * 5) * Math.min(1.3, l.w / median);
            }
            if (hits >= 15 && score > high) {
              high = score;
              best = { val, a, slope };
            }
          }
        }
    }
  }
  if (!best || high < 10) return null;
  // All lines through the same vanishing point have slopes linear in intercept.
  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0,
    count = 0;
  for (let i = 0; i <= 20; i++) {
    const x = best.val(i),
      l = nearest[Math.round(x)];
    if (!l || Math.abs(l.m - best.a.m - best.slope * (x - best.a.u)) > 0.045)
      continue;
    sx += l.u;
    sy += l.m;
    sxx += l.u * l.u;
    sxy += l.u * l.m;
    count++;
  }
  if (count < 13) return null;
  const m = (count * sxy - sx * sy) / (count * sxx - sx * sx);
  return [0, 20].map((i) => {
    const u = best.val(i);
    return [u, sy / count + m * (u - sx / count)];
  });
}
function locate(data, n, prior) {
  const gray = new Uint8Array(n * n);
  for (let i = 0; i < gray.length; i++)
    gray[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) * 0.1;
  const cols = gridFamily(gray, n, true, prior);
  if (!cols) return null;
  const rows = gridFamily(gray, n, false, prior);
  if (!rows) return null;
  const cross = ([x, a], [y, b]) => {
    const u = (x + a * (y - n / 2) - (a * b * n) / 2) / (1 - a * b);
    return [u, y + b * (u - n / 2)];
  };
  const q = [
    cross(cols[0], rows[0]),
    cross(cols[1], rows[0]),
    cross(cols[1], rows[1]),
    cross(cols[0], rows[1]),
  ];
  if (
    q.some((pt) => pt.some((x) => !Number.isFinite(x) || x < -2 || x > n + 2))
  )
    return null;
  const sides = q.map(([x, y], i) =>
    Math.hypot(q[(i + 1) % 4][0] - x, q[(i + 1) % 4][1] - y),
  );
  if (
    Math.min(...sides) < 0.42 * n ||
    Math.max(...sides) > 1.7 * Math.min(...sides)
  )
    return null;
  return q;
}
function sampleGrid(data, n, q) {
  const P = projector(q);
  return Array.from({ length: 400 }, (_, i) => {
    const votes = [0, 0, 0, 0, 0];
    for (let j = 0; j < 5; j++)
      for (let k = 0; k < 5; k++) {
        const [u, v] = P(
          (i % 20) + 0.24 + j * 0.13,
          Math.floor(i / 20) + 0.24 + k * 0.13,
        );
        const idx = 4 * (Math.floor(v) * n + Math.floor(u));
        votes[classify(data[idx], data[idx + 1], data[idx + 2])]++;
      }
    return votes.indexOf(Math.max(...votes));
  });
}
// Faint white boards can lose their grid under glare. Fit four rim lines
// to a large pale surface, ignoring protrusions and coloured corner pieces.
function paleBoard(data, n) {
  const xMin = new Int32Array(n).fill(n),
    xMax = new Int32Array(n).fill(-1);
  const yMin = xMin.slice(),
    yMax = xMax.slice();
  let count = 0;
  for (let j = 0; j < n * n; j++) {
    const r = data[4 * j],
      g = data[4 * j + 1],
      b = data[4 * j + 2];
    if (Math.min(r, g, b) < 149 || Math.max(r, g, b) - Math.min(r, g, b) > 32)
      continue;
    count++;
    const x = j % n,
      y = Math.floor(j / n);
    xMin[y] = Math.min(xMin[y], x);
    xMax[y] = x;
    yMin[x] = Math.min(yMin[x], y);
    yMax[x] = y;
  }
  if (count < n * n * 0.08) return null;
  function fit(lo, hi, side) {
    const ps = [];
    for (let i = 0; i < n; i++) {
      if (hi[i] - lo[i] < n * 0.26) continue;
      if (side[i] > 0 && side[i] < n - 1) ps.push([i, side[i]]);
    }
    if (ps.length < n * 0.27) return null;
    let best = 0,
      line;
    const step = Math.max(1, Math.floor(ps.length / 22));
    for (let i = 0; i < ps.length; i += step)
      for (let j = i + step; j < ps.length; j += step) {
        const m = (ps[i][1] - ps[j][1]) / (ps[i][0] - ps[j][0]);
        if (Math.abs(m) > 0.55) continue;
        const b = ps[i][1] - m * ps[i][0];
        let score = 0;
        for (const p of ps)
          if (Math.abs(p[1] - m * p[0] - b) < n * 0.009) score++;
        if (score > best) {
          best = score;
          line = [m, b];
        }
      }
    if (best < n * 0.24) return null;
    const [m, b] = line;
    let x = 0,
      y = 0,
      xx = 0,
      xy = 0,
      num = 0;
    for (const [u, v] of ps)
      if (Math.abs(v - m * u - b) < n * 0.009) {
        x += u;
        y += v;
        xx += u * u;
        xy += u * v;
        num++;
      }
    const s = (num * xy - x * y) / (num * xx - x * x);
    return [s, (y - s * x) / num];
  }
  const l = fit(xMin, xMax, xMin),
    r = fit(xMin, xMax, xMax),
    t = fit(yMin, yMax, yMin),
    b = fit(yMin, yMax, yMax);
  if (!l || !r || !t || !b) return null;
  function cross([m, a], [k, b]) {
    const x = (a + m * b) / (1 - m * k);
    return [x, k * x + b];
  }
  const q = [cross(l, t), cross(r, t), cross(r, b), cross(l, b)];
  if (q.some((p) => p.some((x) => x < 0 || x >= n))) return null;
  const len = q.map(([x, y], i) =>
    Math.hypot(x - q[(i + 1) % 4][0], y - q[(i + 1) % 4][1]),
  );
  if (Math.min(...len) < 0.4 * n || Math.max(...len) > Math.min(...len) * 1.45)
    return null;
  const P = projector(q);
  const inset = [
    P(0.18, 0.18),
    P(19.82, 0.18),
    P(19.82, 19.63),
    P(0.18, 19.63),
  ];
  // A plain sheet of paper is not enough evidence for a board.
  const cells = sampleGrid(data, n, inset);
  return [0, 19, 380, 399].some((i) => cells[i]) ? inset : null;
}
