/* split/ai.js - ai assistant, lazy-loaded on open.
   Set AI_WORKER to the Cloudflare worker address (no trailing slash)
   once Mia/parent creates it; empty = coming soon panel. */
  var AI_WORKER = "https://readium-ai.mshendrickson11.workers.dev";
  var aiBusy = false, aiHistory = null;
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
    var inp = aiEl("ai-input"), text = (inp.value || "").replace(/^\s+|\s+$/g, "");
    if (!text) { return; }
    text = censor(text.slice(0, 1000));
    inp.value = "";
    aiLoad().push({ role: "user", text: text }); aiSave(); aiRender();
    if (!AI_WORKER) { aiMsg("ai assistant coming soon."); return; }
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
        aiMsg("too many questions right now — wait a minute and try again.");
      } else {
        aiMsg("could not reach the assistant — check your connection and tap send again.");
      }
    };
    xhr.send(JSON.stringify({ messages: aiLoad().slice(-12) }));
  }
  function enterAi() {
    showScreen("ai-screen");
    var soon = aiEl("ai-soon"), main = aiEl("ai-main");
    if (!AI_WORKER) {
      if (soon) { soon.style.display = "block"; }
      if (main) { main.style.display = "none"; }
      aiMsg("");
    } else {
      if (soon) { soon.style.display = "none"; }
      if (main) { main.style.display = "block"; }
      aiRender();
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
