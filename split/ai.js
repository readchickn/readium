/* split/ai.js - ai assistant, lazy-loaded on open.
   Set AI_WORKER to the Cloudflare worker address (no trailing slash)
   once Mia/parent creates it; empty = coming soon panel. */
  var AI_WORKER = "https://readium-ai.mshendrickson11.workers.dev";
  var aiBusy = false, aiHistory = null;
  var AI_DAILY_LIMIT = 20;
  /* Bring your own key: stored ONLY in this browser's localStorage, per uid.
     Never sent to Readium/Firebase, never logged. Sent only to the provider
     the user picked, straight from their device. */
  var AI_PROVIDERS = {
    groq: { label: "groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b" },
    openai: { label: "openai", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" }
  };
  var AI_SYSTEM = "You are the friendly assistant inside Readium, a Kindle chat and games site used by teens. " +
    "Keep answers short and clear for an e-ink screen. Help with homework by explaining, not just giving answers. " +
    "Never ask for passwords or personal information. Refuse unsafe, sexual, or harmful requests briefly and kindly. " +
    "Do not claim to be human.";
  function aiByokStoreKey() { return "ai_byok_" + (myUid() || "guest"); }
  function aiByok() {
    try {
      var o = JSON.parse(localStorage.getItem(aiByokStoreKey()) || "null");
      if (o && AI_PROVIDERS[o.provider] && o.key) { return o; }
    } catch (e) {}
    return null;
  }
  function aiByokSave(provider, key, model) {
    try { localStorage.setItem(aiByokStoreKey(), JSON.stringify({ provider: provider, key: key, model: model || "" })); } catch (e) {}
  }
  function aiByokClear() { try { localStorage.removeItem(aiByokStoreKey()); } catch (e) {} }
  function aiCentralDate() {
    var now = new Date(), y = now.getUTCFullYear();
    function nthSunday(month, n) { var d = new Date(Date.UTC(y, month, 1)); return 1 + ((7 - d.getUTCDay()) % 7) + (n - 1) * 7; }
    var dstStart = Date.UTC(y, 2, nthSunday(2, 2), 8), dstEnd = Date.UTC(y, 10, nthSunday(10, 1), 7);
    var offset = (now.getTime() >= dstStart && now.getTime() < dstEnd) ? 5 : 6;
    var c = new Date(now.getTime() - offset * 3600000);
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    return c.getUTCFullYear() + "-" + pad(c.getUTCMonth() + 1) + "-" + pad(c.getUTCDate());
  }
  function aiLimitKey() { return "ai_limit_" + myUid() + "_" + aiCentralDate(); }
  function aiUsed() { try { return parseInt(localStorage.getItem(aiLimitKey()) || "0", 10) || 0; } catch (e) { return 0; } }
  function aiSetUsed(n) { try { localStorage.setItem(aiLimitKey(), String(Math.max(0, n))); } catch (e) {} aiShowRemaining(); }
  function aiShowRemaining() {
    var main = aiEl("ai-main"); if (!main) { return; }
    var r = aiEl("ai-remaining");
    if (!r) { r = document.createElement("p"); r.id = "ai-remaining"; r.className = "doc-note"; main.insertBefore(r, main.firstChild); }
    var bar = aiEl("ai-usagebar"), fill = aiEl("ai-usagefill");
    if (!bar) {
      bar = document.createElement("div"); bar.id = "ai-usagebar";
      fill = document.createElement("div"); fill.id = "ai-usagefill";
      bar.appendChild(fill);
      if (r.nextSibling) { main.insertBefore(bar, r.nextSibling); } else { main.appendChild(bar); }
    }
    var own = aiByok();
    if (own) {
      r.textContent = "using your own " + AI_PROVIDERS[own.provider].label + " key — no daily limit.";
      if (fill) { fill.style.width = "0%"; }
      return;
    }
    var left = Math.max(0, AI_DAILY_LIMIT - aiUsed());
    r.textContent = left + " of " + AI_DAILY_LIMIT + " ai messages left today.";
    if (fill) { fill.style.width = Math.round(100 * aiUsed() / AI_DAILY_LIMIT) + "%"; }
  }
  /* figma-token restyle: grayscale e-ink, Georgia headings, 44px+ targets,
     cards 2px border/6px radius. Translated values from the
     Figma Make prototype, not Figma-generated code. */
  function aiStyle() {
    if (document.getElementById("ai-figma-style")) { return; }
    var s = document.createElement("style"); s.id = "ai-figma-style";
    s.textContent =
      "#ai-screen{background:#fff;color:#111}" +
      "#ai-screen h2{font:700 24px/1.25 Georgia,'Times New Roman',serif;color:#111;margin:12px 0 4px;text-align:left}" +
      "#ai-msg{color:#555;font-size:13px}" +
      "#ai-remaining{color:#555;font-size:13px;text-align:left;margin:8px 0 4px}" +
      "#ai-usagebar{height:12px;border:2px solid #ccc;border-radius:6px;background:#eee;overflow:hidden;margin:0 0 10px}" +
      "#ai-usagefill{height:100%;background:#111;width:0}" +
      "#ai-history .ai-card{border:2px solid #ccc;border-radius:6px;padding:16px;margin:8px 0;text-align:left;background:#fff;color:#111;font-size:16px;line-height:1.5}" +
      "#ai-history .ai-card.ai-user{background:#eee}" +
      "#ai-history .ai-who{display:block;font-size:13px;color:#555;margin:0 0 6px}" +
      "#ai-input{display:block;width:100%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font:400 16px Georgia,'Times New Roman',serif;box-sizing:border-box;margin:8px 0}" +
      "#ai-send-btn{min-height:48px;padding:12px 20px;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#ai-clear-btn,#ai-back-btn{min-height:44px;padding:10px 16px;border:2px solid #ccc !important;border-radius:999px !important;background:#fff !important;color:#111 !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#ai-byok{border:2px solid #ccc;border-radius:6px;padding:16px;margin:12px 0;text-align:left;background:#fff}" +
      "#ai-byok .ai-byok-title{font:700 20px/1.3 Georgia,'Times New Roman',serif;color:#111}" +
      "#ai-byok select,#ai-byok input{display:block;width:100%;min-height:48px;padding:10px 12px;border:2px solid #ccc;border-radius:6px;background:#fff;color:#111;font-size:16px;box-sizing:border-box;margin:8px 0}" +
      "#ai-byok .ai-btn{min-height:48px;padding:12px 16px;margin:0 8px 0 0;border:2px solid #111 !important;border-radius:6px !important;background:#111 !important;color:#fff !important;font:700 15px Arial,Helvetica,sans-serif !important;box-shadow:none !important;cursor:pointer}" +
      "#ai-byok .ai-btn.ai-btn2{background:#fff !important;color:#111 !important;border-color:#ccc !important}" +
      "#ai-soon .doc-note{color:#555;font-size:14px}";
    document.head.appendChild(s);
  }
  function aiEl(id) { return document.getElementById(id); }
  function aiKey() { var u = myUid(); return "ai_chat_" + (u || "guest"); }
  function aiLoad() {
    if (aiHistory) { return aiHistory; }
    try { aiHistory = JSON.parse(localStorage.getItem(aiKey()) || "[]") || []; }
    catch (e) { aiHistory = []; }
    return aiHistory;
  }
  function aiSave() {
    try { localStorage.setItem(aiKey(), JSON.stringify(aiHistory.slice(-40))); } catch (e) {}
  }
  function aiMsg(t) { var m = aiEl("ai-msg"); if (m) { m.textContent = t || ""; } }
  function aiRender() {
    var box = aiEl("ai-history"); if (!box) { return; }
    box.innerHTML = "";
    var h = aiLoad();
    if (!h.length) {
      var p = document.createElement("p"); p.className = "doc-note";
      p.textContent = "ask me anything — homework help, story ideas, how readium works...";
      box.appendChild(p);
    }
    for (var i = 0; i < h.length; i++) {
      var d = document.createElement("div");
      d.className = "ai-card" + (h[i].role === "user" ? " ai-user" : "");
      var who = document.createElement("b"); who.className = "ai-who";
      who.textContent = h[i].role === "user" ? "you: " : "assistant: ";
      d.appendChild(who);
      d.appendChild(document.createTextNode(censor(h[i].text || "")));
      box.appendChild(d);
    }
    box.scrollTop = box.scrollHeight;
  }
  function aiFinish(reply) {
    aiBusy = false;
    aiLoad().push({ role: "assistant", text: censor(String(reply).slice(0, 4000)) });
    aiSave(); aiRender(); aiMsg("");
  }
  function aiSendOwn(own) {
    /* Direct browser -> provider. Key goes only to that provider. */
    var p = AI_PROVIDERS[own.provider];
    var msgs = [{ role: "system", content: AI_SYSTEM }];
    var h = aiLoad().slice(-12);
    for (var i = 0; i < h.length; i++) {
      msgs.push({ role: h[i].role === "user" ? "user" : "assistant", content: h[i].text || "" });
    }
    aiBusy = true; aiMsg("thinking...");
    var xhr = new XMLHttpRequest();
    xhr.open("POST", p.url, true);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.setRequestHeader("Authorization", "Bearer " + own.key);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      var data = null;
      try { data = JSON.parse(xhr.responseText || "{}"); } catch (e) {}
      var reply = "";
      try { reply = data.choices[0].message.content || ""; } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && reply) { aiFinish(reply); return; }
      aiBusy = false;
      var detail = "";
      try { detail = String((data && data.error && (data.error.message || data.error.code)) || "").slice(0, 160); } catch (e) {}
      if (xhr.status === 401 || xhr.status === 403) {
        aiMsg("your " + p.label + " key was rejected — check it in key settings below.");
      } else if (xhr.status === 429) {
        aiMsg("your " + p.label + " account hit its rate/quota limit — wait or check your billing.");
      } else if (xhr.status === 404) {
        aiMsg("that model was not found on " + p.label + " — clear the model box to use the default.");
      } else if (xhr.status === 0) {
        aiMsg("could not reach " + p.label + " — check your connection and tap send again.");
      } else {
        aiMsg(p.label + " error " + xhr.status + (detail ? ": " + censor(detail) : "") + " — tap send to retry.");
      }
    };
    xhr.send(JSON.stringify({ model: own.model || p.model, messages: msgs, max_tokens: 500 }));
  }
  function aiSend() {
    if (aiBusy) { return; }
    if (!myUid()) { aiMsg("sign in to use the ai assistant."); return; }
    var own = aiByok();
    if (!own && aiUsed() >= AI_DAILY_LIMIT) { aiShowRemaining(); aiMsg("you used all " + AI_DAILY_LIMIT + " ai messages for today — come back tomorrow, or add your own api key below!"); return; }
    var inp = aiEl("ai-input"), text = (inp.value || "").replace(/^\s+|\s+$/g, "");
    if (!text) { return; }
    text = censor(text.slice(0, 1000));
    inp.value = "";
    aiLoad().push({ role: "user", text: text }); aiSave(); aiRender();
    if (own) { aiSendOwn(own); return; }
    if (!AI_WORKER) { aiMsg("ai assistant coming soon."); return; }
    aiSetUsed(aiUsed() + 1);
    aiBusy = true; aiMsg("thinking...");
    var xhr = new XMLHttpRequest();
    xhr.open("POST", AI_WORKER + "/chat", true);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      var reply = "";
      try { reply = (JSON.parse(xhr.responseText || "{}") || {}).reply || ""; } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && reply) {
        aiFinish(reply);
      } else if (xhr.status === 429) {
        aiBusy = false;
        aiSetUsed(aiUsed() - 1);
        aiMsg("too many questions right now — wait a minute and try again.");
      } else {
        aiBusy = false;
        aiSetUsed(aiUsed() - 1);
        aiMsg("could not reach the assistant — check your connection and tap send again.");
      }
    };
    xhr.send(JSON.stringify({ messages: aiLoad().slice(-12) }));
  }
  function aiByokSettings() {
    var main = aiEl("ai-main"); if (!main || aiEl("ai-byok")) { aiByokRefresh(); return; }
    var wrap = document.createElement("div");
    wrap.id = "ai-byok";
    wrap.className = "ai-byok-card";
    var title = document.createElement("b"); title.className = "ai-byok-title";
    title.textContent = "use your own api key (optional)";
    wrap.appendChild(title);
    var note = document.createElement("p"); note.className = "doc-note";
    note.textContent = "your key is stored only on this device, in this browser — it is never sent to readium or saved to your account. " +
      "it is sent only to groq/openai when you chat, and usage bills your own account. only use a key a parent/guardian says you can use, " +
      "and never share it with anyone. clear it before lending this device.";
    wrap.appendChild(note);
    var status = document.createElement("p"); status.id = "ai-byok-status"; status.className = "doc-note";
    wrap.appendChild(status);
    var sel = document.createElement("select"); sel.id = "ai-byok-provider";
    for (var k in AI_PROVIDERS) {
      var opt = document.createElement("option");
      opt.value = k; opt.textContent = AI_PROVIDERS[k].label;
      sel.appendChild(opt);
    }
    wrap.appendChild(sel);
    var keyInp = document.createElement("input");
    keyInp.id = "ai-byok-key"; keyInp.type = "password";
    keyInp.setAttribute("autocomplete", "off");
    keyInp.placeholder = "paste api key";

    wrap.appendChild(keyInp);
    var modelInp = document.createElement("input");
    modelInp.id = "ai-byok-model"; modelInp.type = "text";
    modelInp.setAttribute("autocomplete", "off");
    modelInp.placeholder = "model (blank = default)";

    wrap.appendChild(modelInp);
    var save = document.createElement("button");
    save.className = "ai-btn"; save.textContent = "save key";
    save.onclick = function () {
      var provider = sel.value, key = (keyInp.value || "").replace(/^\s+|\s+$/g, "");
      var model = (modelInp.value || "").replace(/^\s+|\s+$/g, "").slice(0, 80);
      if (!key) { aiMsg("paste a key first, or tap clear key to remove the saved one."); return; }
      aiByokSave(provider, key, model);
      keyInp.value = "";
      aiByokRefresh(); aiShowRemaining();
      aiMsg("key saved on this device — no daily limit now.");
    };
    wrap.appendChild(save);
    var clear = document.createElement("button");
    clear.className = "ai-btn ai-btn2"; clear.textContent = "clear key";
    clear.onclick = function () {
      aiByokClear();
      keyInp.value = ""; modelInp.value = "";
      aiByokRefresh(); aiShowRemaining();
      aiMsg("key removed from this device.");
    };
    wrap.appendChild(clear);
    main.appendChild(wrap);
    aiByokRefresh();
  }
  function aiByokRefresh() {
    var status = aiEl("ai-byok-status"); if (!status) { return; }
    var own = aiByok();
    var sel = aiEl("ai-byok-provider"), keyInp = aiEl("ai-byok-key"), modelInp = aiEl("ai-byok-model");
    if (own) {
      status.textContent = "saved: " + AI_PROVIDERS[own.provider].label + " key on this device" +
        (own.model ? " (model " + own.model + ")" : " (default model " + AI_PROVIDERS[own.provider].model + ")") +
        ". paste a new key to replace it.";
      if (sel) { sel.value = own.provider; }
      if (keyInp) { keyInp.placeholder = "key saved — paste to replace"; }
      if (modelInp && !modelInp.value) { modelInp.value = own.model || ""; }
    } else {
      status.textContent = "no key saved — using readium's assistant (" + AI_DAILY_LIMIT + " messages/day).";
      if (keyInp) { keyInp.placeholder = "paste api key"; }
    }
  }
  function enterAi() {
    aiStyle();
    showScreen("ai-screen");
    var soon = aiEl("ai-soon"), main = aiEl("ai-main");
    if (!myUid()) {
      if (soon) { soon.style.display = "block"; soon.innerHTML = "<p class=\"doc-note\"><b>sign in to use the ai assistant</b></p>"; }
      if (main) { main.style.display = "none"; }
      aiMsg("");
    } else if (!AI_WORKER && !aiByok()) {
      if (soon) { soon.style.display = "block"; }
      if (main) { main.style.display = "none"; }
      aiMsg("");
    } else {
      if (soon) { soon.style.display = "none"; }
      if (main) { main.style.display = "block"; }
      aiRender(); aiByokSettings(); aiShowRemaining();
    }
  }
  (function () {
    var back = aiEl("ai-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    var send = aiEl("ai-send-btn");
    if (send) { send.onclick = aiSend; }
    var inp = aiEl("ai-input");
    if (inp) { inp.onkeydown = function (e) { if ((e.keyCode || e.which) === 13) { aiSend(); } }; }
    var clear = aiEl("ai-clear-btn");
    if (clear) { clear.onclick = function () {
      aiHistory = []; aiSave(); aiRender(); aiMsg("chat cleared.");
    }; }
  })();
