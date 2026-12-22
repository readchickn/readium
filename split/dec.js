/* split/dec.js - december event, lazy-loaded on enterDec */
  /* ---- december event (ported from beta, shipped early Nov 29) ---- */


/* ---------- December event art (embedded byte-for-byte) ---------- */
var DEC_ART = {"teams": {"snowflakes": "split/art-3fa1f02be4.png", "reindeers": "split/art-f1590a8d54.png", "cookies": "split/art-5eebd4d98a.png", "snowmen": "split/art-c8b95a286f.png"}, "toys": {"teddy": "split/art-b6748fbaf4.png", "train": "split/art-a2fd8c3247.png", "doll": "split/art-95a2ede118.png", "blocks": "split/art-a64ea523e0.png", "robot": "split/art-df6cbc6d54.png"}, "stations": {"sewing": "split/art-8d5c784c3e.png", "workbench": "split/art-9aa9be3cd0.png", "paint": "split/art-6178c4639d.png", "wrapping": "split/art-ce6d56b78b.png"}};

/* ---------- December event v2: craft + sleigh delivery ----------
   NOT the November feast. No buying stations, no auto-production.
   Doors / wheel / gift give TOY PARTS. Craft a toy from parts at its
   station, then deliver it to a house that wants it. */
var DEC_START = new Date(2026, 10, 30, 0, 0, 0).getTime(); /* Nov 30 — live early at Mia's word 2026-11-30 */
var DEC_END = Date.UTC(2026, 11, 29, 6, 0, 0); /* Dec 29 00:00 CST: dec event ends Dec 28 midnight */
var DEC_TEST_MODE = false;
var DEC_TEAMS = ["snowflakes", "reindeers", "cookies", "snowmen"];
var DEC_TEAM_NAMES = { snowflakes: "the snowflakes", reindeers: "the reindeers", cookies: "the cookies", snowmen: "the snowmen" };
var DEC_PARTS = ["wood", "fabric", "paint", "wheels"];
var DEC_TOYS = [
  { key: "teddy", name: "teddy bear", station: "sewing machine", stationImg: "sewing", toyImg: "teddy", recipe: { fabric: 2 }, deliver: 50 },
  { key: "train", name: "toy train", station: "workbench", stationImg: "workbench", toyImg: "train", recipe: { wood: 2, wheels: 1 }, deliver: 100 },
  { key: "doll", name: "doll", station: "sewing machine", stationImg: "sewing", toyImg: "doll", recipe: { fabric: 1, paint: 1 }, deliver: 150 },
  { key: "blocks", name: "building blocks", station: "paint station", stationImg: "paint", toyImg: "blocks", recipe: { wood: 2, paint: 1 }, deliver: 200 },
  { key: "robot", name: "robot", station: "wrapping station", stationImg: "wrapping", toyImg: "robot", recipe: { wood: 1, paint: 1, wheels: 1 }, deliver: 300 }
];
var DEC_WHEEL_PRIZES = [50, 100, 100, 200, 200, 300, 500, 1000];

var myDecTeam = null;
var myDecCanes = 0;
var decCandyRef = null;
var decStationsRef = null;
var myDecStations = {};
var myDecParts = { wood: 0, fabric: 0, paint: 0, wheels: 0 };
var myDecToys = { teddy: 0, train: 0, doll: 0, blocks: 0, robot: 0 };
var myDecDelivered = 0;
var myDecDeliverDay = "";
var myDecDeliverCanes = 0;
var myDecHouses = null;
var myDecLastSpin = "";
var myDecSpinStreak = 0;
var myDecSpinLoaded = false;
var myDecLastGift = "";
var decTickTimer = null;
var decWheelRot = 0;
var decSpinning = false;
var decTab = "teams";
var decDoorEls = {};
var decBusy = false;
  // December loading gate (2026-11-29): the buy/craft transactions ABORT when
  // the local cache is still empty, and the pre-checks read 0s too — so
  // tapping fast after opening the event always failed as "not enough...".
  // Nothing below runs until both the candy listener and the stations load
  // have fired once.
  var decLoaded = false; var decCandyLoaded = false; var decStationsLoaded = false;
  var decBusyTimer = null;
  function decMaybeLoaded() { if (decCandyLoaded && decStationsLoaded && !decLoaded) { decLoaded = true; renderDecPartsShop(); renderDecWorkshop(); } }
  // decBusy watchdog: if a transaction callback never fires (dropped
  // connection), the flag would silently block every buy/craft/deliver/door
  // tap forever. Re-armed on every decBusy=true; clears the flag after 20s.
  function decArmBusy() { if (decBusyTimer) { clearTimeout(decBusyTimer); } decBusyTimer = setTimeout(function () { if (decBusy) { decBusy = false; decMsg("that took too long — try again."); renderDecPartsShop(); renderDecWorkshop(); renderDecDelivery(); } }, 20000); }

function decMsg(t) { var r = document.getElementById("dec-result"); if (r) { r.textContent = t; } }
function decDayStr(d) {
  var y = d.getFullYear();
  var m = ("0" + (d.getMonth() + 1)).slice(-2);
  var day = ("0" + d.getDate()).slice(-2);
  return y + "-" + m + "-" + day;
}
function decDeliverTodayCanes() {
  return (myDecDeliverDay === decDayStr(new Date())) ? (myDecDeliverCanes || 0) : 0;
}
function decToyByKey(key) {
  for (var i = 0; i < DEC_TOYS.length; i++) { if (DEC_TOYS[i].key === key) { return DEC_TOYS[i]; } }
  return null;
}
function decRandomPart() { return DEC_PARTS[Math.floor(Math.random() * DEC_PARTS.length)]; }
function decRandomToyKey() { return DEC_TOYS[Math.floor(Math.random() * DEC_TOYS.length)].key; }
function decRecipeText(toy) {
  var parts = [];
  for (var p in toy.recipe) { if (toy.recipe.hasOwnProperty(p)) { parts.push(toy.recipe[p] + " " + p); } }
  return parts.join(" + ");
}
function decRecipeHaveText(toy) {
  var parts = [];
  for (var p in toy.recipe) {
    if (toy.recipe.hasOwnProperty(p)) { parts.push(toy.recipe[p] + " " + p + " (have " + (myDecParts[p] || 0) + ")"); }
  }
  return parts.join(" + ");
}
function decHaveShort(toy) {
  var hs = [];
  for (var p in toy.recipe) { if (toy.recipe.hasOwnProperty(p)) { hs.push(myDecParts[p] || 0); } }
  return hs.join(", ");
}
function decFirstMissing(toy) {
  for (var p in toy.recipe) { if (toy.recipe.hasOwnProperty(p) && (myDecParts[p] || 0) < toy.recipe[p]) { return toy.recipe[p] + " " + p; } }
  return "";
}
function decHasParts(toy) {
  for (var p in toy.recipe) { if (toy.recipe.hasOwnProperty(p) && (myDecParts[p] || 0) < toy.recipe[p]) { return false; } }
  return true;
}
function decLive() {
  if (DEC_TEST_MODE) { return true; }
  var now = evtNow();
  return now >= DEC_START && now < DEC_END;
}
function decFmtLeft(ms) {
  if (ms < 0) { ms = 0; }
  var s = Math.floor(ms / 1000);
  var d = Math.floor(s / 86400); s -= d * 86400;
  var h = Math.floor(s / 3600); s -= h * 3600;
  var m = Math.floor(s / 60); s -= m * 60;
  return d + "d " + h + "h " + m + "m " + s + "s";
}
function decTick() {
  var el = document.getElementById("dec-countdown");
  var now = Date.now();
  if (el) {
    if (DEC_TEST_MODE) { el.textContent = "test mode"; }
    else if (now < DEC_START) { el.textContent = "starts in " + decFmtLeft(DEC_START - now); }
    else if (now >= DEC_END) { el.textContent = "event over!"; }
    else { el.textContent = "event ends in " + decFmtLeft(DEC_END - now); }
  }
  var cl = document.getElementById("dec-candy-line");
  if (cl) { cl.textContent = myDecCanes; }
}
function startDecCountdown() {
  stopDecCountdown();
  decTick();
  decTickTimer = setInterval(decTick, 1000);
}
function stopDecCountdown() {
  if (decTickTimer) { clearInterval(decTickTimer); decTickTimer = null; }
}
var decNotOutTimer = null;
function showDecNotOut() {
  var el = document.getElementById("dec-notout-countdown");
  function tick() {
    var ms = DEC_START - Date.now();
    if (ms <= 0) { hideDecNotOut(); enterDec(); return; }
    if (el) { el.textContent = "starts in " + decFmtLeft(ms); }
  }
  tick();
  if (decNotOutTimer) { clearInterval(decNotOutTimer); }
  decNotOutTimer = setInterval(tick, 1000);
  var pop = document.getElementById("dec-notout-popup");
  if (pop) { pop.className = ""; }
}
function hideDecNotOut() {
  if (decNotOutTimer) { clearInterval(decNotOutTimer); decNotOutTimer = null; }
  var pop = document.getElementById("dec-notout-popup");
  if (pop) { pop.className = "hidden"; }
}
function decAddCanes(amount) {
  var uid = myUid();
  if (!uid || !amount) { return; }
  db.ref("decCandy/" + uid).transaction(function (c) { return (c || 0) + amount; }, function () {
    db.ref("decCandy/" + uid).once("value", function (s) {
      myDecCanes = (typeof s.val() === "number") ? s.val() : 0;
      var cl = document.getElementById("dec-candy-line");
      if (cl) { cl.textContent = myDecCanes; }
      renderDecPartsShop();
    });
  });
  if (myDecTeam) {
    db.ref("decTeamCandy/" + myDecTeam).transaction(function (c) { return (c || 0) + amount; }, function () { loadDecBoard(); });
  }
}
function renderDecPartsLine() {
  var el = document.getElementById("dec-parts-line");
  if (el) {
    el.textContent = "wood " + (myDecParts.wood || 0) + " · fabric " + (myDecParts.fabric || 0) + " · paint " + (myDecParts.paint || 0) + " · wheels " + (myDecParts.wheels || 0);
  }
  var sl = document.getElementById("dec-sleigh-line");
  if (sl) {
    sl.textContent = "in your sleigh: teddy " + (myDecToys.teddy || 0) + " · train " + (myDecToys.train || 0) + " · doll " + (myDecToys.doll || 0) + " · blocks " + (myDecToys.blocks || 0) + " · robot " + (myDecToys.robot || 0);
  }
  renderDecPartsShop();
}
function enterDec() {
  showScreen("dec-screen");
  decLoaded = false; decCandyLoaded = false; decStationsLoaded = false;
  document.getElementById("dec-box").className = "";
  var du = document.getElementById("dec-user");
  if (du) { try { du.textContent = displayName(); } catch (eD) {} }

  startDecCountdown();
  var uid = myUid();
  var joinDiv = document.getElementById("dec-join");
  var joinBtn = document.getElementById("dec-join-btn");
  var joinText = document.getElementById("dec-join-text");
  document.getElementById("dec-join-snowflakes").src = DEC_ART.teams.snowflakes;
  document.getElementById("dec-join-reindeers").src = DEC_ART.teams.reindeers;
  document.getElementById("dec-join-cookies").src = DEC_ART.teams.cookies;
  document.getElementById("dec-join-snowmen").src = DEC_ART.teams.snowmen;
  if (!uid) {
    document.getElementById("dec-main").className = "hidden";
    joinDiv.className = "";
    joinBtn.className = "hidden";
    joinText.textContent = "you need an account to play — sign in from home first!";
    return;
  }
  /* persistent balance listener: RTDB transactions evaluate the update
     function against the LOCAL cache first, so without this the parts-shop
     buy transaction always sees null (0) and aborts before the server is
     ever consulted — every part buy fails as "not enough candy canes". */
  if (decCandyRef) { decCandyRef.off("value"); }
  decCandyRef = db.ref("decCandy/" + uid);
  decCandyRef.on("value", function (s) {
    myDecCanes = (typeof s.val() === "number") ? s.val() : 0;
    decCandyLoaded = true; decMaybeLoaded();
    var cl = document.getElementById("dec-candy-line");
    if (cl) { cl.textContent = myDecCanes; }
    renderDecPartsShop();
  });
  joinBtn.className = "";
  joinText.textContent = "santa's workshop needs toy makers! tap below to get sorted onto a team.";
  document.getElementById("dec-result").textContent = "";
  db.ref("decTeams/" + uid).once("value", function (snap) {
    var team = snap.val();
    if (team && DEC_TEAMS.indexOf(team) >= 0) {
      myDecTeam = team;
      showDecMain();
    } else {
      myDecTeam = null;
      joinDiv.className = "";
      document.getElementById("dec-main").className = "hidden";
    }
  }, function () {
    myDecTeam = null;
    joinDiv.className = "";
    document.getElementById("dec-main").className = "hidden";
    decMsg("couldn't load your team — try again.");
  });
  db.ref("decCandy/" + uid).transaction(function (c) {
    if (typeof c === "number") { return; }
    return 50;
  }, function (err, committed, snap) {
    if (err) { decMsg("couldn't load candy canes — try again."); return; }
    myDecCanes = (snap && typeof snap.val() === "number") ? snap.val() : 0;
    var cl = document.getElementById("dec-candy-line");
    if (cl) { cl.textContent = myDecCanes; }
    renderDecPartsShop();
  });
  /* persistent stations listener (2026-11-30): the craft / deliver /
     advent / spin / gift / cook transactions read decStations/<uid> from
     the LOCAL cache, and a one-time read does not keep it warm — the
     transaction saw null parts and aborted as "not enough parts" even
     when the screen showed enough. keep it synced like decCandyRef so
     the transactions always see the real parts/toys. */
  if (decStationsRef) { decStationsRef.off("value"); }
  decStationsRef = db.ref("decStations/" + uid);
  decStationsRef.on("value", function (snap) {
    myDecStations = snap.val() || {};
    if (myDecStations.parts) {
      for (var i = 0; i < DEC_PARTS.length; i++) {
        var pp = DEC_PARTS[i];
        if (typeof myDecStations.parts[pp] === "number") { myDecParts[pp] = myDecStations.parts[pp]; }
      }
    }
    if (myDecStations.toys) {
      for (var j = 0; j < DEC_TOYS.length; j++) {
        var tk = DEC_TOYS[j].key;
        if (typeof myDecStations.toys[tk] === "number") { myDecToys[tk] = myDecStations.toys[tk]; }
      }
    }
    if (typeof myDecStations.delivered === "number") { myDecDelivered = myDecStations.delivered; }
    if (typeof myDecStations.deliverDay === "string") { myDecDeliverDay = myDecStations.deliverDay; }
    if (typeof myDecStations.deliverCanes === "number") { myDecDeliverCanes = myDecStations.deliverCanes; }
    var houses = [];
    var haveHouses = true;
    for (var h = 0; h < 5; h++) {
      var hv = myDecStations["house" + h];
      if (typeof hv === "string" && decToyByKey(hv)) { houses.push(hv); }
      else { haveHouses = false; houses.push(decRandomToyKey()); }
    }
    myDecHouses = houses;
    if (!haveHouses) {
      var hu = {};
      for (var h2 = 0; h2 < 5; h2++) { hu["house" + h2] = houses[h2]; }
      db.ref("decStations/" + uid).update(hu);
    }
    if (!myDecSpinLoaded) {
      if (typeof myDecStations.lastSpin === "string") { myDecLastSpin = myDecStations.lastSpin; }
      if (typeof myDecStations.spinStreak === "number") { myDecSpinStreak = myDecStations.spinStreak; }
      myDecSpinLoaded = true;
    }
    if (typeof myDecStations.lastGift === "string") { myDecLastGift = myDecStations.lastGift; }
    renderDecPartsLine();
    renderDecWorkshop();
    renderDecDelivery();
    renderDecAdvent();
    renderDecWheel();
    renderDecGift();
    decStationsLoaded = true; decMaybeLoaded();
  });
}
document.getElementById("dec-join-btn").onclick = function () {
  var uid = myUid();
  if (!uid) { return; }
  if (!decLive()) { decMsg("the december event isn't running right now."); return; }
  /* even teams (2026-11-30): sort onto the team with the fewest members
     (random among teams tied for fewest) instead of a pure random pick,
     so the four teams stay roughly even as people join */
  db.ref("decTeams").once("value", function (tsnap) {
    var counts = { snowflakes: 0, reindeers: 0, cookies: 0, snowmen: 0 };
    var tv = tsnap.val() || {};
    for (var tk in tv) { if (counts[tv[tk]] !== undefined) { counts[tv[tk]]++; } }
    var minC = Math.min(counts.snowflakes, counts.reindeers, counts.cookies, counts.snowmen);
    var smallest = [];
    for (var ti = 0; ti < DEC_TEAMS.length; ti++) { if (counts[DEC_TEAMS[ti]] === minC) { smallest.push(DEC_TEAMS[ti]); } }
    var team = smallest[Math.floor(Math.random() * smallest.length)];
    db.ref("decTeams/" + uid).set(team, function (err) {
      if (err) { decMsg("couldn't join a team. try again."); return; }
      myDecTeam = team;
      showDecMain();
      decMsg("you're on " + DEC_TEAM_NAMES[team] + "!");
    });
  }, function () { decMsg("couldn't load teams — try again."); });
};
function showDecMain() {
  document.getElementById("dec-join").className = "hidden";
  document.getElementById("dec-main").className = "";
  renderDecTeamLine();
  renderDecPartsLine();
  renderDecWorkshop();
  renderDecDelivery();
  renderDecAdvent();
  renderDecWheel();
  renderDecGift();
  loadDecBoard();
  decShowTab("sleigh");
}
function renderDecTeamLine() {
  var el = document.getElementById("dec-team-line");
  el.textContent = DEC_TEAM_NAMES[myDecTeam].replace(/^the /, "");
}

/* ---------- workshop: craft toys from parts ---------- */
function renderDecWorkshop() {
  var box = document.getElementById("dec-workshop");
  if (!box) { return; }
  box.innerHTML = "";
  for (var i = 0; i < DEC_TOYS.length; i++) {
    (function (toy) {
      var row = document.createElement("div");
      row.className = "dec-row2";
      var toyIm = document.createElement("img");
      toyIm.className = "toy"; toyIm.src = DEC_ART.toys[toy.toyImg]; toyIm.alt = toy.name;
      var btn = document.createElement("button");
      btn.textContent = decHasParts(toy) ? "craft!" : "need " + decFirstMissing(toy);
      btn.disabled = !decHasParts(toy);
      btn.onclick = function () { btn.disabled = true; craftDecToy(toy.key); };
      var nm = document.createElement("b");
      nm.textContent = toy.name + " · +" + toy.deliver + ((myDecToys[toy.key] || 0) > 0 ? " ×" + (myDecToys[toy.key] || 0) : "");
      var sub = document.createElement("span");
      sub.className = "dec-sub";
      sub.textContent = decRecipeText(toy) + " — have " + decHaveShort(toy);
      row.appendChild(toyIm);
      row.appendChild(nm);
      row.appendChild(btn);
      row.appendChild(sub);
      box.appendChild(row);
    })(DEC_TOYS[i]);
  }
}
function craftDecToy(key) {
  var toy = decToyByKey(key);
  var uid = myUid();
  if (!toy || !uid) { decMsg("hmm, that didn't work — try again."); renderDecWorkshop(); return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); renderDecWorkshop(); return; }
  if (decBusy) { renderDecWorkshop(); return; }
  if (!myDecTeam) { decMsg("join a team first!"); renderDecWorkshop(); return; }
  if (!decLive()) { decMsg("the event isn't running right now."); renderDecWorkshop(); return; }
  if (!decHasParts(toy)) { decMsg("not enough parts — check the recipe!"); renderDecWorkshop(); return; }
  decBusy = true; decArmBusy();
  // show it right away: parts drop and the toy appears in your sleigh the
  // instant you tap, then the server confirms it. if it fails we roll back.
  for (var p0 in toy.recipe) {
    if (toy.recipe.hasOwnProperty(p0)) { myDecParts[p0] = (myDecParts[p0] || 0) - toy.recipe[p0]; }
  }
  myDecToys[key] = (myDecToys[key] || 0) + 1;
  renderDecPartsLine();
  renderDecWorkshop();
  renderDecDelivery();
  decMsg("crafting a " + toy.name + "...");
  // one atomic transaction: the server only crafts if the parts are
  // really there, so two tabs (or two fast taps) can never spend the
  // same parts twice and drive the count below zero.
  db.ref("decStations/" + uid).transaction(function (cur) {
    cur = cur || {};
    var parts = cur.parts || {};
    for (var p in toy.recipe) {
      if (toy.recipe.hasOwnProperty(p) && (parts[p] || 0) < toy.recipe[p]) { return; }
    }
    var next = {};
    for (var k in cur) { if (cur.hasOwnProperty(k)) { next[k] = cur[k]; } }
    var np = {};
    for (var p2 in parts) { if (parts.hasOwnProperty(p2)) { np[p2] = parts[p2]; } }
    for (var p3 in toy.recipe) { if (toy.recipe.hasOwnProperty(p3)) { np[p3] = (np[p3] || 0) - toy.recipe[p3]; } }
    next.parts = np;
    var nt = {};
    var toys0 = cur.toys || {};
    for (var t in toys0) { if (toys0.hasOwnProperty(t)) { nt[t] = toys0[t]; } }
    nt[key] = (nt[key] || 0) + 1;
    next.toys = nt;
    return next;
  }, function (err, committed) {
    decBusy = false;
    if (err || !committed) {
      for (var p4 in toy.recipe) {
        if (toy.recipe.hasOwnProperty(p4)) { myDecParts[p4] = (myDecParts[p4] || 0) + toy.recipe[p4]; }
      }
      myDecToys[key] = Math.max(0, (myDecToys[key] || 0) - 1);
      decMsg(err ? "couldn't craft that — try again." : "not enough parts — check the recipe!");
      renderDecPartsLine();
      renderDecWorkshop();
      renderDecDelivery();
      return;
    }
    decMsg(toy.name + " crafted — go deliver it!");
    renderDecPartsLine();
    renderDecWorkshop();
    renderDecDelivery();
  });
}
function renderDecPartsShop() {
  var box = document.getElementById("dec-partshop");
  if (!box) { return; }
  box.innerHTML = "";
  for (var i = 0; i < DEC_PARTS.length; i++) {
    (function (part) {
      var cell = document.createElement("div");
      cell.className = "dec-shop-cell";
      var have = myDecParts[part] || 0;
      var nm = document.createElement("span");
      nm.textContent = part + " · " + have;
      var btn = document.createElement("button");
      btn.className = "mini";
      btn.textContent = "buy · 50";
      btn.disabled = (myDecCanes < 50);
      btn.onclick = function () { btn.disabled = true; buyDecPart(part); };
      cell.appendChild(nm);
      cell.appendChild(btn);
      box.appendChild(cell);
    })(DEC_PARTS[i]);
  }
}
function buyDecPart(part) {
  var uid = myUid();
  if (!uid) { renderDecPartsShop(); return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); renderDecPartsShop(); return; }
  if (decBusy) { renderDecPartsShop(); return; }
  if (!myDecTeam) { decMsg("join a team first!"); renderDecPartsShop(); return; }
  if (!decLive()) { decMsg("the event isn't running right now."); renderDecPartsShop(); return; }
  if ((myDecCanes || 0) < 50) { decMsg("not enough candy canes! you have " + (myDecCanes || 0) + "."); renderDecPartsShop(); return; }
  decBusy = true; decArmBusy();
  // show it right away: the part count and candy canes update the instant
  // you tap, then the server confirms it. if the buy fails we roll back.
  myDecParts[part] = (myDecParts[part] || 0) + 1;
  myDecCanes = (myDecCanes || 0) - 50;
  var clTop = document.getElementById("dec-candy-line");
  if (clTop) { clTop.textContent = myDecCanes; }
  renderDecPartsLine();
  renderDecWorkshop();
  decMsg("buying 1 " + part + "...");
  db.ref("decCandy/" + uid).transaction(function (c) {
    if ((c || 0) < 50) { return; }
    return c - 50;
  }, function (err, committed, snap) {
    if (err) {
      decBusy = false;
      myDecParts[part] = Math.max(0, (myDecParts[part] || 0) - 1);
      myDecCanes = (myDecCanes || 0) + 50;
      var clE = document.getElementById("dec-candy-line");
      if (clE) { clE.textContent = myDecCanes; }
      decMsg("couldn't buy that part — try again.");
      renderDecPartsLine();
      renderDecWorkshop();
      return;
    }
    if (!committed) {
      decBusy = false;
      var have = (snap && typeof snap.val() === "number") ? snap.val() : 0;
      myDecParts[part] = Math.max(0, (myDecParts[part] || 0) - 1);
      myDecCanes = have;
      var cl0 = document.getElementById("dec-candy-line");
      if (cl0) { cl0.textContent = myDecCanes; }
      renderDecPartsLine();
      renderDecWorkshop();
      decMsg("not enough candy canes! you have " + have + ".");
      return;
    }
    // atomic increment: adds 1 on the server no matter how fast you tap,
    // so rapid taps can never overwrite each other and lose a part
    var up = {};
    up["parts/" + part] = firebase.database.ServerValue.increment(1);
    db.ref("decStations/" + uid).update(up, function (uerr) {
      if (uerr) {
        // money was already taken — refund it so a failed save never eats candy canes
        db.ref("decCandy/" + uid).transaction(function (c) { return (c || 0) + 50; }, function () {
          db.ref("decCandy/" + uid).once("value", function (s) {
            myDecCanes = (typeof s.val() === "number") ? s.val() : myDecCanes;
            var cl2 = document.getElementById("dec-candy-line");
            if (cl2) { cl2.textContent = myDecCanes; }
            renderDecPartsLine();
            renderDecWorkshop();
          });
        });
        decBusy = false;
        myDecParts[part] = Math.max(0, (myDecParts[part] || 0) - 1);
        decMsg("part not saved — refunded. try again.");
        renderDecPartsLine();
        renderDecWorkshop();
        return;
      }
      decBusy = false;
      // part was already counted above — just sync the money to the server value
      myDecCanes = (snap && typeof snap.val() === "number") ? snap.val() : myDecCanes;
      var cl = document.getElementById("dec-candy-line");
      if (cl) { cl.textContent = myDecCanes; }
      decMsg("bought 1 " + part + " for 50 candy canes!");
      renderDecPartsLine();
      renderDecWorkshop();
    });
  });
}

/* ---------- sleigh delivery: houses that want a toy ---------- */
function renderDecDelivery() {
  var box = document.getElementById("dec-houses");
  if (!box) { return; }
  box.innerHTML = "";
  var houses = myDecHouses || [];
  for (var i = 0; i < 5; i++) {
    (function (idx) {
      var wantKey = houses[idx];
      var want = decToyByKey(wantKey);
      var row = document.createElement("div");
      row.className = "dec-row2";
      if (want) {
        var im = document.createElement("img");
        im.className = "toy"; im.src = DEC_ART.toys[want.toyImg]; im.alt = want.name;
        var have = (myDecToys[wantKey] || 0);
        var btn = document.createElement("button");
        btn.textContent = have > 0 ? "deliver!" : "need 1";
        btn.disabled = have <= 0;
        btn.onclick = function () { btn.disabled = true; deliverDecToy(idx); };
        var nm = document.createElement("b");
        nm.textContent = "house " + (idx + 1) + " · " + want.name + " · +" + want.deliver;
        var sub = document.createElement("span");
        sub.className = "dec-sub";
        sub.textContent = have > 0 ? ("sleigh: " + have) : "sleigh: 0 — craft one in the workshop";
        row.appendChild(im);
        row.appendChild(nm);
        row.appendChild(btn);
        row.appendChild(sub);
      } else {
        var p2 = document.createElement("p");
        p2.textContent = "house " + (idx + 1) + ": loading...";
        row.appendChild(p2);
      }
      box.appendChild(row);
    })(i);
  }
  var dl = document.getElementById("dec-delivered-line");
  if (dl) { dl.textContent = "toys delivered: " + myDecDelivered + " \u00b7 deliveries today: " + decDeliverTodayCanes() + "/" + DEC_DELIVER_CAP + " candy canes"; }
}
function deliverDecToy(idx) {
  var uid = myUid();
  if (!uid) { renderDecDelivery(); return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); renderDecDelivery(); return; }
  if (decBusy) { renderDecDelivery(); return; }
  if (!myDecTeam) { decMsg("join a team first!"); renderDecDelivery(); return; }
  if (!decLive()) { decMsg("the event isn't running right now."); renderDecDelivery(); return; }
  var houses = myDecHouses || [];
  var wantKey = houses[idx];
  var want = decToyByKey(wantKey);
  if (!want) { renderDecDelivery(); return; }
  if ((myDecToys[wantKey] || 0) <= 0) {
    decMsg("need 1 " + want.name + " — craft it!");
    renderDecDelivery();
    return;
  }
  var today = decDayStr(new Date());
  if (decDeliverTodayCanes() + want.deliver > DEC_DELIVER_CAP) {
    decMsg("that's the delivery limit for today (" + DEC_DELIVER_CAP + " candy canes) — come back tomorrow!");
    renderDecDelivery();
    return;
  }
  decBusy = true; decArmBusy();
  var newToy = decRandomToyKey();
  // show it right away: the toy leaves your sleigh, the house wants a new
  // toy and the candy canes go up the instant you tap. if it fails we roll back.
  myDecToys[wantKey] = (myDecToys[wantKey] || 0) - 1;
  myDecDelivered = (myDecDelivered || 0) + 1;
  myDecHouses[idx] = newToy;
  myDecCanes = (myDecCanes || 0) + want.deliver;
  var clD = document.getElementById("dec-candy-line");
  if (clD) { clD.textContent = myDecCanes; }
  renderDecPartsLine();
  renderDecWorkshop();
  renderDecDelivery();
  // one atomic transaction: the server only delivers if the toy is
  // really in your sleigh, so two tabs can never deliver the same toy twice.
  db.ref("decStations/" + uid).transaction(function (cur) {
    cur = cur || {};
    var toys = cur.toys || {};
    if ((toys[wantKey] || 0) <= 0) { return; }
    var dayCanes = (cur.deliverDay === today) ? (typeof cur.deliverCanes === "number" ? cur.deliverCanes : 0) : 0;
    if (dayCanes + want.deliver > DEC_DELIVER_CAP) { return; }
    var next = {};
    for (var k in cur) { if (cur.hasOwnProperty(k)) { next[k] = cur[k]; } }
    var nt = {};
    for (var t in toys) { if (toys.hasOwnProperty(t)) { nt[t] = toys[t]; } }
    nt[wantKey] = (nt[wantKey] || 0) - 1;
    next.toys = nt;
    next.delivered = (typeof cur.delivered === "number" ? cur.delivered : 0) + 1;
    next.deliverDay = today;
    next.deliverCanes = dayCanes + want.deliver;
    next["house" + idx] = newToy;
    return next;
  }, function (err, committed) {
    decBusy = false;
    if (err || !committed) {
      myDecToys[wantKey] = (myDecToys[wantKey] || 0) + 1;
      myDecDelivered = Math.max(0, (myDecDelivered || 0) - 1);
      myDecHouses[idx] = wantKey;
      myDecCanes = (myDecCanes || 0) - want.deliver;
      var clE = document.getElementById("dec-candy-line");
      if (clE) { clE.textContent = myDecCanes; }
      if (!err && !committed && decDeliverTodayCanes() + want.deliver > DEC_DELIVER_CAP) { decMsg("that's the delivery limit for today (" + DEC_DELIVER_CAP + " candy canes) — come back tomorrow!"); }
      else { decMsg(err ? "couldn't deliver that — try again." : "need 1 " + want.name + " — craft it!"); }
      renderDecPartsLine();
      renderDecWorkshop();
      renderDecDelivery();
      return;
    }
    myDecDeliverDay = today;
    myDecDeliverCanes = decDeliverTodayCanes() + want.deliver;
    decAddCanes(want.deliver);
    var m = "house " + (idx + 1) + " got a " + want.name + "! +" + want.deliver;
    decMsg(m);
    var dm = document.getElementById("dec-deliver-msg");
    if (dm) { dm.textContent = m; }
    renderDecPartsLine();
    renderDecWorkshop();
    renderDecDelivery();
  });
}

/* ---------- advent calendar: 24 doors Dec 1-24 + Christmas Day ----------
   Door N (1-24) gives +25*N candy canes, +10 XP and 1 toy part;
   Christmas gives +1000 candy canes, +100 XP and 2 toy parts. In test
   mode doors open one at a time in order; in live mode the real dates
   apply. */
function decAdventReward(n) {
  if (n === 25) { return { canes: 1000, xp: 100, parts: 2 }; }
  return { canes: 25 * n, xp: 10, parts: 1 };
}
function decDoorClaimed(n) { return !!(myDecStations && myDecStations["advent" + n]); }
function decDoorOpen(n) {
  if (decDoorClaimed(n)) { return false; }
  if (DEC_TEST_MODE) {
    for (var i = 1; i < n; i++) { if (!decDoorClaimed(i)) { return false; } }
    return true;
  }
  var now = new Date();
  if (now.getMonth() !== 11) { return false; }
  if (n === 25) { return now.getDate() >= 25; }
  return now.getDate() >= n;
}
function renderDecAdvent() {
  var box = document.getElementById("dec-advent");
  var note = document.getElementById("dec-advent-note");
  if (!box || !note) { return; }
  box.innerHTML = "";
  decDoorEls = {};
  if (DEC_TEST_MODE) { note.textContent = "test mode: open the doors in order!"; }
  else { note.textContent = "one door a day — big prize on christmas day!"; }
  for (var n = 1; n <= 25; n++) {
    (function (num) {
      var b = document.createElement("button");
      b.className = "dec-door";
      var r = decAdventReward(num);
      if (decDoorClaimed(num)) {
        b.className += " opened";
        b.textContent = (num === 25 ? "★ " : "") + num + " ✓";
        b.disabled = true;
      } else if (decDoorOpen(num)) {
        if (num === 25) { b.className += " xmas"; }
        b.textContent = (num === 25 ? "★ " : "") + num;
        b.onclick = function () { decClaimDoor(num); };
      } else {
        b.className += " locked";
        b.textContent = (num === 25 ? "★ " : "") + num;
        b.disabled = true;
      }
      b.title = (num === 25 ? "christmas day: +" + r.canes + " candy canes, +" + r.xp + " xp, +" + r.parts + " parts" : "dec " + num + ": +" + r.canes + " candy canes, +" + r.xp + " xp, +" + r.parts + " part");
      decDoorEls[num] = b;
      box.appendChild(b);
    })(n);
  }
}
function decClaimDoor(n) {
  var uid = myUid();
  if (!uid || !myDecTeam) { return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); return; }
  if (!decDoorOpen(n) || decDoorClaimed(n)) { return; }
  if (!decLive()) { decMsg("the event isn't running right now."); return; }
  if (decBusy) { return; }
  decBusy = true; decArmBusy();
  var r = decAdventReward(n);
  var gotParts = [];
  for (var i = 0; i < r.parts; i++) { gotParts.push(decRandomPart()); }
  var counts = {};
  for (var k = 0; k < gotParts.length; k++) { counts[gotParts[k]] = (counts[gotParts[k]] || 0) + 1; }
  var dayStr = decDayStr(new Date());
  // one atomic transaction: the server only opens the door if it is still
  // unopened, so two tabs (or a slow retry) can never claim the same door
  // twice and pay the reward twice.
  db.ref("decStations/" + uid).transaction(function (cur) {
    cur = cur || {};
    if (cur["advent" + n]) { return; }
    var next = {};
    for (var k in cur) { if (cur.hasOwnProperty(k)) { next[k] = cur[k]; } }
    next["advent" + n] = dayStr;
    var np = {};
    var parts0 = cur.parts || {};
    for (var p in parts0) { if (parts0.hasOwnProperty(p)) { np[p] = parts0[p]; } }
    for (var cp in counts) {
      if (counts.hasOwnProperty(cp)) { np[cp] = (np[cp] || 0) + counts[cp]; }
    }
    next.parts = np;
    return next;
  }, function (err, committed) {
    decBusy = false;
    if (err) { decMsg("couldn't open that door — try again."); renderDecAdvent(); return; }
    if (!committed) { decMsg("that door is already open!"); renderDecAdvent(); return; }
    myDecStations = myDecStations || {};
    myDecStations["advent" + n] = dayStr;
    for (var cp2 in counts) {
      if (counts.hasOwnProperty(cp2)) { myDecParts[cp2] = (myDecParts[cp2] || 0) + counts[cp2]; }
    }
    decAddCanes(r.canes);
    decGrantXp(r.xp);
    var partBits = [];
    for (var cp in counts) { if (counts.hasOwnProperty(cp)) { partBits.push(counts[cp] + " " + cp); } }
    var m = "door " + n + ": +" + r.canes + ", +" + r.xp + " xp, +" + partBits.join(" + ") + "!";
    var am = document.getElementById("dec-advent-msg");
    if (am) { am.textContent = m; }
    decMsg(m);
    renderDecPartsLine();
    renderDecWorkshop();
    renderDecAdvent();
  });
}

/* ---------- spin wheel (same prizes + streak as the feast) ---------- */
function buildDecWheelLabels() {
  var wheel = document.getElementById("dec-wheel");
  if (!wheel || wheel.getAttribute("data-built")) { return; }
  wheel.setAttribute("data-built", "1");
  for (var i = 0; i < DEC_WHEEL_PRIZES.length; i++) {
    var ang = i * 45 * Math.PI / 180;
    var x = 90 + 62 * Math.sin(ang);
    var y = 90 - 62 * Math.cos(ang);
    var lab = document.createElement("span");
    lab.className = "dec-wheel-label";
    lab.textContent = DEC_WHEEL_PRIZES[i];
    lab.style.left = Math.round(x) + "px";
    lab.style.top = Math.round(y) + "px";
    wheel.appendChild(lab);
  }
}
function renderDecWheel() {
  var box = document.getElementById("dec-wheel-box");
  if (!box) { return; }
  buildDecWheelLabels();
  var btn = document.getElementById("dec-spin-btn");
  if (btn && !btn.getAttribute("data-wired")) {
    btn.setAttribute("data-wired", "1");
    btn.onclick = spinDecWheel;
  }
  var streakEl = document.getElementById("dec-wheel-streak");
  if (streakEl) {
    if (myDecSpinStreak > 0) {
      streakEl.textContent = "streak: " + myDecSpinStreak + " day" + (myDecSpinStreak === 1 ? "" : "s") + " — spin daily to keep it!";
    } else {
      streakEl.textContent = "no streak yet — spin today to start one!";
    }
  }
  if (btn) {
    var today = decDayStr(new Date());
    var spun = (myDecLastSpin === today);
    btn.disabled = decSpinning || !decLive() || spun;
    btn.textContent = spun ? "come back tomorrow!" : "spin the wheel!";
  }
}
function spinDecWheel() {
  var uid = myUid();
  if (!uid || !myDecTeam) { return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); return; }
  if (decSpinning) { return; }
  if (!decLive()) { decMsg("the december event is over!"); return; }
  var today = decDayStr(new Date());
  if (myDecLastSpin === today) { decMsg("already spun today — come back tomorrow!"); renderDecWheel(); return; }
  var win = Math.floor(Math.random() * DEC_WHEEL_PRIZES.length);
  var prize = DEC_WHEEL_PRIZES[win];
  var yesterday = decDayStr(new Date(Date.now() - 86400000));
  var part = decRandomPart();
  // one atomic transaction: the server only records the spin if today is
  // still unspun, so a second tab (or a retry) can never win twice.
  // The streak is computed from the server value, not stale local state.
  db.ref("decStations/" + uid).transaction(function (cur) {
    cur = cur || {};
    if (cur.lastSpin === today) { return; }
    var next = {};
    for (var k in cur) { if (cur.hasOwnProperty(k)) { next[k] = cur[k]; } }
    var prevStreak = (typeof cur.spinStreak === "number") ? cur.spinStreak : 0;
    next.lastSpin = today;
    next.spinStreak = (cur.lastSpin === yesterday) ? prevStreak + 1 : 1;
    var np = {};
    var parts0 = cur.parts || {};
    for (var p in parts0) { if (parts0.hasOwnProperty(p)) { np[p] = parts0[p]; } }
    np[part] = (np[part] || 0) + 1;
    next.parts = np;
    return next;
  }, function (err, committed, snap) {
    if (err || !committed) {
      decMsg(err ? "couldn't spin — try again." : "already spun today — come back tomorrow!");
      renderDecWheel();
      return;
    }
    var sv = (snap && snap.val()) || {};
    var newStreak = (typeof sv.spinStreak === "number") ? sv.spinStreak : 1;
    var bonus = (newStreak % 7 === 0) ? 500 : 0;
    var total = prize + bonus;
    myDecStations = myDecStations || {};
    myDecStations.lastSpin = today;
    myDecStations.spinStreak = newStreak;
    myDecParts[part] = (myDecParts[part] || 0) + 1;
    myDecLastSpin = today;
    myDecSpinStreak = newStreak;
    myDecSpinLoaded = true;
    decAddCanes(total);
    decSpinning = true;
    renderDecWheel();
    renderDecPartsLine();
    renderDecWorkshop();
    var wheel = document.getElementById("dec-wheel");
    var cur2 = ((win * 45 + decWheelRot) % 360 + 360) % 360;
    var delta = (360 - cur2) % 360;
    decWheelRot = decWheelRot + 1800 + delta;
    if (wheel) { wheel.style.transform = "rotate(" + decWheelRot + "deg)"; }
    var msgEl = document.getElementById("dec-wheel-msg");
    if (msgEl) { msgEl.textContent = "spinning..."; }
    setTimeout(function () {
      decSpinning = false;
      var msg = "you won +" + prize + " candy canes and 1 " + part + "!";
      if (msgEl) { msgEl.textContent = msg + (bonus > 0 ? " +500 streak bonus!" : ""); }
      decMsg(msg);
      renderDecWheel();
    }, 2700);
  });
}

/* ---------- daily gift: +100 candy canes + 1 part, once a day ---------- */
function renderDecGift() {
  var btn = document.getElementById("dec-gift-btn");
  if (!btn) { return; }
  if (!btn.getAttribute("data-wired")) {
    btn.setAttribute("data-wired", "1");
    btn.onclick = claimDecGift;
  }
  var today = decDayStr(new Date());
  var claimed = (myDecLastGift === today);
  btn.disabled = !decLive() || claimed;
  btn.textContent = claimed ? "gift claimed — come back tomorrow!" : "claim today's gift (+100)";
}
function claimDecGift() {
  var uid = myUid();
  if (!uid || !myDecTeam) { return; }
  if (!decLoaded) { decMsg("still loading your workshop — one sec..."); return; }
  if (!decLive()) { decMsg("the december event is over!"); return; }
  var today = decDayStr(new Date());
  if (myDecLastGift === today) { decMsg("already claimed — come back tomorrow!"); renderDecGift(); return; }
  var part = decRandomPart();
  // one atomic transaction: the server only records the gift if today is
  // still unclaimed, so a second tab can never claim it twice.
  db.ref("decStations/" + uid).transaction(function (cur) {
    cur = cur || {};
    if (cur.lastGift === today) { return; }
    var next = {};
    for (var k in cur) { if (cur.hasOwnProperty(k)) { next[k] = cur[k]; } }
    next.lastGift = today;
    var np = {};
    var parts0 = cur.parts || {};
    for (var p in parts0) { if (parts0.hasOwnProperty(p)) { np[p] = parts0[p]; } }
    np[part] = (np[part] || 0) + 1;
    next.parts = np;
    return next;
  }, function (err, committed) {
    if (err || !committed) {
      decMsg(err ? "couldn't claim the gift — try again." : "already claimed — come back tomorrow!");
      renderDecGift();
      return;
    }
    myDecStations = myDecStations || {};
    myDecStations.lastGift = today;
    myDecParts[part] = (myDecParts[part] || 0) + 1;
    myDecLastGift = today;
    decAddCanes(100);
    var gm = document.getElementById("dec-gift-msg");
    if (gm) { gm.textContent = "got +100 candy canes and 1 " + part + "!"; }
    decMsg("gift claimed: +100 candy canes, +1 " + part + "!");
    renderDecPartsLine();
    renderDecWorkshop();
    renderDecGift();
  });
}

/* ---------- leaderboard: teams + top elves ---------- */
function loadDecBoard() {
  var list = document.getElementById("dec-board-list");
  if (!list) { return; }
  var bt = document.getElementById("dec-tab-teams");
  var bp = document.getElementById("dec-tab-top");
  if (bt) { bt.className = "mini secondary" + (decTab === "teams" ? " sel" : ""); bt.style.background = (decTab === "teams") ? "#111111" : "#ffffff"; bt.style.color = (decTab === "teams") ? "#ffffff" : "#111111"; }
  if (bp) { bp.className = "mini secondary" + (decTab === "top" ? " sel" : ""); bp.style.background = (decTab === "top") ? "#111111" : "#ffffff"; bp.style.color = (decTab === "top") ? "#ffffff" : "#111111"; }
  list.innerHTML = "<p>loading...</p>";
  if (decTab === "teams") {
    db.ref("decTeamCandy").once("value", function (snap) {
      var v = snap.val() || {};
      var rows = [];
      for (var i = 0; i < DEC_TEAMS.length; i++) {
        var t = DEC_TEAMS[i];
        rows.push({ team: t, canes: (typeof v[t] === "number") ? v[t] : 0 });
      }
      rows.sort(function (a, b) { return b.canes - a.canes; });
      list.innerHTML = "";
      for (var j = 0; j < rows.length; j++) {
        (function (r, rank) {
          var row = document.createElement("div");
          row.className = "dec-row" + (r.team === myDecTeam ? " me" : "");
          var rk = document.createElement("span");
          rk.textContent = (rank + 1) + ". ";
          var im = document.createElement("img");
          im.src = DEC_ART.teams[r.team]; im.alt = DEC_TEAM_NAMES[r.team];
          var nm = document.createElement("span");
          nm.textContent = DEC_TEAM_NAMES[r.team] + " — " + r.canes + " candy canes";
          row.appendChild(rk); row.appendChild(im); row.appendChild(nm);
          list.appendChild(row);
        })(rows[j], j);
      }
    });
  } else {
    db.ref("decCandy").orderByValue().limitToLast(10).once("value", function (snap) {
      var v = snap.val() || {};
      var rows = [];
      for (var uid in v) {
        if (!v.hasOwnProperty(uid)) { continue; }
        if (typeof v[uid] === "number" && v[uid] > 0) { rows.push({ uid: uid, canes: v[uid] }); }
      }
      rows.sort(function (a, b) { return b.canes - a.canes; });
      rows = rows.slice(0, 10);
      list.innerHTML = "";
      if (!rows.length) { list.innerHTML = "<p>nobody has candy canes yet — craft a toy and deliver it!</p>"; return; }
      var me = myUid();
      for (var i = 0; i < rows.length; i++) {
        (function (r, rank) {
          var row = document.createElement("div");
          row.className = "dec-row" + (r.uid === me ? " me" : "");
          var rk = document.createElement("span");
          rk.textContent = (rank + 1) + ". ";
          var nm = document.createElement("span");
          nm.textContent = "???";
          db.ref("users/" + r.uid + "/name").once("value", function (nsnap) {
            var n = nsnap.val();
            if (n) { nm.textContent = n; }
          });
          var c = document.createElement("span");
          c.textContent = " — " + r.canes + " candy canes";
          row.appendChild(rk); row.appendChild(nm); row.appendChild(c);
          list.appendChild(row);
        })(rows[i], i);
      }
    });
  }
}
document.getElementById("dec-tab-teams").onclick = function () { decTab = "teams"; loadDecBoard(); };
document.getElementById("dec-tab-top").onclick = function () { decTab = "top"; loadDecBoard(); };

/* ---------- xp helpers (same as pet-test.html) ---------- */
function decXpPad(n) { return (n < 10 ? "0" : "") + n; }
function decXpDayKey(d) { return d.getFullYear() + "-" + decXpPad(d.getMonth() + 1) + "-" + decXpPad(d.getDate()); }
function decXpMonthKey(d) { return d.getFullYear() + "-" + decXpPad(d.getMonth() + 1); }
function decXpWeekKey(d) {
  var t = new Date(d.getTime()); t.setHours(0, 0, 0, 0);
  t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
  var y = t.getFullYear();
  var w1 = new Date(y, 0, 4);
  var wk = 1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7);
  return y + "-W" + decXpPad(wk);
}
function decBumpXpDown(path, n) {
  db.ref(path).transaction(function (cur) {
    return Math.max(0, (typeof cur === "number" ? cur : 0) + n);
  });
}
function decGrantXp(n) {
  var me = myUid();
  if (!me || !n) { return; }
  // (2026-12-16) this used to clamp total xp at 1,000,000, so opening an
  // advent door cut anyone over a million back down to exactly 1,000,000
  // (the "everyone has 100000 xp" bug). changeXp has no clamp and chunks
  // big grants under the rules' per-write cap.
  changeXp(me, n, "opened an advent door");
}






/* ---------- auth + wiring ---------- */






/* ---------- pop-up menus: workshop, advent calendar, wheel ---------- */
var decCurTab = "sleigh";
function decShowTab(name) {
  decCurTab = name;
  var tabs = ["sleigh", "workshop", "advent", "wheel", "board", "kitchen"];
  for (var i = 0; i < tabs.length; i++) {
    var t = tabs[i];
    var p = document.getElementById("dec-panel-" + t);
    if (p) { p.className = (t === name) ? "dec-panel" : "dec-panel hidden"; }
    var b = document.getElementById("dec-tabnav-" + t);
    if (b) { b.className = (t === name) ? "dec-tab sel" : "dec-tab"; }
  }
  if (name === "workshop") { renderDecWorkshop(); renderDecPartsShop(); renderDecPartsLine(); }
  else if (name === "advent") { renderDecAdvent(); renderDecGift(); }
  else if (name === "wheel") { renderDecWheel(); }
  else if (name === "board") { loadDecBoard(); }
  else if (name === "sleigh") { renderDecDelivery(); }
  else if (name === "kitchen") { decCookRender(); }
}
document.getElementById("dec-tabnav-sleigh").onclick = function () { decShowTab("sleigh"); };
document.getElementById("dec-tabnav-workshop").onclick = function () { decShowTab("workshop"); };
document.getElementById("dec-tabnav-advent").onclick = function () { decShowTab("advent"); };
document.getElementById("dec-tabnav-wheel").onclick = function () { decShowTab("wheel"); };
document.getElementById("dec-tabnav-board").onclick = function () { decShowTab("board"); };
document.getElementById("dec-tabnav-kitchen").onclick = function () { decShowTab("kitchen"); };
/* ---------- santa's kitchen (cooking game, december) ----------
   90-second rounds. Orders come in with a 25-second patience timer --
   tap the ingredients in the right order to serve before the customer
   walks out. Wrong ingredient: -2 seconds and the streak resets.
   Serving: 10 points + 2 per streak, and +5 candy canes per dish,
   up to 50 canes a day from the kitchen (server-side cap in
   decStations/<uid> as cookDay/cookCanes, so two tabs can't double-pay). */
var DEC_COOK_ROUND_S = 90;
var DEC_COOK_ORDER_S = 25;
var DEC_COOK_PAY = 5;
var DEC_COOK_CAP = 50;
var DEC_DELIVER_CAP = 500; // (2026-12-01, museCmds -P7jzFSlvWBGm-LXq1FN) sleigh deliveries pay at most 500 candy canes a day, so nobody can grind deliveries all day. Advent / wheel / gift / kitchen are once-a-day by design and are NOT counted here; the total balance has no cap.
var DEC_COOK_DISHES = [
  { name: "gingerbread cookie", steps: ["dough", "ginger", "icing", "sprinkles"] },
  { name: "hot cocoa", steps: ["milk", "cocoa", "marshmallow", "candy cane"] },
  { name: "sugar cookies", steps: ["dough", "butter", "sugar", "icing"] },
  { name: "fruitcake", steps: ["batter", "fruit", "nuts", "icing"] },
  { name: "eggnog", steps: ["milk", "egg", "nutmeg", "cream"] },
  { name: "roast turkey", steps: ["turkey", "stuffing", "gravy", "cranberry"] }
];
var DEC_COOK_INGREDIENTS = ["dough", "ginger", "icing", "sprinkles", "milk", "cocoa", "marshmallow", "candy cane", "butter", "sugar", "batter", "fruit", "nuts", "egg", "nutmeg", "cream", "turkey", "stuffing", "gravy", "cranberry"];
var decCookBest = 0;
var decCookScore = 0;
var decCookServed = 0;
var decCookStreak = 0;
var decCookTimeLeft = DEC_COOK_ROUND_S;
var decCookOrderLeft = 0;
var decCookDish = null;
var decCookDone = 0;
var decCookTimer = null;
var decCookPlaying = false;
var decCookLastDish = -1;
var decCookToday = 0;
function decCookEl(id) { return document.getElementById(id); }
function decCookDayStr() { var d = new Date(); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); }
function decCookLoadBest() {
  try { var v = parseInt(localStorage.getItem("readium_dec_cook_best"), 10); if (!isNaN(v) && v > 0) { decCookBest = v; } } catch (e) {}
  decCookEl("dec-cook-best").textContent = decCookBest;
}
function decCookSaveBest() {
  if (decCookScore > decCookBest) {
    decCookBest = decCookScore;
    try { localStorage.setItem("readium_dec_cook_best", String(decCookBest)); } catch (e) {}
    decCookEl("dec-cook-best").textContent = decCookBest;
  }
}
function decCookRenderCap() {
  var el = decCookEl("dec-cook-cap");
  if (el) { el.textContent = "kitchen today: " + decCookToday + "/" + DEC_COOK_CAP + " candy canes earned"; }
}
function decCookRender() {
  decCookLoadBest();
  var uid = myUid();
  if (uid) {
    var day = decCookDayStr();
    db.ref("decStations/" + uid).once("value", function (s) {
      var st = s.val() || {};
      decCookToday = (st.cookDay === day) ? (st.cookCanes || 0) : 0;
      decCookRenderCap();
    });
  } else { decCookRenderCap(); }
}
function decCookRenderOrder() {
  if (!decCookDish) { return; }
  decCookEl("dec-cook-name").textContent = "order: " + decCookDish.name;
  var html = "";
  for (var i = 0; i < decCookDish.steps.length; i++) {
    var cls = (i < decCookDone) ? " class=\"done\"" : "";
    html += "<span" + cls + ">" + decCookDish.steps[i] + "</span>";
    if (i < decCookDish.steps.length - 1) { html += " &rarr; "; }
  }
  decCookEl("dec-cook-steps").innerHTML = html;
  decCookEl("dec-cook-time").textContent = "customer waits " + decCookOrderLeft + "s \u2014 serve it in order!";
}
function decCookNewOrder() {
  var idx;
  do { idx = Math.floor(Math.random() * DEC_COOK_DISHES.length); } while (idx === decCookLastDish && DEC_COOK_DISHES.length > 1);
  decCookLastDish = idx;
  decCookDish = DEC_COOK_DISHES[idx];
  decCookDone = 0;
  decCookOrderLeft = DEC_COOK_ORDER_S;
  decCookRenderOrder();
}
function decCookPay() {
  var uid = myUid();
  if (!uid) { return; }
  var day = decCookDayStr();
  db.ref("decStations/" + uid).transaction(function (st) {
    st = st || {};
    if (st.cookDay !== day) { st.cookDay = day; st.cookCanes = 0; }
    if ((st.cookCanes || 0) + DEC_COOK_PAY > DEC_COOK_CAP) { return; }
    st.cookCanes = (st.cookCanes || 0) + DEC_COOK_PAY;
    return st;
  }, function (err, committed) {
    if (!err && committed) {
      decCookToday += DEC_COOK_PAY;
      decCookRenderCap();
      decAddCanes(DEC_COOK_PAY);
    } else if (!err) {
      decCookEl("dec-cook-msg").textContent = "that's the kitchen limit for today \u2014 50 candy canes! come back tomorrow.";
    }
  });
}
function decCookTap(ing) {
  if (!decCookPlaying || !decCookDish) { return; }
  if (ing === decCookDish.steps[decCookDone]) {
    decCookDone += 1;
    decCookEl("dec-cook-msg").textContent = "";
    if (decCookDone >= decCookDish.steps.length) {
      var pts = 10 + decCookStreak * 2;
      decCookScore += pts;
      decCookServed += 1;
      decCookStreak += 1;
      decCookEl("dec-cook-score").textContent = decCookScore;
      decCookEl("dec-cook-served").textContent = decCookServed;
      decCookEl("dec-cook-msg").textContent = "served a " + decCookDish.name + "! +" + pts + " points (streak " + decCookStreak + ") +5 candy canes.";
      decCookPay();
      decCookNewOrder();
      return;
    }
    decCookRenderOrder();
  } else {
    decCookStreak = 0;
    decCookTimeLeft = Math.max(0, decCookTimeLeft - 2);
    decCookEl("dec-cook-clock").textContent = decCookTimeLeft;
    decCookEl("dec-cook-msg").textContent = "wrong ingredient! -2 seconds.";
  }
}
function decCookTick() {
  decCookTimeLeft -= 1;
  decCookOrderLeft -= 1;
  if (decCookOrderLeft <= 0 && decCookPlaying) {
    decCookStreak = 0;
    decCookEl("dec-cook-msg").textContent = "the customer walked out! new order...";
    decCookNewOrder();
  }
  decCookEl("dec-cook-clock").textContent = Math.max(0, decCookTimeLeft);
  if (decCookDish) { decCookRenderOrder(); }
  if (decCookTimeLeft <= 0) { decCookEnd(); }
}
function decCookStart() {
  if (!decLive()) { decCookEl("dec-cook-msg").textContent = "the event isn't running right now."; return; }
  decCookStop();
  decCookScore = 0;
  decCookServed = 0;
  decCookStreak = 0;
  decCookTimeLeft = DEC_COOK_ROUND_S;
  decCookPlaying = true;
  decCookEl("dec-cook-score").textContent = "0";
  decCookEl("dec-cook-served").textContent = "0";
  decCookEl("dec-cook-clock").textContent = DEC_COOK_ROUND_S;
  decCookEl("dec-cook-msg").textContent = "";
  decCookEl("dec-cook-end").className = "hidden";
  decCookEl("dec-cook-start").className = "hidden";
  decCookNewOrder();
  decCookTimer = setInterval(decCookTick, 1000);
}
function decCookEnd() {
  decCookStop();
  decCookSaveBest();
  decCookEl("dec-cook-name").textContent = "round over!";
  decCookEl("dec-cook-steps").textContent = "you served " + decCookServed + " dishes for " + decCookScore + " points.";
  decCookEl("dec-cook-time").textContent = "";
  decCookEl("dec-cook-end-text").textContent = "score: " + decCookScore + " \u00b7 served: " + decCookServed + " \u00b7 best: " + decCookBest;
  decCookEl("dec-cook-end").className = "";
  decCookEl("dec-cook-start").className = "";
  decCookEl("dec-cook-start").textContent = "start round (90s)";
}
function decCookStop() {
  if (decCookTimer) { clearInterval(decCookTimer); decCookTimer = null; }
  decCookPlaying = false;
  decCookDish = null;
}
(function decCookBuildIngredients() {
  var box = decCookEl("dec-cook-ingredients");
  if (!box) { return; }
  for (var i = 0; i < DEC_COOK_INGREDIENTS.length; i++) {
    (function (ing) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mini secondary";
      b.textContent = ing;
      b.onclick = function () { decCookTap(ing); };
      box.appendChild(b);
    })(DEC_COOK_INGREDIENTS[i]);
  }
})();
decCookEl("dec-cook-start").onclick = decCookStart;
decCookEl("dec-cook-again").onclick = decCookStart;



  document.getElementById("dec-home-btn").onclick = function () { stopDecCountdown(); showScreen("home-screen"); };
  document.getElementById("dec-home-btn-top").onclick = function () { stopDecCountdown(); showScreen("home-screen"); };

