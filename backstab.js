// Backstab: normal Blokus with politics on top. Placement, turn order and scoring
// never change. Blocking rivals earns coins, coins buy dirty tricks, and truces
// pay only if both sides keep them.
const backstab = (() => {
  const prices = { claim: 1, squeeze: 4, bounty: 2, hijack: 2, swap: 1 };
  const pay = { block: 1, mission: 3, loyal: 2, loot: 2 };
  const ROUNDS = 3; // How many turns each side must keep a truce.
  const HOME = 5; // Size of a home corner.
  const colour = (p) => p + 1; // Three or four players, so one colour each.
  const everyone = (g) => range(g.players);
  const alive = (g, p) => !g.out.includes(colour(p));
  const others = (g, p) => everyone(g).filter((q) => q !== p && alive(g, q));
  const pick = (list) => list[Math.floor(matchRandom() * list.length)];
  const pairKey = (a, b) => [a, b].sort().join("-");
  const earn = (g, p, n) => (g.coins[p] += n);

  // Open corners that a colour could really use, so they are worth fighting over.
  function openCorners(board, c) {
    if (!board.includes(c)) return [];
    const usable = new Set();
    for (const m of base.baseMoves({ board }, c)) for (const i of m.cells) usable.add(i);
    return gates(board, c).filter((i) => usable.has(i));
  }
  const homeCorner = (g, p) => corners.find((i) => g.board[i] === colour(p));
  const inHome = (g, p, i) => {
    const k = homeCorner(g, p);
    return k !== undefined && Math.abs((i % 20) - (k % 20)) < HOME &&
      Math.abs(((i / 20) | 0) - ((k / 20) | 0)) < HOME;
  };

  // What the active colour may not cover, beyond the normal rules. Asked for
  // thousands of placements, so it is worked out once per turn.
  const cache = new WeakMap();
  function limits(g, c) {
    const key = [g.turn, g.notes, c].join();
    let now = cache.get(g);
    if (now?.key === key) return now;
    const p = base.playerFor(g, c);
    const claimed = new Set(g.claims.filter((k) => k.by !== p).map((k) => k.cell));
    // A truce covers your own colour only. Green can still do the dirty work.
    const friend = base.ownerOf(g, c) === null ? null : ally(g, p);
    const safe = new Set(friend === null ? [] : gates(g.board, colour(friend)));
    now = { key, claimed, safe, small: !!g.squeezed[c] };
    cache.set(g, now);
    return now;
  }
  const ally = (g, p) =>
    g.truce?.pair.includes(p) ? g.truce.pair.find((q) => q !== p) : null;
  function allows(g, c, m) {
    const l = limits(g, c);
    return !(l.small && m.cells.length > 3) && !m.cells.some((i) => l.claimed.has(i) || l.safe.has(i));
  }
  function why(g, c, id, cells) {
    const l = limits(g, c);
    if (l.small && cells.length > 3) return names[c] + " is squeezed: three squares or fewer.";
    if (cells.some((i) => l.claimed.has(i))) return "That square is claimed.";
    if (cells.some((i) => l.safe.has(i)))
      return "That breaks your truce with " + names[colour(ally(g, base.playerFor(g, c)))] + ".";
  }
  // Betrayal happens on the board: place the piece, then own up to it.
  function fix(g, c, id, cells) {
    const l = limits(g, c);
    if ((l.small && cells.length > 3) || cells.some((i) => l.claimed.has(i))) return null;
    if (!cells.some((i) => l.safe.has(i))) return null;
    return {
      label: "Backstab " + names[colour(ally(g, base.playerFor(g, c)))],
      input: { do: "backstab" },
    };
  }

  // Secret missions.
  const missions = {
    hunt: { text: (m) => "Block " + names[colour(m.target)] + " twice.", need: 2, target: true },
    invade: { text: (m) => "Place a piece in " + names[colour(m.target)] + "'s home corner.", target: true },
    wedge: { text: () => "Place one piece that touches two other colours." },
    split: { text: () => "Block two rivals in a single turn." },
    traitor: { text: () => "Break a truce." },
    loyal: { text: () => "Keep a truce to the end." },
  };
  const missionText = (m) => missions[m.id].text(m);
  function deal(g, p) {
    const last = g.missions[p]?.id,
      rivals = others(g, p);
    let ids = Object.keys(missions).filter((id) => id !== last);
    if (rivals.length < 2) ids = ids.filter((id) => ["hunt", "invade", "wedge"].includes(id));
    const id = pick(ids);
    g.missions[p] = { id, done: 0, need: missions[id].need || 1, ...(missions[id].target ? { target: pick(rivals.length ? rivals : [(p + 1) % g.players]) } : {}) };
  }
  function advance(g, p, id, target) {
    const m = g.missions[p];
    if (!m || m.id !== id || (missions[id].target && m.target !== target)) return;
    if (++m.done < m.need) return;
    earn(g, p, pay.mission);
    base.note(g, { type: "mission", by: colour(p), text: missionText(m) });
    deal(g, p);
  }

  function placed(g, { c, owner, cells }) {
    const p = base.playerFor(g, c),
      before = g.board.slice();
    cells.forEach((i) => (before[i] = 0));
    const hit = everyone(g).filter(
      (q) => q !== p && colour(q) !== c && openCorners(before, colour(q)).some((i) => cells.includes(i)),
    );
    if (hit.length) {
      earn(g, p, hit.length * pay.block);
      base.note(g, { type: "block", by: colour(p), via: c, to: hit.map(colour), coins: hit.length });
      for (const q of hit) {
        const won = g.bounties.filter((b) => b.on === q && b.by !== p);
        if (won.length) {
          const coins = won.reduce((s, b) => s + b.coins, 0);
          earn(g, p, coins);
          g.bounties = g.bounties.filter((b) => !won.includes(b));
          base.note(g, { type: "paid", by: colour(p), to: colour(q), coins });
        }
        advance(g, p, "hunt", q);
      }
      if (hit.length > 1) advance(g, p, "split");
    }
    if (owner !== null) {
      const touched = new Set(cells.flatMap((i) => edges[i].map((j) => g.board[j])).filter((k) => k && k !== c));
      if (touched.size > 1) advance(g, p, "wedge");
      for (const q of others(g, p)) if (cells.some((i) => inHome(g, q, i))) advance(g, p, "invade", q);
    }
    g.claims = g.claims.filter((k) => !cells.includes(k.cell));
    spent(g, c);
  }
  // Effects that end when a colour has had its turn.
  function spent(g, c) {
    const owner = base.ownerOf(g, c);
    if (owner === null) g.hijack = null;
    else g.claims = g.claims.filter((k) => k.by !== owner || k.turn === g.turn);
    // Nobody can be squeezed two turns running.
    g.rested[c] = !g.squeezed[c];
    delete g.squeezed[c];
  }
  function endTruce(g, type) {
    const { pair } = g.truce;
    g.lastPair = pairKey(...pair);
    g.truce = null;
    base.note(g, { type, by: colour(pair[0]), to: colour(pair[1]) });
    if (type !== "kept") return;
    for (const p of pair) {
      earn(g, p, pay.loyal);
      advance(g, p, "loyal");
    }
  }
  function turn(g) {
    const c = g.active,
      owner = base.ownerOf(g, c);
    g.used = g.asked = false;
    if (g.offer && g.offer.from === owner) g.offer = null;
    // Settle anything that involves a player who is out.
    if (g.truce && (g.turn >= g.truce.until || g.truce.pair.some((p) => !alive(g, p)))) endTruce(g, "kept");
    if (g.offer && !(alive(g, g.offer.from) && alive(g, g.offer.to))) g.offer = null;
    g.claims = g.claims.filter((k) => alive(g, k.by));
    for (const b of g.bounties.filter((b) => !alive(g, b.on))) earn(g, b.by, b.coins);
    g.bounties = g.bounties.filter((b) => alive(g, b.on));
    if (g.hijack && g.out.includes(4)) {
      earn(g, g.hijack.by, g.hijack.paid);
      g.hijack = null;
    }
    for (const p of everyone(g)) {
      const m = g.missions[p];
      const stuck = (m.target !== undefined && !alive(g, m.target)) ||
        (["split", "traitor", "loyal"].includes(m.id) && others(g, p).length < 2);
      if (stuck && alive(g, p)) deal(g, p);
    }
    // No trick or truce may ever cost someone their last legal move.
    const stuck = () => !base.moves(g).length;
    if (stuck() && g.squeezed[c]) lapse(g, "squeeze", () => delete g.squeezed[c]);
    if (stuck() && g.claims.length) lapse(g, "claim", () => (g.claims = []));
    if (stuck() && g.truce) endTruce(g, "void");
  }
  function lapse(g, kind, undo) {
    undo();
    base.note(g, { type: "lapse", kind, to: g.active });
  }

  // Tricks. Each list holds only choices that leave everyone a legal move.
  function options(g, kind) {
    const p = base.ownerOf(g, g.active);
    if (p === null) return [];
    if (kind === "squeeze")
      return others(g, p).filter((q) => {
        const c = colour(q);
        return !g.squeezed[c] && g.rested[c] !== false && base.moves(g, c).some((m) => m.cells.length <= 3);
      });
    if (kind === "bounty") return others(g, p).filter((q) => others(g, q).some((r) => r !== p));
    if (kind === "hijack")
      return g.players === 3 && !g.out.includes(4) && !g.hijack && base.playerFor(g, 4) !== p && g.board.includes(4) ? [p] : [];
    if (kind === "claim") {
      const cells = new Set(everyone(g).filter((q) => alive(g, q)).flatMap((q) => openCorners(g.board, colour(q))));
      g.claims.forEach((k) => cells.delete(k.cell));
      const rivals = others(g, p).map((q) => base.moves(g, colour(q)));
      return [...cells].filter((i) => rivals.every((l) => l.some((m) => !m.cells.includes(i))));
    }
    if (kind === "truce")
      return g.truce || g.offer || g.asked ? [] : others(g, p).filter((q) => others(g, p).length < 2 || pairKey(p, q) !== g.lastPair);
    return [];
  }
  const cost = (g, p, kind) => (g.revenge[p] && kind !== "swap" ? 0 : prices[kind]);
  function whyNot(g, kind) {
    const p = base.ownerOf(g, g.active);
    if (g.done || p === null) return "Not on this turn.";
    if (kind === "truce")
      return g.truce ? "One truce at a time." : g.asked || g.offer ? "One offer per turn."
        : options(g, kind).length ? "" : "You two need a break first.";
    if (kind !== "swap" && g.used) return "One trick per turn.";
    if (g.coins[p] < cost(g, p, kind)) return "Not enough coins.";
    return kind === "swap" || options(g, kind).length ? "" : "No valid target right now.";
  }
  function act(g, input) {
    const by = g.active,
      p = base.ownerOf(g, by),
      kind = input.do;
    if (kind === "backstab") {
      const friend = p === null ? null : ally(g, p);
      if (friend === null) return { error: "You have no truce to break." };
      const coins = Math.min(pay.loot, g.coins[friend]);
      g.coins[friend] -= coins;
      earn(g, p, coins);
      g.lastPair = pairKey(p, friend);
      g.truce = null;
      g.revenge[friend] = true;
      const event = base.note(g, { type: "backstab", by, to: colour(friend), coins });
      advance(g, p, "traitor");
      return event;
    }
    if (!(kind in prices) && kind !== "truce") return { error: "Unknown trick." };
    const error = whyNot(g, kind);
    if (error) return { error };
    const { target, cell } = input;
    if (kind === "claim" ? !options(g, kind).includes(cell) : !["hijack", "swap"].includes(kind) && !options(g, kind).includes(target))
      return { error: "Choose a valid target." };
    if (kind === "truce") {
      g.asked = true;
      g.offer = { from: p, to: target };
      return base.note(g, { type: "offer", by, to: colour(target) });
    }
    const paid = cost(g, p, kind);
    g.coins[p] -= paid;
    if (kind === "swap") {
      deal(g, p);
      return base.note(g, { type: "swap", by });
    }
    g.used = true;
    g.revenge[p] = false;
    if (kind === "claim") g.claims.push({ cell, by: p, turn: g.turn });
    if (kind === "squeeze") g.squeezed[colour(target)] = by;
    if (kind === "bounty") g.bounties.push({ on: target, by: p, coins: prices.bounty });
    if (kind === "hijack") g.hijack = { by: p, paid };
    return base.note(g, { type: "trick", kind, by, ...(target === undefined ? {} : { to: colour(target) }) });
  }
  // The other player answers a truce whenever they like, even out of turn.
  function reply(g, player, { yes }) {
    if (!g.offer || g.offer.to !== player || g.done) return { error: "That offer has gone." };
    const { from } = g.offer;
    g.offer = null;
    if (!yes) return base.note(g, { type: "refused", by: colour(player), to: colour(from) });
    const living = 4 - g.out.length;
    g.truce = { pair: [from, player], until: g.turn + ROUNDS * living };
    const event = base.note(g, { type: "truce", by: colour(from), to: colour(player) });
    // Peace that would leave the current player nowhere to go ends at once.
    if (!base.moves(g).length) endTruce(g, "void");
    return event;
  }

  const base = defineMode({
    id: "backstab",
    name: "Backstab",
    blurb: "Normal Blokus, plus coins, truces and betrayal.",
    players: [3, 4],
    best: 3,
    setup(g) {
      Object.assign(g, {
        coins: everyone(g).map(() => 1),
        revenge: everyone(g).map(() => false),
        missions: [],
        claims: [],
        bounties: [],
        squeezed: {},
        rested: {},
        truce: null,
        offer: null,
        lastPair: null,
        hijack: null,
        used: false,
        asked: false,
      });
      everyone(g).forEach((p) => deal(g, p));
    },
    shared: (g) => g.hijack?.by,
    allows, why, fix, placed, turn, act, reply,
    passed: spent,
    hide: (g, mine) => (g.missions = g.missions.map((m, p) => (mine.includes(p) ? m : null))),
  });
  return Object.assign(base, {
    prices, pay, ROUNDS, HOME, options, whyNot, cost, ally, missionText, openCorners,
    // Squares a truce protects from the active colour.
    guarded: (g) => [...limits(g, g.active).safe],
    roundsLeft: (g) => (g.truce ? Math.max(1, Math.ceil((g.truce.until - g.turn) / (4 - g.out.length))) : 0),
  });
})();
