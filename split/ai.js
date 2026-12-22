/* split/ai.js - ai assistant, lazy-loaded on open.
   Set AI_WORKER to the Cloudflare worker address (no trailing slash)
   once Mia/parent creates it; empty = coming soon panel. */
  var AI_WORKER = "https://readium-ai.mshendrickson11.workers.dev";
  var aiBusy = false, aiHistory = null;
  var AI_DAILY_LIMIT = 20;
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
    var left = Math.max(0, AI_DAILY_LIMIT - aiUsed());
    r.textContent = left + " of " + AI_DAILY_LIMIT + " ai messages left today.";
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
      d.style.cssText = "border:2px solid #111;padding:8px;margin:6px 0;text-align:left;background:" +
        (h[i].role === "user" ? "#e6e6e6" : "#fff");
      var who = document.createElement("b");
      who.textContent = h[i].role === "user" ? "you: " : "assistant: ";
      d.appendChild(who);
      d.appendChild(document.createTextNode(censor(h[i].text || "")));
      box.appendChild(d);
    }
    box.scrollTop = box.scrollHeight;
  }
  function aiSend() {
    if (aiBusy) { return; }
    if (!myUid()) { aiMsg("sign in to use the ai assistant."); return; }
    if (aiUsed() >= AI_DAILY_LIMIT) { aiShowRemaining(); aiMsg("you used all " + AI_DAILY_LIMIT + " ai messages for today — come back tomorrow!"); return; }
    var inp = aiEl("ai-input"), text = (inp.value || "").replace(/^\s+|\s+$/g, "");
    if (!text) { return; }
    text = censor(text.slice(0, 1000));
    inp.value = "";
    aiLoad().push({ role: "user", text: text }); aiSave(); aiRender();
    if (!AI_WORKER) { aiMsg("ai assistant coming soon."); return; }
    aiSetUsed(aiUsed() + 1);
    aiBusy = true; aiMsg("thinking...");
    var xhr = new XMLHttpRequest();
    xhr.open("POST", AI_WORKER + "/chat", true);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      aiBusy = false;
      var reply = "";
      try { reply = (JSON.parse(xhr.responseText || "{}") || {}).reply || ""; } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && reply) {
        aiLoad().push({ role: "assistant", text: censor(String(reply).slice(0, 4000)) });
        aiSave(); aiRender(); aiMsg("");
      } else if (xhr.status === 429) {
        aiSetUsed(aiUsed() - 1);
        aiMsg("too many questions right now — wait a minute and try again.");
      } else {
        aiSetUsed(aiUsed() - 1);
        aiMsg("could not reach the assistant — check your connection and tap send again.");
      }
    };
    xhr.send(JSON.stringify({ messages: aiLoad().slice(-12) }));
  }
  function enterAi() {
    showScreen("ai-screen");
    var soon = aiEl("ai-soon"), main = aiEl("ai-main");
    if (!myUid()) {
      if (soon) { soon.style.display = "block"; soon.innerHTML = "<p class=\"doc-note\"><b>sign in to use the ai assistant</b></p>"; }
      if (main) { main.style.display = "none"; }
      aiMsg("");
    } else if (!AI_WORKER) {
      if (soon) { soon.style.display = "block"; }
      if (main) { main.style.display = "none"; }
      aiMsg("");
    } else {
      if (soon) { soon.style.display = "none"; }
      if (main) { main.style.display = "block"; }
      aiRender(); aiShowRemaining();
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
