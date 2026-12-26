// Power Play rules, as hooks on the shared match base in rules.js.
const power = (() => {
  const kinds = {
    dictate: { name: "Dictate", weight: 25, attack: true },
    freeze: { name: "Freeze", weight: 25, attack: true },
    shield: { name: "Shield", weight: 20 },
    steal: { name: "Steal", weight: 15, attack: true },
    reverse: { name: "Reverse", weight: 15 },
  };
  const defaults = { count: 6, slots: 2, rounds: 1 };
  const pick = (list) => list[Math.floor(matchRandom() * list.length)];
  const pieceName = (id) =>
    ({ 1: "single square", 2: "two-square piece" })[id] || id + " piece";
  const apart = (i, j) =>
    Math.max(
      Math.abs((i % 20) - (j % 20)),
      Math.abs(Math.floor(i / 20) - Math.floor(j / 20)),
    );

  const allows = (e, m) =>
    (!e?.dictate || m.id === e.dictate.piece) &&
    (!e?.freeze || !m.cells.includes(e.freeze.cell));
  function randomKind() {
    let r = matchRandom() * Object.values(kinds).reduce((s, k) => s + k.weight, 0);
    for (const [id, k] of Object.entries(kinds)) if ((r -= k.weight) < 0) return id;
    return "dictate";
  }
  // Opening squares come in sets of four quarter turns, so each starting corner
  // sees the same layout. Any remainder sits around the centre.
  function openingCells(count) {
    for (let t = 0; t < 50; t++) {
      const cells = layout(count);
      if (cells.length === count) return cells;
    }
    return layout(count);
  }
  function layout(count) {
    const cells = [];
    const free = (set) =>
      set.every(
        (i, k) =>
          cells.every((j) => apart(i, j) >= 3) &&
          set.slice(k + 1).every((j) => apart(i, j) >= 3),
      );
    const tryAdd = (make) => {
      for (let t = 0; t < 400; t++) {
        const set = make();
        if (free(set)) return cells.push(...set);
      }
    };
    const between = (a, b) => a + Math.floor(matchRandom() * (b - a + 1));
    while (count - cells.length >= 4) {
      const before = cells.length;
      tryAdd(() => {
        let x, y;
        do [x, y] = [between(2, 7), between(2, 7)];
        while (x + y < 7);
        return range(4).map((n) => base.toView(y * 20 + x, n));
      });
      if (cells.length === before) break;
    }
    while (count - cells.length >= 2) {
      const before = cells.length;
      tryAdd(() => {
        const i = between(8, 11) * 20 + between(8, 11);
        return [i, 399 - i];
      });
      if (cells.length === before) break;
    }
    if (count - cells.length === 1)
      tryAdd(() => [between(8, 11) * 20 + between(8, 11)]);
    return cells;
  }
  // Respawn where as many colours as possible could compete for the square.
  function respawn(g, avoid = []) {
    const ready = g.due.filter((t) => t <= g.turn).length;
    if (!ready) return;
    const reach = new Uint8Array(400);
    for (const c of [1, 2, 3, 4]) {
      if (g.out.includes(c) || base.ownerOf(g, c) === null) continue;
      const mine = new Set(base.baseMoves(g, c).flatMap((m) => m.cells));
      for (const i of mine) reach[i]++;
    }
    for (let k = 0; k < ready; k++) {
      const open = range(400).filter(
        (i) =>
          reach[i] &&
          !g.board[i] &&
          !corners.includes(i) &&
          !avoid.includes(i) &&
          g.ups.every((u) => apart(u.cell, i) >= 3),
      );
      if (!open.length) return;
      const best = Math.min(2, Math.max(...open.map((i) => reach[i])));
      const cell = pick(open.filter((i) => reach[i] >= best));
      const up = { cell, kind: randomKind() };
      g.ups.push(up);
      g.due.splice(
        g.due.findIndex((t) => t <= g.turn),
        1,
      );
      base.note(g, { type: "spawn", ...up });
    }
  }
  function begin(g, avoid) {
    const owner = base.ownerOf(g, g.active);
    g.activated = false;
    if (owner !== null) for (const item of g.items[owner]) item.ready = true;
    respawn(g, avoid);
    // The board can change between an attack and the reply. An effect that would
    // now remove the last legal move lapses instead of costing the turn.
    const e = g.effects[g.active];
    if (!e) return;
    for (const kind of ["freeze", "dictate"])
      if (e[kind] && !base.moves(g).length) {
        base.note(g, { type: "lapse", kind, to: g.active, ...e[kind] });
        delete e[kind];
      }
  }
  function collect(g, { c, owner, cells, living }) {
    delete g.effects[c];
    for (const up of g.ups.filter((u) => cells.includes(u.cell))) {
      g.ups.splice(g.ups.indexOf(up), 1);
      g.due.push(g.turn + 1 + living * g.options.rounds);
      const kept = owner !== null && g.items[owner].length < g.options.slots;
      if (kept) g.items[owner].push({ kind: up.kind, ready: false });
      base.note(g, { type: kept ? "collect" : "lost", by: c, kind: up.kind });
    }
  }

  const rivals = (g) => {
    const me = base.ownerOf(g, g.active);
    return [1, 2, 3, 4].filter(
      (c) => base.ownerOf(g, c) !== null && base.ownerOf(g, c) !== me,
    );
  };
  // Pieces a rival can be told to play, scarcest first. Pieces under four
  // squares are protected: forcing those out early proved far too strong.
  function dictateOptions(g, c) {
    if (g.out.includes(c) || g.effects[c]?.dictate) return [];
    const count = {};
    for (const m of base.moves(g, c))
      if (m.cells.length >= 4) count[m.id] = (count[m.id] || 0) + 1;
    return Object.entries(count)
      .map(([piece, n]) => ({ piece, n }))
      .sort((a, b) => a.n - b.n);
  }
  function freezeOptions(g, c) {
    if (g.out.includes(c) || g.effects[c]?.freeze || !base.usedBy(g, c).size)
      return [];
    const now = base.moves(g, c);
    return gates(g.board, c)
      .map((cell) => ({
        cell,
        left: now.filter((m) => !m.cells.includes(cell)).length,
        total: now.length,
      }))
      .filter((o) => o.left && o.left < o.total)
      .sort((a, b) => a.left - b.left);
  }
  function stealOptions(g, c) {
    return g.items[base.ownerOf(g, c)].map((item, index) => ({ ...item, index }));
  }
  const optionsFor = (g, kind, c) =>
    ({ dictate: dictateOptions, freeze: freezeOptions, steal: stealOptions })[
      kind
    ](g, c);
  // Why the active player cannot use an item now, or an empty string.
  function whyNot(g, index) {
    const owner = base.ownerOf(g, g.active);
    const item = owner === null ? null : g.items[owner][index];
    if (g.done || !item) return "Nothing to use.";
    if (item.kind === "shield")
      return "Shield works by itself. It blocks the next attack on you.";
    if (!item.ready) return "Ready on your next turn.";
    if (g.activated) return "One ability per turn.";
    if (
      kinds[item.kind].attack &&
      !rivals(g).some((c) => optionsFor(g, item.kind, c).length)
    )
      return "No valid target right now.";
    return "";
  }
  function activate(g, index, { target, piece, cell, steal } = {}) {
    const error = whyNot(g, index);
    if (error) return { error };
    const by = g.active,
      owner = base.ownerOf(g, by),
      { kind } = g.items[owner][index];
    if (kinds[kind].attack) {
      const valid =
        rivals(g).includes(target) &&
        optionsFor(g, kind, target).some((o) =>
          kind === "dictate"
            ? o.piece === piece
            : kind === "freeze"
              ? o.cell === cell
              : o.index === steal,
        );
      if (!valid) return { error: "Choose a valid target." };
    }
    g.items[owner].splice(index, 1);
    g.activated = true;
    if (kind === "reverse") {
      g.dir *= -1;
      return base.note(g, { type: "use", kind, by });
    }
    const theirs = g.items[base.ownerOf(g, target)];
    const guard = theirs.findIndex((i) => i.kind === "shield" && i.ready);
    if (guard >= 0) {
      theirs.splice(guard, 1);
      return base.note(g, { type: "blocked", kind, by, to: target });
    }
    if (kind === "steal") {
      const [item] = theirs.splice(steal, 1);
      g.items[owner].push({ kind: item.kind, ready: false });
      return base.note(g, { type: "use", kind, by, to: target, stolen: item.kind });
    }
    const effect = kind === "dictate" ? { by, piece } : { by, cell };
    (g.effects[target] ||= {})[kind] = effect;
    return base.note(g, { type: "use", kind, to: target, ...effect });
  }

  // Other phones see how many abilities a rival holds, but not which.
  function hide(g, mine) {
    g.items = g.items.map((list, p) =>
      mine.includes(p) ? list : list.map(({ ready }) => ({ kind: null, ready })),
    );
    const theirs = (c) => c && !mine.includes(base.ownerOf(g, c));
    for (const e of g.log) {
      if (["collect", "lost"].includes(e.type) && theirs(e.by)) e.kind = null;
      if (e.kind === "steal" && theirs(e.by) && theirs(e.to)) e.stolen = null;
    }
  }
  const base = defineMode({
    id: "power",
    name: "Power Play",
    blurb: "Cover icons to win abilities. Use them on your rivals.",
    setup(g, options) {
      g.options = { ...defaults, ...options };
      Object.assign(g, { activated: false, effects: {}, due: [] });
      g.items = range(g.players).map(() => []);
      g.ups = openingCells(g.options.count).map((cell) => ({
        cell,
        kind: randomKind(),
      }));
    },
    allows: (g, c, m) => allows(g.effects[c], m),
    why(g, c, id, cells) {
      const e = g.effects[c];
      if (e?.dictate && e.dictate.piece !== id)
        return names[c] + " must play the " + pieceName(e.dictate.piece) + " this turn.";
      if (e?.freeze && cells.includes(e.freeze.cell))
        return "That piece covers a frozen square.";
    },
    placed: collect,
    passed: (g, c) => delete g.effects[c],
    turn: begin,
    act: (g, { index, ...how }) => activate(g, index, how),
    hide,
  });
  return Object.assign(base, {
    kinds, defaults, pieceName, activate, whyNot, rivals, optionsFor,
    seed: (fn) => (matchRandom = fn),
  });
})();
