/* split/maps.js - maps + directions, lazy-loaded on open.
   Geocode: Nominatim (OSM). Routes: OSRM via routing.openstreetmap.de
   (routed-car / routed-foot). Both send CORS *, no key needed.
   Text directions only - e-ink friendly, no map tiles. */
  var mapsMode = "car", mapsBusy = false;
  function mpEl(id) { return document.getElementById(id); }
  function mpMsg(t) { var m = mpEl("maps-msg"); if (m) { m.textContent = t || ""; } }
  function mpGet(url, cb) {
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; }
      var d = null;
      try { d = JSON.parse(x.responseText || "null"); } catch (e) {}
      cb(x.status === 200 ? d : null);
    };
    x.onerror = function () { cb(null); };
    x.send();
  }
  function mpGeocode(q, cb) {
    mpGet("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" +
      encodeURIComponent(q), function (d) {
      if (!d || !d.length) { cb(null); return; }
      cb({ lat: parseFloat(d[0].lat), lon: parseFloat(d[0].lon),
           name: d[0].display_name || q });
    });
  }
  function mpDist(m) {
    if (m < 160) { return Math.round(m * 3.28084) + " ft"; }
    var mi = m / 1609.344;
    return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + " mi";
  }
  function mpTime(s) {
    var min = Math.round(s / 60);
    if (min < 60) { return min + " min"; }
    return Math.floor(min / 60) + " hr " + (min % 60) + " min";
  }
  function mpStepText(st) {
    var mv = st.maneuver || {}, type = mv.type || "", mod = mv.modifier || "";
    var road = st.name ? (" onto " + st.name) : "";
    if (st.ref && road.indexOf(st.ref) < 0) { road += " (" + st.ref + ")"; }
    var t;
    if (type === "depart") { t = "Head " + (mod || "out") + road; }
    else if (type === "arrive") { t = "Arrive at your destination"; }
    else if (type === "turn") { t = "Turn " + mod + road; }
    else if (type === "new name") { t = "Continue" + road; }
    else if (type === "continue") { t = "Continue " + mod + road; }
    else if (type === "merge") { t = "Merge " + mod + road; }
    else if (type === "on ramp") { t = "Take the ramp " + mod + road; }
    else if (type === "off ramp") {
      t = "Take exit" + (st.exits ? " " + st.exits : "") + road;
    }
    else if (type === "fork") { t = "Keep " + mod + " at the fork" + road; }
    else if (type === "end of road") { t = "At the end of the road, turn " + mod + road; }
    else if (type === "roundabout" || type === "rotary") {
      t = "At the roundabout, take exit " + (mv.exit || "") + road;
    }
    else if (type === "exit roundabout" || type === "exit rotary") {
      t = "Exit the roundabout" + road;
    }
    else { t = (type || "Continue") + (mod ? " " + mod : "") + road; }
    return t.replace(/\s+/g, " ").trim();
  }
  function mpRoute() {
    if (mapsBusy) { return; }
    var from = (mpEl("maps-from").value || "").trim();
    var to = (mpEl("maps-to").value || "").trim();
    var out = mpEl("maps-main");
    if (!from || !to) { mpMsg("type a start and a destination."); return; }
    mapsBusy = true; mpMsg("finding places..."); out.innerHTML = "";
    mpGeocode(from, function (a) {
      if (!a) { mapsBusy = false; mpMsg("couldn't find: " + from); return; }
      mpGeocode(to, function (b) {
        if (!b) { mapsBusy = false; mpMsg("couldn't find: " + to); return; }
        mpMsg("getting directions...");
        var host = mapsMode === "foot" ? "routed-foot" : "routed-car";
        mpGet("https://routing.openstreetmap.de/" + host +
          "/route/v1/driving/" + a.lon + "," + a.lat + ";" + b.lon + "," + b.lat +
          "?steps=true&overview=false", function (d) {
          mapsBusy = false;
          if (!d || d.code !== "Ok" || !d.routes || !d.routes.length) {
            mpMsg("no route found between those places."); return;
          }
          mpMsg("");
          var r = d.routes[0];
          var h = document.createElement("p");
          h.innerHTML = "<b></b>";
          h.firstChild.textContent = (mapsMode === "foot" ? "Walking" : "Driving") +
            ": " + mpDist(r.distance) + ", about " + mpTime(r.duration);
          out.appendChild(h);
          var fa = document.createElement("p"); fa.textContent = "from: " + a.name;
          var fb = document.createElement("p"); fb.textContent = "to: " + b.name;
          out.appendChild(fa); out.appendChild(fb);
          var ol = document.createElement("ol");
          (r.legs || []).forEach(function (leg) {
            (leg.steps || []).forEach(function (st) {
              var li = document.createElement("li");
              li.textContent = mpStepText(st) +
                (st.distance > 0 ? " — " + mpDist(st.distance) : "");
              ol.appendChild(li);
            });
          });
          out.appendChild(ol);
          var note = document.createElement("p");
          note.textContent = "directions from OpenStreetMap. check before you go!";
          out.appendChild(note);
        });
      });
    });
  }
  function enterMaps() {
    /* readium+ gate: tile calls THIS enterMaps after first load,
       so the check must live here too, not only in the core stub */
    if (typeof plusGate === "function") {
      plusGate("maps + directions", "maps-screen", "maps-main", "maps-msg", mpEnter);
      return;
    }
    mpEnter();
  }
  function mpEnter() {
    showScreen("maps-screen"); mpMsg("");
    var back = mpEl("maps-back-btn");
    if (back && !back.__mapsWired) {
      back.__mapsWired = true;
      back.onclick = function () { showScreen("apps-screen"); };
      mpEl("maps-go-btn").onclick = mpRoute;
      mpEl("maps-swap-btn").onclick = function () {
        var f = mpEl("maps-from"), t = mpEl("maps-to"), v = f.value;
        f.value = t.value; t.value = v;
      };
      mpEl("maps-car-btn").onclick = function () { mapsMode = "car"; mpModeBtns(); };
      mpEl("maps-foot-btn").onclick = function () { mapsMode = "foot"; mpModeBtns(); };
      mpModeBtns();
    }
  }
  function mpModeBtns() {
    var c = mpEl("maps-car-btn"), f = mpEl("maps-foot-btn");
    if (c) { c.textContent = (mapsMode === "car" ? "[driving]" : "driving"); }
    if (f) { f.textContent = (mapsMode === "foot" ? "[walking]" : "walking"); }
  }
