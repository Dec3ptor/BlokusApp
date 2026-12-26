// What Power Play adds to the shared game screen in table.js.
//
// A mode's screen is optional, and so is each part of it:
//   help()                 HTML for "How to play"
//   describe(e)            one sentence for an event, or ""
//   demand(g)              { piece, text } the active player must follow, or null
//   slots(g, p)            [{ icon, label, count, why }] buttons for player p
//   use(g, index, tools)   a slot was tapped; finish with tools.act(input)
//   event(e)               react to a new event, for effects
//   paint(v, g, now)       draw over the board; v places squares on the canvas
const screens = {};
screens.power = (() => {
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
    dictate: "Choose a piece of four or more squares that a rival must play next.",
    freeze: "Block one corner on a rival's next turn.",
    shield: "Blocks the next attack on you by itself.",
    steal: "Take a stored ability from a rival.",
    reverse: "Change the direction of play.",
  };
  const paths = Object.fromEntries(
    Object.entries(marks).map(([k, d]) => [k, new Path2D(d)]),
  );
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let bolt = null;
  const svg = (kind) =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="' + (tint[kind] || "#c8ccd6") +
    '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    (marks[kind] || "M9 9a3 3 0 1 1 4 3q-1 .6-1 2.5M12 18v.2") + '"/></svg>';
  const title = (kind) => power.kinds[kind]?.name || "an ability";

  function describe(e) {
    const by = names[e.by],
      to = names[e.to];
    if (e.type === "blocked") return to + "'s Shield blocked " + by + "'s " + title(e.kind) + ".";
    if (e.type === "collect") return by + " collected " + title(e.kind) + ".";
    if (e.type === "lost") return by + " covered " + title(e.kind) + ", but both slots are full.";
    if (e.type === "lapse") return title(e.kind) + " on " + to + " ended early. It left no legal move.";
    if (e.type !== "use") return "";
    if (e.kind === "dictate") return by + " used Dictate. " + to + " must play the " + power.pieceName(e.piece) + ".";
    if (e.kind === "freeze") return by + " froze one of " + to + "'s corners.";
    if (e.kind === "steal") return by + " stole " + title(e.stolen) + " from " + to + ".";
    return by + " reversed the direction of play.";
  }
  function demand(g) {
    const e = g.effects[g.active];
    if (!e?.dictate && !e?.freeze) return null;
    return {
      piece: e.dictate?.piece,
      text: [
        e.dictate && "Play this piece.",
        e.freeze && "Keep off the frozen square.",
      ].filter(Boolean).join(" "),
    };
  }
  function slots(g, p) {
    const now = power.ownerOf(g, g.active) === p;
    return g.items[p].map((item, i) => ({
      icon: svg(item.kind),
      label: title(item.kind),
      passive: item.kind === "shield",
      why: item.kind === "shield" || now ? power.whyNot({ ...g, active: now ? g.active : power.coloursOf(g, p)[0] }, i) : "Use this on your turn.",
    }));
  }

  function use(g, index, tools) {
    const me = power.ownerOf(g, g.active),
      { kind } = g.items[me][index];
    const targets = power.kinds[kind].attack
      ? power.rivals(g)
          .filter((c) => power.optionsFor(g, kind, c).length)
          // Whoever plays next comes first.
          .sort((a, b) => (((a - g.active) * g.dir + 4) % 4) - (((b - g.active) * g.dir + 4) % 4))
      : [];
    let target = targets[0],
      choice = null;
    const where = (i) => xy(power.toView(i, tools.turns));
    const show = () => {
      const o = target ? power.optionsFor(g, kind, target) : [];
      let body = "",
        action = "Reverse play";
      if (kind === "dictate") {
        body = '<div class="pieces">' +
          o.map((p) => '<button data-choice="' + p.piece + '" aria-pressed="' + (choice === p.piece) +
            '" aria-label="' + p.piece + " piece, " + p.n + ' placements">' + tools.shape(p.piece, target) + p.n + "</button>").join("") +
          '</div><p class="hint">Places each piece can go</p>';
        action = choice ? "Make " + names[target] + " play it" : "Choose a piece";
      } else if (kind === "freeze") {
        body = '<svg id="freezeMap" viewBox="0 0 20 20"><rect width="20" height="20" fill="#10131a"/>' +
          g.board.map((c, i) => {
            const [x, y] = where(i);
            return c ? '<rect x="' + x + '" y="' + y + '" width=".94" height=".94" rx=".12" fill="' + colours[c] + (c === target ? "" : "66") + '"/>' : "";
          }).join("") +
          o.map((p) => {
            const [x, y] = where(p.cell);
            return '<circle cx="' + (x + 0.5) + '" cy="' + (y + 0.5) + '" r=".62" fill="' + (choice === p.cell ? "#fff" : tint.freeze) + '" stroke="#10131a" stroke-width=".16"/>';
          }).join("") + "</svg>";
        action = choice === null ? "Tap a corner" : "Freeze it";
      } else if (kind === "steal") {
        body = '<div class="loot">' + o.map((i) =>
          '<button data-choice="' + i.index + '" aria-pressed="' + (choice === i.index) + '">' + svg(i.kind) + (i.kind ? title(i.kind) : "Hidden") + "</button>").join("") + "</div>";
        action = choice === null ? "Choose one" : "Steal it";
      }
      tools.sheet(
        '<div class="sheetTitle">' + svg(kind) + "<h2>" + title(kind) + "</h2></div>" +
          (targets.length > 1
            ? '<div class="targets">' + targets.map((c) =>
                '<button data-target="' + c + '" aria-pressed="' + (c === target) + '" style="--chip:' + colours[c] + '"><i style="background:' + colours[c] + '"></i>' + names[c] + "</button>").join("") + "</div>"
            : "") + body +
          '<button class="primary" data-go' + (targets.length && choice === null ? " disabled" : "") + ">" + action + "</button>",
        tap,
      );
    };
    function tap(e) {
      const button = e.target.closest("button"),
        map = e.target.closest("#freezeMap");
      if (button && "go" in button.dataset) {
        return tools.act({
          index,
          target,
          piece: kind === "dictate" ? choice : undefined,
          cell: kind === "freeze" ? choice : undefined,
          steal: kind === "steal" ? choice : undefined,
        });
      }
      if (button?.dataset.target) {
        target = +button.dataset.target;
        choice = null;
      } else if (button) {
        choice = kind === "steal" ? +button.dataset.choice : button.dataset.choice;
      } else if (map) {
        const box = map.getBoundingClientRect(),
          x = ((e.clientX - box.left) / box.width) * 20 - 0.5,
          y = ((e.clientY - box.top) / box.height) * 20 - 0.5;
        const far = (o) => Math.hypot(where(o.cell)[0] - x, where(o.cell)[1] - y);
        const near = power.optionsFor(g, "freeze", target).sort((a, b) => far(a) - far(b))[0];
        if (far(near) > 2.5) return;
        choice = near.cell;
      } else return;
      show();
    }
    show();
  }

  function paint(v, g, now) {
    const calm = still.matches,
      { outline, trace, ctx } = v;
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
        const q = v.quad(i);
        v.around(i).forEach((j, side) => {
          if (j >= 0 && g.board[j] === c) return;
          ctx.moveTo(...q[side]);
          ctx.lineTo(...q[(side + 1) % 4]);
        });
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
      stamp(ctx, "freeze", x, y, s * 0.8, 1, "#0b4460");
      ctx.beginPath();
      ctx.arc(q[1][0], q[1][1], s * 0.2, 0, 7);
      ctx.fillStyle = colours[c];
      ctx.fill();
    }
    for (const { cell, kind } of g.ups) {
      const phase = calm ? 0 : now / 700 + cell,
        [x, y] = v.mid(cell),
        s = v.scale(cell),
        lift = !v.live ? 0 : s * (0.22 + (calm ? 0 : 0.1 * Math.sin(phase * 1.7))),
        spin = calm || !v.live ? 1 : 0.72 + 0.28 * Math.cos(phase);
      outline(v.quad(cell), "#10131a", 7);
      outline(v.quad(cell), tint[kind], 4, tint[kind] + "55");
      ctx.beginPath();
      ctx.ellipse(x, y - lift, s * 0.7 * spin, s * 0.7, 0, 0, 7);
      ctx.fillStyle = "#10131aee";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = tint[kind];
      ctx.stroke();
      stamp(ctx, kind, x, y - lift, s * 0.92, spin, tint[kind]);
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
  }
  function stamp(ctx, kind, x, y, size, spin, stroke) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale((size / 24) * spin, size / 24);
    ctx.translate(-12, -12);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.2;
    ctx.stroke(paths[kind]);
    ctx.restore();
  }
  return {
    describe,
    demand,
    slots,
    use,
    paint,
    event(e) {
      if (["use", "blocked"].includes(e.type) && e.to)
        bolt = { by: e.by, to: e.to, kind: e.kind, start: performance.now() };
    },
    help: () =>
      "<p>Normal Blokus rules. Fewest squares left wins. Cover an icon with your piece to collect it.</p>" +
      Object.keys(marks).map((k) => '<div class="legend">' + svg(k) + "<span><strong>" + title(k) + "</strong>" + about[k] + "</span></div>").join("") +
      "<p>Hold two at most. Use one per turn, before you place. A new one is ready on your next turn. An attack never leaves anyone without a move.</p>",
  };
})();
