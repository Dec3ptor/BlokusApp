const $ = (id) => document.getElementById(id),
  ctx = $("grid").getContext("2d");
const colours = ["#343945", "#478cff", "#ffcc43", "#ff565d", "#39d594"];
const icons = {
  camera: "M3 6H7L9 3H15L17 6H21V20H3Z M16 13A4 4 0 1 1 8 13A4 4 0 1 1 16 13",
  image: "M3 3H21V21H3Z M3 17L9 11L14 16L17 13L21 17 M15 8h1",
  focus: "M3 8V3H8M16 3H21V8M21 16V21H16M8 21H3V16M8 8H16V16H8Z",

  help: "M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M9 9A3 3 0 1 1 13 12L12 14M12 17v.2",
  edit: "M4 16L17 3L21 7L8 20L3 21ZM14 6L18 10",
  undo: "M9 4L3 10L9 16M4 10H14Q21 10 21 20",
  trash: "M3 6H21M9 3H15M6 6L7 21H17L18 6M10 10V17M14 10V17",
};
document
  .querySelectorAll("[data-icon]")
  .forEach((el) =>
    el.insertAdjacentHTML(
      "afterbegin",
      '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="' +
        icons[el.dataset.icon] +
        '"/></svg>',
    ),
  );
$("help").onclick = () => $("guide").showModal();
const blank = () => Array(400).fill(0);
let board = blank(),
  colour = 1,
  brush = 1,
  mode = "view",
  source = "Demo board",
  result,
  rank = 0,
  photo = null,
  overlay = false,
  stack = [],
  home = 0,
  drag = -1;
function demo() {
  board = blank();
  const sample = [
    [
      0, 20, 40, 41, 61, 68, 82, 83, 85, 86, 87, 88, 103, 104, 123, 144, 145,
      146, 147, 166, 187, 188, 207, 226, 227, 243, 244, 245, 263, 264,
    ],
    [
      19, 37, 38, 39, 56, 58, 75, 76, 77, 93, 94, 96, 112, 113, 129, 132, 149,
      150, 151, 169, 172, 174, 175, 176, 192, 193, 196, 197, 212, 213,
    ],
    [
      28, 29, 49, 69, 89, 108, 127, 128, 148, 168, 189, 190, 210, 211, 214, 230,
      232, 233, 234, 254, 275, 295, 315, 316, 336, 357, 358, 378, 398, 399,
    ],
    [
      215, 216, 228, 229, 236, 247, 249, 250, 251, 253, 255, 256, 265, 266, 267,
      268, 272, 273, 274, 284, 293, 303, 304, 305, 323, 342, 360, 361, 362, 380,
    ],
  ];
  sample.forEach((cells, k) => cells.forEach((i) => (board[i] = k + 1)));
  turns = 0;
  source = "Demo board";
  photo = null;
  overlay = false;
  stack = [];
  mode = "view";
  analyse();
}
function tile(g, x, y, w, c, ghost = false) {
  const box = (y, h, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, w, h, w * 0.16);
    g.fill();
  };
  box(y, w, colours[c]);
  if (c) {
    box(y, w * 0.92, "#ffffff14");
    box(y, w * 0.13, "#ffffff26");
  }
  if (ghost) {
    g.beginPath();
    g.roundRect(x, y, w, w, w * 0.16);
    g.strokeStyle = "white";
    g.lineWidth = w * 0.065;
    g.stroke();
    g.save();
    g.clip();
    g.strokeStyle = "#fff9";
    g.lineWidth = w * 0.08;
    for (let i = -1; i < 2; i += 0.32) {
      g.beginPath();
      g.moveTo(x + i * w, y);
      g.lineTo(x + (i + 1) * w, y + w);
      g.stroke();
    }
    g.restore();
  }
}
let turns = 0;
function viewIndex(i, n = turns, width = 20) {
  for (let k = 0; k < n; k++)
    i = (i % width) * width + width - 1 - Math.floor(i / width);
  return i;
}
function viewLabel(i) {
  return label(viewIndex(i));
}
let trial = null,
  detail = false;
function rotateView(n) {
  turns = (turns + n + 4) % 4;
  render();
}
$("turnBoard").onclick = () => rotateView(1);
$("turnLeft").onclick = () => rotateView(-1);
$("myView").onclick = () => {
  const i = corners.find((i) => board[i] === colour) ?? home;
  turns = 3 - corners.indexOf(i);
  render();
};
$("jumpScan").onclick = () => {
  $("scan").click();
};
$("hint").onclick = () => {
  rank = 0;
  detail = !detail;
  render();
  $("frame").scrollIntoView({ block: "nearest", behavior: "smooth" });
};
function restoreTrial() {
  if (!trial) return;
  ({ board, photo, overlay, source, rank } = trial);
  trial = null;
}
$("tryMove").onclick = () => {
  if (trial) restoreTrial();
  else {
    const m = result.moves[rank];
    if (!m) return;
    trial = { board, photo, overlay, source, rank };
    board = m.next.slice();
    overlay = false;
    source = "Preview";
  }
  render();
};
function standings() {
  const panel = $("standings");
  panel.hidden = mode !== "view" || !!result.bad.length;
  if (panel.hidden) return;
  const groups =
    players === 2
      ? [
          [1, 3],
          [2, 4],
        ]
      : [1, 2, 3, 4]
          .filter((c) => players !== 3 || c !== shared)
          .map((c) => [c]);
  const rows = groups
    .map((group) => ({
      title: group.map((c) => names[c]).join(" + "),
      count: group.length * 89 - board.filter((i) => group.includes(i)).length,
      group,
    }))
    .sort((a, b) => a.count - b.count);
  const over = [1, 2, 3, 4].every(
    (c) =>
      board.includes(c) && !legal(board, c, inventory(board, c).used, 0).length,
  );
  const winners = rows
    .filter((r) => r.count === rows[0].count)
    .map((r) => r.title);
  panel.innerHTML =
    '<div class="row"><h2>Squares left</h2><small>Lowest wins</small></div>' +
    rows
      .map(
        (r) =>
          '<div class="scoreRow">' +
          r.group
            .map((c) => '<i style="background:' + colours[c] + '"></i>')
            .join("") +
          r.title +
          "<strong>" +
          r.count +
          "</strong></div>",
      )
      .join("") +
    (over
      ? "<p><b>" +
        (winners.length === 1
          ? winners[0] + " wins"
          : "Tie · " + winners.join(" / ")) +
        "</b></p>"
      : "");
}
function draw() {
  if (["align", "live"].includes(mode) || (overlay && mode == "view")) {
    ctx.save();
    if (mode === "view") {
      ctx.translate(550, 550);
      ctx.rotate((turns * Math.PI) / 2);
      ctx.translate(-550, -550);
    }
    cameraDraw();
    ctx.restore();
    return;
  }
  ctx.clearRect(0, 0, 1100, 1100);
  ctx.textAlign = "center";
  ctx.font = "500 21px system-ui";
  ctx.fillStyle = "#939cae";
  for (let i = 0; i < 20; i++) {
    ctx.fillText("ABCDEFGHIJKLMNOPQRST"[i], 83 + i * 51, 39);
    ctx.fillText(i + 1, 29, 91 + i * 51);
  }
  for (const [i, c] of board.entries()) {
    const j = viewIndex(i),
      x = 58 + (j % 20) * 51,
      y = 58 + Math.floor(j / 20) * 51;
    const ghost =
      !trial && mode == "view" && result.moves[rank]?.cells.includes(i);
    tile(ctx, x, y, 48, ghost ? colour : c, ghost);
    if (result.bad.includes(i)) {
      ctx.fillStyle = "white";
      ctx.fillText("!", x + 24, y + 32);
    }
  }
}
function palette() {
  const edit = mode == "edit";
  $("palette").innerHTML = [1, 2, 3, 4, ...(edit ? [0] : [])]
    .map(
      (c) =>
        `<button style="--c:${colours[c]}" class="${c == (edit ? brush : colour) ? "chosen" : ""}" onclick="choose(${c})"><i style="background:${colours[c]}"></i>${c ? names[c] : "Erase"}</button>`,
    )
    .join("");
}
function choose(c) {
  if (mode == "edit") {
    brush = c;
    palette();
    return;
  }
  colour = c;
  home = corners[c - 1];
  analyse();
}
let players = 4,
  shared = 4,
  owner = 1;
$("players").onchange = () => {
  players = +$("players").value;
  analyse();
};
function teamUI() {
  $("players").hidden = mode !== "view";
  $("players").value = players;
  const selectColour = (key, k, skip) =>
    '<select aria-label="' +
    key +
    '" style="min-height:36px;padding:0 6px" onchange="' +
    key +
    '=+this.value;analyse()">' +
    [1, 2, 3, 4]
      .filter((i) => i !== skip)
      .map(
        (i) =>
          '<option value="' +
          i +
          '" ' +
          (i === k ? "selected" : "") +
          ">" +
          names[i] +
          "</option>",
      )
      .join("") +
    "</select>";
  $("team").innerHTML =
    mode !== "view" || players === 4
      ? ""
      : players === 2
        ? "<p>Paired with " +
          names[((colour + 1) % 4) + 1] +
          ". Both colours score together.</p>"
        : "<p>Shared " +
          selectColour("shared", shared) +
          (colour === shared
            ? " Protect " + selectColour("owner", owner, shared)
            : " · Unscored") +
          "</p>";
}
function analyse() {
  restoreTrial();
  detail = false;
  if (owner === shared) owner = shared === 1 ? 2 : 1;

  rank = 0;
  if (board[home] && !board.includes(colour))
    home = corners.find((i) => !board[i]) ?? home;
  result = solve(board, colour, home, players, shared, owner);
  render();
}
function render() {
  standings();
  $("rotateBar").hidden = ["live", "align"].includes(mode);
  $("hintBar").hidden = mode !== "view" || !result.moves.length;
  $("tryMove").textContent = trial ? "Undo preview" : "Place preview";
  $("hint").disabled = !!trial;
  $("hint").textContent = trial
    ? "Preview · " + result.moves[rank].id
    : "Best next piece";
  const move = result.moves[rank];
  $("detail").hidden = mode !== "view" || !move || (!trial && !detail);
  if (move)
    $("detail").textContent = trial
      ? names[colour] +
        " · " +
        (89 - board.filter((c) => c === colour).length) +
        " squares left"
      : names[colour] +
        " · " +
        move.id +
        " piece · " +
        move.cells.map(viewLabel).join(" ");
  if (detail && !trial && rank === 0) $("hint").textContent = "Hide details";
  $("jumpScan").hidden = mode !== "view";
  $("myView").textContent = "My corner";
  $("myView").title = "Move " + names[colour] + " to the bottom left";
  $("myView").style.color = colours[colour];
  $("undo").hidden =
    $("edit").hidden =
    $("reset").hidden =
    $("example").hidden =
      !!trial;

  teamUI();
  const edit = mode == "edit",
    cam = ["align", "live"].includes(mode),
    live = mode == "live";
  $("heading").textContent = edit
    ? "Edit board"
    : cam
      ? live
        ? "Scan board"
        : "Align grid"
      : "Board solver";
  $("status").textContent = cam ? (live ? "Camera" : "20 × 20") : source;
  $("tools").style.display = cam ? "none" : "flex";
  $("inputs").style.display = edit || cam ? "none" : "flex";
  $("palette").style.display = cam ? "none" : "flex";
  $("controls").querySelector("h2").textContent = edit
    ? "Paint cells"
    : cam
      ? live
        ? "Fit the board inside the square"
        : "Drag dots to the four grid corners"
      : "Your colour";
  $("edit").lastChild.textContent = edit ? "Done" : "Edit cells";
  $("undo").disabled = !stack.length;
  $("grid").style.touchAction = edit || cam ? "none" : "auto";
  $("message").textContent = edit
    ? "Tap or drag to paint. Use Erase to remove cells."
    : cam
      ? ""
      : result.bad.length
        ? "Check the marked cells for broken, duplicate or disconnected pieces."
        : "";
  palette();
  let extra = "";
  if (cam)
    extra = `<div class="row"><button class="primary" onclick="${live ? "capture()" : "readBoard()"}">${live ? "Capture" : "Analyse board"}</button><button onclick="cancelCamera()">Cancel</button></div>`;
  else if (edit)
    extra =
      '<button class="primary" onclick="finish()">Analyse changes</button>';
  else {
    if (photo && !trial)
      extra = `<div class="row"><button onclick="overlay=!overlay;render()">${overlay ? "Show grid" : "Show photo"}</button><button onclick="align(photo)">Realign</button></div>`;
    if (!trial && !board.includes(colour))
      extra +=
        '<p>Starting corner <select onchange="home=+this.value;analyse()">' +
        corners
          .map(
            (i) =>
              `<option value="${i}" ${home == i ? "selected" : ""} ${board[i] ? "disabled" : ""}>${viewLabel(i)}</option>`,
          )
          .join("") +
        "</select></p>";
  }
  $("extra").innerHTML = extra;
  const box = $("results"),
    selected = result.moves[rank],
    m = selected && {
      ...selected,
      form: normal(selected.cells.map((i) => xy(viewIndex(i)))),
    };
  box.hidden = cam || edit;
  if (!box.hidden) {
    if (trial)
      box.innerHTML = `<b>Placement preview</b><h2 style="margin-top:12px">${names[colour]} · ${m.id} piece</h2><p>${89 - trial.board.filter((c) => c === colour).length} → ${89 - board.filter((c) => c === colour).length} squares left. Scan again after the other players move.</p>`;
    else if (!m)
      box.innerHTML =
        "<h2>" +
        (result.bad.length
          ? "Review scan"
          : result.used.size == 21
            ? "All pieces used"
            : "No legal moves") +
        "</h2><p>" +
        (result.bad.length
          ? "Switch to Edit cells and check " +
            result.bad.slice(0, 8).map(viewLabel).join(", ") +
            "."
          : "Check the board and selected colour.") +
        "</p>";
    else {
      box.innerHTML = `<div class="row"><b>${rank ? "Alternative " + rank : "Best next piece"}</b><button style="margin-left:auto" aria-label="Previous move" onclick="cycle(-1)">←</button><button aria-label="Next move" onclick="cycle(1)">→</button></div>
 <div class="move"><canvas id="piece" width="170" height="170"></canvas><div><h3>${m.id} piece</h3><div class="sub">${m.cells.map(viewLabel).join(" · ")}</div></div></div>
 <div class="stats"><div><span>${result.moves.length}</span>Legal moves</div><div><span>${21 - result.used.size}</span>Pieces left</div><div><span>${m.block}</span>Corners blocked</div></div>`;
      const w = Math.max(...m.form.map((i) => i % 20)) + 1,
        h = Math.floor(m.form.at(-1) / 20) + 1,
        s = 124 / Math.max(w, h);
      for (const i of m.form)
        tile(
          $("piece").getContext("2d"),
          85 + ((i % 20) - w / 2) * s,
          85 + (Math.floor(i / 20) - h / 2) * s,
          s * 0.95,
          colour,
        );
    }
  }
  draw();
}
function cycle(d) {
  const n = Math.min(10, result.moves.length);
  rank = (rank + d + n) % n;
  detail = false;
  render();
}
function finish() {
  if (mode == "edit") overlay = false;
  mode = "view";
  analyse();
}
$("edit").onclick = () => {
  if (mode == "edit") return finish();
  brush = colour;
  mode = "edit";
  render();
};
$("reset").onclick = () => {
  stack.push(board.slice());
  board = blank();
  photo = null;
  overlay = false;
  source = "Manual";
  finish();
};
$("undo").onclick = () => {
  if (stack.length) {
    board = stack.pop();
    source = "Manual";
    overlay = false;
    photo = null;
    analyse();
  }
};
$("example").onclick = demo;
// Unit square to four image corners, in clockwise order.
function projector([[a, b], [c, d], [e, f], [g, h]]) {
  const u = c - e,
    v = g - e,
    s = d - f,
    t = h - f,
    x = a - c + e - g,
    y = b - d + f - h;
  const k = (x * t - v * y) / (u * t - v * s),
    l = (u * y - x * s) / (u * t - v * s);
  return (i, j) => {
    i /= 20;
    j /= 20;
    const z = 1 + k * i + l * j;
    return [
      (a + (c - a + k * c) * i + (g - a + l * g) * j) / z,
      (b + (d - b + k * d) * i + (h - b + l * h) * j) / z,
    ];
  };
}
const video = $("video"),
  frame = document.createElement("canvas"),
  fg = frame.getContext("2d", { willReadFrequently: true });
frame.width = frame.height = 1100;
let points,
  stream,
  pending,
  request = 0;
function stop() {
  request++;
  stream?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  stream = null;
}
function cancelCamera() {
  stop();
  mode = "view";
  if (photo) points = photo.points;
  render();
}
function defaultPoints(m) {
  return [
    [m, m],
    [1100 - m, m],
    [1100 - m, 1100 - m],
    [m, 1100 - m],
  ];
}
$("scan").onclick = async () => {
  restoreTrial();
  render();
  const ticket = ++request;
  try {
    $("message").textContent = "Waiting for camera access…";
    const feed = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1920 },
      },
      audio: false,
    });
    if (ticket != request) {
      feed.getTracks().forEach((t) => t.stop());
      return;
    }
    stream = video.srcObject = feed;
    await video.play();
    if (ticket != request) return;
    mode = "live";
    $("heading").scrollIntoView({ block: "start" });
    points = defaultPoints(75);
    render();
  } catch {
    if (ticket == request) {
      stop();
      $("message").textContent =
        "Camera unavailable. Allow camera access in browser settings or upload a photo.";
    }
  }
};
function capture() {
  const copy = document.createElement("canvas");
  copy.width = copy.height = 1100;
  copy.getContext("2d").drawImage(frame, 0, 0);
  stop();
  align({ img: copy, points });
}
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  const img = new Image(),
    url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const copy = document.createElement("canvas");
    copy.width = copy.height = 1100;
    const s = 1050 / Math.max(img.width, img.height);
    copy
      .getContext("2d")
      .drawImage(
        img,
        550 - (img.width * s) / 2,
        550 - (img.height * s) / 2,
        img.width * s,
        img.height * s,
      );
    align({
      img: copy,
      points: defaultPoints(550 - Math.min(img.width, img.height) * s * 0.45),
    });
  } catch {
    $("message").textContent = "Could not read this photo. Try JPEG or PNG.";
  } finally {
    URL.revokeObjectURL(url);
  }
};
function align(p) {
  restoreTrial();
  pending = p;
  points = p.points.map((a) => a.slice());
  mode = "align";
  $("heading").scrollIntoView({ block: "start" });
  render();
}
function cameraDraw() {
  ctx.clearRect(0, 0, 1100, 1100);
  const live = mode == "live",
    show = mode == "view";
  if (live) {
    const w = video.videoWidth,
      h = video.videoHeight,
      z = Math.min(w, h);
    if (z)
      fg.drawImage(video, (w - z) / 2, (h - z) / 2, z, z, 0, 0, 1100, 1100);
    ctx.drawImage(frame, 0, 0);
    requestAnimationFrame(() => {
      if (mode == "live") cameraDraw();
    });
  } else ctx.drawImage(show ? photo.img : pending.img, 0, 0);
  const P = projector(points);
  function path(ps, stroke, width, fill) {
    ctx.beginPath();
    ps.forEach((p) => ctx.lineTo(...p));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  path(points, "#c2fa65", 4);
  if (!live && !show)
    for (let i = 1; i < 20; i++) {
      path([P(i, 0), P(i, 20)], "#c2fa6580", 2);
      path([P(0, i), P(20, i)], "#c2fa6580", 2);
    }
  if (!show)
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(...p, 20, 0, 7);
      ctx.fillStyle = "#c2fa65";
      ctx.fill();
      ctx.strokeStyle = "#182011";
      ctx.stroke();
    }
  if (show) {
    for (const i of result.moves[rank]?.cells || result.bad) {
      const [x, y] = xy(i);
      path(
        [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)],
        result.bad.length ? "#ff4780" : "white",
        5,
        result.bad.length ? "#ff478045" : colours[colour] + "df",
      );
    }
  }
}
function classify(r, g, b) {
  const v = Math.max(r, g, b),
    d = v - Math.min(r, g, b);
  if (v < 36 || d < 23 || d / v < 0.29) return 0;
  const hue =
    (((v == r ? (g - b) / d : v == g ? 2 + (b - r) / d : 4 + (r - g) / d) + 6) %
      6) *
    60;
  return hue < 31 || hue > 315
    ? 3
    : hue < 76
      ? 2
      : hue < 171
        ? 4
        : hue < 275
          ? 1
          : 0;
}
function readBoard() {
  if (
    points.some(([x, y], i) => {
      const [a, b] = points[(i + 1) % 4],
        [c, d] = points[(i + 2) % 4];
      return (a - x) * (d - y) - (b - y) * (c - x) < 16000;
    })
  ) {
    $("message").textContent =
      "Keep each dot in its own corner and cover the whole grid.";
    return;
  }
  fg.clearRect(0, 0, 1100, 1100);
  fg.drawImage(pending.img, 0, 0);
  const pixels = fg.getImageData(0, 0, 1100, 1100).data,
    P = projector(points);
  const scanned = range(400).map((i) => {
    const [x, y] = xy(i),
      votes = [0, 0, 0, 0, 0];
    for (let j = 0; j < 5; j++)
      for (let k = 0; k < 5; k++) {
        const [u, v] = P(x + 0.24 + j * 0.13, y + 0.24 + k * 0.13),
          n = (Math.floor(v) * 1100 + Math.floor(u)) * 4;
        votes[classify(pixels[n], pixels[n + 1], pixels[n + 2])]++;
      }
    return votes.indexOf(Math.max(...votes));
  });
  $("beam").hidden = false;
  const previous = pending;
  setTimeout(() => {
    $("beam").hidden = true;
    if (mode != "align" || pending !== previous) return;
    restoreTrial();
    stack.push(board);
    if (!photo && previous !== photo) turns = 0;
    board = scanned;
    photo = { img: pending.img, points };
    overlay = true;
    source = "Photo scan";
    finish();
    if (!board.some(Boolean))
      $("message").textContent =
        "No colours detected. Check alignment and lighting if pieces are present.";
  }, 460);
}
function pointer(e, first) {
  const el = $("grid"),
    rect = el.getBoundingClientRect(),
    x = ((e.clientX - rect.left) * 1100) / rect.width,
    y = ((e.clientY - rect.top) * 1100) / rect.height;
  if (first) el.setPointerCapture(e.pointerId);
  if (mode == "align") {
    if (first)
      drag = points.findIndex(([a, b]) => Math.hypot(x - a, y - b) < 83);
    if (drag >= 0) {
      points[drag] = [x, y].map((v) => Math.max(0, Math.min(1099, v)));
      draw();
    }
  } else if (mode == "edit") {
    const a = Math.floor((x - 58) / 51),
      b = Math.floor((y - 58) / 51);
    if (first) {
      stack.push(board.slice());
      $("undo").disabled = false;
    }
    if (a >= 0 && a < 20 && b >= 0 && b < 20) {
      board[viewIndex(a + b * 20, 4 - turns)] = brush;
      source = "Manual";
      draw();
    }
  }
}
$("grid").onpointerdown = (e) => pointer(e, true);
$("grid").onpointermove = (e) => {
  if ($("grid").hasPointerCapture(e.pointerId)) pointer(e, false);
};
$("grid").onlostpointercapture = () => (drag = -1);
window.addEventListener("pagehide", stop);

demo();
