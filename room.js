// One match, on one phone or several. This file knows nothing about any mode's
// rules or the screen: it owns saving, seats, turn-taking, undo and connections.
//
// One phone (the host) holds the match. Others send what they want to do and get
// the whole state back after every change, so a phone that rejoins needs a single
// message to catch up. Every phone also keeps a full copy of the match (kept off screen), so
// any of them can carry on as host if the first one is lost.
const room = (() => {
  const KEY = "corner-lens-table-1",
    VERSION = 1,
    LETTERS = "ABCDEFGHJKLMNPQRTUVWXY346789",
    PING = 2000,
    SILENT = 5500,
    FRESH = 6 * 3600e3;
  const me = (() => {
    const fresh = () =>
      [...crypto.getRandomValues(new Uint8Array(16))].map((v) => v.toString(16).padStart(2, "0")).join("");
    try {
      return (localStorage["corner-lens-phone"] ||= fresh());
    } catch {
      return fresh();
    }
  })();
  let role = null, // "solo", "host" or "guest"
    code = null,
    epoch = 1, // Rises by one each time another phone takes over as host.
    core = null, // The match itself on the host; the spare copy on guests.
    seen = null, // Guests: the last state from the host.
    link = "ok", // "ok", "connecting" or "lost"
    lostAt = 0,
    problem = "",
    peer = null,
    line = null, // Guests: connection to the host.
    heard = 0,
    guests = new Map(), // Host: phone token -> { conn, heard }
    waiting = null, // Guests: an action the host has not answered yet.
    done = [], // Host: recent action ids, so a resend never plays twice.
    attempt = 0,
    beat,
    retry,
    listener = () => {};

  const address = (n) => "corner-lens-" + code + "-" + n;
  const online = (token) =>
    token === me || (guests.has(token) && Date.now() - guests.get(token).heard < SILENT);
  const controls = (token, p) =>
    p === null
      ? true // Anyone may act for the shared colour.
      : core.seats[p].token === token || (token === me && !core.seats[p].token);

  function save(open = true) {
    try {
      if (!role || (role === "guest" && !seen)) return;
      localStorage.setItem(
        KEY,
        JSON.stringify({ version: VERSION, role, code, epoch, core, seen, open, at: Date.now() }),
      );
    } catch {}
  }
  function stored() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      const id = (s?.role === "guest" ? s.seen : s?.core)?.modeId;
      return s?.version === VERSION && modes[id] ? s : null;
    } catch {
      return null;
    }
  }
  const seatsFor = (token) =>
    core.seats.map((s, p) => ({
      claimed: !!s.token,
      online: !s.token || online(s.token),
      mine: controls(token, p),
      own: s.token === token,
    }));
  function stateFor(token) {
    const seats = seatsFor(token),
      mine = seats.flatMap((s, p) => (s.mine ? [p] : []));
    return {
      modeId: core.modeId,
      started: core.started,
      rev: core.rev,
      seats,
      host: core.seats.findIndex((s) => s.token === me),
      last: core.past.at(-1)?.by ?? null,
      g: modes[core.modeId].view(core.g, mine),
    };
  }
  function snapshot() {
    if (!role) return null;
    const s = role === "guest" ? seen : stateFor(me);
    return s && { ...s, role, code, link, lostAt, problem, waiting: !!waiting };
  }
  const tell = () => listener(snapshot());
  // After any change on the host: save first, then update every phone.
  function publish() {
    core.rev++;
    save();
    if (core.started) matchLog.begin(core.id, core.modeId, core.g);
    const tape = core.g.done ? matchLog.tape : null;
    for (const [token, { conn }] of guests)
      send(conn, { t: "state", v: VERSION, epoch, state: stateFor(token), core: { ...core, past: [] }, tape });
    tell();
  }
  function send(conn, data) {
    try {
      if (conn?.open) conn.send(data);
    } catch {}
  }

  // The only place a match changes.
  function perform(what, token) {
    const m = modes[core.modeId],
      g = core.g,
      owner = m.ownerOf(g, g.active);
    if (what.turn !== g.turn) return { stale: true };
    const next = m.copy(g),
      steps = [];
    let event = null,
      noted = g.notes;
    const mark = () => {
      steps.push([m.copy(next), next.log.filter((e) => e.n > noted)]);
      noted = next.notes;
    };
    if (what.type === "move") {
      // The board is the shared truth, so any phone may report what is on it.
      for (const cells of what.moves) {
        if (!m.place(next, cells, what.added || [])) return { stale: true };
        mark();
      }
    } else if (what.type === "act") {
      if (owner === null || !controls(token, owner)) return { error: "It is not your turn." };
      event = m.act(next, what.input);
      if (event.error) return event;
      mark();
    } else if (what.type === "reply") {
      if (!controls(token, what.player)) return { error: "That is not your answer to give." };
      event = m.reply(next, what.player, what.input);
      if (event.error) return event;
      mark();
    } else if (what.type === "pass") {
      const away = owner !== null && !online(core.seats[owner].token);
      if (!controls(token, owner) && !away) return { error: "It is not your turn." };
      m.pass(next);
      mark();
    } else if (what.type === "undo") {
      const last = core.past.at(-1);
      if (!last) return { error: "Nothing to undo." };
      if (token !== me && !controls(token, last.by))
        return { error: "Only the last player can undo." };
      core.past.pop();
      core.g = last.g;
      // Numbering keeps rising so phones never replay old announcements.
      core.g.notes = g.notes;
      m.note(core.g, { type: "undo" });
      matchLog.undo(last.steps);
      return {};
    } else return { error: "Unknown action." };
    steps.forEach(([state, events]) => matchLog.add(state, events));
    core.past.push({ g, by: owner, steps: steps.length });
    if (core.past.length > 8) core.past.shift();
    core.g = next;
    return { event };
  }
  function guarded(what, token) {
    try {
      return perform(what, token);
    } catch {
      return { error: "That did not work. Try again." };
    }
  }
  // Resolves with {}, { error } or { stale }.
  function act(what) {
    const g = (role === "guest" ? seen : core).g;
    what = { ...what, turn: g.turn };
    if (role !== "guest") {
      const r = guarded(what, me);
      if (!r.error && !r.stale) publish();
      return Promise.resolve(r);
    }
    if (waiting) return Promise.resolve({ stale: true });
    return new Promise((resolve) => {
      waiting = { id: me.slice(0, 6) + Date.now(), what, resolve };
      send(line, { t: "do", id: waiting.id, what });
      tell();
    });
  }
  function claim(p, token) {
    const seat = core.seats[p];
    if (!seat || seat.token === token) return;
    if (seat.token && online(seat.token) && seat.home !== token) return;
    if (!core.started)
      for (const s of core.seats) if (s.token === token) s.token = s.home = null;
    if (!seat.token) seat.home = token;
    seat.token = token; // An away player gets the seat back on return.
    publish();
  }

  // Connections. PeerJS brokers the introduction, then phones talk directly.
  const script = (src) =>
    new Promise((ok, fail) => {
      if (document.querySelector('script[src="' + src + '"]')?.dataset.ready) return ok();
      const el = document.createElement("script");
      el.src = src;
      el.onload = () => ((el.dataset.ready = 1), ok());
      el.onerror = () => (el.remove(), fail(new Error("offline")));
      document.head.append(el);
    });
  function hangUp() {
    clearTimeout(retry);
    attempt++;
    line = null;
    for (const { conn } of guests.values()) conn.close();
    guests.clear();
    const old = peer;
    peer = null;
    old?.destroy();
  }
  function setLink(value, why = "") {
    if (value === "ok") lostAt = 0;
    else if (link === "ok" || !lostAt) lostAt = Date.now();
    const changed = link !== value || problem !== why;
    link = value;
    problem = why;
    if (changed) tell();
  }
  async function open(id) {
    const mine = attempt;
    await script("vendor/peerjs.min.js");
    if (mine !== attempt) throw new Error("replaced");
    // The same token lets this phone reclaim its own address after a reload.
    const options = { ...(window.TABLE_BROKER || {}) };
    if (id) options.token = me;
    return new Promise((ok, fail) => {
      const p = id ? new Peer(id, options) : new Peer(options);
      const timer = setTimeout(() => (p.destroy(), fail(new Error("offline"))), 8000);
      p.on("open", () => (clearTimeout(timer), mine === attempt ? ok(p) : (p.destroy(), fail(new Error("replaced")))));
      p.on("error", (e) => {
        clearTimeout(timer);
        if (!p.open) p.destroy();
        fail(e);
      });
    });
  }
  function later(fn, n) {
    clearTimeout(retry);
    retry = setTimeout(fn, Math.min(4000, 400 * 1.7 ** n));
  }

  async function serve(tries = 0) {
    hangUp();
    const mine = attempt;
    setLink("connecting");
    try {
      const p = await open(address(epoch));
      peer = p;
      p.on("connection", (conn) => welcome(conn));
      // Losing the broker only stops new phones from joining.
      p.on("disconnected", () => {
        const again = (n) => {
          if (peer !== p || p.destroyed || !p.disconnected) return;
          p.reconnect();
          setTimeout(() => again(n + 1), Math.min(10000, 1000 * 2 ** n));
        };
        setTimeout(() => again(0), 500);
      });
      setLink("ok");
      publish();
    } catch (e) {
      if (mine !== attempt) return;
      // Someone already took over at this address: join them instead.
      if (e.type === "unavailable-id" && tries > 1) return follow();
      setLink("lost");
      later(() => serve(tries + 1), tries);
    }
  }
  function welcome(conn) {
    let token = null;
    conn.on("data", (d) => {
      if (d?.t === "hello" && typeof d.token === "string") {
        if (d.v !== VERSION) return send(conn, { t: "old" });
        token = d.token;
        const before = guests.get(token);
        guests.set(token, { conn, heard: Date.now() });
        if (before && before.conn !== conn) before.conn.close();
        for (const s of core.seats) if (s.home === token) s.token = token;
        const free = core.seats.findIndex((s) => !s.token);
        if (!core.started && free >= 0 && !core.seats.some((s) => s.token === token))
          core.seats[free].token = core.seats[free].home = token;
        return publish();
      }
      const guest = guests.get(token);
      if (guest?.conn !== conn) return;
      const wasAway = !online(token);
      guest.heard = Date.now();
      if (d.t === "ping") send(conn, { t: "pong" });
      if (d.t === "seat") claim(d.seat, token);
      if (d.t === "bye") {
        for (const s of core.seats) if (s.token === token) s.token = s.home = null;
        guests.delete(token);
        publish();
      }
      if (d.t === "do") {
        let r = done.find((x) => x.id === d.id)?.r;
        if (!r) {
          r = guarded(d.what || {}, token);
          done.push({ id: d.id, r });
          if (done.length > 30) done.shift();
          if (!r.error && !r.stale) publish();
        }
        send(conn, { t: "done", id: d.id, r });
      } else if (wasAway) publish();
    });
    conn.on("close", () => {
      if (guests.get(token)?.conn !== conn) return;
      guests.delete(token);
      publish();
    });
  }

  // Guests look for the host at the last known address, then at the next ones
  // in case another phone has taken over.
  async function follow(tries = 0) {
    hangUp();
    role = "guest";
    const mine = attempt;
    setLink("connecting");
    let missing = 0,
      left = tries;
    try {
      peer = await open();
      for (const n of [epoch, epoch + 1, epoch + 2]) {
        const conn = await dial(peer, n);
        if (mine !== attempt) return;
        if (conn) return attach(conn, n);
        missing++;
      }
    } catch {}
    if (mine !== attempt) return;
    setLink("lost", missing === 3 ? "missing" : "");
    later(() => follow(left + 1), left);
  }
  function dial(p, n) {
    return new Promise((ok) => {
      const conn = p.connect(address(n), { reliable: true });
      const stop = (value) => {
        clearTimeout(timer);
        p.off("error", gone);
        if (!value) conn?.close();
        ok(value);
      };
      const gone = () => stop(null);
      const timer = setTimeout(gone, 6000);
      p.on("error", gone);
      conn?.on("open", () => stop(conn));
    });
  }
  function attach(conn, n) {
    line = conn;
    epoch = n;
    heard = Date.now();
    conn.on("data", (d) => {
      if (line !== conn) return;
      heard = Date.now();
      if (d.t === "old") return setLink("lost", "old");
      if (d.t === "state") {
        ({ state: seen, core, epoch } = d);
        save();
        if (seen.started) {
          matchLog.begin(core.id, seen.modeId, seen.g);
          matchLog.follow(seen.g);
          matchLog.replace(d.tape);
        }
        if (waiting && link !== "ok") send(conn, { t: "do", id: waiting.id, what: waiting.what });
        if (link !== "ok") setLink("ok");
        else tell();
      }
      if (d.t === "done" && waiting?.id === d.id) {
        const { resolve } = waiting;
        waiting = null;
        resolve(d.r);
        tell();
      }
      if (d.t === "take") {
        core = d.core;
        takeOver();
      }
      if (d.t === "moved") {
        epoch = d.epoch;
        setLink("lost");
        later(() => follow(), 1);
      }
    });
    conn.on("close", () => line === conn && dropped());
    send(conn, { t: "hello", v: VERSION, token: me });
  }
  function dropped() {
    line = null;
    setLink("lost");
    later(() => follow(), 0);
  }
  // Carry on from this phone's copy when the host is gone.
  function takeOver() {
    if (!core) return;
    role = "host";
    epoch++;
    core.past = [];
    seen = null;
    waiting?.resolve({ stale: true });
    waiting = null;
    save();
    serve();
  }
  // A host that was away may find that the others moved on without it.
  async function reclaim() {
    hangUp();
    const mine = attempt;
    setLink("connecting");
    try {
      const p = (peer = await open());
      const conn = await dial(p, epoch + 1);
      if (mine !== attempt) return;
      if (conn) {
        role = "guest";
        return attach(conn, epoch + 1);
      }
    } catch {}
    if (mine === attempt) serve();
  }
  let away = {};
  function pulse() {
    clearInterval(beat);
    beat = setInterval(() => {
      if (role === "host") {
        // Tell everyone when a phone goes quiet, even if nothing was sent.
        const now = JSON.stringify(core.seats.map((s) => !s.token || online(s.token)));
        if (away.key !== now) {
          if (away.key) publish();
          away.key = now;
        }
      }
      if (role !== "guest" || !line) return;
      if (Date.now() - heard > SILENT) return dropped();
      send(line, { t: "ping" });
    }, PING);
  }
  let hiddenAt = 0;
  // Back from a locked screen or another app: check the line straight away.
  function wake() {
    if (!role || role === "solo") return;
    const gone = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (role === "host") {
      if (gone > 10000) reclaim();
      else if (!peer || peer.destroyed) serve();
      else if (peer.disconnected) peer.reconnect();
      return;
    }
    if (!line) return follow();
    const asked = Date.now();
    send(line, { t: "ping" });
    setTimeout(() => line && heard < asked && dropped(), 1500);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else wake();
  });
  window.addEventListener("online", wake);

  function begin(modeId, options, seats) {
    core = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      modeId,
      options,
      started: true,
      rev: 0,
      past: [],
      seats: range(options.players).map(() => ({ token: null, home: null })),
      g: modes[modeId].create(options),
      ...seats,
    };
  }
  return {
    listen: (fn) => (listener = fn),
    get state() {
      return snapshot();
    },
    get problem() {
      return problem;
    },
    stored,
    canResume: () => {
      const s = stored();
      return !!s?.open && Date.now() - s.at < FRESH;
    },
    solo(modeId, options) {
      hangUp();
      role = "solo";
      code = null;
      link = "ok";
      begin(modeId, options);
      publish();
    },
    // Turn a one-phone match, or a new lobby, into a room others can join.
    host(modeId, options) {
      if (modeId) begin(modeId, options, { started: false });
      role = "host";
      code = range(5).map(() => LETTERS[crypto.getRandomValues(new Uint32Array(1))[0] % LETTERS.length]).join("");
      epoch = 1;
      if (!core.seats.some((s) => s.token)) core.seats[0].token = core.seats[0].home = me;
      pulse();
      serve();
    },
    join(value) {
      const clean = String(value).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
      if (clean.length !== 5) return false;
      const old = stored();
      if (old?.code === clean) return this.resume();
      code = clean;
      epoch = 1;
      core = seen = null;
      pulse();
      follow();
      return true;
    },
    resume() {
      const s = stored();
      if (!s) return false;
      ({ role, code, epoch, core, seen } = s);
      link = "ok";
      lostAt = 0;
      pulse();
      if (role === "solo") save();
      else if (role === "guest") follow();
      else if (Date.now() - s.at > 10000) reclaim();
      else serve();
      tell();
      return true;
    },
    start() {
      core.started = true;
      publish();
    },
    again() {
      core.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      core.g = modes[core.modeId].create(core.options);
      core.past = [];
      publish();
    },
    seat(p) {
      if (role === "guest") send(line, { t: "seat", seat: p });
      else claim(p, me);
    },
    act,
    takeOver,
    // Close the screen but keep the match to come back to.
    pause() {
      save(false);
      hangUp();
      clearInterval(beat);
      role = null;
    },
    leave() {
      if (role === "guest") send(line, { t: "bye" });
      if (role === "host" && core.started && !core.g.done) {
        const heir = [...guests].find(([token]) => online(token));
        for (const s of core.seats) if (s.token === me) s.token = s.home = null;
        if (heir) {
          for (const [token, { conn }] of guests)
            send(conn, token === heir[0] ? { t: "take", core } : { t: "moved", epoch: epoch + 1 });
        }
      }
      try {
        localStorage.removeItem(KEY);
      } catch {}
      role = null;
      matchLog.finish();
      clearInterval(beat);
      // Give the last messages a moment to go out.
      setTimeout(() => role || hangUp(), 400);
    },
    script,
  };
})();
