// Camera UI is independent of the saved solver position until Freeze is tapped.
const visionFeed = (() => {
  const n = 400,
    small = document.createElement("canvas");
  small.width = small.height = n;
  const sample = small.getContext("2d", { willReadFrequently: true });
  const sent = document.createElement("canvas"),
    snapshot = document.createElement("canvas");
  sent.width = sent.height = snapshot.width = snapshot.height = 1100;
  let worker,
    tick,
    busy = false,
    next = 0,
    data = null,
    lastSeen = 0,
    lastText = "",
    shown = false;
  const pieceSize = 960;
  const tray = document.createElement("canvas");
  tray.width = tray.height = pieceSize;
  const tc = tray.getContext("2d", { willReadFrequently: true });
  let automatic = true,
    misses = 0,
    confirmations = 0,
    lastGrid = "",
    cachedGoal = null;
  let looseMode = false,
    locked = null,
    goal = null,
    history = [],
    generation = 0,
    paused = false;
  function chooseGoal() {
    goal = null;
    if (referee?.on) {
      goal = referee.goal();
      return;
    }
    if (!locked) return;
    if (
      cachedGoal &&
      cachedGoal.colour === colour &&
      cachedGoal.home === home
    ) {
      goal = cachedGoal;
      return;
    }
    const start = locked[home]
      ? (corners.find((i) => !locked[i]) ?? home)
      : home;
    const r = solve(locked, colour, start, players, shared, owner);
    if (!r.bad.length)
      goal = {
        move: r.moves[0],
        left: 89 - locked.filter((v) => v === colour).length,
      };
  }
  function changeLens(value) {
    looseMode = value;
    misses = 0;
    confirmations = 0;
    lastGrid = "";
    $("autoMode").setAttribute("aria-pressed", automatic);
    generation++;
    paused = false;
    history = [];
    data = null;
    lastText = "";
    next = 0;
    $("boardMode").setAttribute("aria-pressed", !automatic && !value);
    $("looseMode").setAttribute("aria-pressed", !automatic && value);
    $("heading").textContent = value ? "Piece finder" : "Live solver";
    $("liveOptions").hidden = value;
    $("captureFrame").hidden = value;
    $("freeze").textContent = "Freeze";
    $("freeze").disabled = true;
    if (value) {
      chooseGoal();
      reportPieces(null);
    } else clear();
  }
  function setMode(auto, loose) {
    if (auto === automatic && loose === looseMode) return;
    automatic = auto;
    changeLens(loose);
  }
  $("autoMode").onclick = () => setMode(true, looseMode);
  $("boardMode").onclick = () => setMode(false, false);
  $("looseMode").onclick = () => setMode(false, true);

  // Both analysers share a single MediaStream. Keep the camera framing
  // fixed in Auto and map the square grid coordinates into the full frame.
  function videoRect() {
    const w = video.videoWidth,
      h = video.videoHeight;
    const s = 1100 / Math.max(1, w, h);
    return [(1100 - w * s) / 2, (1100 - h * s) / 2, w * s, h * s];
  }
  function trayBuffer() {
    const k = pieceSize / 1100;
    tc.fillStyle = "#10131a";
    tc.fillRect(0, 0, pieceSize, pieceSize);
    tc.drawImage(video, ...videoRect().map((v) => v * k));
    return tc.getImageData(0, 0, pieceSize, pieceSize).data.buffer;
  }
  function gridBuffer() {
    const w = video.videoWidth,
      h = video.videoHeight,
      z = Math.min(w, h);
    sample.drawImage(video, (w - z) / 2, (h - z) / 2, z, z, 0, 0, n, n);
    return sample.getImageData(0, 0, n, n).data.buffer;
  }
  function checkScene(d) {
    if (!automatic) return false;
    if (looseMode) {
      if (d.state === "gridCandidate") {
        // Require consecutive matching positions before replacing a recommendation.
        if (d.signature === lastGrid) changeLens(false);
        else {
          lastGrid = d.signature;
          data = null;
          $("freeze").disabled = true;
          $("status").textContent = "Checking grid";
        }
        return true;
      }
      lastGrid = "";
    } else {
      misses = d.state === "search" ? misses + 1 : 0;
      confirmations = d.evidence ? confirmations + 1 : 0;
      if (d.state === "trayFocus" || confirmations >= 2) {
        changeLens(true);
        return true;
      }
    }
    return false;
  }
  function reportPieces(d) {
    const m = goal?.move;
    const found = d?.found;
    const size = paused ? d?.rawSeen : d?.seen;
    const id = m?.id;
    const icon = m
      ? '<svg viewBox="' +
        [
          (1 + Math.max(...m.form.map((i) => i % 20)) - 5) / 2,
          (1 + Math.floor(m.form.at(-1) / 20) - 5) / 2,
          5,
          5,
        ].join(" ") +
        '" aria-label="Target ' +
        id +
        '">' +
        m.form
          .map(
            (i) =>
              '<rect x="' +
              (i % 20) +
              '" y="' +
              Math.floor(i / 20) +
              '" width=".94" height=".94" rx=".12" fill="' +
              colours[colour] +
              '"/>',
          )
          .join("") +
        "</svg>"
      : "";
    const text = !goal
      ? "Scan the board for a recommendation."
      : !m
        ? referee?.on
          ? "Play any piece, then pan back to the board."
          : "No legal moves on the scanned board."
        : found
          ? referee?.on
            ? "You must play the outlined piece."
            : "Pick up the outlined piece."
          : "Spread pieces apart, flat and face up.";
    $("status").textContent = paused
      ? "Frozen"
      : found
        ? "Piece found"
        : m
          ? "Looking for " + id
          : "Counting";
    $("status").classList.toggle("locked", !!found);
    $("freeze").disabled = !d;
    $("liveReport").innerHTML =
      '<div class="row finder">' +
      icon +
      "<div><h2>" +
      names[colour] +
      (id ? " · " + id + " piece" : "") +
      '</h2><div class="sub">' +
      text +
      '</div></div></div><div class="stats"><div><span>' +
      (size == null ? "…" : size > 89 ? "Check" : size) +
      "</span>Visible squares ≈</div><div><span>" +
      (goal?.left ?? "–") +
      "</span>Squares left</div><div><span>" +
      (m ? goal.left - m.cells.length : "–") +
      "</span>After move</div></div>";
  }
  function drawPieces(path, now) {
    const w = video.videoWidth,
      h = video.videoHeight,
      s = 1100 / Math.max(w, h);
    const x = (1100 - w * s) / 2,
      y = (1100 - h * s) / 2;
    if (paused) ctx.drawImage(snapshot, 0, 0);
    else {
      ctx.fillStyle = "#10131a";
      ctx.fillRect(0, 0, 1100, 1100);
      ctx.drawImage(video, x, y, w * s, h * s);
      if (worker && !busy && now >= next) {
        next = now + 120;
        const buffer = trayBuffer();
        sent.getContext("2d").drawImage(tray, 0, 0, 1100, 1100);
        const boardProbe = automatic ? gridBuffer() : null;
        busy = true;
        worker.postMessage(
          {
            buffer,
            n: pieceSize,
            config: config(),
            colour,
            looseMode: true,
            boardProbe,
            target: goal?.move?.id,
          },
          boardProbe ? [buffer, boardProbe] : [buffer],
        );
      }
    }
    if (data?.found && (paused || now - lastSeen < 1000)) {
      const { cells, pitch, theta } = data.found;
      const scale = 1100 / pieceSize,
        cos = Math.cos(theta),
        sin = Math.sin(theta);
      for (const { x, y } of cells) {
        const box = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => [
          (x + (a * cos - b * sin) * pitch * 0.48) * scale,
          (y + (a * sin + b * cos) * pitch * 0.48) * scale,
        ]);
        path(box, "#10131a", 8);
        if (referee?.on) {
          ctx.shadowColor = colours[colour];
          ctx.shadowBlur = 24 + 14 * Math.sin(now / 180);
          path(box, "white", 9);
          path(box, colours[colour], 6, colours[colour] + "66");
          ctx.shadowBlur = 0;
        } else path(box, "#c2fa65", 5, "#bcff6952");
      }
      const cx = (cells.reduce((v, p) => v + p.x, 0) / cells.length) * scale;
      const top =
        Math.min(...cells.map((p) => p.y)) * scale - pitch * scale * 0.8;
      const bottom =
        Math.max(...cells.map((p) => p.y)) * scale + pitch * scale * 0.8;
      const sign = top < 120 ? -1 : 1;
      const tip = sign > 0 ? top : bottom;
      ctx.save();
      ctx.translate(cx, tip);
      ctx.scale(1, sign);
      path(
        [
          [-23, -32],
          [23, -32],
          [0, 0],
        ],
        "#10131a",
        5,
        "#c2fa65",
      );
      ctx.restore();
      const label = goal.move.id + " · " + cells.length + " sq";
      ctx.fillStyle = "#c2fa65";
      ctx.beginPath();
      const lx = Math.max(116, Math.min(984, cx)),
        ly = tip - sign * 65;
      ctx.roundRect(lx - 110, ly - 32, 220, 64, 16);
      ctx.fill();
      ctx.fillStyle = "#10131a";
      ctx.font = "bold 36px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(label, lx, ly + 12);
    }
    tick = requestAnimationFrame(() => {
      if (mode === "live") cameraDraw();
    });
  }
  const config = () =>
    [colour, home, players, shared, owner, generation, !!referee?.on].join("-");
  const prompts = {
    search:
      "Fit the entire grid in view. Hold the phone parallel to the board.",
    verify: "Grid found. Hold still while colours settle.",
    solving: "Checking legal moves…",
    invalid:
      "Check for glare or hands. Use Capture to correct the marked cells.",
    error: "Live tracking unavailable. Use Capture to align the grid manually.",
  };
  // In Power Play the referee judges each settled reading.
  function follow(d) {
    const steady = d.state === "board";
    const text = steady ? referee.look(d.board) : prompts[d.state];
    $("status").textContent =
      { board: "● Live", verify: "Reading grid", error: "Manual" }[d.state] ||
      "Searching";
    $("status").classList.toggle("locked", steady);
    $("liveHome").hidden = true;
    if (lastText === text) return;
    lastText = text;
    $("liveReport").innerHTML = "<p>" + text + "</p>";
  }
  function update(d) {
    data = d;
    if (d.points) {
      points = d.points;
      lastSeen = performance.now();
    }
    if (referee?.on) return follow(d);
    const ready = d.state === "ready",
      m = d.move;
    $("freeze").disabled = !ready;
    if (ready) {
      locked = d.board;
      cachedGoal = { colour, home, move: d.move, left: d.left[colour - 1] };
    }
    if (ready) snapshot.getContext("2d").drawImage(sent, 0, 0);
    const key = JSON.stringify([d.state, d.board, d.config]);
    if (lastText === key) return;
    lastText = key;
    $("status").textContent =
      {
        ready: "● Live",
        verify: "Reading grid",
        solving: "Calculating",
        invalid: "Check scan",
        error: "Manual",
      }[d.state] || "Searching";
    $("status").classList.toggle("locked", ready);
    $("liveHome").hidden = !(ready && d.first);
    if (ready && d.first) {
      $("liveCorner").innerHTML = corners
        .map(
          (i) =>
            '<option value="' +
            i +
            '" ' +
            (d.start === i ? "selected " : "") +
            (d.board[i] ? "disabled" : "") +
            ">" +
            label(i) +
            "</option>",
        )
        .join("");
    }
    $("liveReport").innerHTML = ready
      ? '<div class="row"><b>' +
        names[colour] +
        "</b><h2>" +
        (m ? m.id + " piece" : "No legal moves") +
        "</h2></div>" +
        '<div class="sub">' +
        (m
          ? m.cells.map(label).join(" · ") +
            " &nbsp; · &nbsp; " +
            m.block +
            (m.block === 1 ? " blocked corner" : " blocked corners")
          : "Check the colours and grid alignment.") +
        "</div>" +
        '<div class="stats"><div><span>' +
        d.count +
        "</span>Moves</div><div><span>" +
        d.remaining +
        "</span>Pieces left</div><div><span>" +
        d.open +
        "</span>Open corners</div></div>" +
        '<div class="liveLeft">Squares left ' +
        d.left
          .map(
            (v, i) =>
              '<strong title="' +
              names[i + 1] +
              '"><i style="background:' +
              colours[i + 1] +
              '"></i>' +
              v +
              "</strong>",
          )
          .join("") +
        "</div>"
      : "<p>" + prompts[d.state] + "</p>";
  }
  function clear() {
    lastText = "";
    points = defaultPoints(75);
    update({ state: "search" });
  }
  function fail() {
    if (looseMode) changeLens(false);
    $("autoMode").disabled = true;
    $("looseMode").disabled = true;
    worker?.terminate();
    worker = null;
    busy = false;
    update({ state: "error" });
  }
  function end() {
    cancelAnimationFrame(tick);
    worker?.terminate();
    worker = null;
    busy = false;
    data = null;
    $("status").classList.remove("locked");
    $("solverView").classList.remove("tracking");
    $("livePanel").hidden = true;
    if (shown) {
      $("controls").hidden = false;
      shown = false;
    }
  }
  function start() {
    end();
    shown = true;
    automatic = true;
    cachedGoal = null;
    $("autoMode").disabled = false;
    $("looseMode").disabled = false;
    locked =
      source !== "Demo board" && !result.bad.length && !referee?.on
        ? board.slice()
        : null;
    changeLens(false);
    next = 0;
    lastSeen = 0;
    $("solverView").classList.add("tracking");
    $("livePanel").hidden = false;
    $("controls").hidden = true;
    $("livePalette").innerHTML = [1, 2, 3, 4]
      .map(
        (c) =>
          '<button value="' +
          c +
          '" style="--chip:' +
          colours[c] +
          '" aria-pressed="' +
          (colour === c) +
          '"><i></i>' +
          names[c] +
          "</button>",
      )
      .join("");
    clear();
    try {
      worker = new Worker("live-worker.js?v=15");
      worker.onmessage = ({ data: d }) => {
        if (!d.busy) busy = false;
        if (d.config !== config() || mode !== "live") return;
        if (paused || checkScene(d)) return;
        if (looseMode) {
          data = d;
          lastSeen = performance.now();
          snapshot.getContext("2d").drawImage(sent, 0, 0);
          d.rawSeen = d.seen;
          history.push(d.seen);
          if (history.length > 3) history.shift();
          if (history.length === 3)
            d.seen = history.slice().sort((a, b) => a - b)[1];
          reportPieces(d);
          return;
        }
        update(d);
      };
      worker.onerror = fail;
    } catch {
      fail();
    }
  }
  function draw(path) {
    const now = performance.now();
    if (looseMode) return drawPieces(path, now);
    if (worker && !busy && now >= next) {
      next = now + 90;
      sample.drawImage(frame, 0, 0, n, n);
      const { buffer } = sample.getImageData(0, 0, n, n).data;
      sent.getContext("2d").drawImage(frame, 0, 0);
      const piecesProbe = automatic && misses >= 1 ? trayBuffer() : null;
      busy = true;
      worker.postMessage(
        {
          buffer,
          n,
          colour,
          home,
          players,
          shared,
          owner,
          config: config(),
          automatic,
          raw: !!referee?.on,
          piecesProbe,
          pieceSize,
          target: referee?.on
            ? referee.goal().move?.id
            : cachedGoal?.colour === colour
              ? cachedGoal.move?.id
              : null,
        },
        piecesProbe ? [buffer, piecesProbe] : [buffer],
      );
    }
    if (data?.points && now - lastSeen > 800) clear();
    ctx.save();
    if (automatic) {
      const [x, y, w, h] = videoRect(),
        side = Math.min(w, h);
      ctx.fillStyle = "#10131a";
      ctx.fillRect(0, 0, 1100, 1100);
      ctx.drawImage(video, x, y, w, h);
      ctx.translate((1100 - side) / 2, (1100 - side) / 2);
      ctx.scale(side / 1100, side / 1100);
    }
    if (!data?.points) {
      points = defaultPoints(75);
      ctx.save();
      ctx.setLineDash([24, 16]);
      path(points, "#ffffffa0", 3);
      ctx.restore();
    } else {
      const P = projector(data.points);
      path(data.points, data.state === "ready" ? "#c2fa65" : "#ffcb60", 4);
      if ($("showLattice").checked) {
        for (let i = 1; i < 20; i++) {
          path([P(i, 0), P(i, 20)], "#ffffff57", 1.6);
          path([P(0, i), P(20, i)], "#ffffff57", 1.6);
        }
      }
      for (const i of data.move?.cells || data.bad || []) {
        const [x, y] = xy(i),
          quad = [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)];
        const bad = data.state === "invalid";
        path(quad, "#10151ac9", 9);
        path(
          quad,
          bad ? "#ff7788" : "white",
          5,
          bad ? "#fc395572" : colours[colour] + "ca",
        );
        if (!bad) {
          ctx.save();
          ctx.clip();
          ctx.lineWidth = 4;
          ctx.strokeStyle = "#ffffff96";
          const offset = (now / 90) % 18;
          ctx.beginPath();
          for (let j = -90; j < 100; j += 18) {
            ctx.moveTo(quad[0][0] + j + offset, quad[0][1] - 25);
            ctx.lineTo(quad[0][0] + j + offset - 115, quad[0][1] + 90);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
      if (referee?.on) referee.paint(P, now);
    }
    ctx.restore();
    tick = requestAnimationFrame(() => {
      if (mode === "live") cameraDraw();
    });
  }
  $("livePalette").onclick = (e) => {
    const el = e.target.closest("button");
    if (!el) return;
    colour = +el.value;
    home = corners[colour - 1];
    for (const button of $("livePalette").children)
      button.setAttribute("aria-pressed", +button.value === colour);
    changeLens(looseMode);
  };
  $("liveCorner").onchange = (e) => {
    home = +e.target.value;
    changeLens(false);
  };
  $("freeze").onclick = () => {
    if (looseMode) {
      paused = !paused;
      generation++;
      $("freeze").textContent = paused ? "Resume" : "Freeze";
      reportPieces(data);
      return;
    }
    if (data?.state !== "ready") return;
    const img = document.createElement("canvas");
    img.width = img.height = 1100;
    img.getContext("2d").drawImage(snapshot, 0, 0);
    stack.push(board.slice());
    board = data.board.slice();
    points = data.points;
    home = data.start;
    photo = { img, points };
    turns = 0;
    overlay = true;
    source = "Live scan";
    stop();
    finish();
  };
  // The turn or its forced piece changed while the camera was open.
  function refresh() {
    if (mode === "live" && looseMode) changeLens(true);
  }
  return { start, end, draw, refresh, isLoose: () => looseMode };
})();
