// The match base that every table mode shares: turn order, legal placements,
// camera readings, passing and scores. A mode adds its own rules through hooks.
// No page, camera or network access. Needs engine.js loaded first.
//
//   const mine = defineMode({
//     id, name, blurb,
//     setup(g, options)        add your own fields to a new match
//     allows(g, c, m)          false to forbid a placement that is legal in Blokus
//     why(g, c, piece, cells)  the reason to show when allows() said no
//     placed(g, { c, owner, cells, living })   after a piece lands
//     passed(g, c)             after a colour passes
//     turn(g, avoid)           a new turn starts
//     act(g, input)            the active player does something; return an event
//                              or { error }. Rooms, undo and sync use this.
//     reply(g, player, input)  a player answers something out of turn
//     fix(g, c, piece, cells)  an action that would make a refused piece legal:
//                              { label, input }, offered next to the reason
//     shared(g)                who plays the shared colour, if not by rotation
//     players, best            player counts offered, and the usual one
//     hide(g, mine)            remove what other phones must not see
//   });
//
// Match state must stay plain JSON. Rooms save it, send it and restore it whole.
const modes = {};
let matchRandom = Math.random;
const defineMode = (() => {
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
  // Colours map to players. In a three-player game Green is shared and unscored.
  function ownerOf(g, c) {
    if (g.players === 2) return (c - 1) % 2;
    return g.players === 3 && c === 4 ? null : c - 1;
  }
  const coloursOf = (g, p) => [1, 2, 3, 4].filter((c) => ownerOf(g, c) === p);
  const playerName = (g, p) => coloursOf(g, p).map((c) => names[c]).join(" + ");
  const usedBy = (g, c) => inventory(g.board, c).used;
  const squaresLeft = (g, c) => 89 - g.board.filter((v) => v === c).length;
  const copy = (g) => JSON.parse(JSON.stringify(g));
  // Every event is numbered, so each phone can tell which ones are new.
  function note(g, event) {
    g.log.push({ n: ++g.notes, turn: g.turn, ...event });
    if (g.log.length > 40) g.log.shift();
    return g.log.at(-1);
  }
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

  return function define(def) {
    const moves = (g, c = g.active) =>
      baseMoves(g, c).filter((m) => !def.allows || def.allows(g, c, m));

    function create({ players = 4, ...options } = {}) {
      const g = {
        mode: def.id,
        players,
        board: Array(400).fill(0),
        active: 1,
        dir: 1,
        turn: 0,
        sharedTurns: 0,
        out: [],
        log: [],
        notes: 0,
        done: false,
      };
      def.setup?.(g, options);
      return g;
    }
    function advance(g, avoid) {
      g.turn++;
      for (let k = 0; k < 4; k++) {
        g.active = ((g.active - 1 + g.dir + 4) % 4) + 1;
        if (g.out.includes(g.active)) continue;
        if (baseMoves(g, g.active).length) return def.turn?.(g, avoid);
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
      const owner = ownerOf(g, c);
      m.cells.forEach((i) => (g.board[i] = c));
      note(g, { type: "move", by: c, piece: m.id, cells: m.cells });
      def.placed?.(g, { c, owner, cells: m.cells, living: 4 - g.out.length });
      if (owner === null) g.sharedTurns++;
      advance(g, avoid);
      return m;
    }
    // For a player who gives up on finding a move. The colour stays in.
    function pass(g) {
      if (g.done) return;
      note(g, { type: "pass", by: g.active });
      def.passed?.(g, g.active);
      if (ownerOf(g, g.active) === null) g.sharedTurns++;
      advance(g, []);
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
      return def.why?.(g, c, id, cells) || "Check that placement.";
    }
    // Compare a camera reading with the match. The phone may be held from any
    // side, so find the quarter turn that best agrees with the known pieces.
    function read(g, scan, hint = 0) {
      const known = range(400).filter((i) => g.board[i]);
      let turns = hint,
        least = Infinity;
      for (const n of known.length ? range(4).map((k) => (hint + k) % 4) : [hint]) {
        const wrong = known.filter((i) => scan[toView(i, n)] !== g.board[i]).length;
        if (wrong < least) [least, turns] = [wrong, n];
      }
      const b = range(400).map((i) => scan[toView(i, turns)]);
      const missing = known.filter((i) => b[i] !== g.board[i]);
      const added = range(400).filter((i) => b[i] && !g.board[i]);
      const base = { turns, missing, added, moves: [] };
      if (missing.length) {
        const lost = missing.length > known.length * 0.3;
        return {
          ...base,
          // A poor match says nothing reliable about which way the phone faces.
          turns: lost ? hint : turns,
          state: "differs",
          text: lost
            ? "This does not match the board from last turn."
            : "Some placed pieces look different. Check for hands or glare.",
        };
      }
      if (!added.length) return { ...base, state: "same" };
      // Accept several turns at once if every new piece fits the turn order.
      const trial = copy(g),
        found = [];
      let rest = added;
      while (rest.length && !trial.done) {
        const mine = rest.filter((i) => b[i] === trial.active);
        if (!mine.length)
          return {
            ...base,
            state: "wrong",
            text:
              names[b[rest[0]]] + " has moved, but it is " +
              names[trial.active] + "'s turn.",
          };
        const text = explain(trial, mine);
        if (!place(trial, mine, added)) {
          const id = !found.length && mine.length <= 5 && ids[normal(mine.map(xy))];
          const fix = id && baseMoves(g, g.active).some((m) => String(m.cells) === String(mine))
            ? def.fix?.(g, g.active, id, mine) : null;
          return { ...base, state: "wrong", text, fix };
        }
        found.push(mine);
        rest = rest.filter((i) => !mine.includes(i));
      }
      return rest.length
        ? { ...base, state: "wrong", text: "The game has already finished." }
        : { ...base, state: "moves", moves: found };
    }
    // The player who places for a colour now, including the shared one.
    const playerFor = (g, c = g.active) =>
      ownerOf(g, c) ?? def.shared?.(g) ?? g.sharedTurns % 3;
    const mode = {
      ...def, create, place, pass, moves, read, note, copy,
      baseMoves, ownerOf, coloursOf, playerName, squaresLeft, usedBy, toView,
      standings, playerFor,
      reply: (g, p, input) => def.reply?.(g, p, input) ?? { error: "Nothing to answer." },
      act: (g, input) => def.act?.(g, input) ?? { error: "Nothing to do." },
      // What a phone that controls these players may see.
      view(g, mine) {
        const v = copy(g);
        def.hide?.(v, mine);
        return v;
      },
    };
    return (modes[def.id] = mode);
  };
})();
