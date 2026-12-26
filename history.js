// Records every match, move by move, whatever its mode. room.js feeds it as the
// match changes; table.js plays it back. Recordings stay on this phone.
const matchLog = (() => {
  const LIVE = "corner-lens-recording-1",
    DONE = "corner-lens-games-1",
    KEEP = 20;
  const load = (key, empty) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? empty;
    } catch {
      return empty;
    }
  };
  const store = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  };
  let tape = load(LIVE, null);
  // One step holds the whole match at that moment, so replay never has to rerun
  // rules or chance. The board packs into 400 characters.
  const pack = (g, events) => ({ ...g, board: g.board.join(""), log: events });
  const unpack = (step) => ({ ...step.g, board: [...step.g.board].map(Number) });
  const step = (g, events) => ({ at: Date.now(), g: pack(g, events) });

  function begin(id, modeId, g) {
    if (tape?.id === id) return;
    finish();
    tape = { id, modeId, players: g.players, steps: [step(g, [])] };
    store(LIVE, tape);
  }
  function add(g, events) {
    if (!tape) return;
    tape.steps.push(step(g, events));
    store(LIVE, tape);
  }
  function undo(count = 1) {
    if (!tape) return;
    tape.steps.length = Math.max(1, tape.steps.length - count);
    store(LIVE, tape);
  }
  // Guests see the match arrive whole. Work out what changed since last time.
  function follow(g) {
    if (!tape) return;
    const last = tape.steps.at(-1).g;
    if (g.notes === last.notes) return;
    if (g.log.some((e) => e.type === "undo" && e.n > last.notes)) {
      while (tape.steps.length > 1 && tape.steps.at(-1).g.turn >= g.turn) tape.steps.pop();
      tape.steps.push(step(g, []));
      return store(LIVE, tape);
    }
    add(g, g.log.filter((e) => e.n > last.notes));
  }
  // The host's recording has every hidden ability, so it replaces a guest's once
  // the match is over and there is nothing left to hide.
  function replace(full) {
    if (full && tape?.id === full.id) (tape = full), store(LIVE, tape);
  }
  // File the current recording. A match nobody really started is not kept.
  function finish() {
    if (tape && tape.steps.length > 4) {
      let games = load(DONE, []).filter((x) => x.id !== tape.id);
      games.unshift(tape);
      games = games.slice(0, KEEP);
      // If the phone is short of space, let the oldest go.
      while (games.length && !store(DONE, games)) games.pop();
    }
    tape = null;
    try {
      localStorage.removeItem(LIVE);
    } catch {}
  }
  return {
    begin, add, undo, follow, replace, finish, unpack,
    get tape() {
      return tape;
    },
    games: () => load(DONE, []).filter((x) => modes[x.modeId]),
    remove: (id) => store(DONE, load(DONE, []).filter((x) => x.id !== id)),
  };
})();
