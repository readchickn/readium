/* split/news.js - news reader, lazy-loaded on open. FREE app.
   Primary: BBC/NPR RSS via api.rss2json.com (no key; CORS echoes
   origin - verified live 2026-12-22). BBC/NPR feeds themselves send
   no CORS header, so direct fetch would be blocked.
   Fallback: NYT RSS direct (access-control-allow-origin: * -
   verified live 2026-12-22), parsed as XML.
   allorigins was tested and returned 522, so it is not used.
   Headlines cached 30 min in localStorage to stay under the free
   rss2json rate limit. All text via textContent + censor().
   Tile icon is a text glyph for now (Mia art later). */
  var NEWS_CATS = [
    { id: "top", label: "top stories", src: "bbc", feed: "https://feeds.bbci.co.uk/news/rss.xml", nyt: "HomePage" },
    { id: "world", label: "world", src: "bbc", feed: "https://feeds.bbci.co.uk/news/world/rss.xml", nyt: "World" },
    { id: "us", label: "us", src: "npr", feed: "https://feeds.npr.org/1003/rss.xml", nyt: "US" },
    { id: "tech", label: "technology", src: "bbc", feed: "https://feeds.bbci.co.uk/news/technology/rss.xml", nyt: "Technology" },
    { id: "science", label: "science", src: "bbc", feed: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml", nyt: "Science" },
    { id: "sport", label: "sport", src: "bbc", feed: "https://feeds.bbci.co.uk/sport/rss.xml", nyt: "Sports" },
    { id: "arts", label: "arts", src: "npr", feed: "https://feeds.npr.org/1008/rss.xml", nyt: "Arts" }
  ];
  var newsCat = "top", newsReq = 0;
  function nwEl(id) { return document.getElementById(id); }
  function nwMsg(t) { var m = nwEl("news-msg"); if (m) { m.textContent = t || ""; } }
  function nwClean(t) { return (typeof censor === "function") ? censor(String(t == null ? "" : t)) : String(t == null ? "" : t); }
  function nwStrip(html) {
    var d = document.createElement("div"); d.innerHTML = String(html || "");
    return (d.textContent || "").replace(/\s+/g, " ").trim();
  }
  function nwStyle() {
    if (document.getElementById("nw-style")) { return; }
    var s = document.createElement("style"); s.id = "nw-style";
    s.textContent =
      "#news-screen{background:#fff;color:#111}" +
      "#news-msg{color:#555;font-size:13px}" +
      "#news-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#news-main .nw-chip{display:inline-block;min-height:44px;padding:10px 14px;margin:0 6px 6px 0;border:2px solid #ccc;border-radius:999px;background:#fff;color:#111;font:700 14px Arial,Helvetica,sans-serif;cursor:pointer}" +
      "#news-main .nw-chip.on{border-color:#111;background:#111;color:#fff}" +
      "#news-main .nw-item{border:2px solid #ccc;border-radius:6px;padding:14px 16px;margin:10px 0;background:#fff;text-align:left;cursor:pointer}" +
      "#news-main .nw-title{font:700 18px/1.35 Georgia,'Times New Roman',serif;margin:0 0 4px}" +
      "#news-main .nw-sum{font:400 15px/1.45 Georgia,'Times New Roman',serif;margin:4px 0;color:#222}" +
      "#news-main .nw-meta{color:#555;font-size:13px;margin:4px 0 0}" +
      "#news-main .nw-full{display:inline-block;min-height:44px;padding:10px 16px;margin-top:8px;border:2px solid #111;border-radius:999px;background:#111;color:#fff;font:700 14px Arial,Helvetica,sans-serif;text-decoration:none}";
    document.head.appendChild(s);
  }
  function nwWhen(pub) {
    var t = Date.parse(pub); if (!isFinite(t)) { return ""; }
    var mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) { return "just now"; }
    if (mins < 60) { return mins + " min ago"; }
    var hrs = Math.round(mins / 60);
    if (hrs < 24) { return hrs + (hrs === 1 ? " hour ago" : " hours ago"); }
    var days = Math.round(hrs / 24);
    return days + (days === 1 ? " day ago" : " days ago");
  }
  function nwCacheGet(id) {
    try {
      var c = JSON.parse(localStorage.getItem("news_cache_" + id) || "null");
      if (c && c.at && Date.now() - c.at < 30 * 60000 && c.items && c.items.length) { return c; }
    } catch (e) {}
    return null;
  }
  function nwCacheSet(id, items, source) {
    try { localStorage.setItem("news_cache_" + id, JSON.stringify({ at: Date.now(), items: items.slice(0, 25), source: source })); } catch (e) {}
  }
  function nwRender(cat, items, source) {
    var main = nwEl("news-main"); if (!main) { return; }
    main.innerHTML = "";
    var chips = document.createElement("div");
    for (var i = 0; i < NEWS_CATS.length; i++) {
      (function (c) {
        var b = document.createElement("button"); b.type = "button";
        b.className = "nw-chip" + (c.id === newsCat ? " on" : ""); b.textContent = c.label;
        b.onclick = function () { newsCat = c.id; nwLoad(c, false); };
        chips.appendChild(b);
      })(NEWS_CATS[i]);
    }
    var rb = document.createElement("button"); rb.type = "button"; rb.className = "nw-chip"; rb.textContent = "refresh";
    rb.onclick = function () { nwLoad(cat, true); };
    chips.appendChild(rb);
    main.appendChild(chips);
    if (!items || !items.length) { nwMsg("no headlines right now - tap refresh to try again."); return; }
    nwMsg(cat.label + " \u00B7 from " + source + " \u00B7 tap a story for its summary");
    for (var j = 0; j < Math.min(items.length, 25); j++) {
      (function (it) {
        var card = document.createElement("div"); card.className = "nw-item";
        var t = document.createElement("p"); t.className = "nw-title"; t.textContent = nwClean(it.title); card.appendChild(t);
        var sum = document.createElement("p"); sum.className = "nw-sum hidden";
        sum.textContent = nwClean(nwStrip(it.description || "")) || "no summary for this story.";
        card.appendChild(sum);
        var meta = document.createElement("p"); meta.className = "nw-meta";
        meta.textContent = source + (it.pubDate ? " \u00B7 " + nwWhen(it.pubDate) : "");
        card.appendChild(meta);
        var link = null;
        if (it.link && /^https?:\/\//.test(it.link)) {
          link = document.createElement("a"); link.className = "nw-full hidden";
          link.href = it.link; link.target = "_blank"; link.rel = "noopener noreferrer";
          link.textContent = "read full story \u2197";
          link.onclick = function (ev) { if (ev && ev.stopPropagation) { ev.stopPropagation(); } };
          card.appendChild(link);
        }
        card.onclick = function () {
          var open = sum.className.indexOf("hidden") < 0;
          sum.className = "nw-sum" + (open ? " hidden" : "");
          if (link) { link.className = "nw-full" + (open ? " hidden" : ""); }
        };
        main.appendChild(card);
      })(items[j]);
    }
    var foot = document.createElement("p"); foot.className = "nw-meta";
    foot.textContent = "headlines from " + source + " via rss. summaries are theirs - tap read full story for the whole article.";
    main.appendChild(foot);
  }
  function nwCatById(id) { for (var i = 0; i < NEWS_CATS.length; i++) { if (NEWS_CATS[i].id === id) { return NEWS_CATS[i]; } } return NEWS_CATS[0]; }
  function nwLoad(cat, force) {
    newsCat = cat.id;
    if (!force) {
      var c = nwCacheGet(cat.id);
      if (c) { nwRender(cat, c.items, c.source || cat.src.toUpperCase()); return; }
    }
    nwRender(cat, [], cat.src.toUpperCase());
    nwMsg("loading " + cat.label + "...");
    var req = ++newsReq;
    var url = "https://api.rss2json.com/v1/api.json?rss_url=" + encodeURIComponent(cat.feed);
    fetch(url).then(function (r) { if (!r.ok) { throw new Error("http " + r.status); } return r.json(); })
      .then(function (d) {
        if (req !== newsReq) { return; }
        if (!d || d.status !== "ok" || !d.items || !d.items.length) { throw new Error("empty feed"); }
        var items = d.items.map(function (it) { return { title: it.title, description: it.description, link: it.link, pubDate: it.pubDate }; });
        nwCacheSet(cat.id, items, cat.src.toUpperCase());
        nwRender(cat, items, cat.src.toUpperCase());
      })
      .catch(function () { if (req === newsReq) { nwFallback(cat, req); } });
  }
  function nwFallback(cat, req) {
    /* NYT RSS sends access-control-allow-origin: * so direct fetch works */
    fetch("https://rss.nytimes.com/services/xml/rss/nyt/" + cat.nyt + ".xml")
      .then(function (r) { if (!r.ok) { throw new Error("http " + r.status); } return r.text(); })
      .then(function (xml) {
        if (req !== newsReq) { return; }
        var doc = new DOMParser().parseFromString(xml, "text/xml");
        var nodes = doc.getElementsByTagName("item"), items = [];
        for (var i = 0; i < nodes.length; i++) {
          var g = function (tag) { var n = nodes[i].getElementsByTagName(tag)[0]; return n ? (n.textContent || "") : ""; };
          items.push({ title: g("title"), description: g("description"), link: g("link"), pubDate: g("pubDate") });
        }
        if (!items.length) { throw new Error("empty"); }
        nwCacheSet(cat.id, items, "NYT");
        nwRender(cat, items, "NYT");
      })
      .catch(function () {
        if (req !== newsReq) { return; }
        nwRender(cat, [], cat.src.toUpperCase());
        nwMsg("news failed to load - check your connection and tap refresh.");
      });
  }
  function enterNews() {
    showScreen("news-screen");
    nwStyle();
    var back = nwEl("news-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    nwLoad(nwCatById(newsCat), false);
  }
