/* split/reddit.js - reddit reader, lazy-loaded on open.
   Reddit blocks direct browser JSON (403, no CORS), so posts come
   through the readium-ai Cloudflare worker /reddit route.
   Mia must re-paste ai-worker.js in Cloudflare for this to work.
   Restyled to Figma Make prototype tokens (translated values,
   not Figma-generated code): white, ink #111, secondary #555,
   muted #eee, border #ccc, Georgia titles 20/24, 44px pill chips
   (invert selected), 48px segmented sort, cards 16px padding /
   6px radius / 2px border, meta 13px. */
  var REDDIT_WORKER = "https://readium-ai.mshendrickson11.workers.dev";
  var REDDIT_SUBS = ["aww", "todayilearned", "explainlikeimfive", "science",
    "books", "gaming", "wholesomememes", "mildlyinteresting",
    "MadeMeSmile", "Damnthatsinteresting", "oddlysatisfying"];
  var redditSub = "aww", redditSort = "hot", redditBusy = false, redditPosts = [];
  function rdEl(id) { return document.getElementById(id); }
  function rdMsg(t) { var m = rdEl("reddit-msg"); if (m) { m.textContent = t || ""; } }
  function rdClean(t) { return censor(String(t == null ? "" : t)); }
  function rdBtn(label, fn) {
    var b = document.createElement("button"); b.className = "doc-btn doc-btn2";
    b.textContent = label; b.onclick = fn; return b;
  }

  /* Figma-token restyle: values translated from the Figma Make prototype
     (white/#111/#555/#eee/#ccc, Georgia titles, 44px pill chips,
     48px segmented sort, 16px/6px/2px cards, 13px meta).
     Provenance: translated values, not Figma-generated code. */
  function rdStyle() {
    if (document.getElementById("rd-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "rd-figma-style";
    s.textContent =
      "#reddit-screen{background:#fff;color:#111}" +
      "#reddit-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#reddit-screen h3{font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111;margin:16px 0 8px;text-align:left}" +
      "#reddit-msg{color:#555;font-size:13px}" +
      "#reddit-main .rd-chips{margin:6px 0;text-align:left}" +
      "#reddit-main .rd-chip{display:inline-block;min-height:44px;padding:10px 16px;margin:0 6px 8px 0;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box;width:auto !important}" +
      "#reddit-main .rd-chip.rd-on{background:#111 !important;color:#fff !important;border-color:#111 !important}" +
      "#reddit-main .rd-sortrow{display:table;width:100%;border:2px solid #ccc;border-radius:6px;overflow:hidden;margin:8px 0;box-sizing:border-box}" +
      "#reddit-main .rd-sort{display:table-cell;width:33.33%;min-height:48px;height:48px;padding:12px 0;border:0 !important;border-radius:0 !important;background:#eee !important;color:#555 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box}" +
      "#reddit-main .rd-sort.rd-on{background:#111 !important;color:#fff !important}" +
      "#reddit-main .rd-custom{overflow:hidden;margin:8px 0}" +
      "#reddit-main .rd-input{display:block;float:left;width:72%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:0}" +
      "#reddit-main .rd-go{display:block;float:right;width:24%;min-height:48px;padding:10px 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box}" +
      "#reddit-main .rd-back{display:inline-block;min-height:44px;padding:10px 16px;margin:0 0 8px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;width:auto !important}" +
      "#reddit-main .rd-card{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:left;cursor:pointer;background:#fff}" +
      "#reddit-main .rd-title{display:block;font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111}" +
      "#reddit-main .rd-meta{font-size:13px;line-height:1.45;color:#555;margin:6px 0 0}" +
      "#reddit-main .rd-body{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:left;white-space:pre-wrap;background:#fff;color:#111;font-size:16px;line-height:1.5}" +
      "#reddit-main .rd-comment{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:left;background:#fff;color:#111}" +
      "#reddit-main .rd-who{display:block;font-size:13px;color:#555;margin:0 0 6px}" +
      "#reddit-main .rd-empty{color:#555;font-size:14px;padding:16px 0}";
    document.head.appendChild(s);
  }
  function rdFetch(qs, cb) {
    if (redditBusy) { return; } redditBusy = true; rdMsg("loading...");
    var x = new XMLHttpRequest();
    x.open("GET", REDDIT_WORKER + "/reddit?" + qs, true);
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; } redditBusy = false;
      var data = null;
      try { data = JSON.parse(x.responseText || "{}"); } catch (e) {}
      if (x.status !== 200 || !data || data.error) {
        rdMsg("reddit is not loading right now — try again in a bit.");
        cb(null); return;
      }
      rdMsg(""); cb(data);
    };
    x.onerror = function () { redditBusy = false; rdMsg("reddit is not loading right now."); cb(null); };
    x.send();
  }
  function rdPicker(main) {
    var row = document.createElement("div"); row.className = "rd-chips";
    for (var i = 0; i < REDDIT_SUBS.length; i++) {
      (function (sub) {
        var b = rdBtn("r/" + sub, function () { redditSub = sub; rdLoadList(); });
        b.className = "rd-chip" + (sub === redditSub ? " rd-on" : "");
        row.appendChild(b);
      })(REDDIT_SUBS[i]);
    }
    main.appendChild(row);
    var row2 = document.createElement("div"); row2.className = "rd-custom";
    var inp = document.createElement("input");
    inp.className = "rd-input"; inp.type = "text"; inp.maxLength = 21;
    inp.placeholder = "custom subreddit name...";
    row2.appendChild(inp);
    var go = rdBtn("go", function () {
      var v = (inp.value || "").replace(/^r\//, "").trim();
      if (!/^[A-Za-z0-9_]{2,21}$/.test(v)) { rdMsg("that subreddit name does not look right."); return; }
      redditSub = v; rdLoadList();
    });
    go.className = "rd-go"; row2.appendChild(go);
    main.appendChild(row2);
    var row3 = document.createElement("div"); row3.className = "rd-sortrow";
    ["hot", "new", "top"].forEach(function (sort) {
      var b = rdBtn(sort, function () { redditSort = sort; rdLoadList(); });
      b.className = "rd-sort" + (sort === redditSort ? " rd-on" : "");
      row3.appendChild(b);
    });
    main.appendChild(row3);
  }
  function rdLoadList() {
    var main = rdEl("reddit-main"); if (!main) { return; }
    main.innerHTML = ""; rdPicker(main);
    var list = document.createElement("div"); list.id = "reddit-list";
    main.appendChild(list);
    rdFetch("sub=" + encodeURIComponent(redditSub) + "&sort=" + redditSort, function (data) {
      if (!data) { return; }
      redditPosts = data.posts || [];
      if (!redditPosts.length) { list.className = "rd-empty"; list.textContent = "no posts found in r/" + redditSub + "."; return; }
      redditPosts.forEach(function (p) {
        var d = document.createElement("div"); d.className = "rd-card";
        var t = document.createElement("b"); t.className = "rd-title"; t.textContent = rdClean(p.title);
        d.appendChild(t);
        var meta = document.createElement("div"); meta.className = "rd-meta";
        meta.textContent = "▲ " + p.score + " · " + p.comments + " comments · u/" + rdClean(p.author) +
          (p.domain && p.domain.indexOf("self.") !== 0 ? " · " + p.domain : "");
        d.appendChild(meta);
        d.onclick = function () { rdOpenPost(p); };
        list.appendChild(d);
      });
    });
  }
  function rdOpenPost(p) {
    var main = rdEl("reddit-main"); if (!main) { return; }
    main.innerHTML = "";
    var row = document.createElement("div");
    var backB = rdBtn("← r/" + redditSub, rdLoadList); backB.className = "rd-back";
    row.appendChild(backB);
    main.appendChild(row);
    var h = document.createElement("h2"); h.textContent = rdClean(p.title);
    main.appendChild(h);
    var meta = document.createElement("p"); meta.className = "rd-meta";
    meta.textContent = "▲ " + p.score + " · " + p.comments + " comments · u/" + rdClean(p.author);
    main.appendChild(meta);
    if (p.selftext) {
      var body = document.createElement("div"); body.className = "rd-body";
      body.textContent = rdClean(p.selftext.slice(0, 4000));
      main.appendChild(body);
    } else if (p.url) {
      var note = document.createElement("p"); note.className = "rd-meta";
      note.textContent = "this post is a link/picture post — text reader shows comments below.";
      main.appendChild(note);
    }
    var box = document.createElement("div"); main.appendChild(box);
    rdFetch("sub=" + encodeURIComponent(redditSub) + "&id=" + encodeURIComponent(p.id), function (data) {
      if (!data) { return; }
      var comments = data.comments || [];
      if (!comments.length) { box.className = "rd-empty"; box.textContent = "no comments yet."; return; }
      var head = document.createElement("h3"); head.textContent = "top comments";
      box.appendChild(head);
      comments.forEach(function (c) {
        var d = document.createElement("div"); d.className = "rd-comment";
        var who = document.createElement("b"); who.className = "rd-who";
        who.textContent = "u/" + rdClean(c.author) + " · ▲ " + c.score;
        d.appendChild(who);
        var txt = document.createElement("div"); txt.style.whiteSpace = "pre-wrap";
        txt.textContent = rdClean(String(c.body || "").slice(0, 1500));
        d.appendChild(txt); box.appendChild(d);
      });
    });
  }
  function enterReddit() {
    /* readium+ gate: tile calls THIS enterReddit after first load,
       so the check must live here too, not only in the core stub */
    if (typeof plusGate === "function") {
      plusGate("reddit reader", "reddit-screen", "reddit-main", "reddit-msg", rdEnter);
      return;
    }
    rdEnter();
  }
  function rdEnter() {
    rdStyle();
    showScreen("reddit-screen");
    var back = rdEl("reddit-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    rdLoadList();
  }
