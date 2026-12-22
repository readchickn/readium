/* split/reddit.js - reddit reader, lazy-loaded on open.
   Reddit blocks direct browser JSON (403, no CORS), so posts come
   through the readium-ai Cloudflare worker /reddit route.
   Mia must re-paste ai-worker.js in Cloudflare for this to work. */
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
    var row = document.createElement("div"); row.className = "doc-row";
    row.style.flexWrap = "wrap";
    for (var i = 0; i < REDDIT_SUBS.length; i++) {
      (function (sub) {
        var b = rdBtn("r/" + sub, function () { redditSub = sub; rdLoadList(); });
        if (sub === redditSub) { b.style.background = "#111"; b.style.color = "#fff"; }
        row.appendChild(b);
      })(REDDIT_SUBS[i]);
    }
    main.appendChild(row);
    var row2 = document.createElement("div"); row2.className = "doc-row";
    var inp = document.createElement("input");
    inp.className = "doc-input"; inp.type = "text"; inp.maxLength = 21;
    inp.placeholder = "custom subreddit name..."; inp.style.flex = "1";
    row2.appendChild(inp);
    row2.appendChild(rdBtn("go", function () {
      var v = (inp.value || "").replace(/^r\//, "").trim();
      if (!/^[A-Za-z0-9_]{2,21}$/.test(v)) { rdMsg("that subreddit name does not look right."); return; }
      redditSub = v; rdLoadList();
    }));
    ["hot", "new", "top"].forEach(function (sort) {
      var b = rdBtn(sort, function () { redditSort = sort; rdLoadList(); });
      if (sort === redditSort) { b.style.background = "#111"; b.style.color = "#fff"; }
      row2.appendChild(b);
    });
    main.appendChild(row2);
  }
  function rdLoadList() {
    var main = rdEl("reddit-main"); if (!main) { return; }
    main.innerHTML = ""; rdPicker(main);
    var list = document.createElement("div"); list.id = "reddit-list";
    main.appendChild(list);
    rdFetch("sub=" + encodeURIComponent(redditSub) + "&sort=" + redditSort, function (data) {
      if (!data) { return; }
      redditPosts = data.posts || [];
      if (!redditPosts.length) { list.textContent = "no posts found in r/" + redditSub + "."; return; }
      redditPosts.forEach(function (p) {
        var d = document.createElement("div");
        d.style.cssText = "border:2px solid #111;padding:8px;margin:6px 0;text-align:left;cursor:pointer;background:#fff";
        var t = document.createElement("b"); t.textContent = rdClean(p.title);
        d.appendChild(t);
        var meta = document.createElement("div"); meta.className = "doc-note";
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
    var row = document.createElement("div"); row.className = "doc-row";
    row.appendChild(rdBtn("← r/" + redditSub, rdLoadList));
    main.appendChild(row);
    var h = document.createElement("h2"); h.textContent = rdClean(p.title);
    main.appendChild(h);
    var meta = document.createElement("p"); meta.className = "doc-note";
    meta.textContent = "▲ " + p.score + " · " + p.comments + " comments · u/" + rdClean(p.author);
    main.appendChild(meta);
    if (p.selftext) {
      var body = document.createElement("div");
      body.style.cssText = "border:2px solid #111;padding:8px;margin:6px 0;text-align:left;white-space:pre-wrap;background:#fff";
      body.textContent = rdClean(p.selftext.slice(0, 4000));
      main.appendChild(body);
    } else if (p.url) {
      var note = document.createElement("p"); note.className = "doc-note";
      note.textContent = "this post is a link/picture post — text reader shows comments below.";
      main.appendChild(note);
    }
    var box = document.createElement("div"); main.appendChild(box);
    rdFetch("sub=" + encodeURIComponent(redditSub) + "&id=" + encodeURIComponent(p.id), function (data) {
      if (!data) { return; }
      var comments = data.comments || [];
      if (!comments.length) { box.textContent = "no comments yet."; return; }
      var head = document.createElement("h3"); head.textContent = "top comments";
      box.appendChild(head);
      comments.forEach(function (c) {
        var d = document.createElement("div");
        d.style.cssText = "border:1px solid #111;padding:8px;margin:6px 0;text-align:left;background:#fff";
        var who = document.createElement("b");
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
    showScreen("reddit-screen");
    var back = rdEl("reddit-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    rdLoadList();
  }
