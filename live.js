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
  const config = () => [colour, home, players, shared, owner].join("-");
  const prompts = {
    search:
      "Fit the entire grid in view. Hold the phone parallel to the board.",
    verify: "Grid found. Hold still while colours settle.",
    solving: "Checking legal moves…",
    invalid:
      "Check for glare or hands. Use Capture to correct the marked cells.",
    error: "Live tracking unavailable. Use Capture to align the grid manually.",
  };
  function update(d) {
    data = d;
    if (d.points) {
      points = d.points;
      lastSeen = performance.now();
    }
    const ready = d.state === "ready",
      m = d.move;
    $("freeze").disabled = !ready;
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
      worker = new Worker("live-worker.js?v=11");
      worker.onmessage = ({ data: d }) => {
        if (!d.busy) busy = false;
        if (d.config !== config() || mode !== "live") return;
        update(d);
      };
      worker.onerror = fail;
    } catch {
      fail();
    }
  }
  function draw(path) {
    const now = performance.now();
    if (worker && !busy && now >= next) {
      next = now + 90;
      sample.drawImage(frame, 0, 0, n, n);
      const { buffer } = sample.getImageData(0, 0, n, n).data;
      sent.getContext("2d").drawImage(frame, 0, 0);
      busy = true;
      worker.postMessage(
        { buffer, n, colour, home, players, shared, owner, config: config() },
        [buffer],
      );
    }
    if (data?.points && now - lastSeen > 800) clear();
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
    }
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
    clear();
  };
  $("liveCorner").onchange = (e) => {
    home = +e.target.value;
    clear();
  };
  $("freeze").onclick = () => {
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
  return { start, end, draw };
})();
