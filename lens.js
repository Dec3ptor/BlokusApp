// The match camera. It fills the stage, and it shows each frame together with
// the board position measured from that same frame, so icons stay on the board
// however the phone moves.
const lens = (() => {
  const SHORT = 480, // Shorter side of the picture that is analysed.
    TRAY = 960;
  const canvas = document.createElement("canvas");
  canvas.id = "lens";
  const c = canvas.getContext("2d");
  const make = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
  const small = make(1, 1),
    sc = small.getContext("2d", { willReadFrequently: true }),
    tray = make(TRAY, TRAY),
    tc = tray.getContext("2d", { willReadFrequently: true });
  // One frame waits for its result while the last finished one is on screen.
  let waiting = make(1, 1),
    shown = make(1, 1);
  let feed = null,
    worker = null,
    ticket = 0,
    tick,
    busy = false,
    sentAt = 0,
    n = 0,
    pose = null,
    fade = 0,
    lostAt = 0,
    piece = null,
    pieceAt = 0,
    hooks = {};

  function size() {
    const box = canvas.parentElement?.getBoundingClientRect();
    if (!box?.width) return;
    const k = Math.min(2, devicePixelRatio || 1),
      w = Math.round(box.width * k),
      h = Math.round(box.height * k);
    if (canvas.width !== w || canvas.height !== h) (canvas.width = w), (canvas.height = h);
  }
  // Cover the stage. Drawing uses 1100 units across the shorter side, the same
  // scale as the flat board, so effects look alike in both.
  function layout(w, h) {
    const unit = 1100 / Math.min(canvas.width, canvas.height),
      W = canvas.width * unit,
      H = canvas.height * unit,
      s = Math.max(W / w, H / h);
    return { unit, s, x: (W - w * s) / 2, y: (H - h * s) / 2 };
  }
  function show(source, H, now) {
    size();
    const w = source.videoWidth || source.width,
      h = source.videoHeight || source.height;
    if (!w || !canvas.width) return;
    const l = layout(w, h);
    c.setTransform(1 / l.unit, 0, 0, 1 / l.unit, 0, 0);
    c.drawImage(source, l.x, l.y, w * l.s, h * l.s);
    if (piece && now - pieceAt < 700) drawPiece(w, h, l, now);
    if (!H || fade <= 0) return;
    const k = (l.s * Math.min(w, h)) / SHORT;
    const P = (x, y) => {
      const [u, v] = boardMath.at(H, x, y);
      return [l.x + u * k, l.y + v * k];
    };
    c.save();
    c.globalAlpha = Math.min(1, fade);
    hooks.paint?.(c, P, now);
    c.restore();
  }
  function drawPiece(w, h, l, now) {
    const k = (Math.max(w, h) / TRAY) * l.s,
      { cells, pitch, theta } = piece,
      ink = hooks.need()?.ink || "#fff",
      ox = l.x + (w * l.s - TRAY * k) / 2,
      oy = l.y + (h * l.s - TRAY * k) / 2,
      cos = Math.cos(theta) * pitch * 0.48 * k,
      sin = Math.sin(theta) * pitch * 0.48 * k;
    c.save();
    c.shadowColor = ink;
    c.shadowBlur = 26 + 14 * Math.sin(now / 180);
    for (const [width, stroke, fill] of [[14, "white"], [8, ink, ink + "66"]]) {
      c.beginPath();
      for (const p of cells) {
        const x = ox + p.x * k, y = oy + p.y * k;
        c.moveTo(x - cos + sin, y - sin - cos);
        c.lineTo(x + cos + sin, y + sin - cos);
        c.lineTo(x + cos - sin, y + sin + cos);
        c.lineTo(x - cos - sin, y - sin + cos);
        c.closePath();
      }
      if (fill) (c.fillStyle = fill), c.fill();
      (c.lineWidth = width), (c.strokeStyle = stroke), c.stroke();
    }
    c.restore();
  }
  function grab(now) {
    const w = video.videoWidth,
      h = video.videoHeight,
      k = SHORT / Math.min(w, h),
      sw = Math.round(w * k),
      sh = Math.round(h * k);
    const keep = Math.min(1, 1440 / Math.max(w, h)),
      kw = Math.round(w * keep),
      kh = Math.round(h * keep);
    if (waiting.width !== kw || waiting.height !== kh) (waiting.width = kw), (waiting.height = kh);
    waiting.getContext("2d").drawImage(video, 0, 0, kw, kh);
    const msg = { n: ++n, known: hooks.known() },
      need = hooks.need(),
      move = [];
    // While the board is out of sight and a piece is required, look for it on
    // every other frame.
    if (need?.piece && !pose && n % 2) {
      const s = TRAY / Math.max(w, h);
      tc.fillStyle = "#10131a";
      tc.fillRect(0, 0, TRAY, TRAY);
      tc.drawImage(waiting, (TRAY - w * s) / 2, (TRAY - h * s) / 2, w * s, h * s);
      msg.tray = tc.getImageData(0, 0, TRAY, TRAY).data.buffer;
      Object.assign(msg, { side: TRAY, colour: need.colour, target: need.piece });
      move.push(msg.tray);
    } else {
      if (small.width !== sw || small.height !== sh) (small.width = sw), (small.height = sh);
      sc.drawImage(waiting, 0, 0, sw, sh);
      msg.frame = sc.getImageData(0, 0, sw, sh).data.buffer;
      Object.assign(msg, { w: sw, h: sh });
      move.push(msg.frame);
    }
    busy = true;
    sentAt = now;
    worker.postMessage(msg, move);
  }
  function answer({ data: d }) {
    if (!worker || d.n !== n) return;
    busy = false;
    const now = performance.now();
    if (d.tray) {
      if (d.found) (piece = d.found), (pieceAt = now);
      if (!pose) hooks.see("pieces", !!d.found);
      return;
    }
    pose = d.H;
    if (pose) {
      lostAt = 0;
      piece = null;
      fade = Math.min(1, fade + (d.state === "good" ? 0.34 : 0));
      [shown, waiting] = [waiting, shown];
      show(shown, pose, now);
    } else {
      lostAt ||= now;
      fade = 0;
    }
    hooks.see(d.state, d.cells, pose);
  }
  function loop() {
    if (!feed) return;
    tick = requestAnimationFrame(loop);
    const now = performance.now();
    if (!video.videoWidth) return;
    // With no position to match, the plain live picture is smoothest. The same
    // goes for a slow frame, so the picture never seems stuck.
    if (!pose || (busy && now - sentAt > 220)) show(video, null, now);
    if (busy && now - sentAt > 6000) restart();
    if (!busy) grab(now);
  }
  function restart() {
    worker?.terminate();
    busy = false;
    pose = null;
    worker = new Worker("lens-worker.js?v=1");
    worker.onmessage = answer;
    worker.onerror = () => hooks.see("error");
  }
  function close() {
    ticket++;
    cancelAnimationFrame(tick);
    worker?.terminate();
    feed?.getTracks().forEach((t) => t.stop());
    if (feed) video.srcObject = null;
    worker = feed = pose = piece = null;
    busy = false;
    fade = 0;
    canvas.remove();
  }
  // hooks: known() the match board, need() a required piece, see() a reading,
  // paint() the overlay. Resolves to false if there is no camera.
  async function open(stage, next) {
    close();
    hooks = next;
    const mine = ++ticket;
    try {
      const got = await navigator.mediaDevices.getUserMedia({
        // The full 4:3 sensor. A square request makes phones crop the view.
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
      if (mine !== ticket) return got.getTracks().forEach((t) => t.stop()), false;
      feed = video.srcObject = got;
      await video.play();
      if (mine !== ticket) return false;
      stage.append(canvas);
      restart();
      loop();
      return true;
    } catch {
      if (mine === ticket) close();
      return false;
    }
  }
  return {
    open,
    close,
    get live() {
      return !!feed;
    },
    get stalled() {
      return !!feed && feed.getVideoTracks()[0]?.readyState !== "live";
    },
  };
})();
