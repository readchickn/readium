/* split/docs.js - docs app, lazy-loaded on open */
  /* DOCS APP v2 -- collaborative. RTDB docs/<id> {owner,title,body,updated,
     editors:{uid:true}} + userDocs/<uid>/<id>=true (rules live 2026-12-21).
     Editor writes are PARTIAL updates (title/body/updated child rules);
     owner manages editors/delete. Share: owner adds editor by username,
     invitee opens with the doc code (userDocs is own-write only). */
  var docCurrentId = null, docSaveTimer = null, docCache = {}, docRef = null,
      docDirty = false, docFocused = false, docKnownUpdated = 0, docPendingRemote = null;
  /* countdown171 docs-A state: save sequencing (own-echo + stale
     callbacks), retry, list/file generation tokens, busy guards,
     account tracking. DOC_BODY_MAX mirrors the rules body cap. */
  var DOC_BODY_MAX = 200000;
  var docSaveSeq = 0, docPendingSave = null, docRetryTimer = null,
      docRetryDelay = 2000, docListGen = 0, docFilesGen = 0,
      docNewBusy = false, docJoinBusy = false, docAuthUid = null;
  try { docAuthUid = myUid(); } catch (eAU) {}
  function docValidId(id) { return /^[-_A-Za-z0-9]{8,64}$/.test(String(id || "")); }
  function docClearTimers() {
    if (docSaveTimer) { clearTimeout(docSaveTimer); docSaveTimer = null; }
    if (docRetryTimer) { clearTimeout(docRetryTimer); docRetryTimer = null; }
  }
  /* reset editor state; clearCache also drops list/file caches and the
     editor fields (account switch must not leak the last account) */
  function docResetState(clearCache) {
    docClearTimers(); docSaveSeq++;
    if (docRef) { docRef.off(); docRef = null; }
    docCurrentId = null; docDirty = false; docFocused = false;
    docKnownUpdated = 0; docPendingRemote = null; docPendingSave = null;
    docRetryDelay = 2000; docNewBusy = false; docJoinBusy = false;
    docListGen++; docFilesGen++;
    docHideShare(); docConflictUi();
    if (clearCache) {
      docCache = {};
      try { docFilesCache = {}; } catch (eFC) {}
      var t = docEl("doc-title"), b = docEl("doc-body");
      if (t) { t.value = ""; }
      if (b) { b.value = ""; }
      docUpdateWords();
    }
  }
  /* item 12: if the signed-in account changed under us, drop everything */
  function docCheckAuth() {
    var uid = null;
    try { uid = myUid(); } catch (eCA) {}
    if (uid !== docAuthUid) {
      docAuthUid = uid;
      docResetState(true);
      docMsg(uid ? "" : "sign in to use docs.");
    }
    return uid;
  }
  try {
    auth.onAuthStateChanged(function (u) {
      var uid = u ? u.uid : null;
      if (uid !== docAuthUid) {
        docAuthUid = uid;
        docResetState(true);
        docMsg(uid ? "" : "sign in to use docs.");
      }
    });
  } catch (eAL) {}
  /* item 7: retry a failed save as soon as the connection returns */
  try {
    window.addEventListener("online", function () {
      if (docDirty && docCurrentId && !docPendingRemote) { docAutosave(); }
    });
  } catch (eON) {}
  /* item 7: warn before leaving with unsaved typing */
  function docGuardLeave(cb) {
    if (docCurrentId && (docDirty || docPendingRemote)) {
      askConfirm("you have unsaved changes in this doc. leave anyway? unsaved typing will be lost.",
        cb, false, "", "leave anyway");
    } else { cb(); }
  }
  function docEl(id) { return document.getElementById(id); }
  function docKey() { var u = myUid(); return "docs_" + (u || "guest"); }
  function docWords(t) { t = (t || "").replace(/^\s+|\s+$/g, ""); return t ? t.split(/\s+/).length : 0; }
  function docMsg(t) { docEl("doc-msg").textContent = t || ""; var sm = docEl("doc-share-msg"); if (sm) { sm.textContent = t || ""; } }
  /* Layout: writing page takes most of the screen; share/collaborate
     lives in a popup opened by the share button. Done here so only
     split/docs.js changes (no index/style rebuild). */
  function docSetupLayout() {
    if (docEl("doc-share-popup")) { return; }
    var st = document.createElement("style");
    st.id = "doc-layout-style";
    st.textContent =
      "#docs-screen{max-width:none;width:100%;padding:6px 8px 12px}" +
      "#docs-screen h1{margin:2px 0 4px;font-size:22px}" +
      "#doc-edit-view .doc-row{margin:2px 0}" +
      "#doc-edit-view .doc-row .doc-btn{min-height:40px;padding:7px 12px;margin:0 6px 4px 0}" +
      "#docs-screen #doc-title{min-height:42px;padding:7px 10px;margin:0 0 6px}" +
      "#docs-screen #doc-body{height:70vh;min-height:70vh;margin:0 0 4px}" +
      "#doc-edit-view .doc-note{margin:4px 0}" +
      "#docs-screen #doc-share-popup{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.5);z-index:9999;overflow-y:auto}" +
      "#docs-screen #doc-share-popup.doc-hidden{display:none !important}" +
      "#docs-screen #doc-share-card{max-width:460px;width:92%;margin:40px auto;background:#f8f6ee;border:2px solid #191a17;border-radius:8px;box-shadow:2px 2px 0 #191a17;padding:14px;box-sizing:border-box}" +
      "#docs-screen #doc-share-card h2{font-family:Georgia,serif;margin:0 0 8px}" +
      "#docs-screen #doc-share-card .doc-panel{margin:0 0 10px}" +
      "#docs-screen #doc-share-card .doc-btn{margin:4px 6px 4px 0}" +
      "#docs-screen #doc-share-msg{font-weight:bold;font-size:14px;margin:6px 0}";
    document.head.appendChild(st);
    var panel = docEl("doc-share-note").parentNode;
    var popup = document.createElement("div");
    popup.id = "doc-share-popup"; popup.className = "doc-hidden";
    var card = document.createElement("div"); card.id = "doc-share-card";
    var h = document.createElement("h2"); h.textContent = "share this doc";
    var msg = document.createElement("p"); msg.id = "doc-share-msg";
    var copyBtn = document.createElement("button");
    copyBtn.id = "doc-copy-btn"; copyBtn.className = "doc-btn doc-btn2";
    copyBtn.textContent = "copy doc text + code";
    var closeBtn = document.createElement("button");
    closeBtn.id = "doc-share-close"; closeBtn.className = "doc-btn doc-btn2";
    closeBtn.textContent = "close";
    card.appendChild(h); card.appendChild(msg); card.appendChild(panel);
    card.appendChild(copyBtn);
    card.appendChild(docEl("doc-delete-btn")); /* delete / leave doc */
    card.appendChild(closeBtn);
    popup.appendChild(card);
    docEl("docs-screen").appendChild(popup);
    closeBtn.onclick = function () { popup.className = "doc-hidden"; };
    popup.onclick = function (e) { if (e.target === popup) { popup.className = "doc-hidden"; } };
  }
  function docHideShare() { var p = docEl("doc-share-popup"); if (p) { p.className = "doc-hidden"; } }
  docSetupLayout();
  (function () {
    var w = docEl("doc-words");
    if (w && w.parentNode && !docEl("doc-chars")) {
      var c = document.createElement("span");
      c.id = "doc-chars";
      w.parentNode.appendChild(document.createTextNode(" \u00b7 "));
      w.parentNode.appendChild(c);
    }
  })();

  function docRenderList() {
    var uid = myUid(), ids = [], id;
    for (id in docCache) { if (docCache.hasOwnProperty(id)) { ids.push(id); } }
    ids.sort(function (a, b) { return (docCache[b].updated || 0) - (docCache[a].updated || 0); });
    var list = docEl("doc-list"); list.innerHTML = "";
    docEl("doc-empty").className = ids.length ? "doc-note doc-hidden" : "doc-note";
    for (var i = 0; i < ids.length; i++) {
      (function (did) {
        var d = docCache[did];
        var b = document.createElement("button"); b.className = "doc-item";
        var t = document.createElement("span"); t.className = "doc-item-t"; t.textContent = d.title || "untitled";
        var s = document.createElement("span"); s.className = "doc-item-s";
        s.textContent = docWords(d.body) + " words · edited " + fmtMsgStamp(d.updated) +
          (d.owner !== uid ? " · shared with you" : (d.editors ? " · shared" : ""));
        b.appendChild(t); b.appendChild(s);
        b.onclick = function () { docOpen(did); };
        list.appendChild(b);
      })(ids[i]);
    }
  }
  function docLoadList() {
    var uid = docCheckAuth(); if (!uid) { docMsg("sign in to use docs."); return; }
    var gen = ++docListGen;
    function stale() { return gen !== docListGen || uid !== myUid(); }
    db.ref("userDocs/" + uid).once("value", function (snap) {
      if (stale()) { return; }
      var ids = [], v = snap.val() || {}, id;
      for (id in v) { if (v.hasOwnProperty(id) && docValidId(id)) { ids.push(id); } }
      docCache = {};
      if (!ids.length) { docRenderList(); return; }
      var left = ids.length;
      for (var i = 0; i < ids.length; i++) {
        (function (did) {
          db.ref("docs/" + did).once("value", function (ds) {
            if (stale()) { return; }
            if (ds.exists()) { docCache[did] = ds.val(); }
            if (--left === 0) { docRenderList(); }
          }, function () { if (!stale() && --left === 0) { docRenderList(); } });
        })(ids[i]);
      }
    }, function () { if (!stale()) { docMsg("could not load your docs."); } });
  }
  function docMigrateThenLoad() {
    var uid = docCheckAuth(); if (!uid) { docMsg("sign in to use docs."); return; }
    var flag = "docs_migrated_" + uid, local = [];
    try { local = JSON.parse(localStorage.getItem(docKey()) || "[]") || []; } catch (e) {}
    if (!local.length || localStorage.getItem(flag)) { docLoadList(); return; }
    var left = local.length;
    for (var i = 0; i < local.length; i++) {
      (function (d) {
        var ref = db.ref("docs").push();
        ref.set({ owner: uid, title: d.title || "", body: d.body || "",
                  updated: d.updated || Date.now(), editors: {} }, function (err) {
          if (!err) { db.ref("userDocs/" + uid + "/" + ref.key).set(true); }
          if (--left === 0 && uid === myUid()) {
            try { localStorage.setItem(flag, "1"); } catch (e2) {}
            docMsg("your device docs moved to your account.");
            docLoadList();
          }
        });
      })(local[i]);
    }
  }
  function docDetach() {
    docClearTimers(); docSaveSeq++; docPendingSave = null;
    if (docRef) { docRef.off(); docRef = null; }
  }
  function docShowList() {
    docHideShare(); docDetach();
    docCurrentId = null; docPendingRemote = null;
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docRetryDelay = 2000; docConflictUi();
    docTab("docs");
    docLoadList();
  }
  function docRenderEditors(d) {
    var box = docEl("doc-editors"); box.innerHTML = "";
    var uid = myUid(), eds = d.editors || {}, any = false;
    for (var eid in eds) {
      if (!eds.hasOwnProperty(eid)) { continue; }
      any = true;
      (function (editorUid) {
        var row = document.createElement("p"); row.className = "doc-note";
        var label = document.createElement("span"); label.textContent = "editor: …";
        row.appendChild(label);
        var forDoc = docCurrentId;
        db.ref("users/" + editorUid + "/name").once("value", function (ns) {
          if (docCurrentId === forDoc) {
            label.textContent = "editor: " + (ns.val() || editorUid);
          }
        });
        if (d.owner === uid) {
          var rm = document.createElement("button");
          rm.className = "doc-btn doc-btn2"; rm.textContent = "remove";
          rm.onclick = function () {
            db.ref("docs/" + docCurrentId + "/editors/" + editorUid).remove(function (err) {
              docMsg(err ? "could not remove editor." : "editor removed.");
            });
          };
          row.appendChild(document.createTextNode(" ")); row.appendChild(rm);
        }
        box.appendChild(row);
      })(eid);
    }
    if (!any) { box.innerHTML = "<p class=\"doc-note\">no editors yet — just you.</p>"; }
  }
  function docApplyRemote(d) {
    docEl("doc-title").value = d.title || "";
    docEl("doc-body").value = d.body || "";
    docKnownUpdated = d.updated || 0;
    docCache[docCurrentId] = d;
    docUpdateWords(); docRenderEditors(d);
  }
  function docOpen(id) {
    var uid = docCheckAuth(); if (!uid) { return; }
    if (!docValidId(id)) { docMsg("that doc code does not look right."); return; }
    /* reopening the doc already open must not reset unsaved typing */
    if (docCurrentId === id && (docDirty || docPendingRemote)) {
      docMsg("you have unsaved changes in this doc.");
      return;
    }
    /* item 7: switching docs with unsaved typing asks first */
    if (docCurrentId && docCurrentId !== id && (docDirty || docPendingRemote)) {
      docGuardLeave(function () { docOpenNow(id); });
      return;
    }
    docOpenNow(id);
  }
  function docOpenNow(id) {
    var uid = myUid(); if (!uid) { return; }
    docHideShare(); docDetach(); docCurrentId = id;
    /* item 4: never carry the last doc's timestamp/dirty/focus over */
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docPendingRemote = null; docPendingSave = null; docRetryDelay = 2000;
    docConflictUi();
    docEl("doc-list-view").className = "doc-hidden";
    docEl("doc-files-view").className = "doc-hidden";
    docEl("docs-tabs").className = "doc-hidden";
    docEl("doc-edit-view").className = "";
    docEl("doc-code").textContent = id;
    docEl("doc-saved").textContent = "loading...";
    try { window.scrollTo(0, 0); } catch (e) {}
    docRef = db.ref("docs/" + id);
    docRef.on("value", function (snap) {
      if (docCurrentId !== id || uid !== myUid()) { return; }
      if (!snap.exists()) { docMsg("this doc was deleted."); docShowList(); return; }
      var d = snap.val();
      docEl("doc-delete-btn").textContent = (d.owner === uid) ? "delete" : "leave doc";
      /* item 1: our own save echoing back is not a collaborator save */
      if (docPendingSave && docPendingSave.id === id &&
          (d.updated || 0) === docPendingSave.updated &&
          (d.title || "") === docPendingSave.title &&
          (d.body || "") === docPendingSave.body) {
        docKnownUpdated = d.updated || docKnownUpdated;
        docCache[id] = d;
        docRenderEditors(d);
        return;
      }
      if ((d.updated || 0) === docKnownUpdated && docKnownUpdated) { docRenderEditors(d); return; }
      /* item 5: conflict only with unsaved typing; focused-but-clean
         applies the remote save and keeps the cursor where it was */
      if (docDirty && docKnownUpdated) {
        /* item 2: a queued autosave must not overwrite theirs */
        docClearTimers();
        docPendingRemote = d;
        docEl("doc-saved").textContent = "not saved - a collaborator saved newer changes, choose below"; docConflictUi();
        return;
      }
      var first = !docKnownUpdated;
      var bodyEl = docEl("doc-body"), selS = null, selE = null, scroll = 0;
      if (docFocused && bodyEl) {
        try { selS = bodyEl.selectionStart; selE = bodyEl.selectionEnd; scroll = bodyEl.scrollTop; } catch (eSel) {}
      }
      docApplyRemote(d);
      if (selS !== null && bodyEl) {
        try {
          var len = bodyEl.value.length;
          bodyEl.selectionStart = Math.min(selS, len);
          bodyEl.selectionEnd = Math.min(selE, len);
          bodyEl.scrollTop = scroll;
        } catch (eSel2) {}
      }
      docEl("doc-saved").textContent = first ? "saved" : "updated by a collaborator";
    }, function () {
      if (docCurrentId === id && uid === myUid()) {
        docMsg("you do not have access to this doc."); docShowList();
      }
    });
  }
  function docUpdateWords() {
    var body = docEl("doc-body").value || "";
    docEl("doc-words").textContent = docWords(body) + " words";
    var c = docEl("doc-chars");
    if (c) {
      c.textContent = body.length + " / " + DOC_BODY_MAX + " characters" +
        (body.length > DOC_BODY_MAX ? " - too long to save, trim " + (body.length - DOC_BODY_MAX) : "");
      c.style.fontWeight = body.length > DOC_BODY_MAX - 10000 ? "bold" : "";
    }
  }
  function docConflictUi() {
    var box = docEl("doc-conflict-box");
    if (!box) {
      box = document.createElement("p"); box.id = "doc-conflict-box"; box.className = "doc-note";
      var saved = docEl("doc-saved");
      saved.parentNode.appendChild(box);
    }
    box.innerHTML = "";
    if (!docPendingRemote) { return; }
    box.appendChild(document.createTextNode("a collaborator saved newer changes. your typing is paused from saving so nothing gets overwritten. "));
    var load = document.createElement("button"); load.className = "doc-btn doc-btn2";
    load.textContent = "load theirs (lose my unsaved typing)";
    load.onclick = function () {
      var remote = docPendingRemote;
      if (!remote) { docConflictUi(); return; }
      docClearTimers();
      docApplyRemote(remote); docPendingRemote = null; docDirty = false;
      docRetryDelay = 2000;
      docEl("doc-saved").textContent = "updated by a collaborator"; docConflictUi();
    };
    var keep = document.createElement("button"); keep.className = "doc-btn doc-btn2";
    keep.textContent = "keep mine (overwrite theirs)";
    keep.onclick = function () {
      var remote = docPendingRemote;
      if (!remote) { docConflictUi(); return; }
      docKnownUpdated = remote.updated || docKnownUpdated;
      docPendingRemote = null; docConflictUi(); docAutosave();
    };
    box.appendChild(load); box.appendChild(document.createTextNode(" ")); box.appendChild(keep);
  }
  function docAutosave() {
    var uid = docCheckAuth();
    if (!uid || !docCurrentId) { return; }
    docDirty = true;
    if (docPendingRemote) {
      docClearTimers();
      docEl("doc-saved").textContent = "not saved - choose below first";
      docConflictUi(); return;
    }
    /* item 6: never attempt a save the rules cap will reject */
    var bodyNow = docEl("doc-body").value || "";
    if (bodyNow.length > DOC_BODY_MAX) {
      docClearTimers();
      docUpdateWords();
      docEl("doc-saved").textContent = "not saved - docs hold " + DOC_BODY_MAX +
        " characters max, trim " + (bodyNow.length - DOC_BODY_MAX) + " characters";
      return;
    }
    docEl("doc-saved").textContent = "saving...";
    if (docSaveTimer) { clearTimeout(docSaveTimer); }
    if (docRetryTimer) { clearTimeout(docRetryTimer); docRetryTimer = null; }
    /* items 2/3: bind this save to the doc, account and text as of
       scheduling - the timer must never read whatever doc/fields
       happen to be current when it fires */
    var saveId = docCurrentId, saveUid = uid;
    var saveTitle = docEl("doc-title").value, saveBody = bodyNow;
    var seq = ++docSaveSeq;
    docSaveTimer = setTimeout(function () {
      docSaveTimer = null;
      if (seq !== docSaveSeq || docCurrentId !== saveId || myUid() !== saveUid) { return; }
      if (docPendingRemote) { return; }
      var now = Date.now();
      /* item 1: remember exactly what we sent so its echo is ours */
      docPendingSave = { seq: seq, id: saveId, uid: saveUid,
                         title: saveTitle, body: saveBody, updated: now };
      db.ref("docs/" + saveId).update({
        title: saveTitle, body: saveBody, updated: now
      }, function (err) {
        if (docPendingSave && docPendingSave.seq === seq) { docPendingSave = null; }
        /* stale callback: a newer save/doc/account owns the state now */
        if (seq !== docSaveSeq || docCurrentId !== saveId || myUid() !== saveUid) { return; }
        if (err) {
          /* item 7: keep dirty and retry with backoff (and on "online") */
          docEl("doc-saved").textContent =
            "could not save - check connection/access. retrying...";
          if (!docPendingRemote && !docRetryTimer) {
            var delay = docRetryDelay;
            docRetryDelay = Math.min(docRetryDelay * 2, 30000);
            docRetryTimer = setTimeout(function () {
              docRetryTimer = null;
              if (docDirty && docCurrentId === saveId && myUid() === saveUid &&
                  !docPendingRemote) { docAutosave(); }
            }, delay);
          }
          return;
        }
        docRetryDelay = 2000;
        if (now > docKnownUpdated) { docKnownUpdated = now; }
        /* a real conflict that arrived mid-save stays until chosen;
           only clear dirty when the fields still match what we sent */
        if (!docPendingRemote &&
            docEl("doc-title").value === saveTitle &&
            docEl("doc-body").value === saveBody) {
          docDirty = false;
        }
        if (!docPendingRemote) {
          docEl("doc-saved").textContent = docDirty ? "saving..." : "saved";
          docConflictUi();
        }
      });
    }, 600);
  }
  function docSlug(t) {
    t = (t || "untitled").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return t || "untitled";
  }
  function docEsc(t) {
    return String(t || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function docDownload(ext) {
    if (!docCurrentId) { return; }
    var title = docEl("doc-title").value || "untitled", body = docEl("doc-body").value || "";
    var content, mime;
    if (ext === "html") {
      var paras = body.split(/\n\s*\n/), ph = "";
      for (var i = 0; i < paras.length; i++) { ph += "<p>" + docEsc(paras[i]).replace(/\n/g, "<br>") + "</p>\n"; }
      content = "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>" + docEsc(title) +
        "</title></head><body style=\"font-family:Georgia,serif;line-height:1.6;max-width:640px;margin:0 auto;padding:20px\">\n<h1>" +
        docEsc(title) + "</h1>\n" + ph + "</body></html>\n";
      mime = "text/html";
    } else if (ext === "md") {
      content = "# " + title + "\n\n" + body + "\n"; mime = "text/markdown";
    } else {
      content = title + "\n\n" + body + "\n"; mime = "text/plain";
    }
    var name = docSlug(title) + "." + ext;
    try {
      var blob = new Blob([content], { type: mime + ";charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      docMsg("downloading " + name);
    } catch (e2) {
      window.open("data:" + mime + ";charset=utf-8," + encodeURIComponent(content), "_blank");
    }
  }
  function docTab(which) {
    var files = which === "files";
    docEl("doc-list-view").className = files ? "doc-hidden" : "";
    docEl("doc-files-view").className = files ? "" : "doc-hidden";
    docEl("doc-edit-view").className = "doc-hidden";
    docEl("docs-tabs").className = "doc-row";
    docEl("docs-tab-docs").className = files ? "doc-btn doc-btn2" : "doc-btn";
    docEl("docs-tab-files").className = files ? "doc-btn" : "doc-btn doc-btn2";
    docEl("doc-new-btn").style.display = files ? "none" : "";
    if (files) { docFilesLoad(); }
  }
  docEl("docs-tab-docs").onclick = function () { docTab("docs"); };
  docEl("docs-tab-files").onclick = function () { docTab("files"); };
  function enterDocs() {
    docCheckAuth();
    showScreen("docs-screen"); docHideShare();
    /* never reset away unsaved typing (e.g. notification open, or
       coming back from another screen mid-edit) */
    if (docCurrentId && (docDirty || docPendingRemote)) {
      docMsg("you have unsaved changes in this doc.");
      return;
    }
    docMsg("");
    docDetach(); docCurrentId = null;
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docPendingRemote = null; docConflictUi();
    docTab("docs");
    docMigrateThenLoad();
  }
  document.getElementById("apps-docs-btn").onclick = function () { enterDocs(); };
  docEl("docs-back-btn").onclick = function () {
    docGuardLeave(function () {
      docDetach(); docCurrentId = null; docDirty = false;
      docPendingRemote = null; docKnownUpdated = 0; docConflictUi();
      showScreen("apps-screen");
    });
  };
  docEl("doc-list-btn").onclick = function () {
    docGuardLeave(function () { docShowList(); });
  };
  docEl("doc-new-btn").onclick = function () {
    var uid = docCheckAuth(); if (!uid) { docMsg("sign in to use docs."); return; }
    if (docNewBusy) { return; }
    docNewBusy = true;
    var ref = db.ref("docs").push();
    ref.set({ owner: uid, title: "", body: "", updated: Date.now(), editors: {} }, function (err) {
      if (err) { docNewBusy = false; docMsg("could not create doc."); return; }
      db.ref("userDocs/" + uid + "/" + ref.key).set(true, function () {
        docNewBusy = false;
        if (uid === myUid()) { docOpen(ref.key); }
      });
    });
  };
  docEl("doc-join-btn").onclick = function () {
    var uid = docCheckAuth(), code = (docEl("doc-join-code").value || "").replace(/^\s+|\s+$/g, "");
    if (!uid || !code) { docMsg("paste a doc code first."); return; }
    if (!docValidId(code)) { docMsg("that doc code does not look right."); return; }
    if (docJoinBusy) { return; }
    docJoinBusy = true;
    db.ref("docs/" + code).once("value", function (snap) {
      if (uid !== myUid()) { docJoinBusy = false; return; }
      if (!snap.exists()) { docJoinBusy = false; docMsg("no doc with that code (or you are not an editor yet)."); return; }
      db.ref("userDocs/" + uid + "/" + code).set(true, function () {
        docJoinBusy = false;
        if (uid !== myUid()) { return; }
        docMsg("shared doc added."); docOpen(code);
      });
    }, function () { docJoinBusy = false; docMsg("no access — ask the owner to add your username first."); });
  };
  docEl("doc-title").oninput = function () { docAutosave(); };
  docEl("doc-body").oninput = function () { docUpdateWords(); docAutosave(); };
  docEl("doc-title").onfocus = docEl("doc-body").onfocus = function () { docFocused = true; };
  docEl("doc-title").onblur = docEl("doc-body").onblur = function () {
    docFocused = false;
    if (docPendingRemote && !docDirty) {
      var remote = docPendingRemote;
      docPendingRemote = null;
      docApplyRemote(remote); docConflictUi();
    }
  };
  docEl("doc-delete-btn").onclick = function () {
    var uid = docCheckAuth(), d = docCache[docCurrentId];
    if (!docCurrentId) { return; }
    var id = docCurrentId;
    var unsaved = (docDirty || docPendingRemote) ? " you have unsaved changes too." : "";
    if (d && d.owner !== uid) {
      askConfirm("leave this shared doc? it stays with the owner." + unsaved, function () {
        docDetach();
        db.ref("userDocs/" + uid + "/" + id).remove(function () {
          docMsg("left doc."); docShowList();
        });
      });
      return;
    }
    askConfirm("delete \"" + (docEl("doc-title").value || "untitled") + "\" for everyone? this cannot be undone." + unsaved, function () {
      docDetach();
      db.ref("docs/" + id).remove(function (err) {
        if (err) { docMsg("could not delete."); return; }
        db.ref("userDocs/" + uid + "/" + id).remove();
        docMsg("deleted."); docShowList();
      });
    });
  };
  docEl("doc-download-btn").onclick = function () { docEl("doc-dl-popup").className = ""; };
  docEl("doc-dl-close").onclick = function () { docEl("doc-dl-popup").className = "doc-hidden"; };
  docEl("doc-dl-popup").onclick = function (e) { if (e.target === docEl("doc-dl-popup")) docEl("doc-dl-popup").className = "doc-hidden"; };
  docEl("doc-dl-txt").onclick = function () { docEl("doc-dl-popup").className = "doc-hidden"; docDownload("txt"); };
  docEl("doc-dl-html").onclick = function () { docEl("doc-dl-popup").className = "doc-hidden"; docDownload("html"); };
  docEl("doc-dl-md").onclick = function () { docEl("doc-dl-popup").className = "doc-hidden"; docDownload("md"); };
  var docShareBusy = false;
  var docDmSending = {};
  function docDmPendingKey(me, inviteeUid) { return "docDmPending_" + me + "_" + inviteeUid; }
  function docPushDm(dmId, inviteeUid, text, docMeta, cb) {
    var me = myUid();
    if (!me || docDmSending[inviteeUid]) { if (cb) { cb(""); } return; }
    docDmSending[inviteeUid] = 1;
    var msg = { name: displayName(), text: isMod ? text : censor(text), ts: Date.now(), uid: me };
    if (docMeta && docMeta.docId) {
      msg.kind = "doc"; msg.docId = docMeta.docId;
      msg.docTitle = isMod ? docMeta.docTitle : censor(docMeta.docTitle || "");
      msg.docPreview = isMod ? docMeta.docPreview : censor(docMeta.docPreview || "");
    }
    db.ref("dms/" + dmId + "/messages").push(msg, function (err) {
      delete docDmSending[inviteeUid];
      if (err) { if (cb) { cb("the doc DM could not send."); } return; }
      db.ref("userDms/" + me + "/" + inviteeUid).update({ lastAt: msg.ts, lastFrom: me });
      db.ref("userDms/" + inviteeUid + "/" + me).update({ lastAt: msg.ts, lastFrom: me });
      try { localStorage.removeItem(docDmPendingKey(me, inviteeUid)); } catch (e) {}
      if (cb) { cb("doc sent to their DMs!"); }
    });
  }
  /* deliver stashed doc DMs once the convo exists (request accepted) */
  function docDmCheckPending(data) {
    var me = myUid();
    if (!me || !data) { return; }
    var prefix = "docDmPending_" + me + "_";
    var keys = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) { keys.push(k); }
      }
    } catch (e) { return; }
    keys.forEach(function (k) {
      var inviteeUid = k.substring(prefix.length);
      var c = data[inviteeUid] || {};
      if (!c.dmId || dmOtherUid(c.dmId) !== inviteeUid) { return; }
      var pending = null;
      try { pending = JSON.parse(localStorage.getItem(k) || "null"); } catch (e2) {}
      if (!pending || !pending.text) {
        try { localStorage.removeItem(k); } catch (e3) {}
        return;
      }
      docPushDm(c.dmId, inviteeUid, pending.text, pending.docMeta || null, function (status) {
        if (status && status.indexOf("could not") !== -1) {
          try { localStorage.setItem(k, JSON.stringify(pending)); } catch (e4) {}
        }
      });
    });
  }
  function docShareDm(inviteeUid, name, title, docId, preview, cb) {
    var me = myUid();
    var docTitle = String(title || "untitled").substring(0, 120);
    var docPreview = String(preview || "").replace(/\s+/g, " ")
      .replace(/^\s+|\s+$/g, "").substring(0, 120);
    var text = displayName() + " sent you a doc! " + docTitle +
      (docPreview ? "\n\u201c" + docPreview + (docPreview.length >= 120 ? "\u2026" : "") + "\u201d" : "") +
      "\ntap to open: #doc/" + docId;
    var docMeta = { docId: docId, docTitle: docTitle, docPreview: docPreview };
    if (!me) { cb(""); return; }
    if (inviteeUid === me) { cb("that's you, so no DM needed."); return; }
    if (myBlocks[inviteeUid]) { cb("you blocked " + name + ", so no DM was sent."); return; }
    db.ref("blocks/" + inviteeUid + "/" + me).once("value", function (bsnap) {
      if (bsnap.exists()) { cb(name + " has blocked you, so no DM was sent."); return; }
      db.ref("userDms/" + me + "/" + inviteeUid).once("value", function (csnap) {
        var c = csnap.val() || {};
        if (c.dmId && dmOtherUid(c.dmId) === inviteeUid) {
          docPushDm(c.dmId, inviteeUid, text, docMeta, cb);
          return;
        }
        /* they already asked to DM us: sharing accepts that request */
        db.ref("dmRequests/" + me + "/" + inviteeUid).once("value", function (rsnap) {
          if (rsnap.exists()) {
            var ids = [me, inviteeUid].sort();
            var dmId = ids[0] + "_" + ids[1];
            var now = Date.now();
            var up = {};
            up["userDms/" + me + "/" + inviteeUid + "/dmId"] = dmId;
            up["userDms/" + me + "/" + inviteeUid + "/name"] = name;
            up["userDms/" + me + "/" + inviteeUid + "/at"] = now;
            up["userDms/" + inviteeUid + "/" + me + "/dmId"] = dmId;
            up["userDms/" + inviteeUid + "/" + me + "/name"] = displayName();
            up["userDms/" + inviteeUid + "/" + me + "/at"] = now;
            up["dmRequests/" + me + "/" + inviteeUid] = null;
            up["dmRequestsOut/" + inviteeUid + "/" + me] = null;
            db.ref().update(up, function (err) {
              if (err) { cb("the doc DM could not send."); return; }
              docPushDm(dmId, inviteeUid, text, docMeta, cb);
            });
            return;
          }
          /* no DM yet: send a request carrying the doc note; the message
             itself delivers when they accept (docDmCheckPending) */
          try {
            localStorage.setItem(docDmPendingKey(me, inviteeUid),
              JSON.stringify({ text: text, docId: docId, docMeta: docMeta, at: Date.now() }));
          } catch (e) {}
          db.ref("dmRequests/" + inviteeUid + "/" + me).set({
            fromUid: me, fromName: displayName(), at: Date.now(),
            docTitle: docTitle, docPreview: docPreview,
            docText: text, docId: docId
          }, function (err) {
            if (!err) {
              db.ref("dmRequestsOut/" + me + "/" + inviteeUid)
                .set({ toName: name, at: Date.now(), docTitle: String(title || "untitled").substring(0, 120) });
              cb("DM request sent to " + name + " \u2014 the doc message lands in their DMs when they accept.");
              return;
            }
            db.ref("dmRequestsOut/" + me + "/" + inviteeUid).once("value", function (osnap) {
              if (osnap.exists()) {
                cb("DM request to " + name + " is already waiting \u2014 the doc message lands when they accept.");
              } else {
                try { localStorage.removeItem(docDmPendingKey(me, inviteeUid)); } catch (e2) {}
                cb("the doc DM could not send (you may be banned from DM requests).");
              }
            }, function () { cb("the doc DM could not send."); });
          });
        }, function () { cb("the doc DM could not send."); });
      }, function () { cb("the doc DM could not send."); });
    }, function () { cb("the doc DM could not send."); });
  }
  docEl("doc-add-editor-btn").onclick = function () {
    if (docShareBusy) { return; }
    var name = (docEl("doc-share-name").value || "").toLowerCase().replace(/^\s+|\s+$/g, "");
    if (!name || !docCurrentId) { docMsg("type a username first."); return; }
    docShareBusy = true;
    db.ref("usernames/" + name).once("value", function (snap) {
      if (!snap.exists()) { docShareBusy = false; docMsg("no user named " + name + "."); return; }
      var inviteeUid = snap.val(), sharedDocId = docCurrentId;
      var sharedTitle = docEl("doc-title").value || "untitled";
      db.ref("docs/" + sharedDocId + "/editors/" + inviteeUid).set(true, function (err) {
        if (err) { docShareBusy = false; docMsg("only the owner can add editors."); return; }
        docEl("doc-share-name").value = "";
        var left = 2, dmStatus = "", notifOk = true;
        function shareDone() {
          if (--left > 0) { return; }
          docShareBusy = false;
          docMsg(name + " added! " + (dmStatus || "") +
            (notifOk ? "" : " (note failed \u2014 send them the doc code above.)"));
        }
        db.ref("mentionNotifs/" + inviteeUid).push({
          kind: "doc",
          from: displayName(),
          fromUid: myUid(),
          title: sharedTitle,
          text: sharedDocId,
          docId: sharedDocId,
          refPath: "docs",
          at: Date.now()
        }, function (nerr) { notifOk = !nerr; shareDone(); });
        docShareDm(inviteeUid, name, sharedTitle, sharedDocId, docEl("doc-body").value || "", function (status) {
          dmStatus = status; shareDone();
        });
      });
    }, function () { docShareBusy = false; docMsg("could not look up that username."); });
  };
  docEl("doc-share-btn").onclick = function () {
    docEl("doc-share-popup").className = ""; docMsg("");
  };
  docEl("doc-copy-btn").onclick = function () {
    var title = docEl("doc-title").value || "untitled", body = docEl("doc-body").value || "";
    var text = title + "\n\n" + body + "\n\n— from readium docs. doc code: " + docCurrentId +
      " (" + location.origin + location.pathname + "#docs-screen)";
    function done() { docMsg("copied! paste it to someone — the doc code is in there too."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { docShareFallback(text); });
    } else { docShareFallback(text); }
    function docShareFallback(t) {
      var ta = document.createElement("textarea");
      ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { docMsg("copy did not work on this browser — download the .txt and send that file instead."); }
      document.body.removeChild(ta);
    }
  };


/* docs-upload-v1 -- small file upload in docs.
   Meta: docFiles/<uid>/<id> {name,mime,size,at}
   Payload: docFileData/<uid>/<id> = base64 string (no data: prefix).
   Split so listing files never downloads the payloads.
   Limits: <=200KB (204800 bytes), txt/md/pdf/png/jpg/gif, max 10/user.
   Own-only in rules (docfiles-rules-needed.md); until those rules publish
   this degrades to a friendly "not available yet" message. */
var DOCFILE_MAX_BYTES = 204800, DOCFILE_MAX_COUNT = 10;
var DOCFILE_FOUNDER_BYTES = 2097152, DOCFILE_FOUNDER_COUNT = 200;
function docFileIsFounder() { try { return isFounderMaxUid(myUid()); } catch (e) { return false; } }
function docFileMaxBytes() { return docFileIsFounder() ? DOCFILE_FOUNDER_BYTES : DOCFILE_MAX_BYTES; }
function docFileMaxCount() { return docFileIsFounder() ? DOCFILE_FOUNDER_COUNT : DOCFILE_MAX_COUNT; }
function docFileLimitText() { return docFileIsFounder() ? "2mb" : "200kb"; }
var DOCFILE_MIME = { txt: "text/plain", md: "text/markdown", pdf: "application/pdf",
                     png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif" };
var docFilesCache = {}, docFileBusy = false;
function docFileExt(name) {
  var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}
function docFileCleanName(name) {
  name = String(name || "file").split(/[\\/]/).pop().replace(/^\s+|\s+$/g, "");
  if (name.length > 80) {
    var ext = docFileExt(name);
    name = name.substring(0, 80 - ext.length - 1) + "." + ext;
  }
  return name || "file";
}
function docFileKb(size) {
  if (!size && size !== 0) { return "? kb"; }
  return (size < 1024 ? size + " b" : Math.round(size / 102.4) / 10 + " kb");
}
function docFilesMsg(t) { var m = docEl("doc-files-msg"); if (m) { m.textContent = t || ""; } }
function docFilesSetup() {
  if (docEl("doc-files-panel")) { return; }
  var panel = document.createElement("div");
  panel.id = "doc-files-panel"; panel.className = "doc-panel";
  var h = document.createElement("p"); h.className = "doc-note";
  var b = document.createElement("b"); b.textContent = "uploaded files: ";
  h.appendChild(b);
  h.appendChild(document.createTextNode(
    "upload a small file here, then download it onto your kindle or any device. " +
    "txt, md, pdf, png, jpg or gif - up to " + docFileLimitText() + " each, " + docFileMaxCount() + " files max" + (docFileIsFounder() ? " (founder limit)" : "") + ". big images shrink on your device first. files are private to your account. you can attach these files in rooms and dms with the attach button."));
  panel.appendChild(h);
  var row = document.createElement("div"); row.className = "doc-row";
  var input = document.createElement("input");
  input.id = "doc-file-input"; input.type = "file";
  input.setAttribute("accept", ".txt,.md,.pdf,.png,.jpg,.jpeg,.gif,.webp");
  var up = document.createElement("button");
  up.id = "doc-file-upload-btn"; up.className = "doc-btn"; up.textContent = "upload file";
  var refresh = document.createElement("button");
  refresh.id = "doc-files-refresh-btn"; refresh.className = "doc-btn doc-btn2";
  refresh.textContent = "refresh";
  row.appendChild(input); row.appendChild(up); row.appendChild(refresh);
  panel.appendChild(row);
  var msg = document.createElement("p");
  msg.id = "doc-files-msg"; msg.className = "doc-note"; msg.style.fontWeight = "bold";
  panel.appendChild(msg);
  var list = document.createElement("div"); list.id = "doc-files-list";
  panel.appendChild(list);
  docEl("doc-files-view").appendChild(panel);
  up.onclick = function () { docFileUpload(); };
  refresh.onclick = function () { docFilesLoad(true); };
}
function docFilesRender() {
  var list = docEl("doc-files-list"); if (!list) { return; }
  list.innerHTML = "";
  var ids = [], id;
  for (id in docFilesCache) { if (docFilesCache.hasOwnProperty(id)) { ids.push(id); } }
  ids.sort(function (a, b2) { return (docFilesCache[b2].at || 0) - (docFilesCache[a].at || 0); });
  if (!ids.length) {
    var p = document.createElement("p"); p.className = "doc-note";
    p.textContent = "no files yet.";
    list.appendChild(p); return;
  }
  ids.forEach(function (fid) {
    var f = docFilesCache[fid];
    var row = document.createElement("div"); row.className = "doc-row";
    var label = document.createElement("span");
    label.textContent = (f.name || "file") + " (" + docFileKb(f.size) + ", " + fmtMsgStamp(f.at) + ") ";
    var dl = document.createElement("button");
    dl.className = "doc-btn"; dl.textContent = "download";
    dl.onclick = function () { docFileDownload(fid); };
    var del = document.createElement("button");
    del.className = "doc-btn doc-btn2"; del.textContent = "delete";
    del.onclick = function () { docFileDelete(fid); };
    row.appendChild(label); row.appendChild(dl); row.appendChild(del);
    list.appendChild(row);
  });
}
function docFilesLoad(manual) {
  docFilesSetup();
  var uid = docCheckAuth();
  if (!uid) {
    docFilesCache = {}; docFilesRender();
    if (manual) { docFilesMsg("sign in to see your uploaded files."); }
    return;
  }
  var gen = ++docFilesGen;
  if (manual) { docFilesMsg("refreshing your files..."); }
  db.ref("docFiles/" + uid).once("value", function (snap) {
    if (gen !== docFilesGen || uid !== myUid()) { return; }
    docFilesCache = snap.val() || {};
    docFilesRender();
    if (manual) {
      var count = 0, k;
      for (k in docFilesCache) {
        if (docFilesCache.hasOwnProperty(k)) { count++; }
      }
      docFilesMsg("files refreshed - " + count + (count === 1 ? " file." : " files."));
    }
  }, function () {
    if (gen !== docFilesGen || uid !== myUid()) { return; }
    docFilesCache = {}; docFilesRender();
    docFilesMsg("file upload is not available yet - check back soon.");
  });
}
/* shrink a big image on-device until it fits the docs cap (jpeg out) */
function docFileShrinkImage(file, name, cb) {
  var url = null;
  try { url = URL.createObjectURL(file); } catch (e) {}
  var img = new Image();
  img.onload = function () {
    try {
      var dims = [1024, 800, 640, 480, 360], di, qi;
      for (di = 0; di < dims.length; di++) {
        var scale = Math.min(1, dims[di] / Math.max(img.width, img.height));
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(img.width * scale));
        cv.height = Math.max(1, Math.round(img.height * scale));
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        for (qi = 0; qi < 4; qi++) {
          var durl = cv.toDataURL("image/jpeg", [0.82, 0.7, 0.55, 0.4][qi]);
          var b64 = durl.substring(durl.indexOf(",") + 1);
          var size = Math.floor(b64.length * 3 / 4);
          if (size <= docFileMaxBytes()) {
            if (url) { try { URL.revokeObjectURL(url); } catch (e2) {} }
            cb(name.replace(/\.[A-Za-z0-9]+$/, "") + ".jpg", "image/jpeg", size, b64);
            return;
          }
        }
      }
    } catch (e3) {}
    if (url) { try { URL.revokeObjectURL(url); } catch (e4) {} }
    cb(null);
  };
  img.onerror = function () { cb(null); };
  if (url) { img.src = url; }
  else {
    var r = new FileReader();
    r.onload = function () { img.src = String(r.result || ""); };
    r.onerror = function () { cb(null); };
    r.readAsDataURL(file);
  }
}
function docFileUpload() {
  var uid = docCheckAuth();
  if (!uid) { docFilesMsg("sign in to upload files."); return; }
  if (docFileBusy) { return; }
  var input = docEl("doc-file-input");
  var file = input && input.files && input.files[0];
  if (!file) { docFilesMsg("pick a file first."); return; }
  var name = docFileCleanName(file.name);
  var ext = docFileExt(name);
  if (ext === "webp") { ext = "jpg"; }
  if (!DOCFILE_MIME[ext]) {
    docFilesMsg("only txt, md, pdf, png, jpg and gif files can be uploaded."); return;
  }
  if (!file.size) { docFilesMsg("that file is empty."); return; }
  var isImg = (ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "gif");
  if (file.size > docFileMaxBytes() && !(isImg && ext !== "gif")) {
    docFilesMsg("that file is " + docFileKb(file.size) + " - the limit is " + docFileLimitText() + "."); return;
  }
  docFileBusy = true;
  docFilesMsg("uploading " + name + "...");
  db.ref("docFiles/" + uid).once("value", function (snap) {
    var existing = snap.val() || {}, count = 0, k;
    for (k in existing) { if (existing.hasOwnProperty(k)) { count++; } }
    if (count >= docFileMaxCount()) {
      docFileBusy = false;
      docFilesMsg("you already have " + docFileMaxCount() + " files - delete one first.");
      return;
    }
    var finishUpload = function (upName, upMime, upSize, data) {
      if (!data || data.length > (docFileIsFounder() ? 2796204 : 273068)) {
        docFileBusy = false;
        docFilesMsg("that file is too big to upload (" + docFileLimitText() + " limit)."); return;
      }
      var id = db.ref("docFiles/" + uid).push().key;
      var meta = { name: upName, mime: upMime, size: upSize, at: Date.now() };
      var up = {};
      up["docFiles/" + uid + "/" + id] = meta;
      up["docFileData/" + uid + "/" + id] = data;
      db.ref().update(up, function (err) {
        docFileBusy = false;
        if (uid !== myUid()) { return; }
        if (err) {
          docFilesMsg("upload did not work - file upload may not be available yet."); return;
        }
        try { input.value = ""; } catch (e) {}
        docFilesMsg(upName + " uploaded! open docs on your kindle and tap download.");
        docFilesLoad();
      });
    };
    if (isImg && ext !== "gif" && (file.size > docFileMaxBytes() || docFileExt(name) === "webp")) {
      docFilesMsg("shrinking image...");
      docFileShrinkImage(file, name, function (n2, mime, size, data) {
        if (!data) {
          docFileBusy = false;
          docFilesMsg("could not shrink that image on this device."); return;
        }
        finishUpload(n2, mime, size, data);
      });
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var data = String(reader.result || "");
      var comma = data.indexOf(",");
      if (comma >= 0) { data = data.substring(comma + 1); }
      finishUpload(name, DOCFILE_MIME[ext], file.size, data);
    };
    reader.onerror = function () {
      docFileBusy = false;
      docFilesMsg("could not read that file on this device.");
    };
    reader.readAsDataURL(file);
  }, function () {
    docFileBusy = false;
    docFilesMsg("file upload is not available yet - check back soon.");
  });
}
function docFileDownload(fid) {
  var uid = docCheckAuth(), f = docFilesCache[fid];
  if (!uid || !f) { return; }
  docFilesMsg("getting " + (f.name || "file") + "...");
  db.ref("docFileData/" + uid + "/" + fid).once("value", function (snap) {
    if (uid !== myUid()) { return; }
    var data = snap.val();
    if (!data || typeof data !== "string") {
      docFilesMsg("that file's data is missing - try uploading it again."); return;
    }
    var name = docFileCleanName(f.name);
    var mime = DOCFILE_MIME[docFileExt(name)] || f.mime || "application/octet-stream";
    try {
      var bin = atob(data), bytes = new Uint8Array(bin.length), i;
      for (i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
      var blob = new Blob([bytes], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      docFilesMsg("downloading " + name + " to this device.");
    } catch (e2) {
      /* kindle/older browsers: open the data uri so it can be saved/opened */
      window.open("data:" + mime + ";base64," + data, "_blank");
      docFilesMsg("opened " + name + " - save it from there if it did not download.");
    }
  }, function () { docFilesMsg("could not download that file."); });
}
function docFileDelete(fid) {
  var uid = docCheckAuth(), f = docFilesCache[fid];
  if (!uid || !f) { return; }
  askConfirm("delete \"" + (f.name || "file") + "\"? this cannot be undone.", function () {
    var up = {};
    up["docFiles/" + uid + "/" + fid] = null;
    up["docFileData/" + uid + "/" + fid] = null;
    db.ref().update(up, function (err) {
      if (err) { docFilesMsg("could not delete that file."); return; }
      docFilesMsg("deleted."); docFilesLoad();
    });
  });
}
docFilesSetup();
