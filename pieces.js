// A narrower red range keeps orange timber out of translucent red tiles.
function tileInk(r, g, b, c) {
  if (c === 3)
    return r > 65 && r - g > 30 && r - b > 25 && g - b < (r - g) * 0.24;
  if (c === 4) return g > 60 && g - r > 25 && g > b * 1.02 && b > r * 0.78;
  if (c === 1) return b > 70 && b - r > 25 && b - g > 14;
  return r > 98 && g > 95 && g > r * 0.69 && r > g * 0.91 && g - b > 50;
}
function blobs(mask, n, min = 1) {
  const queue = new Int32Array(n * n),
    list = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let head = 0,
      size = 1,
      x0 = n,
      y0 = n,
      x1 = 0,
      y1 = 0;
    queue[0] = i;
    mask[i] = 0;
    while (head < size) {
      const p = queue[head++],
        x = p % n,
        y = Math.floor(p / n);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const j of [p - n, p + n, p - 1, p + 1])
        if (mask[j] && Math.abs((j % n) - x) <= 1) {
          mask[j] = 0;
          queue[size++] = j;
        }
    }
    if (size >= min)
      list.push({ x0, x1, y0, y1, size, cells: queue.slice(0, size) });
  }
  return list.sort((a, b) => b.size - a.size);
}
function inkMask(data, n, c) {
  const mask = new Uint8Array(n * n);
  for (let i = 0; i < mask.length; i++)
    mask[i] = +tileInk(data[4 * i], data[4 * i + 1], data[4 * i + 2], c);
  return mask;
}
function distanceMask(mask, n) {
  const d = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++)
    if (mask[i] && i >= n && i % n && i % n < n - 1 && i < mask.length - n)
      d[i] = Math.min(
        d[i - 1] + 1,
        d[i - n] + 1,
        d[i - n - 1] + 1.414,
        d[i - n + 1] + 1.414,
      );
  for (let i = mask.length - n - 2; i > n; i--)
    if (d[i])
      d[i] = Math.min(
        d[i],
        d[i + 1] + 1,
        d[i + n] + 1,
        d[i + n + 1] + 1.414,
        d[i + n - 1] + 1.414,
      );
  return d;
}
// Estimate cell size from the distance to the coloured silhouette. Search
// for the dark recessed rim of a square across rotations and scales. Score
// the rim against the plastic both inside and outside, then suppress repeats.
function loose(data, n, c) {
  const mask = inkMask(data, n, c),
    dist = distanceMask(mask, n);
  const bs = blobs(mask.slice(), n, 80).slice(0, 25);
  let radii = [];
  for (const b of bs) {
    let mx = 0;
    for (const i of b.cells) mx = Math.max(mx, dist[i]);
    if (mx >= 6) radii.push(mx);
  }
  radii.sort((a, b) => a - b);
  const pitch = (radii[Math.floor(radii.length * 0.36)] || 0) * 1.6;
  if (!pitch) return [];
  const light = new Uint8Array(n * n);
  for (let i = 0; i < light.length; i++)
    light[i] = (data[4 * i] + data[4 * i + 1] + data[4 * i + 2]) / 3;
  const candidates = [];
  for (let i = 0; i < dist.length; i++)
    if (dist[i] > pitch * 0.34) candidates.push(i);
  if (candidates.length > n * n * 0.17) return [];
  const scores = new Float32Array(dist.length),
    angles = new Float32Array(dist.length),
    sizes = new Float32Array(dist.length);
  for (let angle = 0; angle < 90; angle += 6)
    for (let len = Math.round(0.82 * pitch); len <= 1.19 * pitch; len += 2) {
      const t = (angle * Math.PI) / 180;
      let offsets = [];
      for (let k = 0; k < 4; k++) {
        const a = t + (k * Math.PI) / 2;
        for (const p of [-0.23, -0.08, 0.08, 0.23])
          for (const r of [0.306, 0.194, 0.41])
            offsets.push(
              Math.round(len * (r * Math.cos(a) - p * Math.sin(a))) +
                n * Math.round(len * (r * Math.sin(a) + p * Math.cos(a))),
            );
      }
      const off = new Int32Array(offsets);
      for (let k = 0; k < candidates.length; k++) {
        const i = candidates[k];
        if (dist[i] < len * 0.42) continue;
        let v = 0;
        for (let j = 0; j < off.length; j += 3) {
          const l = light[i + off[j]];
          v += Math.min(
            80,
            (light[i + off[j + 1]] + light[i + off[j + 2]]) * 0.5 - l,
          );
        }
        v += Math.min(0, (dist[i] / pitch - 0.48) * 1200);
        if (v > scores[i]) {
          scores[i] = v;
          angles[i] = angle;
          sizes[i] = len;
        }
      }
    }
  let peaks = [];
  for (let i of candidates)
    if (
      scores[i] > 180 &&
      scores[i] >= scores[i - 1] &&
      scores[i] >= scores[i + 1] &&
      scores[i] >= scores[i - n] &&
      scores[i] >= scores[i + n]
    )
      peaks.push(i);
  peaks.sort((a, b) => scores[b] - scores[a]);
  const cells = [];
  for (let i of peaks) {
    const x = i % n,
      y = Math.floor(i / n);
    if (
      cells.some((p) => (x - p.x) ** 2 + (y - p.y) ** 2 < (0.69 * pitch) ** 2)
    )
      continue;
    if (cells.length > 110) return [];
    cells.push({ x, y, a: angles[i], s: sizes[i], v: Math.round(scores[i]) });
  }
  return cells;
}
// Join neighbouring recesses in their own rotated coordinate system.
function identify(cells) {
  const dist = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
  const median = (a) => a.sort((a, b) => a - b)[Math.floor(a.length / 2)];
  if (!cells.length) return [];
  const pitch = median(
    cells.map((p) =>
      Math.min(
        p.s * 1.12,
        ...cells.filter((q) => q !== p).map((q) => dist(p, q)),
      ),
    ),
  );
  const links = [];
  for (const p of cells)
    for (const q of cells) {
      const len = dist(p, q);
      if (
        len < 0.72 * pitch ||
        len > 1.26 * pitch ||
        p.x > q.x ||
        (p.x === q.x && p.y >= q.y)
      )
        continue;
      const angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
      const error = (a) => Math.abs(((angle - a + 585) % 90) - 45);
      const e1 = error(p.a),
        e2 = error(q.a);
      const score =
        Math.abs(len / pitch - 1) * 60 +
        Math.min(e1, e2) +
        Math.max(e1, e2) * 0.42;
      if (score < 36 && Math.min(e1, e2) < 23)
        links.push({ p, q, angle, score });
    }
  links.sort((a, b) => a.score - b.score);
  let groups = cells.map((p) => [p]);
  for (const { p, q } of links) {
    const a = groups.find((g) => g.includes(p)),
      b = groups.find((g) => g.includes(q));
    if (a === b || a.length + b.length > 5) continue;
    a.push(...b);
    groups.splice(groups.indexOf(b), 1);
  }
  return groups.map((group) => {
    const linksHere = links.filter(
      (l) => group.includes(l.p) && group.includes(l.q),
    );
    const angles = linksHere.length
      ? linksHere.map((l) => l.angle)
      : [group[0].a];
    const sum = (f) => angles.reduce((v, a) => v + f((a * Math.PI) / 45), 0);
    const theta = Math.atan2(sum(Math.sin), sum(Math.cos)) / 4;
    const base = group[0],
      u = Math.cos(theta),
      v = Math.sin(theta);
    const positions = group.map((p) => {
      const x = p.x - base.x,
        y = p.y - base.y;
      return [
        Math.round((x * u + y * v) / pitch),
        Math.round((y * u - x * v) / pitch),
      ];
    });
    const id = ids[normal(positions)];
    return { id, cells: group, pitch, theta };
  });
}
function scanLoose(data, n, c, target) {
  const cells = loose(data, n, c);
  // Exclude the white playing surface when it also enters the shot.
  const white = new Uint8Array(n * n);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i],
      b = data[i + 1],
      d = data[i + 2];
    white[i / 4] =
      Math.min(a, b, d) > 154 && Math.max(a, b, d) - Math.min(a, b, d) < 32
        ? 1
        : 0;
  }
  const paper = blobs(white, n, n * n * 0.044)[0];
  const onBoard = (p) =>
    paper &&
    paper.size < n * n * 0.67 &&
    p.x >= paper.x0 - 0.45 * p.s &&
    p.x <= paper.x1 + 0.45 * p.s &&
    p.y >= paper.y0 - 0.45 * p.s &&
    p.y <= paper.y1 + 0.45 * p.s;
  const visible = cells.filter((p) => !onBoard(p));
  const groups = identify(visible);
  const matches = target ? groups.filter((g) => g.id === target) : [];
  return {
    groups,
    found: matches.length === 1 ? matches[0] : null,
    seen: visible.length,
  };
}
