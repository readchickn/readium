/* split/pin.js - pinterest, lazy-loaded on open */
/* ---------- pinterest (official widget embed) ---------- */
  var pinScriptAdded = false;
  var pinScriptFailed = false;
  var pinCurrentUrl = "https://www.pinterest.com/pinterest/";
  // if the pinterest widget script runs but renders nothing (kindle often
  // shows a blank box), say so plainly and offer the working link instead.
  // (2026-11-25, suggestion #20)
  /* figma-token restyle: grayscale e-ink, Georgia headings, 44px+ targets,
     cards 2px border/6px radius. Translated values from the
     Figma Make prototype, not Figma-generated code. */
  function pinStyle() {
    if (document.getElementById("pin-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "pin-figma-style";
    s.textContent =
      "#pinterest-screen{background:#fff;color:#111}" +
      "#pinterest-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#pinterest-screen h3{font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111;margin:16px 0 8px;text-align:left}" +
      "#pin-msg,#pin-app-msg{color:#555;font-size:13px}" +
      "#pinterest-screen .pin-btn{min-height:48px;padding:12px 16px;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#pinterest-screen .pin-btn2{background:#fff !important;color:#111 !important;border-color:#ccc !important}" +
      "#pinterest-screen .pin-tab-on{background:#111 !important;color:#fff !important;border-color:#111 !important}" +
      "#pinterest-screen input{display:block;width:100%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:8px 0}" +
      "#pinterest-screen .pin-card{float:left;width:50%;padding:4px;box-sizing:border-box}" +
      "#pinterest-screen .pin-card-in{border:2px solid #ccc;border-radius:6px;padding:8px;background:#fff;cursor:pointer;box-sizing:border-box}" +
      "#pinterest-screen .pin-card-in img{display:block;width:100%;height:auto;border-radius:4px}" +
      "#pinterest-screen .pin-card-t{font:700 15px/1.35 Georgia,'Times New Roman',serif;color:#111;text-align:left;margin:8px 0 0}" +
      "#pinterest-screen .pin-card-s{font-size:13px;color:#555;text-align:left;margin:4px 0 0}" +
      "#pinterest-screen .pin-note{color:#555;font-size:14px;padding:16px 0}" +
      "#pin-detail-title{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;text-align:left}" +
      "#pin-detail-desc{font-size:16px;line-height:1.5;color:#111;text-align:left}" +
      "#pin-detail-img{max-width:100%;border:2px solid #ccc;border-radius:6px}" +
      "#pinterest-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}";
    document.head.appendChild(s);
  }
  function pinCheckEmbed(box) {
    setTimeout(function () {
      if (!box || box.querySelector("iframe")) { return; }
      box.innerHTML = "";
      var p = document.createElement("p");
      p.textContent = "pinterest would not load here - tap below to open it on pinterest.";
      box.appendChild(p);
      var b = document.createElement("button");
      b.textContent = "open on pinterest";
      b.onclick = function () { window.open(pinCurrentUrl || "https://www.pinterest.com", "_blank"); };
      box.appendChild(b);
    }, 4000);
  }
  function pinShowUrl(raw) {
    var box = document.getElementById("pin-widget-box");
    var msg = document.getElementById("pin-msg");
    var url = String(raw || "").replace(/^\s+|\s+$/g, "");
    var saveIt = (arguments.length < 2 || arguments[1] !== false);
    if (!url) { msg.textContent = "paste a pinterest link first!"; return; }
    if (url.indexOf("http") !== 0) { url = "https://" + url; }
    if (url.indexOf("pinterest.") === -1) { msg.textContent = "that does not look like a pinterest link."; return; }
    var parts = url.replace(/^https?:\/\//, "").split("/").filter(function (x) { return !!x; });
    if (parts[0] && parts[0].indexOf("pin.it") !== -1) { msg.textContent = "short pin.it links can't embed — use 'open on pinterest' for those."; return; }
    pinCurrentUrl = url;
    if (saveIt) { try { localStorage.setItem("pinterest_last_url", url); } catch (e) {} }
    if (saveIt) { backupSetting("pinterest_last_url", url); }
    var isBoard = parts.length >= 3;
    box.innerHTML = "";
    var a = document.createElement("a");
    a.setAttribute("data-pin-do", isBoard ? "embedBoard" : "embedUser");
    a.setAttribute("data-pin-board-width", String(Math.max(200, Math.min(900, (window.innerWidth || 400) - 32))));
    a.setAttribute("data-pin-scale-height", "240");
    a.setAttribute("data-pin-scale-width", "80");
    a.href = url;
    a.textContent = isBoard ? "pinterest board" : "pinterest profile";
    box.appendChild(a);
    msg.textContent = isBoard ? "loading board..." : "loading profile...";
    if (window.PinUtils && window.PinUtils.build) { window.PinUtils.build(); msg.textContent = ""; pinCheckEmbed(box); }
    else if (!pinScriptAdded || pinScriptFailed) {
      pinScriptAdded = true;
      pinScriptFailed = false;
      var sc = document.createElement("script");
      sc.async = true; sc.defer = true; sc.src = "https://assets.pinterest.com/js/pinit.js";
      sc.onload = function () { if (window.PinUtils && window.PinUtils.build) { window.PinUtils.build(); } msg.textContent = ""; pinCheckEmbed(box); };
      sc.onerror = function () { pinScriptFailed = true; msg.textContent = "pinterest would not load here — try 'open on pinterest'."; };
      document.body.appendChild(sc);
    } else { msg.textContent = "pinterest is still loading — tap 'show it' again or use 'open on pinterest'."; }
  }
  function enterPinterest() {
    pinStyle();
    showScreen("pinterest-screen");
    var pfb = document.getElementById("pin-full-btn");
    if (pfb) { pfb.textContent = "full screen"; }
    pinAppEnter();
  }
  document.getElementById("apps-pinterest-btn").onclick = function () { enterPinterest(); };
  document.getElementById("pin-load-btn").onclick = function () {
    var v = document.getElementById("pin-url-input").value;
    pinShowUrl(v);
  };
  document.getElementById("pin-open-btn").onclick = function () {
    window.open(pinCurrentUrl || "https://www.pinterest.com", "_blank");
  };
  /* pinterest username shortcut: type a username, the link fills itself in */
  var pinUserInput = document.getElementById("pin-user-input");
  if (pinUserInput) {
    pinUserInput.addEventListener("input", function () {
      var u = pinUserInput.value.replace(/[^a-zA-Z0-9_]/g, "");
      if (u !== pinUserInput.value) { pinUserInput.value = u; }
      document.getElementById("pin-url-input").value = u ? "pinterest.com/" + u + "/" : "";
    });
    pinUserInput.addEventListener("change", function () {
      var v = document.getElementById("pin-url-input").value;
      if (v) { pinShowUrl(v); }
    });
  }
  /* pinterest zoom: make the pins bigger to see them up close */
  var pinZoom = 1;
  function pinSetZoom(z) {
    pinZoom = Math.max(1, Math.min(2.5, z));
    var box = document.getElementById("pin-widget-box");
    if (box) { box.style.transform = "scale(" + pinZoom + ")"; box.style.transformOrigin = "top left"; }
    var lbl = document.getElementById("pin-zoom-label");
    if (lbl) { lbl.textContent = pinZoom === 1 ? "" : ("zoom " + pinZoom + "x"); }
  }
  document.getElementById("pin-zoom-in-btn").onclick = function () { pinSetZoom(pinZoom + 0.5); };
  document.getElementById("pin-zoom-out-btn").onclick = function () { pinSetZoom(pinZoom - 0.5); };
  document.getElementById("pin-zoom-reset-btn").onclick = function () { pinSetZoom(1); };
  /* pinterest full screen: hide the controls and fill the whole screen.
     kindle browsers usually can't do real fullscreen, so the layout fallback
     (a fixed full-screen panel) is what actually does it there. */
  document.getElementById("pin-full-btn").onclick = function () {
    var scr = document.getElementById("pinterest-screen");
    var btn = document.getElementById("pin-full-btn");
    if (!scr) { return; }
    var on = scr.className.indexOf("pin-full") === -1;
    scr.className = on ? (scr.className + " pin-full").replace(/^\s+/, "") : scr.className.replace(/\s*pin-full/g, "");
    if (btn) { btn.textContent = on ? "exit full screen" : "full screen"; }
    if (on) {
      try { if (scr.requestFullscreen) { scr.requestFullscreen(); } } catch (e) {}
      if (document.getElementById("pin-fallback").className.indexOf("pin-hidden") === -1) { pinShowUrl(pinCurrentUrl, false); }
    }
  };
  try {
    document.addEventListener("fullscreenchange", function () {
      if (document.fullscreenElement) { return; }
      var scr = document.getElementById("pinterest-screen");
      var btn = document.getElementById("pin-full-btn");
      if (scr && scr.className.indexOf("pin-full") !== -1) {
        scr.className = scr.className.replace(/\s*pin-full/g, "");
        if (btn) { btn.textContent = "full screen"; }
      }
    });
  } catch (e9) {}
  document.getElementById("pinterest-back-btn").onclick = function () { showScreen("apps-screen"); };


/* ---------- pinterest app v1 (read-only, own Pinterest app + worker) ----------
   Fill these two in when Pinterest trial access is approved and the
   Cloudflare worker is deployed (pinterest-setup-steps.md). Empty =
   'connecting soon' + widget fallback only. NEVER put the app secret
   here -- it lives only in the worker.
   Token syncs across devices via private RTDB pinSync/<uid>
   (own-account-only rules, mods/founders excluded; Mia approved
   2026-12-22). Disconnect clears local + cloud (all devices). */
  var PIN_CLIENT_ID = "";
  var PIN_WORKER = "";
  var PIN_SCOPES = "pins:read boards:read user_accounts:read";
  var pinState = { mode: "saved", query: "", bookmark: "", boardId: "", boardBookmark: "",
                   savedLoaded: false, boardsLoaded: false, detailFrom: "saved", busy: false };
  function pinConfigured() { return !!(PIN_CLIENT_ID && PIN_WORKER); }
  function pinEl(id) { return document.getElementById(id); }
  function pinMsg(t) { var m = pinEl("pin-app-msg"); if (m) { m.textContent = t || ""; } }
  function pinSafeUrl(u) {
    u = String(u || "");
    return /^https:\/\//i.test(u) ? u : "";
  }
  function pinTokenKey() { var u = myUid(); return u ? ("pin_token_" + u) : ""; }
  function pinLoadToken() {
    var k = pinTokenKey(); if (!k) { return null; }
    try { var t = JSON.parse(localStorage.getItem(k) || "null"); return (t && t.access) ? t : null; }
    catch (e) { return null; }
  }
  function pinSaveToken(t, skipCloud) {
    var k = pinTokenKey(); if (!k) { return; }
    try { localStorage.setItem(k, JSON.stringify(t)); } catch (e) {}
    if (!skipCloud) { pinSyncSave(t); }
  }
  function pinClearToken() {
    var k = pinTokenKey(); if (!k) { return; }
    try { localStorage.removeItem(k); } catch (e) {}
    pinSyncClear();
  }
  /* cross-device sync: pinSync/<uid> is own-account-only in rules */
  function pinSyncRef() {
    var u = myUid();
    if (!u || typeof db === "undefined" || !db) { return null; }
    try { return db.ref("pinSync/" + u); } catch (e) { return null; }
  }
  function pinSyncSave(t) {
    var ref = pinSyncRef(); if (!ref || !t || !t.access) { return; }
    var o = { access: String(t.access), exp: t.exp || 0, at: t.at || Date.now() };
    if (t.refresh) { o.refresh = String(t.refresh); }
    if (t.refreshExp) { o.refreshExp = t.refreshExp; }
    try { ref.set(o); } catch (e) {}
  }
  function pinSyncClear() {
    var ref = pinSyncRef(); if (!ref) { return; }
    try { ref.remove(); } catch (e) {}
  }
  function pinSyncLoad(cb) {
    var ref = pinSyncRef();
    var uid = myUid();
    if (!ref) { cb(!!pinLoadToken()); return; }
    var done = false;
    function finish() { if (!done) { done = true; cb(!!pinLoadToken()); } }
    setTimeout(finish, 4000);
    try {
      ref.once("value", function (snap) {
        if (myUid() !== uid) { finish(); return; }
        var cloud = snap ? snap.val() : null;
        var local = pinLoadToken();
        if (cloud && cloud.access) {
          var cloudAt = cloud.at || 0, localAt = (local && local.at) || 0;
          if (!local || cloudAt > localAt || (!localAt && (cloud.exp || 0) > (local.exp || 0))) {
            pinSaveToken(cloud, true);
          } else if (localAt > cloudAt) { pinSyncSave(local); }
        } else if (local) { pinSyncSave(local); }
        finish();
      }, function () { finish(); });
    } catch (e) { finish(); }
  }
  function pinTokenFromResponse(j) {
    if (!j || !j.access_token) { return null; }
    var now = Date.now();
    return { access: j.access_token,
             refresh: j.refresh_token || "",
             exp: now + ((j.expires_in || 2592000) * 1000),
             refreshExp: now + ((j.refresh_token_expires_in || 31536000) * 1000),
             at: now };
  }
  function pinXhr(method, url, headers, body, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    for (var h in headers) { if (headers.hasOwnProperty(h)) { x.setRequestHeader(h, headers[h]); } }
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; }
      var j = null;
      try { j = JSON.parse(x.responseText || "null"); } catch (e) {}
      cb(x.status, j);
    };
    x.onerror = function () { cb(0, null); };
    x.send(body || null);
  }
  function pinForm(obj) {
    var parts = [];
    for (var k in obj) { if (obj.hasOwnProperty(k)) { parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(obj[k])); } }
    return parts.join("&");
  }
  function pinRefresh(cb) {
    var t = pinLoadToken();
    if (!t || !t.refresh) { cb(false); return; }
    pinXhr("POST", PIN_WORKER + "/refresh",
      { "Content-Type": "application/x-www-form-urlencoded" },
      pinForm({ grant_type: "refresh_token", refresh_token: t.refresh }),
      function (status, j) {
        var nt = pinTokenFromResponse(j);
        if (status >= 200 && status < 300 && nt) {
          if (!nt.refresh) { nt.refresh = t.refresh; nt.refreshExp = t.refreshExp; }
          pinSaveToken(nt); cb(true); return;
        }
        if (status === 400 || status === 401) { pinClearToken(); }
        cb(false);
      });
  }
  function pinEnsureToken(cb) {
    var t = pinLoadToken();
    if (!t) { cb(false); return; }
    if (t.exp > Date.now() + 60000) { cb(true); return; }
    pinRefresh(cb);
  }
  function pinApi(path, cb, attempt, retriedAuth) {
    attempt = attempt || 0;
    pinEnsureToken(function (ok) {
      if (!ok) { cb(401, null); return; }
      var t = pinLoadToken();
      pinXhr("GET", PIN_WORKER + "/api" + path,
        { "Authorization": "Bearer " + t.access }, null,
        function (status, j) {
          if (status === 401 && !retriedAuth) {
            pinRefresh(function (rok) {
              if (rok) { pinApi(path, cb, attempt, true); } else { cb(401, null); }
            });
            return;
          }
          if ((status === 0 || status >= 500) && attempt < 2) {
            setTimeout(function () { pinApi(path, cb, attempt + 1, retriedAuth); }, 800 * (attempt + 1));
            return;
          }
          cb(status, j);
        });
    });
  }
  function pinShow(view) {
    pinEl("pin-connect-view").className = (view === "connect") ? "" : "pin-hidden";
    pinEl("pin-main-view").className = (view === "main") ? "" : "pin-hidden";
  }
  function pinPane(name) {
    pinEl("pin-pane-saved").className = (name === "saved") ? "" : "pin-hidden";
    pinEl("pin-pane-boards").className = (name === "boards") ? "" : "pin-hidden";
    pinEl("pin-pane-detail").className = (name === "detail") ? "" : "pin-hidden";
    pinEl("pin-tab-saved").className = "pin-btn" + (name === "saved" ? " pin-tab-on" : " pin-btn2");
    pinEl("pin-tab-boards").className = "pin-btn" + (name === "boards" ? " pin-tab-on" : " pin-btn2");
    var sc = pinEl("pin-scroll"); if (sc) { sc.scrollTop = 0; }
  }
  function pinLazy(root) {
    var imgs = root.getElementsByTagName("img");
    var i, img;
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (entries) {
        for (var n = 0; n < entries.length; n++) {
          if (entries[n].isIntersecting) {
            var el = entries[n].target;
            if (el.getAttribute("data-src")) { el.src = el.getAttribute("data-src"); el.removeAttribute("data-src"); }
            io.unobserve(el);
          }
        }
      });
      for (i = 0; i < imgs.length; i++) { if (imgs[i].getAttribute("data-src")) { io.observe(imgs[i]); } }
    } else {
      for (i = 0; i < imgs.length; i++) {
        img = imgs[i];
        if (img.getAttribute("data-src")) { img.src = img.getAttribute("data-src"); img.removeAttribute("data-src"); }
      }
    }
  }
  function pinImageUrl(pin, big) {
    try {
      var imgs = pin.media.images;
      var order = big ? ["1200x", "600x", "400x", "150x"] : ["400x", "600x", "150x", "1200x"];
      for (var i = 0; i < order.length; i++) {
        if (imgs[order[i]] && imgs[order[i]].url) { return pinSafeUrl(imgs[order[i]].url); }
      }
    } catch (e) {}
    return "";
  }
  function pinCard(pin, from) {
    var wrap = document.createElement("div"); wrap.className = "pin-card";
    var card = document.createElement("div"); card.className = "pin-card-in";
    var img = document.createElement("img"); img.alt = "";
    var src = pinImageUrl(pin, false);
    if (src) { img.setAttribute("data-src", src); }
    card.appendChild(img);
    var t = document.createElement("div"); t.className = "pin-card-t";
    t.textContent = pin.title || pin.description || "pin";
    card.appendChild(t);
    card.onclick = function () { pinDetail(pin, from); };
    wrap.appendChild(card);
    return wrap;
  }
  function pinRenderPins(gridId, items, append, from) {
    var grid = pinEl(gridId);
    if (!append) { grid.innerHTML = ""; }
    if (!items || !items.length) {
      if (!append) {
        var p = document.createElement("p"); p.className = "pin-note";
        p.textContent = "no pins here yet.";
        grid.appendChild(p);
      }
      return;
    }
    for (var i = 0; i < items.length; i++) { grid.appendChild(pinCard(items[i], from)); }
    pinLazy(grid);
  }
  function pinLoadSaved(append) {
    if (pinState.busy) { return; }
    pinState.busy = true;
    pinMsg(append ? "loading more..." : "loading your pins...");
    var path;
    if (pinState.mode === "search") {
      path = "/search/pins?query=" + encodeURIComponent(pinState.query) + "&page_size=20";
    } else {
      path = "/pins?page_size=20";
    }
    if (append && pinState.bookmark) { path += "&bookmark=" + encodeURIComponent(pinState.bookmark); }
    pinApi(path, function (status, j) {
      pinState.busy = false;
      if (status === 401) { pinMsg("pinterest connection expired — connect again."); pinShow("connect"); return; }
      if (status < 200 || status >= 300 || !j) { pinMsg("could not load pins — try again in a bit."); return; }
      pinMsg("");
      pinState.savedLoaded = true;
      pinState.bookmark = j.bookmark || "";
      pinRenderPins("pin-grid", j.items, append, "saved");
      pinEl("pin-more-btn").className = pinState.bookmark ? "pin-btn pin-btn2" : "pin-btn pin-btn2 pin-hidden";
    });
  }
  function pinLoadBoards() {
    if (pinState.busy) { return; }
    pinState.busy = true;
    pinMsg("loading your boards...");
    pinApi("/boards?page_size=50", function (status, j) {
      pinState.busy = false;
      if (status === 401) { pinMsg("pinterest connection expired — connect again."); pinShow("connect"); return; }
      if (status < 200 || status >= 300 || !j) { pinMsg("could not load boards — try again in a bit."); return; }
      pinMsg("");
      pinState.boardsLoaded = true;
      var grid = pinEl("pin-boards");
      grid.innerHTML = "";
      var items = j.items || [];
      if (!items.length) {
        var p = document.createElement("p"); p.className = "pin-note";
        p.textContent = "no boards yet.";
        grid.appendChild(p);
        return;
      }
      for (var i = 0; i < items.length; i++) {
        (function (board) {
          var wrap = document.createElement("div"); wrap.className = "pin-card";
          var card = document.createElement("div"); card.className = "pin-card-in";
          var img = document.createElement("img"); img.alt = "";
          var thumb = "";
          try { thumb = pinSafeUrl(board.media.pin_thumbnail_urls[0]); } catch (e) {}
          if (thumb) { img.setAttribute("data-src", thumb); }
          card.appendChild(img);
          var t = document.createElement("div"); t.className = "pin-card-t";
          t.textContent = board.name || "board";
          card.appendChild(t);
          var s = document.createElement("div"); s.className = "pin-card-s";
          s.textContent = ((board.pin_count != null) ? (board.pin_count + " pins") : "") +
            ((board.privacy && board.privacy !== "PUBLIC") ? " · private" : "");
          card.appendChild(s);
          card.onclick = function () { pinOpenBoard(board); };
          wrap.appendChild(card);
          grid.appendChild(wrap);
        })(items[i]);
      }
      pinLazy(grid);
    });
  }
  function pinOpenBoard(board) {
    pinState.boardId = board.id;
    pinState.boardBookmark = "";
    pinEl("pin-board-title").textContent = board.name || "board";
    pinEl("pin-boards-list").className = "pin-hidden";
    pinEl("pin-board-pins").className = "";
    pinLoadBoardPins(false);
  }
  function pinLoadBoardPins(append) {
    if (pinState.busy || !pinState.boardId) { return; }
    pinState.busy = true;
    pinMsg("loading board pins...");
    var path = "/boards/" + encodeURIComponent(pinState.boardId) + "/pins?page_size=25";
    if (append && pinState.boardBookmark) { path += "&bookmark=" + encodeURIComponent(pinState.boardBookmark); }
    pinApi(path, function (status, j) {
      pinState.busy = false;
      if (status === 401) { pinMsg("pinterest connection expired — connect again."); pinShow("connect"); return; }
      if (status < 200 || status >= 300 || !j) { pinMsg("could not load this board — try again in a bit."); return; }
      pinMsg("");
      pinState.boardBookmark = j.bookmark || "";
      pinRenderPins("pin-board-grid", j.items, append, "boards");
      pinEl("pin-board-more-btn").className = pinState.boardBookmark ? "pin-btn pin-btn2" : "pin-btn pin-btn2 pin-hidden";
    });
  }
  function pinLoadProfile() {
    pinApi("/user_account", function (status, j) {
      if (status >= 200 && status < 300 && j && j.username) {
        pinEl("pin-profile-line").textContent = "connected as @" + j.username;
      }
    });
  }
  function pinDetail(pin, from) {
    pinState.detailFrom = from || "saved";
    var img = pinEl("pin-detail-img");
    var src = pinImageUrl(pin, true);
    img.src = src || "";
    img.alt = pin.title || "";
    pinEl("pin-detail-title").textContent = pin.title || "pin";
    pinEl("pin-detail-desc").textContent = pin.description || "";
    var link = pinSafeUrl(pin.link);
    var srcBtn = pinEl("pin-detail-source");
    srcBtn.className = link ? "pin-btn" : "pin-btn pin-hidden";
    srcBtn.onclick = function () { if (link) { window.open(link, "_blank"); } };
    pinEl("pin-detail-open").onclick = function () {
      window.open("https://www.pinterest.com/pin/" + encodeURIComponent(pin.id || "") + "/", "_blank");
    };
    pinPane("detail");
  }
  function pinRedirectUri() { return location.origin + location.pathname; }
  function pinConnect() {
    if (!pinConfigured()) {
      pinEl("pin-connect-status").textContent = "pinterest connecting soon — waiting on pinterest approval. the board link box below still works!";
      return;
    }
    if (!myUid()) {
      pinEl("pin-connect-status").textContent = "sign in to readium first, then connect pinterest.";
      return;
    }
    var state = "";
    try {
      var buf = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) { state += ("0" + buf[i].toString(16)).slice(-2); }
    } catch (e) { state = String(Date.now()) + String(Math.random()).slice(2); }
    try { sessionStorage.setItem("pin_oauth_state", state); } catch (e2) {}
    try { localStorage.setItem("pin_oauth_state", state); } catch (e3) {}
    location.href = "https://www.pinterest.com/oauth/?client_id=" + encodeURIComponent(PIN_CLIENT_ID) +
      "&redirect_uri=" + encodeURIComponent(pinRedirectUri()) +
      "&response_type=code&scope=" + encodeURIComponent(PIN_SCOPES) +
      "&state=" + encodeURIComponent(state);
  }
  function pinExchange(code, redirectUri, tries) {
    if (!myUid()) {
      if ((tries || 0) < 30) {
        setTimeout(function () { pinExchange(code, redirectUri, (tries || 0) + 1); }, 1000);
      }
      return;
    }
    pinXhr("POST", PIN_WORKER + "/oauth",
      { "Content-Type": "application/x-www-form-urlencoded" },
      pinForm({ grant_type: "authorization_code", code: code, redirect_uri: redirectUri }),
      function (status, j) {
        try { sessionStorage.removeItem("pin_oauth_code"); } catch (e) {}
        var t = pinTokenFromResponse(j);
        if (status >= 200 && status < 300 && t) {
          pinSaveToken(t);
          enterPinterest();
          pinMsg("pinterest connected!");
        } else {
          enterPinterest();
          pinMsg("pinterest connect did not finish — tap connect and try again.");
        }
      });
  }
  function pinHandleCallback() {
    var q = location.search || "";
    if (q.indexOf("code=") === -1) { return; }
    var params = {};
    var pairs = q.replace(/^\?/, "").split("&");
    for (var i = 0; i < pairs.length; i++) {
      var kv = pairs[i].split("=");
      if (kv[0]) { params[decodeURIComponent(kv[0])] = decodeURIComponent((kv[1] || "").replace(/\+/g, " ")); }
    }
    if (!params.code) { return; }
    var saved = "";
    try { saved = sessionStorage.getItem("pin_oauth_state") || ""; } catch (e) {}
    if (!saved) { try { saved = localStorage.getItem("pin_oauth_state") || ""; } catch (e2) {} }
    try { sessionStorage.removeItem("pin_oauth_state"); } catch (e3) {}
    try { localStorage.removeItem("pin_oauth_state"); } catch (e4) {}
    try { history.replaceState(null, "", location.pathname); } catch (e5) {}
    if (!saved || params.state !== saved) { return; }
    if (!pinConfigured()) { return; }
    try { sessionStorage.setItem("pin_oauth_code", params.code); } catch (e6) {}
    pinExchange(params.code, pinRedirectUri(), 0);
  }
  function pinAppEnter() {
    var status = pinEl("pin-connect-status");
    if (!pinConfigured()) {
      pinShow("connect");
      if (status) { status.textContent = "pinterest connecting soon — waiting on pinterest approval. the board link box below still works!"; }
      return;
    }
    if (!myUid()) {
      pinShow("connect");
      if (status) { status.textContent = "sign in to readium first, then connect pinterest."; }
      return;
    }
    pinSyncLoad(function (has) {
      if (has) {
        pinShow("main");
        pinPane("saved");
        pinLoadProfile();
        if (!pinState.savedLoaded) { pinLoadSaved(false); }
      } else {
        pinShow("connect");
        if (status) { status.textContent = ""; }
      }
    });
  }
  pinEl("pin-connect-btn").onclick = pinConnect;
  pinEl("pin-disconnect-btn").onclick = function () {
    pinClearToken();
    pinState.savedLoaded = false; pinState.boardsLoaded = false;
    pinEl("pin-profile-line").textContent = "";
    pinShow("connect");
    pinMsg("pinterest disconnected on all your devices.");
  };
  pinEl("pin-tab-saved").onclick = function () {
    pinPane("saved");
    if (!pinState.savedLoaded) { pinLoadSaved(false); }
  };
  pinEl("pin-tab-boards").onclick = function () {
    pinPane("boards");
    if (!pinState.boardsLoaded) { pinLoadBoards(); }
  };
  pinEl("pin-search-btn").onclick = function () {
    var q = pinEl("pin-search-input").value.replace(/^\s+|\s+$/g, "");
    if (!q) { pinMsg("type something to search first!"); return; }
    pinState.mode = "search"; pinState.query = q; pinState.bookmark = "";
    pinEl("pin-saved-label").textContent = "results for \"" + q + "\"";
    pinEl("pin-search-clear").className = "pin-btn pin-btn2";
    pinLoadSaved(false);
  };
  pinEl("pin-search-clear").onclick = function () {
    pinState.mode = "saved"; pinState.query = ""; pinState.bookmark = "";
    pinEl("pin-search-input").value = "";
    pinEl("pin-saved-label").textContent = "your saved pins";
    pinEl("pin-search-clear").className = "pin-btn pin-btn2 pin-hidden";
    pinLoadSaved(false);
  };
  pinEl("pin-more-btn").onclick = function () { pinLoadSaved(true); };
  pinEl("pin-board-more-btn").onclick = function () { pinLoadBoardPins(true); };
  pinEl("pin-board-back").onclick = function () {
    pinEl("pin-board-pins").className = "pin-hidden";
    pinEl("pin-boards-list").className = "";
  };
  pinEl("pin-detail-back").onclick = function () { pinPane(pinState.detailFrom); };
  pinEl("pin-fallback-toggle").onclick = function () {
    var fb = pinEl("pin-fallback");
    var open = fb.className.indexOf("pin-hidden") !== -1;
    fb.className = open ? "" : "pin-hidden";
    this.textContent = open ? "hide board link box" : "paste a board link";
    if (open && !pinEl("pin-widget-box").innerHTML) {
      var last = "";
      try { last = localStorage.getItem("pinterest_last_url") || ""; } catch (e) {}
      pinEl("pin-url-input").value = last;
      pinShowUrl(last || "https://www.pinterest.com/pinterest/", false);
    }
  };
  pinHandleCallback();

