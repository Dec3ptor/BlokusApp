// What Backstab adds to the shared game screen: three buttons, the marks on the
// board and the announcements. See power-ui.js for the list of screen hooks.
screens.backstab = (() => {
  const art = {
    tricks: "M13 2L5 13.5h6L10 22l9-12h-6.5Z",
    truce: "M9 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10M15 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10",
    mission: "M3 6q9 3 18 0q1 9-5 11q-3 0-4-3q-1 3-4 3q-6-2-5-11ZM7 10.5h3M14 10.5h3",
    coin: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 8v8",
    claim: "M6 22V3M6 4h13l-4 4.5l4 4.5H6",
    squeeze: "M2 12h6M22 12h-6M5 9l3 3l-3 3M19 9l-3 3l3 3M12 4v16",
    bounty: "M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 1v6M12 17v6M1 12h6M17 12h6",
    hijack: "M4 9h12l-4-4M20 15H8l4 4",
  };
  const paths = Object.fromEntries(Object.entries(art).map(([k, d]) => [k, new Path2D(d)]));
  const gold = "#ffcf4a", rage = "#ff5a4d";
  const svg = (k, ink = "#e8ebf2") =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="' + ink + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + art[k] + '"/></svg>';
  const price = (n) => '<b class="price">' + (n ? svg("coin", gold) + n : "Free") + "</b>";
  const tricks = {
    claim: ["Claim", "Reserve one open corner until the end of your next turn."],
    squeeze: ["Squeeze", "A rival's next piece must be three squares or fewer."],
    bounty: ["Bounty", "The next other player to block them wins the coins."],
    hijack: ["Hijack Green", "Play Green's next turn yourself."],
  };
  const plural = (n) => n + (n === 1 ? " coin" : " coins");
  let bolts = [], spots = null;

  function describe(e) {
    const by = names[e.by], to = names[e.to];
    switch (e.type) {
      case "block":
        return by + (e.via !== e.by ? " used Green to block " : " blocked ") + e.to.map((c) => names[c]).join(" and ") + ". +" + plural(e.coins) + ".";
      case "paid": return by + " collected the bounty on " + to + ". +" + plural(e.coins) + ".";
      case "mission": return by + " finished a secret mission: " + e.text + " +" + plural(backstab.pay.mission) + ".";
      case "offer": return by + " offered " + to + " a truce.";
      case "refused": return by + " refused " + to + "'s truce.";
      case "truce": return by + " and " + to + " made a truce.";
      case "kept": return by + " and " + to + " kept their truce. +" + plural(backstab.pay.loyal) + " each.";
      case "void": return by + " and " + to + "'s truce ended. It left no legal move.";
      case "backstab": return by + " backstabbed " + to + (e.coins ? " and took " + plural(e.coins) : "") + ". " + to + "'s next trick is free.";
      case "swap": return by + " swapped their secret mission.";
      case "lapse": return (e.kind === "squeeze" ? "The squeeze on " + to : "A claim") + " ended early. It left no legal move.";
      case "trick":
        return {
          claim: by + " claimed a corner.",
          squeeze: by + " squeezed " + to + ". Three squares or fewer next.",
          bounty: by + " put a bounty on " + to + ".",
          hijack: by + " hijacked Green's next turn.",
        }[e.kind];
    }
    return "";
  }
  function demand(g) {
    const p = backstab.ownerOf(g, g.active);
    const friend = p === null ? null : backstab.ally(g, p);
    const text = [
      g.squeezed[g.active] && "Squeezed: play three squares or fewer.",
      friend !== null && "Truce with " + names[friend + 1] + ". Avoid the crossed squares.",
    ].filter(Boolean).join(" ");
    return text ? { text } : null;
  }
  function slots(g, p) {
    const now = backstab.ownerOf(g, g.active) === p, later = "Use this on your turn.";
    const kinds = Object.keys(tricks);
    const why = kinds.map((k) => backstab.whyNot(g, k));
    const friend = backstab.ally(g, p);
    return [
      { icon: svg("tricks", gold), label: "Tricks", why: !now ? later : g.used ? "One trick per turn." : why.every(Boolean) ? why.find((w) => w === "Not enough coins.") || why[0] : "" },
      { icon: svg("truce", friend === null ? undefined : colours[friend + 1]), label: friend === null ? "Truce" : "Betray", why: !now ? later : friend === null ? backstab.whyNot(g, "truce") : "" },
      { icon: svg("mission"), label: "Mission", why: "" },
    ];
  }
  // Coins under each player, plus any truce or bounty that involves them.
  const badge = (g, p) =>
    svg("coin", gold) + g.coins[p] +
    (backstab.ally(g, p) !== null ? svg("truce", colours[backstab.ally(g, p) + 1]) : "") +
    (g.bounties.some((b) => b.on === p) ? svg("bounty", rage) + g.bounties.filter((b) => b.on === p).reduce((s, b) => s + b.coins, 0) : "");

  const head = (icon, title, right = "") =>
    '<div class="sheetTitle">' + svg(icon, gold) + "<h2>" + title + "</h2>" + right + "</div>";
  const go = (label, off, cls = "primary") =>
    '<button class="' + cls + '" data-go' + (off ? " disabled" : "") + ">" + label + "</button>";
  const who = (list, target) =>
    '<div class="targets">' + list.map((q) => '<button data-target="' + q + '" aria-pressed="' + (q === target) + '" style="--chip:' + colours[q + 1] + '"><i style="background:' + colours[q + 1] + '"></i>' + names[q + 1] + "</button>").join("") + "</div>";

  function use(g, index, tools) {
    if (index === 0) return shop(g, tools);
    if (index === 1) return truce(g, tools);
    mission(g, tools);
  }
  function shop(g, tools) {
    const p = backstab.ownerOf(g, g.active);
    const kinds = Object.keys(tricks).filter((k) => k !== "hijack" || g.players === 3);
    tools.sheet(
      head("tricks", "Tricks", price(g.coins[p])) + '<div class="shop">' +
        kinds.map((k) => {
          const no = backstab.whyNot(g, k);
          return '<button data-kind="' + k + '"' + (no ? " disabled" : "") + ">" + svg(k) + "<span><strong>" + tricks[k][0] + "</strong>" + (no && no !== "Not enough coins." ? no : tricks[k][1]) + "</span>" + price(backstab.cost(g, p, k)) + "</button>";
        }).join("") + "</div>",
      (e) => {
        const kind = e.target.closest("[data-kind]")?.dataset.kind;
        if (!kind) return;
        if (kind === "hijack") return tools.act({ do: kind });
        kind === "claim" ? claim(g, tools) : aim(g, kind, tools);
      },
    );
  }
  function aim(g, kind, tools) {
    const list = backstab.options(g, kind);
    let target = list.length === 1 ? list[0] : null;
    const show = () =>
      tools.sheet(
        head(kind, tricks[kind][0]) + "<p>" + tricks[kind][1] + "</p>" + who(list, target) +
          go(target === null ? "Choose a rival" : tricks[kind][0] + " " + names[target + 1], target === null),
        (e) => {
          const b = e.target.closest("button");
          if (b?.dataset.target) return (target = +b.dataset.target), show();
          if (b && "go" in b.dataset) tools.act({ do: kind, target });
        },
      );
    show();
  }
  function claim(g, tools) {
    const list = backstab.options(g, "claim"), where = (i) => xy(backstab.toView(i, tools.turns));
    // Colour each choice by whose corner it is.
    const ink = {};
    range(g.players).forEach((q) => gates(g.board, q + 1).forEach((i) => (ink[i] ||= colours[q + 1])));
    let cell = null;
    const show = () =>
      tools.sheet(
        head("claim", "Claim") + '<svg id="freezeMap" viewBox="0 0 20 20"><rect width="20" height="20" fill="#10131a"/>' +
          g.board.map((c, i) => {
            const [x, y] = where(i);
            return c ? '<rect x="' + x + '" y="' + y + '" width=".94" height=".94" rx=".12" fill="' + colours[c] + '99"/>' : "";
          }).join("") +
          list.map((i) => {
            const [x, y] = where(i);
            return '<circle cx="' + (x + 0.5) + '" cy="' + (y + 0.5) + '" r="' + (cell === i ? 0.72 : 0.44) + '" fill="' + (cell === i ? "#fff" : ink[i]) + '" stroke="#fff" stroke-width=".14"/>';
          }).join("") + "</svg>" + go(cell === null ? "Tap a corner" : "Claim it", cell === null),
        (e) => {
          const b = e.target.closest("button"), map = e.target.closest("#freezeMap");
          if (b && "go" in b.dataset) return tools.act({ do: "claim", cell });
          if (!map) return;
          const box = map.getBoundingClientRect(),
            x = ((e.clientX - box.left) / box.width) * 20 - 0.5, y = ((e.clientY - box.top) / box.height) * 20 - 0.5;
          const far = (i) => Math.hypot(where(i)[0] - x, where(i)[1] - y);
          const near = [...list].sort((a, b) => far(a) - far(b))[0];
          if (far(near) < 2.5) (cell = near), show();
        },
      );
    show();
  }
  function truce(g, tools) {
    const p = backstab.ownerOf(g, g.active), friend = backstab.ally(g, p);
    if (friend !== null) {
      const name = names[friend + 1];
      return tools.sheet(
        head("truce", "Truce with " + name) +
          "<p>Hold for " + backstab.roundsLeft(g) + " more round" + (backstab.roundsLeft(g) === 1 ? "" : "s") + " and you each earn " + plural(backstab.pay.loyal) + ".</p><p>Betray them to take up to " + plural(backstab.pay.loot) + " and block them this turn. Their next trick is free.</p>" +
          go("Backstab " + name, false, "primary danger"),
        (e) => e.target.closest("[data-go]") && tools.act({ do: "backstab" }),
      );
    }
    const list = backstab.options(g, "truce");
    let target = list.length === 1 ? list[0] : null;
    const show = () =>
      tools.sheet(
        head("truce", "Offer a truce") + "<p>For " + backstab.ROUNDS + " rounds, neither of you may block the other's corners. Keep it and you each earn " + plural(backstab.pay.loyal) + ".</p>" + who(list, target) +
          go(target === null ? "Choose a player" : "Offer " + names[target + 1] + " a truce", target === null),
        (e) => {
          const b = e.target.closest("button");
          if (b?.dataset.target) return (target = +b.dataset.target), show();
          if (b && "go" in b.dataset) tools.act({ do: "truce", target });
        },
      );
    show();
  }
  function mission(g, tools) {
    const p = tools.player, m = g.missions[p], mine = backstab.ownerOf(g, g.active) === p;
    if (!m) return;
    const words = backstab.missionText(m) + (m.need > 1 ? " (" + m.done + " of " + m.need + ")" : "");
    const swap = mine && !backstab.whyNot(g, "swap");
    tools.sheet(
      head("mission", tools.personal ? "Your secret mission" : names[p + 1] + "'s secret mission", price(backstab.pay.mission)) +
        '<div id="secret" class="' + (tools.personal ? "open" : "") + '"><span class="hidden">Everyone else, look away.<br><strong>Hold to read</strong></span><span class="words">' + words + "</span></div>" +
        (swap ? '<button class="swap" data-swap>Swap mission ' + price(backstab.prices.swap) + "</button>" : ""),
      (e) => e.target.closest("[data-swap]") && tools.act({ do: "swap" }),
    );
    if (tools.personal) return;
    const box = $("secret"), shut = () => box.classList.remove("open");
    box.onpointerdown = (e) => {
      box.setPointerCapture?.(e.pointerId);
      box.classList.add("open");
    };
    box.onpointerup = box.onpointercancel = shut;
    box.oncontextmenu = (e) => e.preventDefault();
  }

  // Rival corners the active colour could block right now, worth a coin each.
  function targets(g) {
    const key = [g.turn, g.notes, g.active].join();
    if (spots?.key === key) return spots.list;
    const cover = new Set(backstab.moves(g).flatMap((m) => m.cells)), me = backstab.playerFor(g);
    const list = range(g.players).filter((q) => q !== me && q + 1 !== g.active && !g.out.includes(q + 1))
      .flatMap((q) => backstab.openCorners(g.board, q + 1).filter((i) => cover.has(i)).map((i) => [i, colours[q + 1]]));
    spots = { key, list };
    return list;
  }
  function paint(v, g, now) {
    const { ctx } = v;
    for (const [i, ink] of targets(g)) {
      const [x, y] = v.mid(i), s = v.scale(i);
      ctx.beginPath();
      ctx.arc(x, y, s * 0.2, 0, 7);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.lineWidth = s * 0.07;
      ctx.strokeStyle = "#10131acc";
      ctx.stroke();
    }
    const p = backstab.ownerOf(g, g.active), friend = p === null ? null : backstab.ally(g, p);
    if (friend !== null)
      for (const i of backstab.guarded(g)) {
        const q = v.quad(i), ink = colours[friend + 1];
        v.outline(q, "#10131a", 7);
        v.outline(q, ink, 4, ink + "44");
        v.trace([q[0], q[2]], false);
        ctx.stroke();
        v.trace([q[1], q[3]], false);
        ctx.stroke();
      }
    for (const { cell, by } of g.claims) {
      const q = v.quad(cell), [x, y] = v.mid(cell), s = v.scale(cell), ink = colours[by + 1];
      v.outline(q, "#10131a", 9);
      v.outline(q, "#fff", 4, ink);
      ctx.save();
      ctx.translate(x, y);
      ctx.scale((s * 0.72) / 24, (s * 0.72) / 24);
      ctx.translate(-12, -12);
      ctx.strokeStyle = "#10131a";
      ctx.lineWidth = 3;
      ctx.stroke(paths.claim);
      ctx.restore();
    }
    bolts = bolts.filter((b) => now - b.start < 1300);
    for (const b of bolts) v.lightning(g, b, now);
  }
  return {
    describe, demand, slots, badge, use, paint,
    // A question for one player that can be answered at any time.
    ask: (g) =>
      g.offer && {
        key: g.offer.from + "/" + g.turn,
        player: g.offer.to,
        title: names[g.offer.to + 1] + ", accept a truce with " + names[g.offer.from + 1] + "?",
        text: "For " + backstab.ROUNDS + " rounds, neither of you may block the other's corners. Keep it and you each earn " + plural(backstab.pay.loyal) + ".",
        yes: "Accept", no: "Refuse",
      },
    loud: (e) => (e.type === "backstab" ? { text: "Backstab!", ink: colours[e.by] } : null),
    event(e) {
      const start = performance.now();
      if (e.type === "block") bolts.push(...e.to.map((to) => ({ by: e.via, to, ink: colours[e.via], start })));
      if (e.type === "backstab" || (e.type === "trick" && e.to)) bolts.push({ by: e.by, to: e.to, ink: e.type === "backstab" ? rage : gold, start });
    },
    help: () =>
      "<p>Normal Blokus rules. Fewest squares left wins. Coins only buy trouble.</p>" +
      [
        ["coin", "Block a rival", "Cover one of their open corners to earn a coin. The dots show where you can."],
        ["tricks", "Tricks", "Spend coins on one trick per turn, before you place."],
        ["truce", "Truces", "Neither side may block the other. Keep it for " + backstab.ROUNDS + " rounds for " + plural(backstab.pay.loyal) + " each, or betray them for up to " + backstab.pay.loot + " of theirs. You can also just place the piece and own up."],
        ["mission", "Secret missions", "Finish yours for " + plural(backstab.pay.mission) + ", then get a new one."],
        ["hijack", "Green", "With three players, you take turns placing Green. Truces do not cover Green, so use it for dirty work."],
      ].map(([k, t, d]) => '<div class="legend">' + svg(k, gold) + "<span><strong>" + t + "</strong>" + d + "</span></div>").join(""),
  };
})();
