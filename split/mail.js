/* split/mail.js - mail reader (read-only), lazy-loaded on open.
   Clean-room Readium implementation. Readium+ only (plusGate in the
   core stub AND here, because the tile calls this enterMail after
   the first load).

   RELAY CONTRACT (server not built yet - MAIL_RELAY is empty, so the
   app shows a "connecting soon" state and never sends anything):
   A future parent-owned Node relay (imapflow-style) must implement,
   all POST + JSON, header: Authorization: Bearer <Firebase ID token>.
   The relay verifies the token AND users/<uid>/plusUntil server-side,
   allowlists IMAP hosts (gmail/yahoo/icloud + custom on port 993
   only, no private IPs), rate-limits per uid, and NEVER stores or
   logs app passwords or message content. Read-only: no send, no
   delete, no move, no flag changes in v1.

     POST /mail/folders  {provider,host,port,email,appPassword}
       -> {folders:[{path,name,unread}]}
     POST /mail/list     {provider,host,port,email,appPassword,
                          folder,cursor,limit}        (limit <= 20)
       -> {messages:[{id,from,subject,date,seen,snippet}],cursor}
     POST /mail/body     {provider,host,port,email,appPassword,
                          folder,id}
       -> {from,to,subject,date,text}   (plain text only, no HTML,
          no remote images, attachment names only, no downloads v1)
     POST /mail/search   {provider,host,port,email,appPassword,
                          folder,query,limit}         (limit <= 30)
       -> {messages:[...same as list...]}
     errors -> {error:"short human message"} with non-200 status.

   CREDENTIAL RULES (client): the app password lives ONLY in the
   mailAccount variable in page memory for this session. It is never
   written to localStorage, RTDB, or anywhere else, the password box
   is cleared as soon as connect is tapped, and "disconnect" wipes
   the in-memory account. Closing/reloading the page forgets it. */
  var MAIL_RELAY = "";
  var MAIL_PROVIDERS = {
    gmail:  { label: "gmail",  host: "imap.gmail.com",      port: 993,
              hint: "gmail needs an app password (google account > security > app passwords). that needs 2-step verification on. never use your normal google password here." },
    yahoo:  { label: "yahoo",  host: "imap.mail.yahoo.com", port: 993,
              hint: "yahoo needs an app password (account security > generate app password). never use your normal yahoo password here." },
    icloud: { label: "icloud", host: "imap.mail.me.com",    port: 993,
              hint: "icloud needs an app-specific password (apple id > sign-in and security). never use your normal apple password here." },
    custom: { label: "custom imap", host: "", port: 993,
              hint: "enter your mail provider's imap host. port 993 (ssl) only. use an app password if your provider offers one." }
  };
  var mailProvider = "gmail";
  var mailAccount = null;   /* session-only, memory only, see header */
  var mailFolder = "INBOX";
  var mailBusy = false;

  function mlEl(id) { return document.getElementById(id); }
  function mlMsg(t) { var m = mlEl("mail-msg"); if (m) { m.textContent = t || ""; } }
  function mlBtn(label, fn) {
    var b = document.createElement("button"); b.className = "doc-btn doc-btn2";
    b.textContent = label; b.onclick = fn; return b;
  }
  function mlNote(text) {
    var p = document.createElement("p"); p.className = "doc-note";
    p.textContent = text; return p;
  }
  function mlPanel() {
    var d = document.createElement("div"); d.className = "doc-panel";
    d.style.textAlign = "left"; return d;
  }
  function mlInput(type, placeholder) {
    var i = document.createElement("input");
    i.className = "doc-input"; i.type = type;
    i.placeholder = placeholder; i.style.width = "95%";
    i.setAttribute("autocomplete", "off");
    i.setAttribute("autocapitalize", "none");
    return i;
  }

  function mlCall(path, extra, cb) {
    /* only reachable once MAIL_RELAY is set by a future deploy */
    if (!MAIL_RELAY || !mailAccount) { cb(null); return; }
    if (mailBusy) { return; } mailBusy = true; mlMsg("loading...");
    var body = { provider: mailAccount.provider, host: mailAccount.host,
      port: mailAccount.port, email: mailAccount.email,
      appPassword: mailAccount.appPassword };
    for (var k in extra) { body[k] = extra[k]; }
    var finish = function (data, err) {
      mailBusy = false; mlMsg(err || ""); cb(data);
    };
    var send = function (token) {
      var x = new XMLHttpRequest();
      x.open("POST", MAIL_RELAY + path, true);
      x.setRequestHeader("Content-Type", "application/json");
      if (token) { x.setRequestHeader("Authorization", "Bearer " + token); }
      x.onreadystatechange = function () {
        if (x.readyState !== 4) { return; }
        var data = null;
        try { data = JSON.parse(x.responseText || "{}"); } catch (e) {}
        if (x.status !== 200 || !data || data.error) {
          finish(null, (data && data.error) ||
            "mail is not loading right now - check the app password and try again.");
          return;
        }
        finish(data, "");
      };
      x.onerror = function () { finish(null, "mail is not loading right now."); };
      x.send(JSON.stringify(body));
    };
    try {
      var u = firebase.auth().currentUser;
      if (u && u.getIdToken) {
        u.getIdToken().then(send, function () { send(null); });
      } else { send(null); }
    } catch (e) { send(null); }
  }

  function mlSoon(main) {
    var d = mlPanel();
    var h = document.createElement("p"); h.className = "doc-note";
    var b = document.createElement("b");
    b.textContent = "mail connecting soon";
    h.appendChild(b); d.appendChild(h);
    d.appendChild(mlNote("the mail reader is built, but the mail relay server is not switched on yet, so accounts cannot connect. nothing you type here is sent or saved."));
    d.appendChild(mlNote("when it turns on: read-only inbox for gmail, yahoo, icloud, or custom imap. no sending. your app password stays in this page's memory only and is forgotten when you leave."));
    main.appendChild(d);
  }

  function mlAccountForm(main) {
    var d = mlPanel();
    var h = document.createElement("p"); h.className = "doc-note";
    var hb = document.createElement("b"); hb.textContent = "add a mailbox (read-only)";
    h.appendChild(hb); d.appendChild(h);

    var prow = document.createElement("div"); prow.className = "doc-row";
    prow.style.flexWrap = "wrap";
    ["gmail", "yahoo", "icloud", "custom"].forEach(function (key) {
      var b = mlBtn(MAIL_PROVIDERS[key].label, function () {
        mailProvider = key; mlRender();
      });
      if (key === mailProvider) { b.style.background = "#111"; b.style.color = "#fff"; }
      prow.appendChild(b);
    });
    d.appendChild(prow);
    d.appendChild(mlNote(MAIL_PROVIDERS[mailProvider].hint));
    d.appendChild(mlNote("ask a parent/guardian before connecting a mailbox. proton mail cannot connect (no imap)."));

    var email = mlInput("email", "email address");
    d.appendChild(email);
    var host = null, port = null;
    if (mailProvider === "custom") {
      host = mlInput("text", "imap host, like imap.example.com");
      d.appendChild(host);
      port = mlInput("number", "port (993)");
      port.value = "993";
      d.appendChild(port);
    }
    var pw = mlInput("password", "app password (session only, never saved)");
    d.appendChild(pw);
    d.appendChild(mlNote("the app password is kept in this page's memory only - never saved to your account or this device, and forgotten when you disconnect or leave."));

    var row = document.createElement("div"); row.className = "doc-row";
    var connect = document.createElement("button"); connect.className = "doc-btn";
    connect.textContent = "connect";
    connect.onclick = function () {
      var em = (email.value || "").trim();
      var secret = pw.value || "";
      pw.value = "";   /* clear the box first, whatever happens next */
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) {
        mlMsg("that email address does not look right."); return;
      }
      var hst = MAIL_PROVIDERS[mailProvider].host;
      var prt = MAIL_PROVIDERS[mailProvider].port;
      if (mailProvider === "custom") {
        hst = (host.value || "").trim().toLowerCase();
        prt = parseInt(port.value, 10) || 993;
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hst)) {
          mlMsg("that imap host does not look right."); return;
        }
        if (prt !== 993) { mlMsg("only port 993 (ssl) is allowed."); return; }
      }
      if (!secret) { mlMsg("enter the app password."); return; }
      if (!MAIL_RELAY) {
        /* relay not live: do not keep the secret around at all */
        secret = "";
        mlMsg("mail connecting soon - accounts cannot connect yet, and your app password was not saved or sent anywhere.");
        return;
      }
      mailAccount = { provider: mailProvider, email: em, host: hst,
        port: prt, appPassword: secret };
      secret = "";
      mlLoadFolders();
    };
    row.appendChild(connect);
    d.appendChild(row);
    main.appendChild(d);
  }

  function mlFolderRow(main, folders) {
    var row = document.createElement("div"); row.className = "doc-row";
    row.style.flexWrap = "wrap";
    folders.forEach(function (f) {
      var label = f.name + (f.unread ? " (" + f.unread + ")" : "");
      var b = mlBtn(label, function () {
        mailFolder = f.path; mlLoadList(null);
      });
      if (f.path === mailFolder) { b.style.background = "#111"; b.style.color = "#fff"; }
      row.appendChild(b);
    });
    main.appendChild(row);
  }

  function mlSearchRow(main) {
    var row = document.createElement("div"); row.className = "doc-row";
    var inp = mlInput("text", "search this folder...");
    inp.style.flex = "1"; inp.style.width = "auto";
    row.appendChild(inp);
    row.appendChild(mlBtn("search", function () {
      var q = (inp.value || "").trim();
      if (!q) { mlLoadList(null); return; }
      mlCall("/mail/search", { folder: mailFolder, query: q, limit: 30 },
        function (data) { if (data) { mlRenderList(data.messages || [], null); } });
    }));
    main.appendChild(row);
  }

  function mlRenderList(messages, cursor) {
    var main = mlEl("mail-main"); if (!main) { return; }
    main.innerHTML = "";
    mlAccountBar(main);
    mlFolderRow(main, mailFolders);
    mlSearchRow(main);
    if (!messages.length) {
      main.appendChild(mlNote("no messages here."));
      return;
    }
    messages.forEach(function (m) {
      var d = document.createElement("div");
      d.style.cssText = "border:1px solid #111;padding:8px;margin:6px 0;text-align:left;background:#fff;cursor:pointer";
      var top = document.createElement("div");
      var who = document.createElement("b");
      who.textContent = (m.seen ? "" : "* ") + String(m.from || "unknown sender");
      top.appendChild(who);
      var when = document.createElement("span");
      when.textContent = m.date ? "  " + String(m.date).slice(0, 16) : "";
      top.appendChild(when);
      d.appendChild(top);
      var subj = document.createElement("div");
      subj.textContent = String(m.subject || "(no subject)");
      d.appendChild(subj);
      if (m.snippet) {
        var sn = document.createElement("div"); sn.className = "doc-note";
        sn.textContent = String(m.snippet).slice(0, 140);
        d.appendChild(sn);
      }
      d.onclick = function () { mlOpenMessage(m.id); };
      main.appendChild(d);
    });
    if (cursor) {
      var row = document.createElement("div"); row.className = "doc-row";
      row.appendChild(mlBtn("older messages", function () { mlLoadList(cursor); }));
      main.appendChild(row);
    }
  }

  var mailFolders = [{ path: "INBOX", name: "inbox", unread: 0 }];
  function mlLoadFolders() {
    mlCall("/mail/folders", {}, function (data) {
      if (!data) { mailAccount = null; mlRender(); return; }
      if (data.folders && data.folders.length) { mailFolders = data.folders; }
      mailFolder = mailFolders[0].path;
      mlLoadList(null);
    });
  }
  function mlLoadList(cursor) {
    mlCall("/mail/list", { folder: mailFolder, cursor: cursor || null, limit: 20 },
      function (data) {
        if (data) { mlRenderList(data.messages || [], data.cursor || null); }
      });
  }
  function mlOpenMessage(id) {
    mlCall("/mail/body", { folder: mailFolder, id: id }, function (data) {
      if (!data) { return; }
      var main = mlEl("mail-main"); if (!main) { return; }
      main.innerHTML = "";
      mlAccountBar(main);
      var row = document.createElement("div"); row.className = "doc-row";
      row.appendChild(mlBtn("<- back to list", function () { mlLoadList(null); }));
      main.appendChild(row);
      var d = mlPanel();
      var subj = document.createElement("h3");
      subj.textContent = String(data.subject || "(no subject)");
      d.appendChild(subj);
      d.appendChild(mlNote("from: " + String(data.from || "")));
      if (data.to) { d.appendChild(mlNote("to: " + String(data.to))); }
      if (data.date) { d.appendChild(mlNote(String(data.date).slice(0, 25))); }
      var body = document.createElement("div");
      body.style.whiteSpace = "pre-wrap";
      /* plain text only: textContent, no html, no remote images */
      body.textContent = String(data.text || "(empty message)").slice(0, 20000);
      d.appendChild(body);
      if (data.attachments && data.attachments.length) {
        d.appendChild(mlNote("attachments (not downloadable in v1): " +
          data.attachments.join(", ")));
      }
      main.appendChild(d);
    });
  }

  function mlAccountBar(main) {
    if (!mailAccount) { return; }
    var row = document.createElement("div"); row.className = "doc-row";
    row.style.flexWrap = "wrap";
    var who = document.createElement("span");
    who.textContent = mailAccount.email + " (read-only)";
    row.appendChild(who);
    row.appendChild(mlBtn("disconnect", function () {
      mailAccount = null;   /* wipes the in-memory app password */
      mailFolders = [{ path: "INBOX", name: "inbox", unread: 0 }];
      mailFolder = "INBOX";
      mlMsg("disconnected. app password forgotten.");
      mlRender();
    }));
    main.appendChild(row);
  }

  function mlRender() {
    var main = mlEl("mail-main"); if (!main) { return; }
    main.innerHTML = "";
    if (!MAIL_RELAY) { mlSoon(main); }
    if (!mailAccount) { mlAccountForm(main); }
  }

  function enterMail() {
    /* readium+ gate: tile calls THIS enterMail after first load,
       so the check must live here too, not only in the core stub */
    if (typeof plusGate === "function") {
      plusGate("mail reader", "mail-screen", "mail-main", "mail-msg", mlEnter);
      return;
    }
    mlEnter();
  }
  function mlEnter() {
    showScreen("mail-screen");
    var back = mlEl("mail-back-btn");
    if (back) { back.onclick = function () { showScreen("apps-screen"); }; }
    mlMsg("");
    if (mailAccount && MAIL_RELAY) { mlLoadList(null); return; }
    mlRender();
  }
