/* split/games.js - games, lazy-loaded on enterGames */
/* ---------- games ---------- */
  var gameMode = null; // 'bot' | 'net'
  var lobbyId = null;
  var lobbyRef = null;
  var myMark = null;
  var botBoard = null;
  var botThinking = false;
  var botThinkTimer = null;
  var gameOver = false;
  var WINS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

  function emptyBoard() { return [null,null,null,null,null,null,null,null,null]; }
  function checkWin(b) {
    for (var i = 0; i < WINS.length; i++) {
      var w = WINS[i];
      if (b[w[0]] && b[w[0]] === b[w[1]] && b[w[0]] === b[w[2]]) { return b[w[0]]; }
    }
    for (var j = 0; j < 9; j++) { if (!b[j]) { return null; } }
    return "draw";
  }

  /* countdown202: quitting a live game locks you out of it (quitUids),
     and owners can delete their own game from the games list. */
  function lobbyQuitUids(L, uid) {
    var q = {}, src = (L && L.quitUids) || {};
    Object.keys(src).forEach(function (k) { q[k] = src[k]; });
    if (uid) { q[uid] = Date.now(); }
    return q;
  }
  function lobbyQuitMe(L, uid) {
    return !!(L && uid && L.quitUids && L.quitUids[uid]);
  }
  /* countdown206: games auto-remove after 5 minutes of inactivity
     (or when the game ends) instead of a delete button. */
  var LOBBY_STALE_MS = 5 * 60000;
  function lobbyLastActive(L) { return (L && (L.updatedAt || L.createdAt)) || 0; }
  function lobbyStale(L, now) {
    var t = lobbyLastActive(L);
    return !!t && (now || Date.now()) - t > LOBBY_STALE_MS;
  }
  function lobbyIsMember(L, uid) {
    return !!(L && uid && ((L.host && L.host.uid === uid) ||
      (L.guest && L.guest.uid === uid) || (L.players && L.players[uid])));
  }
  var lobbyExpiryTimer = null, lobbyExpiryKey = "";
  /* on the waiting screen: ping + auto-remove at 5 min inactive */
  function lobbyWaitingWatch(L) {
    if (!L || L.status !== "waiting" || !lobbyId) { return; }
    pingHostedGame(L.game, lobbyId);
    var me = myUid();
    if (!L.host || L.host.uid !== me) { return; }
    var key = lobbyId + "|" + lobbyLastActive(L);
    if (key === lobbyExpiryKey) { return; }
    lobbyExpiryKey = key;
    if (lobbyExpiryTimer) { clearTimeout(lobbyExpiryTimer); }
    var wait = Math.max(0, lobbyLastActive(L) + LOBBY_STALE_MS + 500 - Date.now());
    var id = lobbyId;
    lobbyExpiryTimer = setTimeout(function () {
      db.ref("gameLobbies/" + id).once("value", function (snap) {
        var cur = snap.val();
        if (cur && cur.status === "waiting" && lobbyStale(cur)) {
          db.ref("gameLobbies/" + id).remove();
          flashNotice("your game was removed after 5 minutes with no one joining.");
          if (lobbyId === id) { netCleanup(); enterGames(); }
        }
      });
    }, wait);
  }
  /* hosting a new game clears your other waiting games, so one person
     cannot pile up dozens of waiting lobbies (countdown202) */
  function cleanupOwnWaitingLobbies(exceptId) {
    var u = auth.currentUser;
    if (!u) { return; }
    db.ref("gameLobbies").once("value", function (snap) {
      var data = snap.val() || {};
      Object.keys(data).forEach(function (id) {
        var L = data[id];
        if (id !== exceptId && L && L.status === "waiting" &&
            L.host && L.host.uid === u.uid) {
          db.ref("gameLobbies/" + id).remove();
        }
      });
    });
  }
  function lobbyLeaveCleanup(lref, u) {
    if (!lref || !u) { return; }
    lref.once("value", function (snap) {
      var L = snap.val();
      if (!L) { return; }
      if (L.game === "pictionary") { picLeaveTransaction(lref, u); return; }
      if (L.status === "waiting" && L.host && L.host.uid === u.uid) { lref.remove(); }
      else if (L.status === "playing") {
        var other = (L.host && L.host.uid === u.uid) ? L.guest : L.host;
        if (other) { lref.update({ status: "done", winner: other.uid, winnerName: other.name, leftUid: u.uid, quitUids: lobbyQuitUids(L, u.uid), updatedAt: Date.now() }); }
        else { lref.remove(); }
      }
      else if (L.status === "waiting" && L.guest && L.guest.uid === u.uid) {
        lref.update({ guest: null, quitUids: lobbyQuitUids(L, u.uid), updatedAt: Date.now() });
      }
      else if (L.status === "done" && L.host && L.host.uid === u.uid) {
        lref.remove(); /* game ended + host left = auto-remove (countdown206) */
      }
      else if (L.status === "done" && L.guest && L.guest.uid === u.uid) {
        lref.update({ quitUids: lobbyQuitUids(L, u.uid), updatedAt: Date.now() });
      }
    });
  }
  function leaveActiveLobby() {
    if (!lobbyRef) { return; }
    var lref = lobbyRef;
    var u = auth.currentUser;
    lobbyRef.off(); lobbyRef = null;
    lobbyId = null;
    if (u) { lobbyLeaveCleanup(lref, u); }
  }
  /* hosting a live game pings everyone online (countdown140):
     "@name is hosting a (game) game!" via mentionNotifs, tap joins.
     Anti-spam: once per lobby, one ping per host per 5 minutes
     (localStorage), max 50 recipients, blocked users skipped both
     ways. Presence = heartbeat within 5 minutes. mentionNotifs
     rules already allow this shape (from/at/fromUid), no rules
     change needed for the ping itself. */
  var HOST_PING_COOLDOWN_MS = 5 * 60000;
  var hostPingSent = {};
  function pingHostedGame(game, id) {
    var u = auth.currentUser;
    if (!u || !id || hostPingSent[id]) { return; }
    hostPingSent[id] = 1; /* once per lobby; waiting always pings (countdown206) */
    var now = Date.now();
    var gname = game === "connect4" ? "connect four" : game === "tictactoe" ? "tic tac toe" : game;
    db.ref("presence").orderByChild("at").startAt(now - 5 * 60000).once("value", function (snap) {
      var v = snap.val() || {};
      var targets = Object.keys(v).filter(function (uid) {
        return uid !== u.uid && !(typeof myBlocks !== "undefined" && myBlocks[uid]);
      }).slice(0, 50);
      targets.forEach(function (uid) {
        db.ref("blocks/" + uid + "/" + u.uid).once("value", function (bsnap) {
          if (bsnap.exists()) { return; }
          db.ref("mentionNotifs/" + uid).push({
            kind: "gamehost", game: game, lobbyId: id, title: gname,
            from: displayName(), fromUid: u.uid, at: now
          });
        });
      });
    });
  }
  function enterGames() {
    leaveActiveLobby();
    if (picTimerInt) { clearInterval(picTimerInt); picTimerInt = null; }
    if (picAdvanceTimer) { clearTimeout(picAdvanceTimer); picAdvanceTimer = null; }
    if (typeof botThinkTimer !== "undefined" && botThinkTimer) { clearTimeout(botThinkTimer); botThinkTimer = null; }
    if (typeof c4ThinkTimer !== "undefined" && c4ThinkTimer) { clearTimeout(c4ThinkTimer); c4ThinkTimer = null; }
    if (typeof chessThinkTimer !== "undefined" && chessThinkTimer) { clearTimeout(chessThinkTimer); chessThinkTimer = null; }
    wantGames = false;
    gameMode = null;
    showScreen("games-screen");
    stopOpenGames();
    openGamesRef = db.ref("gameLobbies");
    openGamesRef.on("value", function (snap) { renderOpenGames(snap.val()); });
  }
  function stopOpenGames() {
    if (openGamesRef) { openGamesRef.off(); openGamesRef = null; }
  }
  var seenWaitingGames = null; /* popup in Games for new hosts (countdown206) */
  function renderOpenGames(data) {
    var box = document.getElementById("open-games");
    box.innerHTML = "";
    var now = Date.now();
    var me = myUid();
    var ids = data ? Object.keys(data) : [];
    var shown = 0;
    var waitingNow = {};
    for (var i = 0; i < ids.length; i++) {
      (function (id) {
        var L = data[id];
        if (!L) { return; }
        if (lobbyQuitMe(L, me)) { return; } /* quit it = cannot rejoin (countdown202) */
        var ownGame = !!(L.host && L.host.uid === me);
        if (lobbyStale(L, now) || L.status === "done") {
          /* auto-remove: 5 min inactive or game over (countdown206).
             Rules only let members delete, so a member client sweeps
             it; everyone else just stops seeing it. */
          if (lobbyStale(L, now) && lobbyIsMember(L, me)) {
            db.ref("gameLobbies/" + id).remove();
          }
          return;
        }
        if (L.status === "waiting" && !ownGame) {
          waitingNow[id] = L;
          if (seenWaitingGames && !seenWaitingGames[id]) {
            var hn = (L.host && L.host.name) || "someone";
            var hg = L.game === "connect4" ? "connect four" :
              L.game === "tictactoe" ? "tic tac toe" : L.game;
            flashNotice("@" + hn + " is hosting a " + hg + " game!");
          }
        }
        if (L.game === "pictionary") {
          /* joinable only while waiting; in-session games can't be
             joined (countdown206), existing players may rejoin */
          if (L.status !== "waiting" && L.status !== "playing") { return; }
          var act = picActivePlayers(L);
          var mine = picIsPlayer(L, me);
          if (L.status === "playing" && !mine) { return; }
          if (!mine && act.length >= PIC_MAX) { return; }
          shown++;
          var pb = document.createElement("button");
          pb.className = "room-btn secondary";
          pb.textContent = (mine ? "rejoin " : "join ") + ((L.host && L.host.name) || "someone") +
            "'s pictionary game (" + act.length + "/" + PIC_MAX + " players" +
            (L.status === "playing" ? ", in progress" : "") + ")";
          pb.onclick = function () { joinLobby(id); };
          box.appendChild(pb);
          return;
        }
        if (L.status !== "waiting" || ownGame) { return; }
        var gname = (L.game === "connect4") ? "connect 4" : (L.game === "chess") ? "chess" : "tic tac toe";
        shown++;
        var b = document.createElement("button");
        b.className = "room-btn secondary";
        b.textContent = "join " + ((L.host && L.host.name) || "someone") + "'s " + gname + " game";
        b.onclick = function () { joinLobby(id); };
        box.appendChild(b);
      })(ids[i]);
    }
    seenWaitingGames = waitingNow;
    if (!shown) { box.innerHTML = "<p>No open games right now \u2014 host one!</p>"; }
  }

  function drawBoard(board, clickable, onCell) {
    var bd = document.getElementById("ttt-board");
    bd.innerHTML = "";
    for (var r = 0; r < 3; r++) {
      var row = document.createElement("div");
      for (var ci = 0; ci < 3; ci++) {
        (function (i) {
          var c = document.createElement("button");
          var col = i % 3;
          var rw = Math.floor(i / 3);
          c.className = "cell" + (col < 2 ? " br" : "") + (rw < 2 ? " bb" : "");
          c.textContent = board[i] || "";
          c.disabled = !clickable || !!board[i];
          c.onclick = function () { if (onCell) { onCell(i); } };
          row.appendChild(c);
        })(r * 3 + ci);
      }
      bd.appendChild(row);
    }
  }

  /* bot game */
  function startBotGame() {
  gameXpGiven = false;
    gameMode = "bot";
    botBoard = emptyBoard();
    botThinking = false;
    gameOver = false;
    document.getElementById("ttt-title").textContent = "tic tac toe vs bot";
    document.getElementById("ttt-rematch-btn").className = "hidden";
    document.getElementById("ttt-leave-btn").textContent = "quit";
    showScreen("ttt-screen");
    renderBot();
  }
  function botPick(b) {
    var i, k;
    /* batch3-ttt-easy: easy = mostly random (only sometimes blocks),
       hard = the old near-perfect play. Difficulty comes from the
       game title screen setting, which botPick used to ignore. */
    var _diff = (typeof gtSettings !== "undefined" && gtSettings.diff) || "easy";
    if (_diff === "easy" && Math.random() < 0.65) {
      var _empt = [];
      for (i = 0; i < 9; i++) { if (!b[i]) { _empt.push(i); } }
      if (_empt.length) { return _empt[Math.floor(Math.random() * _empt.length)]; }
    }
    for (i = 0; i < 9; i++) { if (!b[i]) { b[i] = "O"; if (checkWin(b) === "O") { b[i] = null; return i; } b[i] = null; } }
    for (i = 0; i < 9; i++) { if (!b[i]) { b[i] = "X"; if (checkWin(b) === "X") { b[i] = null; return i; } b[i] = null; } }
    if (!b[4]) { return 4; }
    if (Math.random() < 0.25) {
      var empt = [];
      for (i = 0; i < 9; i++) { if (!b[i]) { empt.push(i); } }
      return empt[Math.floor(Math.random() * empt.length)];
    }
    var pref = [0, 2, 6, 8, 1, 3, 5, 7];
    for (k = 0; k < pref.length; k++) { if (!b[pref[k]]) { return pref[k]; } }
    return -1;
  }
  function renderBot() {
    var w = checkWin(botBoard);
    var st = document.getElementById("ttt-status");
    if (w === "X") { st.textContent = "you win! +10 xp"; gameOver = true; xpWinOnce("ttt"); }
    else if (w === "O") { st.textContent = "bot wins!"; gameOver = true; }
    else if (w === "draw") { st.textContent = "draw!"; gameOver = true; }
    else if (botThinking) { st.textContent = "bot is thinking..."; }
    else { st.textContent = "your turn (X)"; }
    document.getElementById("ttt-rematch-btn").className = gameOver ? "" : "hidden";
    drawBoard(botBoard, !gameOver && !botThinking, botCell);
  }
  function botCell(i) {
    if (gameOver || botThinking || botBoard[i]) { return; }
    botBoard[i] = "X";
    renderBot();
    if (checkWin(botBoard)) { return; }
    botThinking = true;
    renderBot();
    botThinkTimer = setTimeout(function () {
      var b = botPick(botBoard);
      if (b >= 0) { botBoard[b] = "O"; }
      botThinking = false;
      renderBot();
    }, 800);
  }
  /* game menu: tiles open this, then pick bot or online */
  var gmGame = null;
  /* ---------- 2048 ---------- */
  var g48Board = [];
  var g48Score = 0;
  var g48Over = false;
  var g48WinXp = false;
  var G48_COLORS = { 2: "#eee4da", 4: "#ede0c8", 8: "#f2b179", 16: "#f59563", 32: "#f67c5f", 64: "#f65e3b", 128: "#edcf72", 256: "#edcc61", 512: "#edc850", 1024: "#edc53f", 2048: "#edc22e" };
  function g48New() {
    try { if (g48Score > 0) { recordBoardBest("g2048", g48Score); } } catch (eLB) {} /* leaderboards79: bank score before reset */
    g48Board = [];
    for (var i = 0; i < 16; i++) { g48Board.push(0); }
    g48Score = 0; g48Over = false; g48WinXp = false;
    g48Spawn(); g48Spawn(); g48Render();
    document.getElementById("2048-msg").textContent = "";
  }
  function g48Spawn() {
    var empty = [];
    for (var i = 0; i < 16; i++) { if (g48Board[i] === 0) { empty.push(i); } }
    if (!empty.length) { return; }
    g48Board[empty[Math.floor(Math.random() * empty.length)]] = (Math.random() < 0.9) ? 2 : 4;
  }
  function g48Render() {
    var html = "", r, c, v, bg, fg;
    for (r = 0; r < 4; r++) {
      html += '<div style="display:flex;justify-content:center;">';
      for (c = 0; c < 4; c++) {
        v = g48Board[r * 4 + c];
        bg = G48_COLORS[v] || (v ? "#3c3a32" : "#cdc1b4");
        fg = (v > 4) ? "#f9f6f2" : "#776e65";
        html += '<div style="width:56px;height:56px;margin:3px;background:' + bg + ';color:' + fg + ';font-size:' + (v >= 1024 ? 17 : 24) + 'px;font-weight:bold;display:flex;align-items:center;justify-content:center;border-radius:6px;">' + (v || "") + "</div>";
      }
      html += "</div>";
    }
    document.getElementById("2048-grid").innerHTML = html;
    document.getElementById("2048-score").textContent = "score: " + g48Score;
  }
  function g48Line(vals) {
    var out = [], i;
    for (i = 0; i < vals.length; i++) { if (vals[i]) { out.push(vals[i]); } }
    for (i = 0; i < out.length - 1; i++) {
      if (out[i] === out[i + 1]) {
        out[i] *= 2; g48Score += out[i];
        if (out[i] === 2048 && !g48WinXp) {
          g48WinXp = true;
          grantXp(2, "gamewin", 30000);
          document.getElementById("2048-msg").textContent = "you made 2048! +2 xp! keep going!";
        }
        out.splice(i + 1, 1);
      }
    }
    while (out.length < 4) { out.push(0); }
    return out;
  }
  function g48Move(dir) {
    if (g48Over) { return; }
    var moved = false, i, j, r, c, line, res, idx;
    for (i = 0; i < 4; i++) {
      if (dir === "left" || dir === "right") {
        r = i;
        line = [g48Board[r * 4], g48Board[r * 4 + 1], g48Board[r * 4 + 2], g48Board[r * 4 + 3]];
      } else {
        c = i;
        line = [g48Board[c], g48Board[c + 4], g48Board[c + 8], g48Board[c + 12]];
      }
      if (dir === "right" || dir === "down") { line = line.reverse(); }
      res = g48Line(line);
      if (dir === "right" || dir === "down") { res = res.reverse(); }
      for (j = 0; j < 4; j++) {
        idx = (dir === "left" || dir === "right") ? (r * 4 + j) : (j * 4 + c);
        if (g48Board[idx] !== res[j]) { moved = true; }
        g48Board[idx] = res[j];
      }
    }
    if (moved) {
      g48Spawn();
      g48Render();
      if (!g48CanMove()) {
        g48Over = true;
        try { recordBoardBest("g2048", g48Score); } catch (eLB) {} /* leaderboards79 */
        document.getElementById("2048-msg").textContent = "game over! score: " + g48Score;
      }
    }
  }
  function g48CanMove() {
    var r, c;
    for (var i = 0; i < 16; i++) { if (g48Board[i] === 0) { return true; } }
    for (r = 0; r < 4; r++) {
      for (c = 0; c < 3; c++) {
        if (g48Board[r * 4 + c] === g48Board[r * 4 + c + 1]) { return true; }
      }
    }
    for (c = 0; c < 4; c++) {
      for (r = 0; r < 3; r++) {
        if (g48Board[r * 4 + c] === g48Board[(r + 1) * 4 + c]) { return true; }
      }
    }
    return false;
  }
  function enterGame2048() {
    stopOpenGames();
    g48New();
    showScreen("2048-screen");
  }

/* ---------- fishing game ----------
   Cast, wait for a bite, tap REEL IN in time, then reel the fish in
   without letting the tension snap the line. Bait is free — after each
   cast resolves there is a short cooldown before you can cast again.
   Spots unlock by total catches (pond free, river 10, ocean 25).
   Caught fish go into your inventory — list them at the market at
   their fixed sell value (countdown211: 150 species, 50 per spot,
   7 rarities, set prices 5-450) and customers buy them while open.
   Action buttons only show in the state that needs them (cast when
   idle, REEL IN on a bite, reel while reeling); no give-up button.
   Ads bring more customers. Coins buy rod upgrades (popup).
   Saves per account via lsGet/lsSet (namespaced by uid); a beta save under readium_fishing is migrated on first load. */
var FISH_SAVE_KEY = "readium_fishing";
var FISH_COOLDOWN_S = 5;
/* countdown211: 150 species (50 per spot), 7 rarities, and a
   fixed sell value per species (5-450 coins, rising with spot
   and rarity). The market no longer lets you set your own price. */
var FISH_RARITIES = ["common", "uncommon", "rare", "epic", "legendary", "mythic", "ancient"];
var SPOTS = {
  pond: {
    name: "pond", biteMin: 3, biteMax: 9, biteWindow: 2000,
    dist: 60, tensionPerReel: 13, decayPerSec: 10, fightMin: 2, fightMax: 5,
    common: [
      { id: "pond-minnow", name: "minnow", min: 5, max: 10, price: 5 },
      { id: "pond-mosquitofish", name: "mosquitofish", min: 3, max: 6, price: 5 },
      { id: "pond-stickleback", name: "stickleback", min: 4, max: 8, price: 6 },
      { id: "pond-fathead-minnow", name: "fathead minnow", min: 5, max: 9, price: 6 },
      { id: "pond-golden-shiner", name: "golden shiner", min: 8, max: 15, price: 7 },
      { id: "pond-bluegill", name: "bluegill", min: 8, max: 20, price: 7 },
      { id: "pond-pumpkinseed", name: "pumpkinseed", min: 10, max: 20, price: 8 },
      { id: "pond-redear-sunfish", name: "redear sunfish", min: 12, max: 25, price: 8 },
      { id: "pond-green-sunfish", name: "green sunfish", min: 10, max: 22, price: 9 },
      { id: "pond-sunfish", name: "sunfish", min: 10, max: 22, price: 9 },
      { id: "pond-warmouth", name: "warmouth", min: 12, max: 25, price: 10 },
      { id: "pond-perch", name: "perch", min: 10, max: 25, price: 10 },
      { id: "pond-rock-bass", name: "rock bass", min: 15, max: 30, price: 11 },
      { id: "pond-bullhead", name: "bullhead", min: 15, max: 35, price: 11 },
      { id: "pond-black-bullhead", name: "black bullhead", min: 18, max: 35, price: 12 },
      { id: "pond-yellow-bullhead", name: "yellow bullhead", min: 18, max: 38, price: 12 },
      { id: "pond-channel-catfish", name: "channel catfish", min: 25, max: 70, price: 13 },
      { id: "pond-catfish", name: "catfish", min: 20, max: 60, price: 13 }
    ],
    uncommon: [
      { id: "pond-crappie", name: "crappie", min: 15, max: 30, price: 15 },
      { id: "pond-white-crappie", name: "white crappie", min: 18, max: 35, price: 16 },
      { id: "pond-trout", name: "trout", min: 20, max: 45, price: 17 },
      { id: "pond-spotted-bass", name: "spotted bass", min: 25, max: 45, price: 18 },
      { id: "pond-bass", name: "bass", min: 25, max: 50, price: 19 },
      { id: "pond-smallmouth-bass", name: "smallmouth bass", min: 25, max: 50, price: 20 },
      { id: "pond-walleye", name: "walleye", min: 30, max: 60, price: 21 },
      { id: "pond-chain-pickerel", name: "chain pickerel", min: 35, max: 65, price: 22 },
      { id: "pond-bowfin", name: "bowfin", min: 40, max: 70, price: 23 },
      { id: "pond-longnose-gar", name: "longnose gar", min: 60, max: 120, price: 24 },
      { id: "pond-northern-pike", name: "northern pike", min: 45, max: 90, price: 25 },
      { id: "pond-flathead-catfish", name: "flathead catfish", min: 50, max: 110, price: 26 }
    ],
    rare: [
      { id: "pond-mirror-carp", name: "mirror carp", min: 30, max: 60, price: 30 },
      { id: "pond-koi", name: "koi", min: 30, max: 60, price: 33 },
      { id: "pond-golden-carp", name: "golden carp", min: 25, max: 50, price: 36 },
      { id: "pond-grass-carp", name: "grass carp", min: 50, max: 100, price: 38 },
      { id: "pond-bigmouth-buffalo", name: "bigmouth buffalo", min: 50, max: 90, price: 41 },
      { id: "pond-albino-catfish", name: "albino catfish", min: 40, max: 80, price: 44 },
      { id: "pond-tiger-muskie", name: "tiger muskie", min: 60, max: 110, price: 46 },
      { id: "pond-paddlefish", name: "paddlefish", min: 80, max: 150, price: 49 },
      { id: "pond-sturgeon", name: "sturgeon", min: 60, max: 150, price: 52 }
    ],
    epic: [
      { id: "pond-crystal-koi", name: "crystal koi", min: 35, max: 65, price: 60 },
      { id: "pond-moonlight-carp", name: "moonlight carp", min: 40, max: 75, price: 68 },
      { id: "pond-emerald-bass", name: "emerald bass", min: 40, max: 70, price: 75 },
      { id: "pond-phantom-catfish", name: "phantom catfish", min: 60, max: 110, price: 82 },
      { id: "pond-royal-sturgeon", name: "royal sturgeon", min: 90, max: 170, price: 90 }
    ],
    legendary: [
      { id: "pond-the-old-boot", name: "the old boot", min: 30, max: 40, price: 105 },
      { id: "pond-golden-koi", name: "golden koi", min: 40, max: 70, price: 125 },
      { id: "pond-elder-pond-carp", name: "elder pond carp", min: 70, max: 120, price: 145 }
    ],
    mythic: [
      { id: "pond-starlight-koi", name: "starlight koi", min: 45, max: 80, price: 165 },
      { id: "pond-moon-koi", name: "moon koi", min: 50, max: 90, price: 190 }
    ],
    ancient: [
      { id: "pond-the-first-koi", name: "the first koi", min: 80, max: 140, price: 220 }
    ]
  },
  river: {
    name: "river", biteMin: 2, biteMax: 7, biteWindow: 1500,
    dist: 80, tensionPerReel: 13, decayPerSec: 11, fightMin: 3, fightMax: 6,
    common: [
      { id: "river-riffle-minnow", name: "riffle minnow", min: 4, max: 8, price: 7 },
      { id: "river-dace", name: "dace", min: 8, max: 15, price: 8 },
      { id: "river-river-shiner", name: "river shiner", min: 6, max: 12, price: 8 },
      { id: "river-darter", name: "darter", min: 5, max: 10, price: 9 },
      { id: "river-sculpin", name: "sculpin", min: 6, max: 12, price: 10 },
      { id: "river-stone-loach", name: "stone loach", min: 8, max: 14, price: 10 },
      { id: "river-gudgeon", name: "gudgeon", min: 8, max: 15, price: 11 },
      { id: "river-bleak", name: "bleak", min: 10, max: 18, price: 12 },
      { id: "river-chub", name: "chub", min: 10, max: 25, price: 12 },
      { id: "river-roach", name: "roach", min: 15, max: 30, price: 13 },
      { id: "river-rudd", name: "rudd", min: 18, max: 35, price: 13 },
      { id: "river-grayling", name: "grayling", min: 15, max: 30, price: 14 },
      { id: "river-tench", name: "tench", min: 25, max: 50, price: 15 },
      { id: "river-ide", name: "ide", min: 30, max: 55, price: 15 },
      { id: "river-nase", name: "nase", min: 25, max: 50, price: 16 },
      { id: "river-vimba", name: "vimba", min: 25, max: 45, price: 17 },
      { id: "river-barbel", name: "barbel", min: 40, max: 80, price: 17 },
      { id: "river-pike", name: "pike", min: 40, max: 90, price: 18 }
    ],
    uncommon: [
      { id: "river-brook-trout", name: "brook trout", min: 18, max: 40, price: 22 },
      { id: "river-rainbow-trout", name: "rainbow trout", min: 25, max: 55, price: 23 },
      { id: "river-brown-trout", name: "brown trout", min: 25, max: 50, price: 25 },
      { id: "river-cutthroat-trout", name: "cutthroat trout", min: 25, max: 55, price: 26 },
      { id: "river-arctic-char", name: "arctic char", min: 30, max: 60, price: 28 },
      { id: "river-whitefish", name: "whitefish", min: 30, max: 55, price: 29 },
      { id: "river-river-lamprey", name: "river lamprey", min: 25, max: 45, price: 31 },
      { id: "river-mullet", name: "mullet", min: 30, max: 60, price: 32 },
      { id: "river-burbot", name: "burbot", min: 40, max: 80, price: 34 },
      { id: "river-zander", name: "zander", min: 45, max: 85, price: 35 },
      { id: "river-eel", name: "eel", min: 40, max: 80, price: 37 },
      { id: "river-wels-catfish", name: "wels catfish", min: 80, max: 180, price: 38 }
    ],
    rare: [
      { id: "river-golden-trout", name: "golden trout", min: 20, max: 40, price: 45 },
      { id: "river-sockeye-salmon", name: "sockeye salmon", min: 50, max: 80, price: 49 },
      { id: "river-coho-salmon", name: "coho salmon", min: 50, max: 85, price: 52 },
      { id: "river-salmon", name: "salmon", min: 50, max: 90, price: 56 },
      { id: "river-steelhead", name: "steelhead", min: 50, max: 85, price: 60 },
      { id: "river-atlantic-salmon", name: "atlantic salmon", min: 60, max: 110, price: 64 },
      { id: "river-chinook-salmon", name: "chinook salmon", min: 70, max: 120, price: 68 },
      { id: "river-mahseer", name: "mahseer", min: 60, max: 120, price: 71 },
      { id: "river-taimen", name: "taimen", min: 80, max: 160, price: 75 }
    ],
    epic: [
      { id: "river-crystal-salmon", name: "crystal salmon", min: 55, max: 95, price: 90 },
      { id: "river-emerald-trout", name: "emerald trout", min: 35, max: 65, price: 101 },
      { id: "river-river-sturgeon", name: "river sturgeon", min: 90, max: 180, price: 112 },
      { id: "river-river-dragon-eel", name: "river dragon eel", min: 70, max: 130, price: 124 },
      { id: "river-silver-taimen", name: "silver taimen", min: 90, max: 170, price: 135 }
    ],
    legendary: [
      { id: "river-golden-salmon", name: "golden salmon", min: 60, max: 105, price: 155 },
      { id: "river-river-guardian-eel", name: "river guardian eel", min: 80, max: 140, price: 185 },
      { id: "river-elder-taimen", name: "elder taimen", min: 110, max: 190, price: 215 }
    ],
    mythic: [
      { id: "river-starlight-salmon", name: "starlight salmon", min: 65, max: 115, price: 245 },
      { id: "river-moon-river-eel", name: "moon river eel", min: 85, max: 150, price: 285 }
    ],
    ancient: [
      { id: "river-ancient-river-leviathan", name: "ancient river leviathan", min: 150, max: 260, price: 330 }
    ]
  },
  ocean: {
    name: "ocean", biteMin: 3, biteMax: 8, biteWindow: 2600,
    dist: 100, tensionPerReel: 11, decayPerSec: 12, fightMin: 2, fightMax: 5,
    common: [
      { id: "ocean-anchovy", name: "anchovy", min: 8, max: 16, price: 10 },
      { id: "ocean-sprat", name: "sprat", min: 8, max: 15, price: 11 },
      { id: "ocean-sardine", name: "sardine", min: 10, max: 20, price: 12 },
      { id: "ocean-pilchard", name: "pilchard", min: 12, max: 22, price: 13 },
      { id: "ocean-sand-eel", name: "sand eel", min: 12, max: 20, price: 14 },
      { id: "ocean-smelt", name: "smelt", min: 15, max: 25, price: 15 },
      { id: "ocean-capelin", name: "capelin", min: 13, max: 20, price: 16 },
      { id: "ocean-herring", name: "herring", min: 15, max: 30, price: 17 },
      { id: "ocean-mackerel", name: "mackerel", min: 20, max: 40, price: 18 },
      { id: "ocean-grey-mullet", name: "grey mullet", min: 25, max: 50, price: 20 },
      { id: "ocean-whiting", name: "whiting", min: 25, max: 45, price: 21 },
      { id: "ocean-dab", name: "dab", min: 20, max: 35, price: 22 },
      { id: "ocean-plaice", name: "plaice", min: 25, max: 50, price: 23 },
      { id: "ocean-sole", name: "sole", min: 25, max: 45, price: 24 },
      { id: "ocean-flounder", name: "flounder", min: 25, max: 55, price: 25 },
      { id: "ocean-pollock", name: "pollock", min: 35, max: 70, price: 26 },
      { id: "ocean-saithe", name: "saithe", min: 40, max: 80, price: 27 },
      { id: "ocean-sea-bass", name: "sea bass", min: 30, max: 70, price: 28 }
    ],
    uncommon: [
      { id: "ocean-bonito", name: "bonito", min: 40, max: 80, price: 34 },
      { id: "ocean-kingfish", name: "kingfish", min: 50, max: 100, price: 36 },
      { id: "ocean-haddock", name: "haddock", min: 35, max: 70, price: 39 },
      { id: "ocean-cod", name: "cod", min: 40, max: 90, price: 41 },
      { id: "ocean-red-snapper", name: "red snapper", min: 40, max: 80, price: 43 },
      { id: "ocean-amberjack", name: "amberjack", min: 60, max: 120, price: 46 },
      { id: "ocean-cobia", name: "cobia", min: 70, max: 140, price: 48 },
      { id: "ocean-grouper", name: "grouper", min: 50, max: 110, price: 51 },
      { id: "ocean-halibut", name: "halibut", min: 80, max: 180, price: 53 },
      { id: "ocean-barracuda", name: "barracuda", min: 60, max: 130, price: 55 },
      { id: "ocean-mahi-mahi", name: "mahi mahi", min: 70, max: 140, price: 58 },
      { id: "ocean-tuna", name: "tuna", min: 60, max: 120, price: 60 }
    ],
    rare: [
      { id: "ocean-wahoo", name: "wahoo", min: 90, max: 170, price: 70 },
      { id: "ocean-opah", name: "opah", min: 100, max: 180, price: 76 },
      { id: "ocean-yellowfin-tuna", name: "yellowfin tuna", min: 90, max: 180, price: 81 },
      { id: "ocean-bigeye-tuna", name: "bigeye tuna", min: 100, max: 200, price: 87 },
      { id: "ocean-sailfish", name: "sailfish", min: 180, max: 300, price: 92 },
      { id: "ocean-ocean-sunfish", name: "ocean sunfish", min: 150, max: 250, price: 98 },
      { id: "ocean-marlin", name: "marlin", min: 150, max: 250, price: 104 },
      { id: "ocean-swordfish", name: "swordfish", min: 150, max: 300, price: 109 },
      { id: "ocean-bluefin-tuna", name: "bluefin tuna", min: 120, max: 250, price: 115 }
    ],
    epic: [
      { id: "ocean-giant-trevally", name: "giant trevally", min: 80, max: 150, price: 135 },
      { id: "ocean-goliath-grouper", name: "goliath grouper", min: 120, max: 220, price: 150 },
      { id: "ocean-manta-ray", name: "manta ray", min: 250, max: 450, price: 165 },
      { id: "ocean-hammerhead-shark", name: "hammerhead shark", min: 200, max: 380, price: 180 },
      { id: "ocean-tiger-shark", name: "tiger shark", min: 250, max: 450, price: 195 }
    ],
    legendary: [
      { id: "ocean-anglerfish", name: "anglerfish", min: 80, max: 160, price: 225 },
      { id: "ocean-great-white-shark", name: "great white shark", min: 300, max: 500, price: 270 },
      { id: "ocean-giant-squid", name: "giant squid", min: 200, max: 400, price: 315 }
    ],
    mythic: [
      { id: "ocean-midnight-anglerfish", name: "midnight anglerfish", min: 100, max: 190, price: 355 },
      { id: "ocean-colossal-squid", name: "colossal squid", min: 300, max: 550, price: 405 }
    ],
    ancient: [
      { id: "ocean-megalodon", name: "megalodon", min: 600, max: 1000, price: 450 }
    ]
  }
};
var FISH_BY_ID = {};
var FISH_BY_NAME = {};
(function () {
  for (var s in SPOTS) {
    for (var r = 0; r < FISH_RARITIES.length; r++) {
      var list = SPOTS[s][FISH_RARITIES[r]];
      for (var i = 0; i < list.length; i++) {
        var e = { id: list[i].id, name: list[i].name, spot: s,
                  rarity: FISH_RARITIES[r], min: list[i].min,
                  max: list[i].max, price: list[i].price };
        FISH_BY_ID[e.id] = e;
        FISH_BY_NAME[e.name] = e;
      }
    }
  }
})();
function fishCatalogEntry(f) {
  if (!f) { return null; }
  if (f.species && FISH_BY_ID[f.species]) { return FISH_BY_ID[f.species]; }
  if (f.id && FISH_BY_ID[f.id]) { return FISH_BY_ID[f.id]; }
  if (f.name && FISH_BY_NAME[f.name]) { return FISH_BY_NAME[f.name]; }
  return null;
}
var RARITY_POINTS = { common: 5, uncommon: 10, rare: 25, epic: 50, legendary: 100, mythic: 200, ancient: 400 };
/* legacy fallback value by rarity, only for a saved fish whose name is
   not in the countdown211 catalog; catalog fish use their set price. */
var FISH_VALUE = { common: 10, uncommon: 25, rare: 60, epic: 110, legendary: 180, mythic: 280, ancient: 400 };
/* cumulative bite chances per rarity (lucky lure shifts the roll). */
var FISH_RARITY_ROLL = [[0.55, "common"], [0.80, "uncommon"], [0.91, "rare"], [0.96, "epic"], [0.985, "legendary"], [0.995, "mythic"], [1.01, "ancient"]];
var SPOT_UNLOCK = { pond: 0, river: 10, ocean: 25 };
/* upgrades now cost coins (was: free at catch counts). */
var UPGRADES = [
  { id: "line", name: "stronger line", price: 100, desc: "tension rises slower when you reel (fewer snaps)." },
  { id: "finder", name: "fish finder", price: 150, desc: "shows a hint about what is biting while you wait." },
  { id: "reel", name: "faster reel", price: 200, desc: "each tap pulls the fish in further." },
  { id: "gloves", name: "fishing gloves", price: 150, desc: "when a fish fights back, the tension spike is half as big." },
  { id: "arms", name: "stronger arms", price: 250, desc: "every reel tap pulls the fish in even further. stacks with the faster reel." },
  { id: "lure", name: "lucky lure", price: 300, desc: "rare and shiny fish bite more often." },
  { id: "chair", name: "comfy chair", price: 150, desc: "bait rests faster between casts (3s instead of 5s)." },
  { id: "boat", name: "little boat", price: 500, desc: "ocean fish start closer and fight gentler." },
  { id: "stall", name: "market stall", price: 300, desc: "business: +1 customer every market visit, forever." },
  { id: "sign", name: "bright sign", price: 200, desc: "business: every listed fish is more likely to sell." },
  { id: "cooler", name: "big cooler", price: 400, desc: "business: order bonuses pay double." }
];
/* ads: one active at a time, lasts 60 seconds, brings extra customers
   per market tick (1 customer per tick with no ad). */
var ADS = {
  small: { name: "small ad", cost: 20, extra: 1 },
  big: { name: "big ad", cost: 50, extra: 3 }
};
var AD_SECS = 60;
var MARKET_TICK_MS = 4000;
var fishSave = { total: 0, points: 0, coll: {}, spot: "pond", coins: 0, inv: [], listings: [], upg: {}, adLevel: "", adUntil: 0, nextId: 1, log: [], order: null, variants: {} };
var fishState = "idle"; // idle | waiting | bite | reeling | cooldown
var fishCurrent = null; // {name, rarity, size}
var fishTension = 0;
var fishDist = 0;
var fishSlackSince = 0; /* fishing-escape101: when tension hit slack */
var fishLastReel = 0; /* fishing-escape101: yank penalty */
var FISH_FIGHT_MULT = { common: 0.8, uncommon: 0.95, rare: 1.1, epic: 1.25, legendary: 1.4, mythic: 1.55, ancient: 1.7 };
var FISH_PULLBACK = { common: [0, 1], uncommon: [0, 2], rare: [1, 3], epic: [1, 4], legendary: [2, 4], mythic: [2, 5], ancient: [3, 6] };
var fishTimers = [];
var fishMarketTimer = null;

function fishClearTimers() {
  for (var i = 0; i < fishTimers.length; i++) {
    var t = fishTimers[i];
    clearTimeout(t);
    clearInterval(t);
  }
  fishTimers = [];
}
function fishLoad() {
  try {
    var raw = lsGet(FISH_SAVE_KEY);
    if (raw) {
      var d = JSON.parse(raw);
      if (d && typeof d === "object") {
        if (typeof d.total === "number") { fishSave.total = d.total; }
        if (typeof d.points === "number") { fishSave.points = d.points; }
        if (d.coll && typeof d.coll === "object") { fishSave.coll = d.coll; }
        if (d.spot && SPOTS[d.spot]) { fishSave.spot = d.spot; }
        if (typeof d.coins === "number") { fishSave.coins = d.coins; }
        if (d.inv && d.inv instanceof Array) { fishSave.inv = d.inv; }
        if (d.listings && d.listings instanceof Array) { fishSave.listings = d.listings; }
        if (typeof d.nextId === "number" && d.nextId > 0) { fishSave.nextId = d.nextId; }
        if (d.log && d.log instanceof Array) { fishSave.log = d.log; }
        if (d.upg && typeof d.upg === "object") {
          fishSave.upg = d.upg;
        } else {
          /* old save: upgrades were free at catch counts — keep what
             the player had already earned. */
          if (fishSave.total >= 10) { fishSave.upg.line = true; }
          if (fishSave.total >= 25) { fishSave.upg.reel = true; }
          if (fishSave.total >= 50) { fishSave.upg.finder = true; }
        }
        if (typeof d.adLevel === "string") { fishSave.adLevel = d.adLevel; }
        if (typeof d.adUntil === "number") { fishSave.adUntil = d.adUntil; }
        if (d.order && typeof d.order === "object") { fishSave.order = d.order; }
        if (d.variants && typeof d.variants === "object") { fishSave.variants = d.variants; }
      }
    }
  } catch (e) { /* fresh save */ }
  fishMigrateSave(); /* countdown211: tag old fish, reset listing prices */
  /* locked spots from an old save: fall back to the pond. */
  if (!fishSpotUnlocked(fishSave.spot)) { fishSave.spot = "pond"; }
  /* an ad saved from a past session has expired by now. */
  if (fishSave.adUntil && fishSave.adUntil < Date.now()) { fishSave.adLevel = ""; fishSave.adUntil = 0; }
}
function fishSaveGame() {
  try { lsSet(FISH_SAVE_KEY, JSON.stringify(fishSave)); } catch (e) { /* storage full/blocked */ }
}
function fishSpotUnlocked(key) { return fishSave.total >= SPOT_UNLOCK[key]; }
function fishHasUpgrade(id) { return !!fishSave.upg[id]; }
var FISH_VARIANTS = { speckled: 1.5, shiny: 2, golden: 3 };
function fishVariantMult(f) { return (f && FISH_VARIANTS[f.variant]) || 1; }
function fishDisplayName(f) { return (f && f.variant ? f.variant + " " : "") + f.name; }
/* countdown211: the sell value is set per species in the catalog
   (5-450 coins). Size and variant no longer change it, and the market
   has no price +/- buttons. Unknown legacy fish keep a clamped value. */
function fishSellValue(f) {
  var e = fishCatalogEntry(f);
  if (e) { return e.price; }
  var v = (f && typeof f.price === "number" && f.price > 0) ? f.price
        : (f && typeof f.base === "number" && f.base > 0) ? f.base
        : FISH_VALUE[f && f.rarity] || 10;
  return Math.max(5, Math.min(450, Math.round(v)));
}
function fishBaseValue(f) { return fishSellValue(f); }
/* Tag one saved inventory/listing fish with its catalog species/spot and
   (for listings) reset any old player-set price to the set sell value.
   Id, name, size and variant are preserved; unknown names pass through. */
function fishMigrateFish(f, isListing) {
  if (!f || typeof f !== "object") { return f; }
  var e = fishCatalogEntry(f);
  if (e) { f.species = e.id; f.spot = e.spot; f.rarity = e.rarity; }
  if (isListing) { f.base = fishSellValue(f); f.price = f.base; }
  return f;
}
function fishMigrateSave() {
  var i;
  if (fishSave.inv instanceof Array) {
    for (i = 0; i < fishSave.inv.length; i++) { fishMigrateFish(fishSave.inv[i], false); }
  }
  if (fishSave.listings instanceof Array) {
    for (i = 0; i < fishSave.listings.length; i++) { fishMigrateFish(fishSave.listings[i], true); }
  }
  if (fishSave.order && FISH_RARITIES.indexOf(fishSave.order.rarity) < 0) { fishSave.order = null; }
}
function fishNewOrder() {
  var r = ["common", "uncommon", "rare", "epic"];
  var rarity = r[Math.floor(Math.random() * r.length)];
  var bonus = { common: 15, uncommon: 25, rare: 45, epic: 80 }[rarity]
            + Math.floor(Math.random() * 21);
  fishSave.order = { rarity: rarity, bonus: bonus };
}
function fishBar(pct) {
  var filled = Math.round(pct / 10);
  var s = "";
  for (var i = 0; i < 10; i++) { s += (i < filled) ? "\u2588" : "\u2591"; }
  return s;
}
function fishEl(id) { return document.getElementById(id); }
function fishShow() {
  fishEl("fish-total").textContent = fishSave.total;
  fishEl("fish-points").textContent = fishSave.points;
  fishEl("fish-coins").textContent = fishSave.coins;
  var spotBtns = { pond: "spot-pond", river: "spot-river", ocean: "spot-ocean" };
  for (var k in spotBtns) {
    var b = fishEl(spotBtns[k]);
    var unlocked = fishSpotUnlocked(k);
    if (!unlocked) {
      b.className = "mini locked";
      b.disabled = true;
      b.textContent = k + " (" + SPOT_UNLOCK[k] + " catches)";
    } else {
      b.disabled = false;
      b.textContent = k;
      b.className = (k === fishSave.spot) ? "mini sel" : "mini secondary";
    }
  }
  var note = "";
  if (!fishSpotUnlocked("river")) {
    note = "catch " + (SPOT_UNLOCK.river - fishSave.total) + " more fish to unlock the river.";
  } else if (!fishSpotUnlocked("ocean")) {
    note = "river open! catch " + (SPOT_UNLOCK.ocean - fishSave.total) + " more fish to unlock the ocean.";
  } else {
    note = "all spots open!";
  }
  fishEl("spot-note").textContent = note;
  /* countdown211: buttons only appear when needed for this state.
     Inline display too: the index CSS "#fishing-screen #fish-cast
     {display:block}" outranks .hidden, so class alone never hid them. */
  var fishBtnShow = function (id, show) {
    var b = fishEl(id);
    if (!b) { return; }
    b.className = show ? "" : "hidden";
    b.style.display = show ? "" : "none";
  };
  fishBtnShow("fish-cast", fishState === "idle");
  fishBtnShow("fish-reelin", fishState === "bite");
  fishBtnShow("fish-reel", fishState === "reeling");
  var giveUpBtn = fishEl("fish-giveup"); /* removed; hide if old index still has it */
  if (giveUpBtn) { giveUpBtn.className = "secondary hidden"; giveUpBtn.style.display = "none"; giveUpBtn.disabled = true; giveUpBtn.onclick = null; }
  if (fishState === "waiting" || fishState === "bite" || fishState === "reeling") {
    for (var sk in spotBtns) { var sb = fishEl(spotBtns[sk]); sb.className = "mini hidden"; sb.style.display = "none"; }
  } else {
    for (var sk2 in spotBtns) { fishEl(spotBtns[sk2]).style.display = ""; }
  }
  if (fishState === "reeling" && fishCurrent) {
    fishEl("water-tension").className = "";
    fishEl("water-dist").className = "";
    var fishZone = fishTension >= 85 ? " DANGER - ease off!" : fishTension >= 65 ? " ease off..." : fishTension <= 10 ? " too slack - reel!" : "";
    fishEl("water-tension").innerHTML = "tension: <span class=\"bar\">" + fishBar(fishTension) + "</span> " + Math.round(fishTension) + "%" + fishZone;
    fishEl("water-dist").innerHTML = "distance: <span class=\"bar\">" + fishBar(100 * fishDist / fishCurrent.dist) + "</span> " + fishDist + "m";
  } else {
    fishEl("water-tension").className = "hidden";
    fishEl("water-dist").className = "hidden";
  }
  fishRenderBoard();
}
function fishSetState(state, text) {
  fishState = state;
  fishEl("water-state").textContent = text;
  fishShow();
}
function fishRoll() {
  var spot = SPOTS[fishSave.spot];
  var r = Math.random() - (fishHasUpgrade("lure") ? 0.04 : 0);
  var rarity = "ancient";
  for (var ri = 0; ri < FISH_RARITY_ROLL.length; ri++) {
    if (r < FISH_RARITY_ROLL[ri][0]) { rarity = FISH_RARITY_ROLL[ri][1]; break; }
  }
  var list = spot[rarity];
  var f = list[Math.floor(Math.random() * list.length)];
  var size = f.min + Math.floor(Math.random() * (f.max - f.min + 1));
  var vr = Math.random() - (fishHasUpgrade("lure") ? 0.02 : 0);
  var variant = vr < 0.02 ? "golden" : vr < 0.07 ? "shiny" : vr < 0.15 ? "speckled" : "";
  var dist = spot.dist - ((fishSave.spot === "ocean" && fishHasUpgrade("boat")) ? 20 : 0);
  return { species: f.id, name: f.name, rarity: rarity, size: size, dist: dist, variant: variant, spot: fishSave.spot, price: f.price };
}
function fishHint() {
  if (!fishHasUpgrade("finder") || !fishCurrent) { return ""; }
  if (fishCurrent.rarity !== "common" && fishCurrent.rarity !== "uncommon") { return " (fish finder: something shiny...)"; }
  if (fishCurrent.size >= 60) { return " (fish finder: something BIG is down there...)"; }
  if (fishCurrent.size < 20) { return " (fish finder: something small...)"; }
  return " (fish finder: something is nibbling...)";
}
function fishCast() {
  if (fishState !== "idle") { return; }
  fishClearTimers();
  fishCurrent = fishRoll();
  var spot = SPOTS[fishSave.spot];
  var waitMs = (spot.biteMin + Math.random() * (spot.biteMax - spot.biteMin)) * 1000;
  fishSetState("waiting", "waiting for a bite..." + fishHint());
  fishEl("fish-msg").textContent = "";
  fishTimers.push(setTimeout(function () {
    if (fishState !== "waiting") { return; }
    fishSetState("bite", "!!! FISH ON !!! tap REEL IN!");
    fishTimers.push(setTimeout(function () {
      if (fishState !== "bite") { return; }
      fishClearTimers();
      fishEl("fish-msg").textContent = "too slow — the fish got away.";
      fishCooldown();
    }, spot.biteWindow));
  }, waitMs));
}
function fishReelIn() {
  if (fishState !== "bite") { return; }
  fishClearTimers();
  var spot = SPOTS[fishSave.spot];
  fishTension = 25;
  fishDist = fishCurrent.dist;
  fishSlackSince = 0;
  fishLastReel = 0;
  fishSetState("reeling", "reel it in - pace your taps! too fast snaps, too slack shakes the hook.");
  fishTimers.push(setInterval(function () {
    if (fishState !== "reeling") { return; }
    fishTension = Math.max(0, fishTension - spot.decayPerSec * 0.1);
    if (fishTension <= 5) {
      if (!fishSlackSince) { fishSlackSince = Date.now(); }
      else if (Date.now() - fishSlackSince >= 2500) { fishEscape("slack"); return; }
    } else { fishSlackSince = 0; }
    fishShow();
  }, 100));
  (function scheduleFight() {
    if (fishState !== "reeling") { return; }
    fishTimers.push(setTimeout(function () {
      if (fishState !== "reeling") { return; }
      if (fishTension >= 85 && Math.random() < 0.3) { fishEscape("shake"); return; }
      var mult = FISH_FIGHT_MULT[fishCurrent.rarity] || 1;
      fishTension += (spot.fightMin + Math.random() * (spot.fightMax - spot.fightMin)) * mult * (fishHasUpgrade("gloves") ? 0.5 : 1) * ((fishSave.spot === "ocean" && fishHasUpgrade("boat")) ? 0.7 : 1);
      var pb = FISH_PULLBACK[fishCurrent.rarity] || [0, 1];
      fishDist = Math.min(fishCurrent.dist, fishDist + (pb[0] + Math.random() * (pb[1] - pb[0])) * ((fishSave.spot === "ocean" && fishHasUpgrade("boat")) ? 0.7 : 1));
      fishDist = Math.round(fishDist * 10) / 10;
      if (fishTension >= 100) { fishSnap(); return; }
      fishEl("water-state").textContent = "it pulled back! watch the tension...";
      fishShow();
      scheduleFight();
    }, 1100 + Math.random() * 700));
  })();
}
function fishReel() {
  if (fishState !== "reeling") { return; }
  var spot = SPOTS[fishSave.spot];
  var now = Date.now();
  var yank = fishLastReel && (now - fishLastReel < 700);
  fishLastReel = now;
  var pull = (fishHasUpgrade("reel") ? 12 : 8) + (fishHasUpgrade("arms") ? 4 : 0);
  if (yank || fishTension > 75) { pull = pull / 2; }
  fishDist -= pull;
  fishTension += (spot.tensionPerReel - (fishHasUpgrade("line") ? 4 : 0)) * (FISH_FIGHT_MULT[fishCurrent.rarity] || 1) + (yank ? 8 : 0);
  if (yank) { fishEl("water-state").textContent = "don't yank! pace your taps..."; }
  if (fishTension >= 100) { fishSnap(); return; }
  if (fishDist <= 0) { fishCaught(); return; }
  fishShow();
}
function fishSnap() { fishEscape("snap"); }
function fishEscape(reason) {
  fishClearTimers();
  var name = fishCurrent ? fishCurrent.name : "fish";
  fishEl("fish-msg").textContent = reason === "slack" ? "the line went slack and the " + name + " shook the hook! keep some tension on it."
    : reason === "shake" ? "the " + name + " shook free in the danger zone! ease off when tension is high."
    : "the line snapped! the " + name + " got away.";
  fishCurrent = null;
  fishSlackSince = 0;
  fishLastReel = 0;
  fishCooldown();
}
var fishBoardOn = false;
function fishSyncBoard() {
  try {
    var uid = myUid();
    if (!uid) { return; }
    var species = 0;
    for (var k in fishSave.coll) { if (fishSave.coll[k] && fishSave.coll[k].count > 0) { species += 1; } }
    db.ref("fishBoard/" + uid).set({ name: displayName(), total: fishSave.total, points: fishSave.points, species: species, at: Date.now() });
  } catch (e) {}
}
function fishRenderBoard() {
  var box = fishEl("fish-board");
  var meEl = fishEl("fish-board-me");
  if (meEl) { meEl.textContent = "you: " + fishSave.total + " fish \u00b7 " + fishSave.points + " pts"; }
  if (!box) { return; }
  if (fishBoardOn) { return; }
  fishBoardOn = true;
  try {
    db.ref("fishBoard").orderByChild("total").limitToLast(10).on("value", function (snap) {
      var rows = [];
      snap.forEach(function (c) { rows.push({ uid: c.key, v: c.val() }); });
      rows.reverse();
      var html = "";
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i].v || {};
        var me = (rows[i].uid === myUid()) ? " me" : "";
        html += "<div class=\"fish-board-row" + me + "\">" + (i + 1) + ". " + escapeHtml(r.name || "Reader") + " \u2014 " + (r.total || 0) + " fish \u00b7 " + (r.points || 0) + " pts \u00b7 " + (r.species || 0) + " species</div>";
      }
      box.innerHTML = html || "<p class=\"center\">no catches yet \u2014 be the first!</p>";
    }, function () { box.innerHTML = "<p class=\"center\">the board isn't live yet \u2014 check back soon!</p>"; });
  } catch (e) { box.innerHTML = "<p class=\"center\">the board isn't live yet \u2014 check back soon!</p>"; }
}
function fishCaught() {
  fishClearTimers();
  var f = fishCurrent;
  var prev = fishSave.coll[f.name] || { count: 0, biggest: 0 };
  var first = prev.count === 0;
  prev.count += 1;
  if (f.size > prev.biggest) { prev.biggest = f.size; }
  fishSave.coll[f.name] = prev;
  fishSave.total += 1;
  fishSave.inv.push({ id: fishSave.nextId++, species: f.species || "", name: f.name, rarity: f.rarity, size: f.size, variant: f.variant || "", spot: f.spot || fishSave.spot });
  if (f.variant) { fishSave.variants[f.variant] = (fishSave.variants[f.variant] || 0) + 1; }
  var pts = RARITY_POINTS[f.rarity] + (first ? 10 : 0) + (f.variant ? 15 : 0);
  fishSave.points += pts;
  fishSaveGame();
  fishSyncBoard();
  /* real XP, like Outbreak: +2 per catch, +10 for the first of a species. */
  try { grantXp(2, "fishcatch", 0); } catch (e) {}
  if (first) { try { grantXp(10, "fishfirst-" + f.name, 86400000); } catch (e) {} }
  var msg = "caught a " + fishDisplayName(f) + "! " + f.size + "cm (" + f.rarity + ") +" + pts + " points +2 XP" + (first ? " +10 XP (first of its kind!)" : "") + ". it is in your inventory — sells for " + fishSellValue(f) + " coins at the market!";
  if (first) { msg += " first one — new species!"; }
  if (f.name === "the old boot") { msg += " it is a boot. a boot."; }
  if (fishSave.total === SPOT_UNLOCK.river) { msg += " the river is open now!"; }
  if (fishSave.total === SPOT_UNLOCK.ocean) { msg += " the ocean is open now!"; }
  fishEl("fish-msg").textContent = msg;
  fishShow(); /* before clearing fishCurrent: fishShow's reeling branch reads fishCurrent.dist */
  fishCurrent = null;
  fishCooldown();
}
function fishCooldown() {
  var left = fishHasUpgrade("chair") ? 3 : FISH_COOLDOWN_S;
  fishSetState("cooldown", "bait is resting... (" + left + "s)");
  var cast = fishEl("fish-cast");
  cast.className = "hidden"; /* only appears again when it can be used */
  cast.style.display = "none";
  cast.disabled = true;
  cast.textContent = "cast line";
  fishTimers.push(setInterval(function () {
    left -= 1;
    if (left <= 0) {
      fishClearTimers();
      cast.disabled = false;
      fishSetState("idle", "cast your line!");
      return;
    }
    fishEl("water-state").textContent = "bait is resting... (" + left + "s)";
  }, 1000));
}
function fishReset() {
  fishClearTimers();
  fishCurrent = null;
  fishTension = 0;
  fishDist = 0;
  fishSlackSince = 0;
  fishLastReel = 0;
  fishState = "idle";
  var cast = fishEl("fish-cast");
  if (cast) { cast.disabled = false; cast.textContent = "cast line"; }
  var ws = fishEl("water-state");
  if (ws) { ws.textContent = "cast your line!"; }
  var msg = fishEl("fish-msg");
  if (msg) { msg.textContent = ""; }
}
function fishAllSpecies() {
  var seen = {};
  var out = [];
  var order = ["pond", "river", "ocean"];
  for (var i = 0; i < order.length; i++) {
    var spot = SPOTS[order[i]];
    var rarities = FISH_RARITIES;
    for (var j = 0; j < rarities.length; j++) {
      var list = spot[rarities[j]];
      for (var k = 0; k < list.length; k++) {
        var name = list[k].name;
        if (!seen[name]) { seen[name] = true; out.push({ id: list[k].id, name: name, rarity: rarities[j], spot: order[i], price: list[k].price }); }
      }
    }
  }
  return out;
}
function fishRenderCollection() {
  var box = fishEl("fish-coll");
  var all = fishAllSpecies();
  var caught = 0;
  var html = "<h2>collection</h2>";
  var lastSpot = "";
  for (var i = 0; i < all.length; i++) {
    var sp = all[i];
    if (sp.spot !== lastSpot) { lastSpot = sp.spot; html += "<h3>" + sp.spot + " (50)</h3>"; }
    var c = fishSave.coll[sp.name];
    if (c) {
      caught += 1;
      html += "<div class=\"coll-row\"><b>" + sp.name + "</b> " + sp.rarity + " &middot; sells for " + sp.price + " coins &middot; caught " + c.count + " &middot; biggest " + c.biggest + "cm</div>";
    } else {
      html += "<div class=\"coll-row\"><b>???</b> " + sp.rarity + " &middot; not caught yet</div>";
    }
  }
  /* any legacy collection name not in the catalog is still shown */
  var known = {};
  for (var j = 0; j < all.length; j++) { known[all[j].name] = true; }
  for (var k in fishSave.coll) {
    if (!known[k] && fishSave.coll[k]) {
      html += "<div class=\"coll-row\"><b>" + k + "</b> &middot; caught " + fishSave.coll[k].count + " &middot; biggest " + fishSave.coll[k].biggest + "cm</div>";
    }
  }
  html += "<p style=\"font-size:15px;\">variants: speckled " + (fishSave.variants.speckled||0) + " &middot; shiny " + (fishSave.variants.shiny||0) + " &middot; golden " + (fishSave.variants.golden||0) + " (bonus points!)</p>";
  html += "<p style=\"font-size:15px;\">" + caught + " of " + all.length + " species caught." + (caught === all.length ? " whole collection done \u2014 nice!" : "") + "</p>";
  box.innerHTML = html;
}

/* ---------- market ----------
   Inventory fish are listed at their fixed sell value (countdown211:
   set per species, no player-set price). While the market is open,
   customers arrive every few seconds: 1 per tick, plus extra from an
   active ad. Each customer picks a random listed fish and usually
   buys it at the set price. */
function fishAdExtra() {
  if (!fishSave.adLevel || !fishSave.adUntil || fishSave.adUntil < Date.now()) { return 0; }
  return ADS[fishSave.adLevel].extra;
}
function fishAdSecsLeft() {
  if (!fishSave.adLevel || !fishSave.adUntil) { return 0; }
  return Math.max(0, Math.ceil((fishSave.adUntil - Date.now()) / 1000));
}
function fishLog(msg) {
  fishSave.log.unshift(msg);
  if (fishSave.log.length > 8) { fishSave.log.length = 8; }
}
function fishListFish(id) {
  for (var i = 0; i < fishSave.inv.length; i++) {
    if (fishSave.inv[i].id === id) {
      var f = fishSave.inv.splice(i, 1)[0];
      var value = fishSellValue(f);
      fishSave.listings.push({ id: f.id, species: f.species || "", name: f.name, rarity: f.rarity, size: f.size, variant: f.variant || "", spot: f.spot || "", base: value, price: value });
      fishSaveGame();
      fishRenderMarket();
      return;
    }
  }
}
function fishDelist(id) {
  for (var i = 0; i < fishSave.listings.length; i++) {
    if (fishSave.listings[i].id === id) {
      var f = fishSave.listings.splice(i, 1)[0];
      fishSave.inv.push({ id: f.id, species: f.species || "", name: f.name, rarity: f.rarity, size: f.size, variant: f.variant || "", spot: f.spot || "" });
      fishSaveGame();
      fishRenderMarket();
      return;
    }
  }
}
function fishBuyAd(kind) {
  var ad = ADS[kind];
  if (!ad) { return; }
  if (fishSave.coins < ad.cost) { return; }
  fishSave.coins -= ad.cost;
  fishSave.adLevel = kind;
  fishSave.adUntil = Date.now() + AD_SECS * 1000;
  fishLog("bought a " + ad.name + " for " + ad.cost + " coins.");
  fishSaveGame();
  fishShow();
  fishRenderMarket();
}
function fishRenderMarket() {
  var box = fishEl("fish-mkt");
  var html = "<h2>market <img src=\"split/art-67eaee5057.png\" alt=\"fish\" style=\"width:32px;height:32px;vertical-align:-6px;\"></h2>";
  html += "<p>coins: <b>" + fishSave.coins + "</b> &middot; customers come every few seconds while the market is open. Every fish has a set sell value \u2014 rarer fish and ocean fish are worth more.</p>";
  var adLeft = fishAdSecsLeft();
  if (adLeft > 0) {
    html += "<p>" + ADS[fishSave.adLevel].name + " running \u2014 +" + ADS[fishSave.adLevel].extra + " customers per visit, " + adLeft + "s left.</p>";
  }
  if (!fishSave.order) { fishNewOrder(); }
  html += "<h2>customer order</h2><p>someone wants a <b>" + fishSave.order.rarity + "</b> fish \u2014 sell one and get a <b>+" + fishSave.order.bonus + " coin bonus</b>" + (fishHasUpgrade("cooler") ? " (doubled by your cooler!)" : "") + " on top of the price.</p>";
  html += "<h2>advertise</h2>";
  html += "<p style=\"text-align:center;\"><button id=\"fish-ad-small\" class=\"mini\" " + (fishSave.coins < ADS.small.cost ? "disabled" : "") + ">small ad \u2014 20 coins (+1 customer)</button> ";
  html += "<button id=\"fish-ad-big\" class=\"mini\" " + (fishSave.coins < ADS.big.cost ? "disabled" : "") + ">big ad \u2014 50 coins (+3 customers)</button></p>";
  html += "<p style=\"font-size:15px;text-align:center;\">ads last 60 seconds. Spend coins to bring more buyers!</p>";
  html += "<h2>your fish (" + fishSave.inv.length + ")</h2>";
  if (fishSave.inv.length > 1) { html += "<p><button id=\"fish-list-all\" class=\"mini\">list all for sale</button></p>"; }
  if (!fishSave.inv.length) {
    html += "<p style=\"font-size:15px;\">no fish in your inventory yet \u2014 go catch some!</p>";
  }
  for (var i = 0; i < fishSave.inv.length; i++) {
    var f = fishSave.inv[i];
    html += "<div class=\"mkt-row\"><h3>" + fishDisplayName(f) + " \u2014 " + f.size + "cm (" + f.rarity + ")</h3><p>sells for " + fishSellValue(f) + " coins</p><p><button class=\"mini\" data-list=\"" + f.id + "\">list for sale \u2014 " + fishSellValue(f) + " coins</button></p></div>";
  }
  html += "<h2>for sale (" + fishSave.listings.length + ")</h2>";
  if (!fishSave.listings.length) {
    html += "<p style=\"font-size:15px;\">nothing listed yet. List a fish above!</p>";
  }
  for (var j = 0; j < fishSave.listings.length; j++) {
    var l = fishSave.listings[j];
    html += "<div class=\"mkt-row\"><h3>" + fishDisplayName(l) + " \u2014 " + l.size + "cm (" + l.rarity + ")</h3>";
    html += "<p>sell value <span class=\"price\">" + fishSellValue(l) + " coins</span> (set price)</p>";
    html += "<p><button class=\"mini secondary\" data-delist=\"" + l.id + "\">take down</button></p></div>";
  }
  html += "<h2>sales log</h2><div id=\"fish-log\">";
  if (!fishSave.log.length) { html += "<p style=\"font-size:15px;\">no sales yet.</p>"; }
  for (var k = 0; k < fishSave.log.length; k++) { html += "<p>" + fishSave.log[k] + "</p>"; }
  html += "</div>";
  box.innerHTML = html;
  var la = fishEl("fish-list-all");
  if (la) { la.onclick = function () { while (fishSave.inv.length) { var ff = fishSave.inv.pop(); var vv = fishSellValue(ff); fishSave.listings.push({ id: ff.id, species: ff.species || "", name: ff.name, rarity: ff.rarity, size: ff.size, variant: ff.variant || "", spot: ff.spot || "", base: vv, price: vv }); } fishSaveGame(); fishRenderMarket(); }; }
  var adS = fishEl("fish-ad-small");
  if (adS) { adS.onclick = function () { fishBuyAd("small"); }; }
  var adB = fishEl("fish-ad-big");
  if (adB) { adB.onclick = function () { fishBuyAd("big"); }; }
  var btns = box.getElementsByTagName("button");
  for (var b = 0; b < btns.length; b++) {
    (function (btn) {
      var listId = btn.getAttribute("data-list");
      if (listId !== null) { btn.onclick = function () { fishListFish(parseInt(listId, 10)); }; return; }
      var delId = btn.getAttribute("data-delist");
      if (delId !== null) { btn.onclick = function () { fishDelist(parseInt(delId, 10)); }; return; }
    })(btns[b]);
  }
}
function fishMarketTick() {
  var box = fishEl("fish-mkt");
  if (!box || box.className === "hidden") { return; }
  if (fishSave.adUntil && fishSave.adUntil < Date.now()) {
    fishSave.adLevel = "";
    fishSave.adUntil = 0;
    fishLog("your ad ran out.");
    fishSaveGame();
  }
  var customers = 1 + fishAdExtra() + (fishHasUpgrade("stall") ? 1 : 0);
  var soldAny = false;
  for (var c = 0; c < customers; c++) {
    if (!fishSave.listings.length) { break; }
    var idx = Math.floor(Math.random() * fishSave.listings.length);
    var l = fishSave.listings[idx];
    l.base = fishSellValue(l); l.price = l.base; /* set price, even for old listings */
    var chance = Math.min(0.98, 0.90 + (fishHasUpgrade("sign") ? 0.10 : 0));
    if (Math.random() < chance) {
      fishSave.listings.splice(idx, 1);
      fishSave.coins += l.price;
      fishLog("sold a " + l.size + "cm " + fishDisplayName(l) + " for " + l.price + " coins!");
      if (fishSave.order && l.rarity === fishSave.order.rarity) { var bonus = fishSave.order.bonus * (fishHasUpgrade("cooler") ? 2 : 1); fishSave.coins += bonus; fishLog("order filled! +" + bonus + " bonus coins."); fishNewOrder(); }
      soldAny = true;
    }
  }
  if (soldAny) { fishSaveGame(); }
  fishShow();
  fishRenderMarket();
}
function fishStartMarket() {
  if (fishMarketTimer) { return; }
  fishMarketTimer = setInterval(fishMarketTick, MARKET_TICK_MS);
}
function fishStopMarket() {
  if (fishMarketTimer) { clearInterval(fishMarketTimer); fishMarketTimer = null; }
}

/* ---------- upgrades popup ----------
   Same shape as the profile/bio popup: centered card, dimmed backdrop,
   close button, backdrop click closes, Escape closes. */
function fishRenderUpgrades() {
  var box = fishEl("fish-upg-list");
  var html = "";
  for (var i = 0; i < UPGRADES.length; i++) {
    var u = UPGRADES[i];
    var owned = fishHasUpgrade(u.id);
    var afford = fishSave.coins >= u.price;
    html += "<div class=\"upg-row\"><h3>" + u.name + (owned ? " — owned!" : "") + "</h3><p>" + u.desc + "</p>";
    if (owned) {
      html += "<p>you have it.</p>";
    } else {
      html += "<p><button class=\"mini\" data-buy-upg=\"" + u.id + "\" " + (afford ? "" : "disabled") + ">buy — " + u.price + " coins</button>" + (afford ? "" : " (you have " + fishSave.coins + " coins)") + "</p>";
    }
    html += "</div>";
  }
  box.innerHTML = html;
  var btns = box.getElementsByTagName("button");
  for (var b = 0; b < btns.length; b++) {
    (function (btn) {
      var id = btn.getAttribute("data-buy-upg");
      if (id !== null) { btn.onclick = function () { fishBuyUpgrade(id); }; }
    })(btns[b]);
  }
}
function fishBuyUpgrade(id) {
  for (var i = 0; i < UPGRADES.length; i++) {
    if (UPGRADES[i].id === id) {
      var u = UPGRADES[i];
      if (fishHasUpgrade(id) || fishSave.coins < u.price) { return; }
      fishSave.coins -= u.price;
      fishSave.upg[id] = true;
      fishSaveGame();
      fishShow();
      fishRenderUpgrades();
      return;
    }
  }
}
function fishOpenUpgrades() {
  fishRenderUpgrades();
  fishEl("fish-upg-pop").className = "";
}
function fishCloseUpgrades() {
  var pop = fishEl("fish-upg-pop");
  if (pop) { pop.className = "hidden"; }
}
fishEl("fish-upg-close").onclick = fishCloseUpgrades;
fishEl("fish-upg-backdrop").onclick = fishCloseUpgrades;
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") { fishCloseUpgrades(); }
});

fishEl("fish-cast").onclick = fishCast;
fishEl("fish-reelin").onclick = fishReelIn;
fishEl("fish-reel").onclick = fishReel;
function fishPickSpot(key) {
  if (!fishSpotUnlocked(key)) {
    var need = SPOT_UNLOCK[key] - fishSave.total;
    fishEl("fish-msg").textContent = "the " + key + " is locked — catch " + need + " more fish to unlock it.";
    return;
  }
  if (fishState === "idle" || fishState === "cooldown") { fishSave.spot = key; fishSaveGame(); fishShow(); }
}
fishEl("spot-pond").onclick = function () { fishPickSpot("pond"); };
fishEl("spot-river").onclick = function () { fishPickSpot("river"); };
fishEl("spot-ocean").onclick = function () { fishPickSpot("ocean"); };
fishEl("fish-coll-btn").onclick = function () {
  var box = fishEl("fish-coll");
  if (box.className === "hidden") { fishRenderCollection(); box.className = ""; fishEl("fish-mkt").className = "hidden"; fishStopMarket(); }
  else { box.className = "hidden"; }
};
fishEl("fish-mkt-btn").onclick = function () {
  var box = fishEl("fish-mkt");
  if (box.className === "hidden") { fishRenderMarket(); box.className = ""; fishEl("fish-coll").className = "hidden"; fishStartMarket(); }
  else { box.className = "hidden"; fishStopMarket(); }
};
fishEl("fish-upg-btn").onclick = fishOpenUpgrades;

function enterFishing() {
  fishLoad();
  fishReset();
  fishStopMarket();
  fishCloseUpgrades();
  fishEl("fish-coll").className = "hidden";
  fishEl("fish-mkt").className = "hidden";
  fishShow();
  showScreen("fishing-screen");
}
fishEl("fish-back-btn").onclick = function () { fishStopMarket(); fishCloseUpgrades(); enterGames(); };

  /* ---------- game title screens ---------- */
  var GAME_INFO = {
    ttt: { title: "tic tac toe", desc: "Get three in a row before your opponent! Play against the bot or challenge someone online.",
      settings: [{ id: "mode", label: "mode", opts: ["vs bot", "online"] }, { id: "diff", label: "bot difficulty", opts: ["easy", "hard"] }] },
    c4: { title: "connect four", desc: "Drop discs and connect four in a row! Play against the bot or challenge someone online.",
      settings: [{ id: "mode", label: "mode", opts: ["vs bot", "online"] }, { id: "diff", label: "bot difficulty", opts: ["easy", "hard"] }] },
    chess: { title: "chess", desc: "The classic game of strategy. Play against the bot or challenge someone online.",
      settings: [{ id: "mode", label: "mode", opts: ["vs bot", "online"] }, { id: "diff", label: "bot difficulty", opts: ["easy", "hard"] }] },
    pic: { title: "pictionary", desc: "Up to 8 players! One person draws, everyone else guesses - first correct guess scores. The drawer rotates every round.",
      settings: [] },
    life: { title: "life sim", desc: "Live a whole life! Go to school, get a job, find love, have kids, and see how it all turns out.",
      settings: [] },
    trail: { title: "oregon trail", desc: "Lead a wagon party 2,000 miles from Independence to Oregon City in 1848. Buy supplies, pick your pace, ford rivers, hunt for food, and try not to die of dysentery.",
      settings: [] },
    gol: { title: "Zaya's game of life", desc: "Watch cells live and die by simple rules. Draw patterns and see what happens!",
      settings: [{ id: "speed", label: "speed", opts: ["slow", "fast"] }] },
    sol: { title: "solitaire", desc: "Classic Klondike solitaire. Stack cards and clear all four suits to win!",
      settings: [{ id: "draw", label: "draw", opts: ["1", "3"] }] },
    critter: { title: "critter catch", desc: "Catch wild critters, battle them, and build your collection! 12 original critters to find.",
      settings: [] },
    alc: { title: "alchemy", desc: "Mix elements to discover new ones! Start with 4 basics and find all 900+!",
      settings: [] },
    gamble: { title: "play your luck", desc: "Bet your XP on coin flips, dice rolls, and slots! Wins pay small XP bonuses, losses take your whole bet. Bets cap at 25 XP with a 15-second pause between rounds. The biggest losers board tracks who lost the most.",
      settings: [] },
    snake: { title: "snake", desc: "Classic snake! Eat food, grow long, don't hit yourself. Walls wrap around!",
      settings: [],
      help: "eat the red food to grow! walls wrap around so only hitting yourself kills you. 1 xp per food!" },
    cookie: { title: "cookie clicker", desc: "Click the cookie! Most clicks wins a spot on the leaderboard.",
      settings: [] },
    starfall: { title: "starfall", desc: "A tiny RPG! Explore three areas, dodge enemy attacks, and choose: fight or spare?",
      settings: [] },
    "2048": { title: "2048", desc: "slide and merge tiles to reach 2048! tap the arrows to move.", settings: [] },
    wyr: { title: "would you rather", desc: "Pick one, then see what everyone else picked! 200 questions, and founders can add their own.", settings: [] },
    outbreak: { title: "outbreak", desc: "You are a virus! Infect the whole world before the cure is finished. Pick a virus type, name it, pick a starting region, then tap next day to spread and spend DNA on upgrades.", settings: [] },
    fishing: { title: "fishing", desc: "Cast a line, wait for a bite, reel it in without snapping the line. Sell your catch at the market to earn coins, spend coins on ads and rod upgrades. New spots unlock as you catch more fish.", settings: [] },
  };
  var gtGame = null, gtSettings = {};
  function showGameTitle(g) {
    var info = GAME_INFO[g];
    if (!info) { return; }
    gtGame = g;
    gtSettings = {};
    document.getElementById("gt-title").textContent = info.title;
    document.getElementById("gt-desc").textContent = info.desc;
    var box = document.getElementById("gt-settings");
    box.innerHTML = "";
    info.settings.forEach(function (s) {
      gtSettings[s.id] = s.opts[0];
      var row = document.createElement("div");
      row.className = "setting-row";
      var lab = document.createElement("p");
      lab.textContent = s.label + ":";
      row.appendChild(lab);
      s.opts.forEach(function (o) {
        (function (opt) {
          var b = document.createElement("button");
          b.textContent = opt;
          if (opt === s.opts[0]) { b.className = "sel"; }
          b.onclick = function () {
            gtSettings[s.id] = opt;
            var btns = row.getElementsByTagName("button");
            for (var i = 0; i < btns.length; i++) { btns[i].className = ""; }
            b.className = "sel";
          };
          row.appendChild(b);
        })(o);
      });
      box.appendChild(row);
    });
    showScreen("gametitle-screen");
  }

  /* ---------- would you rather (2026-12-06) ----------
     200 built-in questions. Votes are site-wide: wyrVotes/<qid>/<uid> is
     "a" or "b" (one vote per user per question, changeable). After voting,
     both options show % bars + total votes + how you compared. A question
     you already voted on shows results at once. Founders can add custom
     questions (wyrCustom) and delete a custom question they are viewing.
     Deleting a custom question leaves its orphan votes behind (they are
     never read again) because the vote rules are per-uid owner-only. */
  var WYR_QS = [["fly", "be invisible"], ["read minds", "see the future"], ["time travel to the past", "time travel to the future"], ["be super strong", "be super fast"], ["talk to animals", "speak every language"], ["teleport anywhere", "run at light speed"], ["walk through walls", "turn into mist"], ["control fire", "control water"], ["stop time", "rewind time"], ["have super hearing", "have x-ray vision"], ["breathe underwater", "survive in space"], ["heal anyone with a touch", "never get sick yourself"], ["shape-shift into any animal", "turn into any person"], ["control the weather", "control plants"], ["be the smartest person alive", "be the strongest person alive"], ["only eat pizza forever", "only eat tacos forever"], ["never eat chocolate again", "never eat chips again"], ["eat the same meal every day", "never eat your favorite food again"], ["have free ice cream forever", "have free pizza forever"], ["cook like a chef", "bake like a pro"], ["eat a whole lemon", "eat a raw onion"], ["drink only water forever", "drink only soda forever"], ["give up breakfast", "give up dinner"], ["eat with chopsticks forever", "eat with your hands forever"], ["have a personal chef", "have a restaurant named after you"], ["eat a spoonful of hot sauce", "eat a whole raw chili"], ["only eat food that is blue", "only eat food that is spicy"], ["never taste sweet again", "never taste salty again"], ["have unlimited snacks", "have unlimited drinks"], ["eat a giant burger in one bite", "drink a gallon of milk in one go"], ["only eat cold food", "only eat super hot food"], ["have ketchup on everything", "have mustard on everything"], ["eat cereal with water", "eat cereal with orange juice"], ["give up candy", "give up fast food"], ["be able to eat anything without getting full", "never need to eat at all"], ["have a third eye", "have a tail"], ["sneeze glitter", "burp bubbles"], ["sweat maple syrup", "cry hot sauce"], ["always smell like cheese", "always smell like fish"], ["have a voice like a robot", "have a voice like a baby"], ["hiccup every 5 minutes", "sneeze every 5 minutes"], ["have hair that changes color daily", "have hair that grows 1 inch a day"], ["talk in rhymes forever", "sing everything you say"], ["have a permanent bad hair day", "have a permanent stain on your shirt"], ["always have wet socks", "always have sand in your shoes"], ["laugh every time someone says your name", "cry every time someone says hello"], ["have a clown nose forever", "have elf ears forever"], ["own a pet dragon", "own a pet unicorn"], ["be able to fly like a bird", "swim like a dolphin"], ["have a pet tiger", "have a pet penguin"], ["turn into a cat", "turn into a dog"], ["talk to dogs", "talk to cats"], ["live with 100 cats", "live with 100 dogs"], ["be chased by a goose every day", "be followed by a duck every day"], ["have a pet snake", "have a pet spider"], ["ride a horse to school", "ride an elephant to school"], ["be a lion for a day", "be an eagle for a day"], ["have wings", "have gills"], ["have a monkey as a best friend", "have a parrot as a best friend"], ["never do homework again", "never take a test again"], ["have a 4-day weekend every week", "have summer break all year but school on weekends"], ["be the best student", "be the most popular student"], ["have every teacher love you", "have every student love you"], ["skip a grade", "stay with your friends"], ["never have to wake up early", "never have to stay up late"], ["do all your homework in 5 minutes", "never have homework but school is 2 hours longer"], ["be able to ace every test", "be able to play any sport perfectly"], ["have a locker that never runs out of snacks", "have a backpack that carries everything"], ["sit next to your best friend in every class", "sit next to your crush in every class"], ["have school start at noon", "have school end at noon"], ["get $100 every school day", "get no school ever again but no money"], ["be famous", "be rich"], ["win the lottery", "find a treasure chest"], ["have $1 million now", "have $10,000 every month forever"], ["be a famous singer", "be a famous actor"], ["have a million followers", "have a million dollars"], ["be the richest person alive", "be the most loved person alive"], ["find $100 on the ground every day", "find a $20 bill in every pocket"], ["get paid to sleep", "get paid to eat"], ["own a private island", "own a private jet"], ["be famous for something good", "be rich but nobody knows you"], ["live in a treehouse", "live in a castle"], ["live at the beach", "live in the mountains"], ["travel the whole world", "live in your dream house"], ["visit space", "visit the bottom of the ocean"], ["live in New York", "live in Hawaii"], ["be able to teleport to school", "be able to teleport anywhere once a day"], ["live in the past", "live in the future"], ["have a house made of candy", "have a house made of Lego"], ["live on a boat", "live in an RV"], ["vacation in the snow", "vacation in the desert"], ["never use a phone again", "never use the internet again"], ["have the fastest wifi ever", "have unlimited data forever"], ["be able to hack anything", "be able to fix anything"], ["have a robot butler", "have a self-driving car"], ["play video games all day", "watch movies all day"], ["have every game ever made", "have every movie ever made"], ["be a famous YouTuber", "be a famous streamer"], ["have a phone that never dies", "have a phone that never breaks"], ["never sleep again", "never eat again"], ["always be warm", "always be cold"], ["have perfect eyesight", "have perfect hearing"], ["never feel pain", "never feel tired"], ["be 10 feet tall", "be 2 feet tall"], ["run as fast as a cheetah", "jump as high as a kangaroo"], ["always have clean hands", "always have fresh breath"], ["never need to blink", "never need to sneeze"], ["have eyes in the back of your head", "have a third arm"], ["taste everything as chocolate", "taste everything as pizza"], ["live forever but never age", "live 200 years then die happy"], ["relive one day forever", "skip to your 30th birthday now"], ["know the date you will die", "know how you will die"], ["go back to age 5 with what you know now", "jump to age 25 right now"], ["have a time machine that only goes back 1 day", "have a time machine that only goes forward 1 day"], ["stop time for 1 hour a day", "rewind 10 seconds whenever you want"], ["always be 10 minutes early", "always be 10 minutes late"], ["have a pause button for life", "have a skip button for boring parts"], ["fight one horse-sized duck", "fight 100 duck-sized horses"], ["wear a chicken suit every day", "wear a dinosaur suit every day"], ["only whisper", "only shout"], ["have a personal theme song play everywhere you go", "have a laugh track follow you"], ["be able to talk to plants", "be able to talk to furniture"], ["have your thoughts show above your head", "have your dreams play on TV"], ["always know when someone is lying", "always know when someone likes you"], ["have a magic carpet", "have a flying broomstick"], ["be a wizard", "be a superhero"], ["find a genie with 3 wishes", "find a wallet with $10,000"], ["have a lightsaber", "have a wand"], ["be able to become a ghost", "be able to become a shadow"], ["have a twin", "be an only child"], ["be able to speak to ghosts", "be able to speak to aliens"], ["always have a song stuck in your head", "always have a movie playing in your head"], ["spend a night in a haunted house", "spend a night in a dark forest"], ["meet a ghost", "meet an alien"], ["be chased by a zombie", "be chased by a vampire"], ["watch a scary movie alone", "walk alone at midnight"], ["have nightmares every night", "never dream at all"], ["be stuck in an elevator", "be stuck in a cave"], ["fight a zombie", "fight a werewolf"], ["live in a haunted house", "live next to a graveyard"], ["win a gold medal", "win a video game tournament"], ["be the best at soccer", "be the best at basketball"], ["play in the World Cup", "play in the NBA finals"], ["have unlimited Robux", "have unlimited V-Bucks"], ["beat any video game instantly", "never lose at any board game"], ["be a pro gamer", "be a pro athlete"], ["play only Minecraft forever", "play only Fortnite forever"], ["win every race you run", "win every game you play"], ["listen to only one song forever", "listen to only one artist forever"], ["be able to play any instrument", "be able to sing perfectly"], ["have your favorite show never end", "have your favorite movie get a sequel"], ["be in a famous band", "be a solo superstar"], ["dance like a pro", "draw like a pro"], ["watch only cartoons", "watch only movies"], ["have a theme song", "have a catchphrase"], ["meet your favorite celebrity", "meet your favorite YouTuber"], ["always tell the truth", "always lie"], ["know what everyone thinks of you", "never know what anyone thinks of you"], ["have a rewind button for conversations", "have a mute button for people"], ["swap lives with your best friend for a day", "swap lives with a celebrity for a day"], ["be stuck on an island alone", "be stuck in a city with no money"], ["have no internet for a year", "have no friends for a year"], ["give up your phone for a month", "give up dessert for a year"], ["be able to read books instantly", "be able to learn any skill instantly"], ["have a photographic memory", "have a perfect sense of direction"], ["never get bored", "never get embarrassed"], ["always know the right thing to say", "always know the right thing to do"], ["be the funniest person alive", "be the kindest person alive"], ["have unlimited energy", "have unlimited patience"], ["be able to stop aging at 18", "be able to choose your age"], ["have a superpower but nobody believes you", "have no powers but everyone thinks you do"], ["eat ice cream with a fork", "eat soup with a fork"], ["wear the same outfit every day", "change outfits 5 times a day"], ["have a pet that talks", "have a car that talks"], ["be able to shrink to the size of an ant", "be able to grow to the size of a house"], ["have fingers that light up", "have hair that glows in the dark"], ["always have to hop everywhere", "always have to skip everywhere"], ["talk to animals but they insult you", "talk to plants but they never shut up"], ["have a nose that grows when you lie", "have ears that wiggle when you are nervous"], ["be able to taste colors", "be able to hear smells"], ["have a built-in GPS in your head", "have a built-in calculator in your head"], ["never wait in line again", "never get stuck in traffic again"], ["have a snow day every Friday", "have a half day every day"], ["be able to make anyone laugh", "be able to make anyone calm down"], ["have a library of every book", "have a theater of every movie"], ["live without music", "live without movies"], ["be able to cook anything perfectly", "be able to build anything perfectly"], ["have a million dollars but you can only spend it on food", "have $10,000 but you can spend it on anything"], ["be the best dancer", "be the best comedian"], ["know every language", "play every sport"], ["have a time machine", "have a money machine"], ["be able to teleport but only to places you have been", "be able to fly but only 10 feet high"], ["have a friend who is a robot", "have a friend who is a ghost"], ["always have good luck", "always have good weather"], ["be able to control dreams", "be able to remember every dream"], ["have a personal chef who only makes desserts", "have a personal driver who only drives to fun places"], ["win a lifetime supply of candy", "win a lifetime supply of video games"], ["be able to talk to your future self", "be able to talk to your past self"], ["have a house with a secret room", "have a house with a slide instead of stairs"], ["never have to clean your room", "never have to do the dishes"]];
  var wyrDeck = [], wyrIdx = 0, wyrCustom = {}, wyrCurrent = null;
  var wyrCounted = {}; /* leaderboards79: qids already counted this session */
  function wyrShuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function wyrBuildDeck() {
    var deck = [];
    for (var i = 0; i < WYR_QS.length; i++) {
      deck.push({ id: "q" + i, a: WYR_QS[i][0], b: WYR_QS[i][1] });
    }
    Object.keys(wyrCustom).forEach(function (k) {
      var c = wyrCustom[k];
      if (c && c.a && c.b) { deck.push({ id: k, a: c.a, b: c.b, custom: true }); }
    });
    wyrDeck = wyrShuffle(deck);
    wyrIdx = 0;
  }
  function enterWyr() {
    showScreen("wyr-screen");
    var f = document.getElementById("wyr-add-box");
    if (f) { f.className = isFounderUid(myUid()) ? "" : "hidden"; }
    document.getElementById("wyr-add-msg").textContent = "";
    try {
      db.ref("wyrCustom").once("value", function (snap) {
        wyrCustom = snap.val() || {};
        wyrBuildDeck();
        wyrShow();
      }, function () {
        wyrBuildDeck();
        wyrShow();
      });
    } catch (e) {
      wyrBuildDeck();
      wyrShow();
    }
  }
  function wyrShow() {
    if (!wyrDeck.length) { wyrBuildDeck(); }
    if (wyrIdx >= wyrDeck.length) { wyrBuildDeck(); }
    var q = wyrDeck[wyrIdx];
    wyrCurrent = q;
    document.getElementById("wyr-q-num").textContent = "question " + (wyrIdx + 1) + " of " + wyrDeck.length;
    document.getElementById("wyr-opt-a").textContent = q.a;
    document.getElementById("wyr-opt-b").textContent = q.b;
    document.getElementById("wyr-results").className = "hidden";
    document.getElementById("wyr-msg").textContent = "";
    var del = document.getElementById("wyr-del-btn");
    if (del) { del.className = (q.custom && isFounderUid(myUid())) ? "mini secondary" : "mini secondary hidden"; }
    var u = myUid();
    if (!u) { return; }
    try {
      db.ref("wyrVotes/" + q.id + "/" + u).once("value", function (snap) {
        var v = snap.val();
        if ((v === "a" || v === "b") && wyrCurrent && wyrCurrent.id === q.id) { wyrCounted[q.id] = true; wyrShowResults(v); }
      });
    } catch (e) {}
  }
  function wyrVote(which) {
    var u = myUid();
    var q = wyrCurrent;
    var msg = document.getElementById("wyr-msg");
    if (!u) { msg.textContent = "sign in to vote!"; return; }
    if (!q) { return; }
    msg.textContent = "";
    try {
      db.ref("wyrVotes/" + q.id + "/" + u).set(which).then(function () {
        if (!wyrCounted[q.id]) { wyrCounted[q.id] = true; try { recordBoardCount("wyr"); } catch (eLB) {} } /* leaderboards79 */
        if (wyrCurrent && wyrCurrent.id === q.id) { wyrShowResults(which); }
      }).catch(function () {
        msg.textContent = "couldn't save your vote just now. try again.";
      });
    } catch (e) {
      msg.textContent = "couldn't save your vote just now. try again.";
    }
  }
  function wyrShowResults(myPick) {
    var q = wyrCurrent;
    if (!q) { return; }
    try {
      db.ref("wyrVotes/" + q.id).once("value", function (snap) {
        var v = snap.val() || {};
        var a = 0, b = 0;
        Object.keys(v).forEach(function (k) { if (v[k] === "a") { a++; } else if (v[k] === "b") { b++; } });
        var total = a + b;
        var pa = total ? Math.round(a / total * 100) : 0;
        var pb = total ? 100 - pa : 0;
        document.getElementById("wyr-res-a").textContent = q.a + " — " + pa + "%" + (myPick === "a" ? "  (you picked this)" : "");
        document.getElementById("wyr-res-b").textContent = q.b + " — " + pb + "%" + (myPick === "b" ? "  (you picked this)" : "");
        document.getElementById("wyr-fill-a").style.width = pa + "%";
        document.getElementById("wyr-fill-b").style.width = pb + "%";
        var mine = myPick === "a" ? pa : pb;
        var cmp = "you picked " + (myPick === "a" ? q.a : q.b) + " — " + mine + "% of players agreed with you";
        if (total > 1 && mine < 50) { cmp += " (you are in the minority!)"; }
        if (total > 1 && mine > 50) { cmp += " (you are with the majority!)"; }
        document.getElementById("wyr-compare").textContent = cmp;
        document.getElementById("wyr-total").textContent = total + (total === 1 ? " vote total" : " votes total");
        document.getElementById("wyr-results").className = "";
      });
    } catch (e) {}
  }
  document.getElementById("wyr-opt-a").onclick = function () { wyrVote("a"); };
  document.getElementById("wyr-opt-b").onclick = function () { wyrVote("b"); };
  document.getElementById("wyr-next-btn").onclick = function () { wyrIdx++; wyrShow(); };
  document.getElementById("wyr-skip-btn").onclick = function () { wyrIdx++; wyrShow(); };
  document.getElementById("wyr-back-btn").onclick = function () { enterGames(); };
  document.getElementById("wyr-del-btn").onclick = function () {
    var q = wyrCurrent;
    if (!q || !q.custom) { return; }
    askConfirm("Delete this question?", function () {
      try { db.ref("wyrCustom/" + q.id).remove(); } catch (e) {}
      try { delete wyrCustom[q.id]; } catch (e2) {}
      wyrDeck.splice(wyrIdx, 1);
      wyrShow();
    });
  };
  document.getElementById("wyr-add-btn").onclick = function () {
    var a = (document.getElementById("wyr-add-a").value || "").trim();
    var b = (document.getElementById("wyr-add-b").value || "").trim();
    var msg = document.getElementById("wyr-add-msg");
    if (!a || !b) { msg.textContent = "type both options first."; return; }
    if (a.length > 120 || b.length > 120) { msg.textContent = "keep each option under 120 characters."; return; }
    msg.textContent = "adding...";
    try {
      db.ref("wyrCustom").push({ a: a, b: b, by: myUid(), at: Date.now() }).then(function (ref) {
        try { wyrCustom[ref.key] = { a: a, b: b, by: myUid(), at: Date.now() }; } catch (e) {}
        wyrDeck.push({ id: ref.key, a: a, b: b, custom: true });
        document.getElementById("wyr-add-a").value = "";
        document.getElementById("wyr-add-b").value = "";
        msg.textContent = "added! it will show up in the mix.";
      }).catch(function () {
        msg.textContent = "couldn't add it just now. try again.";
      });
    } catch (e) {
      msg.textContent = "couldn't add it just now. try again.";
    }
  };

  function gtStart() {
    var g = gtGame;
    if (!g) { return; }
    if (g === "ttt" || g === "c4" || g === "chess" || g === "pic") {
      // use existing game menu flow but with settings
      if (gtSettings.mode === "online") { openGameMenu(g); document.getElementById("gm-host-btn").onclick(); }
      else { openGameMenu(g); document.getElementById("gm-bot-btn").onclick(); }
    }
    else if (g === "life") { enterLife(); }
    else if (g === "trail") { enterTrail(); }
    else if (g === "gol") { enterGol(); }
    else if (g === "sol") { enterSol(); }
    else if (g === "critter") { enterCritter(); }
    else if (g === "alc") { enterAlc(); }
    else if (g === "gamble") { enterGamble(); }
    else if (g === "cookie") { enterCookie(); }
    else if (g === "starfall") { enterStarfall(); }
    else if (g === "snake") { enterSnake(); }
    else if (g === "2048") { enterGame2048(); }
    else if (g === "outbreak") { enterOutbreak(); }
    else if (g === "fishing") { enterFishing(); }
    else if (g === "wyr") { enterWyr(); }
  }

  function openGameMenu(g) {
    gmGame = g;
    document.getElementById("gm-title").textContent = g === "ttt" ? "tic tac toe" : g === "c4" ? "connect four" : g === "chess" ? "chess" : "pictionary";
    document.getElementById("gm-bot-btn").className = (g === "pic") ? "hidden" : "";
    document.getElementById("gm-puzzle-btn").className = (g === "chess") ? "secondary" : "secondary hidden";
    showScreen("gamemenu-screen");
  }
  document.getElementById("g-tile-ttt").onclick = function () { showGameTitle("ttt"); };
  document.getElementById("g-tile-c4").onclick = function () { showGameTitle("c4"); };
  document.getElementById("g-tile-chess").onclick = function () { showGameTitle("chess"); };
  document.getElementById("g-tile-pic").onclick = function () { showGameTitle("pic"); };
  document.getElementById("g-tile-life").onclick = function () { showGameTitle("life"); };
  document.getElementById("g-tile-trail").onclick = function () { showGameTitle("trail"); };
  document.getElementById("g-tile-gol").onclick = function () { showGameTitle("gol"); };
  document.getElementById("g-tile-sol").onclick = function () { showGameTitle("sol"); };
  document.getElementById("g-tile-critter").onclick = function () { showGameTitle("critter"); };
  document.getElementById("g-tile-alc").onclick = function () { showGameTitle("alc"); };
  document.getElementById("g-tile-gamble").onclick = function () { showGameTitle("gamble"); };
  document.getElementById("g-tile-cookie").onclick = function () { showGameTitle("cookie"); };
  document.getElementById("gt-start-btn").onclick = function () { gtStart(); };
  document.getElementById("gt-back-btn").onclick = function () { enterGames(); };
  document.getElementById("alc-mix-btn").onclick = function () { alcMix(); };
  document.getElementById("alc-recipes-btn").onclick = function () {
    alcRecipeBookOpen = !alcRecipeBookOpen;
    var box = document.getElementById("alc-recipes");
    if (alcRecipeBookOpen) { alcRenderRecipes(); box.className = ""; document.getElementById("alc-recipes-btn").textContent = "hide recipes"; }
    else { box.className = "hidden"; document.getElementById("alc-recipes-btn").textContent = "recipe book"; }
  };
  document.getElementById("alc-clear-btn").onclick = function () { alcSel = []; document.getElementById("alc-msg").textContent = ""; document.getElementById("alc-box-result").textContent = "?"; alcRender(); };
  document.getElementById("alc-home-btn").onclick = function () { enterGames(); };

  /* ---------- cookie clicker ---------- */
  var cookieClicks = 0;
  var cookieCookies = 0;
  var cookieBest = 0; // most cookies ever held (2026-11-25, suggestion #74): this is what the leaderboard ranks, so spending cookies or opening the game on a fresh device can no longer wipe your progress
  var cookieBestLoaded = false; // server best known yet — the sync waits for it
  var cookieLoadedUid = null; // uid whose server save has been merged (2026-12-22 account save)
  var cookieLocalAt = 0; // when local progress last changed; newer state wins on merge
  var cookieUps = { f1: 0, f2: 0, f3: 0, f4: 0, f5: 0, f6: 0, baker: 0, bakery: 0, factory: 0, mine: 0, portal: 0, m1: 0, m2: 0, lucky: 0 };
  var cookieLastSync = 0;
  var cookieTickTimer = null;
  var cookieGoldenTimer = null;
  var cookieGoldenInner = null;
  var COOKIE_UPS = [
    { id: "f1", name: "stronger finger", desc: "+1 per click", once: true, base: 100 },
    { id: "f2", name: "power finger", desc: "+2 per click", once: true, base: 500 },
    { id: "f3", name: "turbo finger", desc: "+5 per click", once: true, base: 2000 },
    { id: "f4", name: "mega finger", desc: "+10 per click", once: true, base: 10000 },
    { id: "f5", name: "diamond finger", desc: "+25 per click", once: true, base: 50000 },
    { id: "f6", name: "plasma finger", desc: "+60 per click", once: true, base: 250000 },
    { id: "baker", name: "auto baker", desc: "+1 cookie/sec", base: 50 },
    { id: "bakery", name: "bakery", desc: "+5 cookies/sec", base: 400 },
    { id: "factory", name: "cookie factory", desc: "+25 cookies/sec", base: 3000 },
    { id: "mine", name: "cookie mine", desc: "+100 cookies/sec", base: 15000 },
    { id: "portal", name: "cookie portal", desc: "+500 cookies/sec", base: 100000 },
    { id: "lucky", name: "lucky charm", desc: "golden cookies appear twice as often and pay double", once: true, base: 5000 },
    { id: "m1", name: "butter recipe", desc: "ALL production x2 (clicks and per-sec)", once: true, base: 25000 },
    { id: "m2", name: "secret recipe", desc: "ALL production x2 again", once: true, base: 500000 }
  ];
  function cookieUpCost(u) {
    if (u.once) { return u.base; }
    return Math.round(u.base * Math.pow(1.7, cookieUps[u.id] || 0));
  }
  function cookieMult() {
    return (cookieUps.m1 ? 2 : 1) * (cookieUps.m2 ? 2 : 1);
  }
  function cookiePerClick() {
    var base = 1 + (cookieUps.f1 ? 1 : 0) + (cookieUps.f2 ? 2 : 0) + (cookieUps.f3 ? 5 : 0) + (cookieUps.f4 ? 10 : 0) + (cookieUps.f5 ? 25 : 0) + (cookieUps.f6 ? 60 : 0);
    return base * cookieMult();
  }
  function cookiePerSec() {
    var base = (cookieUps.baker || 0) * 1 + (cookieUps.bakery || 0) * 5 + (cookieUps.factory || 0) * 25 + (cookieUps.mine || 0) * 100 + (cookieUps.portal || 0) * 500;
    return base * cookieMult();
  }
  function cookieLoad() {
    try { cookieClicks = parseInt(lsGet("readium_cookie_clicks") || "0", 10) || 0; } catch (e) { cookieClicks = 0; }
    try { cookieCookies = parseInt(lsGet("readium_cookie_cookies") || "0", 10) || 0; } catch (e) { cookieCookies = 0; }
    try { cookieBest = parseInt(lsGet("readium_cookie_best") || "0", 10) || 0; } catch (e) { cookieBest = 0; }
    try { cookieLocalAt = parseInt(lsGet("readium_cookie_updated") || "0", 10) || 0; } catch (e) { cookieLocalAt = 0; }
    for (var k0 in cookieUps) { cookieUps[k0] = 0; }
    try {
      var u = JSON.parse(lsGet("readium_cookie_ups") || "{}");
      for (var k in cookieUps) { if (typeof u[k] === "number" && u[k] > 0) { cookieUps[k] = Math.floor(u[k]); } }
    } catch (e) {}
  }
  function cookieSave(touch) {
    if (touch !== false) { cookieLocalAt = Date.now(); }
    try {
      lsSet("readium_cookie_clicks", String(cookieClicks));
      lsSet("readium_cookie_cookies", String(cookieCookies));
      lsSet("readium_cookie_best", String(cookieBest));
      lsSet("readium_cookie_ups", JSON.stringify(cookieUps));
      lsSet("readium_cookie_updated", String(cookieLocalAt));
    } catch (e) {}
  }
  function cookieRender() {
    document.getElementById("cookie-count").textContent = cookieCookies + (cookieCookies === 1 ? " cookie" : " cookies");
    var rate = document.getElementById("cookie-rate");
    if (rate) { rate.textContent = cookiePerClick() + " per click | " + cookiePerSec() + "/sec"; }
    cookieRenderShop();
  }
  function cookieRenderShop() {
    var box = document.getElementById("cookie-shop");
    if (!box) { return; }
    box.innerHTML = "";
    COOKIE_UPS.forEach(function (u) {
      var owned = cookieUps[u.id] || 0;
      if (u.once && owned) { return; }
      var cost = cookieUpCost(u);
      var row = document.createElement("div");
      row.style.cssText = "margin:6px 0;";
      var b = document.createElement("button");
      b.className = "mini secondary";
      b.style.width = "100%";
      b.style.textAlign = "left";
      b.textContent = u.name + " (" + u.desc + ") — " + cost + " cookies" + (owned ? " x" + owned : "");
      if (cookieCookies < cost) { b.disabled = true; }
      else {
        (function (up, c) {
          b.onclick = function () {
            if (cookieCookies < c) { return; }
            cookieCookies -= c;
            cookieUps[up.id] = (cookieUps[up.id] || 0) + 1;
            cookieSave();
            cookieRender();
            cookieSync(true);
            flashNotice("bought " + up.name + "!");
          };
        })(u, cost);
      }
      row.appendChild(b);
      box.appendChild(row);
    });
  }
  function cookieSync(force) {
    var uid = myUid();
    if (!uid) { return; }
    if (cookieLoadedUid !== uid) { return; } // don't sync until THIS account's server save is merged — a fresh 0 must never overwrite saved progress
    var now = Date.now();
    if (!force && now - cookieLastSync < 5000) { return; }
    cookieLastSync = now;
    try { db.ref("cookieScores/" + uid).set({ name: displayName(), clicks: cookieClicks, cookies: cookieCookies, best: cookieBest, ups: cookieUps, at: cookieLocalAt || now }); } catch (e) {}
  }
  function cookieDoClick() {
    var gain = cookiePerClick();
    cookieClicks++;
    cookieCookies += gain;
    if (cookieCookies > cookieBest) { cookieBest = cookieCookies; }
    cookieSave();
    cookieRender();
    cookieSync(false);
    var b = document.getElementById("cookie-btn");
    b.style.transform = "scale(0.92)";
    setTimeout(function () { b.style.transform = "scale(1)"; }, 80);
  }
  function cookieStopTimers() {
    if (cookieTickTimer) { clearInterval(cookieTickTimer); cookieTickTimer = null; }
    if (cookieGoldenTimer) { clearTimeout(cookieGoldenTimer); cookieGoldenTimer = null; }
    if (cookieGoldenInner) { clearTimeout(cookieGoldenInner); cookieGoldenInner = null; }
    var gb = document.getElementById("golden-cookie");
    if (gb) { gb.className = "hidden"; }
  }
  function cookieScheduleGolden() {
    if (cookieGoldenTimer) { clearTimeout(cookieGoldenTimer); }
    // every 90-150 seconds (45-75 with the lucky charm)
    var delay = cookieUps.lucky ? (45000 + Math.random() * 30000) : (90000 + Math.random() * 60000);
    cookieGoldenTimer = setTimeout(function () {
      var gb = document.getElementById("golden-cookie");
      if (!gb) { return; }
      gb.className = "";
      cookieGoldenInner = setTimeout(function () {
        gb.className = "hidden";
        cookieScheduleGolden();
      }, 10000);
    }, delay);
  }
  function cookieLoadBoard() {
    var box = document.getElementById("cookie-board");
    if (!box) { return; }
    box.innerHTML = "";
    var b = document.createElement("button");
    b.className = "mini secondary";
    b.textContent = "";
    b.appendChild(emojiImgEl("1f3c6", 18));
    b.appendChild(document.createTextNode(" most cookies"));
    b.onclick = function () { openCookieBoardPopup(); };
    box.appendChild(b);
  }
  function openCookieBoardPopup() {
    boardPopupKind = "cookie";
    openBoardPopup("most cookies");
    var list = document.getElementById("board-popup-list");
    list.innerHTML = "<p>loading...</p>";
    db.ref("cookieScores").once("value", function (snap) {
      var v = snap.val() || {};
      var rows = [];
      for (var uid in v) {
        var r = v[uid] || {};
        var score = (typeof r.best === "number" && r.best > 0) ? r.best : ((typeof r.cookies === "number") ? r.cookies : (r.clicks || 0));
        if (score > 0) { rows.push({ uid: uid, name: r.name || "someone", score: score }); }
      }
      rows.sort(function (a, b) { return b.score - a.score; });
      rows = rows.slice(0, 10);
      list.innerHTML = "";
      if (!rows.length) { list.innerHTML = "<p>nobody yet — be the first!</p>"; return; }
      var me = myUid();
      for (var i = 0; i < rows.length; i++) {
        var p = document.createElement("p");
        p.textContent = (i + 1) + ". " + rows[i].name + " \u2014 " + rows[i].score + " cookies";
        if (rows[i].uid === me) { p.style.fontWeight = "bold"; }
        list.appendChild(p);
      }
    }, function (err) { list.innerHTML = "<p>could not load.</p>"; });
  }
  function enterCookie() {
    stopOpenGames();
    cookieLoad();
    cookieRender();
    showScreen("cookie-screen");
    cookieLoadBoard();
    // (2026-11-25, suggestion #74) learn the server best before any
    // sync happens: the old code wrote the local total straight over
    // the server score, so opening the game on a fresh device (0
    // cookies) wiped a big saved score. The balance itself is never
    // raised from the server (spending cookies is a real drop) — only
    // the best and the click count are merged up.
    var _cu = myUid();
    if (!_cu) { cookieLoadedUid = ""; cookieBestLoaded = true; }
    else if (cookieLoadedUid !== _cu) {
      var _startAt = cookieLocalAt;
      try {
        db.ref("cookieScores/" + _cu).once("value", function (snap) {
          if (myUid() !== _cu) { return; } // account switched mid-load; next enter merges the right save
          var r = snap.val() || {};
          var sb = (typeof r.best === "number") ? r.best : ((typeof r.cookies === "number") ? r.cookies : 0);
          if (sb > cookieBest) { cookieBest = sb; }
          if ((typeof r.clicks === "number") && r.clicks > cookieClicks) { cookieClicks = r.clicks; }
          // upgrades only ever grow, so merging by max can never lose one
          if (r.ups && typeof r.ups === "object") {
            for (var k in cookieUps) {
              if (typeof r.ups[k] === "number" && r.ups[k] > cookieUps[k]) { cookieUps[k] = Math.floor(r.ups[k]); }
            }
          }
          var serverAt = (typeof r.at === "number") ? r.at : 0;
          var localChangedDuringLoad = cookieLocalAt !== _startAt;
          if ((typeof r.cookies === "number") && !localChangedDuringLoad &&
              (cookieLocalAt === 0 || serverAt > cookieLocalAt)) {
            // no local save (fresh/cleared device) or server is newer
            // (played on another device): restore the balance too.
            // Legacy saves have no ups/at — cookies still restore when
            // local is empty, which is the reported reset.
            cookieCookies = r.cookies;
            if (serverAt > cookieLocalAt) { cookieLocalAt = serverAt; }
          }
          if (!r.ups && _startAt === 0 && sb > cookieCookies) {
            // already-reset legacy victim: old sync overwrote server
            // cookies with the reset local total, only best survived.
            // One-time recovery to best; the sync below writes ups/at,
            // so clearing storage can't farm this twice.
            cookieCookies = sb;
          }
          if (cookieCookies > cookieBest) { cookieBest = cookieCookies; }
          cookieLoadedUid = _cu;
          cookieBestLoaded = true;
          cookieSave(false);
          cookieRender();
          cookieSync(true); // push merged state (incl. legacy ups) back up
        }, function () { /* load failed: stay unloaded so sync can't overwrite the server save; retry next enter */ });
      } catch (e) {}
    }
    cookieStopTimers();
    // auto-bakers tick while the game is open
    cookieTickTimer = setInterval(function () {
      var gain = cookiePerSec();
      if (gain > 0) {
        cookieCookies += gain;
        if (cookieCookies > cookieBest) { cookieBest = cookieCookies; }
        cookieSave();
        cookieRender();
        cookieSync(false);
      }
    }, 1000);
    cookieScheduleGolden();
  }
  document.getElementById("cookie-btn").onclick = function () { cookieDoClick(); };
  document.getElementById("golden-cookie").onclick = function () {
    var bonus = (cookieUps.lucky ? 100 : 50) * cookiePerClick();
    cookieCookies += bonus;
    if (cookieCookies > cookieBest) { cookieBest = cookieCookies; }
    cookieSave();
    cookieRender();
    cookieSync(true);
    flashNotice("golden cookie! +" + bonus + "!");
    document.getElementById("golden-cookie").className = "hidden";
  };
  document.getElementById("cookie-home-btn").onclick = function () { cookieStopTimers(); cookieSync(true); enterGames(); };
  document.getElementById("gamble-heads").onclick = function () { gambleCoin("heads"); };
  document.getElementById("gamble-tails").onclick = function () { gambleCoin("tails"); };
  document.getElementById("gamble-spin").onclick = function () { gambleSlots(); };
  document.getElementById("gamble-back-btn").onclick = function () { enterGames(); };
  document.getElementById("alc-search").oninput = function () { alcSearchQ = this.value; alcRender(); };
  function showHelp(t) {
    document.getElementById("help-text").textContent = t;
    var hp = document.getElementById("help-popup");
    hp.className = "";
    hp.style.display = "flex";
  }
  document.getElementById("help-close-top").onclick = function () {
    document.getElementById("help-close-btn").click();
  };
  document.getElementById("help-close-btn").onclick = function () {
    var hp = document.getElementById("help-popup");
    hp.className = "hidden";
    hp.style.display = "none";
  };
  (function () {
    var btns = document.getElementsByClassName("game-help-btn");
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        b.onclick = function (ev) { if (ev) { ev.stopPropagation(); } showHelp(b.getAttribute("data-help")); };
      })(btns[i]);
    }
  })();
  document.getElementById("log-back-btn").onclick = function () { showScreen("apps-screen"); };
  document.getElementById("log-back-btn-top").onclick = function () { showScreen("apps-screen"); };
  document.getElementById("gm-bot-btn").onclick = function () { if (gmGame === "ttt") { startBotGame(); } else if (gmGame === "c4") { startC4Bot(); } else if (gmGame === "chess") { startChessBot(); } };
  document.getElementById("gm-host-btn").onclick = function () { if (gmGame === "ttt") { hostGame(); } else if (gmGame === "c4") { hostC4Game(); } else if (gmGame === "chess") { hostChessGame(); } else if (gmGame === "pic") { hostPicGame(); } };
  document.getElementById("gm-back-btn").onclick = enterGames;

  /* ---------- conway's game of life ---------- */
  var golCols = 28, golRows = 18, golCell = 16;
  var golGrid = null, golGen = 0, golTimer = null, golStamp = null;
  var GOL_PATTERNS = {
    glider: [[1,0],[2,1],[0,2],[1,2],[2,2]],
    blinker: [[0,0],[1,0],[2,0]],
    toad: [[1,0],[2,0],[3,0],[0,1],[1,1],[2,1]],
    beacon: [[0,0],[1,0],[0,1],[3,2],[2,3],[3,3]],
    pulsar: [[2,0],[3,0],[4,0],[8,0],[9,0],[10,0],[2,12],[3,12],[4,12],[8,12],[9,12],[10,12],
             [0,2],[5,2],[7,2],[12,2],[0,3],[5,3],[7,3],[12,3],[0,4],[5,4],[7,4],[12,4],
             [2,5],[3,5],[4,5],[8,5],[9,5],[10,5],[2,7],[3,7],[4,7],[8,7],[9,7],[10,7],
             [0,8],[5,8],[7,8],[12,8],[0,9],[5,9],[7,9],[12,9],[0,10],[5,10],[7,10],[12,10]]
  };
  function golNewGrid() {
    var g = [];
    for (var y = 0; y < golRows; y++) { var r = []; for (var x = 0; x < golCols; x++) { r.push(0); } g.push(r); }
    return g;
  }
  function golPop() {
    var n = 0;
    for (var y = 0; y < golRows; y++) { for (var x = 0; x < golCols; x++) { if (golGrid[y][x]) { n++; } } }
    return n;
  }
  function golRender() {
    var cv = document.getElementById("gol-canvas");
    if (!cv || !cv.getContext) { return; }
    var ctx = cv.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#000000";
    for (var y = 0; y < golRows; y++) {
      for (var x = 0; x < golCols; x++) {
        if (golGrid[y][x]) { ctx.fillRect(x * golCell, y * golCell, golCell, golCell); }
      }
    }
    ctx.strokeStyle = "#dddddd";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var gx = 0; gx <= golCols; gx++) { ctx.moveTo(gx * golCell + 0.5, 0); ctx.lineTo(gx * golCell + 0.5, cv.height); }
    for (var gy = 0; gy <= golRows; gy++) { ctx.moveTo(0, gy * golCell + 0.5); ctx.lineTo(cv.width, gy * golCell + 0.5); }
    ctx.stroke();
    document.getElementById("gol-stats").textContent = "gen " + golGen + " \u00b7 " + golPop() + " alive";
  }
  function golStep() {
    var next = golNewGrid();
    for (var y = 0; y < golRows; y++) {
      for (var x = 0; x < golCols; x++) {
        var n = 0;
        for (var dy = -1; dy <= 1; dy++) {
          for (var dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) { continue; }
            var nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < golCols && ny < golRows && golGrid[ny][nx]) { n++; }
          }
        }
        if (golGrid[y][x]) { next[y][x] = (n === 2 || n === 3) ? 1 : 0; }
        else { next[y][x] = (n === 3) ? 1 : 0; }
      }
    }
    golGrid = next;
    golGen++;
    if (golGen % 10 === 0) { try { recordBoardBest("gol", golGen); } catch (eLB) {} } /* leaderboards79 */
    golRender();
  }
  function golPause() {
    try { if (golGen > 0) { recordBoardBest("gol", golGen); } } catch (eLB) {} /* leaderboards79 */
    if (golTimer) { clearInterval(golTimer); golTimer = null; }
    var b = document.getElementById("gol-play-btn");
    if (b) { b.textContent = "play"; }
  }
  function golTogglePlay() {
    if (golTimer) { golPause(); return; }
    golTimer = setInterval(golStep, 600);
    document.getElementById("gol-play-btn").textContent = "pause";
  }
  function golStampAt(cx, cy, name) {
    var pat = GOL_PATTERNS[name] || [];
    var mw = 0, mh = 0, i;
    for (i = 0; i < pat.length; i++) { if (pat[i][0] > mw) { mw = pat[i][0]; } if (pat[i][1] > mh) { mh = pat[i][1]; } }
    var ox = cx - Math.floor(mw / 2), oy = cy - Math.floor(mh / 2);
    for (i = 0; i < pat.length; i++) {
      var px = ox + pat[i][0], py = oy + pat[i][1];
      if (px >= 0 && py >= 0 && px < golCols && py < golRows) { golGrid[py][px] = 1; }
    }
    golRender();
  }
  function enterGol() {
    stopOpenGames();
    golPause();
    golStamp = null;
    if (!golGrid) { golGrid = golNewGrid(); }
    showScreen("gol-screen");
    golRender();
  }
  document.getElementById("gol-play-btn").onclick = golTogglePlay;
  document.getElementById("gol-step-btn").onclick = function () { golPause(); golStep(); };
  document.getElementById("gol-clear-btn").onclick = function () { golPause(); golGrid = golNewGrid(); golGen = 0; golRender(); };
  document.getElementById("gol-random-btn").onclick = function () {
    golPause();
    golGrid = golNewGrid();
    for (var y = 0; y < golRows; y++) { for (var x = 0; x < golCols; x++) { golGrid[y][x] = Math.random() < 0.25 ? 1 : 0; } }
    golGen = 0;
    golRender();
  };
  document.getElementById("gol-back-btn").onclick = function () { golPause(); enterGames(); };
  document.getElementById("gol-canvas").onclick = function (e) {
    var r = this.getBoundingClientRect();
    var x = Math.floor(((e.clientX || 0) - r.left) * (r.width ? this.width / r.width : 1) / golCell);
    var y = Math.floor(((e.clientY || 0) - r.top) * (r.height ? this.height / r.height : 1) / golCell);
    if (x < 0 || y < 0 || x >= golCols || y >= golRows) { return; }
    if (golStamp) { golStampAt(x, y, golStamp); golStamp = null; golStampSel(); }
    else { golGrid[y][x] = golGrid[y][x] ? 0 : 1; golRender(); }
  };
  function golStampSel() {
    var btns = document.getElementsByClassName("gol-stamp");
    for (var i = 0; i < btns.length; i++) {
      btns[i].className = "mini secondary gol-stamp" +
        (golStamp && btns[i].getAttribute("data-p") === golStamp ? " sel" : "");
    }
  }
  (function () {
    var btns = document.getElementsByClassName("gol-stamp");
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        b.onclick = function () {
          golStamp = (golStamp === b.getAttribute("data-p")) ? null : b.getAttribute("data-p");
          golStampSel();
          if (golStamp) { flashNotice("tap the grid to place the " + golStamp); }
        };
      })(btns[i]);
    }
  })();

  /* ---------- solitaire (klondike, draw 1/3) ---------- */
  var solStock = [], solWaste = [], solFound = null, solTab = null, solSel = null, solMoved = false;
  function solRank(r) { return r === 1 ? "A" : r === 11 ? "J" : r === 12 ? "Q" : r === 13 ? "K" : String(r); }
  function solRed(card) { return card.s === 1 || card.s === 2; }
  function solNewGame() {
    var deck = [];
    for (var s = 0; s < 4; s++) { for (var r = 1; r <= 13; r++) { deck.push({ r: r, s: s, up: false }); } }
    for (var i = deck.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    solWaste = []; solFound = [[], [], [], []]; solTab = [[], [], [], [], [], [], []];
    var k = 0, p, c;
    for (p = 0; p < 7; p++) {
      for (c = 0; c <= p; c++) {
        var card = deck[k++];
        card.up = (c === p);
        solTab[p].push(card);
      }
    }
    solStock = deck.slice(k);
    solSel = null;
    solMoved = false;
    gameXpGiven = false;
    document.getElementById("sol-msg").textContent = "";
    solRender();
  }
  var SOL_SUITS = ["\u2660", "\u2665", "\u2666", "\u2663"]; // spade heart diamond club
  function solCardDiv(card, selected, pileKind, pileIdx, cardIdx) {
    var d = document.createElement("div");
    var red = solRed(card);
    // light bg for red suits, dark bg for black suits
    var bg = card.up ? (red ? "#fffdf5" : "#2b2b2b") : "#5577aa";
    var fg = card.up ? (red ? "#cc0000" : "#f5f5f5") : "#fff";
    d.style.cssText = "width:68px;height:94px;border:2px solid #111;border-radius:8px;background:" + bg +
      ";color:" + fg + ";font-weight:bold;position:relative;" +
      (selected ? "outline:3px solid #ff8800;" : "") + "cursor:pointer;flex:none;" +
      "box-shadow:1px 1px 2px rgba(0,0,0,0.3);overflow:hidden;";
    if (card.up) {
      var rank = solRank(card.r);
      var suit = SOL_SUITS[card.s];
      // top-left corner
      var tl = document.createElement("div");
      tl.style.cssText = "position:absolute;top:2px;left:5px;font-size:15px;line-height:1.1;text-align:center;";
      tl.innerHTML = rank + "<br>" + suit;
      d.appendChild(tl);
      // center pip
      var cp = document.createElement("div");
      cp.style.cssText = "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);font-size:34px;";
      cp.textContent = suit;
      d.appendChild(cp);
      // bottom-right corner (rotated)
      var br = document.createElement("div");
      br.style.cssText = "position:absolute;bottom:2px;right:5px;font-size:15px;line-height:1.1;text-align:center;transform:rotate(180deg);";
      br.innerHTML = rank + "<br>" + suit;
      d.appendChild(br);
    } else {
      // card back pattern
      d.style.background = "repeating-linear-gradient(45deg,#5577aa,#5577aa 6px,#446688 6px,#446688 12px)";
    }
    d.onclick = (function (pk, pi, ci) {
      return function () { solTap(pk, pi, ci); };
    })(pileKind, pileIdx, cardIdx);
    d.ondblclick = (function (pk, pi, ci) {
      return function () { solAutoFound(pk, pi, ci); };
    })(pileKind, pileIdx, cardIdx);
    return d;
  }
  function solRender() {
    var top = document.getElementById("sol-top");
    top.innerHTML = "";
    // stock
    var st = document.createElement("div");
    st.style.cssText = "width:68px;height:94px;border:2px dashed #555;border-radius:8px;text-align:center;line-height:94px;font-size:18px;cursor:pointer;flex:none;box-sizing:border-box;";
    st.textContent = solStock.length ? ("" + solStock.length) : "↻";
    st.style.background = solStock.length ? "#5577aa" : "#eee";
    st.style.color = solStock.length ? "#fff" : "#111";
    st.onclick = function () { solFlipStock(); };
    top.appendChild(st);
    // waste
    var w = document.createElement("div");
    w.style.cssText = "width:68px;height:94px;flex:none;";
    if (solWaste.length) {
      var wc = solWaste[solWaste.length - 1];
      w.appendChild(solCardDiv(wc, solSel && solSel.pk === "w", "w", 0, solWaste.length - 1));
    } else {
      w.style.border = "2px dashed #555";
    }
    top.appendChild(w);
    var sp = document.createElement("div");
    sp.style.cssText = "width:56px;flex:none;";
    top.appendChild(sp);
    // foundations
    for (var f = 0; f < 4; f++) {
      (function (fi) {
        var fd = document.createElement("div");
        fd.style.cssText = "width:68px;height:94px;flex:none;";
        if (solFound[fi].length) {
          var fc = solFound[fi][solFound[fi].length - 1];
          fd.appendChild(solCardDiv(fc, solSel && solSel.pk === "f" && solSel.pi === fi, "f", fi, solFound[fi].length - 1));
        } else {
          fd.style.border = "2px dashed #555";
          fd.style.textAlign = "center"; fd.style.lineHeight = "94px"; fd.style.fontSize = "24px"; fd.style.borderRadius = "8px"; fd.style.boxSizing = "border-box";
          fd.textContent = "A";
          fd.style.cursor = "pointer";
          fd.onclick = function () { solTap("f", fi, -1); };
        }
        top.appendChild(fd);
      })(f);
    }
    // tableau
    var tab = document.getElementById("sol-tab");
    tab.innerHTML = "";
    for (var p = 0; p < 7; p++) {
      (function (pi) {
        var col = document.createElement("div");
        col.style.cssText = "flex:none;width:68px;min-height:94px;";
        var pile = solTab[pi];
        if (!pile.length) {
          var emp = document.createElement("div");
          emp.style.cssText = "width:68px;height:94px;border:2px dashed #555;border-radius:8px;cursor:pointer;box-sizing:border-box;";
          emp.onclick = function () { solTap("t", pi, -1); };
          col.appendChild(emp);
        }
        for (var ci = 0; ci < pile.length; ci++) {
          (function (cj) {
            var cd = solCardDiv(pile[cj], solSel && solSel.pk === "t" && solSel.pi === pi && solSel.ci <= cj, "t", pi, cj);
            if (cj > 0) { cd.style.marginTop = pile[cj - 1].up ? "-64px" : "-80px"; }
            col.appendChild(cd);
          })(ci);
        }
        tab.appendChild(col);
      })(p);
    }
  }
  function solMovingCards() {
    if (!solSel) { return []; }
    if (solSel.pk === "w") { return solWaste.length ? [solWaste[solWaste.length - 1]] : []; }
    if (solSel.pk === "f") { var f = solFound[solSel.pi]; return f.length ? [f[f.length - 1]] : []; }
    if (solSel.pk === "t") { return solTab[solSel.pi].slice(solSel.ci); }
    return [];
  }
  function solCanTab(cards, pi) {
    if (!cards.length) { return false; }
    var pile = solTab[pi];
    var first = cards[0];
    if (!pile.length) { return first.r === 13; }
    var top = pile[pile.length - 1];
    return top.up && solRed(top) !== solRed(first) && top.r === first.r + 1;
  }
  function solCanFound(card, fi) {
    var pile = solFound[fi];
    if (!pile.length) { return card.r === 1; }
    var top = pile[pile.length - 1];
    return top.s === card.s && card.r === top.r + 1;
  }
  function solCardName(card) { return solRank(card.r) + SOL_SUITS[card.s]; }
  function solHasAnyMove() {
    // flipping the stock is always a move
    if (solStock.length) { return true; }
    // waste top to a foundation or a tableau column
    if (solWaste.length) {
      // every waste card is reachable by drawing/recycling, not just the top
      for (var wi = 0; wi < solWaste.length; wi++) {
        var w = solWaste[wi];
        for (var f = 0; f < 4; f++) { if (solCanFound(w, f)) { return true; } }
        for (var p = 0; p < 7; p++) { if (solCanTab([w], p)) { return true; } }
      }
    }
    // tableau: top card to a foundation, any face-up run to another column
    for (var p2 = 0; p2 < 7; p2++) {
      var pile = solTab[p2];
      for (var c = 0; c < pile.length; c++) {
        if (!pile[c].up) { continue; }
        var run = pile.slice(c);
        if (c === pile.length - 1) { for (var f2 = 0; f2 < 4; f2++) { if (solCanFound(pile[c], f2)) { return true; } } }
        for (var q = 0; q < 7; q++) { if (q !== p2 && solCanTab(run, q)) { return true; } }
      }
    }
    // foundation top back to a tableau column
    for (var f3 = 0; f3 < 4; f3++) {
      if (solFound[f3].length) {
        var fc = solFound[f3][solFound[f3].length - 1];
        for (var q2 = 0; q2 < 7; q2++) { if (solCanTab([fc], q2)) { return true; } }
      }
    }
    return false;
  }
  function solStuckCheck() {
    var won = true;
    for (var f = 0; f < 4; f++) { if (solFound[f].length !== 13) { won = false; } }
    if (won) { return; }
    if (solHasAnyMove()) { var __sm = document.getElementById("sol-msg"); if (__sm && __sm.textContent.indexOf("no moves") === 0) { __sm.textContent = ""; } return; }
    // with draw 3, recycling the waste can expose different cards, so the
    // game may not be stuck yet even with no moves showing right now
    var drawN = parseInt(gtSettings.draw, 10);
    if (!drawN || drawN < 1) { drawN = 1; }
    if (!solStock.length && solWaste.length && drawN > 1) { return; }
    var msg = document.getElementById("sol-msg");
    msg.textContent = "no moves left — this game can't be won. start a new game to try again!";
    msg.style.fontWeight = "bold";
    msg.style.fontSize = "18px";
  }
  function solHint() {
    var msg = document.getElementById("sol-msg");
    msg.style.fontWeight = "";
    msg.style.fontSize = "";
    // waste top to a foundation
    if (solWaste.length) {
      var w = solWaste[solWaste.length - 1];
      for (var f = 0; f < 4; f++) {
        if (solCanFound(w, f)) {
          solSel = { pk: "w", pi: 0, ci: solWaste.length - 1 };
          msg.textContent = "hint: move " + solCardName(w) + " to the top (foundation)";
          solRender(); return;
        }
      }
    }
    // tableau top to a foundation
    for (var p = 0; p < 7; p++) {
      var pile = solTab[p];
      if (pile.length) {
        var top = pile[pile.length - 1];
        for (var f2 = 0; f2 < 4; f2++) {
          if (solCanFound(top, f2)) {
            solSel = { pk: "t", pi: p, ci: pile.length - 1 };
            msg.textContent = "hint: move " + solCardName(top) + " to the top (foundation)";
            solRender(); return;
          }
        }
      }
    }
    // waste top to a tableau column
    if (solWaste.length) {
      var w2 = solWaste[solWaste.length - 1];
      for (var p2 = 0; p2 < 7; p2++) {
        if (solCanTab([w2], p2)) {
          solSel = { pk: "w", pi: 0, ci: solWaste.length - 1 };
          msg.textContent = "hint: move " + solCardName(w2) + " onto column " + (p2 + 1);
          solRender(); return;
        }
      }
    }
    // tableau run to another column
    for (var p3 = 0; p3 < 7; p3++) {
      var pile3 = solTab[p3];
      for (var c = 0; c < pile3.length; c++) {
        if (!pile3[c].up) { continue; }
        var run = pile3.slice(c);
        for (var q = 0; q < 7; q++) {
          if (q !== p3 && solCanTab(run, q)) {
            solSel = { pk: "t", pi: p3, ci: c };
            msg.textContent = "hint: move " + solCardName(run[0]) + " onto column " + (q + 1) + (run.length > 1 ? " (with " + (run.length - 1) + " card" + (run.length > 2 ? "s" : "") + " under it)" : "");
            solRender(); return;
          }
        }
      }
    }
    // foundation top back to a tableau column
    for (var f3 = 0; f3 < 4; f3++) {
      if (solFound[f3].length) {
        var fc = solFound[f3][solFound[f3].length - 1];
        for (var q2 = 0; q2 < 7; q2++) {
          if (solCanTab([fc], q2)) {
            solSel = { pk: "f", pi: f3, ci: solFound[f3].length - 1 };
            msg.textContent = "hint: move " + solCardName(fc) + " back onto column " + (q2 + 1);
            solRender(); return;
          }
        }
      }
    }
    if (solStock.length) { msg.textContent = "hint: flip the stock (tap the blue deck)."; solRender(); return; }
    if (solWaste.length) { msg.textContent = "hint: tap the stock to shuffle the waste back through."; solRender(); return; }
    msg.textContent = "no moves left — this game can't be won. start a new game to try again!";
    msg.style.fontWeight = "bold";
    msg.style.fontSize = "18px";
    solRender();
  }
  function solRemoveSel() {
    var cards = solMovingCards();
    if (solSel.pk === "w") { solWaste.pop(); }
    else if (solSel.pk === "f") { solFound[solSel.pi].pop(); }
    else if (solSel.pk === "t") { solTab[solSel.pi] = solTab[solSel.pi].slice(0, solSel.ci); }
    // flip exposed tableau card
    if (solSel.pk === "t") {
      var pile = solTab[solSel.pi];
      if (pile.length && !pile[pile.length - 1].up) { pile[pile.length - 1].up = true; }
    }
    return cards;
  }
  function solTap(pk, pi, ci) {
    if (solSel && solSel.pk === pk && solSel.pi === pi && solSel.ci === ci) { solSel = null; solRender(); return; }
    // if something is selected, try this tap as a move destination
    if (solSel && (pk === "f" || pk === "t")) {
      var cards = solMovingCards();
      var ok = false;
      if (pk === "f" && cards.length === 1 && solCanFound(cards[0], pi)) {
        solRemoveSel(); solFound[pi].push(cards[0]); ok = true;
      } else if (pk === "t" && !(solSel.pk === "t" && solSel.pi === pi) && solCanTab(cards, pi)) {
        solRemoveSel();
        for (var i = 0; i < cards.length; i++) { solTab[pi].push(cards[i]); }
        ok = true;
      }
      if (ok) { solSel = null; solAfterMove(); return; }
      // move failed: fall through and select the tapped card instead
    }
    // selection taps
    if (pk === "w" && solWaste.length) { solSel = { pk: "w", pi: 0, ci: solWaste.length - 1 }; }
    else if (pk === "f" && solFound[pi].length) { solSel = { pk: "f", pi: pi, ci: solFound[pi].length - 1 }; }
    else if (pk === "t" && ci >= 0 && solTab[pi][ci].up) { solSel = { pk: "t", pi: pi, ci: ci }; }
    else { solSel = null; }
    solRender();
  }
  function solAutoFound(pk, pi, ci) {
    var card = null;
    if (pk === "w" && solWaste.length) { card = solWaste[solWaste.length - 1]; }
    else if (pk === "t" && ci >= 0 && solTab[pi][ci].up) {
      var pile = solTab[pi];
      if (ci === pile.length - 1) { card = pile[ci]; }
    }
    if (!card) { return; }
    for (var f = 0; f < 4; f++) {
      if (solCanFound(card, f)) {
        if (pk === "w") { solWaste.pop(); }
        else { solTab[pi].pop(); var pl = solTab[pi]; if (pl.length && !pl[pl.length - 1].up) { pl[pl.length - 1].up = true; } }
        solFound[f].push(card);
        solSel = null;
        solAfterMove();
        return;
      }
    }
  }
  function solFlipStock() {
    if (solStock.length) {
      var drawN = parseInt(gtSettings.draw, 10);
      if (!drawN || drawN < 1) { drawN = 1; }
      for (var di = 0; di < drawN && solStock.length; di++) {
        var c = solStock.pop();
        c.up = true;
        solWaste.push(c);
      }
    } else {
      // recycle waste back to stock
      while (solWaste.length) {
        var w = solWaste.pop();
        w.up = false;
        solStock.push(w);
      }
    }
    solSel = null;
    solRender();
    solStuckCheck();
  }
  function solAutoComplete() {
    // if the stock and waste are empty and every tableau card is face up,
    // the game is effectively won: sweep everything to the foundations
    if (solStock.length || solWaste.length) { return false; }
    for (var p = 0; p < 7; p++) {
      var pile = solTab[p];
      for (var c = 0; c < pile.length; c++) { if (!pile[c].up) { return false; } }
    }
    var moved = true;
    while (moved) {
      moved = false;
      for (var p2 = 0; p2 < 7; p2++) {
        var pl = solTab[p2];
        if (!pl.length) { continue; }
        var card = pl[pl.length - 1];
        for (var f = 0; f < 4; f++) {
          if (solCanFound(card, f)) { pl.pop(); solFound[f].push(card); moved = true; break; }
        }
      }
    }
    return true;
  }
  function solAfterMove() {
    solMoved = true;
    solAutoComplete();
    var won = true;
    for (var f = 0; f < 4; f++) { if (solFound[f].length !== 13) { won = false; } }
    if (won) {
      var msg = document.getElementById("sol-msg");
      msg.textContent = "you win! +10 xp";
      msg.style.fontWeight = "bold";
      msg.style.fontSize = "20px";
      xpWinOnce("sol");
    } else {
      solStuckCheck();
    }
    solRender();
  }
  function enterSol() {
    stopOpenGames();
    if (!solMoved) { solNewGame(); } else { solRender(); solStuckCheck(); }
    showScreen("sol-screen");
  }
  document.getElementById("sol-new-btn").onclick = function () {
    if (solMoved && !gameXpGiven) {
      askConfirm("start a new game? your current game will be lost.", function () { solNewGame(); });
    } else { solNewGame(); }
  };
  document.getElementById("sol-hint-btn").onclick = function () { solHint(); };
  document.getElementById("sol-back-btn").onclick = enterGames;

  /* online game */
  function hostGame() {
    var u = auth.currentUser;
    if (!u) { return; }
    var now = Date.now();
    var ref = db.ref("gameLobbies").push();
    lobbyId = ref.key;
    try { ref.onDisconnect().remove(); } catch (e) {}
    ref.set({
      game: "tictactoe",
      status: "waiting",
      host: { uid: u.uid, name: displayName() },
      guest: null,
      state: { board: emptyBoard() },
      turnUid: u.uid,
      winner: null,
      winnerName: null,
      createdAt: now,
      updatedAt: now
    });
    cleanupOwnWaitingLobbies(lobbyId);
    pingHostedGame("tictactoe", lobbyId);
    enterNetGame();
  }


  function joinLobby(id) {
    var u = auth.currentUser;
    if (!u) { return; }
    db.ref("gameLobbies/" + id).once("value", function (snap) {
      var L0 = snap.val();
      if (lobbyQuitMe(L0, u.uid)) { flashNotice("you quit that game, so you can't rejoin it."); return; }
      if (L0 && L0.game === "pictionary") { joinPicLobby(id); return; }
      db.ref("gameLobbies/" + id).transaction(function (cur) {
        if (cur && cur.status === "waiting" && !cur.guest && cur.host && cur.host.uid !== u.uid &&
            !(cur.quitUids && cur.quitUids[u.uid])) {
          cur.guest = { uid: u.uid, name: displayName() };
          cur.status = "playing";
          cur.turnUid = cur.host.uid;
          cur.updatedAt = Date.now();
          return cur;
        }
        return;
      }, function (err, committed) {
        if (!err && committed) {
          lobbyId = id;
          db.ref("gameLobbies/" + id).once("value", function (snap2) {
            var L = snap2.val();
            if (L && L.game === "connect4") { enterC4Net(); } else if (L && L.game === "chess") { enterChessNet(); } else { enterNetGame(); }
          });
        } else {
          flashNotice("that game is full or gone - pick another!");
          db.ref("gameLobbies").once("value", function (snap2) { renderOpenGames(snap2.val()); });
        }
      });
    });
  }

  function enterNetGame() {
  gameXpGiven = false;
    gameMode = "net";
    gameOver = false;
    stopOpenGames();
    document.getElementById("ttt-title").textContent = "tic tac toe online";
    if (botThinkTimer) { clearTimeout(botThinkTimer); botThinkTimer = null; }
    document.getElementById("ttt-rematch-btn").className = "hidden";
    document.getElementById("ttt-leave-btn").textContent = "leave";
    if (lobbyRef) { lobbyRef.off(); }
    lobbyRef = db.ref("gameLobbies/" + lobbyId);
    lobbyRef.on("value", function (snap) { renderNet(snap.val()); });
    showScreen("ttt-screen");
  }
  function netCleanup() {
    if (lobbyRef) { lobbyRef.off(); lobbyRef = null; }
    lobbyId = null;
    gameMode = null;
  }

  function renderNet(L) {
    if (!L) { netCleanup(); enterGames(); return; }
    var me = myUid();
    myMark = (L.host && L.host.uid === me) ? "X" : "O";
    if (L.status === "playing" && L.host && L.host.uid === me) { try { lobbyRef.onDisconnect().cancel(); } catch (e) {} }
    var board = (L.state && L.state.board) ? L.state.board.slice() : emptyBoard();
    var st = document.getElementById("ttt-status");
    if (L.status === "waiting") {
      lobbyWaitingWatch(L);
      st.textContent = "waiting for someone to join...";
      drawBoard(board, false, null);
      document.getElementById("ttt-rematch-btn").className = "hidden";
      document.getElementById("ttt-leave-btn").textContent = "cancel";
    } else if (L.status === "playing") {
      var mine = (L.turnUid === me);
      var opp = (myMark === "X") ? (L.guest && L.guest.name) : (L.host && L.host.name);
      gameOver = false;
      st.textContent = mine ? ("your turn (" + myMark + ")") : ("waiting for " + (opp || "opponent") + "...");
      drawBoard(board, mine, netCell);
      document.getElementById("ttt-rematch-btn").className = "hidden";
      document.getElementById("ttt-leave-btn").textContent = "leave";
    } else if (L.status === "done") {
      gameOver = true;
      if (!L.winner) { gameXpGiven = false; }
      if (L.winner === "draw") { st.textContent = "it's a draw!"; }
      else if (L.winner === me) { st.textContent = "you win! +10 xp"; xpWinOnce("ttt"); }
      else { st.textContent = (L.winnerName || "opponent") + " wins!"; }
      drawBoard(board, false, null);
      document.getElementById("ttt-rematch-btn").className = "";
      document.getElementById("ttt-leave-btn").textContent = "leave";
    }
  }

  function netCell(i) {
    if (!lobbyRef || gameOver) { return; }
    var u = auth.currentUser;
    if (!u) { return; }
    lobbyRef.once("value", function (snap) {
      var L = snap.val();
      if (!L || L.status !== "playing") { return; }
      if (L.turnUid !== u.uid) { return; }
      var board = (L.state && L.state.board) ? L.state.board.slice() : emptyBoard();
      if (board[i]) { return; }
      var mark = (L.host && L.host.uid === u.uid) ? "X" : "O";
      board[i] = mark;
      var w = checkWin(board);
      var other = (L.turnUid === (L.host && L.host.uid)) ? (L.guest && L.guest.uid) : (L.host && L.host.uid);
      var upd = {
        state: { board: board },
        turnUid: w ? L.turnUid : other,
        updatedAt: Date.now()
      };
      if (w === "draw") { upd.status = "done"; upd.winner = "draw"; }
      else if (w) { upd.status = "done"; upd.winner = u.uid; upd.winnerName = displayName(); }
      lobbyRef.update(upd);
    });
  }

  document.getElementById("ttt-rematch-btn").onclick = function () {
    if (gameMode === "bot") { startBotGame(); return; }
    gameOver = false;
    if (!lobbyRef) { return; }
    lobbyRef.once("value", function (snap) {
      var L = snap.val();
      if (!L || !L.host) { return; }
      if (lobbyQuitMe(L, L.host.uid) || (L.guest && lobbyQuitMe(L, L.guest.uid))) { flashNotice("your opponent quit, so no rematch - host a new game!"); return; }
      lobbyRef.update({
        state: { board: emptyBoard() },
        status: "playing",
        turnUid: L.host.uid,
        winner: null,
        winnerName: null,
        updatedAt: Date.now()
      });
    });
  };

  document.getElementById("ttt-leave-btn").onclick = function () {
    if (gameMode === "net" && lobbyId) {
      var u = auth.currentUser;
      var lref = lobbyRef;
      netCleanup();
      if (u && lref) {
        lobbyLeaveCleanup(lref, u);
      }
    } else {
      gameMode = null;
      botThinking = false;
      if (botThinkTimer) { clearTimeout(botThinkTimer); botThinkTimer = null; }
    }
    enterGames();
  };

  /* ---------- connect four ---------- */
  function c4Empty() {
    var b = [];
    for (var i = 0; i < 42; i++) { b.push(null); }
    return b;
  }
  function c4Drop(b, col, mark) {
    for (var r = 5; r >= 0; r--) {
      var i = r * 7 + col;
      if (!b[i]) { b[i] = mark; return i; }
    }
    return -1;
  }
  function c4Winner(b) {
    for (var r = 0; r < 6; r++) {
      for (var c = 0; c < 7; c++) {
        var i = r * 7 + c;
        var v = b[i];
        if (!v) { continue; }
        if (c <= 3 && b[i + 1] === v && b[i + 2] === v && b[i + 3] === v) { return v; }
        if (r <= 2 && b[i + 7] === v && b[i + 14] === v && b[i + 21] === v) { return v; }
        if (c <= 3 && r <= 2 && b[i + 8] === v && b[i + 16] === v && b[i + 24] === v) { return v; }
        if (c >= 3 && r <= 2 && b[i + 6] === v && b[i + 12] === v && b[i + 18] === v) { return v; }
      }
    }
    for (var k = 0; k < 42; k++) { if (!b[k]) { return null; } }
    return "draw";
  }
  var c4Board = null;
  var c4Thinking = false;
  var c4ThinkTimer = null;
  var c4Over = false;

  function drawC4(board, clickable, onCol) {
    var bd = document.getElementById("c4-board");
    bd.innerHTML = "";
    for (var r = 0; r < 6; r++) {
      var row = document.createElement("div");
      row.className = "c4-row";
      for (var c = 0; c < 7; c++) {
        (function (col) {
          var cell = document.createElement("button");
          cell.className = "c4-cell";
          var v = board[r * 7 + col];
          var dot = document.createElement("span");
          dot.className = "c4-dot" + (v === "X" ? " x" : (v === "O" ? " o" : ""));
          cell.appendChild(dot);
          cell.disabled = !clickable || !!board[col];
          cell.onclick = function () { if (onCol) { onCol(col); } };
          row.appendChild(cell);
        })(c);
      }
      bd.appendChild(row);
    }
  }

  function startC4Bot() {
  gameXpGiven = false;
    gameMode = "c4bot";
    c4Board = c4Empty();
    c4Thinking = false;
    c4Over = false;
    document.getElementById("c4-title").textContent = "connect four vs bot";
    document.getElementById("c4-rematch-btn").className = "hidden";
    document.getElementById("c4-leave-btn").textContent = "quit";
    showScreen("c4-screen");
    renderC4Bot();
  }
  function c4BotMove(b) {
    var c, t, i;
    for (c = 0; c < 7; c++) { t = b.slice(); i = c4Drop(t, c, "O"); if (i >= 0 && c4Winner(t) === "O") { return c; } }
    for (c = 0; c < 7; c++) { t = b.slice(); i = c4Drop(t, c, "X"); if (i >= 0 && c4Winner(t) === "X") { return c; } }
    var avail = [];
    for (c = 0; c < 7; c++) { if (!b[c]) { avail.push(c); } }
    if (!avail.length) { return -1; }
    if (Math.random() < 0.3) { return avail[Math.floor(Math.random() * avail.length)]; }
    var order = [3, 2, 4, 1, 5, 0, 6];
    for (var o = 0; o < order.length; o++) { if (avail.indexOf(order[o]) !== -1) { return order[o]; } }
    return avail[0];
  }
  function renderC4Bot() {
    var w = c4Winner(c4Board);
    var st = document.getElementById("c4-status");
    if (w === "X") { st.textContent = "you win! +10 xp"; c4Over = true; xpWinOnce("c4"); }
    else if (w === "O") { st.textContent = "bot wins!"; c4Over = true; }
    else if (w === "draw") { st.textContent = "draw!"; c4Over = true; }
    else if (c4Thinking) { st.textContent = "bot is thinking..."; }
    else { st.textContent = "your turn — tap a column"; }
    document.getElementById("c4-rematch-btn").className = c4Over ? "" : "hidden";
    drawC4(c4Board, !c4Over && !c4Thinking, c4BotCol);
  }
  function c4BotCol(col) {
    if (c4Over || c4Thinking) { return; }
    if (c4Drop(c4Board, col, "X") < 0) { return; }
    renderC4Bot();
    if (c4Winner(c4Board)) { return; }
    c4Thinking = true;
    renderC4Bot();
    c4ThinkTimer = setTimeout(function () {
      var c = c4BotMove(c4Board);
      if (c >= 0) { c4Drop(c4Board, c, "O"); }
      c4Thinking = false;
      renderC4Bot();
    }, 700);
  }


  function hostC4Game() {
    var u = auth.currentUser;
    if (!u) { return; }
    var now = Date.now();
    var ref = db.ref("gameLobbies").push();
    lobbyId = ref.key;
    try { ref.onDisconnect().remove(); } catch (e) {}
    ref.set({
      game: "connect4",
      status: "waiting",
      host: { uid: u.uid, name: displayName() },
      guest: null,
      state: { board: c4Empty() },
      turnUid: u.uid,
      winner: null,
      winnerName: null,
      createdAt: now,
      updatedAt: now
    });
    cleanupOwnWaitingLobbies(lobbyId);
    pingHostedGame("connect4", lobbyId);
    enterC4Net();
  }


  function enterC4Net() {
  gameXpGiven = false;
    gameMode = "c4net";
    c4Over = false;
    stopOpenGames();
    document.getElementById("c4-title").textContent = "connect four online";
    if (c4ThinkTimer) { clearTimeout(c4ThinkTimer); c4ThinkTimer = null; }
    document.getElementById("c4-rematch-btn").className = "hidden";
    document.getElementById("c4-leave-btn").textContent = "leave";
    if (lobbyRef) { lobbyRef.off(); }
    lobbyRef = db.ref("gameLobbies/" + lobbyId);
    lobbyRef.on("value", function (snap) { renderC4Net(snap.val()); });
    showScreen("c4-screen");
  }
  function renderC4Net(L) {
    if (!L) { netCleanup(); enterGames(); return; }
    var me = myUid();
    if (L.status === "playing" && L.host && L.host.uid === me) { try { lobbyRef.onDisconnect().cancel(); } catch (e) {} }
    var myMark = (L.host && L.host.uid === me) ? "X" : "O";
    var board = (L.state && L.state.board) ? L.state.board.slice() : c4Empty();
    var st = document.getElementById("c4-status");
    if (L.status === "waiting") {
      lobbyWaitingWatch(L);
      st.textContent = "waiting for someone to join...";
      drawC4(board, false, null);
      document.getElementById("c4-rematch-btn").className = "hidden";
      document.getElementById("c4-leave-btn").textContent = "cancel";
    } else if (L.status === "playing") {
      var mine = (L.turnUid === me);
      var opp = (myMark === "X") ? (L.guest && L.guest.name) : (L.host && L.host.name);
      c4Over = false;
      st.textContent = mine ? "your turn — tap a column" : ("waiting for " + (opp || "opponent") + "...");
      drawC4(board, mine, c4NetCell);
      document.getElementById("c4-rematch-btn").className = "hidden";
      document.getElementById("c4-leave-btn").textContent = "leave";
    } else if (L.status === "done") {
      c4Over = true;
      if (!L.winner) { gameXpGiven = false; }
      if (L.winner === "draw") { st.textContent = "it's a draw!"; }
      else if (L.winner === me) { st.textContent = "you win! +10 xp"; xpWinOnce("c4"); }
      else { st.textContent = (L.winnerName || "opponent") + " wins!"; }
      drawC4(board, false, null);
      document.getElementById("c4-rematch-btn").className = "";
      document.getElementById("c4-leave-btn").textContent = "leave";
    }
  }
  function c4NetCell(col) {
    if (!lobbyRef || c4Over) { return; }
    var u = auth.currentUser;
    if (!u) { return; }
    lobbyRef.once("value", function (snap) {
      var L = snap.val();
      if (!L || L.status !== "playing") { return; }
      if (L.turnUid !== u.uid) { return; }
      var board = (L.state && L.state.board) ? L.state.board.slice() : c4Empty();
      var mark = (L.host && L.host.uid === u.uid) ? "X" : "O";
      if (c4Drop(board, col, mark) < 0) { return; }
      var w = c4Winner(board);
      var other = (L.turnUid === (L.host && L.host.uid)) ? (L.guest && L.guest.uid) : (L.host && L.host.uid);
      var upd = {
        state: { board: board },
        turnUid: w ? L.turnUid : other,
        updatedAt: Date.now()
      };
      if (w === "draw") { upd.status = "done"; upd.winner = "draw"; }
      else if (w) { upd.status = "done"; upd.winner = u.uid; upd.winnerName = displayName(); }
      lobbyRef.update(upd);
    });
  }
  document.getElementById("c4-rematch-btn").onclick = function () {
    if (gameMode === "c4bot") { startC4Bot(); return; }
    c4Over = false;
    if (!lobbyRef) { return; }
    lobbyRef.once("value", function (snap) {
      var L = snap.val();
      if (!L || !L.host) { return; }
      if (lobbyQuitMe(L, L.host.uid) || (L.guest && lobbyQuitMe(L, L.guest.uid))) { flashNotice("your opponent quit, so no rematch - host a new game!"); return; }
      lobbyRef.update({
        state: { board: c4Empty() },
        status: "playing",
        turnUid: L.host.uid,
        winner: null,
        winnerName: null,
        updatedAt: Date.now()
      });
    });
  };
  document.getElementById("c4-leave-btn").onclick = function () {
    if (gameMode === "c4net" && lobbyId) {
      var u = auth.currentUser;
      var lref = lobbyRef;
      netCleanup();
      if (u && lref) {
        lobbyLeaveCleanup(lref, u);
      }
    } else {
      gameMode = null;
      c4Thinking = false;
      if (c4ThinkTimer) { clearTimeout(c4ThinkTimer); c4ThinkTimer = null; }
    }
    enterGames();
  };
  document.getElementById("c4-home-btn").onclick = function () { var lb = document.getElementById("c4-leave-btn"); if (lb && lb.onclick) { lb.onclick(); } goHome(); };
  document.getElementById("chess-leave-btn").onclick = function () { chessLeave(false); enterGames(); };
  document.getElementById("chess-home-btn").onclick = function () { chessLeave(false); goHome(); };
  document.getElementById("pic-guess-btn").onclick = picGuess;
  document.getElementById("pic-guess-input").onkeydown = function (e) { if (e.keyCode === 13) { picGuess(); } };
  document.getElementById("pic-clear-btn").onclick = function () {
    if (lobbyRef && picCanDraw()) {
      picUndoStack.push(picSyncString()); if (picUndoStack.length > 30) { picUndoStack.shift(); }
      var keepUndo = picUndoStack;
      picResetCells(); picUndoStack = keepUndo;
      lobbyRef.child("state/cells").set("");
    }
  };
  document.getElementById("pic-pen-btn").onclick = function () { picSetTool("pen"); };
  document.getElementById("pic-eraser-btn").onclick = function () { picSetTool("eraser"); };
  document.getElementById("pic-brush-btn").onclick = function () { picCycleBrush(); };
  document.getElementById("pic-undo-btn").onclick = function () { picUndo(); };
  document.getElementById("pic-leave-btn").onclick = function () { picCleanup(); enterGames(); };
  var __picStartBtn = document.getElementById("pic-start-btn");
  if (__picStartBtn) { __picStartBtn.onclick = function () { picStartGame(); }; }
  document.getElementById("pic-rematch-btn").onclick = function () {
    if (!lobbyRef) { return; }
    gameXpGiven = false;
    picResetCells();
    var me = myUid();
    lobbyRef.transaction(function (cur) {
      if (!cur || cur.game !== "pictionary" || cur.status !== "done") { return; }
      picEnsure(cur);
      if (!cur.host || cur.host.uid !== me) { return; } /* host runs the rematch */
      var act = picActivePlayers(cur);
      cur.status = "waiting";
      cur.winner = null; cur.winnerName = null; cur.leftUid = null;
      cur.state = { phase: "lobby", round: 0, drawer: "h", drawerUid: cur.host.uid,
        order: act.map(function (p) { return p.uid; }),
        word: "", choices: [], cells: "", scores: {}, endsAt: 0, pickEndsAt: 0 };
      picEnsure(cur);
      cur.updatedAt = Date.now();
      return cur;
    });
  };
  document.getElementById("pic-home-btn").onclick = function () { picCleanup(); goHome(); };
  document.getElementById("chess-rematch-btn").onclick = function () {
    gameXpGiven = false;
    if (chessMode === "bot") { startChessBot(); }
    else if (lobbyRef) {
      lobbyRef.once("value", function (snap) {
        var L = snap.val();
        if (!L || !L.host) { return; }
        if (lobbyQuitMe(L, L.host.uid) || (L.guest && lobbyQuitMe(L, L.guest.uid))) { flashNotice("your opponent quit, so no rematch - host a new game!"); return; }
        lobbyRef.update({ state: chessSer(chessNew()), status: "playing", turnUid: L.host.uid, winner: null, winnerName: null, updatedAt: Date.now() });
      });
    }
  };
  document.getElementById("chess-resign-btn").onclick = function () {
    if (chessMode !== "net" || !lobbyRef) { return; }
    var u = auth.currentUser;
    if (!u) { return; }
    var lref = lobbyRef;
    lref.once("value", function (snap) {
      var L = snap.val();
      if (!L || L.status !== "playing") { return; }
      var other = (L.host && L.host.uid === u.uid) ? L.guest : L.host;
      if (!other) { return; }
      lref.update({ status: "done", winner: other.uid, winnerName: other.name, updatedAt: Date.now() });
    });
  };

/* ---------- chess ---------- */
// ---- chess engine (pure logic, testable) ----
function chessOpp(c){ return c==="w" ? "b" : "w"; }
function chessSer(st){ try { return JSON.stringify(st); } catch (e) { return ""; } }
function chessDeser(s){ try { return JSON.parse(s); } catch (e) { return chessNew(); } }
function chessNew(){
  var back=["r","n","b","q","k","b","n","r"];
  var b=[];
  for (var i=0;i<64;i++) b.push(null);
  for (var f=0;f<8;f++){ b[f]="b"+back[f]; b[8+f]="bp"; b[48+f]="wp"; b[56+f]="w"+back[f]; }
  return { b:b, turn:"w", cast:{wk:1,wq:1,bk:1,bq:1}, ep:-1 };
}
function chessAttacked(b, sq, by){
  var r=(sq/8)|0, f=sq%8;
  // pawns
  var pr = by==="w" ? r+1 : r-1;
  if (pr>=0&&pr<8){
    for (var df=-1;df<=1;df+=2){
      var pf=f+df;
      if (pf>=0&&pf<8 && b[pr*8+pf]===by+"p") return true;
    }
  }
  // knights
  var no=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  for (var k=0;k<no.length;k++){
    var rr=r+no[k][0], ff=f+no[k][1];
    if (rr>=0&&rr<8&&ff>=0&&ff<8 && b[rr*8+ff]===by+"n") return true;
  }
  // king
  for (var dr=-1;dr<=1;dr++) for (var df2=-1;df2<=1;df2++){
    if (!dr&&!df2) continue;
    var r2=r+dr, f2=f+df2;
    if (r2>=0&&r2<8&&f2>=0&&f2<8 && b[r2*8+f2]===by+"k") return true;
  }
  // sliders
  var dirs=[[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
  for (var d=0;d<dirs.length;d++){
    var r3=r+dirs[d][0], f3=f+dirs[d][1];
    while (r3>=0&&r3<8&&f3>=0&&f3<8){
      var q=b[r3*8+f3];
      if (q){
        if (q[0]===by){
          var t=q[1], diag=d<4;
          if (t==="q"||(diag&&t==="b")||(!diag&&t==="r")) return true;
        }
        break;
      }
      r3+=dirs[d][0]; f3+=dirs[d][1];
    }
  }
  return false;
}
function chessPseudo(st, i){
  var b=st.b, p=b[i], moves=[];
  if (!p) return moves;
  var c=p[0], t=p[1], r=(i/8)|0, f=i%8;
  function add(to,promo){ moves.push({from:i,to:to,promo:promo||null}); }
  function slide(drs){
    for (var k=0;k<drs.length;k++){
      var rr=r+drs[k][0], ff=f+drs[k][1];
      while (rr>=0&&rr<8&&ff>=0&&ff<8){
        var j=rr*8+ff, q=b[j];
        if (!q) add(j);
        else { if (q[0]!==c) add(j); break; }
        rr+=drs[k][0]; ff+=drs[k][1];
      }
    }
  }
  function hop(offs){
    for (var k=0;k<offs.length;k++){
      var rr=r+offs[k][0], ff=f+offs[k][1];
      if (rr<0||rr>7||ff<0||ff>7) continue;
      var j=rr*8+ff, q=b[j];
      if (!q||q[0]!==c) add(j);
    }
  }
  if (t==="p"){
    var dir=c==="w"?-1:1, r1=r+dir;
    if (r1>=0&&r1<8){
      if (!b[r1*8+f]){
        if (r1===0||r1===7) add(r1*8+f,"q"); else {
          add(r1*8+f);
          var r2=r+2*dir;
          if ((c==="w"&&r===6||c==="b"&&r===1)&&!b[r2*8+f]) add(r2*8+f);
        }
      }
      for (var df=-1;df<=1;df+=2){
        var ff2=f+df;
        if (ff2<0||ff2>7) continue;
        var j=r1*8+ff2, q=b[j];
        if (q&&q[0]!==c){ if (r1===0||r1===7) add(j,"q"); else add(j); }
        else if (!q&&st.ep===j) add(j);
      }
    }
  }
  else if (t==="n") hop([[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]);
  else if (t==="b") slide([[-1,-1],[-1,1],[1,-1],[1,1]]);
  else if (t==="r") slide([[-1,0],[1,0],[0,-1],[0,1]]);
  else if (t==="q") slide([[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]]);
  else if (t==="k"){
    hop([[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]);
    var home = c==="w"?60:4, enemy = chessOpp(c);
    if (i===home){
      var kk = c==="w"?"wk":"bk", qq = c==="w"?"wq":"bq";
      if (st.cast[kk] && !b[home+1] && !b[home+2] &&
          !chessAttacked(b,home,enemy) && !chessAttacked(b,home+1,enemy) && !chessAttacked(b,home+2,enemy))
        add(home+2);
      if (st.cast[qq] && !b[home-1] && !b[home-2] && !b[home-3] &&
          !chessAttacked(b,home,enemy) && !chessAttacked(b,home-1,enemy) && !chessAttacked(b,home-2,enemy))
        add(home-2);
    }
  }
  return moves;
}
function chessApply(st, mv){
  var b=st.b.slice(), p=b[mv.from];
  b[mv.to]=mv.promo?p[0]+mv.promo:p;
  b[mv.from]=null;
  if (p[1]==="p"&&mv.to===st.ep) b[mv.to+(p[0]==="w"?8:-8)]=null;
  if (p[1]==="k"&&Math.abs(mv.to-mv.from)===2){
    if (mv.to===62){b[61]=b[63];b[63]=null;}
    else if (mv.to===58){b[59]=b[56];b[56]=null;}
    else if (mv.to===6){b[5]=b[7];b[7]=null;}
    else if (mv.to===2){b[3]=b[0];b[0]=null;}
  }
  return b;
}
function chessKingSq(b,c){
  for (var j=0;j<64;j++) if (b[j]===c+"k") return j;
  return -1;
}
function chessLegal(st,i){
  var out=[], ps=chessPseudo(st,i), c=st.turn, e=chessOpp(c);
  for (var k=0;k<ps.length;k++){
    var nb=chessApply(st,ps[k]);
    if (!chessAttacked(nb,chessKingSq(nb,c),e)) out.push(ps[k]);
  }
  return out;
}
function chessAllLegal(st,c){
  var out=[];
  for (var i=0;i<64;i++){
    var p=st.b[i];
    if (p&&p[0]===c){
      var save=st.turn; st.turn=c;
      var ms=chessLegal(st,i);
      st.turn=save;
      out=out.concat(ms);
    }
  }
  return out;
}
function chessNext(st,mv){
  var nb=chessApply(st,mv);
  var cast={wk:st.cast.wk,wq:st.cast.wq,bk:st.cast.bk,bq:st.cast.bq};
  var p=st.b[mv.from];
  if (p==="wk"){cast.wk=0;cast.wq=0;}
  if (p==="bk"){cast.bk=0;cast.bq=0;}
  var rs={63:"wk",56:"wq",7:"bk",0:"bq"};
  if (rs[mv.from]) cast[rs[mv.from]]=0;
  if (rs[mv.to]) cast[rs[mv.to]]=0;
  var ep=-1;
  if (p[1]==="p"&&Math.abs(mv.to-mv.from)===16) ep=(mv.from+mv.to)/2;
  return {b:nb,turn:chessOpp(st.turn),cast:cast,ep:ep};
}
function chessStatus(st){
  var nonKing=[];
  for (var mi=0;mi<64;mi++){ var pp=st.b[mi]; if (pp && pp[1]!=="k") { nonKing.push(pp); } }
  if (!nonKing.length) return {over:true,result:"draw",check:false};
  if (nonKing.length===1 && (nonKing[0][1]==="n" || nonKing[0][1]==="b")) return {over:true,result:"draw",check:false};
  var moves=chessAllLegal(st,st.turn);
  var chk=chessAttacked(st.b,chessKingSq(st.b,st.turn),chessOpp(st.turn));
  if (!moves.length) return {over:true,result:chk?chessOpp(st.turn):"draw",check:chk};
  return {over:false,check:chk};
}

var chessSprites = {};
/* ---------- chess bot brain (minimax + alpha-beta + quiescence) ---------- */
var chessVal = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
var chessPST = {
p:[0,0,0,0,0,0,0,0,50,50,50,50,50,50,50,50,10,10,20,30,30,20,10,10,5,5,10,25,25,10,5,5,0,0,0,20,20,0,0,0,5,-5,-10,0,0,-10,-5,5,5,10,10,-20,-20,10,10,5,0,0,0,0,0,0,0,0],
n:[-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,0,0,0,-20,-40,-30,0,10,15,15,10,0,-30,-30,5,15,20,20,15,5,-30,-30,0,15,20,20,15,0,-30,-30,5,10,15,15,10,5,-30,-40,-20,0,5,5,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50],
b:[-20,-10,-10,-10,-10,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,10,10,5,0,-10,-10,5,5,10,10,5,5,-10,-10,0,10,10,10,10,0,-10,-10,10,10,10,10,10,10,-10,-10,5,0,0,0,0,5,-10,-20,-10,-10,-10,-10,-10,-10,-20],
r:[0,0,0,0,0,0,0,0,5,10,10,10,10,10,10,5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,0,0,0,5,5,0,0,0],
q:[-20,-10,-10,-5,-5,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,5,5,5,0,-10,-5,0,5,5,5,5,0,-5,0,0,5,5,5,5,0,-5,-10,5,5,5,5,5,0,-10,-10,0,5,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20],
k:[-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-20,-30,-30,-40,-40,-30,-30,-20,-10,-20,-20,-20,-20,-20,-20,-10,20,20,0,0,0,0,20,20,-30,-40,-40,-50,-50,-40,-40,-30]
};
function chessEvalAbs(b) {
  var s = 0;
  for (var i = 0; i < 64; i++) {
    var p = b[i];
    if (!p) { continue; }
    var sq = (p[0] === "w") ? i : (i ^ 56);
    var v = chessVal[p[1]] + chessPST[p[1]][sq];
    s += (p[0] === "w") ? v : -v;
  }
  return s;
}
function chessQuiesce(st, alpha, beta, ply) {
  var stand = ((st.turn === "w") ? 1 : -1) * chessEvalAbs(st.b);
  if (stand >= beta) { return beta; }
  if (stand > alpha) { alpha = stand; }
  if (ply >= 4) { return alpha; }
  var moves = chessAllLegal(st, st.turn);
  var caps = [];
  for (var i = 0; i < moves.length; i++) { if (st.b[moves[i].to]) { caps.push(moves[i]); } }
  caps.sort(function (a, b) { return chessVal[st.b[b.to][1]] - chessVal[st.b[a.to][1]]; });
  for (var j = 0; j < caps.length; j++) {
    var sc = -chessQuiesce(chessNext(st, caps[j]), -beta, -alpha, ply + 1);
    if (sc >= beta) { return beta; }
    if (sc > alpha) { alpha = sc; }
  }
  return alpha;
}
function chessSearch(st, depth, alpha, beta) {
  var moves = chessAllLegal(st, st.turn);
  if (!moves.length) {
    var kc = chessKingSq(st.b, st.turn);
    var inChk = kc >= 0 && chessAttacked(st.b, kc, chessOpp(st.turn));
    return inChk ? -100000 - depth : 0;
  }
  if (depth <= 0) { return chessQuiesce(st, alpha, beta, 0); }
  moves.sort(function (a, b) {
    return ((st.b[b.to] ? chessVal[st.b[b.to][1]] : 0) - (st.b[a.to] ? chessVal[st.b[a.to][1]] : 0));
  });
  var best = -Infinity;
  for (var i = 0; i < moves.length; i++) {
    var sc = -chessSearch(chessNext(st, moves[i]), depth - 1, -beta, -alpha);
    if (sc > best) { best = sc; }
    if (best > alpha) { alpha = best; }
    if (alpha >= beta) { break; }
  }
  return best;
}
function chessBotPick(st, color) {
  var moves = chessAllLegal(st, color);
  if (!moves.length) { return null; }
  for (var i = moves.length - 1; i > 0; i--) {
    var j = (Math.random() * (i + 1)) | 0;
    var t = moves[i]; moves[i] = moves[j]; moves[j] = t;
  }
  var best = moves[0], bestSc = -Infinity, alpha = -Infinity;
  for (var k = 0; k < moves.length; k++) {
    var sc = -chessSearch(chessNext(st, moves[k]), 2, -Infinity, -alpha);
    if (sc > bestSc) { bestSc = sc; best = moves[k]; }
    if (sc > alpha) { alpha = sc; }
  }
  return best;
}
/* ---------- chess.com-style board ---------- */
var chessLastMove = null;
var chessMode = null, chessState = null, chessMyColor = "w", chessSel = -1, chessTgts = [], chessThinking = false, chessThinkTimer = null;
function chessCaptured() {
  var start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  var w = { p: 0, n: 0, b: 0, r: 0, q: 0 }, b = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (var i = 0; i < 64; i++) {
    var p = chessState.b[i];
    if (!p || p[1] === "k") { continue; }
    if (p[0] === "w") { w[p[1]]++; } else { b[p[1]]++; }
  }
  var cw = [], cb = [];
  for (var t in start) {
    for (var k = 0; k < start[t] - b[t]; k++) { cw.push("w" + t); }
    for (var k2 = 0; k2 < start[t] - w[t]; k2++) { cb.push("b" + t); }
  }
  return { byWhite: cw, byBlack: cb };
}
function renderChess() {
  if (!chessSprites.wp) { loadSplit("chess-art.js", function () { renderChess(); }); }
  var board = document.getElementById("chess-board");
  board.innerHTML = "";
  var chessBw = Math.min(window.innerWidth * 0.94, window.innerHeight * 0.60, 512);
  board.style.width = chessBw + "px";
  var chessSqPx = ((chessBw - 6) / 8) + "px";
  var flip = (chessMyColor === "b");
  var stt = chessStatus(chessState);
  var chkSq = -1;
  if (stt.check) { chkSq = chessKingSq(chessState.b, chessState.turn); }
  for (var d = 0; d < 64; d++) {
    (function (d) {
      var i = flip ? 63 - d : d;
      var r = (i / 8) | 0, f = i % 8;
      var sq = document.createElement("button");
      sq.className = "chess-sq " + (((r + f) % 2) ? "dark" : "light");
      sq.style.width = chessSqPx;
      sq.style.height = chessSqPx;
      var coordColor = (((r + f) % 2) ? "#f0dcb4" : "#b58863");
      if (d >= 56) {
        var fl = document.createElement("span");
        fl.className = "chess-coord file";
        fl.textContent = "abcdefgh".charAt(f);
        fl.style.color = coordColor;
        sq.appendChild(fl);
      }
      if (d % 8 === 0) {
        var rk = document.createElement("span");
        rk.className = "chess-coord rank";
        rk.textContent = String(8 - r);
        rk.style.color = coordColor;
        sq.appendChild(rk);
      }
      var p = chessState.b[i];
      if (p && chessSprites[p]) {
        var im = document.createElement("img");
        im.src = chessSprites[p];
        im.className = "chess-piece";
        im.alt = p;
        sq.appendChild(im);
      }
      var isTgt = false, isCap = false;
      for (var k = 0; k < chessTgts.length; k++) {
        if (chessTgts[k].to === i) { isTgt = true; isCap = !!p; break; }
      }
      if (isTgt && !isCap) {
        var dot = document.createElement("span");
        dot.className = "chess-dot";
        dot.textContent = "•";
        sq.appendChild(dot);
      }
      if (isTgt && isCap) { sq.className += " tgtcap"; }
      if (chessLastMove && (i === chessLastMove.from || i === chessLastMove.to)) { sq.className += " lastmv"; }
      if (i === chessSel) { sq.className += " sel"; }
      if (i === chkSq) { sq.className += " incheck"; }
      sq.onclick = function () { chessTap(i); };
      board.appendChild(sq);
    })(d);
  }
  var cap = document.getElementById("chess-captured");
  if (cap) {
    cap.innerHTML = "";
    var c = chessCaptured();
    var line = document.createElement("div");
    line.style.fontSize = "13px";
    line.textContent = "captured by you: ";
    var mine = (chessMyColor === "w") ? c.byWhite : c.byBlack;
    var theirs = (chessMyColor === "w") ? c.byBlack : c.byWhite;
    for (var m1 = 0; m1 < mine.length; m1++) {
      var im1 = document.createElement("img");
      im1.src = chessSprites[mine[m1]];
      im1.className = "chess-cap";
      line.appendChild(im1);
    }
    cap.appendChild(line);
    var line2 = document.createElement("div");
    line2.style.fontSize = "13px";
    line2.textContent = "captured by opponent: ";
    for (var m2 = 0; m2 < theirs.length; m2++) {
      var im2 = document.createElement("img");
      im2.src = chessSprites[theirs[m2]];
      im2.className = "chess-cap";
      line2.appendChild(im2);
    }
    cap.appendChild(line2);
  }
}
function updateChessStatus() {
  var el = document.getElementById("chess-status");
  var stt = chessStatus(chessState);
  if (chessMode === "bot") {
    if (stt.over) {
      if (stt.result === "draw") { el.textContent = "draw."; }
      else if (stt.result === "w") { el.textContent = "you win! +10 xp"; }
      else { el.textContent = "bot wins."; }
      document.getElementById("chess-rematch-btn").className = "";
    } else {
      el.textContent = (chessState.turn === "w" ? "your move." : "bot is thinking...") + (stt.check ? " check!" : "");
    }
  }
}
function chessTap(i) {
  if (chessThinking || !chessState) { return; }
  var stt = chessStatus(chessState);
  if (stt.over) { return; }
  if (chessState.turn !== chessMyColor) { return; }
  for (var k = 0; k < chessTgts.length; k++) {
    if (chessTgts[k].to === i) { chessDoMove(chessTgts[k]); return; }
  }
  var p = chessState.b[i];
  if (p && p[0] === chessMyColor) {
    chessSel = i;
    chessTgts = chessLegal(chessState, i);
  } else {
    chessSel = -1;
    chessTgts = [];
  }
  renderChess();
}
function chessDoMove(mv) {
  if (chessMode === "puzzle") {
    // mate-in-one: apply locally, then judge the move. A mate solves the
    // puzzle (+10 xp the first time this puzzle is solved); anything else
    // resets to the start position so you can try again.
    chessState = chessNext(chessState, mv);
    chessLastMove = { from: mv.from, to: mv.to };
    chessSel = -1; chessTgts = [];
    renderChess();
    var pst = chessStatus(chessState);
    if (pst.over && pst.result === "w") {
      var solved = [];
      try { solved = (localStorage.getItem("mate1_solved") || "").split(",").filter(function (x) { return x !== ""; }); } catch (e) {}
      if (solved.indexOf(String(chessPuzzleIdx)) === -1) {
        solved.push(String(chessPuzzleIdx));
        try { localStorage.setItem("mate1_solved", solved.join(",")); } catch (e) {}
        grantXp(10, "mate1-" + chessPuzzleIdx, 0);
      }
      document.getElementById("chess-status").textContent = "checkmate! you solved it! +10 xp - tap next puzzle for another one.";
    } else {
      document.getElementById("chess-status").textContent = "not checkmate - try again!";
      var resetIdx = chessPuzzleIdx;
      setTimeout(function () {
        if (chessMode === "puzzle" && chessPuzzleIdx === resetIdx) {
          chessState = chessPuzzleState(resetIdx);
          chessSel = -1; chessTgts = []; chessLastMove = null;
          renderChess();
          document.getElementById("chess-status").textContent = chessPuzzleStatusText();
        }
      }, 900);
    }
    return;
  }
  if (chessMode === "bot") {
    chessState = chessNext(chessState, mv);
    chessLastMove = { from: mv.from, to: mv.to };
    chessSel = -1; chessTgts = [];
    renderChess(); updateChessStatus();
    var stt = chessStatus(chessState);
    if (stt.over) {
      if (stt.result === "w") { xpWinOnce("chess"); }
      return;
    }
    chessThinking = true;
    renderChess(); updateChessStatus();
    chessThinkTimer = setTimeout(function () {
      var bm = chessBotPick(chessState, "b");
      if (bm) {
        chessState = chessNext(chessState, bm);
        chessLastMove = { from: bm.from, to: bm.to };
      }
      chessThinking = false;
      chessSel = -1; chessTgts = [];
      renderChess(); updateChessStatus();
    }, 450);
  } else if (chessMode === "net") {
    var u = auth.currentUser;
    if (!u || !lobbyRef) { return; }
    lobbyRef.once("value", function (snap) {
      var L = snap.val();
      if (!L || L.status !== "playing" || L.turnUid !== u.uid) { return; }
      var st = chessDeser(L.state);
      if (!st.b[mv.from] || st.b[mv.from][0] !== st.turn) { return; }
      var legal = chessLegal(st, mv.from);
      var okM = null;
      for (var k = 0; k < legal.length; k++) { if (legal[k].to === mv.to) { okM = legal[k]; } }
      if (!okM) { return; }
      var ns = chessNext(st, okM);
      var other = (L.turnUid === (L.host && L.host.uid)) ? (L.guest && L.guest.uid) : (L.host && L.host.uid);
      var stt = chessStatus(ns);
      var upd = { state: chessSer(ns), turnUid: stt.over ? L.turnUid : other, updatedAt: Date.now(), lastFrom: mv.from, lastTo: mv.to };
      if (stt.over) {
        upd.status = "done";
        upd.winner = (stt.result === "draw") ? "draw" : u.uid;
        upd.winnerName = (stt.result === "draw") ? "draw" : displayName();
      }
      lobbyRef.update(upd);
    });
  }
}
/* ---------- mate in one puzzles (2026-11-25, suggestion #17) ----------
   Six positions, white to move, exactly one mating move each. Every
   position was verified against this file's own chess engine (node:
   suggestions-build/verify-puzzles.mjs) so there is exactly one solution.
   Local only: no Firebase game, no opponent. +10 xp the first time each
   puzzle is solved (grantXp key "mate1-<idx>"). */
var CHESS_PUZZLES = [
  { name: "back-rank rook", pieces: { g1: "wk", e1: "wr", g8: "bk", f7: "bp", g7: "bp", h7: "bp" } },
  { name: "queen + bishop", pieces: { g1: "wk", d5: "wq", c4: "wb", e8: "bk", d8: "bq", f7: "bp", g7: "bp", h7: "bp", f8: "bb" } },
  { name: "double rook", pieces: { g1: "wk", a1: "wr", h1: "wr", g8: "bk", f7: "bp", g7: "bp", h7: "bp" } },
  { name: "knight mate", pieces: { g1: "wk", g4: "wn", d6: "wp", d4: "wb", c7: "wb", e8: "bk", f7: "bp", f8: "bb" } },
  { name: "smothered mate", pieces: { g1: "wk", e5: "wn", h8: "bk", g7: "bp", h7: "bp", g8: "br" } },
  { name: "queen back-rank", pieces: { g1: "wk", d1: "wq", g6: "wp", h6: "wb", g8: "bk", f7: "bp", h7: "bp" } }
];
var chessPuzzleIdx = 0;
function chessPuzzleState(idx) {
  var pieces = CHESS_PUZZLES[idx].pieces;
  var b = [];
  for (var i = 0; i < 64; i++) { b.push(null); }
  for (var sq in pieces) {
    var f = sq.charCodeAt(0) - 97;
    var r = parseInt(sq[1], 10);
    b[(8 - r) * 8 + f] = pieces[sq];
  }
  return { b: b, turn: "w", cast: { wk: false, wq: false, bk: false, bq: false }, ep: -1 };
}
function chessPuzzleStatusText() {
  return "puzzle " + (chessPuzzleIdx + 1) + " of " + CHESS_PUZZLES.length + " (" + CHESS_PUZZLES[chessPuzzleIdx].name + ") - white to move, find the mate in one!";
}
function startMatePuzzle(idx) {
  gameMode = "bot";
  chessMode = "puzzle";
  chessPuzzleIdx = ((idx % CHESS_PUZZLES.length) + CHESS_PUZZLES.length) % CHESS_PUZZLES.length;
  chessState = chessPuzzleState(chessPuzzleIdx);
  chessMyColor = "w";
  chessSel = -1; chessTgts = []; chessThinking = false;
  chessLastMove = null;
  document.getElementById("chess-title").textContent = "mate in one";
  document.getElementById("chess-rematch-btn").className = "hidden";
  document.getElementById("chess-resign-btn").className = "hidden";
  document.getElementById("chess-next-puzzle-btn").className = "secondary";
  document.getElementById("chess-leave-btn").textContent = "quit";
  stopOpenGames();
  showScreen("chess-screen");
  renderChess();
  document.getElementById("chess-status").textContent = chessPuzzleStatusText();
}
document.getElementById("gm-puzzle-btn").onclick = function () { startMatePuzzle(0); };
document.getElementById("chess-next-puzzle-btn").onclick = function () { startMatePuzzle(chessPuzzleIdx + 1); };
function startChessBot() {
  gameXpGiven = false;
  gameMode = "bot";
  chessMode = "bot";
  chessMyColor = "w";
  chessState = chessNew();
  chessSel = -1; chessTgts = []; chessThinking = false;
  document.getElementById("chess-title").textContent = "chess vs bot";
  document.getElementById("chess-rematch-btn").className = "hidden";
  document.getElementById("chess-resign-btn").className = "hidden";
  document.getElementById("chess-leave-btn").textContent = "quit";
  stopOpenGames();
  showScreen("chess-screen");
  renderChess(); updateChessStatus();
}
function hostChessGame() {
  var u = auth.currentUser;
  if (!u) { return; }
  var now = Date.now();
  var ref = db.ref("gameLobbies").push();
  lobbyId = ref.key;
  try { ref.onDisconnect().remove(); } catch (e) {}
  ref.set({
    game: "chess",
    status: "waiting",
    host: { uid: u.uid, name: displayName() },
    guest: null,
    state: chessSer(chessNew()),
    turnUid: u.uid,
    winner: null,
    winnerName: null,
    createdAt: now,
    updatedAt: now
  });
  cleanupOwnWaitingLobbies(lobbyId);
  pingHostedGame("chess", lobbyId);
  enterChessNet();
}
function enterChessNet() {
  gameXpGiven = false;
  gameMode = "net";
  chessMode = "net";
  if (chessThinkTimer) { clearTimeout(chessThinkTimer); chessThinkTimer = null; }
  stopOpenGames();
  document.getElementById("chess-title").textContent = "chess online";
  document.getElementById("chess-rematch-btn").className = "hidden";
  document.getElementById("chess-resign-btn").className = "";
  document.getElementById("chess-leave-btn").textContent = "leave";
  if (lobbyRef) { lobbyRef.off(); }
  lobbyRef = db.ref("gameLobbies/" + lobbyId);
  lobbyRef.on("value", function (snap) { renderChessNet(snap.val()); });
  showScreen("chess-screen");
}
function renderChessNet(L) {
  if (!L) { chessLeave(true); enterGames(); return; }
  var me = myUid();
  if (L.status === "playing" && L.host && L.host.uid === me) { try { lobbyRef.onDisconnect().cancel(); } catch (e) {} }
  chessMyColor = (L.host && L.host.uid === me) ? "w" : "b";
  chessState = chessDeser(L.state);
  chessLastMove = (typeof L.lastFrom === "number") ? { from: L.lastFrom, to: L.lastTo } : null;
  chessSel = -1; chessTgts = [];
  renderChess();
  var el = document.getElementById("chess-status");
  if (L.status === "done") {
    if (L.winner === "draw") { el.textContent = "draw."; }
    else if (L.winner === me) { el.textContent = "you win! +10 xp"; xpWinOnce("chess"); }
    else { el.textContent = (L.winnerName || "opponent") + " wins!"; }
    document.getElementById("chess-rematch-btn").className = "";
    document.getElementById("chess-resign-btn").className = "hidden";
    return;
  }
  var stt = chessStatus(chessState);
  if (L.status === "waiting") { lobbyWaitingWatch(L); el.textContent = "waiting for opponent..."; }
  else if (L.status === "done" && L.leftUid && !stt.over) {
    if (L.winner === me) { el.textContent = "you win! +10 xp"; xpWinOnce("chess"); }
    else { el.textContent = (L.winnerName || "opponent") + " wins!"; }
    document.getElementById("chess-rematch-btn").className = "";
  }
  else if (stt.over) {
    document.getElementById("chess-resign-btn").className = "hidden";
    if (stt.result === "draw") { el.textContent = "draw."; }
    else {
      var iWon = (stt.result === chessMyColor);
      el.textContent = iWon ? "you win! +10 xp" : "you lose.";
      if (iWon) { xpWinOnce("chess"); }
    }
    document.getElementById("chess-rematch-btn").className = "";
  }
  else if (L.turnUid !== me) { el.textContent = "opponent's move..." + (stt.check ? " check!" : ""); }
  else { el.textContent = "your move." + (stt.check ? " check!" : ""); }
}
function chessLeave(silent) {
  if (lobbyRef) {
    var lref = lobbyRef;
    var u = auth.currentUser;
    lobbyRef.off(); lobbyRef = null;
    if (u && !silent) {
      lobbyLeaveCleanup(lref, u);
    }
  }
  lobbyId = null;
  chessMode = null;
  chessThinking = false;
  if (chessThinkTimer) { clearTimeout(chessThinkTimer); chessThinkTimer = null; }
  gameMode = null;
}

/* ---------- pictionary (multiplayer, countdown140) ----------
   Up to 8 players in one lobby. Data model (back-compatible):
   players: {uid: {name, order, joinedAt, left}} is the roster;
   host/guest are mirrors (guest = first non-host player, or a
   {uid:"lobby"} placeholder so old 2-player clients cannot hijack
   the lobby by joining as guest and auto-starting). state.scores
   is keyed by uid with h/g mirrors for old clients. state.drawerUid
   is the drawer (state.drawer keeps "h"/"g" when host/guest draws).
   8 rounds, drawer rotates through state.order. First correct
   guess wins the round (transaction, so races award once). */
var picWords = ("apple banana cat dog house car tree sun moon star fish bird boat plane train bike pizza cake rainbow mountain river beach snowman robot dragon castle pirate guitar piano drum soccer phone computer book chair table door window key hat shoe shirt ball kite balloon cloud rain snow flower leaf spider ant bee frog turtle shark whale crab elephant lion tiger bear monkey zebra owl snake mushroom cactus volcano island forest desert ghost witch zombie alien knight princess king queen clown doctor teacher farmer chef camera watch lamp mirror bridge tower tent flag crown sword shield anchor wheel rocket submarine taxi bus truck helmet boots coat glasses umbrella wallet coin dice cards chess checkers dominoes puzzle surfboard skateboard").split(" ");
var PIC_MAX = 8;
var PIC_ROUNDS = 8;
var picTimerInt = null;
var picRoundAdvancing = false;
var picAdvanceTimer = null;
var picPickTimer = null;
var picReconcileKey = "";
var picLobbyStartKey = "";
function picPlayers(L) {
  var list = [], seen = {};
  var map = (L && L.players) || {};
  Object.keys(map).forEach(function (uid) {
    var p = map[uid] || {};
    seen[uid] = 1;
    list.push({ uid: uid, name: p.name || "player", order: (typeof p.order === "number" ? p.order : 99),
                joinedAt: p.joinedAt || 0, left: !!p.left });
  });
  if (L && L.host && L.host.uid && !seen[L.host.uid]) {
    list.push({ uid: L.host.uid, name: L.host.name || "host", order: 0, joinedAt: 0, left: false });
  }
  if (L && L.guest && L.guest.uid && L.guest.uid !== "lobby" &&
      !(L.host && L.guest.uid === L.host.uid) && !seen[L.guest.uid]) {
    list.push({ uid: L.guest.uid, name: L.guest.name || "guest", order: 1, joinedAt: 0, left: false });
  }
  list.sort(function (a, b) {
    return (a.order - b.order) || (a.joinedAt - b.joinedAt) || (a.uid < b.uid ? -1 : 1);
  });
  return list;
}
function picActivePlayers(L) {
  return picPlayers(L).filter(function (p) { return !p.left; });
}
function picIsPlayer(L, uid) {
  if (!uid) { return false; }
  return picPlayers(L).some(function (p) { return p.uid === uid; });
}
function picPlayerName(L, uid) {
  var list = picPlayers(L);
  for (var i = 0; i < list.length; i++) { if (list[i].uid === uid) { return list[i].name; } }
  return "someone";
}
function picDrawerUid(L) {
  var st = (L && L.state) || {};
  if (st.drawerUid) { return st.drawerUid; }
  if (st.drawer === "h") { return L.host && L.host.uid; }
  if (st.drawer === "g") { return L.guest && L.guest.uid; }
  return st.drawer || null;
}
function picScoreOf(L, uid) {
  var sc = (L && L.state && L.state.scores) || {};
  if (typeof sc[uid] === "number") { return sc[uid]; }
  if (L.host && L.host.uid === uid && typeof sc.h === "number") { return sc.h; }
  if (L.guest && L.guest.uid === uid && typeof sc.g === "number") { return sc.g; }
  return 0;
}
/* normalize a lobby object in place (inside transactions): roster,
   host promotion, guest/score mirrors. Returns the object. */
function picEnsure(L) {
  if (!L.players) { L.players = {}; }
  picPlayers(L).forEach(function (p) {
    if (!L.players[p.uid]) {
      L.players[p.uid] = { name: p.name, order: p.order, joinedAt: p.joinedAt || Date.now(), left: !!p.left };
    }
  });
  if (!L.state) { L.state = { phase: "lobby", round: 0, scores: {} }; }
  if (!L.state.scores) { L.state.scores = {}; }
  var act = picActivePlayers(L);
  if (act.length && (!L.host || !act.some(function (p) { return p.uid === L.host.uid; }))) {
    L.host = { uid: act[0].uid, name: act[0].name }; /* host left: promote next player */
  }
  var guest = null;
  for (var i = 0; i < act.length; i++) {
    if (!L.host || act[i].uid !== L.host.uid) { guest = act[i]; break; }
  }
  L.guest = guest ? { uid: guest.uid, name: guest.name } : { uid: "lobby", name: "" };
  picPlayers(L).forEach(function (p) {
    if (typeof L.state.scores[p.uid] !== "number") { L.state.scores[p.uid] = picScoreOf(L, p.uid); }
  });
  L.state.scores.h = L.host ? picScoreOf(L, L.host.uid) : 0;
  L.state.scores.g = guest ? picScoreOf(L, guest.uid) : 0;
  if (L.state.drawerUid) {
    L.state.drawer = (L.host && L.state.drawerUid === L.host.uid) ? "h" :
      (guest && L.state.drawerUid === guest.uid) ? "g" : L.state.drawerUid;
  }
  return L;
}
function picNextDrawerUid(L) {
  var act = picActivePlayers(L);
  if (!act.length) { return null; }
  var order = ((L.state && L.state.order) || []).slice();
  act.forEach(function (p) { if (order.indexOf(p.uid) < 0) { order.push(p.uid); } });
  var round = (L.state && L.state.round) || 0;
  var prev = picDrawerUid(L);
  if (round <= 1 || !prev) {
    for (var i = 0; i < order.length; i++) {
      if (act.some(function (p) { return p.uid === order[i]; })) { return order[i]; }
    }
    return act[0].uid;
  }
  var idx = order.indexOf(prev);
  for (var k2 = 1; k2 <= order.length; k2++) {
    var cand = order[(idx + k2) % order.length];
    if (act.some(function (p) { return p.uid === cand; })) { return cand; }
  }
  return act[0].uid;
}
function picFinish(L) {
  var act = picActivePlayers(L);
  var pool = act.length ? act : picPlayers(L);
  var best = -1, winners = [];
  pool.forEach(function (p) {
    var sc = picScoreOf(L, p.uid);
    if (sc > best) { best = sc; winners = [p]; }
    else if (sc === best) { winners.push(p); }
  });
  L.status = "done";
  if (winners.length === 1) { L.winner = winners[0].uid; L.winnerName = winners[0].name; }
  else { L.winner = "draw"; L.winnerName = "draw"; }
  return L;
}
/* apply one player leaving; returns lobby, or null to delete it */
function picLeaveApply(L, uid) {
  picEnsure(L);
  if (!L.players[uid]) { return L; }
  L.quitUids = lobbyQuitUids(L, uid); /* quitting locks you out (countdown202) */
  L.players[uid].left = true;
  L.players[uid].leftAt = Date.now();
  L.leftUid = uid;
  var act = picActivePlayers(L);
  if (!act.length) { return null; }
  picEnsure(L); /* promotes a new host if the host left */
  if (L.status === "playing") {
    if (act.length < 2) { picFinish(L); }
    else if (picDrawerUid(L) === uid && L.state &&
             (L.state.phase === "pick" || L.state.phase === "draw")) {
      L.state.phase = "roundover";
      L.state.endedBy = "drawerleft";
      L.state.endsAt = 0;
    }
  }
  L.updatedAt = Date.now();
  return L;
}
function picLeaveTransaction(lref, u) {
  if (!lref || !u) { return; }
  lref.transaction(function (cur) {
    if (!cur || cur.game !== "pictionary") { return; }
    if (!picIsPlayer(cur, u.uid)) { return; }
    return picLeaveApply(cur, u.uid);
  });
}
/* a disconnect only marks players/<uid>/left (onDisconnect); the
   remaining clients reconcile host/drawer/game-over from that */
function picReconcile(L) {
  var me = myUid();
  if (!L || L.status === "done" || !lobbyRef || !me) { return; }
  var act = picActivePlayers(L);
  if (!act.some(function (p) { return p.uid === me; })) { return; }
  var st = L.state || {};
  var hostGone = !L.host || !act.some(function (p) { return p.uid === L.host.uid; });
  var drawerGone = L.status === "playing" && (st.phase === "pick" || st.phase === "draw") &&
    !act.some(function (p) { return p.uid === picDrawerUid(L); });
  var tooFew = L.status === "playing" && act.length < 2;
  if (!hostGone && !drawerGone && !tooFew) { return; }
  var key = lobbyId + "|" + L.status + "|" + (st.phase || "") + "|" + (st.round || 0) +
            "|" + (L.host && L.host.uid) + "|" + picDrawerUid(L) + "|" + act.length;
  if (key === picReconcileKey) { return; }
  picReconcileKey = key;
  lobbyRef.transaction(function (cur) {
    if (!cur || cur.game !== "pictionary" || cur.status === "done") { return; }
    picEnsure(cur);
    var a2 = picActivePlayers(cur);
    var changed = false;
    if (cur.status === "playing" && a2.length < 2) { picFinish(cur); changed = true; }
    else if (cur.status === "playing" && cur.state &&
             (cur.state.phase === "pick" || cur.state.phase === "draw") &&
             !a2.some(function (p) { return p.uid === picDrawerUid(cur); })) {
      cur.state.phase = "roundover"; cur.state.endedBy = "drawerleft"; cur.state.endsAt = 0;
      changed = true;
    }
    if (!changed && !hostGone) { return; }
    cur.updatedAt = Date.now();
    return cur;
  });
}
function hostPicGame() {
  var u = auth.currentUser;
  if (!u) { return; }
  var now = Date.now();
  var ref = db.ref("gameLobbies").push();
  lobbyId = ref.key;
  var players = {};
  players[u.uid] = { name: displayName(), order: 0, joinedAt: now, left: false };
  var scores = { h: 0, g: 0 };
  scores[u.uid] = 0;
  ref.set({
    game: "pictionary",
    status: "waiting",
    host: { uid: u.uid, name: displayName() },
    guest: { uid: "lobby", name: "" },
    players: players,
    state: { phase: "lobby", round: 0, drawer: "h", drawerUid: u.uid, order: [u.uid],
             word: "", choices: [], cells: "", scores: scores, endsAt: 0, pickEndsAt: 0 },
    turnUid: u.uid,
    winner: null,
    winnerName: null,
    createdAt: now,
    updatedAt: now
  });
  cleanupOwnWaitingLobbies(lobbyId);
  pingHostedGame("pictionary", lobbyId);
  enterPicNet();
}
function joinPicLobby(id) {
  var u = auth.currentUser;
  if (!u) { return; }
  db.ref("gameLobbies/" + id).transaction(function (cur) {
    if (!cur || cur.game !== "pictionary") { return; }
    if (cur.status !== "waiting" && cur.status !== "playing") { return; }
    if (cur.quitUids && cur.quitUids[u.uid]) { return; } /* quit = no rejoin (countdown202) */
    if (cur.status === "playing" && !(cur.players && cur.players[u.uid])) { return; } /* in-session: no new joins (countdown206) */
    picEnsure(cur);
    if (cur.players[u.uid]) {
      cur.players[u.uid].left = false;
      cur.players[u.uid].name = displayName();
    } else {
      if (picActivePlayers(cur).length >= PIC_MAX) { return; }
      var maxOrder = -1;
      picPlayers(cur).forEach(function (p) { if (p.order > maxOrder) { maxOrder = p.order; } });
      cur.players[u.uid] = { name: displayName(), order: maxOrder + 1, joinedAt: Date.now(), left: false };
      if (typeof cur.state.scores[u.uid] !== "number") { cur.state.scores[u.uid] = 0; }
    }
    picEnsure(cur);
    cur.updatedAt = Date.now();
    return cur;
  }, function (err, committed) {
    if (!err && committed) {
      lobbyId = id;
      enterPicNet();
    } else {
      flashNotice("that pictionary game already started, is full, gone, or you quit it - pick another!");
      db.ref("gameLobbies").once("value", function (snap) { renderOpenGames(snap.val()); });
    }
  });
}
function picStartGame() {
  if (!lobbyRef) { return; }
  var me = myUid();
  lobbyRef.transaction(function (cur) {
    if (!cur || cur.game !== "pictionary" || cur.status !== "waiting") { return; }
    picEnsure(cur);
    if (!cur.host || cur.host.uid !== me) { return; } /* host starts */
    var act = picActivePlayers(cur);
    if (act.length < 2) { return; }
    cur.status = "playing";
    cur.winner = null; cur.winnerName = null; cur.leftUid = null;
    cur.state = { phase: "lobby", round: 0, drawer: "h", drawerUid: cur.host.uid,
      order: act.map(function (p) { return p.uid; }),
      word: "", choices: [], cells: "", scores: {}, endsAt: 0, pickEndsAt: 0 };
    picEnsure(cur);
    cur.updatedAt = Date.now();
    return cur;
  }, function (err, committed) {
    if (!committed) { flashNotice("need at least 2 players to start!"); }
  });
}
function enterPicNet() {
  gameXpGiven = false;
  gameMode = "net";
  stopOpenGames();
  document.getElementById("pic-title").textContent = "pictionary online";
  if (lobbyRef) { lobbyRef.off(); }
  lobbyRef = db.ref("gameLobbies/" + lobbyId);
  var me = myUid();
  if (me) {
    /* disconnect marks me left; remaining players reconcile.
       (the old host onDisconnect().remove() would delete the whole
       multiplayer lobby when the host's connection dropped) */
    try { lobbyRef.child("players/" + me).onDisconnect().update({ left: true }); } catch (e) {}
    lobbyRef.transaction(function (cur) {
      if (!cur || cur.game !== "pictionary") { return; }
      if (cur.quitUids && cur.quitUids[me]) { return; } /* quit = no rejoin (countdown202) */
      picEnsure(cur);
      if (!cur.players[me]) { return; }
      cur.players[me].left = false;
      cur.players[me].name = displayName();
      picEnsure(cur);
      cur.updatedAt = Date.now();
      return cur;
    });
  }
  lobbyRef.on("value", function (snap) { renderPicNet(snap.val()); });
  showScreen("pic-screen");
  picSetupGrid();
}
/* pictionary drawing board: smooth canvas strokes (countdown139).
   Strokes sync in state/cells as "<768-char pixel fallback>|<strokes>"
   so older clients still see the pixel version; no rules change needed
   (gameLobbies has no size cap on state). Old cell-only drawings render
   as filled cells. Points are board coords 0..383 x 0..287, decimated,
   packed 3 base64 chars per point. */
var picCols = 32, picRows = 24;
var picW = 384, picH = 288;
var picCells = "";
var picStrokes = [];
var picLegacyCells = "";
var picLastPush = 0;
var picPainting = false;
var picPaintKind = ""; /* "touch" | "mouse": synthesized mouse events
   after a touch must not end a touch stroke (countdown201) */
var picDocBound = false;
var picTool = "pen";
var picBrush = 0; /* 0 = small (3px), 1 = big (9px) */
var picUndoStack = [];
var picStrokeBefore = null;
var picCurStroke = null;
var picLastRendered = null;
var picB64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function picBlankCells() {
  var n = picCols * picRows, s = "";
  for (var i = 0; i < n; i++) { s += "0"; }
  return s;
}
function picSetTool(t) {
  picTool = (t === "eraser") ? "eraser" : "pen";
  var p = document.getElementById("pic-pen-btn"), e = document.getElementById("pic-eraser-btn");
  if (p) { p.className = picTool === "pen" ? "mini sel" : "mini secondary"; }
  if (e) { e.className = picTool === "eraser" ? "mini sel" : "mini secondary"; }
}
function picCycleBrush() {
  picBrush = picBrush ? 0 : 1;
  var b = document.getElementById("pic-brush-btn");
  if (b) { b.textContent = picBrush ? "brush: big" : "brush: small"; }
}
function picEncodeStrokes(strokes) {
  var out = [];
  for (var i = 0; i < strokes.length; i++) {
    var st = strokes[i], enc = (st.t === "e" ? "e" : "p") + (st.b ? "1" : "0");
    for (var k = 0; k < st.pts.length; k++) {
      var v = st.pts[k][0] * picH + st.pts[k][1];
      enc += picB64.charAt((v >> 12) & 63) + picB64.charAt((v >> 6) & 63) + picB64.charAt(v & 63);
    }
    out.push(enc);
  }
  return out.join(";");
}
function picDecodeStrokes(str) {
  var strokes = [];
  if (!str) { return strokes; }
  var parts = String(str).split(";");
  for (var i = 0; i < parts.length && strokes.length < 300; i++) {
    var p = parts[i];
    if (p.length < 5) { continue; }
    var st = { t: p.charAt(0) === "e" ? "e" : "p", b: p.charAt(1) === "1" ? 1 : 0, pts: [] };
    for (var k = 2; k + 2 < p.length && st.pts.length < 2000; k += 3) {
      var v = (picB64.indexOf(p.charAt(k)) << 12) | (picB64.indexOf(p.charAt(k + 1)) << 6) |
              picB64.indexOf(p.charAt(k + 2));
      if (v < 0) { continue; }
      var x = Math.floor(v / picH), y = v % picH;
      if (x >= 0 && x < picW && y >= 0 && y < picH) { st.pts.push([x, y]); }
    }
    if (st.pts.length) { strokes.push(st); }
  }
  return strokes;
}
/* rasterize strokes to the old 32x24 grid for older clients */
function picRasterCells(strokes) {
  var cells = picBlankCells().split("");
  function mark(x, y, v, r) {
    var cx = Math.floor(x / 12), cy = Math.floor(y / 12);
    for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
      var gx = cx + dx, gy = cy + dy;
      if (gx >= 0 && gy >= 0 && gx < picCols && gy < picRows) { cells[gy * picCols + gx] = v; }
    }
  }
  for (var i = 0; i < strokes.length; i++) {
    var st = strokes[i], v = st.t === "e" ? "0" : "1", r = st.b ? 1 : 0;
    for (var k = 0; k < st.pts.length; k++) {
      var a = st.pts[k], b = st.pts[Math.min(k + 1, st.pts.length - 1)];
      var steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / 6));
      for (var s2 = 0; s2 <= steps; s2++) {
        mark(a[0] + (b[0] - a[0]) * s2 / steps, a[1] + (b[1] - a[1]) * s2 / steps, v, r);
      }
    }
  }
  return cells.join("");
}
function picSyncString() {
  if (!picStrokes.length && !picLegacyCells) { return ""; }
  return picRasterCells(picStrokes) + "|" + picEncodeStrokes(picStrokes);
}
function picCanvas() { return document.getElementById("pic-canvas"); }
function picDrawStroke(ctx, st, fromIdx) {
  ctx.strokeStyle = st.t === "e" ? "#ffffff" : "#111111";
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = st.b ? 9 : 3;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  var pts = st.pts;
  if (pts.length === 1) {
    ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], (st.b ? 4.5 : 1.5), 0, 6.2832); ctx.fill();
    return;
  }
  ctx.beginPath();
  var start = Math.max(0, (fromIdx || 1) - 1);
  ctx.moveTo(pts[start][0], pts[start][1]);
  for (var i = start + 1; i < pts.length; i++) { ctx.lineTo(pts[i][0], pts[i][1]); }
  ctx.stroke();
}
function picDrawAll() {
  var cv = picCanvas();
  if (!cv || !cv.getContext) { return; }
  var ctx = cv.getContext("2d");
  if (!ctx) { return; }
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, picW, picH);
  if (!picStrokes.length && picLegacyCells) {
    ctx.fillStyle = "#111111";
    for (var i = 0; i < picCols * picRows; i++) {
      if (picLegacyCells.charAt(i) === "1") {
        ctx.fillRect((i % picCols) * 12, Math.floor(i / picCols) * 12, 12, 12);
      }
    }
    return;
  }
  for (var k = 0; k < picStrokes.length; k++) { picDrawStroke(ctx, picStrokes[k], 1); }
}
function picPushCells() {
  if (!lobbyRef || !picCanDraw()) { return; }
  picCells = picSyncString();
  picLastRendered = picCells;
  lobbyRef.child("state/cells").set(picCells);
}
function picUndo() {
  if (!lobbyRef || !picCanDraw() || !picUndoStack.length) { return; }
  var prev = picUndoStack.pop();
  picApplySync(prev, true);
  picCells = prev;
  picLastRendered = prev;
  lobbyRef.child("state/cells").set(prev);
}
function picApplySync(str, force) {
  str = String(str || "");
  if (!force && str === picLastRendered) { return; }
  if (!force && picPainting) { return; }
  picLastRendered = str;
  picCells = str;
  var bar = str.indexOf("|");
  if (bar >= 0) {
    picStrokes = picDecodeStrokes(str.substring(bar + 1));
    picLegacyCells = "";
  } else if (/^[01]{768}$/.test(str)) {
    picStrokes = [];
    picLegacyCells = str;
  } else {
    picStrokes = [];
    picLegacyCells = "";
  }
  picDrawAll();
}
function picPointFromEvent(clientX, clientY) {
  var cv = picCanvas();
  if (!cv || !cv.getBoundingClientRect) { return null; }
  var r = cv.getBoundingClientRect();
  if (!r.width || !r.height) { return null; }
  var x = Math.round((clientX - r.left) * picW / r.width);
  var y = Math.round((clientY - r.top) * picH / r.height);
  x = Math.max(0, Math.min(picW - 1, x));
  y = Math.max(0, Math.min(picH - 1, y));
  return [x, y];
}
/* countdown201: Kindle may report the finger via changedTouches and
   pageX/pageY instead of touches/clientX. Returns {pt, inside}. */
function picEventPoint(e) {
  var t = (e.touches && e.touches[0]) ||
          (e.changedTouches && e.changedTouches[0]) || e;
  var cx = t.clientX, cy = t.clientY;
  if (cx === undefined || cx === null) {
    cx = (t.pageX || 0) - (window.pageXOffset || 0);
    cy = (t.pageY || 0) - (window.pageYOffset || 0);
  }
  var cv = picCanvas();
  var inside = false;
  if (cv && cv.getBoundingClientRect) {
    var r = cv.getBoundingClientRect();
    inside = cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  }
  return { pt: picPointFromEvent(cx, cy), inside: inside };
}
function picTotalPoints() {
  var n = 0;
  for (var i = 0; i < picStrokes.length; i++) { n += picStrokes[i].pts.length; }
  return n;
}
function picStrokeStart(pt, kind) {
  if (!picCanDraw() || !pt) { return; }
  if (picPainting) { return; } /* synthesized duplicate down */
  picPainting = true;
  picPaintKind = kind || "";
  picStrokeBefore = picSyncString();
  picLegacyCells = "";
  picCurStroke = { t: picTool === "eraser" ? "e" : "p", b: picBrush, pts: [pt] };
  picStrokes.push(picCurStroke);
  var cv = picCanvas();
  if (cv && cv.getContext) { picDrawStroke(cv.getContext("2d"), picCurStroke, 1); }
}
function picStrokeMove(pt) {
  if (!picPainting || !picCurStroke || !pt) { return; }
  var last = picCurStroke.pts[picCurStroke.pts.length - 1];
  var dx = pt[0] - last[0], dy = pt[1] - last[1];
  if (dx * dx + dy * dy < 9) { return; } /* decimate: min 3px steps */
  if (picTotalPoints() > 6000) { return; }
  picCurStroke.pts.push(pt);
  var cv = picCanvas();
  if (cv && cv.getContext) {
    picDrawStroke(cv.getContext("2d"), picCurStroke, picCurStroke.pts.length - 1);
  }
  var now = Date.now();
  if (now - picLastPush > 300) { picLastPush = now; picPushCells(); }
}
function picStrokeEnd(kind) {
  if (!picPainting) { return; }
  if (kind && picPaintKind && kind !== picPaintKind) { return; }
  picPainting = false;
  picPaintKind = "";
  picCurStroke = null;
  var nowStr = picSyncString();
  if (picStrokeBefore !== null && picStrokeBefore !== nowStr) {
    picUndoStack.push(picStrokeBefore);
    if (picUndoStack.length > 30) { picUndoStack.shift(); }
  }
  picStrokeBefore = null;
  picPushCells();
}
function picSetupGrid() {
  var grid = document.getElementById("pic-grid");
  if (!grid) { return; }
  grid.innerHTML = "";
  picStrokes = []; picLegacyCells = ""; picCells = "";
  picUndoStack = []; picLastRendered = null; picCurStroke = null;
  picSetTool("pen");
  if (picBrush) { picCycleBrush(); }
  grid.style.display = "block";
  grid.style.width = "auto";
  grid.style.border = "none";
  grid.style.background = "transparent";
  var cv = document.createElement("canvas");
  cv.id = "pic-canvas";
  cv.width = picW; cv.height = picH;
  cv.style.display = "block";
  cv.style.width = "100%";
  cv.style.maxWidth = "480px";
  cv.style.height = "auto";
  cv.style.margin = "0 auto";
  cv.style.border = "2px solid #111111";
  cv.style.background = "#ffffff";
  cv.style.touchAction = "none";
  cv.style.userSelect = "none";
  try { cv.style.webkitUserSelect = "none"; } catch (e) {}
  grid.appendChild(cv);
  picDrawAll();
  function down(e, kind) {
    picStrokeStart(picEventPoint(e).pt, kind);
    if (e.preventDefault) { try { e.preventDefault(); } catch (e2) {} }
  }
  function move(e, kind) {
    if (!picPainting) { return; }
    if (kind && picPaintKind && kind !== picPaintKind) { return; }
    picStrokeMove(picEventPoint(e).pt);
    if (e.preventDefault) { try { e.preventDefault(); } catch (e2) {} }
  }
  function bind(el, type, fn) {
    if (el.addEventListener) { el.addEventListener(type, fn, false); }
    else { el["on" + type] = fn; }
  }
  bind(cv, "mousedown", function (e) { down(e, "mouse"); });
  bind(cv, "mousemove", function (e) { move(e, "mouse"); });
  bind(cv, "touchstart", function (e) { down(e, "touch"); });
  bind(cv, "touchmove", function (e) { move(e, "touch"); });
  bind(cv, "touchend", function () { picStrokeEnd("touch"); });
  bind(cv, "touchcancel", function () { picStrokeEnd("touch"); });
  if (!picDocBound) {
    picDocBound = true;
    /* countdown201: document-level drag, the pattern flipbook uses
       because canvas-only touchmove does not drag on Kindle. The
       point is fed to the stroke here, not just preventDefaulted.
       A drag over the canvas (re)starts the stroke if the start was
       missed or ended early, so dragging always draws. */
    function docMove(e, kind) {
      if (!picCanDraw()) { return; }
      var ep = picEventPoint(e);
      if (!ep.pt) { return; }
      if (!picPainting) {
        if (!ep.inside) { return; }
        picStrokeStart(ep.pt, kind);
      } else if (kind && picPaintKind && kind !== picPaintKind) {
        return;
      } else {
        picStrokeMove(ep.pt);
      }
      if (e.preventDefault) { try { e.preventDefault(); } catch (e2) {} }
    }
    document.addEventListener("mouseup", function () { picStrokeEnd("mouse"); }, false);
    document.addEventListener("touchend", function () { picStrokeEnd("touch"); }, false);
    document.addEventListener("touchcancel", function () { picStrokeEnd("touch"); }, false);
    document.addEventListener("touchmove", function (e) { docMove(e, "touch"); }, false);
    document.addEventListener("mousemove", function (e) {
      if (picPainting) { docMove(e, "mouse"); }
    }, false);
  }
}
function picCanDraw() {
  return !!(picCur && picCur.phase === "draw" && picCurLobby &&
            picDrawerUid(picCurLobby) === myUid() &&
            picActivePlayers(picCurLobby).some(function (p) { return p.uid === myUid(); }));
}
var picCur = null;
var picCurLobby = null;
function picResetCells() {
  picCells = "";
  picStrokes = [];
  picLegacyCells = "";
  picUndoStack = [];
  picCurStroke = null;
  picLastRendered = "";
  picDrawAll();
}
function picRenderCells(cellStr) { picApplySync(cellStr || "", false); }
function picPickWords() {
  var pool = picWords.slice(), out = [];
  for (var i = 0; i < 3 && pool.length; i++) {
    out.push(pool.splice((Math.random() * pool.length) | 0, 1)[0]);
  }
  return out;
}
/* build the next round inside a transaction object; returns false
   when the match should finish instead */
function picNextRoundApply(cur, me) {
  var round = ((cur.state && cur.state.round) || 0) + 1;
  if (round > PIC_ROUNDS) { return false; }
  var scores = (cur.state && cur.state.scores) || {};
  var order = (cur.state && cur.state.order) || picActivePlayers(cur).map(function (p) { return p.uid; });
  cur.state = { phase: "pick", round: round, drawer: "", drawerUid: null, order: order,
    word: "", choices: [], cells: "", scores: scores, endsAt: 0,
    pickEndsAt: Date.now() + 30000, lastGuess: null, guessedBy: null, endedBy: null };
  cur.state.drawerUid = picNextDrawerUid({ host: cur.host, guest: cur.guest, players: cur.players,
    state: { round: round, order: order, drawerUid: picDrawerUid({ state: { drawerUid: cur.__prevDrawer } }) } });
  cur.state.choices = (cur.state.drawerUid === me) ? picPickWords() : [];
  picEnsure(cur);
  cur.updatedAt = Date.now();
  return true;
}
function picStartRound() {
  if (!lobbyRef) { return; }
  var me = myUid();
  lobbyRef.transaction(function (cur) {
    if (!cur || cur.game !== "pictionary" || cur.status !== "playing") { return; }
    var ph = cur.state && cur.state.phase;
    if (ph && ph !== "roundover" && ph !== "lobby") { return; }
    picEnsure(cur);
    if (picActivePlayers(cur).length < 2) { picFinish(cur); cur.updatedAt = Date.now(); return cur; }
    cur.__prevDrawer = picDrawerUid(cur);
    if (!picNextRoundApply(cur, me)) { picFinish(cur); }
    delete cur.__prevDrawer;
    return cur;
  });
}
function picChooseWord(w) {
  if (!lobbyRef) { return; }
  var me = myUid();
  lobbyRef.transaction(function (cur) {
    if (!cur || !cur.state || cur.state.phase !== "pick") { return; }
    if (picDrawerUid(cur) !== me) { return; }
    cur.state.phase = "draw";
    cur.state.word = w;
    cur.state.choices = [];
    cur.state.cells = "";
    cur.state.endsAt = Date.now() + 60000;
    cur.updatedAt = Date.now();
    return cur;
  });
}
function picGuess() {
  var inp = document.getElementById("pic-guess-input");
  var g = inp.value.replace(/^\s+|\s+$/g, "").toLowerCase();
  if (!g || !lobbyRef) { return; }
  var me = myUid();
  lobbyRef.once("value", function (snap) {
    var L = snap.val();
    if (!L || !L.state || L.state.phase !== "draw") { return; }
    if (picDrawerUid(L) === me) { return; }
    if (!picActivePlayers(L).some(function (p) { return p.uid === me; })) { return; }
    if (L.state.endsAt && Date.now() > L.state.endsAt) { return; }
    if (g !== String(L.state.word).toLowerCase()) {
      var ps = document.getElementById("pic-status");
      if (ps) { ps.textContent = "not quite... try again!"; }
      if (lobbyRef) {
        lobbyRef.child("state/lastGuess").set({ uid: me, name: displayName(), text: g.slice(0, 30), at: Date.now() });
      }
      return;
    }
    /* correct: transaction so only the first correct guess scores */
    lobbyRef.transaction(function (cur) {
      if (!cur || !cur.state || cur.state.phase !== "draw") { return; }
      if (picDrawerUid(cur) === me) { return; }
      if (cur.state.endsAt && Date.now() > cur.state.endsAt) { return; }
      if (g !== String(cur.state.word).toLowerCase()) { return; }
      picEnsure(cur);
      var drawer = picDrawerUid(cur);
      var frac = 1;
      if (cur.state.endsAt) { frac = Math.max(0, Math.min(1, (cur.state.endsAt - Date.now()) / 60000)); }
      cur.state.scores[me] = picScoreOf(cur, me) + 50 + Math.round(50 * frac);
      if (drawer && drawer !== me) {
        cur.state.scores[drawer] = picScoreOf(cur, drawer) + 25 + Math.round(25 * frac);
      }
      cur.state.phase = "roundover";
      cur.state.endedBy = "guessed";
      cur.state.guessedBy = me;
      picEnsure(cur);
      cur.updatedAt = Date.now();
      return cur;
    }, function (err, committed) {
      if (committed) { inp.value = ""; }
      else {
        var ps2 = document.getElementById("pic-status");
        if (ps2) { ps2.textContent = "someone got it first!"; }
      }
    });
  });
}
function picAdvance() {
  if (picRoundAdvancing || !lobbyRef) { return; }
  picRoundAdvancing = true;
  var me = myUid();
  picAdvanceTimer = setTimeout(function () {
    picRoundAdvancing = false;
    if (!lobbyRef) { return; }
    lobbyRef.transaction(function (cur) {
      if (!cur || cur.game !== "pictionary" || cur.status !== "playing") { return; }
      if (!cur.state || cur.state.phase !== "roundover") { return; }
      picEnsure(cur);
      if (picActivePlayers(cur).length < 2 || (cur.state.round || 0) >= PIC_ROUNDS) {
        picFinish(cur);
        cur.updatedAt = Date.now();
        return cur;
      }
      cur.__prevDrawer = picDrawerUid(cur);
      if (!picNextRoundApply(cur, me)) { picFinish(cur); }
      delete cur.__prevDrawer;
      return cur;
    });
  }, 4000);
}
function picTimeoutApply(kind) {
  if (!lobbyRef) { return; }
  lobbyRef.transaction(function (cur) {
    if (!cur || cur.game !== "pictionary" || cur.status !== "playing" || !cur.state) { return; }
    if (kind === "pick") {
      if (cur.state.phase !== "pick") { return; }
      var ch = (cur.state.choices && cur.state.choices.length) ? cur.state.choices : picPickWords();
      cur.state.phase = "draw";
      cur.state.word = ch[Math.floor(Math.random() * ch.length)];
      cur.state.choices = [];
      cur.state.cells = "";
      cur.state.endsAt = Date.now() + 60000;
    } else {
      if (cur.state.phase !== "draw") { return; }
      if (cur.state.endsAt && Date.now() < cur.state.endsAt) { return; }
      cur.state.phase = "roundover";
      cur.state.endedBy = "timeout";
    }
    cur.updatedAt = Date.now();
    return cur;
  });
}
function picRenderPlayers(L) {
  var box = document.getElementById("pic-players");
  var scores = document.getElementById("pic-scores");
  var act = picActivePlayers(L);
  var st = L.state || {};
  var drawer = picDrawerUid(L);
  var lines = picPlayers(L).map(function (p) {
    var tags = [];
    if (L.host && p.uid === L.host.uid) { tags.push("host"); }
    if (L.status === "playing" && p.uid === drawer && st.phase !== "lobby") { tags.push("drawing"); }
    if (p.left) { tags.push("left"); }
    return p.name + " - " + picScoreOf(L, p.uid) + (tags.length ? " (" + tags.join(", ") + ")" : "");
  });
  if (box) {
    box.textContent = "players (" + act.length + "/" + PIC_MAX + "): " + lines.join(" \u00b7 ");
  }
  if (scores) { scores.textContent = box ? "" : ("scores: " + lines.join(" \u00b7 ")); }
}
function renderPicNet(L) {
  picCurLobby = L;
  if (!L) { picCleanup(); enterGames(); return; }
  var me = myUid();
  var st = L.state || {};
  picCur = st;
  var status = document.getElementById("pic-status");
  var wordRow = document.getElementById("pic-word-row");
  var drawRow = document.getElementById("pic-draw-row");
  var guessRow = document.getElementById("pic-guess-row");
  var startBtn = document.getElementById("pic-start-btn");
  var lastGuess = document.getElementById("pic-last-guess");
  wordRow.className = "hidden";
  drawRow.className = "hidden";
  guessRow.className = "hidden";
  if (startBtn) { startBtn.className = "hidden"; }
  if (picTimerInt) { clearInterval(picTimerInt); picTimerInt = null; }
  if (picPickTimer) { clearTimeout(picPickTimer); picPickTimer = null; }
  document.getElementById("pic-timer").textContent = "";
  document.getElementById("pic-rematch-btn").className = "hidden";
  picRenderPlayers(L);
  if (lastGuess) {
    lastGuess.textContent = (st.lastGuess && st.phase === "draw")
      ? ("last guess: " + st.lastGuess.name + " guessed \u201c" + st.lastGuess.text + "\u201d") : "";
  }
  picReconcile(L);
  var act = picActivePlayers(L);
  var iAmActive = act.some(function (p) { return p.uid === me; });
  if (L.status === "waiting") {
    lobbyWaitingWatch(L);
    picResetCells();
    if (L.host && L.host.uid === me) {
      status.textContent = act.length < 2
        ? "waiting for players to join... (" + act.length + "/" + PIC_MAX + ")"
        : act.length + " players ready - tap start when everyone is in!";
      if (startBtn) {
        startBtn.className = "";
        startBtn.disabled = act.length < 2;
        startBtn.textContent = act.length < 2 ? "start game (need 2+ players)" : "start game";
      }
    } else {
      status.textContent = "waiting for " + ((L.host && L.host.name) || "the host") +
        " to start... (" + act.length + "/" + PIC_MAX + " players)";
    }
    return;
  }
  if (L.status === "playing" && (!st.phase || st.phase === "lobby")) {
    status.textContent = "starting...";
    var startKey = lobbyId + "|" + (st.round || 0) + "|" + L.status;
    if (iAmActive && startKey !== picLobbyStartKey) {
      picLobbyStartKey = startKey;
      picStartRound();
    }
    return;
  }
  if (L.status === "done") {
    if (L.winner === "draw") { status.textContent = "it's a draw!"; }
    else { status.textContent = (L.winner === me) ? "you win! +10 xp" : ((L.winnerName || "someone") + " wins!"); }
    if (L.winner === me) { xpWinOnce("pic"); }
    if (L.host && L.host.uid === me) {
      document.getElementById("pic-rematch-btn").className = "";
    } else {
      status.textContent += " waiting for the host to rematch...";
    }
    picRenderCells(st.cells || "");
    return;
  }
  var drawerUid = picDrawerUid(L);
  var drawerName = picPlayerName(L, drawerUid);
  var iDraw = (drawerUid === me);
  var roundLabel = "round " + (st.round || 1) + " of " + PIC_ROUNDS + " - ";
  if (st.phase === "pick") {
    if (iDraw) {
      status.textContent = roundLabel + "pick a word to draw:";
      wordRow.className = "";
      var box = document.getElementById("pic-word-choices");
      box.innerHTML = "";
      var ch = st.choices || [];
      if (!ch.length && lobbyRef) {
        ch = picPickWords();
        lobbyRef.child("state/choices").set(ch);
      }
      for (var i = 0; i < ch.length; i++) {
        (function (w) {
          var b = document.createElement("button");
          b.className = "mini";
          b.textContent = w;
          b.onclick = function () { picChooseWord(w); };
          box.appendChild(b);
        })(ch[i]);
      }
    } else {
      status.textContent = roundLabel + drawerName + " is picking a word...";
    }
    picResetCells();
    /* any active player runs the auto-pick so an idle/gone drawer
       cannot stall the lobby; the transaction commits once */
    if (lobbyRef && iAmActive) {
      var pickWait = st.pickEndsAt ? Math.max(1000, st.pickEndsAt - Date.now()) : 30000;
      picPickTimer = setTimeout(function () {
        picPickTimer = null;
        picTimeoutApply("pick");
      }, pickWait);
    }
  } else if (st.phase === "draw") {
    picRenderCells(st.cells || "");
    if (iDraw) {
      status.textContent = roundLabel + "draw: " + st.word;
      drawRow.className = "";
    } else {
      var blanks = "";
      for (var b2 = 0; b2 < String(st.word).length; b2++) { blanks += "_ "; }
      status.textContent = roundLabel + drawerName + " is drawing: " + blanks;
      if (iAmActive) { guessRow.className = ""; }
    }
    if (iAmActive) {
      picTimerInt = setInterval(function () {
        var left = Math.max(0, Math.round(((st.endsAt || 0) - Date.now()) / 1000));
        document.getElementById("pic-timer").textContent = left + "s left";
        if (left <= 0) {
          clearInterval(picTimerInt); picTimerInt = null;
          picTimeoutApply("draw");
        }
      }, 1000);
    }
  } else if (st.phase === "roundover") {
    picRenderCells(st.cells || "");
    if (st.endedBy === "drawerleft") {
      status.textContent = roundLabel + drawerName + " left - next round...";
    } else {
      status.textContent = roundLabel + "the word was: " + st.word +
        (st.endedBy === "timeout" ? " (time up!)"
          : " (" + picPlayerName(L, st.guessedBy) + " guessed it!)");
    }
    if (iAmActive) { picAdvance(); }
  }
}
function picCleanup() {
  if (picTimerInt) { clearInterval(picTimerInt); picTimerInt = null; }
  if (picPickTimer) { clearTimeout(picPickTimer); picPickTimer = null; }
  if (picAdvanceTimer) { clearTimeout(picAdvanceTimer); picAdvanceTimer = null; }
  picRoundAdvancing = false;
  picCur = null;
  picCurLobby = null;
  if (lobbyRef) {
    var lref = lobbyRef;
    var u = auth.currentUser;
    if (u) { try { lref.child("players/" + u.uid).onDisconnect().cancel(); } catch (e) {} }
    lobbyRef.off(); lobbyRef = null;
    if (u) { picLeaveTransaction(lref, u); }
  }
  lobbyId = null;
  gameMode = null;
}

var petSprites = {
  "cat": "split/art-18c4bb1fb0.png",
  "dog": "split/art-a1552d6fab.png",
  "frog": "split/art-c2be117e82.png",
  "penguin": "split/art-95cf28ad83.png",
  "dragon": "split/art-18bce0586b.png",
};
/* PET_ART: Tiny Pets pack by labitos (itch.io/labitos/tiny-pets), 64x64.
   idle + happy frame 1 of each pet's animation sheet. Embedded as data
   URLs like the November event art. NOT AI-generated. */
var PET_ART = {
  cat: { idle: "split/art-18c4bb1fb0.png", happy: "split/art-3a021358a6.png", sleep: "split/art-37b092d4f3.png", jump: "split/art-3a021358a6.png" },
  dog: { idle: "split/art-a1552d6fab.png", happy: "split/art-571dc769c4.png", sleep: "split/art-7ccf0e1e57.png", jump: "split/art-571dc769c4.png" },
  frog: { idle: "split/art-c2be117e82.png", happy: "split/art-de54a34348.png", sleep: "split/art-af7cf2ec0d.png", jump: "split/art-de54a34348.png" },
  penguin: { idle: "split/art-95cf28ad83.png", happy: "split/art-9b813acb12.png", sleep: "split/art-bd8c05d2d8.png", jump: "split/art-9b813acb12.png" },
  dragon: { idle: "split/art-18bce0586b.png", happy: "split/art-a52da280a5.png", sleep: "split/art-c07ad0ab63.png", jump: "split/art-a52da280a5.png" },
};
var petNames = { cat: "cat", dog: "dog", frog: "frog", penguin: "penguin", dragon: "dragon" };
/* hand-drawn 16x16 pixel maps -> data urls (same canvas approach as pfps) */
function pixelSprite(rows, palette) {
  var cv = document.createElement("canvas");
  cv.width = 16; cv.height = 16;
  var cx = cv.getContext("2d");
  for (var y = 0; y < 16; y++) {
    var row = rows[y] || "";
    for (var x = 0; x < 16; x++) {
      var ch = row.charAt(x);
      if (!ch || ch === ".") { continue; }
      cx.fillStyle = palette[ch] || "#000000";
      cx.fillRect(x, y, 1, 1);
    }
  }
  return cv.toDataURL("image/png");
}
var GHOST_ROWS = [
  ".....gggggg.....",
  "...gggggggggg...",
  "..gggggggggggg..",
  "..gggggggggggg..",
  "..ggkkggggkk gg..".replace(/ /g, ""),
  "..ggkkggggkk gg..".replace(/ /g, ""),
  "..gggggggggggg..",
  "..gggggKKggggg..",
  "..gggggggggggg..",
  "..gggggggggggg..",
  "..gggggggggggg..",
  "..gggggggggggg..",
  "..gggggggggggg..",
  "..ggg..gg..ggg..",
  "................",
  "................"
];
var TURKEY_ROWS = [
  "......bbbbb.....",
  "....bbbbbbbbb...",
  "...bbbbbbbbbbb..",
  "...bbbbbbbbbbb..",
  "...bbbbbbbbbbb..",
  "....bbbbbbbbb...",
  ".....bbbbbb.....",
  "......bbbb......",
  "......wwww......",
  "......wwww......",
  ".....wwwwww.....",
  ".....wwwwww.....",
  "....ww.ww.ww....",
  "................",
  "................",
  "................"
];
petSprites["ghost"] = pixelSprite(GHOST_ROWS, { g: "#e2e2e2", k: "#111111", K: "#111111" });
petSprites["turkeyleg"] = pixelSprite(TURKEY_ROWS, { b: "#a0622d", w: "#f5f5f5" });
petNames["ghost"] = "ghost";
petNames["turkeyleg"] = "turkey leg";

/* ---------- crossy roads (2026-12-22; dino removed remove-games91)
   Original text-glyph game. Local best score; +5 xp once a day
   for a good run (grantXp cooldown), so no farming. */
function dcEl(id) { return document.getElementById(id); }
function dcBest(key) { try { return parseInt(lsGet(key) || "0", 10) || 0; } catch (e) { return 0; } }
function dcSaveBest(key, v) { try { lsSet(key, String(v)); } catch (e) {} }

/* ----- crossy roads ----- */
var crossyTimer = null, crossyOver = true, crossyScore = 0;
var crossyX = 5, crossyRow = 0, crossyLanes = {};
var CROSSY_W = 11, CROSSY_VIEW = 9;
function crossyStop() { if (crossyTimer) { clearInterval(crossyTimer); crossyTimer = null; } }
function crossyLane(r) {
  if (crossyLanes[r]) { return crossyLanes[r]; }
  var lane;
  if (r <= 1) { lane = { type: "grass", trees: {} }; }
  else {
    var roll = Math.random(), prev = crossyLane(r - 1), prev2 = r >= 2 ? crossyLane(r - 2) : null;
    var type = roll < 0.38 ? "grass" : (roll < 0.72 ? "road" : "river");
    if (prev.type === type && prev2 && prev2.type === type && type !== "grass") { type = "grass"; }
    lane = { type: type, dir: Math.random() < 0.5 ? 1 : -1,
             speed: 1, off: Math.floor(Math.random() * 14), trees: {} };
    if (type === "grass") {
      for (var x = 0; x < CROSSY_W; x++) { if (Math.random() < 0.16) { lane.trees[x] = 1; } }
    }
  }
  crossyLanes[r] = lane;
  return lane;
}
function crossyMovers(r) {
  /* returns {x: glyph} for cars/logs on lane r at current offset */
  var lane = crossyLane(r), out = {}, span = CROSSY_W + 6, i, x;
  if (lane.type === "road") {
    for (i = 0; i < 3; i++) {
      x = ((lane.off + i * 5) % span) - 3;
      out[x] = "▬"; out[x + 1] = "▬";
    }
  } else if (lane.type === "river") {
    for (i = 0; i < 2; i++) {
      x = ((lane.off + i * 8) % span) - 3;
      out[x] = "═"; out[x + 1] = "═"; out[x + 2] = "═";
    }
  }
  return out;
}
function crossyRender() {
  var top = crossyRow + 5, out = [], r, x;
  for (r = top; r > top - CROSSY_VIEW; r--) {
    if (r < 0) { out.push(""); continue; }
    var lane = crossyLane(r), movers = crossyMovers(r), line = "";
    for (x = 0; x < CROSSY_W; x++) {
      var ch;
      if (r === crossyRow && x === crossyX) { ch = "♟"; }
      else if (movers[x]) { ch = movers[x]; }
      else if (lane.type === "river") { ch = "~"; }
      else if (lane.type === "road") { ch = (x % 2 === 0) ? "-" : "·"; }
      else if (lane.trees[x]) { ch = "♣"; }
      else { ch = ","; }
      line += ch + " ";
    }
    out.push(line);
  }
  dcEl("crossy-board").textContent = out.join("\n");
  dcEl("crossy-score").textContent = "score: " + crossyScore + "   best: " +
    Math.max(dcBest("readium_crossy_best"), crossyScore);
}
function crossyGameOver(why) {
  crossyOver = true; crossyStop();
  var best = dcBest("readium_crossy_best");
  if (crossyScore > best) { dcSaveBest("readium_crossy_best", crossyScore); best = crossyScore; }
  dcEl("crossy-msg").textContent = why + " score " + crossyScore + " - best " + best + ". tap new game!";
  try { recordBoardBest("crossy", best); } catch (eLB) {} /* leaderboards79 */
  if (crossyScore >= 10 && typeof grantXp === "function") { grantXp(5, "crossy", 86400000); }
  crossyRender();
}
function crossyCheck() {
  var lane = crossyLane(crossyRow), movers = crossyMovers(crossyRow);
  if (lane.type === "road" && movers[crossyX]) { crossyGameOver("splat! a car got you."); return false; }
  if (lane.type === "river" && !movers[crossyX]) { crossyGameOver("splash! you fell in."); return false; }
  return true;
}
function crossyTick() {
  var scr = dcEl("crossy-screen");
  if (!scr || scr.className === "hidden") { crossyStop(); return; }
  var span = CROSSY_W + 6;
  for (var r in crossyLanes) {
    var lane = crossyLanes[r];
    if (lane.type === "road" || lane.type === "river") {
      lane.off = ((lane.off + lane.dir) % span + span) % span;
    }
  }
  var lane2 = crossyLane(crossyRow);
  if (lane2.type === "river") {
    crossyX += lane2.dir;
    if (crossyX < 0 || crossyX >= CROSSY_W) { crossyGameOver("the log carried you away!"); return; }
  }
  if (!crossyCheck()) { return; }
  crossyRender();
}
function crossyMove(dx, dr) {
  if (crossyOver) { crossyNew(); return; }
  var nx = crossyX + dx, nr = crossyRow + dr;
  if (nx < 0 || nx >= CROSSY_W || nr < 0) { return; }
  var lane = crossyLane(nr);
  if (lane.type === "grass" && lane.trees[nx]) { return; }
  crossyX = nx; crossyRow = nr;
  if (crossyRow > crossyScore) { crossyScore = crossyRow; }
  if (!crossyCheck()) { return; }
  crossyRender();
}
function crossyNew() {
  crossyStop();
  crossyScore = 0; crossyX = 5; crossyRow = 0; crossyLanes = {}; crossyOver = false;
  crossyLane(0); crossyLane(1);
  dcEl("crossy-msg").textContent = "hop!";
  crossyRender();
  crossyTimer = setInterval(crossyTick, 450);
}
function enterCrossy() {
  showScreen("crossy-screen");
  if (crossyOver) { crossyScore = 0; crossyX = 5; crossyRow = 0; crossyLanes = {};
    crossyRender(); dcEl("crossy-msg").textContent = "tap new game, or hop up to start!"; }
  else if (!crossyTimer) { crossyTimer = setInterval(crossyTick, 450); }
}

/* ----- wiring ----- */
(function () {
  function on(id, fn) { var el = dcEl(id); if (el) { el.onclick = fn; } }
  on("crossy-up-btn", function () { crossyMove(0, 1); });
  on("crossy-down-btn", function () { crossyMove(0, -1); });
  on("crossy-left-btn", function () { crossyMove(-1, 0); });
  on("crossy-right-btn", function () { crossyMove(1, 0); });
  on("crossy-new-btn", crossyNew);
  on("crossy-back-btn", function () { crossyStop(); enterGames(); });
  document.addEventListener("keydown", function (e) {
    var cs = dcEl("crossy-screen");
    if (cs && cs.className !== "hidden") {
      if (e.key === "ArrowUp" || e.key === "w") { crossyMove(0, 1); e.preventDefault(); }
      else if (e.key === "ArrowDown" || e.key === "s") { crossyMove(0, -1); e.preventDefault(); }
      else if (e.key === "ArrowLeft" || e.key === "a") { crossyMove(-1, 0); e.preventDefault(); }
      else if (e.key === "ArrowRight" || e.key === "d") { crossyMove(1, 0); e.preventDefault(); }
    }
  });
})();
/* /crossy */

/* ----- one in a krillion (countdown154, clean-room) -----
   Rare-answer trivia: 7 prompts, one typed answer each. Answers are
   graded for fit + rarity in ONE call to the existing AI worker at the
   end of the dive (worker is rate-limited per minute). If the worker
   is unreachable or its reply cannot be parsed, an on-device bank of
   common answers grades instead and the results say so honestly.
   Own prompts and answer lists; no third-party game code or data. */
var KRILLION_TIERS = [
  { key: "plankton", label: "plankton", pts: 10 },
  { key: "tooclever", label: "too clever", pts: 15 },
  { key: "schooler", label: "schooler", pts: 30 },
  { key: "rare", label: "rare", pts: 60 },
  { key: "deepcut", label: "deep cut", pts: 85 },
  { key: "krillion", label: "one in a krillion", pts: 100 }
];
/* bank: [prompt, plankton[], schooler[], rare[], deep[]] - local fallback
   + calibration examples for the AI judge. */
var KRILLION_BANK = [
  ["name a bird", ["robin","eagle","penguin","owl","duck","chicken"], ["flamingo","peacock","ostrich","puffin","cardinal"], ["shoebill","kakapo","hoatzin","oilbird"], ["kagu","sunbittern","lyrebird"]],
  ["name a fruit", ["apple","banana","orange","grape","strawberry"], ["mango","pineapple","kiwi","peach","pear"], ["rambutan","dragon fruit","passion fruit","fig"], ["miracle fruit","soursop","ackee"]],
  ["name a color", ["red","blue","green","yellow","purple","pink"], ["turquoise","magenta","lavender","teal"], ["chartreuse","periwinkle","mauve"], ["glaucous","smaragdine","wenge"]],
  ["name a dog breed", ["labrador","golden retriever","poodle","bulldog","beagle"], ["corgi","husky","dachshund","dalmatian"], ["basenji","saluki","borzoi"], ["azawakh","mudi","lundehund"]],
  ["name a planet or moon", ["earth","mars","jupiter","saturn","the moon"], ["venus","mercury","neptune","uranus","europa"], ["titan","enceladus","triton","io"], ["mimas","hyperion","phoebe"]],
  ["name a musical instrument", ["piano","guitar","violin","drums","flute"], ["trumpet","cello","harp","clarinet","banjo"], ["oboe","bassoon","theremin","kalimba"], ["serpent","ondes martenot","glass harmonica"]],
  ["name a vegetable", ["carrot","potato","broccoli","corn","onion"], ["spinach","cauliflower","zucchini","eggplant"], ["artichoke","parsnip","kohlrabi","leek"], ["salsify","scorzonera","oca"]],
  ["name a country", ["usa","canada","mexico","france","england","japan"], ["brazil","egypt","india","australia","spain"], ["bhutan","estonia","uruguay","nepal"], ["kiribati","nauru","tuvalu","comoros"]],
  ["name a board game", ["monopoly","chess","checkers","clue","scrabble"], ["risk","catan","uno","sorry","life"], ["carcassonne","ticket to ride","pandemic"], ["agricola","brass birmingham","gloomhaven"]],
  ["name a sea creature", ["shark","whale","dolphin","octopus","jellyfish"], ["seahorse","stingray","lobster","squid"], ["anglerfish","mantis shrimp","narwhal"], ["dumbo octopus","vampire squid","yeti crab"]],
  ["name a flower", ["rose","tulip","daisy","sunflower","lily"], ["orchid","dahlia","peony","iris"], ["foxglove","hellebore","anemone"], ["corpse flower","ghost orchid","jade vine"]],
  ["name a sport", ["soccer","basketball","football","baseball","tennis"], ["volleyball","hockey","golf","swimming"], ["fencing","rowing","archery","curling"], ["sepak takraw","bandy","kabbadi"]],
  ["name a cheese", ["cheddar","mozzarella","parmesan","swiss","american"], ["brie","gouda","feta","provolone"], ["gruyere","manchego","halloumi"], ["casu marzu","epoisses","vacherin"]],
  ["name a tree", ["oak","pine","maple","apple tree","palm"], ["birch","willow","cedar","redwood"], ["baobab","jacaranda","ginkgo"], ["dragon blood tree","quiver tree","monkey puzzle"]],
  ["name a gemstone", ["diamond","ruby","emerald","sapphire","pearl"], ["amethyst","topaz","opal","garnet"], ["tourmaline","aquamarine","peridot"], ["painite","grandidierite","benitoite"]],
  ["name a breakfast food", ["pancakes","eggs","bacon","cereal","toast"], ["waffles","oatmeal","bagel","omelette"], ["shakshuka","congee","miso soup"], ["ful medames","ackee and saltfish","haggis"]],
  ["name a superhero", ["batman","superman","spiderman","iron man","hulk"], ["wonder woman","thor","flash","aquaman"], ["doctor strange","shazam","green lantern"], ["moon knight","squirrel girl","plastic man"]],
  ["name a car brand", ["ford","toyota","honda","tesla","chevrolet"], ["bmw","audi","subaru","mazda"], ["porsche","ferrari","lamborghini"], ["koenigsegg","pagani","rimac"]],
  ["name a kitchen tool", ["spoon","fork","knife","spatula","whisk"], ["ladle","tongs","peeler","grater"], ["mandoline","zester","mortar"], ["spurtle","chinois","melon baller"]],
  ["name a dinosaur", ["t rex","triceratops","stegosaurus","velociraptor","brontosaurus"], ["spinosaurus","ankylosaurus","pterodactyl"], ["therizinosaurus","deinonychus","gallimimus"], ["microraptor","yi qi","concavenator"]],
  ["name a language", ["english","spanish","french","german","chinese"], ["japanese","italian","portuguese","korean"], ["swahili","finnish","vietnamese","arabic"], ["basque","quechua","sami","ainu"]],
  ["name a candy", ["skittles","m&ms","snickers","twix","gummy bears"], ["sour patch kids","twizzlers","nerds","jolly rancher"], ["turkish delight","marzipan","rock candy"], ["salmiakki","violet crumble","peanut brittle"]],
  ["name a hat", ["baseball cap","cowboy hat","beanie","top hat","crown"], ["fedora","beret","sun hat","helmet"], ["bowler","deerstalker","fez"], ["tricorne","pork pie","homburg"]],
  ["name a river", ["mississippi","nile","amazon","colorado","ohio"], ["danube","thames","yukon","columbia"], ["mekong","zambezi","ganges"], ["irrawaddy","lena","ob"]],
  ["name a dance", ["ballet","hip hop","salsa","tango","waltz"], ["tap","jazz","breakdancing","swing"], ["flamenco","hula","capoeira"], ["kathakali","butoh","morris dance"]],
  ["name a metal", ["iron","gold","silver","copper","aluminum"], ["tin","lead","zinc","nickel","titanium"], ["platinum","tungsten","chromium"], ["osmium","iridium","rhodium"]],
  ["name a pizza topping", ["pepperoni","cheese","sausage","mushroom","onion"], ["pineapple","bacon","olive","pepper"], ["anchovy","artichoke","prosciutto"], ["fig","pear","squid ink"]],
  ["name a constellation", ["orion","ursa major","cassiopeia","leo","gemini"], ["scorpius","taurus","pegasus","lyra"], ["cygnus","aquila","perseus"], ["antlia","caelum","pictor"]],
  ["name a soup", ["tomato soup","chicken noodle","clam chowder","miso","ramen"], ["minestrone","lentil","potato leek","pho"], ["borscht","gumbo","tom yum"], ["avgolemono","sopa de lima","ribollita"]],
  ["name a shoe type", ["sneakers","boots","sandals","heels","flip flops"], ["loafers","cleats","slippers","moccasins"], ["espadrilles","oxfords","brogues"], ["geta","poulaines","winklepickers"]],
  ["name a weather word", ["rain","snow","sunny","cloudy","storm"], ["hail","fog","thunder","lightning","windy"], ["sleet","drizzle","monsoon"], ["graupel","virga","haboob"]],
  ["name a job", ["teacher","doctor","firefighter","chef","farmer"], ["electrician","plumber","librarian","pilot"], ["cartographer","beekeeper","blacksmith"], ["falconer","cooper","farrier"]],
  ["name a shape", ["circle","square","triangle","rectangle","star"], ["hexagon","pentagon","oval","diamond"], ["octagon","trapezoid","crescent"], ["dodecagon","enneagon","rhombus"]],
  ["name a board game piece or card game", ["poker","uno","go fish","war","solitaire"], ["hearts","spades","rummy","blackjack"], ["cribbage","euchre","canasta"], ["piquet","bezique","skat"]],
  ["name an island", ["hawaii","cuba","iceland","madagascar","sicily"], ["bali","jamaica","greenland","tasmania"], ["galapagos","faroe","azores"], ["socotra","svalbard","tristan da cunha"]]
];
var krillionState = null; /* {mode, prompts:[bankIdx], answers:[], at} */
function krillionNorm(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(the|a|an)\b/g, " ").replace(/\s+/g, " ").replace(/^ | $/g, "");
}
function krillionTier(key) {
  for (var i = 0; i < KRILLION_TIERS.length; i++) {
    if (KRILLION_TIERS[i].key === key) { return KRILLION_TIERS[i]; }
  }
  return KRILLION_TIERS[0];
}
function krillionLocalGrade(bankIdx, answer) {
  var a = krillionNorm(answer), bank = KRILLION_BANK[bankIdx];
  if (!a) { return { valid: false, tier: "plankton", why: "no answer" }; }
  var lists = ["plankton", "schooler", "rare", "deepcut"];
  for (var li = 0; li < lists.length; li++) {
    var list = bank[li + 1] || [];
    for (var i = 0; i < list.length; i++) {
      if (krillionNorm(list[i]) === a) { return { valid: true, tier: lists[li], why: "graded on this device" }; }
    }
  }
  /* unknown to the bank: a real-looking specific answer gets schooler,
     never the top tiers - only the AI judge can award those. */
  if (a.length >= 3 && a.split(" ").length <= 4) {
    return { valid: true, tier: "schooler", why: "graded on this device (not in the answer bank)" };
  }
  return { valid: false, tier: "plankton", why: "too vague" };
}
function krillionRating(total) {
  if (total >= 450) { return "one in a krillion"; }
  if (total >= 351) { return "deep cut"; }
  if (total >= 251) { return "rare"; }
  if (total >= 151) { return "schooler"; }
  return "plankton";
}
function krillionEditDist(a, b) {
  var m = a.length, n = b.length, prev = [], cur = [], i, j;
  for (j = 0; j <= n; j++) { prev[j] = j; }
  for (i = 1; i <= m; i++) {
    cur[0] = i;
    for (j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    var t = prev; prev = cur; cur = t;
  }
  return prev[n];
}
function krillionAutocorrect(bankIdx, answer) {
  var a = krillionNorm(answer), bank = KRILLION_BANK[bankIdx], best = null, bestD = 99;
  if (a.length < 4) { return null; }
  for (var li = 1; li <= 4; li++) {
    var list = bank[li] || [];
    for (var i = 0; i < list.length; i++) {
      var cand = krillionNorm(list[i]);
      if (cand === a) { return null; } /* exact: no correction */
      var d = krillionEditDist(a, cand);
      if (d < bestD) { bestD = d; best = list[i]; }
    }
  }
  var allowed = a.length >= 8 ? 2 : 1;
  return bestD <= allowed ? best : null;
}
function krillionRecognised(answer) {
  var a = krillionNorm(answer);
  if (a.length < 2) { return false; }
  if (!/[aeiouy]/.test(a) && a.length > 3) { return false; } /* gibberish */
  return true;
}
function krillionSeededPick(seedStr, count) {
  var h = 2166136261, i;
  for (i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
  var idx = [], pool = [];
  for (i = 0; i < KRILLION_BANK.length; i++) { pool.push(i); }
  while (idx.length < count && pool.length) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0;
    idx.push(pool.splice(h % pool.length, 1)[0]);
  }
  return idx;
}
function krillionToday() {
  var now = new Date(), y = now.getUTCFullYear();
  function nthSunday(month, n) { var d = new Date(Date.UTC(y, month, 1)); return 1 + ((7 - d.getUTCDay()) % 7) + (n - 1) * 7; }
  var dstStart = Date.UTC(y, 2, nthSunday(2, 2), 7), dstEnd = Date.UTC(y, 10, nthSunday(10, 1), 6);
  var offset = (now.getTime() >= dstStart && now.getTime() < dstEnd) ? 4 : 5; /* midnight eastern */
  var c = new Date(now.getTime() - offset * 3600000);
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  return c.getUTCFullYear() + "-" + pad(c.getUTCMonth() + 1) + "-" + pad(c.getUTCDate());
}
function krillionLoad() {
  try { return JSON.parse(lsGet("readium_krillion") || "null") || {}; } catch (e) { return {}; }
}
function krillionSave(o) { try { lsSet("readium_krillion", JSON.stringify(o)); } catch (e) {} }
function krillionStatus() {
  var save = krillionLoad(), today = krillionToday();
  var bits = [];
  if (save.best) { bits.push("best dive: " + save.best + " pts"); }
  if (save.streak) { bits.push("daily streak: " + save.streak + (save.streak === 1 ? " day" : " days")); }
  bits.push(save.dailyDate === today ? "today's dive is done - endless and archive dives any time! new dive at midnight eastern." : "today's dive is ready! new dive at midnight eastern.");
  dcEl("krillion-status").textContent = bits.join(" - ");
  dcEl("krillion-daily-btn").disabled = (save.dailyDate === today);
}
function enterKrillion() {
  showScreen("krillion-screen");
  if (!krillionState) {
    dcEl("krillion-play").className = "hidden";
    dcEl("krillion-results").className = "hidden";
  }
  krillionStatus();
}
function krillionStart(mode, archiveDate) {
  var prompts;
  if (mode === "daily") { prompts = krillionSeededPick("krillion-" + krillionToday(), 7); }
  else if (mode === "archive") { prompts = krillionSeededPick("krillion-" + archiveDate, 7); }
  else { mode = "endless"; prompts = krillionSeededPick("krillion-endless-" + Date.now() + "-" + Math.random(), 7); }
  krillionClearTimer();
  krillionState = { mode: mode, archiveDate: archiveDate || "", prompts: prompts, answers: [], at: 0,
    phase: "read", deadline: 0, timerId: null, pendingFix: null };
  dcEl("krillion-results").className = "hidden";
  dcEl("krillion-play").className = "";
  krillionRenderPrompt();
}
function krillionClearTimer() {
  if (krillionState && krillionState.timerId) { clearInterval(krillionState.timerId); krillionState.timerId = null; }
}
function krillionTimerTick() {
  var st = krillionState; if (!st) { return; }
  var left = Math.ceil((st.deadline - Date.now()) / 1000);
  if (left <= 0) {
    if (st.phase === "read") {
      st.phase = "answer"; st.deadline = Date.now() + 25000;
      dcEl("krillion-input").disabled = false;
      dcEl("krillion-msg").textContent = "rarer is better. one answer only!";
      try { dcEl("krillion-input").focus(); } catch (e) {}
      left = 25;
    } else {
      krillionAnswer(true); return; /* time up: a miss, 0 pts */
    }
  }
  dcEl("krillion-timer").textContent = st.phase === "read"
    ? "read the prompt... " + left : left + " seconds";
}
function krillionRenderPrompt() {
  var st = krillionState;
  var modeLabel = st.mode === "daily" ? "daily dive" : st.mode === "archive" ? "archive dive " + st.archiveDate : "endless dive";
  dcEl("krillion-round").textContent = modeLabel + " - prompt " + (st.at + 1) + " of 7";
  dcEl("krillion-prompt").textContent = KRILLION_BANK[st.prompts[st.at]][0];
  var inp = dcEl("krillion-input"); inp.value = ""; inp.disabled = true;
  st.pendingFix = null; st.phase = "read"; st.deadline = Date.now() + 3000;
  dcEl("krillion-msg").textContent = "get ready...";
  var so = dcEl("krillion-so-far"); so.innerHTML = "";
  for (var i = 0; i < st.answers.length; i++) {
    var p = document.createElement("p");
    p.style.cssText = "font-size:15px;margin:2px 0;color:#555555";
    var sink = "";
    if (st.answers[i]) {
      var lg = krillionLocalGrade(st.prompts[i], st.answers[i]);
      sink = lg.why === "graded on this device" ? " - " + krillionTier(lg.tier).label + " (" + krillionTier(lg.tier).pts + " pts, -" + (krillionTier(lg.tier).pts * 10) + " m)" : " - the judge decides";
    }
    p.textContent = (i + 1) + ". " + (st.answers[i] || "(missed)") + sink;
    so.appendChild(p);
  }
  krillionClearTimer();
  st.timerId = setInterval(krillionTimerTick, 250);
  krillionTimerTick();
}
function krillionAnswer(skip) {
  var st = krillionState; if (!st) { return; }
  if (!skip && st.phase === "read") { return; }
  var val = skip ? "" : dcEl("krillion-input").value.replace(/^\s+|\s+$/g, "").slice(0, 60);
  if (!skip && !val) { dcEl("krillion-msg").textContent = "type an answer, or tap skip."; return; }
  if (!skip && st.pendingFix && krillionNorm(val) === st.pendingFix.from) {
    val = st.pendingFix.to; st.pendingFix = null;
  } else if (!skip) {
    if (!krillionRecognised(val)) {
      dcEl("krillion-msg").textContent = "not recognised - try again, the clock is running!";
      return;
    }
    var fix = krillionAutocorrect(st.prompts[st.at], val);
    if (fix) {
      st.pendingFix = { from: krillionNorm(val), to: fix };
      dcEl("krillion-msg").textContent = "did you mean \"" + fix + "\"? tap answer again to use it, or edit it.";
      return;
    }
  }
  if (val && typeof censor === "function") { val = censor(val); }
  krillionClearTimer();
  st.answers.push(val); st.at++;
  if (st.at >= 7) { krillionGrade(); } else { krillionRenderPrompt(); }
}
function krillionAiGrade(st, done) {
  /* one worker call for the whole dive. signed-in only, like the assistant. */
  if (typeof myUid !== "function" || !myUid()) { done(null); return; }
  var lines = [];
  for (var i = 0; i < 7; i++) {
    var bank = KRILLION_BANK[st.prompts[i]];
    lines.push((i + 1) + ". prompt: " + bank[0] + " | answer: " + (st.answers[i] || "(skipped)") +
      " | obvious examples: " + bank[1].slice(0, 3).join(", ") +
      " | uncommon examples: " + bank[3].slice(0, 2).join(", "));
  }
  var prompt = "You are the judge for a rare-answer trivia game for teens. For each numbered prompt and answer, " +
    "decide if the answer truly fits the prompt and is a real, specific thing (not made up, not several things at once, not just repeating the prompt). " +
    "Grade rarity by how few people would think of it: plankton = the obvious answer almost everyone gives; " +
    "tooclever = the go-to obscure pick that is not actually that obscure, the one everyone who tries to be clever lands on; schooler = a solid but known pick; rare = genuinely uncommon; " +
    "deepcut = true obscurity most people have never heard of; krillion = the prompt's gem, picked for fun factor as much as rarity - the most satisfying obscure answer, not merely the most obscure one. " +
    "Be strict: common answers are plankton even if correct, and only award deepcut or krillion to answers that are both real and truly obscure. " +
    "Skipped or non-fitting answers are valid:false. Reply with ONLY a JSON array of 7 objects like " +
    "[{\"valid\":true,\"tier\":\"rare\",\"why\":\"short reason\"}] using tiers plankton, tooclever, schooler, rare, deepcut, krillion. No other text.\n" +
    lines.join("\n");
  var xhr = new XMLHttpRequest();
  var finished = false;
  function finish(v) { if (!finished) { finished = true; done(v); } }
  try { xhr.timeout = 30000; } catch (eT) {}
  xhr.open("POST", "https://readium-ai.mshendrickson11.workers.dev/chat", true);
  xhr.setRequestHeader("Content-Type", "application/json");
  xhr.onreadystatechange = function () {
    if (xhr.readyState !== 4) { return; }
    var reply = "";
    try { reply = (JSON.parse(xhr.responseText || "{}") || {}).reply || ""; } catch (e) {}
    if (xhr.status < 200 || xhr.status >= 300 || !reply) { finish(null); return; }
    var m = reply.match(/\[[\s\S]*\]/);
    if (!m) { finish(null); return; }
    var arr = null;
    try { arr = JSON.parse(m[0]); } catch (e2) {}
    if (!arr || arr.length !== 7) { finish(null); return; }
    var out = [];
    for (var j = 0; j < 7; j++) {
      var r = arr[j] || {};
      out.push({ valid: !!r.valid, tier: krillionTier(String(r.tier || "")).key,
        why: String(r.why || "").slice(0, 90) });
    }
    finish(out);
  };
  xhr.onerror = function () { finish(null); };
  xhr.ontimeout = function () { finish(null); };
  xhr.send(JSON.stringify({ messages: [{ role: "user", content: prompt }] }));
}
function krillionGrade() {
  var st = krillionState;
  dcEl("krillion-play").className = "hidden";
  var box = dcEl("krillion-results");
  box.className = ""; box.innerHTML = "<p style=\"font-size:18px;font-weight:bold\">grading your dive...</p>";
  krillionAiGrade(st, function (aiGrades) {
    var grades = aiGrades, gradedBy = "graded by the judge";
    if (!grades) {
      grades = [];
      for (var i = 0; i < 7; i++) { grades.push(krillionLocalGrade(st.prompts[i], st.answers[i])); }
      gradedBy = "the judge could not be reached, so these were graded on this device - top tiers need the judge";
    }
    krillionShowResults(st, grades, gradedBy);
  });
}
function krillionShowResults(st, grades, gradedBy) {
  var total = 0, rows = [], i;
  for (i = 0; i < 7; i++) {
    var gr = grades[i], tier = krillionTier(gr.tier);
    var pts = (gr.valid && st.answers[i]) ? tier.pts : 0;
    total += pts;
    rows.push({ prompt: KRILLION_BANK[st.prompts[i]][0], answer: st.answers[i] || "(skipped)",
      label: pts ? tier.label : "missed", pts: pts, why: gr.why || "" });
  }
  var save = krillionLoad(), today = krillionToday();
  if (st.mode !== "archive" && total > (save.best || 0)) { save.best = total; }
  if (st.mode === "daily" && save.dailyDate !== today) {
    var tp = today.split("-"), yesterday = new Date(Date.UTC(+tp[0], +tp[1] - 1, +tp[2]) - 86400000);
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    var yStr = yesterday.getUTCFullYear() + "-" + pad(yesterday.getUTCMonth() + 1) + "-" + pad(yesterday.getUTCDate());
    save.streak = (save.dailyDate === yStr || save.streakDate === yStr) ? (save.streak || 0) + 1 : 1;
    save.dailyDate = today; save.dailyScore = total;
    if (typeof grantXp === "function") {
      grantXp(Math.max(1, Math.min(7, Math.floor(total / 100))), "krillion-daily", 86400000);
    }
  }
  krillionSave(save);
  try { if (typeof recordBoardBest === "function") { recordBoardBest("krillion", save.best || total); } } catch (eLB) {}
  var box = dcEl("krillion-results"); box.innerHTML = "";
  var head = document.createElement("p");
  head.style.cssText = "font-size:22px;font-weight:bold;margin:10px 0 2px 0";
  head.textContent = total + " pts - " + (total * 10) + " m deep - " + krillionRating(total);
  box.appendChild(head);
  var sub = document.createElement("p");
  sub.style.cssText = "font-size:15px;margin:2px 0 10px 0";
  var depth = total * 10;
  var landmark = depth >= 7000 ? "the trench floor!" : depth >= 1000 ? "past the midnight zone" : depth >= 200 ? "past where most sunlight stops" : "still in the sunlit shallows";
  sub.textContent = gradedBy + ". " + landmark + " best dive: " + (save.best || total) + " pts of 700.";
  box.appendChild(sub);
  for (i = 0; i < rows.length; i++) {
    var p = document.createElement("p");
    p.style.cssText = "font-size:17px;margin:6px 0;border:2px solid #191a17;padding:8px";
    p.textContent = rows[i].prompt + " - \"" + rows[i].answer + "\" - " + rows[i].label +
      " (" + rows[i].pts + " pts)" + (rows[i].why ? " - " + rows[i].why : "");
    box.appendChild(p);
  }
  krillionState = null;
  krillionStatus();
}
/* ----- krillion wiring ----- */
(function () {
  function on(id, fn) { var el = dcEl(id); if (el) { el.onclick = fn; } }
  on("krillion-daily-btn", function () { krillionStart("daily"); });
  on("krillion-practice-btn", function () { krillionStart("endless"); });
  on("krillion-archive-btn", function () {
    var d = dcEl("krillion-archive-date").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "")) { dcEl("krillion-status").textContent = "pick a date for the archive dive first."; return; }
    krillionStart("archive", d);
  });
  on("krillion-submit-btn", function () { krillionAnswer(false); });
  on("krillion-skip-btn", function () { krillionAnswer(true); });
  on("krillion-back-btn", function () { krillionClearTimer(); krillionState = null; enterGames(); });
  var inp = dcEl("krillion-input");
  if (inp) { inp.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { krillionAnswer(false); e.preventDefault(); }
  }); }
})();
/* /krillion */
