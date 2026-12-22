/* split/weather.js - weather app, lazy-loaded on open. FREE app.
   Data: Open-Meteo geocoding + forecast APIs (no key, CORS *).
   Saved city + unit in localStorage only. Text-only, e-ink friendly.
   Tile icon is a text glyph for now (Mia art later). */
  var wxBusy = false, wxReq = 0;
  function wxEl(id) { return document.getElementById(id); }
  function wxMsg(t) { var m = wxEl("weather-msg"); if (m) { m.textContent = t || ""; } }
  function wxMain() { return wxEl("weather-main"); }
  function wxClean(t) { return (typeof censor === "function") ? censor(String(t == null ? "" : t)) : String(t == null ? "" : t); }
  function wxUnit() { try { return localStorage.getItem("wx_unit") === "c" ? "c" : "f"; } catch (e) { return "f"; } }
  function wxSaved() {
    try { var s = JSON.parse(localStorage.getItem("wx_city") || "null"); if (s && isFinite(s.lat) && isFinite(s.lon)) { return s; } } catch (e) {}
    return null;
  }
  function wxSave(c) { try { localStorage.setItem("wx_city", JSON.stringify(c)); } catch (e) {} }
  function wxCode(c, day) {
    var m = {0:"clear sky",1:"mostly clear",2:"partly cloudy",3:"overcast",45:"fog",48:"fog",51:"light drizzle",53:"drizzle",55:"heavy drizzle",56:"freezing drizzle",57:"freezing drizzle",61:"light rain",63:"rain",65:"heavy rain",66:"freezing rain",67:"freezing rain",71:"light snow",73:"snow",75:"heavy snow",77:"snow grains",80:"light showers",81:"showers",82:"heavy showers",85:"snow showers",86:"snow showers",95:"thunderstorm",96:"thunderstorm with hail",99:"thunderstorm with hail"};
    return m[c] || "weather code " + c;
  }
  function wxGlyph(c, day) {
    if (c === 0 || c === 1) { return day ? "\u2600" : "\u263E"; }
    if (c === 2) { return "\u26C5"; }
    if (c === 3 || c === 45 || c === 48) { return "\u2601"; }
    if (c >= 71 && c <= 77 || c === 85 || c === 86) { return "\u2744"; }
    if (c >= 95) { return "\u26A1"; }
    return "\u2602";
  }
  function wxStyle() {
    if (document.getElementById("wx-style")) { return; }
    var s = document.createElement("style"); s.id = "wx-style";
    s.textContent =
      "#weather-screen{background:#fff;color:#111}" +
      "#weather-msg{color:#555;font-size:13px}" +
      "#weather-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#weather-main .wx-search{overflow:hidden;margin:8px 0}" +
      "#weather-main .wx-input{display:block;float:left;width:72%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:0}" +
      "#weather-main .wx-go{display:block;float:right;width:24%;min-height:48px;padding:10px 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box}" +
      "#weather-main .wx-chip{display:inline-block;min-height:44px;padding:10px 14px;margin:0 6px 6px 0;border:2px solid #ccc;border-radius:999px;background:#fff;color:#111;font:700 14px Arial,Helvetica,sans-serif;cursor:pointer}" +
      "#weather-main .wx-chip.on{border-color:#111;background:#111;color:#fff}" +
      "#weather-main .wx-card{border:2px solid #ccc;border-radius:6px;padding:16px;margin:10px 0;background:#fff;text-align:left}" +
      "#weather-main .wx-city{font:700 20px/1.3 Georgia,'Times New Roman',serif;margin:0}" +
      "#weather-main .wx-big{font:700 56px/1.1 Georgia,'Times New Roman',serif;margin:6px 0}" +
      "#weather-main .wx-cond{font:400 18px Georgia,'Times New Roman',serif;margin:2px 0}" +
      "#weather-main .wx-meta{color:#555;font-size:13px;margin:4px 0}" +
      "#weather-main h3{font:700 18px Georgia,'Times New Roman',serif;margin:16px 0 6px;text-align:left}" +
      "#weather-main .wx-row{border-bottom:1px solid #eee;padding:8px 2px;font:400 15px Arial,Helvetica,sans-serif;overflow:hidden}" +
      "#weather-main .wx-row b{font-weight:700}" +
      "#weather-main .wx-r{float:right;text-align:right}" +
      "#weather-main .wx-place{display:block;width:100%;text-align:left;min-height:48px;padding:12px;margin:6px 0;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;cursor:pointer;box-sizing:border-box}";
    document.head.appendChild(s);
  }
  function wxBtn(label, cls, fn) {
    var b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label; b.onclick = fn; return b;
  }
  function wxShell() {
    var main = wxMain(); if (!main) { return null; }
    main.innerHTML = "";
    var row = document.createElement("div"); row.className = "wx-search";
    var inp = document.createElement("input"); inp.className = "wx-input"; inp.type = "text";
    inp.placeholder = "search a city..."; inp.id = "wx-q";
    var go = wxBtn("search", "wx-go", function () { wxSearch(inp.value); });
    inp.onkeydown = function (ev) { if (ev && (ev.key === "Enter" || ev.keyCode === 13)) { wxSearch(inp.value); } };
    row.appendChild(inp); row.appendChild(go); main.appendChild(row);
    var chips = document.createElement("div");
    var u = wxUnit();
    chips.appendChild(wxBtn("\u00B0F", "wx-chip" + (u === "f" ? " on" : ""), function () { try { localStorage.setItem("wx_unit", "f"); } catch (e) {} var c = wxSaved(); if (c) { wxLoad(c); } else { wxShell(); } }));
    chips.appendChild(wxBtn("\u00B0C", "wx-chip" + (u === "c" ? " on" : ""), function () { try { localStorage.setItem("wx_unit", "c"); } catch (e) {} var c = wxSaved(); if (c) { wxLoad(c); } else { wxShell(); } }));
    var saved = wxSaved();
    if (saved) { chips.appendChild(wxBtn("refresh", "wx-chip", function () { wxLoad(saved); })); }
    main.appendChild(chips);
    var body = document.createElement("div"); body.id = "wx-body"; main.appendChild(body);
    return body;
  }
  function wxFetch(url, cb) {
    var req = ++wxReq;
    fetch(url).then(function (r) { if (!r.ok) { throw new Error("http " + r.status); } return r.json(); })
      .then(function (d) { if (req === wxReq) { cb(null, d); } })
      .catch(function (e) { if (req === wxReq) { cb(e); } });
  }
  function wxSearch(q) {
    q = String(q || "").trim();
    if (q.length < 2) { wxMsg("type a city name first."); return; }
    wxMsg("searching for " + q + "...");
    wxFetch("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(q) + "&count=8&language=en&format=json", function (err, d) {
      var body = wxEl("wx-body"); if (!body) { return; }
      body.innerHTML = "";
      if (err) { wxMsg("search failed - check your connection and try again."); return; }
      var res = (d && d.results) || [];
      if (!res.length) { wxMsg("no places found for \"" + q + "\". try another spelling."); return; }
      wxMsg("tap your place:");
      for (var i = 0; i < res.length; i++) {
        (function (r) {
          var label = r.name + (r.admin1 ? ", " + r.admin1 : "") + (r.country ? ", " + r.country : "");
          body.appendChild(wxBtn(wxClean(label), "wx-place", function () {
            var c = { name: r.name, label: label, lat: r.latitude, lon: r.longitude };
            wxSave(c); wxLoad(c);
          }));
        })(res[i]);
      }
    });
  }
  function wxTemp(v) { return (v == null || !isFinite(v)) ? "--" : Math.round(v) + "\u00B0"; }
  function wxTime(iso) {
    var m = /T(\d\d):(\d\d)/.exec(String(iso || "")); if (!m) { return ""; }
    var h = parseInt(m[1], 10), ap = h >= 12 ? "pm" : "am"; h = h % 12; if (h === 0) { h = 12; }
    return h + ":" + m[2] + ap;
  }
  function wxDayName(iso, idx) {
    if (idx === 0) { return "today"; }
    var p = String(iso || "").split("-"); if (p.length < 3) { return iso; }
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return ["sun","mon","tue","wed","thu","fri","sat"][d.getUTCDay()] + " " + (+p[1]) + "/" + (+p[2]);
  }
  function wxLoad(city) {
    var body = wxShell(); if (!body) { return; }
    wxMsg("loading weather for " + wxClean(city.label || city.name) + "...");
    var u = wxUnit();
    var url = "https://api.open-meteo.com/v1/forecast?latitude=" + city.lat + "&longitude=" + city.lon +
      "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m" +
      "&hourly=temperature_2m,weather_code,precipitation_probability" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max" +
      "&temperature_unit=" + (u === "c" ? "celsius" : "fahrenheit") +
      "&wind_speed_unit=" + (u === "c" ? "kmh" : "mph") + "&timezone=auto&forecast_days=7";
    wxFetch(url, function (err, d) {
      var b = wxEl("wx-body"); if (!b) { return; }
      b.innerHTML = "";
      if (err || !d || !d.current) { wxMsg("weather failed to load - check your connection and tap refresh."); return; }
      wxMsg("");
      var cur = d.current;
      var card = document.createElement("div"); card.className = "wx-card";
      var p1 = document.createElement("p"); p1.className = "wx-city"; p1.textContent = wxClean(city.label || city.name); card.appendChild(p1);
      var p2 = document.createElement("p"); p2.className = "wx-big";
      p2.textContent = wxGlyph(cur.weather_code, cur.is_day) + " " + wxTemp(cur.temperature_2m) + (u === "c" ? "C" : "F"); card.appendChild(p2);
      var p3 = document.createElement("p"); p3.className = "wx-cond"; p3.textContent = wxCode(cur.weather_code, cur.is_day); card.appendChild(p3);
      var meta = document.createElement("p"); meta.className = "wx-meta";
      meta.textContent = "feels like " + wxTemp(cur.apparent_temperature) + " \u00B7 humidity " + Math.round(cur.relative_humidity_2m) + "% \u00B7 wind " + Math.round(cur.wind_speed_10m) + (u === "c" ? " km/h" : " mph") +
        (d.daily && d.daily.sunrise ? " \u00B7 sunrise " + wxTime(d.daily.sunrise[0]) + " \u00B7 sunset " + wxTime(d.daily.sunset[0]) : "");
      card.appendChild(meta); b.appendChild(card);
      /* next 12 hours from current local hour */
      if (d.hourly && d.hourly.time) {
        var h3 = document.createElement("h3"); h3.textContent = "next hours"; b.appendChild(h3);
        var nowIso = String(cur.time || ""), start = 0;
        for (var i = 0; i < d.hourly.time.length; i++) { if (d.hourly.time[i] >= nowIso) { start = i; break; } }
        for (var j = start; j < Math.min(start + 12, d.hourly.time.length); j++) {
          var row = document.createElement("div"); row.className = "wx-row";
          var left = document.createElement("span");
          left.textContent = (j === start ? "now" : wxTime(d.hourly.time[j])) + "  " + wxGlyph(d.hourly.weather_code[j], 1) + " " + wxCode(d.hourly.weather_code[j], 1);
          var right = document.createElement("span"); right.className = "wx-r";
          var pp = d.hourly.precipitation_probability ? d.hourly.precipitation_probability[j] : null;
          right.textContent = wxTemp(d.hourly.temperature_2m[j]) + (pp != null ? " \u00B7 " + Math.round(pp) + "% rain" : "");
          row.appendChild(left); row.appendChild(right); b.appendChild(row);
        }
      }
      if (d.daily && d.daily.time) {
        var h4 = document.createElement("h3"); h4.textContent = "7 day forecast"; b.appendChild(h4);
        for (var k = 0; k < d.daily.time.length; k++) {
          var r2 = document.createElement("div"); r2.className = "wx-row";
          var l2 = document.createElement("span");
          l2.textContent = wxDayName(d.daily.time[k], k) + "  " + wxGlyph(d.daily.weather_code[k], 1) + " " + wxCode(d.daily.weather_code[k], 1);
          var rr = document.createElement("span"); rr.className = "wx-r";
          var dp = d.daily.precipitation_probability_max ? d.daily.precipitation_probability_max[k] : null;
          rr.textContent = wxTemp(d.daily.temperature_2m_max[k]) + " / " + wxTemp(d.daily.temperature_2m_min[k]) + (dp != null ? " \u00B7 " + Math.round(dp) + "%" : "");
          r2.appendChild(l2); r2.appendChild(rr); b.appendChild(r2);
        }
      }
      var foot = document.createElement("p"); foot.className = "wx-meta";
      foot.textContent = "weather by open-meteo.com \u00B7 your city is saved on this device only.";
      b.appendChild(foot);
    });
  }
  function enterWeather() {
    showScreen("weather-screen");
    wxStyle();
    var back = wxEl("weather-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    var saved = wxSaved();
    if (saved) { wxLoad(saved); }
    else {
      var body = wxShell();
      wxMsg("");
      if (body) {
        var p = document.createElement("p"); p.className = "wx-cond";
        p.textContent = "search for your city above and tap it - it will be saved on this device for next time.";
        body.appendChild(p);
      }
    }
  }
