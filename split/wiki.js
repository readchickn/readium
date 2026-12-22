/* split/wiki.js - wikipedia reader, lazy-loaded on open. FREE app
   (no readium+ gate, no sign-in needed).
   Data: en.wikipedia.org MediaWiki API (origin=* CORS) for search /
   article text / random, and the REST featured feed for today's
   featured article + on-this-day. No key, no worker.
   All article text is rendered with textContent and run through
   censor(); the only image allowed is the article lead thumbnail
   from upload/thumb.wikimedia.org.
   Style: figma-token values translated from the Figma Make
   prototypes (white, ink #111, secondary #555, muted #eee,
   border #ccc, Georgia titles 20/24, 44px pill chips, 48px
   inputs/buttons, cards 16px padding / 6px radius / 2px border,
   meta 13px). Provenance: translated values, not Figma code. */
  var WIKI_API = "https://en.wikipedia.org/w/api.php";
  var wikiBusy = false, wikiReq = 0, wikiHist = [], wikiFont = 16;
  try {
    wikiFont = parseInt(localStorage.getItem("wiki_font") || "16", 10);
    if (!(wikiFont >= 14 && wikiFont <= 22)) { wikiFont = 16; }
  } catch (e) { wikiFont = 16; }
  function wkEl(id) { return document.getElementById(id); }
  function wkMsg(t) { var m = wkEl("wiki-msg"); if (m) { m.textContent = t || ""; } }
  function wkClean(t) { return censor(String(t == null ? "" : t)); }
  function wkMain() { return wkEl("wiki-main"); }
  function wkScrollTop() { try { window.scrollTo(0, 0); } catch (e) {} }

  function wkStyle() {
    if (document.getElementById("wk-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "wk-figma-style";
    s.textContent =
      "#wiki-screen{background:#fff;color:#111}" +
      "#wiki-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#wiki-screen h3{font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111;margin:18px 0 8px;text-align:left}" +
      "#wiki-screen h4{font:700 17px/1.3 Georgia,'Times New Roman',serif;color:#111;margin:14px 0 6px;text-align:left}" +
      "#wiki-msg{color:#555;font-size:13px}" +
      "#wiki-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#wiki-main .wk-search{overflow:hidden;margin:8px 0}" +
      "#wiki-main .wk-input{display:block;float:left;width:72%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:0}" +
      "#wiki-main .wk-go{display:block;float:right;width:24%;min-height:48px;padding:10px 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box}" +
      "#wiki-main .wk-chips{margin:6px 0;text-align:left}" +
      "#wiki-main .wk-chip{display:inline-block;min-height:44px;padding:10px 16px;margin:0 6px 8px 0;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer;box-sizing:border-box;width:auto !important}" +
      "#wiki-main .wk-chip.wk-on{background:#111 !important;color:#fff !important;border-color:#111 !important}" +
      "#wiki-main .wk-card{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:left;cursor:pointer;background:#fff}" +
      "#wiki-main .wk-title{display:block;font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111}" +
      "#wiki-main .wk-meta{font-size:13px;line-height:1.45;color:#555;margin:6px 0 0}" +
      "#wiki-main .wk-snip{font-size:15px;line-height:1.5;color:#111;margin:6px 0 0}" +
      "#wiki-main .wk-desc{font-size:14px;color:#555;margin:2px 0 8px;text-align:left}" +
      "#wiki-main .wk-body{text-align:left;color:#111;line-height:1.6}" +
      "#wiki-main .wk-body p{margin:0 0 12px}" +
      "#wiki-main .wk-thumb{display:block;max-width:100%;margin:8px auto;border:2px solid #ccc;border-radius:6px;filter:grayscale(100%)}" +
      "#wiki-main .wk-note{font-size:13px;color:#555;text-align:left;margin:12px 0}" +
      "#wiki-main .wk-empty{color:#555;font-size:14px;padding:16px 0}" +
      "#wiki-main .wk-row{margin:8px 0;text-align:left}";
    document.head.appendChild(s);
  }

  function wkGet(url, cb) {
    var req = ++wikiReq;
    wikiBusy = true; wkMsg("loading...");
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.onreadystatechange = function () {
      if (x.readyState !== 4) { return; }
      if (req !== wikiReq) { return; }
      wikiBusy = false;
      var d = null;
      try { d = JSON.parse(x.responseText || "null"); } catch (e) {}
      if (x.status !== 200 || !d) {
        wkMsg("wikipedia is not loading right now — try again in a bit.");
        cb(null); return;
      }
      wkMsg(""); cb(d);
    };
    x.onerror = function () {
      if (req !== wikiReq) { return; }
      wikiBusy = false;
      wkMsg("wikipedia is not loading right now — check your connection.");
      cb(null);
    };
    x.send();
  }
  function wkApi(params, cb) {
    wkGet(WIKI_API + "?format=json&origin=*&" + params, cb);
  }
  function wkStripHtml(html) {
    var t = String(html || "").replace(/<[^>]*>/g, "");
    var ta = document.createElement("textarea");
    ta.innerHTML = t;
    return ta.value;
  }
  function wkSaved() {
    try {
      var v = JSON.parse(localStorage.getItem("wiki_saved") || "[]");
      return (v && v.length !== undefined) ? v : [];
    } catch (e) { return []; }
  }
  function wkSetSaved(list) {
    try { localStorage.setItem("wiki_saved", JSON.stringify(list.slice(0, 100))); } catch (e) {}
  }
  function wkRecent() {
    try {
      var v = JSON.parse(localStorage.getItem("wiki_recent") || "[]");
      return (v && v.length !== undefined) ? v : [];
    } catch (e) { return []; }
  }
  function wkPushRecent(title) {
    var list = wkRecent(), out = [title], i;
    for (i = 0; i < list.length && out.length < 10; i++) {
      if (list[i] !== title) { out.push(list[i]); }
    }
    try { localStorage.setItem("wiki_recent", JSON.stringify(out)); } catch (e) {}
  }

  function wkChip(label, fn, on) {
    var b = document.createElement("button");
    b.className = "wk-chip" + (on ? " wk-on" : "");
    b.textContent = label; b.onclick = fn;
    return b;
  }
  function wkCard(title, meta, snip, fn) {
    var d = document.createElement("div"); d.className = "wk-card";
    var t = document.createElement("span"); t.className = "wk-title";
    t.textContent = wkClean(title); d.appendChild(t);
    if (snip) {
      var p = document.createElement("p"); p.className = "wk-snip";
      p.textContent = wkClean(snip); d.appendChild(p);
    }
    if (meta) {
      var m = document.createElement("p"); m.className = "wk-meta";
      m.textContent = wkClean(meta); d.appendChild(m);
    }
    d.onclick = fn;
    return d;
  }
  function wkSearchBar(main, value) {
    var row = document.createElement("div"); row.className = "wk-search";
    var inp = document.createElement("input");
    inp.className = "wk-input"; inp.type = "text";
    inp.placeholder = "search wikipedia...";
    inp.value = value || "";
    var go = document.createElement("button");
    go.className = "wk-go"; go.textContent = "search";
    var run = function () {
      var q = (inp.value || "").replace(/^\s+|\s+$/g, "");
      if (q) { wkSearch(q, true); }
    };
    go.onclick = run;
    inp.onkeydown = function (ev) {
      if (ev && (ev.keyCode === 13 || ev.key === "Enter")) { run(); }
    };
    row.appendChild(inp); row.appendChild(go);
    main.appendChild(row);
    return inp;
  }
  function wkNavChips(main, active) {
    var row = document.createElement("div"); row.className = "wk-chips";
    row.appendChild(wkChip("⌂ home", function () { wkHome(true); }, active === "home"));
    row.appendChild(wkChip("⚄ random", function () { wkRandom(); }, false));
    row.appendChild(wkChip("★ saved", function () { wkSavedView(true); }, active === "saved"));
    main.appendChild(row);
  }

  /* ---------- home: search + today's featured + on this day ---------- */
  function wkHome(push) {
    if (push) { wikiHist.push(function () { wkHome(false); }); }
    var main = wkMain(); if (!main) { return; }
    main.innerHTML = ""; wkMsg("");
    var h = document.createElement("h2"); h.textContent = "wikipedia";
    main.appendChild(h);
    var sub = document.createElement("p"); sub.className = "wk-desc";
    sub.textContent = "the free encyclopedia, in plain text for your kindle.";
    main.appendChild(sub);
    wkSearchBar(main, "");
    wkNavChips(main, "home");
    var recent = wkRecent();
    if (recent.length) {
      var rh = document.createElement("h3"); rh.textContent = "recently read";
      main.appendChild(rh);
      var rrow = document.createElement("div"); rrow.className = "wk-chips";
      recent.forEach(function (title) {
        rrow.appendChild(wkChip(title, function () { wkArticle(title, true); }, false));
      });
      main.appendChild(rrow);
    }
    var box = document.createElement("div"); box.id = "wiki-today";
    main.appendChild(box);
    wkToday(box, 0);
    wkScrollTop();
  }
  function wkToday(box, backDays) {
    var d = new Date(Date.now() - backDays * 86400000);
    var mm = ("0" + (d.getUTCMonth() + 1)).slice(-2);
    var dd = ("0" + d.getUTCDate()).slice(-2);
    var url = "https://en.wikipedia.org/api/rest_v1/feed/featured/" +
      d.getUTCFullYear() + "/" + mm + "/" + dd;
    wkGet(url, function (data) {
      if (!document.body.contains(box)) { return; }
      if (!data) {
        if (backDays < 1) { wkToday(box, backDays + 1); return; }
        box.innerHTML = "";
        var p = document.createElement("p"); p.className = "wk-note";
        p.textContent = "today's featured article could not load — search above instead.";
        box.appendChild(p);
        return;
      }
      box.innerHTML = "";
      if (data.tfa && data.tfa.title) {
        var h = document.createElement("h3");
        h.textContent = "★ today's featured article";
        box.appendChild(h);
        var tfa = data.tfa;
        box.appendChild(wkCard(
          (tfa.titles && tfa.titles.normalized) || tfa.title,
          tfa.description || "",
          tfa.extract ? String(tfa.extract).slice(0, 280) + "…" : "",
          function () { wkArticle(tfa.title, true); }
        ));
      }
      if (data.onthisday && data.onthisday.length) {
        var oh = document.createElement("h3"); oh.textContent = "on this day";
        box.appendChild(oh);
        data.onthisday.slice(0, 5).forEach(function (ev) {
          var page = (ev.pages && ev.pages[0]) || null;
          var title = page ? ((page.titles && page.titles.normalized) || page.title) : "";
          box.appendChild(wkCard(
            (ev.year ? ev.year + " — " : "") + (title || "event"),
            "",
            ev.text || "",
            title ? function () { wkArticle(title, true); } : function () {}
          ));
        });
      }
      var note = document.createElement("p"); note.className = "wk-note";
      note.textContent = "articles from wikipedia, text under CC BY-SA.";
      box.appendChild(note);
    });
  }

  /* ---------- search ---------- */
  function wkSearch(q, push) {
    if (push) { wikiHist.push(function () { wkSearch(q, false); }); }
    var main = wkMain(); if (!main) { return; }
    main.innerHTML = "";
    var h = document.createElement("h2"); h.textContent = "search";
    main.appendChild(h);
    wkSearchBar(main, q);
    wkNavChips(main, "");
    var box = document.createElement("div"); main.appendChild(box);
    wkApi("action=query&list=search&srlimit=20&srprop=snippet|wordcount" +
      "&srsearch=" + encodeURIComponent(q), function (data) {
      if (!document.body.contains(box)) { return; }
      box.innerHTML = "";
      var hits = data && data.query && data.query.search;
      if (!hits || !hits.length) {
        var p = document.createElement("p"); p.className = "wk-empty";
        p.textContent = data ? ("nothing found for \"" + q + "\". try different words.")
                             : "search could not load — try again in a bit.";
        box.appendChild(p);
        return;
      }
      hits.forEach(function (hit) {
        box.appendChild(wkCard(hit.title,
          hit.wordcount ? (hit.wordcount + " words") : "",
          wkStripHtml(hit.snippet),
          function () { wkArticle(hit.title, true); }));
      });
    });
    wkScrollTop();
  }

  /* ---------- random ---------- */
  function wkRandom() {
    wkApi("action=query&list=random&rnnamespace=0&rnlimit=1", function (data) {
      var r = data && data.query && data.query.random && data.query.random[0];
      if (r && r.title) { wkArticle(r.title, true); }
      else { wkMsg("random article could not load — try again."); }
    });
  }

  /* ---------- saved ---------- */
  function wkSavedView(push) {
    if (push) { wikiHist.push(function () { wkSavedView(false); }); }
    var main = wkMain(); if (!main) { return; }
    main.innerHTML = ""; wkMsg("");
    var h = document.createElement("h2"); h.textContent = "★ saved articles";
    main.appendChild(h);
    wkSearchBar(main, "");
    wkNavChips(main, "saved");
    var list = wkSaved();
    if (!list.length) {
      var p = document.createElement("p"); p.className = "wk-empty";
      p.textContent = "nothing saved yet — open an article and tap ☆ save. saved articles stay on this device.";
      main.appendChild(p);
    }
    list.forEach(function (title) {
      main.appendChild(wkCard(title, "", "", function () { wkArticle(title, true); }));
    });
    wkScrollTop();
  }

  /* ---------- article ---------- */
  var WK_SKIP = { "references": 1, "external links": 1, "further reading": 1,
                  "notes": 1, "bibliography": 1, "sources": 1 };
  function wkArticle(title, push) {
    if (push) { wikiHist.push(function () { wkArticle(title, false); }); }
    var main = wkMain(); if (!main) { return; }
    main.innerHTML = "";
    wkNavChips(main, "");
    var box = document.createElement("div"); main.appendChild(box);
    wkApi("action=query&prop=extracts|pageimages|description|pageprops" +
      "&explaintext=1&exsectionformat=wiki&pithumbsize=400&redirects=1" +
      "&titles=" + encodeURIComponent(title), function (data) {
      if (!document.body.contains(box)) { return; }
      box.innerHTML = "";
      var pages = data && data.query && data.query.pages;
      var page = null;
      if (pages) { for (var k in pages) { if (pages.hasOwnProperty(k)) { page = pages[k]; } } }
      if (!page || page.missing !== undefined || !page.extract) {
        var p = document.createElement("p"); p.className = "wk-empty";
        p.textContent = data ? ("no article called \"" + title + "\" yet.")
                             : "article could not load — try again in a bit.";
        box.appendChild(p);
        return;
      }
      wkRenderArticle(box, page);
    });
    wkScrollTop();
  }
  function wkRenderArticle(box, page) {
    var title = page.title || "";
    wkPushRecent(title);
    var h = document.createElement("h2"); h.textContent = wkClean(title);
    box.appendChild(h);
    if (page.description) {
      var d = document.createElement("p"); d.className = "wk-desc";
      d.textContent = wkClean(page.description);
      box.appendChild(d);
    }
    /* action row: save + text size */
    var row = document.createElement("div"); row.className = "wk-chips";
    var saved = wkSaved().indexOf(title) >= 0;
    var saveBtn = wkChip(saved ? "★ saved" : "☆ save", function () {
      var list = wkSaved(), i = list.indexOf(title);
      if (i >= 0) { list.splice(i, 1); } else { list.unshift(title); }
      wkSetSaved(list);
      saveBtn.textContent = (i >= 0) ? "☆ save" : "★ saved";
    }, saved);
    row.appendChild(saveBtn);
    row.appendChild(wkChip("A−", function () { wkSetFont(wikiFont - 2); }, false));
    row.appendChild(wkChip("A+", function () { wkSetFont(wikiFont + 2); }, false));
    box.appendChild(row);
    /* lead image, wikimedia hosts only */
    var thumb = page.thumbnail && page.thumbnail.source;
    if (thumb && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(thumb)) {
      var img = document.createElement("img");
      img.className = "wk-thumb"; img.src = thumb;
      img.alt = wkClean(title);
      box.appendChild(img);
    }
    if (page.pageprops && page.pageprops.disambiguation !== undefined) {
      var dp = document.createElement("p"); dp.className = "wk-note";
      dp.textContent = "this word can mean a few different things — search above for the one you want.";
      box.appendChild(dp);
    }
    /* split extract into summary + sections */
    var extract = String(page.extract || "");
    var parts = extract.split(/\n(={2,})\s*([^=\n]+?)\s*\1\s*\n/);
    /* parts: [summary, eq, heading, body, eq, heading, body, ...] */
    var sections = [], i;
    for (i = 1; i + 2 < parts.length + 1 && i + 2 <= parts.length; i += 3) {
      if (parts[i + 1] === undefined) { break; }
      sections.push({ level: parts[i].length, head: parts[i + 1],
                      body: parts[i + 2] || "" });
    }
    /* contents chips for level-2 sections */
    var toc = sections.filter(function (s) {
      return s.level === 2 && !WK_SKIP[s.head.toLowerCase()];
    });
    if (toc.length > 1) {
      var trow = document.createElement("div"); trow.className = "wk-chips";
      toc.slice(0, 14).forEach(function (s, idx) {
        trow.appendChild(wkChip(s.head, function () {
          var el = document.getElementById("wk-sec-" + idx);
          if (el && el.scrollIntoView) { el.scrollIntoView(); }
        }, false));
      });
      box.appendChild(trow);
    }
    var body = document.createElement("div");
    body.className = "wk-body"; body.id = "wiki-body";
    body.style.fontSize = wikiFont + "px";
    box.appendChild(body);
    wkParas(body, parts[0]);
    var tocIdx = 0, chars = parts[0].length, truncated = false;
    sections.forEach(function (s) {
      if (WK_SKIP[s.head.toLowerCase()]) { return; }
      if (chars > 80000) { truncated = true; return; }
      var head = document.createElement(s.level <= 2 ? "h3" : "h4");
      head.textContent = wkClean(s.head);
      if (s.level === 2) { head.id = "wk-sec-" + (tocIdx++); }
      body.appendChild(head);
      chars += s.body.length;
      wkParas(body, s.body);
    });
    if (truncated) {
      var tp = document.createElement("p"); tp.className = "wk-note";
      tp.textContent = "this article is very long, so the end is cut off here — the full version is on wikipedia.";
      box.appendChild(tp);
    }
    var note = document.createElement("p"); note.className = "wk-note";
    note.textContent = "from wikipedia (CC BY-SA). ";
    var a = document.createElement("a");
    a.href = "https://en.wikipedia.org/wiki/" +
      encodeURIComponent(title.replace(/ /g, "_"));
    a.target = "_blank"; a.rel = "noopener noreferrer";
    a.textContent = "open on wikipedia";
    note.appendChild(a);
    box.appendChild(note);
    wkRelated(box, title);
  }
  function wkParas(parent, text) {
    String(text || "").split(/\n+/).forEach(function (para) {
      para = para.replace(/^\s+|\s+$/g, "");
      if (!para) { return; }
      var p = document.createElement("p");
      p.textContent = wkClean(para);
      parent.appendChild(p);
    });
  }
  function wkSetFont(px) {
    wikiFont = Math.max(14, Math.min(22, px));
    try { localStorage.setItem("wiki_font", String(wikiFont)); } catch (e) {}
    var b = wkEl("wiki-body");
    if (b) { b.style.fontSize = wikiFont + "px"; }
  }
  function wkRelated(box, title) {
    wkApi("action=query&list=search&srlimit=6&srprop=" +
      "&srsearch=" + encodeURIComponent("morelike:" + title), function (data) {
      if (!document.body.contains(box)) { return; }
      var hits = data && data.query && data.query.search;
      if (!hits || !hits.length) { return; }
      var h = document.createElement("h3"); h.textContent = "related articles";
      box.appendChild(h);
      hits.forEach(function (hit) {
        if (hit.title === title) { return; }
        box.appendChild(wkCard(hit.title, "", "",
          function () { wkArticle(hit.title, true); }));
      });
    });
  }

  /* ---------- enter (overrides the core stub after first load) ---------- */
  function enterWiki() {
    wkStyle();
    showScreen("wiki-screen");
    var back = wkEl("wiki-back-btn");
    if (back && !back.__wikiWired) {
      back.__wikiWired = true;
      back.onclick = function () {
        if (wikiHist.length > 1) {
          wikiHist.pop();
          var prev = wikiHist[wikiHist.length - 1];
          if (prev) { prev(); return; }
        }
        wikiHist = [];
        showScreen("apps-screen");
      };
    }
    if (!wikiHist.length) { wkHome(true); }
    else { wkMsg(""); }
  }
