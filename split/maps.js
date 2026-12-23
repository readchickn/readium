/* split/maps.js - maps + directions, lazy-loaded on open.
   Geocode: Nominatim (OSM). Routes: OSRM via routing.openstreetmap.de
   (routed-car / routed-foot). Both send CORS *, no key needed.
   Text directions only - e-ink friendly, no map tiles. */
  var mapsMode = "car", mapsBusy = false;
  /* figma-token restyle: grayscale e-ink, Georgia headings, 44px+ targets,
     cards 2px border/6px radius. Translated values from the
     Figma Make prototype, not Figma-generated code. */
  function mpStyle() {
    if (document.getElementById("maps-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "maps-figma-style";
    s.textContent =
      "#maps-screen{background:#fff;color:#111}" +
      "#maps-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#maps-msg{color:#555;font-size:13px}" +
      "#maps-from,#maps-to{display:block;width:100%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:8px 0}" +
      "#maps-car-btn,#maps-foot-btn{display:inline-block;width:49%;min-height:48px;height:48px;padding:12px 0;margin:8px 0;border:2px solid #ccc !important;background:#eee !important;color:#555 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box}" +
      "#maps-car-btn{border-radius:6px 0 0 6px !important}" +
      "#maps-foot-btn{border-radius:0 6px 6px 0 !important;border-left:0 !important}" +
      "#maps-car-btn.mp-on,#maps-foot-btn.mp-on{background:#111 !important;color:#fff !important;border-color:#111 !important}" +
      "#maps-go-btn{display:block;width:100%;min-height:48px;padding:12px 0;margin:8px 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#maps-swap-btn,#maps-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#maps-main .mp-summary{font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111;text-align:left;margin:16px 0 8px}" +
      "#maps-main .mp-place{font-size:13px;color:#555;text-align:left;margin:4px 0}" +
      "#maps-main .mp-steps{margin:8px 0;padding:0;list-style:none;text-align:left}" +
      "#maps-main .mp-steps li{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;background:#fff;color:#111;font-size:16px;line-height:1.5}" +
      "#maps-main .mp-note{font-size:13px;color:#555;text-align:left}";
    document.head.appendChild(s);
  }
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
  function mpDownloadTxt(name, text) {
    try {
      var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a"); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      mpMsg("downloading " + name);
    } catch (e) {
      window.open("data:text/plain;charset=utf-8," + encodeURIComponent(text), "_blank");
    }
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
          var h = document.createElement("p"); h.className = "mp-summary";
          h.innerHTML = "<b></b>";
          h.firstChild.textContent = (mapsMode === "foot" ? "Walking" : "Driving") +
            ": " + mpDist(r.distance) + ", about " + mpTime(r.duration);
          out.appendChild(h);
          var fa = document.createElement("p"); fa.className = "mp-place"; fa.textContent = "from: " + a.name;
          var fb = document.createElement("p"); fb.className = "mp-place"; fb.textContent = "to: " + b.name;
          out.appendChild(fa); out.appendChild(fb);
          var lines = [h.firstChild.textContent, "from: " + a.name, "to: " + b.name, ""];
          var ol = document.createElement("ol"); ol.className = "mp-steps";
          (r.legs || []).forEach(function (leg) {
            (leg.steps || []).forEach(function (st) {
              var li = document.createElement("li");
              li.textContent = mpStepText(st) +
                (st.distance > 0 ? " — " + mpDist(st.distance) : "");
              lines.push((lines.length - 3) + ". " + li.textContent);
              ol.appendChild(li);
            });
          });
          out.appendChild(ol);
          var note = document.createElement("p"); note.className = "mp-note";
          note.textContent = "directions from OpenStreetMap. check before you go!";
          lines.push("", note.textContent);
          var dl = document.createElement("button");
          dl.textContent = "download directions .txt";
          dl.style.cssText = "display:block;width:100%;min-height:48px;margin:8px 0;";
          dl.onclick = function () { mpDownloadTxt("directions.txt", lines.join("\n") + "\n"); };
          out.appendChild(dl);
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
    mpStyle();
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
    if (c) { c.textContent = "driving"; c.className = "mp-seg" + (mapsMode === "car" ? " mp-on" : ""); }
    if (f) { f.textContent = "walking"; f.className = "mp-seg" + (mapsMode === "foot" ? " mp-on" : ""); }
  }
