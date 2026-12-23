/* split/clash.js - "card clash", original clean-room color-matching
   card game, lazy-loaded on open. Single player vs 3 bots.
   Written from scratch for readium; no third-party game code,
   artwork, or branding is used. Match by color, number, or symbol;
   skip / reverse / draw-two / wild / wild-draw-four included.
   Style: figma-token values (white, ink #111, secondary #555,
   muted #eee, border #ccc, Georgia titles, 44px+ targets, cards
   2px border / 6px radius). Each color also has its own patterned
   background (red diagonal stripes, yellow dots, green horizontal
   bars, blue vertical columns, wild crosshatch) so cards are
   tellable apart on grayscale e-ink without letter labels. ES5. */
  var CC_COLORS = ["red", "yellow", "green", "blue"];
  var CC_PATTERN = { red: "stripes", yellow: "dots", green: "bars", blue: "columns", wild: "crosshatch" };
  var cc = null, ccTimer = null, ccCounted = false; /* leaderboards79 */

  function ccDeck() {
    var d = [], i, c, n;
    for (i = 0; i < CC_COLORS.length; i++) {
      c = CC_COLORS[i];
      d.push({ color: c, kind: "num", value: 0 });
      for (n = 1; n <= 9; n++) {
        d.push({ color: c, kind: "num", value: n });
        d.push({ color: c, kind: "num", value: n });
      }
      var acts = ["skip", "reverse", "draw2"], a, k;
      for (a = 0; a < acts.length; a++) {
        for (k = 0; k < 2; k++) { d.push({ color: c, kind: acts[a], value: acts[a] }); }
      }
    }
    for (i = 0; i < 4; i++) {
      d.push({ color: "wild", kind: "wild", value: "wild" });
      d.push({ color: "wild", kind: "wild4", value: "wild4" });
    }
    return d; /* 108 cards */
  }
  function ccShuffle(d, rnd) {
    rnd = rnd || Math.random;
    for (var i = d.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1)), t = d[i]; d[i] = d[j]; d[j] = t;
    }
    return d;
  }
  function ccCanPlay(card, top, activeColor) {
    if (!card || !top) { return false; }
    if (card.color === "wild") { return true; }
    if (card.color === activeColor) { return true; }
    return card.value === top.value;
  }
  function ccLabel(card) {
    if (card.kind === "num") { return String(card.value); }
    if (card.kind === "skip") { return "skip"; }
    if (card.kind === "reverse") { return "reverse"; }
    if (card.kind === "draw2") { return "+2"; }
    if (card.kind === "wild") { return "wild"; }
    return "wild +4";
  }
  function ccName(card) {
    return (card.color === "wild" ? "" : card.color + " ") + ccLabel(card);
  }
  function ccNewGame(rnd) {
    var deck = ccShuffle(ccDeck(), rnd), hands = [[], [], [], []], i, p;
    for (i = 0; i < 7; i++) { for (p = 0; p < 4; p++) { hands[p].push(deck.pop()); } }
    var top = deck.pop();
    while (top.kind !== "num") { deck.unshift(top); top = deck.pop(); }
    return {
      deck: deck, discard: [top], hands: hands, turn: 0, dir: 1,
      activeColor: top.color, over: false, winner: -1, drew: false,
      log: "your turn — match the color, number, or symbol."
    };
  }
  function ccDraw(g, p, n) {
    var i;
    for (i = 0; i < n; i++) {
      if (!g.deck.length) {
        if (g.discard.length <= 1) { return; }
        var top = g.discard.pop();
        g.deck = ccShuffle(g.discard); g.discard = [top];
      }
      g.hands[p].push(g.deck.pop());
    }
  }
  function ccNext(g, steps) {
    return ((g.turn + g.dir * steps) % 4 + 4) % 4;
  }
  /* Play hand index idx for current player. chosenColor for wilds.
     Returns true if legal. Advances turn incl. effects. */
  function ccPlay(g, idx, chosenColor) {
    if (g.over) { return false; }
    var p = g.turn, hand = g.hands[p], card = hand[idx];
    var top = g.discard[g.discard.length - 1];
    if (!card || !ccCanPlay(card, top, g.activeColor)) { return false; }
    hand.splice(idx, 1);
    g.discard.push(card);
    g.activeColor = (card.color === "wild")
      ? (CC_COLORS.indexOf(chosenColor) >= 0 ? chosenColor : "red")
      : card.color;
    g.drew = false;
    var who = (p === 0 ? "you" : "bot " + p);
    g.log = who + " played " + ccName(card) +
      (card.color === "wild" ? " — color is now " + g.activeColor : "") + ".";
    if (!hand.length) {
      g.over = true; g.winner = p;
      g.log = (p === 0 ? "you win! card clash champion." : "bot " + p + " wins. rematch?");
      return true;
    }
    if (hand.length === 1) { g.log += " " + who + " has one card left!"; }
    if (card.kind === "reverse") { g.dir = -g.dir; g.turn = ccNext(g, 1); }
    else if (card.kind === "skip") { g.turn = ccNext(g, 2); }
    else if (card.kind === "draw2" || card.kind === "wild4") {
      var victim = ccNext(g, 1);
      ccDraw(g, victim, card.kind === "draw2" ? 2 : 4);
      g.log += " " + (victim === 0 ? "you draw" : "bot " + victim + " draws") +
        (card.kind === "draw2" ? " 2" : " 4") + " and lose" + (victim === 0 ? "" : "s") + " a turn.";
      g.turn = ccNext(g, 2);
    } else { g.turn = ccNext(g, 1); }
    return true;
  }
  function ccBotColor(hand) {
    var counts = {}, best = "red", i;
    for (i = 0; i < hand.length; i++) {
      if (hand[i].color !== "wild") {
        counts[hand[i].color] = (counts[hand[i].color] || 0) + 1;
        if (counts[hand[i].color] > (counts[best] || 0)) { best = hand[i].color; }
      }
    }
    return best;
  }
  /* Bot takes its whole turn: play best card, else draw 1 and play
     it if possible, else pass. Returns action string for tests. */
  function ccBotTurn(g) {
    if (g.over || g.turn === 0) { return "none"; }
    var p = g.turn, hand = g.hands[p];
    var top = g.discard[g.discard.length - 1], i, pick = -1, score = -1;
    for (i = 0; i < hand.length; i++) {
      if (!ccCanPlay(hand[i], top, g.activeColor)) { continue; }
      var s = hand[i].kind === "num" ? hand[i].value
        : hand[i].kind === "wild" ? 1
        : hand[i].kind === "wild4" ? 2 : 20;
      /* save wilds unless nothing else; prefer action cards */
      if (s > score) { score = s; pick = i; }
    }
    if (pick >= 0) {
      var c = hand[pick];
      ccPlay(g, pick, ccBotColor(hand));
      return "played " + ccName(c);
    }
    ccDraw(g, p, 1);
    var drawn = hand[hand.length - 1];
    if (drawn && ccCanPlay(drawn, top, g.activeColor)) {
      ccPlay(g, hand.length - 1, ccBotColor(hand));
      return "drew and played " + ccName(drawn);
    }
    g.log = "bot " + p + " drew a card and passed.";
    g.turn = ccNext(g, 1);
    return "drew and passed";
  }

  /* ---------- UI ---------- */
  function ccEl(id) { return document.getElementById(id); }
  function ccStyle() {
    if (document.getElementById("cc-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "cc-figma-style";
    s.textContent =
      "#clash-screen{background:#fff;color:#111}" +
      "#clash-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#clash-msg{color:#555;font-size:13px}" +
      "#clash-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#clash-main .cc-bots{overflow:hidden;margin:8px 0}" +
      "#clash-main .cc-bot{float:left;width:31%;margin-right:2%;border:2px solid #ccc;border-radius:6px;padding:10px 4px;text-align:center;background:#fff;box-sizing:border-box}" +
      "#clash-main .cc-bot.cc-turn{border-color:#111;background:#eee}" +
      "#clash-main .cc-bot b{display:block;font:700 16px Georgia,serif}" +
      "#clash-main .cc-bot span{font-size:13px;color:#555}" +
      "#clash-main .cc-table{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:center;background:#fff}" +
      "#clash-main .cc-log{font-size:15px;line-height:1.5;color:#111;margin:8px 0;text-align:left}" +
      "#clash-main .cc-meta{font-size:13px;color:#555}" +
      "#clash-main .cc-card{display:inline-block;width:76px;min-height:104px;margin:4px;padding:10px 2px;border:3px solid #111 !important;border-radius:10px !important;cursor:pointer;box-sizing:border-box;vertical-align:top;box-shadow:none !important}" +
      "#clash-main .cc-card .cc-big{display:block;width:48px;height:48px;margin:0 auto;border:2px solid #111;border-radius:50%;background:#fff;color:#111;font:700 24px/48px Georgia,serif;text-align:center}" +
      "#clash-main .cc-card .cc-small{display:inline-block;margin-top:8px;padding:2px 8px;border-radius:999px;background:#fff;color:#111;font:700 12px Arial,sans-serif}" +
      "#clash-main .cc-red{background:repeating-linear-gradient(45deg,#c0392b 0,#c0392b 10px,#7b241c 10px,#7b241c 20px) !important;color:#fff !important}" +
      "#clash-main .cc-yellow{background-color:#f1c40f !important;background-image:radial-gradient(circle,#7d6608 3px,transparent 4px) !important;background-size:16px 16px !important;color:#111 !important}" +
      "#clash-main .cc-green{background:repeating-linear-gradient(0deg,#27ae60 0,#27ae60 10px,#145a32 10px,#145a32 20px) !important;color:#fff !important}" +
      "#clash-main .cc-blue{background:repeating-linear-gradient(90deg,#2471a3 0,#2471a3 10px,#154360 10px,#154360 20px) !important;color:#fff !important}" +
      "#clash-main .cc-wild{background:repeating-linear-gradient(45deg,#111 0,#111 8px,#666 8px,#666 16px) !important;color:#fff !important}" +
      "#clash-main .cc-swatch{display:inline-block;width:34px;height:22px;border:2px solid #111;border-radius:5px;vertical-align:middle;margin:0 4px}" +
      "#clash-main .cc-legend{font-size:13px;color:#555;margin:8px 0;text-align:center}" +
      "#clash-main .cc-off{opacity:.35;cursor:default}" +
      "#clash-main .cc-top{width:88px;min-height:116px;cursor:default}" +
      "#clash-main .cc-btn{display:inline-block;min-height:48px;padding:12px 18px;margin:4px 6px 4px 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,sans-serif !important;box-shadow:none !important;cursor:pointer;width:auto !important}" +
      "#clash-main .cc-btn2{background:#fff !important;color:#111 !important;border-color:#ccc !important}" +
      "#clash-main .cc-pick{margin:8px 0;text-align:left}" +
      "#clash-main .cc-hand{text-align:left;margin:8px 0}";
    document.head.appendChild(s);
  }
  function ccCardEl(card, playable, onclick, extra) {
    var b = document.createElement("button");
    b.className = "cc-card cc-" + card.color + (playable ? "" : " cc-off") + (extra ? " " + extra : "");
    var big = document.createElement("span"); big.className = "cc-big";
    big.textContent = card.kind === "num" ? String(card.value)
      : card.kind === "skip" ? "⊘" : card.kind === "reverse" ? "⇄"
      : card.kind === "draw2" ? "+2" : card.kind === "wild" ? "★" : "+4";
    var small = document.createElement("span"); small.className = "cc-small";
    small.textContent = card.kind === "num" ? CC_PATTERN[card.color] : ccLabel(card);
    b.appendChild(big); b.appendChild(small);
    if (onclick) { b.onclick = onclick; }
    return b;
  }
  function ccRender(pickWildIdx) {
    var main = ccEl("clash-main"); if (!main || !cc) { return; }
    main.innerHTML = "";
    var bots = document.createElement("div"); bots.className = "cc-bots";
    var p, i;
    for (p = 1; p <= 3; p++) {
      var d = document.createElement("div");
      d.className = "cc-bot" + (cc.turn === p && !cc.over ? " cc-turn" : "");
      var b = document.createElement("b"); b.textContent = "bot " + p;
      var sp = document.createElement("span");
      sp.textContent = cc.hands[p].length + (cc.hands[p].length === 1 ? " card!" : " cards");
      d.appendChild(b); d.appendChild(sp); bots.appendChild(d);
    }
    main.appendChild(bots);
    var table = document.createElement("div"); table.className = "cc-table";
    var top = cc.discard[cc.discard.length - 1];
    table.appendChild(ccCardEl(top, true, null, "cc-top"));
    var meta = document.createElement("p"); meta.className = "cc-meta";
    meta.textContent = "color to match: " + cc.activeColor + " (" + CC_PATTERN[cc.activeColor] +
      ") · deck: " + cc.deck.length + " · direction: " + (cc.dir === 1 ? "forward" : "reversed");
    table.appendChild(meta);
    var legend = document.createElement("p"); legend.className = "cc-legend";
    for (i = 0; i < CC_COLORS.length; i++) {
      var sw = document.createElement("span");
      sw.className = "cc-swatch cc-" + CC_COLORS[i];
      legend.appendChild(sw);
      legend.appendChild(document.createTextNode(CC_COLORS[i] + " " + CC_PATTERN[CC_COLORS[i]] + "  "));
    }
    table.appendChild(legend);
    var log = document.createElement("p"); log.className = "cc-log"; log.textContent = cc.log;
    table.appendChild(log);
    main.appendChild(table);

    if (cc.over) {
      if (cc.winner === 0 && !ccCounted) { ccCounted = true; try { recordBoardCount("clash"); } catch (eLB) {} } /* leaderboards79 */
      var again = document.createElement("button"); again.className = "cc-btn";
      again.textContent = "play again";
      again.onclick = function () { ccStart(); };
      main.appendChild(again);
      return;
    }
    if (typeof pickWildIdx === "number") {
      var pick = document.createElement("div"); pick.className = "cc-pick";
      var pt = document.createElement("p"); pt.className = "cc-log";
      pt.textContent = "pick the new color:";
      pick.appendChild(pt);
      for (i = 0; i < CC_COLORS.length; i++) {
        (function (col) {
          var cb = document.createElement("button");
          cb.className = "cc-btn cc-" + col;
          cb.textContent = col + " (" + CC_PATTERN[col] + ")";
          cb.onclick = function () { ccHumanPlay(pickWildIdx, col); };
          pick.appendChild(cb);
        })(CC_COLORS[i]);
      }
      main.appendChild(pick);
      return;
    }
    var handTitle = document.createElement("p"); handTitle.className = "cc-log";
    handTitle.textContent = cc.turn === 0
      ? "your hand (" + cc.hands[0].length + ") — tap a bright card to play it:"
      : "your hand (" + cc.hands[0].length + ") — bot is thinking...";
    main.appendChild(handTitle);
    var hand = document.createElement("div"); hand.className = "cc-hand";
    for (i = 0; i < cc.hands[0].length; i++) {
      (function (idx) {
        var card = cc.hands[0][idx];
        var ok = cc.turn === 0 && ccCanPlay(card, top, cc.activeColor);
        hand.appendChild(ccCardEl(card, ok, ok ? function () {
          if (card.color === "wild") { ccRender(idx); }
          else { ccHumanPlay(idx, null); }
        } : null));
      })(i);
    }
    main.appendChild(hand);
    if (cc.turn === 0) {
      var row = document.createElement("div");
      if (!cc.drew) {
        var draw = document.createElement("button"); draw.className = "cc-btn cc-btn2";
        draw.textContent = "draw a card";
        draw.onclick = function () {
          ccDraw(cc, 0, 1); cc.drew = true;
          var drawn = cc.hands[0][cc.hands[0].length - 1];
          cc.log = "you drew " + ccName(drawn) + "." +
            (ccCanPlay(drawn, top, cc.activeColor) ? " you can play a card or pass." : " no play — pass.");
          ccRender();
        };
        row.appendChild(draw);
      } else {
        var pass = document.createElement("button"); pass.className = "cc-btn";
        pass.textContent = "pass";
        pass.onclick = function () {
          cc.drew = false; cc.log = "you passed."; cc.turn = ccNext(cc, 1);
          ccRender(); ccBotLoop();
        };
        row.appendChild(pass);
      }
      var quit = document.createElement("button"); quit.className = "cc-btn cc-btn2";
      quit.textContent = "new game";
      quit.onclick = function () { ccStart(); };
      row.appendChild(quit);
      main.appendChild(row);
    }
  }
  function ccHumanPlay(idx, color) {
    if (!cc || cc.turn !== 0) { return; }
    if (ccPlay(cc, idx, color)) { ccRender(); ccBotLoop(); }
  }
  function ccBotLoop() {
    if (!cc || cc.over || cc.turn === 0) { return; }
    if (ccTimer) { clearTimeout(ccTimer); }
    var game = cc;
    ccTimer = setTimeout(function () {
      if (cc !== game) { return; }
      ccBotTurn(cc);
      ccRender();
      ccBotLoop();
    }, 800);
  }
  function ccStart() {
    if (ccTimer) { clearTimeout(ccTimer); ccTimer = null; }
    cc = ccNewGame();
    ccCounted = false; /* leaderboards79 */
    ccRender();
  }
  function enterClash() {
    showScreen("clash-screen");
    ccStyle();
    var m = ccEl("clash-msg"); if (m) { m.textContent = ""; }
    var back = ccEl("clash-back-btn");
    if (back) { back.onclick = function () { enterGames(); }; }
    if (!cc || cc.over) { ccStart(); }
    else { ccRender(); ccBotLoop(); }
  }
