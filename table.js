// The full-screen match shared by every table mode. It shows whose turn it is,
// the board and the player's abilities. The camera opens only to check a move.
// Rules: rules.js and the mode. Phones and saving: room.js. Extras: screens[id].
referee = (() => {
  const HOLD = 700; // A new piece must read the same for this long.
  const el = {
    game: $("game"), top: $("gTop"), stage: $("gStage"), banner: $("gBanner"),
    panel: $("gPanel"), screen: $("gScreen"), sheet: $("gSheet"), body: $("gSheetBody"),
  };
  const svg = (d) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>';
  const art = {
    camera: "M3 6H7L9 3H15L17 6H21V20H3ZM16 13A4 4 0 1 1 8 13A4 4 0 1 1 16 13",
    menu: "M5 12h.01M12 12h.01M19 12h.01",
    close: "M6 6l12 12M18 6L6 18",
    away: "M3 3l18 18M5 10a10 10 0 0 1 4-2.300M19 10a10 10 0 0 0-6-2.900M8.500 14a5 5 0 0 1 5-1M12 18.500h.01",
  };
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  let on = false,
    saved = null,
    s = null, // Latest room state.
    place = "home", // "home", "join", "match", "games" or "replay"
    replay = null,
    rot = 0, // Which way round this phone last saw the board.
    undone = null, // Squares of an undone piece that may still be on the table.
    reading = null,
    note = "", // Camera advice under the turn title.
    bad = false,
    wantCamera = false,
    camera = "", // "", "opening" or "blocked"
    draft = null, // Squares entered by hand.
    manual = false, // Keep offering hand entry once someone has needed it.
    sending = false,
    fixing = null, // An action that would make a refused piece legal.
    asked = "", // The last question this phone was shown.
    heard = 0, // Last event announced.
    lastTurn = null,
    pulse = null,
    unread = 0,
    searching = 0,
    drawn = {},
    tick,
    bannerTimer,
    lock = null,
    audio = null,
    count = 4,
    picked = Object.keys(modes)[0];

  const rules = () => modes[s.modeId];
  const screen = () => screens[s?.modeId] || {};
  const chip = (c) => '<i style="background:' + colours[c] + '"></i>';
  const formOf = (id) => placements.find((m) => m.id === id)?.form || [0];
  function shape(id, c) {
    const form = formOf(id),
      w = 1 + Math.max(...form.map((i) => i % 20)),
      h = 1 + Math.floor(form.at(-1) / 20);
    return (
      '<svg viewBox="' + [(w - 5) / 2, (h - 5) / 2, 5, 5].join(" ") + '">' +
      form.map((i) => '<rect x="' + (i % 20) + '" y="' + Math.floor(i / 20) + '" width=".93" height=".93" rx=".14" fill="' + colours[c] + '"/>').join("") +
      "</svg>"
    );
  }
  // Rebuilding identical markup would drop a tap in progress.
  function put(node, html) {
    if (drawn[node.id] === html) return;
    drawn[node.id] = html;
    node.innerHTML = html;
  }

  // Who is this phone?
  const owner = () => rules().ownerOf(s.g, s.g.active);
  const several = () => s.role !== "solo" && s.seats.some((v) => v.claimed && !v.own);
  const own = () => s.seats.flatMap((v, p) => (v.own ? [p] : []));
  const isMine = () => owner() === null || s.seats[owner()].mine;
  const isAway = () => owner() !== null && !s.seats[owner()].online;
  const mayCheck = () =>
    !s.g.done && (!several() || isMine() || isAway() || !own().length);
  // Whose abilities to show: your own, or the active player's on a shared phone.
  function holder() {
    const p = owner();
    if (p !== null && isMine()) return p;
    return several() && own().length ? own()[0] : null;
  }
  const turnName = () =>
    owner() === null
      ? names[s.g.active] + " (" + names[1 + rules().playerFor(s.g)] + "'s go)"
      : names[s.g.active];
  function facing() {
    if (!several() || !own().length) return rot;
    // On a personal phone, your own corner sits at the bottom left.
    const mine = rules().coloursOf(s.g, own()[0]);
    const k = corners.findIndex((i) => mine.includes(s.g.board[i]));
    return k < 0 ? rot : 3 - k;
  }
  function eventText(e) {
    if (e.type === "out") return names[e.to] + " has no moves left.";
    if (e.type === "pass") return names[e.by] + " passed.";
    if (e.type === "undo") return "Last turn undone. Take back that piece.";
    return screen().describe?.(e) || "";
  }
  function banner(text) {
    if (!text) return;
    clearTimeout(bannerTimer);
    el.banner.textContent = text;
    el.banner.hidden = false;
    bannerTimer = setTimeout(() => (el.banner.hidden = true), 4500);
  }
  function chime() {
    navigator.vibrate?.([60, 60, 60]);
    if (!audio) return;
    [523, 784].forEach((hz, i) => {
      const o = audio.createOscillator(),
        v = audio.createGain(),
        t = audio.currentTime + i * 0.13;
      o.frequency.value = hz;
      v.gain.setValueAtTime(0.0001, t);
      v.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
      v.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(v).connect(audio.destination);
      o.start(t);
      o.stop(t + 0.34);
    });
  }
  // Sound needs a tap first, so this runs from the start and join buttons.
  function unlock() {
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      audio.resume();
    } catch {}
  }
  async function stayAwake() {
    try {
      if (on && s?.started && !document.hidden && (!lock || lock.released))
        lock = await navigator.wakeLock?.request("screen");
    } catch {}
  }

  // Every change to the match arrives here, whichever phone made it.
  function update(next) {
    if (!on) return;
    if (replay) {
      // A new match on another phone ends the replay; anything else can wait.
      if (!next || next.g.done) return;
      clearTimeout(replay.timer);
      place = replay.back;
      replay = s = null;
      drawn = {};
    }
    const before = s;
    s = next;
    if (!s) return render();
    const fresh = before && before.g && s.g.notes >= heard ? s.g.log.filter((e) => e.n > heard) : [];
    heard = s.g.notes;
    const changed = !before || before.rev !== s.rev || before.modeId !== s.modeId;
    if (changed) {
      board = s.g.board.slice();
      colour = brush = s.g.active;
      home = corners[s.g.active - 1];
      result = { moves: [], bad: [], used: new Set() };
      reading = null;
      note = "";
      bad = false;
      fixing = null;
      if (before?.g && before.g.turn !== s.g.turn) draft = null;
      if (el.sheet.open && drawn.sheetTurn !== undefined && drawn.sheetTurn !== s.g.turn) el.sheet.close();
      if (fresh.some((e) => e.type === "undo")) {
        undone = before.g.board.flatMap((c, i) => (c && !s.g.board[i] ? [[i, c]] : []));
      }
    }
    if (s.started) {
      fresh.forEach((e) => screen().event?.(e));
      const moved = fresh.filter((e) => e.type === "move").flatMap((e) => e.cells);
      if (moved.length) pulse = { cells: moved, start: performance.now() };
      banner(fresh.map(eventText).filter(Boolean).slice(-3).join(" "));
      const shout = fresh.map((e) => screen().loud?.(e)).find(Boolean);
      if (shout) splash(shout);
      const turn = s.g.turn + "/" + s.g.active;
      if (turn !== lastTurn) {
        const mine = several() && owner() !== null && s.seats[owner()].own && !s.g.done;
        if (mine && lastTurn !== null) chime();
        // Put the camera away once this phone has nothing left to check.
        if (lastTurn !== null && several() && own().length && !isMine()) closeCamera();
        lastTurn = turn;
      }
      if (s.g.done) closeCamera();
      if (!before?.started && !several()) openCamera();
      stayAwake();
    }
    render();
    animate();
    question();
  }
  const pending = () => {
    const q = s?.started && !s.g.done && !replay && screen().ask?.(s.g);
    return q && s.seats[q.player].mine ? q : null;
  };
  // Put a rival's question to the player it is for, on whichever phone is theirs.
  function question(again) {
    const q = pending();
    if (!q) {
      if (asked && el.sheet.open && drawn.asking) el.sheet.close();
      asked = "";
      return;
    }
    if (q.key === asked && !again) return;
    asked = q.key;
    if (several()) chime();
    sheet("<h2>" + esc(q.title) + "</h2><p>" + esc(q.text) + '</p><div class="acts"><button data-answer="">' + esc(q.no) + '</button><button class="primary" data-answer="1">' + esc(q.yes) + "</button></div>", (e) => {
      const b = e.target.closest("[data-answer]");
      if (!b) return;
      el.sheet.close();
      send({ type: "reply", player: q.player, input: { yes: !!b.dataset.answer } });
    });
    drawn.asking = true;
  }
  function splash({ text, ink }) {
    const box = document.createElement("div");
    box.className = "splash";
    box.style.setProperty("--chip", ink);
    box.textContent = text;
    el.game.append(box);
    setTimeout(() => box.remove(), 1500);
    navigator.vibrate?.([80, 40, 160]);
  }

  // Camera. lens.js reports every frame it has measured.
  function see(state, cells, H) {
    if (!on || !s) return;
    const now = performance.now();
    let text = "",
      wrong = false;
    if (H) {
      const [a, b] = [boardMath.at(H, 10, 10), boardMath.at(H, 11, 10)];
      rot = (Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 2)) + 4) % 4;
    }
    if (state === "good") {
      searching = unread = 0;
      [text, wrong] = judge(cells, now);
    } else if (state === "unsure") {
      // Usually a hand over the board: keep the last advice and wait.
      searching = 0;
      return;
    } else if (state === "pieces") {
      if (cells) searching = 0;
      text = cells ? "There it is." : "Looking for the piece.";
    } else if (state === "error") {
      text = "The camera cannot read this. Enter the move by hand.";
      unread = 1;
    } else {
      // Brief gaps are normal, so only speak up when they last.
      searching ||= now;
      if (now - searching < 1500 || demandNow()?.piece) return;
      if (now - searching > 12000) unread = 1;
      text = "Point the camera at the board.";
    }
    if (!wrong) fixing = null;
    if (text === note && wrong === bad) return;
    note = text;
    bad = wrong;
    render();
  }
  function judge(scan, now) {
    if (s.g.done || !s.started) return ["", false];
    if (undone) {
      if (undone.length && undone.every(([i, c]) => scan[i] === c)) return ["Take back the undone piece.", false];
      undone = null;
    }
    const key = scan.join("") + s.rev;
    if (reading?.key !== key) reading = { key, r: rules().read(s.g, scan), since: now };
    const { r, since } = reading,
      held = now - since;
    if (sending) return ["Checking…", false];
    if (r.state === "moves") {
      if (held < HOLD) return ["Reading the piece…", false];
      submit(r.moves, r.added);
      return [sending ? "Checking…" : "", false];
    }
    if (r.state === "same" || held < 1500) return ["", false];
    fixing = r.fix || null;
    return [r.text, true];
  }
  async function submit(moves, added) {
    sending = true;
    const reply = room.act({ type: "move", moves, added });
    // On the phone that holds the match, the change has already happened.
    if (s.role !== "guest") sending = false;
    const r = await reply;
    sending = false;
    reading = null;
    if (r.error) banner(r.error);
    render();
  }
  async function openCamera() {
    wantCamera = true;
    draft = null;
    unread = searching = 0;
    if (lens.live || camera === "opening") return render();
    camera = "opening";
    render();
    const ready = await lens.open(el.stage, {
      known: () => s?.g.board || board,
      need() {
        const piece = demandNow()?.piece;
        return piece ? { piece, colour: s.g.active, ink: colours[s.g.active] } : null;
      },
      see,
      paint: (ctx, P, now) => layer(ctx, P, 0, true, now),
    });
    if (!on || !wantCamera) {
      camera = "";
      return closeCamera();
    }
    camera = ready ? "" : "blocked";
    render();
  }
  function closeCamera() {
    wantCamera = false;
    note = "";
    bad = false;
    if (camera !== "opening") camera = "";
    lens.close();
    render();
    if (on) draw();
  }

  // Drawing. P maps grid coordinates in the current view to canvas pixels.
  function brushes(ctx, P, turns, live) {
    const at = (i) => xy(toView(i, turns));
    const toView = (i, n) => {
      for (let k = 0; k < n; k++) i = (i % 20) * 20 + 19 - Math.floor(i / 20);
      return i;
    };
    const trace = (ps, close = true) => {
      ctx.beginPath();
      ps.forEach((p) => ctx.lineTo(...p));
      if (close) ctx.closePath();
    };
    return {
      ctx,
      live,
      trace,
      outline(ps, stroke, width, fill) {
        trace(ps);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.lineWidth = width;
        ctx.strokeStyle = stroke;
        ctx.stroke();
      },
      quad(i) {
        const [x, y] = at(i);
        return [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)];
      },
      mid(i) {
        const [x, y] = at(i);
        return P(x + 0.5, y + 0.5);
      },
      scale(i) {
        const [x, y] = at(i),
          [a, b] = [P(x, y), P(x + 1, y + 1)];
        return Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.SQRT2;
      },
      // A crackle of lightning from one colour's pieces to another's.
      lightning(g, { by, to, ink, start }, now) {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const centre = (c) => {
          const cells = range(400).filter((i) => g.board[i] === c),
            ps = (cells.length ? cells : [corners[c - 1]]).map((i) => this.mid(i));
          return [0, 1].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length);
        };
        const [a, b] = [centre(by), centre(to)], reach = Math.min(1, (now - start) / 350);
        ctx.save();
        for (let n = 0; n < 3; n++) {
          trace(range(13).map((k) => {
            const t = (k / 12) * reach, j = k && k < 12 ? 46 : 0;
            return [0, 1].map((d) => a[d] + (b[d] - a[d]) * t + (Math.random() - 0.5) * j);
          }), false);
          ctx.shadowColor = ink;
          ctx.shadowBlur = 24;
          ctx.strokeStyle = n ? ink : "white";
          ctx.lineWidth = n ? 3 : 7;
          ctx.stroke();
        }
        ctx.restore();
      },
      // Match squares above, right, below and left of i as seen on screen.
      around(i) {
        const [x, y] = at(i);
        return [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([a, b]) =>
          x + a < 0 || x + a > 19 || y + b < 0 || y + b > 19
            ? -1
            : toView((y + b) * 20 + x + a, (4 - turns) % 4),
        );
      },
    };
  }
  function layer(ctx, P, turns, live, now) {
    if (!s?.started) return;
    const v = brushes(ctx, P, turns, live);
    ctx.save();
    ctx.lineJoin = ctx.lineCap = "round";
    if (draft)
      for (const i of draft) v.outline(v.quad(i), "#fff", 5, colours[s.g.active]);
    if (pulse && now - pulse.start < 1500) {
      const a = Math.round(255 * (1 - (now - pulse.start) / 1500)).toString(16).padStart(2, "0");
      for (const i of pulse.cells) v.outline(v.quad(i), "#ffffff" + a, 6);
    }
    if (!s.g.done) screen().paint?.(v, s.g, now);
    ctx.restore();
  }
  function paintFlat() {
    ctx.clearRect(0, 0, 1100, 1100);
    if (!s) return;
    const turns = facing();
    s.g.board.forEach((c, i) => {
      const j = viewIndex(i, turns);
      tile(ctx, (j % 20) * 55 + 1.5, Math.floor(j / 20) * 55 + 1.5, 52, c);
    });
    layer(ctx, (x, y) => [x * 55, y * 55], turns, false, performance.now());
  }
  // The camera redraws itself. The flat board only needs frames for effects.
  function animate() {
    cancelAnimationFrame(tick);
    const until = performance.now() + 1600;
    const step = () => {
      if (!on || lens.live) return;
      draw();
      if (performance.now() < until) tick = requestAnimationFrame(step);
    };
    step();
  }
  function fit() {
    if (!on) return;
    const { width, height } = el.stage.getBoundingClientRect();
    $("grid").style.width = $("grid").style.height = Math.max(0, Math.min(width, height) - 16) + "px";
    $("frame").hidden = lens.live;
  }
  new ResizeObserver(fit).observe(el.stage);

  const demandNow = () => (s && !s.g.done ? screen().demand?.(s.g) : null);

  function render() {
    if (!on) return;
    const match = place === "match" && s?.started;
    el.screen.hidden = !!match;
    for (const part of [el.top, el.stage, el.panel]) part.hidden = !match;
    if (place === "replay") {
      el.screen.hidden = true;
      for (const part of [el.top, el.stage, el.panel]) part.hidden = false;
      renderTop();
      renderReplay();
    } else if (match) {
      renderTop();
      renderPanel();
    } else renderScreen();
    fit();
  }
  function renderTop() {
    const { g } = s,
      { rows } = rules().standings(g);
    // In turn order, so the row itself shows who is next.
    const order = g.dir > 0 ? rows : [...rows].reverse();
    put(
      el.top,
      '<div id="gPlayers"' + (screen().badge ? ' class="tall"' : "") + ">" +
        order.map((r) => {
          const seat = s.seats[r.player],
            now = !g.done && owner() === r.player,
            held = (!g.done && g.items?.[r.player]?.length) || 0;
          return (
            '<button data-player="' + r.player + '" class="' + (now ? "now" : "") + (seat.online ? "" : " away") +
            '" style="--chip:' + colours[now ? g.active : r.colours[0]] + '" aria-label="' + r.name + ", " + r.left + " squares left" +
            (now ? ", playing now" : "") + (seat.online ? "" : ", phone away") + '">' +
            r.colours.map(chip).join("") + "<span>" + r.left + "</span>" +
            (seat.online ? "" : svg(art.away)) +
            "<em>" + (screen().badge ? (g.done ? "" : screen().badge(g, r.player)) : "<u></u>".repeat(held)) + "</em></button>"
          );
        }).join("") +
        "</div>" + (place === "replay" ? "" : '<button id="gMenu" aria-label="Menu">' + svg(art.menu) + "</button>"),
    );
  }
  // Replay reuses the match screen with a recorded state instead of a live one.
  const pieceText = (id) =>
    ({ 1: "a single square", 2: "a two-square piece" })[id] || "the " + id + " piece";
  const clock = (ms) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  function openReplay(tape) {
    closeCamera();
    if (!replay) replay = { back: place, s };
    clearTimeout(replay.timer);
    Object.assign(replay, { tape, i: 0, playing: true });
    place = "replay";
    drawn = {};
    showStep(0);
  }
  function showStep(i) {
    const { tape } = replay,
      last = tape.steps.length - 1;
    clearTimeout(replay.timer);
    replay.i = Math.max(0, Math.min(last, i));
    const now = tape.steps[replay.i],
      g = matchLog.unpack(now);
    s = {
      modeId: tape.modeId, role: "solo", link: "ok", started: true, rev: "r" + replay.i, last: null, g,
      seats: range(g.players).map(() => ({ claimed: false, online: true, mine: true, own: false })),
    };
    g.log.forEach((e) => replay.playing && screen().event?.(e));
    const moved = g.log.filter((e) => e.type === "move").flatMap((e) => e.cells);
    pulse = moved.length ? { cells: moved, start: performance.now() } : null;
    if (replay.i === last) replay.playing = false;
    if (replay.playing) replay.timer = setTimeout(() => showStep(replay.i + 1), 1300);
    render();
    animate();
  }
  function renderReplay() {
    const { tape, i, playing } = replay,
      { g } = s,
      move = g.log.find((e) => e.type === "move");
    const lines = g.log.map((e) => (e.type === "move" ? names[e.by] + " placed " + pieceText(e.piece) + "." : eventText(e))).filter(Boolean);
    const by = move?.by || g.log[0]?.by || 1;
    let title = i ? "Turn " + (move ? move.turn + 1 : g.turn + 1) : "Start";
    if (g.done) {
      const { winners } = rules().standings(g);
      title = winners.length === 1 ? winners[0].name + " wins" : "It's a tie";
    }
    const icon = playing ? "M8 5v14M16 5v14" : "M7 4l13 8l-13 8Z";
    // The slider must survive its own dragging, so only its value is updated.
    if (!$("gSlide"))
      put(
        el.panel,
        '<div class="turn"><div><h1></h1><p role="status"></p></div></div><input id="gSlide" type="range" min="0" aria-label="Move">' +
          '<div class="acts"><button data-act="replay-exit">Done</button><button data-act="replay-back" aria-label="Previous move">' + svg("M15 5l-7 7l7 7") +
          '</button><button data-act="replay-play" class="primary"></button><button data-act="replay-next" aria-label="Next move">' + svg("M9 5l7 7l-7 7") + "</button></div>",
      );
    el.panel.querySelector(".turn").style.setProperty("--chip", colours[by]);
    el.panel.querySelector("h1").textContent = title;
    el.panel.querySelector("p").textContent = [clock(tape.steps[i].at - tape.steps[0].at), ...lines].join(" · ");
    const slide = $("gSlide"),
      play = el.panel.querySelector('[data-act="replay-play"]');
    slide.max = tape.steps.length - 1;
    slide.value = i;
    play.innerHTML = svg(icon);
    play.setAttribute("aria-label", playing ? "Pause" : "Play");
  }
  function closeReplay() {
    clearTimeout(replay.timer);
    const { back, s: before } = replay;
    replay = null;
    place = back;
    s = back === "match" ? room.state || before : null;
    pulse = null;
    drawn = {};
    render();
    draw();
  }
  function renderGames(back) {
    const games = matchLog.games();
    put(
      el.screen,
      back + "<h1>Past games</h1>" +
        (games.length
          ? '<div class="games">' + games.map((x) => {
              const g = matchLog.unpack(x.steps.at(-1)),
                m = modes[x.modeId],
                { winners } = m.standings(g),
                took = Math.max(1, Math.round((x.steps.at(-1).at - x.steps[0].at) / 60000));
              return '<button data-game="' + esc(x.id) + '">' + '<span class="won">' + (g.done ? winners : []).flatMap((w) => w.colours).map(chip).join("") + "</span><span><strong>" +
                (g.done ? (winners.length === 1 ? winners[0].name + " won" : "Tie") : "Unfinished") + "</strong>" +
                new Date(x.steps[0].at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " · " + g.turn + " turns · " + took + " min</span></button>";
            }).join("") + "</div>"
          : "<p>Finished matches appear here.</p>") +
        '<button class="plain" data-act="home">Back</button>',
    );
  }
  function renderPanel() {
    const { g } = s,
      live = lens.live,
      p = owner(),
      mine = isMine(),
      personal = several() && p !== null && s.seats[p].own;
    let title,
      sub = "",
      actions = "",
      look = "";
    const lost = s.role === "guest" && s.link !== "ok";
    const away = lost && s.lostAt && Date.now() - s.lostAt > 12000;
    const need = demandNow();
    const check = '<button class="primary" data-act="camera">' + svg(art.camera) + "Check move</button>";
    if (g.done) {
      const { winners } = rules().standings(g);
      title = winners.length === 1 ? winners[0].name + " wins" : "It's a tie";
      sub = winners[0].left + " squares left";
      actions = '<button data-act="watch">Watch replay</button>';
      if (s.role !== "guest") actions += '<button class="primary" data-act="again">Play again</button>';
    } else {
      title = personal ? "Your turn" + (rules().coloursOf(g, p).length > 1 ? ", " + names[g.active] : "") : turnName() + "'s turn";
      if (owner() === null) title = turnName();
      if (need && (mine || live)) {
        sub = need.text;
        if (need.piece) look = shape(need.piece, g.active);
      } else if (!g.board.some(Boolean) && mine) sub = "Start in any corner.";
      if (!mine && isAway()) sub = "Their phone is away. Anyone can check this move.";
      if (live && note) sub = note;
      if (draft) {
        sub = bad ? note : "Tap the squares the piece covers.";
        actions =
          '<button data-act="hand-stop">Cancel</button><button class="primary" data-act="hand-done"' + (draft.size ? "" : " disabled") + ">Done</button>";
      } else if (live) {
        if (unread) actions = '<button data-act="hand">Enter by hand</button>';
        if (several()) actions += '<button data-act="camera-off">Close camera</button>';
      } else if (camera === "blocked") {
        sub = "The camera is blocked. Allow it in your browser settings.";
        actions = '<button data-act="hand">Enter by hand</button><button class="primary" data-act="camera">Try again</button>';
      } else if (camera === "opening") sub = "Opening the camera…";
      else if (mayCheck())
        actions = (manual ? '<button data-act="hand">Enter by hand</button>' : "") + check;
    }
    if (fixing && mine && !g.done) actions = '<button class="primary danger" data-act="fix">' + esc(fixing.label) + "</button>" + (draft ? '<button data-act="hand-stop">Cancel</button>' : "");
    if (pending() && !el.sheet.open) actions += '<button data-act="answer">Answer offer</button>';
    if (lost && !g.done) {
      sub = away ? "The host phone dropped out. Nothing is lost." : "Reconnecting…";
      if (s.problem === "old") sub = "This phone has an older version. Reload the page.";
      else if (away) actions = '<button class="primary" data-act="take">Continue from this phone</button>' + (live ? "" : actions);
    }
    // A phone that joined late, or lost its seat, can pick up a free colour.
    if (several() && !own().length && !g.done && !lost) {
      const free = s.seats.flatMap((v, i) => (!v.claimed || !v.online ? [i] : []));
      if (free.length)
        actions =
          '<div class="free"><span>Play as</span>' + free.map((i) =>
            '<button data-seat="' + i + '" aria-label="' + rules().playerName(g, i) + '">' + rules().coloursOf(g, i).map(chip).join("") + "</button>").join("") + "</div>" + actions;
    }
    const slots = holder() === null || g.done || draft ? [] : screen().slots?.(g, holder()) || [];
    put(
      el.panel,
      '<div class="turn' + (bad ? " bad" : "") + '" style="--chip:' + colours[g.done ? rules().standings(g).winners[0].colours[0] : g.active] + '">' + look +
        "<div><h1>" + esc(title) + '</h1><p role="status">' + esc(sub) + "</p></div></div>" +
        (slots.length
          ? '<div class="slots">' + slots.map((v, i) =>
              '<button data-slot="' + i + '" class="' + (v.passive ? "passive" : v.why ? "idle" : "") + '" aria-label="' + esc(v.label + (v.why ? ". " + v.why : "")) + '">' + v.icon + esc(v.label) + "</button>").join("") + "</div>"
          : "") +
        (actions ? '<div class="acts">' + actions + "</div>" : ""),
    );
  }

  // Before the match: start, join, lobby.
  function renderScreen() {
    const back = '<button class="back" data-act="exit" aria-label="Close">' + svg(art.close) + "</button>";
    if (place === "games") return renderGames(back);
    if (place === "match" && s && !s.started) return renderLobby(back);
    if (place === "match" || place === "join") {
      const state = s || room.state;
      const missing = state?.problem === "missing" || joinFail;
      return put(
        el.screen,
        back + "<h1>Join a match</h1>" +
          (joining && !missing
            ? "<p>Looking for the match…</p>"
            : '<form id="gJoin"><input id="gCode" aria-label="Match code" placeholder="CODE" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="primary">Join</button></form><p>' +
              (missing ? "No match found. Check the code on the other phone." : "The code is on the phone that started the match.") + "</p>"),
      );
    }
    const old = room.stored(),
      all = Object.values(modes),
      counts = modes[picked].players || [2, 3, 4];
    put(
      el.screen,
      back + "<h1>" + (all.length > 1 ? "Choose a mode" : all[0].name) + "</h1>" +
        (all.length > 1
          ? '<div class="modes">' + all.map((m) => '<button data-mode="' + m.id + '" aria-pressed="' + (m.id === picked) + '"><strong>' + m.name + "</strong>" + m.blurb + "</button>").join("") + "</div>"
          : "<p>" + all[0].blurb + "</p>") +
        (old ? '<button class="primary" data-act="resume">Continue match</button><h2>New match</h2>' : "") +
        '<div class="count" role="group" aria-label="Players">' + counts.map((n) => '<button data-count="' + n + '" aria-pressed="' + (n === count) + '">' + n + " players</button>").join("") + "</div>" +
        '<button class="' + (old ? "" : "primary") + '" data-act="solo">Play on one phone</button>' +
        '<button data-act="host">Everyone uses their phone</button>' +
        '<button class="plain" data-act="join">Join with a code</button>' +
        (matchLog.games().length ? '<button class="plain" data-act="games">Past games</button>' : ""),
    );
  }
  let joining = false,
    joinFail = false;
  function renderLobby(back) {
    const host = s.role === "host",
      url = location.origin + location.pathname + "?join=" + s.code;
    let qr = "";
    if (host && window.qrcode) {
      const q = window.qrcode(0, "M");
      q.addData(url);
      q.make();
      qr = '<div class="qr">' + q.createSvgTag({ cellSize: 4, margin: 3, scalable: true }) + "</div>";
    }
    put(
      el.screen,
      back + "<h1>" + (host ? "Scan to join" : "Pick your colour") + "</h1>" + qr +
        (host ? '<p class="code" aria-label="Match code">' + s.code + "</p>" : "") +
        '<div class="seats">' + s.seats.map((v, p) =>
          '<button data-seat="' + p + '" aria-pressed="' + v.own + '"' + (v.claimed && !v.own ? " disabled" : "") + ' style="--chip:' + colours[p + 1] + '">' +
          rules().coloursOf(s.g, p).map(chip).join("") + "<span>" + (v.own ? "You" : v.claimed ? (v.online ? "Joined" : "Away") : "Free") + "</span></button>").join("") + "</div>" +
        (s.link !== "ok" ? "<p>" + (host ? "Connecting to the internet…" : "Reconnecting…") + "</p>"
          : host
            ? '<button class="primary" data-act="start">Start</button><p>Colours without a phone are played on this one.</p>'
            : "<p>Waiting for the first phone to start.</p>"),
    );
  }
  function sheet(html, tap, turn) {
    drawn.sheetTurn = turn;
    drawn.asking = false;
    el.body.innerHTML = html;
    el.body.onclick = tap;
    if (!el.sheet.open) el.sheet.showModal();
  }
  function ask(title, text, action, fn) {
    sheet("<h2>" + esc(title) + "</h2><p>" + esc(text) + '</p><button class="primary" data-go>' + esc(action) + "</button>", (e) => {
      if (!e.target.closest("[data-go]")) return;
      el.sheet.close();
      fn();
    });
  }
  function menu() {
    const canAct = mayCheck() || s.role === "host";
    const undo = s.last !== null && (s.role !== "guest" || s.seats[s.last]?.own);
    const rows = [
      !s.g.done && canAct && !lens.live && ["hand", "Enter a move by hand"],
      several() && !s.g.done && !lens.live && !mayCheck() && ["camera", "Check the board"],
      undo && ["undo", "Undo last turn"],
      !s.g.done && (isMine() || isAway()) && ["pass", "Pass " + names[s.g.active] + "'s turn"],
      s.role !== "guest" && ["phones", s.role === "solo" ? "Add more phones" : "Show join code"],
      screen().help && ["help", "How to play"],
      ["exit", s.role === "solo" ? "Save and exit" : "Leave match"],
    ].filter(Boolean);
    sheet('<div class="menu">' + rows.map(([k, t]) => '<button data-act="' + k + '">' + esc(t) + "</button>").join("") + "</div>", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (!act) return;
      el.sheet.close();
      run(act);
    });
  }
  function code() {
    const url = location.origin + location.pathname + "?join=" + s.code,
      q = window.qrcode?.(0, "M");
    q?.addData(url);
    q?.make();
    sheet("<h2>Scan to join</h2>" + (q ? '<div class="qr">' + q.createSvgTag({ cellSize: 4, margin: 3, scalable: true }) + "</div>" : "") + '<p class="code">' + s.code + "</p>");
  }
  async function send(what) {
    const r = await room.act(what);
    if (r.error) banner(r.error);
  }
  const qrReady = () => room.script("vendor/qrcode.js").then(() => ((drawn.gScreen = null), render())).catch(() => {});
  async function run(act) {
    if (act === "games" || act === "home") {
      place = act;
      return render();
    }
    if (act === "watch") return matchLog.tape && openReplay(matchLog.tape);
    if (act === "replay-exit") return closeReplay();
    if (act === "replay-back" || act === "replay-next") {
      replay.playing = false;
      return showStep(replay.i + (act === "replay-next" ? 1 : -1));
    }
    if (act === "replay-play") {
      replay.playing = !replay.playing;
      return showStep(replay.playing && replay.i === replay.tape.steps.length - 1 ? 0 : replay.i);
    }
    if (act === "answer") return question(true);
    if (act === "fix") {
      const { input } = fixing,
        byHand = !!draft;
      fixing = null;
      await send({ type: "act", input });
      return byHand ? run("hand-done") : undefined;
    }
    if (act === "camera") return openCamera();
    if (act === "camera-off") return closeCamera();
    if (act === "again") return room.again();
    if (act === "take") return room.takeOver();
    if (act === "undo") return send({ type: "undo" });
    if (act === "pass") return ask("Pass this turn?", names[s.g.active] + " will not place a piece.", "Pass", () => send({ type: "pass" }));
    if (act === "help") return sheet("<h2>How to play</h2>" + screen().help());
    if (act === "hand") {
      closeCamera();
      camera = "";
      draft = new Set();
      manual = true;
      return render(), draw();
    }
    if (act === "hand-stop") {
      draft = fixing = null;
      bad = false;
      note = "";
      if (!several()) openCamera();
      return render(), draw();
    }
    if (act === "hand-done") {
      const scan = s.g.board.slice();
      for (const i of draft) scan[i] = s.g.active;
      const r = rules().read(s.g, scan, 0);
      if (r.state !== "moves") {
        note = r.text || "Tap the squares the piece covers.";
        bad = true;
        fixing = r.fix || null;
        return render();
      }
      return submit(r.moves, r.added);
    }
    if (act === "phones") {
      await qrReady();
      if (s.role === "solo") room.host();
      return code();
    }
    if (act === "exit") {
      if (place === "match" && s?.started && s.role !== "solo" && !s.g.done)
        return ask("Leave the match?", "Everyone else can carry on without this phone.", "Leave", quit);
      return quit();
    }
    unlock();
    const options = { players: count };
    if (act === "resume") {
      reset("match");
      room.resume();
      qrReady();
    }
    if (act === "solo") {
      reset("match");
      room.solo(picked, options);
    }
    if (act === "host") {
      reset("match");
      room.host(picked, options);
      qrReady();
    }
    if (act === "start") room.start();
    if (act === "join") {
      reset("join");
      render();
      $("gCode")?.focus();
    }
  }
  function join(value) {
    unlock();
    reset("match");
    joinFail = false;
    joining = true;
    if (!room.join(value)) {
      joining = false;
      joinFail = true;
      place = "join";
    }
    qrReady();
    render();
  }
  function reset(where) {
    clearTimeout(replay?.timer);
    replay = null;
    place = where;
    s = null;
    rot = 0;
    heard = 0;
    lastTurn = null;
    draft = reading = pulse = undone = null;
    joining = joinFail = false;
    note = asked = "";
    fixing = null;
    bad = false;
    drawn = {};
  }
  function quit() {
    closeCamera();
    if (s?.role === "solo" && !s.g.done) room.pause();
    else if (place === "match") room.leave();
    if (el.sheet.open) el.sheet.close();
    leave();
  }

  el.game.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || el.sheet.contains(b)) return;
    const d = b.dataset;
    if (b.id === "gMenu") return place === "replay" ? null : menu();
    if (place === "replay" && !d.act) return;
    if (d.game) {
      const tape = matchLog.games().find((x) => x.id === d.game);
      return tape && openReplay(tape);
    }
    if (d.count) return (count = +d.count), render();
    if (d.mode) {
      picked = d.mode;
      const m = modes[picked];
      if (m.best) count = m.best;
      if (m.players && !m.players.includes(count)) count = m.players[0];
      return render();
    }
    if (d.seat) return room.seat(+d.seat);
    if (d.player) {
      const seat = s.seats[d.player],
        name = rules().playerName(s.g, +d.player);
      if (seat.claimed && !seat.online && !s.g.done)
        ask("Play for " + name + "?", "They get their place back when their phone returns.", "Play for " + name, () => room.seat(+d.player));
      return;
    }
    if (d.slot) {
      const slot = screen().slots(s.g, holder())[d.slot];
      if (slot.why) return banner(slot.why);
      return screen().use(s.g, +d.slot, {
        turns: facing(),
        player: holder(),
        personal: several(),
        shape,
        sheet: (html, tap) => sheet(html, tap, s.g.turn),
        act(input) {
          el.sheet.close();
          send({ type: "act", input });
        },
      });
    }
    if (d.act) run(d.act);
  });
  el.game.addEventListener("submit", (e) => {
    e.preventDefault();
    if ($("gCode").value.trim()) join($("gCode").value);
  });
  el.game.addEventListener("input", (e) => {
    if (e.target.id !== "gSlide") return;
    replay.playing = false;
    showStep(+e.target.value);
  });
  el.sheet.addEventListener("click", (e) => {
    // Tapping outside the sheet closes it.
    if (e.target === el.sheet) el.sheet.close();
  });
  // An unanswered question leaves a button behind.
  el.sheet.addEventListener("close", () => on && render());
  el.banner.onclick = () => (el.banner.hidden = true);
  $("grid").addEventListener("click", (e) => {
    if (!on || !draft) return;
    const box = $("grid").getBoundingClientRect(),
      x = Math.floor(((e.clientX - box.left) / box.width) * 20),
      y = Math.floor(((e.clientY - box.top) / box.height) * 20);
    if (x < 0 || x > 19 || y < 0 || y > 19) return;
    const i = viewIndex(y * 20 + x, (4 - facing()) % 4);
    if (s.g.board[i]) return;
    if (!draft.delete(i) && draft.size < 5) draft.add(i);
    bad = false;
    fixing = null;
    note = "";
    render();
    draw();
  });

  function enter(where = "home") {
    if (on) return;
    if (!$("match").hidden) $("jumpScan").click();
    if (["live", "align"].includes(mode)) cancelCamera();
    restoreTrial();
    if (mode === "edit") mode = "view";
    saved = { board, colour, home, source, photo, overlay, stack, turns, rank };
    on = true;
    turns = 0;
    document.body.classList.add("gaming");
    el.game.hidden = false;
    el.stage.append($("frame"));
    reset(where);
    render();
  }
  function leave() {
    if (!on) return;
    stop();
    on = false;
    mode = "view";
    ({ board, colour, home, source, photo, overlay, stack, turns, rank } = saved);
    if (photo) points = photo.points;
    document.body.classList.remove("gaming");
    el.game.hidden = true;
    el.banner.hidden = true;
    $("hintBar").before($("frame"));
    $("frame").hidden = false;
    $("grid").style.width = $("grid").style.height = "";
    lock?.release?.();
    lock = null;
    analyse();
  }
  room.listen((next) => {
    if (next && place === "join") place = "match";
    if (next) joining = false;
    update(next);
  });
  // The wait before "Continue from this phone" needs a clock, not an event.
  setInterval(() => {
    if (!on) return;
    if (joining && !s && ++joinWait > (room.problem === "missing" ? 1 : 12)) {
      joining = false;
      joinFail = true;
      place = "join";
      room.pause();
      render();
    } else if (s?.link === "lost" || s?.link === "connecting") render();
    if (!joining) joinWait = 0;
  }, 1000);
  let joinWait = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !on) return;
    stayAwake();
    // Phones often stop the camera in the background.
    if (!wantCamera) return;
    if (lens.stalled) lens.close();
    if (!lens.live) openCamera();
    else video.play().catch(() => {});
  });

  $("powerTab").onclick = () => enter();
  // A scanned join link, or a reload in the middle of a match, goes straight in.
  setTimeout(() => {
    const link = new URLSearchParams(location.search).get("join");
    if (link) {
      history.replaceState(null, "", location.pathname);
      enter("match");
      join(link);
    } else if (room.canResume()) {
      enter("match");
      run("resume");
    }
  });

  return {
    get on() {
      return on;
    },
    review: () => draw(),
    render,
    paintFlat,
    peek: () => ({ s, rot }),
  };
})();
