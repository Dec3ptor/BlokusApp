// Power Play referee. It owns the match, checks camera readings against it and
// draws the power-ups. The rules live in power.js; tracking lives in live.js.
referee = (() => {
  const store = "corner-lens-power-1";
  const HOLD = 1100; // A new piece must read the same for this long.
  const marks = {
    dictate: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 1v5M12 18v5M1 12h5M18 12h5",
    freeze: "M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3.5l3 3l3-3M9 20.5l3-3l3 3M3 11l4-1.5l-.7-4.2M21 13l-4 1.5l.7 4.2M21 11l-4-1.5l.7-4.2M3 13l4 1.5l-.7 4.2",
    shield: "M12 2.5L20 5.5V11.5Q20 18 12 21.5Q4 18 4 11.5V5.5ZM8.5 12l2.5 2.5L15.5 9.5",
    steal: "M5 3v8a7 7 0 0 0 14 0V3h-4.5v8a2.5 2.5 0 0 1-5 0V3ZM5 7.5h4.5M14.5 7.5H19",
    reverse: "M4 8h13M13 4l4 4l-4 4M20 16H7M11 12l-4 4l4 4",
  };
  const tint = {
    dictate: "#ff8ad8",
    freeze: "#9fe8ff",
    shield: "#d2c2ff",
    steal: "#ffa25c",
    reverse: "#c2fa65",
  };
  const about = {
    dictate: "Choose the piece a rival must play next.",
    freeze: "Block one corner on a rival's next turn.",
    shield: "Blocks the next attack on you by itself.",
    steal: "Take a stored ability from a rival.",
    reverse: "Change the direction of play.",
  };
  const paths = Object.fromEntries(
    Object.entries(marks).map(([k, d]) => [k, new Path2D(d)]),
  );
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let g = null,
    on = false,
    rot = 0,
    past = [],
    saved = null,
    reading = null,
    pulse = null,
    bolt = null,
    toastTimer,
    picking = null,
    problem = "",
    frameTick;

  const svg = (kind) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="' +
    tint[kind] +
    '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    marks[kind] +
    '"/></svg>';
  const chip = (c) => '<i style="background:' + colours[c] + '"></i>';
  const formOf = (id) => placements.find((m) => m.id === id).form;
  function shapeSvg(id, c) {
    const form = formOf(id),
      w = 1 + Math.max(...form.map((i) => i % 20)),
      h = 1 + Math.floor(form.at(-1) / 20);
    return (
      '<svg viewBox="' + [(w - 5) / 2, (h - 5) / 2, 5, 5].join(" ") + '">' +
      form
        .map(
          (i) =>
            '<rect x="' + (i % 20) + '" y="' + Math.floor(i / 20) +
            '" width=".93" height=".93" rx=".14" fill="' + colours[c] + '"/>',
        )
        .join("") +
      "</svg>"
    );
  }
  const save = () => {
    try {
      localStorage.setItem(store, JSON.stringify({ g, rot, past }));
    } catch {}
  };
  const owner = () => power.ownerOf(g, g.active);
  const turnName = () =>
    owner() === null
      ? names[g.active] + " (" + names[1 + (g.sharedTurns % 3)] + "'s go)"
      : names[g.active];

  function describe(e) {
    const by = names[e.by],
      to = names[e.to],
      kind = power.kinds[e.kind]?.name;
    if (e.type === "blocked") return to + "'s Shield blocked " + by + "'s " + kind + ".";
    if (e.type === "collect") return by + " collected " + kind + ".";
    if (e.type === "lost") return by + " covered " + kind + ", but has no free slot.";
    if (e.type === "lapse") return kind + " on " + to + " ended early. It left no legal move.";
    if (e.type === "out") return to + " has no moves left.";
    if (e.type === "pass") return by + " passed.";
    if (e.type !== "use") return "";
    if (e.kind === "dictate") return by + " used Dictate. " + to + " must play the " + e.piece + " piece.";
    if (e.kind === "freeze") return by + " froze one of " + to + "'s corners.";
    if (e.kind === "steal") return by + " stole " + power.kinds[e.stolen].name + " from " + to + ".";
    return by + " reversed the direction of play.";
  }
  function toast(text) {
    if (!text) return;
    clearTimeout(toastTimer);
    $("powerToast").textContent = text;
    $("powerToast").hidden = false;
    toastTimer = setTimeout(() => ($("powerToast").hidden = true), 5000);
  }
  function demand() {
    const e = g.effects[g.active],
      parts = [];
    if (e?.dictate) parts.push("Play your " + e.dictate.piece + " piece this turn.");
    if (e?.freeze) parts.push("Keep off the frozen square this turn.");
    return parts.join(" ");
  }

  // Keep the solver's own variables pointing at the match while it is open.
  function sync() {
    board = g.board.slice();
    colour = brush = g.active;
    home = corners[g.active - 1];
    result = { moves: [], bad: [], used: new Set() };
    source = "Match";
    photo = null;
    overlay = false;
    rank = 0;
    stack = [];
    reading = null;
  }
  function refresh() {
    sync();
    save();
    visionFeed.refresh();
    app();
  }
  function app() {
    if (mode === "live") paintPanel();
    else redraw();
  }
  function remember() {
    past.push(JSON.stringify({ g, rot }));
    if (past.length > 8) past.shift();
  }
  function apply(moves, all) {
    remember();
    const from = g.log.length ? g.log.at(-1) : null;
    for (const cells of moves) power.place(g, cells, all);
    pulse = { cells: moves.flat(), start: performance.now() };
    const fresh = g.log.slice(g.log.lastIndexOf(from) + 1);
    const lines = fresh.map(describe).filter(Boolean);
    if (g.done) lines.push(ending());
    else lines.push(turnName() + " to play. " + demand());
    toast(lines.slice(-3).join(" "));
    navigator.vibrate?.(40);
    if ($("powerPick").open) $("powerPick").close();
    refresh();
    animate();
  }
  function ending() {
    const { winners } = power.standings(g);
    return winners.length === 1
      ? winners[0].name + " wins with " + winners[0].left + " squares left."
      : "Tie: " + winners.map((w) => w.name).join(", ") + ".";
  }

  // Called with each settled camera reading, several times a second.
  function look(scan) {
    const key = scan.join("") + g.turn + g.activated;
    const now = performance.now();
    if (reading?.key !== key) {
      const r = power.read(g, scan, rot);
      reading = { key, r, since: now, scan };
      if (r.state !== "differs") rot = r.turns;
    }
    const { r, since } = reading,
      held = now - since;
    if (g.done) return ending();
    if (r.state === "moves") {
      if (held < HOLD) return "Reading the new piece. Hold still.";
      apply(r.moves, r.added);
      return "Move accepted.";
    }
    if (r.state === "same" || held < HOLD) return "Watching for " + names[g.active] + "'s piece.";
    return r.text;
  }
  // Manual route: an edited grid or an aligned photo.
  function review() {
    restoreTrial();
    const r = power.read(g, board, 0);
    if (r.state === "moves") {
      apply(r.moves, r.added);
      return;
    }
    if (r.state === "same") sync();
    else {
      result = { moves: [], bad: [...r.missing, ...r.added], used: new Set() };
      if (r.turns) {
        board = range(400).map((i) => board[power.toView(i, r.turns)]);
      }
      photo = null;
      overlay = false;
      problem = r.text;
    }
    redraw();
  }

  // Drawing. P maps grid coordinates in the current view to canvas pixels.
  function painter(P, turns) {
    const at = (i) => xy(power.toView(i, turns));
    return {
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
    };
  }
  function trace(ps, close = true) {
    ctx.beginPath();
    ps.forEach((p) => ctx.lineTo(...p));
    if (close) ctx.closePath();
  }
  function outline(ps, stroke, width, fill) {
    trace(ps);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
  function paint(P, turns, now) {
    const v = painter(P, turns),
      calm = still.matches;
    ctx.save();
    ctx.lineJoin = ctx.lineCap = "round";
    const e = g.effects[g.active];
    if (e?.dictate && !g.done) {
      const cells = new Set(power.moves(g).flatMap((m) => m.cells));
      for (const i of cells)
        outline(v.quad(i), colours[g.active] + "bb", 2, colours[g.active] + "4d");
    }
    // A shield glows around the outside edge of its owner's pieces.
    for (let c = 1; c < 5; c++) {
      const p = power.ownerOf(g, c);
      if (p === null || !g.items[p].some((i) => i.kind === "shield" && i.ready)) continue;
      ctx.strokeStyle = tint.shield;
      ctx.lineWidth = 5;
      ctx.shadowColor = tint.shield;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      g.board.forEach((k, i) => {
        if (k !== c) return;
        const [x, y] = xy(power.toView(i, turns));
        const same = (a, b) =>
          a >= 0 && a < 20 && b >= 0 && b < 20 &&
          g.board[power.toView(b * 20 + a, (4 - turns) % 4)] === c;
        for (const [a, b, s, t] of [
          [0, -1, [0, 0], [1, 0]], [1, 0, [1, 0], [1, 1]],
          [0, 1, [1, 1], [0, 1]], [-1, 0, [0, 1], [0, 0]],
        ])
          if (!same(x + a, y + b)) {
            ctx.moveTo(...P(x + s[0], y + s[1]));
            ctx.lineTo(...P(x + t[0], y + t[1]));
          }
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    for (const [c, effect] of Object.entries(g.effects)) {
      if (!effect.freeze) continue;
      const i = effect.freeze.cell,
        q = v.quad(i),
        [x, y] = v.mid(i),
        s = v.scale(i);
      outline(q, "#10131a", 9);
      outline(q, "#e9fbff", 5, "#9fe8ffcc");
      stamp("freeze", x, y, s * 0.8, 1, "#0b4460");
      ctx.beginPath();
      ctx.arc(q[1][0], q[1][1], s * 0.2, 0, 7);
      ctx.fillStyle = colours[c];
      ctx.fill();
    }
    if (pulse && now - pulse.start < 1500) {
      const a = Math.round(255 * (1 - (now - pulse.start) / 1500)).toString(16).padStart(2, "0");
      for (const i of pulse.cells) outline(v.quad(i), "#ffffff" + a, 6);
    }
    for (const { cell, kind } of g.ups) {
      const phase = calm ? 0 : now / 700 + cell,
        [x, y] = v.mid(cell),
        s = v.scale(cell),
        lift = s * (0.22 + (calm ? 0 : 0.1 * Math.sin(phase * 1.7))),
        spin = calm ? 1 : 0.72 + 0.28 * Math.cos(phase);
      outline(v.quad(cell), "#10131a", 7);
      outline(v.quad(cell), tint[kind], 4, tint[kind] + "55");
      ctx.beginPath();
      ctx.ellipse(x, y - lift, s * 0.7 * spin, s * 0.7, 0, 0, 7);
      ctx.fillStyle = "#10131aee";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = tint[kind];
      ctx.stroke();
      stamp(kind, x, y - lift, s * 0.92, spin, tint[kind]);
    }
    if (bolt && now - bolt.start < 1300 && !calm) {
      const centre = (c) => {
        const cells = range(400).filter((i) => g.board[i] === c),
          ps = (cells.length ? cells : [corners[c - 1]]).map(v.mid);
        return [0, 1].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length);
      };
      const [a, b] = [centre(bolt.by), centre(bolt.to)];
      const reach = Math.min(1, (now - bolt.start) / 350);
      for (let n = 0; n < 3; n++) {
        const line = range(13).map((k) => {
          const t = (k / 12) * reach,
            j = k && k < 12 ? 46 : 0;
          return [0, 1].map((d) => a[d] + (b[d] - a[d]) * t + (Math.random() - 0.5) * j);
        });
        trace(line, false);
        ctx.shadowColor = tint[bolt.kind];
        ctx.shadowBlur = 24;
        ctx.strokeStyle = n ? tint[bolt.kind] : "white";
        ctx.lineWidth = n ? 3 : 7;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function stamp(kind, x, y, size, spin, stroke) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale((size / 24) * spin, size / 24);
    ctx.translate(-12, -12);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.2;
    ctx.stroke(paths[kind]);
    ctx.restore();
  }
  const paintGrid = () =>
    paint((x, y) => [56.5 + x * 51, 56.5 + y * 51], turns, performance.now());
  // The camera view redraws itself. The flat grid only needs frames for effects.
  function animate() {
    cancelAnimationFrame(frameTick);
    const until = performance.now() + 1600;
    const step = () => {
      if (!on || mode !== "view") return;
      draw();
      if (performance.now() < until) frameTick = requestAnimationFrame(step);
    };
    step();
  }

  function slots(bar) {
    const p = owner();
    if (p === null) return "";
    return range(g.options.slots)
      .map((i) => {
        const item = g.items[p][i];
        if (!item) return '<span class="slot" aria-label="Empty slot"></span>';
        const why = power.whyNot(g, i),
          name = power.kinds[item.kind].name;
        return (
          '<button class="slot' + (why ? " idle" : "") + '" data-item="' + i +
          '" aria-label="' + name + (why ? ". " + why : "") + '">' + svg(item.kind) +
          (bar ? "" : "<span><b>" + name + "</b>" + (why || about[item.kind]) + "</span>") +
          "</button>"
        );
      })
      .join("");
  }
  function paintPanel() {
    if (!on) return;
    $("powerBar").hidden = !g || mode !== "live";
    $("powerPanel").hidden = !g || mode === "align";
    if (!g) return;
    const { rows } = power.standings(g);
    const must = demand();
    $("powerBar").innerHTML =
      chip(g.active) + "<strong>" + (g.done ? "Finished" : turnName()) +
      "</strong>" + slots(true);
    const last = g.log.map(describe).filter(Boolean).at(-1);
    $("powerPanel").innerHTML =
      '<div class="row"><h2>' + (g.done ? ending() : turnName() + " to play") +
      "</h2><small>" + (g.dir > 0 ? "Clockwise ↻" : "Anticlockwise ↺") + "</small></div>" +
      (must && !g.done
        ? '<div class="demand">' +
          (g.effects[g.active].dictate ? shapeSvg(g.effects[g.active].dictate.piece, g.active) : svg("freeze")) +
          "<span>" + must + "</span></div>"
        : "") +
      (!g.board.some(Boolean)
        ? "<p>" + names[1] + " starts in any corner. Stay on this side of the table until the first piece is down.</p>"
        : last ? '<p class="last">' + last + "</p>" : "") +
      (g.done ? "" : '<div id="powerItems">' + (slots(false) || "<p>The shared colour cannot use abilities.</p>") + "</div>") +
      rows
        .map(
          (r) =>
            '<div class="scoreRow">' + r.colours.map(chip).join("") + r.name +
            '<span class="held">' +
            g.items[r.player]
              .map((i) => '<span class="' + (i.ready ? "" : "wait") + '" title="' + power.kinds[i.kind].name + '">' + svg(i.kind) + "</span>")
              .join("") +
            "</span><strong>" + r.left + "</strong></div>",
        )
        .join("") +
      '<div class="row powerActions"><button data-act="undo"' + (past.length ? "" : " disabled") +
      '>Undo turn</button><button data-act="pass"' + (g.done ? " disabled" : "") +
      '>Pass</button><button data-act="new">New match</button></div>';
  }
  // Runs after the solver's own render.
  function render() {
    $("solverView").classList.toggle("editing", mode === "edit");
    if (mode === "view" || mode === "live") $("heading").textContent = "Power Play";
    if (mode === "view") {
      $("status").textContent = result.bad.length ? "Check board" : "Turn " + (g ? g.turn + 1 : 1);
      if (result.bad.length)
        $("message").textContent = problem + " Edit the marked squares, or tap Discard.";
    }
    $("discard").hidden = !result.bad.length || mode !== "view";
    paintPanel();
  }

  // Choosing a target. The dialog only ever lists valid options.
  function use(index) {
    const why = power.whyNot(g, index);
    if (why) return toast(why);
    const { kind } = g.items[owner()][index];
    const targets = power.kinds[kind].attack
      ? power.rivals(g).filter((c) => power.optionsFor(g, kind, c).length)
      : [];
    picking = { index, kind, targets, target: targets[0], choice: null };
    paintPick();
    $("powerPick").showModal();
  }
  function paintPick() {
    const { kind, targets, target, choice } = picking;
    const o = target ? power.optionsFor(g, kind, target) : [];
    let body = "",
      action = "Reverse play";
    if (kind === "dictate") {
      body = '<div class="pieces">' +
        o.map((p) =>
          '<button data-choice="' + p.piece + '" aria-pressed="' + (choice === p.piece) + '" aria-label="' +
          p.piece + " piece, " + p.n + ' placements">' + shapeSvg(p.piece, target) + p.n + "</button>",
        ).join("") + "</div><p>Numbers show legal placements.</p>";
      action = choice ? "Make " + names[target] + " play " + choice : "Choose a piece";
    } else if (kind === "freeze") {
      const facing = mode === "live" ? rot : turns;
      const where = (i) => xy(power.toView(i, facing));
      body = '<svg id="freezeMap" viewBox="0 0 20 20"><rect width="20" height="20" fill="#10131a"/>' +
        g.board.map((c, i) => {
          const [x, y] = where(i);
          return c ? '<rect x="' + x + '" y="' + y + '" width=".94" height=".94" rx=".12" fill="' + colours[c] + (c === target ? "" : "66") + '"/>' : "";
        }).join("") +
        o.map((p) => {
          const [x, y] = where(p.cell);
          return '<circle cx="' + (x + 0.5) + '" cy="' + (y + 0.5) + '" r=".62" fill="' + (choice === p.cell ? "#fff" : tint.freeze) + '" stroke="#10131a" stroke-width=".16"/>';
        }).join("") + "</svg><p>" +
        (choice === null ? "Tap one of the marked corners." : "Leaves " + o.find((p) => p.cell === choice).left + " of " + o[0].total + " placements.") + "</p>";
      action = choice === null ? "Choose a corner" : "Freeze this corner";
    } else if (kind === "steal") {
      body = '<div class="loot">' + o.map((i) =>
        '<button data-choice="' + i.index + '" aria-pressed="' + (choice === i.index) + '">' + svg(i.kind) + power.kinds[i.kind].name + "</button>").join("") + "</div>";
      action = choice === null ? "Choose an ability" : "Steal it";
    }
    $("pickBody").innerHTML =
      '<div class="row pickTitle">' + svg(kind) + "<h2>" + power.kinds[kind].name + "</h2></div><p>" + about[kind] + "</p>" +
      (targets.length
        ? '<div class="row targets">' + targets.map((c) => {
            const shielded = g.items[power.ownerOf(g, c)].some((i) => i.kind === "shield" && i.ready);
            return '<button data-target="' + c + '" aria-pressed="' + (c === target) + '" style="--chip:' + colours[c] + '">' + chip(c) + names[c] + (shielded ? svg("shield") : "") + "</button>";
          }).join("") + "</div>"
        : "") + body;
    $("pickGo").textContent = action;
    $("pickGo").disabled = !!targets.length && choice === null;
  }
  $("pickBody").onclick = (e) => {
    const button = e.target.closest("button"),
      map = e.target.closest("#freezeMap");
    if (button?.dataset.target) {
      picking.target = +button.dataset.target;
      picking.choice = null;
    } else if (button) {
      picking.choice = picking.kind === "steal" ? +button.dataset.choice : button.dataset.choice;
    } else if (map) {
      const box = map.getBoundingClientRect(),
        x = ((e.clientX - box.left) / box.width) * 20 - 0.5,
        y = ((e.clientY - box.top) / box.height) * 20 - 0.5,
        facing = mode === "live" ? rot : turns;
      const far = (o) => {
        const [a, b] = xy(power.toView(o.cell, facing));
        return Math.hypot(a - x, b - y);
      };
      const near = power.optionsFor(g, "freeze", picking.target).sort((a, b) => far(a) - far(b))[0];
      if (far(near) > 2.5) return;
      picking.choice = near.cell;
    } else return;
    paintPick();
  };
  $("pickGo").onclick = () => {
    const { index, kind, target, choice } = picking;
    const before = JSON.stringify({ g, rot });
    const e = power.activate(g, index, {
      target,
      piece: kind === "dictate" ? choice : undefined,
      cell: kind === "freeze" ? choice : undefined,
      steal: kind === "steal" ? choice : undefined,
    });
    $("powerPick").close();
    if (e.error) return toast(e.error);
    past.push(before);
    if (past.length > 8) past.shift();
    if (e.to) bolt = { by: e.by, to: e.to, kind, start: performance.now() };
    toast(describe(e));
    navigator.vibrate?.([30, 40, 80]);
    refresh();
    animate();
  };
  $("pickBack").onclick = () => $("powerPick").close();

  function setup() {
    $("powerBegin").textContent = g && !g.done && g.turn ? "Replace current match" : "Start match";
    $("powerSetup").showModal();
  }
  $("powerBegin").onclick = () => {
    g = power.create({ players: +$("powerPlayers").value, count: +$("powerCount").value });
    rot = 0;
    past = [];
    $("powerSetup").close();
    refresh();
  };
  $("powerCancel").onclick = () => $("powerSetup").close();
  $("powerSetup").onclose = () => {
    if (!g) leave();
  };
  $("powerLegend").innerHTML = Object.keys(marks)
    .map((k) => "<div>" + svg(k) + "<span><strong>" + power.kinds[k].name + "</strong>" + about[k] + "</span></div>")
    .join("");

  function click(e) {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.item) return use(+button.dataset.item);
    const act = button.dataset.act;
    if (act === "new") return setup();
    if (act === "undo" && past.length) {
      ({ g, rot } = JSON.parse(past.pop()));
      toast("Undone. Take back the last piece if it is still on the board.");
      refresh();
    }
    if (act === "pass" && confirm("Pass " + turnName() + "'s turn?")) {
      remember();
      power.pass(g);
      toast(turnName() + " to play. " + demand());
      refresh();
    }
  }
  $("powerPanel").onclick = $("powerBar").onclick = click;
  $("powerToast").onclick = () => ($("powerToast").hidden = true);
  $("discard").onclick = () => {
    sync();
    redraw();
  };

  function enter() {
    if (on) return;
    if (["live", "align"].includes(mode)) cancelCamera();
    restoreTrial();
    if (mode === "edit") mode = "view";
    saved = { board, colour, home, source, photo, overlay, stack, turns, rank };
    on = true;
    turns = 0;
    $("solverView").classList.add("powered");
    $("powerTab").classList.add("active");
    $("jumpScan").classList.remove("active");
    if (g) refresh();
    else {
      board = Array(400).fill(0);
      result = { moves: [], bad: [], used: new Set() };
      photo = null;
      redraw();
      setup();
    }
    window.scrollTo(0, 0);
  }
  function leave() {
    if (!on) return;
    stop();
    on = false;
    mode = "view";
    ({ board, colour, home, source, photo, overlay, stack, turns, rank } = saved);
    if (photo) points = photo.points;
    $("solverView").classList.remove("powered", "editing");
    $("powerTab").classList.remove("active");
    $("jumpScan").classList.add("active");
    $("powerBar").hidden = $("powerPanel").hidden = $("powerToast").hidden = $("discard").hidden = true;
    analyse();
  }
  $("powerTab").onclick = () => {
    if (!$("match").hidden) $("jumpScan").click();
    enter();
  };
  // Restore the solver before the other tabs run their own handlers.
  $("jumpScan").addEventListener("click", leave, true);
  $("playTab").addEventListener("click", leave, true);

  try {
    const old = JSON.parse(localStorage.getItem(store));
    if (old?.g?.version === 1) ({ g, rot, past } = old);
  } catch {}

  return {
    get on() {
      return on;
    },
    // What the loose-piece finder should look for on this turn.
    goal() {
      const id = g.effects[g.active]?.dictate?.piece;
      return {
        move: id ? { id, form: formOf(id), cells: formOf(id) } : null,
        left: power.squaresLeft(g, g.active),
      };
    },
    look,
    review,
    render,
    paintGrid: () => g && paintGrid(),
    paint: (P, now) => paint(P, rot, now),
    peek: () => ({ g, rot }),
  };
})();
