// Power Play rules. Pure state with no page or camera access, so the page, the
// tests and the simulator all run the same code. Needs engine.js loaded first.
const power = (() => {
  const kinds = {
    dictate: { name: "Dictate", weight: 25, attack: true },
    freeze: { name: "Freeze", weight: 25, attack: true },
    shield: { name: "Shield", weight: 20 },
    steal: { name: "Steal", weight: 15, attack: true },
    reverse: { name: "Reverse", weight: 15 },
  };
  const defaults = { count: 6, slots: 2, rounds: 1 };
  let random = Math.random;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const covering = range(400).map(() => []);
  placements.forEach((m, k) => m.cells.forEach((i) => covering[i].push(k)));
  const seen = new Int32Array(placements.length);
  let stamp = 0;

  const quarter = (i) => (i % 20) * 20 + 19 - Math.floor(i / 20);
  // Where a square of the match board appears after n quarter turns.
  function toView(i, n) {
    for (let k = 0; k < n; k++) i = quarter(i);
    return i;
  }
  const apart = (i, j) =>
    Math.max(
      Math.abs((i % 20) - (j % 20)),
      Math.abs(Math.floor(i / 20) - Math.floor(j / 20)),
    );

  // Colours map to players. In a three-player game Green is shared: it has no
  // score or inventory, and nobody can attack it.
  function ownerOf(g, c) {
    if (g.players === 2) return (c - 1) % 2;
    return g.players === 3 && c === 4 ? null : c - 1;
  }
  const coloursOf = (g, p) => [1, 2, 3, 4].filter((c) => ownerOf(g, c) === p);
  const playerName = (g, p) => coloursOf(g, p).map((c) => names[c]).join(" + ");
  const usedBy = (g, c) => inventory(g.board, c).used;
  const squaresLeft = (g, c) => 89 - g.board.filter((v) => v === c).length;

  // Every placement the original rules allow. A first piece may use any free
  // starting corner, because families do not always sit in the printed order.
  function baseMoves(g, c) {
    const b = g.board,
      used = usedBy(g, c),
      starts = used.size ? gates(b, c) : corners.filter((i) => !b[i]);
    const shut = b.map((v, i) => v || edges[i].some((j) => b[j] === c));
    const out = [];
    stamp++;
    for (const s of starts)
      for (const k of covering[s]) {
        if (seen[k] === stamp) continue;
        seen[k] = stamp;
        const m = placements[k];
        if (!used.has(m.id) && !m.cells.some((i) => shut[i])) out.push(m);
      }
    return out;
  }
  const allows = (e, m) =>
    (!e?.dictate || m.id === e.dictate.piece) &&
    (!e?.freeze || !m.cells.includes(e.freeze.cell));
  const moves = (g, c = g.active) =>
    baseMoves(g, c).filter((m) => allows(g.effects[c], m));

  function randomKind() {
    let r = random() * Object.values(kinds).reduce((s, k) => s + k.weight, 0);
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
    const between = (a, b) => a + Math.floor(random() * (b - a + 1));
    while (count - cells.length >= 4) {
      const before = cells.length;
      tryAdd(() => {
        let x, y;
        do [x, y] = [between(2, 7), between(2, 7)];
        while (x + y < 7);
        return range(4).map((n) => toView(y * 20 + x, n));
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
  function create({ players = 4, ...options } = {}) {
    const g = {
      version: 1,
      options: { ...defaults, ...options },
      players,
      board: Array(400).fill(0),
      active: 1,
      dir: 1,
      turn: 0,
      sharedTurns: 0,
      activated: false,
      items: range(players).map(() => []),
      effects: {},
      ups: [],
      due: [],
      out: [],
      log: [],
      done: false,
    };
    g.ups = openingCells(g.options.count).map((cell) => ({
      cell,
      kind: randomKind(),
    }));
    return g;
  }
  function note(g, event) {
    g.log.push({ turn: g.turn, ...event });
    if (g.log.length > 40) g.log.shift();
    return event;
  }
  // Respawn where as many colours as possible could compete for the square.
  function respawn(g, avoid = []) {
    const ready = g.due.filter((t) => t <= g.turn).length;
    if (!ready) return;
    const reach = new Uint8Array(400);
    for (const c of [1, 2, 3, 4]) {
      if (g.out.includes(c) || ownerOf(g, c) === null) continue;
      const mine = new Set(baseMoves(g, c).flatMap((m) => m.cells));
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
      note(g, { type: "spawn", ...up });
    }
  }
  function begin(g, avoid) {
    const owner = ownerOf(g, g.active);
    g.activated = false;
    if (owner !== null) for (const item of g.items[owner]) item.ready = true;
    respawn(g, avoid);
    // The board can change between an attack and the reply. An effect that would
    // now remove the last legal move lapses instead of costing the turn.
    const e = g.effects[g.active];
    if (!e) return;
    for (const kind of ["freeze", "dictate"])
      if (e[kind] && !moves(g).length) {
        note(g, { type: "lapse", kind, to: g.active, ...e[kind] });
        delete e[kind];
      }
  }
  function advance(g, avoid) {
    g.turn++;
    for (let k = 0; k < 4; k++) {
      g.active = ((g.active - 1 + g.dir + 4) % 4) + 1;
      if (g.out.includes(g.active)) continue;
      if (baseMoves(g, g.active).length) return begin(g, avoid);
      g.out.push(g.active);
      note(g, { type: "out", to: g.active });
    }
    g.done = true;
  }
  // Moves are looked up again here, so nothing illegal can be committed.
  function place(g, cells, avoid = []) {
    if (g.done) return null;
    const c = g.active,
      key = String([...cells].sort((a, b) => a - b)),
      m = moves(g).find((m) => String(m.cells) === key);
    if (!m) return null;
    const owner = ownerOf(g, c),
      gained = [];
    m.cells.forEach((i) => (g.board[i] = c));
    delete g.effects[c];
    note(g, { type: "move", by: c, piece: m.id, cells: m.cells });
    const living = 4 - g.out.length;
    for (const up of g.ups.filter((u) => m.cells.includes(u.cell))) {
      g.ups.splice(g.ups.indexOf(up), 1);
      g.due.push(g.turn + 1 + living * g.options.rounds);
      const kept = owner !== null && g.items[owner].length < g.options.slots;
      if (kept) {
        g.items[owner].push({ kind: up.kind, ready: false });
        gained.push(up.kind);
      }
      note(g, { type: kept ? "collect" : "lost", by: c, kind: up.kind });
    }
    if (owner === null) g.sharedTurns++;
    advance(g, avoid);
    return { move: m, gained };
  }
  // For a player who gives up on finding a move. The colour stays in the game.
  function pass(g) {
    if (g.done) return;
    note(g, { type: "pass", by: g.active });
    delete g.effects[g.active];
    if (ownerOf(g, g.active) === null) g.sharedTurns++;
    advance(g);
  }

  const rivals = (g) => {
    const me = ownerOf(g, g.active);
    return [1, 2, 3, 4].filter(
      (c) => ownerOf(g, c) !== null && ownerOf(g, c) !== me,
    );
  };
  // Pieces a rival can be told to play, scarcest first.
  function dictateOptions(g, c) {
    if (g.out.includes(c) || g.effects[c]?.dictate) return [];
    const count = {};
    for (const m of moves(g, c)) count[m.id] = (count[m.id] || 0) + 1;
    return Object.entries(count)
      .map(([piece, n]) => ({ piece, n }))
      .sort((a, b) => a.n - b.n);
  }
  function freezeOptions(g, c) {
    if (g.out.includes(c) || g.effects[c]?.freeze || !usedBy(g, c).size)
      return [];
    const now = moves(g, c);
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
    return g.items[ownerOf(g, c)].map((item, index) => ({ ...item, index }));
  }
  const optionsFor = (g, kind, c) =>
    ({ dictate: dictateOptions, freeze: freezeOptions, steal: stealOptions })[
      kind
    ](g, c);
  // Why the active player cannot use an item now, or an empty string.
  function whyNot(g, index) {
    const owner = ownerOf(g, g.active);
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
      owner = ownerOf(g, by),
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
      return note(g, { type: "use", kind, by });
    }
    const theirs = g.items[ownerOf(g, target)];
    const guard = theirs.findIndex((i) => i.kind === "shield" && i.ready);
    if (guard >= 0) {
      theirs.splice(guard, 1);
      return note(g, { type: "blocked", kind, by, to: target });
    }
    if (kind === "steal") {
      const [item] = theirs.splice(steal, 1);
      g.items[owner].push({ kind: item.kind, ready: false });
      return note(g, { type: "use", kind, by, to: target, stolen: item.kind });
    }
    const effect = kind === "dictate" ? { by, piece } : { by, cell };
    (g.effects[target] ||= {})[kind] = effect;
    return note(g, { type: "use", kind, to: target, ...effect });
  }

  // Explain a rejected reading in terms of the physical piece on the table.
  function explain(g, cells) {
    const c = g.active,
      who = names[c],
      b = g.board;
    const id = cells.length <= 5 && ids[normal(cells.map(xy))];
    if (!id) return "Finish placing one " + who + " piece.";
    if (usedBy(g, c).has(id)) return who + " has already used that piece.";
    if (cells.some((i) => edges[i].some((j) => b[j] === c)))
      return "That piece shares an edge with " + who + ".";
    const starts = b.includes(c) ? gates(b, c) : corners;
    if (!cells.some((i) => starts.includes(i)))
      return b.includes(c)
        ? "That piece does not touch a " + who + " corner."
        : who + " must start in a corner square.";
    const e = g.effects[c];
    if (e?.dictate && e.dictate.piece !== id)
      return who + " must play the " + e.dictate.piece + " piece this turn.";
    if (e?.freeze && cells.includes(e.freeze.cell))
      return "That piece covers a frozen square.";
    return "Check that placement.";
  }
  // Compare a camera reading with the match. The phone may be held from any
  // side, so find the quarter turn that best agrees with the known pieces.
  function read(g, scan, hint = 0) {
    const known = range(400).filter((i) => g.board[i]);
    let turns = hint,
      least = Infinity;
    for (const n of known.length ? [0, 1, 2, 3].map((k) => (hint + k) % 4) : [hint]) {
      const wrong = known.filter((i) => scan[toView(i, n)] !== g.board[i]).length;
      if (wrong < least) [least, turns] = [wrong, n];
    }
    const b = range(400).map((i) => scan[toView(i, turns)]);
    const missing = known.filter((i) => b[i] !== g.board[i]);
    const added = range(400).filter((i) => b[i] && !g.board[i]);
    const base = { turns, missing, added, moves: [] };
    if (missing.length)
      return {
        ...base,
        // A poor match says nothing reliable about which way the phone faces.
        turns: missing.length > known.length * 0.3 ? hint : turns,
        state: "differs",
        text:
          missing.length > known.length * 0.3
            ? "This does not match the board from last turn."
            : "Some placed pieces look different. Check for hands or glare.",
      };
    if (!added.length) return { ...base, state: "same" };
    // Accept several turns at once if every new piece fits the turn order.
    const trial = JSON.parse(JSON.stringify(g)),
      found = [];
    let rest = added;
    while (rest.length && !trial.done) {
      const mine = rest.filter((i) => b[i] === trial.active);
      if (!mine.length)
        return {
          ...base,
          state: "wrong",
          text:
            names[b[rest[0]]] +
            " has moved, but it is " +
            names[trial.active] +
            "'s turn.",
        };
      const text = explain(trial, mine);
      if (!place(trial, mine, added))
        return { ...base, state: "wrong", text };
      found.push(mine);
      rest = rest.filter((i) => !mine.includes(i));
    }
    return rest.length
      ? { ...base, state: "wrong", text: "The game has already finished." }
      : { ...base, state: "moves", moves: found };
  }
  function standings(g) {
    const rows = range(g.players).map((p) => ({
      player: p,
      name: playerName(g, p),
      colours: coloursOf(g, p),
      left: coloursOf(g, p).reduce((s, c) => s + squaresLeft(g, c), 0),
    }));
    const best = Math.min(...rows.map((r) => r.left));
    return { rows, winners: rows.filter((r) => r.left === best) };
  }
  return {
    kinds, defaults, create, place, pass, activate, whyNot, rivals, moves,
    baseMoves, optionsFor, ownerOf, coloursOf, playerName, squaresLeft, usedBy,
    toView, read, standings,
    seed: (fn) => (random = fn),
  };
})();
