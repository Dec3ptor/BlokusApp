// Crosslinks. The physical board analyser and this match have separate state.
(() => {
  // Share the complete set of free polyominoes with the analyser.
  const pieces = Object.values(shapes).sort(
    (a, b) => b.split("x").length - a.split("x").length,
  );
  const tiles = pieces.map((s) =>
    s
      .split("/")
      .flatMap((row, y) =>
        [...row].flatMap((a, x) => (a === "." ? [] : [[x, y]])),
      ),
  );
  const turn = (p) => p.map(([x, y]) => [-y, x]);
  const flip = (p) => p.map(([x, y]) => [-x, y]);
  function norm(p) {
    const l = Math.min(...p.map((a) => a[0])),
      t = Math.min(...p.map((a) => a[1]));
    return p
      .map(([x, y]) => [x - l, y - t])
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }
  const variants = tiles.map((p) => {
    const dict = new Map();
    for (let i = 0; i < 4; i++, p = turn(p))
      for (let f of [p, flip(p)]) dict.set(String(norm(f)), norm(f));
    return [...dict.values()];
  });
  let g,
    n,
    starts,
    near,
    diagonal,
    catalog,
    canPlay = [],
    legalMoves = [],
    piece,
    form,
    preview,
    timer,
    rotation = 0,
    playing = false;
  const key = "corner-lens-crosslinks-2";
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(g));
    } catch {}
  };
  const who = (i) => names[i + 1],
    seat = () => g.seats[g.active],
    human = () => seat() === "Human";
  const left = (i) => g.hands[i].reduce((s, p) => s + tiles[p].length, 0);
  function build() {
    const size = g.seats.length;
    n = [0, 0, 14, 16, 18][size];
    // Clockwise from top left. Two players start diagonally opposite.
    const corners = [0, n - 1, n * n - 1, n * (n - 1)];
    starts = size === 2 ? [corners[0], corners[2]] : corners.slice(0, size);
    const neighbours = (ds) =>
      range(n * n).map((i) =>
        ds
          .map((d) => i + d)
          .filter(
            (j) => j >= 0 && j < n * n && Math.abs((i % n) - (j % n)) <= 1,
          ),
      );
    near = neighbours([1, -1, n, -n]);
    diagonal = neighbours([n + 1, n - 1, -n - 1, -n + 1]);
    catalog = variants.map((forms, id) =>
      forms.flatMap((p, v) => {
        const w = 1 + Math.max(...p.map((a) => a[0])),
          h = 1 + Math.max(...p.map((a) => a[1]));
        return range(n - h + 1).flatMap((y) =>
          range(n - w + 1).map((x) => ({
            id,
            v,
            cells: p.map(([a, b]) => (y + b) * n + x + a),
          })),
        );
      }),
    );
  }
  function frontier(b, c) {
    const first = !b.includes(c + 1);
    return b.map((val, i) => {
      if (val || starts.some((s, k) => s === i && k !== c && !b[s])) return -1;
      if (first) return i === starts[c] ? 1 : 0;
      // An edge anywhere on the piece vetoes even a valid diagonal elsewhere.
      if (near[i].some((j) => b[j] === c + 1)) return -1;
      return diagonal[i].some((j) => b[j] === c + 1) ? 1 : 0;
    });
  }
  function possible(b, c, hand) {
    const f = frontier(b, c);
    return hand.flatMap((id) =>
      catalog[id].filter(
        (m) =>
          m.cells.some((i) => f[i] === 1) && m.cells.every((i) => f[i] >= 0),
      ),
    );
  }
  function chooseAI(level) {
    if (level === "Easy")
      return legalMoves[Math.floor(Math.random() * legalMoves.length)];
    const c = g.active,
      other = g.seats
        .map((_, i) => (i === c ? null : frontier(g.b, i)))
        .filter(Boolean);
    const ranked = legalMoves
      .map((m) => {
        const b = g.b.slice();
        let block = 0,
          reach = 0;
        for (const i of m.cells) {
          b[i] = c + 1;
          block += other.filter((f) => f[i] === 1).length;
          reach = Math.max(
            reach,
            n -
              Math.hypot(
                (i % n) - (n - 1) / 2,
                Math.floor(i / n) - (n - 1) / 2,
              ),
          );
        }
        const score =
          m.cells.length * 5 +
          reach +
          block * 2 +
          frontier(b, c).filter((v) => v === 1).length;
        return { m, score, b };
      })
      .sort((a, b) => b.score - a.score);
    if (level === "Normal")
      return ranked[Math.floor(Math.random() * Math.min(5, ranked.length))].m;
    // Hard compares future mobility and denial of opponents' options.
    const shortlist = ranked.slice(0, 12);
    for (const item of shortlist) {
      const { m, b } = item,
        hand = g.hands[c].filter((id) => id !== m.id);
      const next = possible(b, c, hand);
      item.score +=
        Math.log1p(next.length) * 2 + new Set(next.map((x) => x.id)).size;
      if (!next.length && hand.length) item.score -= 15;
      for (let i = 0; i < g.seats.length; i++)
        if (i !== c)
          item.score -= Math.log1p(possible(b, i, g.hands[i]).length) * 1.7;
    }
    return shortlist.sort((a, b) => b.score - a.score)[0].m;
  }
  function advance() {
    clearTimeout(timer);
    preview = anchor = null;
    // Evaluate every seat on the same board, including when only AI seats remain.
    const movesBySeat = g.hands.map((hand, i) =>
      hand.length ? possible(g.b, i, hand) : [],
    );
    canPlay = movesBySeat.map((moves) => moves.length > 0);
    g.done = !canPlay.some(Boolean);
    if (!canPlay[g.active]) g.hint = null;
    while (!g.done && !canPlay[g.active]) {
      g.active = (g.active + 1) % g.seats.length;
    }
    legalMoves = movesBySeat[g.active];
    if (!g.done) {
      const m = legalMoves[0];
      piece = m.id;
      form = m.v;
      // Recalculate a saved opening hint from an older layout at no cost.
      if (g.hint && !legalMoves.some(m => m.id === g.hint.id &&
          String(m.cells) === String(g.hint.cells))) {
        g.hint = chooseAI("Hard");
      }
      if (g.hint) selectMove(g.hint);
    }
    save();
    renderMatch();
    if (!g.done && !human() && playing && !$("setup").open)
      timer = setTimeout(() => {
        preview = chooseAI(seat());
        drawArena();
        timer = setTimeout(commit, 480);
      }, 480);
  }
  // Retain the initial footprint, so four turns or two flips return exactly
  // to the selected placement, even when intermediate positions need a nudge.
  let anchor = null;
  function centre(cells) {
    const x = cells.reduce((a, i) => a + (i % n), 0) / cells.length;
    const y = cells.reduce((a, i) => a + Math.floor(i / n), 0) / cells.length;
    return [x, y];
  }
  function transformPreview() {
    if (!anchor) return null;
    if (form === anchor.move.v) return anchor.move;
    const original = anchor.move.cells;
    const [x, y] = centre(original);
    function closest(moves, valid) {
      let best = null,
        cost = Infinity;
      for (const m of moves) {
        if (m.id !== piece || m.v !== form) continue;
        const overlap = m.cells.filter((i) => original.includes(i)).length;
        if (!overlap) continue;
        const [a, b] = centre(m.cells);
        const distance = (x - a) ** 2 + (y - b) ** 2;
        if (
          valid &&
          distance > 4 &&
          !m.cells.includes(anchor.cell) &&
          !m.cells.includes(starts[g.active])
        )
          continue;
        const penalty =
          distance - overlap * 0.6 - (m.cells.includes(anchor.cell) ? 12 : 0);
        if (penalty < cost) {
          best = m;
          cost = penalty;
        }
      }
      return best;
    }
    const fit = closest(legalMoves, true);
    if (fit) return fit;
    return { ...closest(catalog[piece], false), blocked: true };
  }
  function selectMove(m, cell) {
    anchor = {
      move: m,
      cell:
        cell ??
        m.cells.find((i) => i === starts[g.active]) ??
        m.cells[Math.floor(m.cells.length / 2)],
    };

    piece = m.id;
    form = m.v;
    preview = m;
  }
  function commit() {
    if (!preview || preview.blocked || g.done || !playing) return;
    const move = legalMoves.find(
      (m) => m.id === preview.id && String(m.cells) === String(preview.cells),
    );
    if (!move) return;
    move.cells.forEach((i) => (g.b[i] = g.active + 1));
    g.hands[g.active] = g.hands[g.active].filter((id) => id !== move.id);
    g.hint = null;
    g.active = (g.active + 1) % g.seats.length;
    advance();
  }
  function oriented(p) {
    for (let i = 0; i < rotation; i++) p = turn(p);
    return norm(p);
  }
  const screen = (i) => viewIndex(i, rotation, n);
  function drawArena() {
    const arena = $("arena");
    arena.style.gridTemplateColumns = "repeat(" + n + ",1fr)";
    arena.style.gridTemplateRows = "repeat(" + n + ",1fr)";
    const targets = new Map();
    if (!g.done && human())
      for (const m of legalMoves)
        if (m.id === piece && m.v === form)
          targets.set(
            g.b.includes(g.active + 1)
              ? Math.min(...m.cells.map(screen))
              : screen(starts[g.active]),
            m,
          );
    const cells = [];
    g.b.forEach((c, i) => {
      const j = screen(i);
      const cls = [
        targets.has(j) ? "target" : "",
        preview?.cells.includes(i)
          ? preview.blocked
            ? "ghost blocked"
            : "ghost"
          : "",
        !c && !g.done && starts[g.active] === i && !preview ? "start" : "",
      ].join(" ");
      cells[j] =
        '<button tabindex="' +
        (targets.has(j) ? 0 : -1) +
        '" data-cell="' +
        j +
        '" class="' +
        cls +
        '" style="--fill:' +
        colours[c] +
        '" aria-label="Row ' +
        (1 + Math.floor(j / n)) +
        ", column " +
        ((j % n) + 1) +
        (targets.has(j) ? ", preview here" : "") +
        '"></button>';
    });
    arena.innerHTML = cells.join("");
    arena.onclick = (e) => {
      if (g.done || !human() || !e.target.hasAttribute("data-cell")) return;
      const j = +e.target.dataset.cell;
      const m =
        targets.get(j) ||
        [...targets.values()].find((m) => m.cells.some((i) => screen(i) === j));
      if (m) {
        selectMove(
          m,
          m.cells.find((i) => screen(i) === j),
        );
        renderMatch();
      } else
        $("instruction").textContent =
          "Tap a highlighted square or rotate the piece.";
    };
  }
  function miniature(p) {
    const a = oriented(p),
      w = Math.max(...a.map((k) => k[0])) + 1,
      h = Math.max(...a.map((k) => k[1])) + 1;
    return (
      '<svg viewBox="' +
      [(w - 5) / 2, (h - 5) / 2, 5, 5].join(" ") +
      '">' +
      a
        .map(
          ([x, y]) =>
            '<rect x="' +
            x +
            '" y="' +
            y +
            '" rx=".15" width=".93" height=".93" fill="currentColor"/>',
        )
        .join("") +
      "</svg>"
    );
  }
  function renderMatch() {
    const c = g.active,
      active = human() && !g.done;
    $("match").style.setProperty("--seat", colours[c + 1]);
    const scores = g.hands.map((_, i) => left(i));
    const winners = scores.flatMap((v, i) =>
      v === Math.min(...scores) ? [who(i)] : [],
    );
    $("turnText").textContent = g.done
      ? winners.length === 1
        ? winners[0] + " wins"
        : "Tie"
      : who(c) + (human() ? " to play" : " · " + seat() + " AI");
    $("scoreTitle").textContent = g.done ? "Final scores" : "Squares left";
    const seatStatus = (i) => {
      if (!g.hands[i].length) return "All pieces used";
      if (!canPlay[i]) return "Blocked";
      return g.seats[i] === "Human"
        ? "Human · " + g.hints[i] + (g.hints[i] === 1 ? " hint" : " hints")
        : g.seats[i] + " AI";
    };
    $("scores").innerHTML = scores
      .map(
        (s, i) =>
          '<div class="scoreRow"><i style="background:' +
          colours[i + 1] +
          '"></i>' +
          who(i) +
          " · " +
          seatStatus(i) +
          "<strong>" +
          s +
          "</strong></div>",
      )
      .join("");
    $("instruction").classList.remove("warning");
    $("hand").hidden = !active;
    $("action").hidden = !active;
    $("instruction").textContent = g.done
      ? "Finished · " +
        winners.join(" & ") +
        " · " +
        Math.min(...scores) +
        " squares left"
      : !active
        ? (canPlay.some((able, i) => able && g.seats[i] === "Human")
            ? ""
            : "No human moves left. ") + who(c) + " is thinking…"
        : preview
          ? "Check the striped placement, then tap Place piece."
          : !g.b.includes(c + 1)
            ? "Choose a piece and tap your coloured corner to preview it."
            : "Tap a highlighted square. Your pieces can only touch at corners.";
    if (active) {
      $("advise").textContent = g.hint
        ? "Show hint again"
        : "Best next move · " + g.hints[c];
      $("advise").disabled = !g.hint && !g.hints[c];
      $("commitMove").disabled = !preview || !!preview.blocked;
      $("instruction").classList.toggle("warning", !!preview?.blocked);
      if (preview && !preview.blocked)
        $("instruction").textContent =
          "Ready to place. Tap another highlight to move the piece.";

      $("pieceCount").textContent = g.hands[c].length + " / " + tiles.length;
      $("tray").innerHTML = g.hands[c]
        .map((id) => {
          const m = legalMoves.find((m) => m.id === id);
          return (
            '<button data-piece="' +
            id +
            '" aria-label="Piece ' +
            (id + 1) +
            ", " +
            tiles[id].length +
            ' squares" ' +
            (!m ? "disabled" : "") +
            ' class="' +
            (id === piece ? "picked" : "") +
            '" style="color:' +
            colours[c + 1] +
            '">' +
            miniature(variants[id][id === piece ? form : m?.v || 0]) +
            "</button>"
          );
        })
        .join("");
      if (preview?.blocked)
        $("instruction").textContent = legalMoves.some(
          (m) => m.id === piece && m.v === form,
        )
          ? "Blocked here. Tap a highlight or turn the piece again."
          : "No fit this way. Rotate or flip to try again.";
      else if (!legalMoves.some((m) => m.id === piece && m.v === form))
        $("instruction").textContent =
          "No fits this way. Rotate, flip or select another piece.";
    }
    drawArena();
  }
  $("tray").onclick = (e) => {
    const el = e.target.closest("button");
    if (!el || el.disabled) return;
    if (piece === +el.dataset.piece) return;
    anchor = null;
    piece = +el.dataset.piece;
    form = legalMoves.find((m) => m.id === piece).v;
    preview = null;
    renderMatch();
  };
  function changeForm(fn) {
    const p = norm(fn(variants[piece][form]));
    form = variants[piece].findIndex((q) => String(q) === String(p));
    preview = transformPreview();
    renderMatch();
  }
  $("twist").onclick = () => changeForm(turn);
  $("mirror").onclick = () =>
    changeForm((p) => (rotation % 2 ? p.map(([x, y]) => [x, -y]) : flip(p)));
  $("spin").onclick = () => {
    rotation = (rotation + 1) % 4;
    renderMatch();
  };
  $("advise").onclick = () => {
    if (!human() || g.done) return;
    if (!g.hint) {
      if (!g.hints[g.active]) return;
      g.hint = chooseAI("Hard");
      g.hints[g.active]--;
      save();
    }
    selectMove(g.hint);
    renderMatch();
  };
  $("commitMove").onclick = () => {
    if (human()) commit();
  };
  document.addEventListener("keydown", (e) => {
    if (
      !playing ||
      !g ||
      g.done ||
      !human() ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      document.querySelector("dialog[open]")
    )
      return;
    const key = e.key.toLowerCase();
    if (key === "r" || key === "f") {
      e.preventDefault();
      if (!e.repeat) $(key === "r" ? "twist" : "mirror").click();
    }
  });
  function seats() {
    const current = [...$("seats").querySelectorAll("select")].map(
      (el) => el.value,
    );
    $("seats").innerHTML = range(+$("count").value)
      .map((i) => {
        const pick = current[i] || g?.seats[i] || (i ? "Normal" : "Human");
        return (
          '<label><i style="background:' +
          colours[i + 1] +
          '"></i>' +
          who(i) +
          '<select aria-label="' +
          who(i) +
          ' seat">' +
          ["Human", "Easy", "Normal", "Hard"]
            .map(
              (v) =>
                '<option value="' +
                v +
                '" ' +
                (v === pick ? "selected" : "") +
                ">" +
                v +
                (v === "Human" ? "" : " AI") +
                "</option>",
            )
            .join("") +
          "</select></label>"
        );
      })
      .join("");
  }
  $("count").onchange = seats;
  function setup() {
    clearTimeout(timer);
    $("count").value = g?.seats.length || players;
    $("seats").innerHTML = "";
    seats();
    $("begin").textContent =
      g && !g.done ? "Replace current game" : "Start game";
    $("setup").showModal();
  }
  $("configure").onclick = setup;
  $("begin").onclick = () => {
    const seats = [...$("seats").querySelectorAll("select")].map(
      (el) => el.value,
    );
    if (!seats.includes("Human")) {
      alert("Choose at least one human player.");
      return;
    }
    if (
      g &&
      !g.done &&
      g.b.some(Boolean) &&
      !confirm("Replace this match and reset all hints?")
    )
      return;
    g = {
      seats,
      active: 0,
      hands: seats.map(() => range(tiles.length)),
      hints: seats.map(() => 3),
      hint: null,
    };
    rotation = 0;
    build();
    g.b = Array(n * n).fill(0);
    $("setup").close();
  };
  $("back").onclick = () => $("setup").close();
  $("setup").onclose = () => {
    if (g) advance();
    else switchTab(false);
  };
  function switchTab(toGame) {
    clearTimeout(timer);
    if (toGame) {
      if (["live", "align"].includes(mode)) cancelCamera();
      else stop();
    }
    playing = toGame;
    $("match").hidden = !playing;
    $("solverView").hidden = playing;
    $("jumpScan").classList.toggle("active", !playing);
    $("playTab").classList.toggle("active", playing);
    $("jumpScan").hidden = false;
    if (playing) {
      if (g) advance();
      else setup();
    }
    window.scrollTo(0, 0);
  }
  $("jumpScan").onclick = () => {
    if (playing) switchTab(false);
  };
  $("playTab").onclick = () => {
    if (!playing) switchTab(true);
  };
  $("help").onclick = () =>
    $(playing ? "rules" : referee?.on ? "powerRules" : "guide").showModal();
  try {
    g = JSON.parse(localStorage.getItem(key));
    if (g) build();
  } catch {
    g = null;
  }
})();
