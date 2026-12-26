// Follows the physical board while the phone moves. Unlike a fresh grid search on
// every frame, it knows which pieces have been played, so it can:
//   - carry the board's position from one frame to the next (motion),
//   - snap it back onto the real grid lines and piece edges (align),
//   - tell one row or side of the board from another (whichShift), and
//   - keep working when part of the board is out of view.
// Positions are 3x3 matrices from board squares (0..20) to image pixels.
// Needs vision.js for projector-free helpers: classify, locate and paleBoard.
const quarterTurn = (i) => (i % 20) * 20 + 19 - Math.floor(i / 20);
const boardMath = {
  at(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  },
  times(A, B) {
    const C = new Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++)
        C[3 * r + c] = A[3 * r] * B[c] + A[3 * r + 1] * B[3 + c] + A[3 * r + 2] * B[6 + c];
    const s = C[8] || 1;
    return C.map((v) => v / s);
  },
  // Gaussian elimination for the small systems below.
  solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      [A[i], A[p]] = [A[p], A[i]];
      [b[i], b[p]] = [b[p], b[i]];
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / A[i][i];
        if (!f) continue;
        for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
        b[r] -= f * b[i];
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c];
      b[i] /= A[i][i];
    }
    return b;
  },
  // Least-squares position from pairs [x, y, u, v, weight].
  fit(pairs) {
    let cx = 0, cy = 0, cu = 0, cv = 0;
    for (const [x, y, u, v] of pairs) (cx += x), (cy += y), (cu += u), (cv += v);
    const n = pairs.length;
    (cx /= n), (cy /= n), (cu /= n), (cv /= n);
    let sx = 1e-9, su = 1e-9;
    for (const [x, y, u, v] of pairs)
      (sx += Math.hypot(x - cx, y - cy)), (su += Math.hypot(u - cu, v - cv));
    (sx = n / sx), (su = n / su);
    const A = Array.from({ length: 8 }, () => new Float64Array(8)),
      b = new Float64Array(8);
    const add = (row, t, w) => {
      for (let i = 0; i < 8; i++) {
        if (!row[i]) continue;
        for (let j = 0; j < 8; j++) A[i][j] += w * row[i] * row[j];
        b[i] += w * row[i] * t;
      }
    };
    for (const [x0, y0, u0, v0, w = 1] of pairs) {
      const x = (x0 - cx) * sx, y = (y0 - cy) * sx, u = (u0 - cu) * su, v = (v0 - cv) * su;
      add([x, y, 1, 0, 0, 0, -u * x, -u * y], u, w);
      add([0, 0, 0, x, y, 1, -v * x, -v * y], v, w);
    }
    const h = boardMath.solve(A, b);
    if (!h) return null;
    return boardMath.times(
      [1 / su, 0, cu, 0, 1 / su, cv, 0, 0, 1],
      boardMath.times([...h, 1], [sx, 0, -cx * sx, 0, sx, -cy * sx, 0, 0, 1]),
    );
  },
  corners: (H) => [[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y]) => boardMath.at(H, x, y)),
};
function createTracker() {
  const { at, times, solve, fit, corners: quadOf } = boardMath;
  let known = new Array(400).fill(0),
    pose = null, // Matrix for the last frame, or null when the board is lost.
    frame = null, // The previous frame's grey pyramid.
    bad = 0,
    search = 0;
  // Running colour averages, relative to the white of this board in this light.
  const start = () => [null, [0.27, 0.27, 0.72], [0.93, 0.8, 0.12], [0.66, 0.05, 0.16], [0.08, 0.62, 0.3]];
  let inks = start(),
    white = [225, 225, 222];
  let votes = new Float32Array(400 * 5),
    looks = new Float32Array(400);

  function setKnown(next) {
    if (next.every((v, i) => v === known[i])) return;
    const restart = next.filter(Boolean).length < 2 && known.filter(Boolean).length > 4;
    known = next.slice();
    if (restart) reset();
  }
  function reset() {
    pose = frame = null;
    bad = 0;
    votes.fill(0);
    looks.fill(0);
    inks = start();
  }

  function pyramid(rgba, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4)
      g[i] = rgba[j] * 0.3 + rgba[j + 1] * 0.59 + rgba[j + 2] * 0.11;
    const levels = [{ g, w, h }];
    for (let k = 0; k < 3; k++) {
      const a = levels[k], W = a.w >> 1, H = a.h >> 1, o = new Float32Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = 2 * y * a.w + 2 * x;
          o[y * W + x] = (a.g[i] + a.g[i + 1] + a.g[i + a.w] + a.g[i + a.w + 1]) / 4;
        }
      levels.push({ g: o, w: W, h: H });
    }
    return levels;
  }
  function sample(l, x, y) {
    const a = x | 0, b = y | 0;
    if (a < 0 || b < 0 || a >= l.w - 1 || b >= l.h - 1) return -1;
    const u = x - a, v = y - b, i = b * l.w + a, g = l.g;
    return (g[i] * (1 - u) + g[i + 1] * u) * (1 - v) + (g[i + l.w] * (1 - u) + g[i + l.w + 1] * u) * v;
  }

  // 1. Motion. A coarse whole-image shift copes with jerks, then small patches
  // around piece corners measure rotation, tilt and zoom.
  function coarse(a, b) {
    const w = a.w, h = a.h, R = Math.round(w * 0.2);
    let best = Infinity, out = [0, 0];
    const test = (dx, dy, step) => {
      let sum = 0, n = 0, bias = 0;
      const y0 = Math.max(1, 1 - dy), y1 = Math.min(h - 1, h - 1 - dy);
      const x0 = Math.max(1, 1 - dx), x1 = Math.min(w - 1, w - 1 - dx);
      for (let y = y0; y < y1; y += step)
        for (let x = x0; x < x1; x += step) {
          const d = a.g[y * w + x] - b.g[(y + dy) * w + x + dx];
          sum += d * d;
          bias += d;
          n++;
        }
      const e = sum / n - (bias / n) ** 2;
      if (e < best) (best = e), (out = [dx, dy]);
    };
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) test(dx, dy, 2);
    const [cx, cy] = out;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) test(cx + dx, cy + dy, 1);
    return out;
  }
  const R = 5, SIDE = 2 * R + 1;
  const patch = new Float32Array(SIDE * SIDE), gx = patch.slice(), gy = patch.slice();
  function follow(prev, next, x, y, dx, dy) {
    for (let k = 2; k >= 0; k--) {
      const s = 1 / (1 << k), a = prev[k], b = next[k], px = x * s, py = y * s;
      let u = dx * s, v = dy * s, xx = 1e-3, yy = 1e-3, xy = 0;
      if (px < R + 2 || py < R + 2 || px > a.w - R - 3 || py > a.h - R - 3) {
        if (k) continue;
        return null;
      }
      for (let j = -R, n = 0; j <= R; j++)
        for (let i = -R; i <= R; i++, n++) {
          patch[n] = sample(a, px + i, py + j);
          const p = (gx[n] = (sample(a, px + i + 1, py + j) - sample(a, px + i - 1, py + j)) / 2);
          const q = (gy[n] = (sample(a, px + i, py + j + 1) - sample(a, px + i, py + j - 1)) / 2);
          (xx += p * p), (yy += q * q), (xy += p * q);
        }
      const det = xx * yy - xy * xy, low = (xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2;
      if (low < 60) {
        if (k) continue;
        return null;
      }
      let err = 0;
      for (let it = 0; it < 9; it++) {
        let ex = 0, ey = 0, mean = 0;
        err = 0;
        const X = px + u, Y = py + v;
        if (X < R + 1 || Y < R + 1 || X > b.w - R - 2 || Y > b.h - R - 2) return k ? undefined : null;
        for (let j = -R, n = 0; j <= R; j++)
          for (let i = -R; i <= R; i++, n++) {
            const d = sample(b, X + i, Y + j) - patch[n];
            (ex += d * gx[n]), (ey += d * gy[n]), (mean += d), (err += Math.abs(d));
          }
        const du = (yy * ex - xy * ey) / det, dv = (xx * ey - xy * ex) / det;
        (u -= du), (v -= dv);
        if (du * du + dv * dv < 0.0016) break;
      }
      if (!k && err / (SIDE * SIDE) > 26) return null;
      (dx = u / s), (dy = v / s);
    }
    return [x + dx, y + dy];
  }
  function motion(prev, next, H) {
    const top = prev[3], shift = coarse(top, next[3]).map((v) => v * 8);
    const pts = [];
    for (let y = 0; y <= 20; y++)
      for (let x = 0; x <= 20; x++) {
        // Junctions between different colours make the best landmarks.
        const c = [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]].map(([a, b]) =>
          a < 0 || b < 0 || a > 19 || b > 19 ? -1 : known[b * 20 + a]);
        const kinds = new Set(c).size;
        const [u, v] = at(H, x, y);
        if (u > 7 && v > 7 && u < prev[0].w - 8 && v < prev[0].h - 8)
          pts.push({ u, v, rank: kinds * 10 + ((x * 7 + y * 13) % 10) });
      }
    pts.sort((a, b) => b.rank - a.rank);
    const pairs = [];
    for (const p of pts.slice(0, 130)) {
      const q = follow(prev, next, p.u, p.v, shift[0], shift[1]);
      if (q) pairs.push([p.u, p.v, q[0], q[1], 1]);
      if (pairs.length >= 80) break;
    }
    const slide = times([1, 0, shift[0], 0, 1, shift[1], 0, 0, 1], H);
    if (pairs.length < 9) return slide;
    let best = [], seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) % pairs.length;
    for (let t = 0; t < 70; t++) {
      const four = [pairs[rand()], pairs[rand()], pairs[rand()], pairs[rand()]];
      if (new Set(four).size < 4) continue;
      const M = fit(four);
      if (!M) continue;
      const good = pairs.filter(([x, y, u, v]) => {
        const [a, b] = at(M, x, y);
        return (a - u) ** 2 + (b - v) ** 2 < 3;
      });
      if (good.length > best.length) best = good;
      if (best.length > pairs.length * 0.9) break;
    }
    if (best.length < 9) return slide;
    const M = fit(best);
    return M ? times(M, H) : slide;
  }

  // 2. Alignment. Between white squares look for the groove, and between white
  // and coloured squares look for the edge of the piece, then move the whole
  // board to agree with them.
  function align(rgba, grey, H, reach, rounds) {
    const w = grey.w, h = grey.h, STEPS = 8, N = 2 * STEPS + 1;
    const lum = new Float32Array(N), sat = new Float32Array(N);
    let support = 0;
    // With few pieces down, every grid line looks the same. The edge of the board
    // then stops the grid from slipping a row at one end.
    const rim = known.filter(Boolean).length < 24;
    for (let round = 0; round < rounds; round++) {
      const span = reach / (1 + 0.6 * round), rows = [];
      for (let dir = 0; dir < 2; dir++)
        for (let line = 0; line <= 20; line++)
          for (let c = 0; c < 20; c++) {
            const A = dir ? (line ? known[(line - 1) * 20 + c] : -1) : line ? known[c * 20 + line - 1] : -1;
            const B = dir ? (line < 20 ? known[line * 20 + c] : -1) : line < 20 ? known[c * 20 + line] : -1;
            if (A < 0 || B < 0) {
              if (c % 2 || !rim) continue;
              const row = brink(rgba, w, h, H, dir, line, c + 0.5);
              if (row) rows.push(row);
              continue;
            }
            if (A && B) continue;
            const x = dir ? c + 0.5 : line, y = dir ? line : c + 0.5;
            const mid = at(H, x, y);
            if (mid[0] < 5 || mid[1] < 5 || mid[0] > w - 6 || mid[1] > h - 6) continue;
            lum.fill(0);
            sat.fill(0);
            let ok = true;
            for (let s = -STEPS; s <= STEPS && ok; s++)
              for (const e of [-0.28, 0, 0.28]) {
                const off = (s / STEPS) * span * 1.35;
                const [u, v] = at(H, x + (dir ? e : off), y + (dir ? off : e));
                const a = u | 0, b = v | 0;
                if (a < 0 || b < 0 || a >= w - 1 || b >= h - 1) {
                  ok = false;
                  break;
                }
                const i = 4 * ((v + 0.5 | 0) * w + (u + 0.5 | 0));
                const r = rgba[i], g = rgba[i + 1], l = rgba[i + 2];
                lum[s + STEPS] += sample(grey, u, v) / 3;
                sat[s + STEPS] += (Math.max(r, g, l) - Math.min(r, g, l)) / 3;
              }
            if (!ok) continue;
            let peak = 0, where = 0, second = 0;
            const value = new Float32Array(N);
            for (let s = 2; s < N - 2; s++) {
              value[s] = !A && !B
                ? Math.min(lum[s - 2], lum[s + 2]) - lum[s]
                : (B ? 1 : -1) * (sat[s + 1] + sat[s + 2] - sat[s - 1] - sat[s - 2]) * 0.16;
              if (value[s] > peak) (peak = value[s]), (where = s);
            }
            if (peak < (!A && !B ? 2.2 : 5)) continue;
            for (let s = 2; s < N - 2; s++)
              if (Math.abs(s - where) > 3 && value[s] > second) second = value[s];
            if (second > peak * 0.85) continue;
            const l = value[where - 1], r = value[where + 1], den = l - 2 * peak + r;
            const fine = where + (den < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * den))) : 0);
            const off = ((fine - STEPS) / STEPS) * span * 1.35;
            if (Math.abs(off) > span) continue;
            const goal = at(H, x + (dir ? 0 : off), y + (dir ? off : 0));
            const ahead = at(H, x + (dir ? 0 : 0.2), y + (dir ? 0.2 : 0));
            const len = Math.hypot(ahead[0] - mid[0], ahead[1] - mid[1]) || 1;
            rows.push({
              x, y,
              nx: (ahead[0] - mid[0]) / len,
              ny: (ahead[1] - mid[1]) / len,
              d: (goal[0] - mid[0]) * (ahead[0] - mid[0]) / len + (goal[1] - mid[1]) * (ahead[1] - mid[1]) / len,
              w: !A && !B ? Math.min(1, peak / 8) * 0.6 : Math.min(1.6, peak / 14),
            });
          }
      support = rows.length;
      if (rows.length < 24) return { H, support: 0 };
      // Solve for a small change of position, in board-centred units.
      const C = times(H, [10, 0, 10, 0, 10, 10, 0, 0, 1]);
      let step = null;
      for (let pass = 0; pass < 4; pass++) {
        const A = Array.from({ length: 8 }, () => new Float64Array(8)), b = new Float64Array(8);
        for (const r of rows) {
          const X = (r.x - 10) / 10, Y = (r.y - 10) / 10;
          const z = C[6] * X + C[7] * Y + 1;
          const u = (C[0] * X + C[1] * Y + C[2]) / z, v = (C[3] * X + C[4] * Y + C[5]) / z;
          const k = r.nx * u + r.ny * v;
          const J = [r.nx * X, r.nx * Y, r.nx, r.ny * X, r.ny * Y, r.ny, -k * X, -k * Y].map((t) => t / z);
          let e = r.d;
          if (step) for (let i = 0; i < 8; i++) e -= J[i] * step[i];
          const weight = r.w / (1 + (step ? (e / 1.1) ** 2 : (e / 5) ** 2));
          for (let i = 0; i < 8; i++) {
            for (let j = 0; j < 8; j++) A[i][j] += weight * J[i] * J[j];
            b[i] += weight * J[i] * r.d;
          }
        }
        // Hold back directions that a partial view cannot measure.
        for (let i = 0; i < 6; i++) A[i][i] += 0.15;
        for (let i = 6; i < 8; i++) A[i][i] += 0.15 * (w * 0.3) ** 2;
        step = solve(A, b);
        if (!step) return { H, support: 0 };
      }
      const D = C.map((v, i) => (i < 8 ? v + step[i] : 1));
      const next = times(D, [0.1, 0, -1, 0, 0.1, -1, 0, 0, 1]);
      if (!sensible(next, w, h)) return { H, support: 0 };
      H = next;
    }
    return { H, support };
  }
  // Distance from the expected outer edge of the white rim to the real one.
  const RIM = 0.35;
  function brink(rgba, w, h, H, dir, line, c) {
    const sign = line ? 1 : -1, N = 25, tone = new Float32Array(N);
    const spot = (off) => at(H, dir ? c : line + sign * off, dir ? line + sign * off : c);
    for (let s = 0; s < N; s++) {
      const [u, v] = spot(RIM + (s - 12) * 0.075), a = Math.round(u), b = Math.round(v);
      if (a < 1 || b < 1 || a >= w - 1 || b >= h - 1) return null;
      const i = 4 * (b * w + a), r = rgba[i], g = rgba[i + 1], l = rgba[i + 2];
      tone[s] = Math.min(r, g, l) - 0.6 * (Math.max(r, g, l) - Math.min(r, g, l));
    }
    let peak = 0, where = 0;
    for (let s = 2; s < N - 2; s++) {
      const e = (tone[s - 1] + tone[s - 2] - tone[s + 1] - tone[s + 2]) / 2;
      if (e > peak) (peak = e), (where = s);
    }
    if (peak < 45) return null;
    const mid = spot(RIM), goal = spot(RIM + (where - 12) * 0.075), out = spot(RIM + 0.2);
    const len = Math.hypot(out[0] - mid[0], out[1] - mid[1]) || 1,
      nx = (out[0] - mid[0]) / len, ny = (out[1] - mid[1]) / len;
    const x = dir ? c : line + sign * RIM, y = dir ? line + sign * RIM : c;
    return { x, y, nx, ny, d: (goal[0] - mid[0]) * nx + (goal[1] - mid[1]) * ny, w: 1.6 };
  }
  // A board seen by a phone is convex, not mirrored, and not absurdly small.
  function sensible(H, w, h) {
    if (H.some((v) => !Number.isFinite(v))) return false;
    for (const [x, y] of [[0, 0], [20, 0], [20, 20], [0, 20]])
      if (H[6] * x + H[7] * y + H[8] < 0.12) return false;
    const q = quadOf(H);
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const [a, b] = q[i], [c, d] = q[(i + 1) % 4], [e, f] = q[(i + 2) % 4];
      const turn = (c - a) * (f - d) - (d - b) * (e - c);
      if (turn <= 0) return false;
      area += a * d - c * b;
    }
    area /= 2;
    const m = Math.min(w, h);
    if (area < (m * 0.22) ** 2 || area > (m * 7) ** 2) return false;
    const sides = q.map(([x, y], i) => Math.hypot(x - q[(i + 1) % 4][0], y - q[(i + 1) % 4][1]));
    return Math.max(...sides) < 5 * Math.min(...sides);
  }

  // 3. Reading squares. 0 is board white, 1 to 4 are pieces, 5 is anything else
  // and -1 is out of view.
  function look(rgba, w, h, H, x, y) {
    let r = 0, g = 0, b = 0, n = 0;
    for (const dy of [0.28, 0.5, 0.72])
      for (const dx of [0.28, 0.5, 0.72]) {
        const z = H[6] * (x + dx) + H[7] * (y + dy) + H[8];
        if (z < 0.05) return null;
        const u = (H[0] * (x + dx) + H[1] * (y + dy) + H[2]) / z | 0,
          v = (H[3] * (x + dx) + H[4] * (y + dy) + H[5]) / z | 0;
        if (u < 1 || v < 1 || u >= w - 1 || v >= h - 1) return null;
        const i = 4 * (v * w + u);
        (r += rgba[i]), (g += rgba[i + 1]), (b += rgba[i + 2]), n++;
      }
    return [r / n / white[0], g / n / white[1], b / n / white[2]];
  }
  function name(c) {
    const hi = Math.max(...c), lo = Math.min(...c);
    if (hi - lo < 0.2 * hi && lo > 0.52) return 0;
    if (hi - lo < 0.28 * hi) return hi > 0.6 ? 0 : 5;
    // Compare hue and strength, not brightness, so shadows matter less.
    let best = 5, least = 0.12;
    for (let k = 1; k < 5; k++) {
      const p = inks[k], a = Math.max(...p);
      const d = c.reduce((s, v, i) => s + (v / hi - p[i] / a) ** 2, 0) + 0.12 * (Math.log(hi / a)) ** 2;
      if (d < least) (least = d), (best = k);
    }
    return best;
  }
  function learn(rgba, w, h, H) {
    const sum = Array.from({ length: 5 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < 400; i++) {
      const c = look(rgba, w, h, H, i % 20, (i / 20) | 0);
      if (!c || name(c) !== known[i]) continue;
      const s = sum[known[i]];
      (s[0] += c[0]), (s[1] += c[1]), (s[2] += c[2]), s[3]++;
    }
    if (sum[0][3] > 30)
      white = white.map((v, k) => Math.max(70, Math.min(255, v * (1 + 0.15 * ((sum[0][k] / sum[0][3]) - 1)))));
    for (let k = 1; k < 5; k++)
      if (sum[k][3] > 3) inks[k] = inks[k].map((v, i) => v * 0.9 + 0.1 * (sum[k][i] / sum[k][3]));
  }
  // How well the picture agrees with the pieces already played.
  function judge(at2, dx = 0, dy = 0, spin = null) {
    let got = 0, most = 0, ink = 0, hit = 0, plain = 0, clear = 0;
    for (let i = 0; i < 400; i++) {
      const c = at2((i % 20) + dx, ((i / 20) | 0) + dy);
      if (c < 0) continue;
      const k = spin ? spin[i] : known[i];
      if (k) {
        ink++;
        most += 3;
        if (c === k) (got += 3), hit++;
        else got -= 1;
      } else {
        plain++;
        most += 1;
        if (c === 0) (got += 1), clear++;
        else got -= c === 5 ? 1 : 0.7;
      }
    }
    // Beyond the rim there should be table, not more white squares.
    for (let i = 0; i < 20; i += 2)
      for (const [x, y] of [[i, -1.15], [i, 21], [-1.15, i], [20.15, i]]) {
        const c = at2(x + dx, y + dy);
        if (c < 0) continue;
        most += 1.2;
        got += c === 0 ? -1.2 : 1.2;
      }
    return { score: most > 40 ? got / most : 0, ink, hit, plain, clear };
  }
  function reader(rgba, w, h, H, margin) {
    const n = 20 + 2 * margin, m = new Int8Array(n * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const c = look(rgba, w, h, H, x - margin, y - margin);
        m[y * n + x] = c ? name(c) : -1;
      }
    return (x, y) => {
      if (x % 1 || y % 1) {
        const c = look(rgba, w, h, H, x, y);
        return c ? name(c) : -1;
      }
      x += margin;
      y += margin;
      return x < 0 || y < 0 || x >= n || y >= n ? -1 : m[y * n + x];
    };
  }
  const shiftBy = (H, dx, dy) => times(H, [1, 0, dx, 0, 1, dy, 0, 0, 1]);

  // 4. Finding the board with no previous position. Any grid will do, even one
  // that is several rows out: the known pieces say where it really belongs.
  function candidates(rgba, w, h) {
    const list = [], m = Math.min(w, h), ox = (w - m) >> 1, oy = (h - m) >> 1;
    // The older searches expect a 400 pixel square.
    const n = 400, sq = new Uint8ClampedArray(n * n * 4), k = m / n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = 4 * (((y + 0.5) * k + oy | 0) * w + ((x + 0.5) * k + ox | 0)), j = 4 * (y * n + x);
        sq[j] = rgba[i];
        sq[j + 1] = rgba[i + 1];
        sq[j + 2] = rgba[i + 2];
      }
    const use = (q) => {
      if (!q) return;
      const H = fit([[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y], i) => [x, y, q[i][0] * k + ox, q[i][1] * k + oy, 1]));
      if (H) list.push(H);
    };
    const sheet = outline(rgba, w, h);
    if (sheet) list.push(...sheet);
    use(locate(sq, n, null));
    if (!list.length) use(paleBoard(sq, n));
    return list;
  }
  // Fit four straight sides around the largest sheet of white squares and pieces.
  function outline(rgba, w, h) {
    const s = 3, W = (w / s) | 0, HH = (h / s) | 0, mask = new Uint8Array(W * HH);
    for (let y = 0; y < HH; y++)
      for (let x = 0; x < W; x++) {
        const i = 4 * (y * s * w + x * s), r = rgba[i] / white[0], g = rgba[i + 1] / white[1], b = rgba[i + 2] / white[2];
        const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
        // Rows of pieces can cut the white area in two, so pieces count as board.
        const plain = lo > 0.55 && hi - lo < 0.2 * hi, tint = plain ? 0 : name([r, g, b]);
        mask[y * W + x] = plain ? 1 : tint > 0 && tint < 5 ? 2 : 0;
      }
    let best = null;
    const seen = new Uint8Array(W * HH), queue = new Int32Array(W * HH);
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] !== 1 || seen[i]) continue;
      let head = 0, size = 1;
      queue[0] = i;
      seen[i] = 1;
      while (head < size) {
        const p = queue[head++], x = p % W;
        // Step over grooves and thin pieces.
        for (const d of [1, -1, W, -W, 2, -2, 2 * W, -2 * W]) {
          const q = p + d;
          if (q < 0 || q >= mask.length || seen[q] || !mask[q] || Math.abs((q % W) - x) > 2) continue;
          seen[q] = 1;
          queue[size++] = q;
        }
      }
      if (!best || size > best.length) best = queue.slice(0, size);
    }
    if (!best || best.length < W * HH * 0.05) return null;
    // Convex hull of the sheet.
    const lo = new Int32Array(HH).fill(1e6), hi = new Int32Array(HH).fill(-1);
    for (const p of best) {
      const y = (p / W) | 0, x = p % W;
      if (x < lo[y]) lo[y] = x;
      if (x > hi[y]) hi[y] = x;
    }
    const pts = [];
    for (let y = 0; y < HH; y++) if (hi[y] >= 0) pts.push([lo[y], y], [hi[y], y]);
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => {
      const out = [];
      for (const p of list) {
        while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
        out.push(p);
      }
      return out.slice(0, -1);
    };
    const hull = [...half(pts), ...half(pts.slice().reverse())];
    // Merge hull edges by direction and keep the four longest sides.
    const sides = [];
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const edge = (p) => p[0] < 2 || p[1] < 2 || p[0] > W - 3 || p[1] > HH - 3;
      if (edge(a) && edge(b)) continue; // Cut off by the picture, not a side.
      const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const same = sides.find((s) => Math.abs(Math.atan2(Math.sin(t - s.t), Math.cos(t - s.t))) < 0.16);
      if (same) {
        same.len += len;
        if (len > same.long) (same.long = len), (same.t = t), (same.a = a), (same.b = b);
      } else sides.push({ t, len, long: len, a, b });
    }
    const four = sides.sort((a, b) => b.len - a.len).slice(0, 4).sort((a, b) => a.t - b.t);
    if (four.length < 4) return null;
    const meet = (p, q) => {
      const [x1, y1] = p.a, [x2, y2] = p.b, [x3, y3] = q.a, [x4, y4] = q.b;
      const d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      if (Math.abs(d) < 1e-6) return null;
      const a = x1 * y2 - y1 * x2, b = x3 * y4 - y3 * x4;
      return [((a * (x3 - x4) - (x1 - x2) * b) / d) * s, ((a * (y3 - y4) - (y1 - y2) * b) / d) * s];
    };
    const q = four.map((side, i) => meet(four[(i + 3) % 4], side));
    if (q.some((p) => !p)) return null;
    // Begin at the corner nearest the top left. The board has a white rim, and a
    // tilted view also shows its white front face.
    const first = q.reduce((m, p, i) => (p[0] + p[1] < q[m][0] + q[m][1] ? i : m), 0);
    const o = [0, 1, 2, 3].map((i) => q[(first + i) % 4]);
    return [0, 0.6, 1.1].map((skirt) =>
      fit([[-0.35, -0.35], [20.35, -0.35], [20.35, 20.35 + skirt], [-0.35, 20.35 + skirt]].map(([x, y], i) => [x, y, ...o[i], 1])),
    ).filter(Boolean);
  }
  function find(rgba, grey, w, h) {
    let best = null;
    const spins = [known.slice()];
    for (let k = 1; k < 4; k++) {
      const s = new Array(400);
      for (let i = 0; i < 400; i++) s[quarterTurn(i)] = spins[k - 1][i];
      spins.push(s);
    }
    const empty = known.filter(Boolean).length < 2;
    for (const H of candidates(rgba, w, h)) {
      const M = 12, at2 = reader(rgba, w, h, H, M);
      for (let k = 0; k < (empty ? 1 : 4); k++) {
        let top = { score: 0 };
        for (let dy = -10; dy <= 10; dy++)
          for (let dx = -10; dx <= 10; dx++) {
            const j = judge(at2, dx, dy, spins[k]);
            if (j.score > top.score) top = { ...j, dx, dy };
          }
        if (top.score > (best?.score ?? 0.3)) best = { ...top, k, H };
      }
    }
    if (!best) return null;
    // Turn the winning grid so that its axes match the match board.
    let H = shiftBy(best.H, best.dx, best.dy);
    const turn = [
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
      [0, -1, 20, 1, 0, 0, 0, 0, 1],
      [-1, 0, 20, 0, -1, 20, 0, 0, 1],
      [0, 1, 0, -1, 0, 20, 0, 0, 1],
    ][best.k];
    return times(H, turn);
  }

  // Fallback for a partial view: slide the pattern of played pieces over a small
  // colour map of the picture, at many sizes, angles and tilts.
  const views = [];
  function sweep(rgba, w, h, slice) {
    const inked = [], plain = [];
    known.forEach((k, i) => (k ? inked : plain).push([(i % 20) + 0.5, ((i / 20) | 0) + 0.5, k]));
    if (inked.length < 8) return [];
    // Spread the checks out, pieces first, so poor positions fail quickly.
    const mix = (list) => list.map((v, i) => [(i * 0.618034) % 1, v]).sort((a, b) => a[0] - b[0]).map((v) => v[1]);
    const A = mix(inked).slice(0, 90), B = mix(plain).slice(0, 50), spots = [];
    for (let i = 0; i < 90; i++) {
      if (A[i]) spots.push(A[i]);
      if (i % 2 && B[i >> 1]) spots.push(B[i >> 1]);
    }
    const q = Math.max(3, Math.round(Math.min(w, h) / 120)), W = (w / q) | 0, HH = (h / q) | 0;
    const map = new Uint8Array(W * HH);
    for (let y = 0; y < HH; y++)
      for (let x = 0; x < W; x++) {
        const i = 4 * ((y * q + (q >> 1)) * w + x * q + (q >> 1));
        map[y * W + x] = name([rgba[i] / white[0], rgba[i + 1] / white[1], rgba[i + 2] / white[2]]);
      }
    const m = Math.min(W, HH), f = m * 1.3;
    if (!views.length)
      for (const tilt of [0.15, 0.6])
        for (const size of [0.7, 0.95, 1.3])
          for (let a = 0; a < 24; a++) views.push([tilt, size, (a * Math.PI) / 12]);
    const u = new Float32Array(spots.length), v = u.slice(), z = u.slice();
    const found = [];
    // A third of the views per frame keeps the picture moving while it looks.
    for (let n = slice % 3; n < views.length; n += 3) {
      const [tilt, size, turn] = views[n];
      const c = Math.cos(turn), s = Math.sin(turn), ct = Math.cos(tilt), st = Math.sin(tilt);
      const depth = (20 * f) / (size * m);
      spots.forEach(([x, y], i) => {
        const X = (x - 10) * c - (y - 10) * s, Y = (x - 10) * s + (y - 10) * c;
        (u[i] = X), (v[i] = Y * ct), (z[i] = depth - Y * st);
      });
      const pace = (depth / f) * Math.max(1.6, (size * m) / 20 * 0.55);
      const rx = (W / 2 / f) * depth + 7, ry = (HH / 2 / f) * depth + 7;
      for (let ty = -ry; ty <= ry; ty += pace)
        for (let tx = -rx; tx <= rx; tx += pace) {
          let got = 0, most = 0, seen = 0;
          for (let i = 0; i < spots.length; i++) {
            const a = (((u[i] + tx) * f) / z[i] + W / 2) | 0, b = (((v[i] + ty) * f) / z[i] + HH / 2) | 0;
            if (a < 0 || b < 0 || a >= W || b >= HH) continue;
            const k = spots[i][2], p = map[b * W + a];
            seen++;
            if (k) (most += 3), (got += p === k ? 3 : -0.8);
            else (most += 1.5), (got += p === 0 ? 1.5 : -0.8);
            if (seen === 14 && got < most * 0.2) break;
            if (seen === 36 && got < most * 0.32) break;
          }
          if (seen < 40 || got < most * 0.4) continue;
          const score = (got / most) * Math.min(1, 0.7 + seen / 300);
          if (found.length === 10 && score <= found[9].score) continue;
          const H = times(
            [f * q, 0, (W / 2) * q, 0, f * q, (HH / 2) * q, 0, 0, 1],
            [c, -s, tx - 10 * c + 10 * s, s * ct, c * ct, ty - (10 * s + 10 * c) * ct, -s * st, -c * st, depth + (10 * s + 10 * c) * st],
          );
          // Keep the best of each neighbourhood.
          const mid = at(H, 10, 10);
          const near = found.findIndex((o) => Math.abs(o.turn - turn) < 0.6 && Math.hypot(o.mid[0] - mid[0], o.mid[1] - mid[1]) < 6 * q);
          if (near >= 0) {
            if (found[near].score >= score) continue;
            found.splice(near, 1);
          }
          found.push({ H, score, turn, mid });
          found.sort((a, b) => b.score - a.score);
          found.length = Math.min(found.length, 10);
        }
    }
    // Nudge the best few into place on the colour map.
    const rate = (H) => {
      let got = 0, most = 0;
      for (const [x, y, k] of spots)
        for (const [dx, dy] of [[-0.25, -0.25], [0.25, 0.25], [0.25, -0.25], [-0.25, 0.25]]) {
          const o = H[6] * (x + dx) + H[7] * (y + dy) + H[8];
          if (o < 0.05) return -1;
          const a = ((H[0] * (x + dx) + H[1] * (y + dy) + H[2]) / o / q) | 0, b = ((H[3] * (x + dx) + H[4] * (y + dy) + H[5]) / o / q) | 0;
          if (a < 0 || b < 0 || a >= W || b >= HH) continue;
          const p = map[b * W + a];
          if (k) (most += 3), (got += p === k ? 3 : -0.8);
          else (most += 1.5), (got += p === 0 ? 1.5 : -0.8);
        }
      return most < 150 ? -1 : got / most;
    };
    return found.slice(0, 5).map((o) => {
      let H = o.H, score = rate(H);
      const pin = [[4, 4], [16, 4], [16, 16], [4, 16]];
      let points = pin.map(([x, y]) => at(H, x, y));
      for (let reach = 8 * q / 3 * 1.5; reach > 0.8; reach *= 0.62)
        for (let turn = 0; turn < 2; turn++)
          for (const group of [[0, 1, 2, 3], [0, 1], [1, 2], [2, 3], [3, 0], [0], [1], [2], [3]])
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const next = points.map((p, i) => (group.includes(i) ? [p[0] + dx * reach, p[1] + dy * reach] : p));
              const G = fit(pin.map(([x, y], i) => [x, y, next[i][0], next[i][1], 1]));
              if (!G) continue;
              const s = rate(G);
              if (s > score) (score = s), (points = next), (H = G);
            }
      return { H, score };
    }).filter((o) => o.score > 0.5).sort((a, b) => b.score - a.score).slice(0, 2).map((o) => o.H);
  }

  // One camera frame in, one steady position out.
  function step(rgba, w, h, next = known) {
    setKnown(next);
    const pyr = pyramid(rgba, w, h), grey = pyr[0];
    let H = null, found = false;
    if (pose && frame && frame[0].w === w && frame[0].h === h) {
      H = motion(frame, pyr, pose);
      if (!sensible(H, w, h)) H = null;
    }
    const settle = (H, reach, rounds) => {
      const a = align(rgba, grey, H, reach, rounds);
      return { H: a.H, support: a.support, at: reader(rgba, w, h, a.H, 3) };
    };
    const carried = H;
    let state = H && settle(H, 0.4, 3), grade = state && judge(state.at);
    // A neighbouring row or column that fits better means the grid slipped.
    if (state) {
      let top = grade, move = null;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const j = judge(state.at, dx, dy);
          if (j.score > top.score + (j.ink < 12 ? 0.02 : 0.08)) (top = j), (move = [dx, dy]);
        }
      if (move) {
        state = settle(shiftBy(state.H, ...move), 0.4, 2);
        grade = judge(state.at);
      }
    }
    // Real positions score above 0.95 with nothing in the way, and wrong ones stay
    // under 0.8. A hand over the board lands in between: follow, but do not read.
    const over = (g, least) => g && g.score > least && (g.ink < 6 || g.hit > g.ink * least);
    const fine = (g) => over(g, 0.8), sureOf = (g) => over(g, 0.86);
    if (!fine(grade)) {
      // Searching costs more than following, so do it less while a hand hovers.
      const near = over(grade, 0.45);
      if (!near || bad === 6 || bad % 20 === 19) {
        const attempt = (F) => {
          if (!F || fine(grade) || !sensible(F, w, h)) return;
          let s = settle(F, 0.45, 4);
          s = settle(s.H, 0.3, 2);
          const g = judge(s.at);
          if (sureOf(g)) (state = s), (grade = g), (found = true);
        };
        // Take turns, so that no single frame waits for both searches.
        if (search % 4 === 0 || !known.some(Boolean)) attempt(find(rgba, grey, w, h));
        else sweep(rgba, w, h, search).forEach(attempt);
        search++;
      }
    }
    const good = fine(grade);
    frame = pyr;
    if (!good) {
      bad++;
      // Keep the last position through a moment of blur or a passing hand.
      const lasting = over(grade, 0.45) ? 90 : 8;
      if (state && bad < lasting) pose = state.H;
      else pose = null;
      if (bad === 1) search = 0;
      return { state: pose ? "unsure" : "lost", H: pose, score: grade?.score ?? 0 };
    }
    bad = 0;
    // When alignment barely disagrees with the measured motion, the difference is
    // noise. Splitting it keeps icons still.
    if (carried && !found) {
      const a = quadOf(carried), b = quadOf(state.H);
      const gap = Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
      const f = Math.min(1, 0.3 + gap / 6);
      if (f < 1)
        state.H = fit([[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y], i) =>
          [x, y, a[i][0] + (b[i][0] - a[i][0]) * f, a[i][1] + (b[i][1] - a[i][1]) * f, 1])) || state.H;
    }
    pose = state.H;
    learn(rgba, w, h, pose);
    return { state: "good", H: pose, score: grade.score, found, cells: tally(state.at) };
  }
  // Each square is a running vote over recent frames, so blur, glare and hands
  // fade out and squares out of view keep their last reading.
  function tally(at2) {
    const out = new Array(400);
    for (let i = 0; i < 400; i++) {
      const c = at2(i % 20, (i / 20) | 0);
      if (c >= 0) {
        for (let k = 0; k < 5; k++) votes[i * 5 + k] *= 0.8;
        looks[i] = looks[i] * 0.8 + 1;
        if (c < 5) votes[i * 5 + c] += 1;
      }
      let top = 0;
      for (let k = 1; k < 5; k++) if (votes[i * 5 + k] > votes[i * 5 + top]) top = k;
      const sure = looks[i] > 2.5 && votes[i * 5 + top] > looks[i] * 0.72;
      out[i] = sure ? top : known[i];
    }
    return out;
  }
  return { step, reset, corners: quadOf };
}
