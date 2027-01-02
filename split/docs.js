/* split/docs.js - docs app, lazy-loaded on open */
  /* DOCS APP v2 -- collaborative. RTDB docs/<id> {owner,title,body,updated,
     editors:{uid:true}} + userDocs/<uid>/<id>=true (rules live 2026-12-21).
     Editor writes are PARTIAL updates (title/body/updated child rules);
     owner manages editors/delete. Share: owner adds editor by username,
     invitee opens with the doc code (userDocs is own-write only).
     countdown209: optional docs/<id>/visibility ("public" = signed-in
     read with the code, absent = private) + docs/<id>/style
     {font,size,align,spacing}; docVersions/<id>/<verId> snapshots;
     docStars/<uid>/<id> per-user stars. All absent-safe; new-field
     writes are separate and best-effort until the docs209 rules
     draft is approved/published. Undo/redo are local only.
     countdown211: save button (forces autosave now), 6-digit doc
     code alias docCodes/<code> {doc, owner} + docs/<id>/code mirror
     (long id keeps working), username autocomplete when sharing,
     view/edit permission via docs/<id>/viewers {uid:true}. All
     new-field writes are separate and best-effort until the docs211
     rules draft is approved/published. */
  var docCurrentId = null, docSaveTimer = null, docCache = {}, docRef = null,
      docDirty = false, docFocused = false, docKnownUpdated = 0, docPendingRemote = null;
  /* countdown171 docs-A state: save sequencing (own-echo + stale
     callbacks), retry, list/file generation tokens, busy guards,
     account tracking. DOC_BODY_MAX mirrors the rules body cap. */
  var DOC_BODY_MAX = 200000;
  var docSaveSeq = 0, docPendingSave = null, docRetryTimer = null,
      docRetryDelay = 2000, docListGen = 0, docFilesGen = 0,
      docNewBusy = false, docJoinBusy = false, docAuthUid = null;
  /* countdown209 state */
  var docRole = null, docVisibility = "private", docStars = {},
      docStyle = { font: "serif", size: "medium", align: "left", spacing: "normal" },
      docUndoStack = [], docRedoStack = [], docLastKnown = null,
      docLastUndoPush = 0, docLastVersionAt = 0, docLastVersionTitle = null,
      docLastVersionBody = null, docVersionBusy = false;
  var DOC_VERSION_EVERY = 300000, DOC_VERSION_KEEP = 20;
  /* countdown210 state */
  var docSearchQuery = "", docPinnedId = null, docCommentQuote = "";
  /* countdown211 state */
  var docSharePerm = "edit", docShortCode = null, docCodeBusy = false,
      docCodesUnavailable = false, docCodeAttempted = "",
      docSuggestTimer = null, docSuggestGen = 0, docSuggestCache = {},
      docSuggestNames = [];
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
    docRole = null; docVisibility = "private";
    docShortCode = null; docCodeBusy = false; docCodeAttempted = "";
    docSharePerm = "edit"; docSuggestNames = [];
    docUndoStack = []; docRedoStack = []; docLastKnown = null;
    docLastVersionAt = 0; docLastVersionTitle = null; docLastVersionBody = null;
    docHideShare(); docHidePopups(); docConflictUi();
    if (clearCache) {
      docCache = {}; docStars = {};
      try { docFilesCache = {}; } catch (eFC) {}
      var t = docEl("doc-title"), b = docEl("doc-body");
      if (t) { t.value = ""; }
      if (b) { b.value = ""; }
      docSetTitleText(""); docEditTitle(false);
      docApplyStyle(null); docUpdateUndoBtns();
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
      "#docs-screen #doc-share-msg{font-weight:bold;font-size:14px;margin:6px 0}" +
      "#doc-title-row{margin:2px 0 6px}" +
      "#doc-title-text{font-family:Georgia,serif;font-size:22px;font-weight:bold;vertical-align:middle;word-wrap:break-word}" +
      "#doc-menu-btn{min-width:44px;min-height:44px;padding:6px 10px;margin:0 0 0 8px;vertical-align:middle}" +
      "#doc-menu-btn .doc-dot{display:block;width:6px;height:6px;border-radius:50%;background:currentColor;margin:3px auto}" +
      "#docs-screen .doc-popup{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.5);z-index:9999;overflow-y:auto}" +
      "#docs-screen .doc-popup.doc-hidden{display:none !important}" +
      "#docs-screen .doc-popup-card{max-width:460px;width:92%;margin:40px auto;background:#f8f6ee;border:2px solid #191a17;border-radius:8px;box-shadow:2px 2px 0 #191a17;padding:14px;box-sizing:border-box}" +
      "#docs-screen .doc-popup-card h2{font-family:Georgia,serif;margin:0 0 8px}" +
      "#docs-screen .doc-popup-card .doc-btn{display:block;width:100%;min-height:44px;margin:0 0 8px;text-align:left}" +
      "#docs-screen .doc-popup-card .doc-style-row .doc-btn{display:inline-block;width:auto;min-height:40px;margin:0 6px 6px 0;text-align:center}" +
      "#docs-screen .doc-popup-card .doc-btn.doc-picked{background:#191a17;color:#f8f6ee}" +
      "#docs-screen .doc-popup-card .doc-btn[disabled]{opacity:.45}" +
      "#doc-undo-btn[disabled],#doc-redo-btn[disabled]{opacity:.4}" +
      "#doc-history-list .doc-ver{border:2px solid #191a17;border-radius:8px;padding:8px;margin:0 0 8px}" +
      "#doc-history-list .doc-ver .doc-btn{display:inline-block;width:auto;min-height:40px;margin:4px 6px 0 0}" +
      "body.dark #docs-screen .doc-popup-card{background:#1c1c1c;color:#eeeeee;border-color:#eeeeee;box-shadow:2px 2px 0 #eeeeee}" +
      "body.dark #docs-screen .doc-popup-card .doc-btn.doc-picked{background:#eeeeee;color:#111111}" +
      "#doc-format-row{margin:2px 0 6px}" +
      "#doc-format-row .doc-btn{min-width:44px;min-height:44px;padding:6px 8px;margin:0 4px 4px 0}" +
      "#doc-preview-body{border:2px solid #191a17;border-radius:8px;padding:10px;word-wrap:break-word}" +
      "#doc-preview-body img{max-width:100%;height:auto;display:block;margin:6px 0}" +
      "#doc-preview-body mark{background:#ffe98a;color:#191a17}" +
      "#doc-emoji-grid .doc-btn,#doc-graphics-grid .doc-btn{display:inline-block;width:auto;min-height:48px;margin:0 6px 6px 0;text-align:center}" +
      "#doc-graphics-grid img{width:96px;height:64px;object-fit:cover;display:block}" +
      "#doc-comments-list .doc-comment{border:2px solid #191a17;border-radius:8px;padding:8px;margin:0 0 8px}" +
      "#doc-comments-list .doc-comment .doc-btn{display:inline-block;width:auto;min-height:40px;margin:4px 6px 0 0}" +
      "#doc-share-note-text{width:100%;min-height:56px;box-sizing:border-box;margin:4px 0}" +
      "#doc-list-search{width:100%;box-sizing:border-box;margin:0 0 8px}" +
      "#doc-save-btn{font-weight:bold}" +
      "#docs-screen #doc-share-card .doc-btn.doc-picked{background:#191a17;color:#f8f6ee}" +
      "#doc-share-suggest{margin:4px 0}" +
      "#doc-share-suggest .doc-btn{margin:0 6px 6px 0;min-height:40px}" +
      "#doc-code{font-size:20px;letter-spacing:2px}" +
      "#doc-code-long{word-wrap:break-word}";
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
    docSetup209(card, panel);
  }
  /* countdown209 UI: title row + three-dot menu, toolbar undo/redo/
     history/text-style, menu/history/style popups, visibility box in
     the share popup. Built here so the index stays untouched. */
  function docMakePopup(id, heading) {
    var popup = document.createElement("div");
    popup.id = id; popup.className = "doc-popup doc-hidden";
    var card = document.createElement("div"); card.className = "doc-popup-card";
    var h = document.createElement("h2"); h.textContent = heading;
    card.appendChild(h);
    popup.appendChild(card);
    docEl("docs-screen").appendChild(popup);
    popup.onclick = function (e) { if (e.target === popup) { popup.className = "doc-popup doc-hidden"; } };
    return card;
  }
  function docPopupBtn(card, id, label, fn) {
    var b = document.createElement("button");
    if (id) { b.id = id; }
    b.className = "doc-btn doc-btn2"; b.textContent = label;
    b.onclick = fn;
    card.appendChild(b);
    return b;
  }
  function docSetup209(shareCard, sharePanel) {
    /* title row: doc name + three-dot graphic; title input hidden
       until "edit title" in the menu */
    var titleInput = docEl("doc-title");
    var row = document.createElement("div"); row.id = "doc-title-row";
    var name = document.createElement("span"); name.id = "doc-title-text";
    name.textContent = "untitled";
    var menuBtn = document.createElement("button");
    menuBtn.id = "doc-menu-btn"; menuBtn.className = "doc-btn doc-btn2";
    menuBtn.setAttribute("aria-label", "doc options");
    for (var di = 0; di < 3; di++) {
      var dot = document.createElement("span"); dot.className = "doc-dot";
      menuBtn.appendChild(dot);
    }
    row.appendChild(name); row.appendChild(menuBtn);
    titleInput.parentNode.insertBefore(row, titleInput);
    var doneBtn = document.createElement("button");
    doneBtn.id = "doc-title-done"; doneBtn.className = "doc-btn doc-btn2";
    doneBtn.textContent = "done"; doneBtn.style.display = "none";
    titleInput.parentNode.insertBefore(doneBtn, titleInput.nextSibling);
    titleInput.style.display = "none";
    menuBtn.onclick = function () { docMenuOpen(); };
    doneBtn.onclick = function () { docEditTitle(false); };
    titleInput.onkeydown = function (e) {
      if (e && (e.keyCode === 13 || e.key === "Enter")) { docEditTitle(false); }
    };
    /* toolbar: undo / redo / history / text style; share moves into
       the three-dot menu */
    var shareBtn = docEl("doc-share-btn");
    if (shareBtn) { shareBtn.style.display = "none"; }
    var bar = docEl("doc-download-btn").parentNode;
    function barBtn(id, label, fn) {
      var b = document.createElement("button");
      b.id = id; b.className = "doc-btn doc-btn2"; b.textContent = label;
      b.onclick = fn;
      bar.appendChild(b);
      return b;
    }
    barBtn("doc-undo-btn", "undo", function () { docUndo(); });
    barBtn("doc-redo-btn", "redo", function () { docRedo(); });
    barBtn("doc-history-btn", "history", function () { docHistoryOpen(); });
    barBtn("doc-style-btn", "text style", function () { docStyleOpen(); });
    /* three-dot menu: edit title / share / star / delete */
    var menu = docMakePopup("doc-menu-popup", "doc options");
    docPopupBtn(menu, "doc-menu-edit", "edit title", function () {
      docHidePopups(); docEditTitle(true);
    });
    docPopupBtn(menu, "doc-menu-share", "share", function () {
      docHidePopups();
      docEl("doc-share-popup").className = ""; docMsg(""); docRenderVisibility();
    });
    docPopupBtn(menu, "doc-menu-star", "star doc", function () {
      docToggleStar(docCurrentId);
    });
    docPopupBtn(menu, "doc-menu-pin", "pin to home", function () {
      docTogglePin(docCurrentId);
    });
    docPopupBtn(menu, "doc-menu-delete", "delete", function () {
      docHidePopups();
      docEl("doc-delete-btn").onclick();
    });
    docPopupBtn(menu, null, "close", function () { docHidePopups(); });
    /* version history */
    var hist = docMakePopup("doc-history-popup", "version history");
    var hmsg = document.createElement("p"); hmsg.id = "doc-history-msg";
    hmsg.className = "doc-note"; hmsg.style.fontWeight = "bold";
    hist.appendChild(hmsg);
    var hlist = document.createElement("div"); hlist.id = "doc-history-list";
    hist.appendChild(hlist);
    docPopupBtn(hist, "doc-version-now", "save a version now", function () {
      docVersionSnapshot(true, function (ok) {
        if (ok) { docHistoryLoad(); }
      });
    });
    docPopupBtn(hist, null, "close", function () { docHidePopups(); });
    /* text style: font + layout */
    var sty = docMakePopup("doc-style-popup", "text style");
    var groups = [["font", "font"], ["size", "text size"],
                  ["align", "layout"], ["spacing", "line spacing"]];
    for (var gi = 0; gi < groups.length; gi++) {
      var lab = document.createElement("p"); lab.className = "doc-note";
      var bold = document.createElement("b"); bold.textContent = groups[gi][1] + ":";
      lab.appendChild(bold);
      sty.appendChild(lab);
      var grow = document.createElement("div");
      grow.id = "doc-style-" + groups[gi][0]; grow.className = "doc-style-row";
      sty.appendChild(grow);
    }
    var smsg = document.createElement("p"); smsg.id = "doc-style-msg";
    smsg.className = "doc-note"; smsg.style.fontWeight = "bold";
    sty.appendChild(smsg);
    docPopupBtn(sty, null, "close", function () { docHidePopups(); });
    /* public/private in the share popup, above the collaborate panel */
    var vis = document.createElement("div"); vis.id = "doc-vis-box";
    vis.className = "doc-panel";
    var vstat = document.createElement("p"); vstat.id = "doc-vis-status";
    vstat.className = "doc-note";
    vis.appendChild(vstat);
    var vrow = document.createElement("div"); vrow.className = "doc-row";
    var pub = document.createElement("button");
    pub.id = "doc-vis-public"; pub.className = "doc-btn doc-btn2";
    pub.textContent = "make public";
    pub.onclick = function () { docSetVisibility("public"); };
    var priv = document.createElement("button");
    priv.id = "doc-vis-private"; priv.className = "doc-btn doc-btn2";
    priv.textContent = "make private";
    priv.onclick = function () { docSetVisibility("private"); };
    vrow.appendChild(pub); vrow.appendChild(priv);
    vis.appendChild(vrow);
    shareCard.insertBefore(vis, sharePanel);
    docApplyStyle(null); docUpdateUndoBtns();
    docSetup210();
  }
  /* countdown210 UI: docs list search, format toolbar, preview /
     emoji / graphics / comments / find popups, share-many + note */
  function docSetup210() {
    var listView = docEl("doc-list-view");
    var search = document.createElement("input");
    search.id = "doc-list-search"; search.className = "doc-input";
    search.type = "text"; search.maxLength = 60;
    search.placeholder = "find in docs...";
    search.setAttribute("autocomplete", "off");
    listView.insertBefore(search, docEl("doc-list"));
    search.oninput = function () {
      docSearchQuery = this.value.replace(/^\s+|\s+$/g, "").toLowerCase();
      docRenderList();
    };
    /* format toolbar above the writing box */
    var body = docEl("doc-body");
    var bar = document.createElement("div"); bar.id = "doc-format-row";
    body.parentNode.insertBefore(bar, body);
    function fmtBtn(id, label, title, fn) {
      var b = document.createElement("button");
      b.id = id; b.className = "doc-btn doc-btn2";
      b.textContent = label; b.title = title;
      b.setAttribute("aria-label", title);
      b.onclick = fn;
      bar.appendChild(b);
      return b;
    }
    fmtBtn("doc-fmt-bold", "B", "bold", function () { docWrapSelection("**", "**", "bold text"); });
    fmtBtn("doc-fmt-italic", "I", "italics", function () { docWrapSelection("*", "*", "italic text"); });
    fmtBtn("doc-fmt-strike", "S", "strikethrough", function () { docWrapSelection("~~", "~~", "struck text"); });
    fmtBtn("doc-fmt-underline", "U", "underline", function () { docWrapSelection("__", "__", "underlined text"); });
    fmtBtn("doc-fmt-highlight", "highlight", "highlight", function () { docWrapSelection("==", "==", "highlighted text"); });
    fmtBtn("doc-fmt-bullet", "\u2022", "bullet list", function () { docLinePrefix("\u2022 "); });
    fmtBtn("doc-fmt-hyphen", "-", "hyphen list", function () { docLinePrefix("- "); });
    fmtBtn("doc-fmt-check", "\u2610", "checkbox list", function () { docLinePrefix("- [ ] "); });
    fmtBtn("doc-fmt-emoji", "emoji", "add an emoji", function () { docEmojiOpen(); });
    fmtBtn("doc-fmt-graphic", "graphic", "add a preloaded graphic", function () { docGraphicsOpen(); });
    fmtBtn("doc-fmt-comment", "comment", "comment on the selected text", function () { docCommentsOpen(true); });
    fmtBtn("doc-fmt-comments", "comments", "see comments", function () { docCommentsOpen(false); });
    fmtBtn("doc-fmt-find", "find", "find in this doc", function () { docFindOpen(); });
    fmtBtn("doc-fmt-preview", "preview", "preview formatting", function () { docPreviewOpen(); });
    /* preview */
    var prev = docMakePopup("doc-preview-popup", "preview");
    var ptitle = document.createElement("h2"); ptitle.id = "doc-preview-title";
    prev.appendChild(ptitle);
    var pbody = document.createElement("div"); pbody.id = "doc-preview-body";
    prev.appendChild(pbody);
    docPopupBtn(prev, null, "close", function () { docHidePopups(); });
    /* emojis */
    var emo = docMakePopup("doc-emoji-popup", "add an emoji");
    var egrid = document.createElement("div"); egrid.id = "doc-emoji-grid";
    emo.appendChild(egrid);
    docPopupBtn(emo, null, "close", function () { docHidePopups(); });
    /* preloaded graphics */
    var gfx = docMakePopup("doc-graphics-popup", "preloaded graphics");
    var gnote = document.createElement("p"); gnote.className = "doc-note";
    gnote.textContent = "tap a graphic to put it in your doc where your cursor is.";
    gfx.appendChild(gnote);
    var ggrid = document.createElement("div"); ggrid.id = "doc-graphics-grid";
    gfx.appendChild(ggrid);
    docPopupBtn(gfx, null, "close", function () { docHidePopups(); });
    /* comments */
    var com = docMakePopup("doc-comments-popup", "comments");
    var cmsg = document.createElement("p"); cmsg.id = "doc-comments-msg";
    cmsg.className = "doc-note"; cmsg.style.fontWeight = "bold";
    com.appendChild(cmsg);
    var cquote = document.createElement("p"); cquote.id = "doc-comment-quote";
    cquote.className = "doc-note";
    com.appendChild(cquote);
    var cinput = document.createElement("textarea");
    cinput.id = "doc-comment-input"; cinput.className = "doc-input";
    cinput.maxLength = 1000; cinput.placeholder = "write a comment...";
    cinput.style.width = "100%"; cinput.style.minHeight = "64px";
    cinput.style.boxSizing = "border-box";
    com.appendChild(cinput);
    docPopupBtn(com, "doc-comment-post", "post comment", function () { docCommentPost(); });
    var clist = document.createElement("div"); clist.id = "doc-comments-list";
    com.appendChild(clist);
    docPopupBtn(com, null, "close", function () { docHidePopups(); });
    /* find in doc */
    var find = docMakePopup("doc-find-popup", "find in this doc");
    var finput = document.createElement("input");
    finput.id = "doc-find-input"; finput.className = "doc-input";
    finput.type = "text"; finput.maxLength = 80;
    finput.placeholder = "words to find...";
    finput.style.width = "100%"; finput.style.boxSizing = "border-box";
    find.appendChild(finput);
    var fmsg = document.createElement("p"); fmsg.id = "doc-find-msg";
    fmsg.className = "doc-note"; fmsg.style.fontWeight = "bold";
    find.appendChild(fmsg);
    docPopupBtn(find, "doc-find-next", "find next", function () { docFindNext(); });
    docPopupBtn(find, null, "close", function () { docHidePopups(); });
    /* share with multiple people + a note */
    var nameInput = docEl("doc-share-name");
    nameInput.maxLength = 200;
    nameInput.placeholder = "usernames, separated by commas";
    nameInput.style.width = "100%";
    var note = document.createElement("textarea");
    note.id = "doc-share-note-text"; note.className = "doc-input";
    note.maxLength = 300;
    note.placeholder = "add a note for them (optional)...";
    nameInput.parentNode.parentNode.insertBefore(note, nameInput.parentNode.nextSibling);
    docEl("doc-add-editor-btn").textContent = "share with them";
    docSetup211();
    var shareNote = docEl("doc-share-note");
    if (shareNote) {
      shareNote.innerHTML = "<b>collaborate:</b> add people by username (separate names with commas, up to 10 at once), pick view only or edit, and they get a note and a DM that you sent them a doc - tapping it opens it. doc code:";
    }
  }

  /* ---- countdown211: save button, 6-digit code, autocomplete,
     view/edit sharing ---- */
  function docValidShortCode(c) { return /^[0-9]{6}$/.test(String(c || "")); }
  /* join box input -> {kind:"short",code} | {kind:"long",id} | null.
     Old long codes keep working; "123 456" / "123-456" count too. */
  function docParseJoinCode(raw) {
    var s = String(raw || "").replace(/^\s+|\s+$/g, "");
    if (!s) { return null; }
    var digits = s.replace(/[\s-]/g, "");
    if (docValidShortCode(digits) && /^[0-9\s-]+$/.test(s)) {
      return { kind: "short", code: digits };
    }
    if (docValidId(s)) { return { kind: "long", id: s }; }
    return null;
  }
  /* share input -> the name being typed (after the last comma) */
  function docSuggestToken(value) {
    var v = String(value || "");
    var at = v.lastIndexOf(",");
    return {
      prefix: at === -1 ? "" : v.substring(0, at + 1),
      token: v.substring(at + 1).replace(/^\s+|\s+$/g, "").toLowerCase()
    };
  }
  function docRoleFor(d, uid) {
    if (!d || !uid) { return "viewer"; }
    if (d.owner === uid) { return "owner"; }
    if (d.editors && d.editors[uid] === true) { return "editor"; }
    return "viewer"; /* viewers list or public: read-only either way */
  }
  function docRandomCode() {
    var n;
    try {
      var a = new Uint32Array(1);
      crypto.getRandomValues(a);
      n = a[0] % 900000;
    } catch (e) { n = Math.floor(Math.random() * 900000); }
    return String(100000 + n);
  }
  function docSetup211() {
    /* save button, first in the toolbar row */
    var bar = docEl("doc-download-btn").parentNode;
    var saveBtn = document.createElement("button");
    saveBtn.id = "doc-save-btn"; saveBtn.className = "doc-btn";
    saveBtn.textContent = "save";
    saveBtn.onclick = function () { docSaveNow(); };
    bar.insertBefore(saveBtn, bar.firstChild);
    try {
      document.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S") &&
            docCurrentId && !docEl("doc-edit-view").className) {
          if (e.preventDefault) { e.preventDefault(); }
          docSaveNow();
        }
      });
    } catch (eKS) {}
    /* view/edit picker + autocomplete box in the share popup */
    var nameInput = docEl("doc-share-name");
    var nameRow = nameInput.parentNode;
    var permRow = document.createElement("div");
    permRow.id = "doc-perm-row"; permRow.className = "doc-row";
    var permLabel = document.createElement("span");
    permLabel.textContent = "they can: ";
    permRow.appendChild(permLabel);
    function permBtn(id, label, perm) {
      var b = document.createElement("button");
      b.id = id; b.className = "doc-btn doc-btn2"; b.textContent = label;
      b.onclick = function () { docSetSharePerm(perm); };
      permRow.appendChild(b);
      return b;
    }
    permBtn("doc-perm-view", "view only", "view");
    permBtn("doc-perm-edit", "edit", "edit");
    var permHint = document.createElement("p");
    permHint.id = "doc-perm-hint"; permHint.className = "doc-note";
    nameRow.parentNode.insertBefore(permRow, nameRow);
    nameRow.parentNode.insertBefore(permHint, nameRow);
    var suggest = document.createElement("div");
    suggest.id = "doc-share-suggest";
    nameRow.parentNode.insertBefore(suggest, nameRow.nextSibling);
    nameInput.oninput = function () { docSuggestInput(); };
    nameInput.onkeydown = function (e) {
      if (e && (e.keyCode === 13 || e.key === "Enter") && docSuggestNames.length) {
        if (e.preventDefault) { e.preventDefault(); }
        docSuggestPick(docSuggestNames[0]);
      }
    };
    docSetSharePerm("edit");
    /* code display: short code big, long code as backup, new-code btn */
    var codeEl = docEl("doc-code");
    var longLine = document.createElement("p");
    longLine.id = "doc-code-long"; longLine.className = "doc-note";
    codeEl.parentNode.parentNode.insertBefore(longLine, codeEl.parentNode.nextSibling);
    var newCodeBtn = document.createElement("button");
    newCodeBtn.id = "doc-code-new"; newCodeBtn.className = "doc-btn doc-btn2";
    newCodeBtn.textContent = "make a new code";
    newCodeBtn.onclick = function () { docNewCode(); };
    longLine.parentNode.insertBefore(newCodeBtn, longLine.nextSibling);
    var codeHint = document.createElement("p");
    codeHint.id = "doc-code-hint"; codeHint.className = "doc-note";
    codeHint.textContent = "anyone you share with can open this doc with the 6-digit code. the code alone does not open a private doc - add their username above, or make the doc public.";
    newCodeBtn.parentNode.insertBefore(codeHint, newCodeBtn.nextSibling);
    /* join box accepts both codes */
    var join = docEl("doc-join-code");
    join.placeholder = "6-digit code or long doc code";
    join.maxLength = 64;
    join.setAttribute("autocomplete", "off");
  }
  function docSetSharePerm(perm) {
    docSharePerm = perm === "view" ? "view" : "edit";
    var v = docEl("doc-perm-view"), e = docEl("doc-perm-edit"),
        hint = docEl("doc-perm-hint");
    if (v) {
      v.className = "doc-btn doc-btn2" + (docSharePerm === "view" ? " doc-picked" : "");
      v.setAttribute("aria-pressed", docSharePerm === "view" ? "true" : "false");
    }
    if (e) {
      e.className = "doc-btn doc-btn2" + (docSharePerm === "edit" ? " doc-picked" : "");
      e.setAttribute("aria-pressed", docSharePerm === "edit" ? "true" : "false");
    }
    if (hint) {
      hint.textContent = docSharePerm === "view" ?
        "view only: they can read this doc, but not change it." :
        "edit: they can read and change this doc.";
    }
  }
  /* save button: run the normal autosave right now, no debounce */
  function docSaveNow() {
    var uid = docCheckAuth();
    if (!uid || !docCurrentId) { return; }
    if (!docCanEdit()) { docMsg("view only - only editors can change this doc."); return; }
    if (docPendingRemote) {
      docMsg("a collaborator saved newer changes - choose below first.");
      docConflictUi(); return;
    }
    if (docPendingSave) { docEl("doc-saved").textContent = "saving..."; return; }
    if (!docDirty) { docEl("doc-saved").textContent = "saved"; docMsg("already saved."); return; }
    docAutosave(true);
  }
  /* ---- username autocomplete ---- */
  function docSuggestHide() {
    docSuggestNames = [];
    var box = docEl("doc-share-suggest");
    if (box) { box.innerHTML = ""; }
  }
  function docSuggestInput() {
    if (docSuggestTimer) { clearTimeout(docSuggestTimer); docSuggestTimer = null; }
    var parts = docSuggestToken(docEl("doc-share-name").value);
    var token = parts.token;
    if (token.length < 2 || !/^[a-z0-9_-]+$/.test(token)) {
      docSuggestGen++; docSuggestHide(); return;
    }
    var gen = ++docSuggestGen;
    docSuggestTimer = setTimeout(function () {
      docSuggestTimer = null;
      if (gen !== docSuggestGen) { return; }
      if (docSuggestCache[token]) { docSuggestRender(token, docSuggestCache[token]); return; }
      db.ref("usernames").orderByKey().startAt(token)
        .endAt(token + "\uf8ff").limitToFirst(8)
        .once("value", function (snap) {
          var names = [], v = snap.val() || {}, k;
          for (k in v) { if (v.hasOwnProperty(k)) { names.push(k); } }
          names.sort();
          docSuggestCache[token] = names;
          if (gen === docSuggestGen) { docSuggestRender(token, names); }
        }, function () { if (gen === docSuggestGen) { docSuggestHide(); } });
    }, 250);
  }
  function docSuggestRender(token, names) {
    var box = docEl("doc-share-suggest");
    if (!box) { return; }
    var listed = {}, me = "";
    try { me = displayName(); } catch (eMe) {}
    docSuggestToken(docEl("doc-share-name").value).prefix
      .split(",").forEach(function (p) {
        var n = p.replace(/^\s+|\s+$/g, "").toLowerCase();
        if (n) { listed[n] = 1; }
      });
    docSuggestNames = names.filter(function (n) {
      return !listed[n] && n !== me;
    }).slice(0, 6);
    box.innerHTML = "";
    docSuggestNames.forEach(function (name) {
      var b = document.createElement("button");
      b.className = "doc-btn doc-btn2"; b.textContent = name;
      b.onclick = function () { docSuggestPick(name); };
      box.appendChild(b);
    });
  }
  function docSuggestPick(name) {
    var input = docEl("doc-share-name");
    var parts = docSuggestToken(input.value);
    input.value = (parts.prefix ? parts.prefix + " " : "") + name + ", ";
    docSuggestGen++; docSuggestHide();
    try { input.focus(); } catch (eF) {}
  }
  /* ---- 6-digit code ---- */
  function docRenderCode() {
    var codeEl = docEl("doc-code"), longLine = docEl("doc-code-long"),
        newBtn = docEl("doc-code-new");
    if (!codeEl || !docCurrentId) { return; }
    codeEl.textContent = docShortCode || docCurrentId;
    if (longLine) {
      longLine.textContent = docShortCode ?
        "long code (backup): " + docCurrentId : "";
    }
    if (newBtn) { newBtn.style.display = docRole === "owner" ? "" : "none"; }
  }
  /* claim one specific code by transaction; cb(true) won it,
     cb(false) someone else holds it, cb(null) not available */
  function docClaimSpecific(code, id, uid, cb) {
    db.ref("docCodes/" + code).transaction(function (cur) {
      if (cur === null) { return { doc: id, owner: uid }; }
      return; /* abort: taken */
    }, function (err, committed) {
      if (err) { docCodesUnavailable = true; cb(null); return; }
      cb(!!committed);
    });
  }
  /* claim a fresh random code, retrying past collisions */
  function docClaimFresh(id, uid, tries, cb) {
    if (tries <= 0) { cb(null); return; }
    var code = docRandomCode();
    docClaimSpecific(code, id, uid, function (won) {
      if (won === null) { cb(null); return; }
      if (won) { cb(code); return; }
      docClaimFresh(id, uid, tries - 1, cb);
    });
  }
  function docAdoptCode(id, code) {
    if (docCurrentId === id) { docShortCode = code; docRenderCode(); }
    if (docCache[id]) { docCache[id].code = code; }
    /* mirror on the doc, best-effort (denied pre-rules) */
    db.ref("docs/" + id + "/code").set(code, function () {});
  }
  /* owner opening a doc: make sure it has a working 6-digit code */
  function docEnsureCode(d, uid) {
    if (!d || d.owner !== uid || !docCurrentId) { return; }
    if (docCodeBusy || docCodesUnavailable) { return; }
    var id = docCurrentId;
    var attemptKey = id + ":" + (d.code || "");
    if (docCodeAttempted === attemptKey) { return; }
    docCodeAttempted = attemptKey;
    docCodeBusy = true;
    function fresh() {
      docClaimFresh(id, uid, 12, function (code) {
        docCodeBusy = false;
        if (code) { docAdoptCode(id, code); }
      });
    }
    if (docValidShortCode(d.code)) {
      docShortCode = d.code; docRenderCode();
      /* repair a missing/stolen mapping for the mirrored code */
      db.ref("docCodes/" + d.code + "/doc").once("value", function (snap) {
        if (snap.val() === id) { docCodeBusy = false; return; }
        if (!snap.exists()) {
          docClaimSpecific(d.code, id, uid, function (won) {
            if (won) { docCodeBusy = false; return; }
            if (won === null) { docCodeBusy = false; return; }
            fresh(); /* lost the race: take a different code */
          });
          return;
        }
        fresh(); /* that code now points at another doc */
      }, function () { docCodesUnavailable = true; docCodeBusy = false; });
      return;
    }
    fresh();
  }
  function docNewCode() {
    var uid = docCheckAuth();
    if (!uid || !docCurrentId || docRole !== "owner" || docCodeBusy) { return; }
    var id = docCurrentId, old = docShortCode;
    docCodeBusy = true; docCodesUnavailable = false; docCodeAttempted = "";
    /* clear the mirror first: rules only let a doc claim a code
       while its mirror is absent or already that code */
    db.ref("docs/" + id + "/code").remove(function (err) {
      if (err) {
        docCodeBusy = false; docCodesUnavailable = true;
        docMsg("6-digit codes are not available yet - share the long code below.");
        return;
      }
      docClaimFresh(id, uid, 12, function (code) {
        docCodeBusy = false;
        if (!code) {
          if (old) { db.ref("docs/" + id + "/code").set(old, function () {}); }
          docMsg("could not make a new code - try again.");
          return;
        }
        docAdoptCode(id, code);
        if (old && old !== code) {
          db.ref("docCodes/" + old).remove(function () {});
        }
        docMsg("new doc code: " + code + ". the old code no longer works.");
      });
    });
  }
  /* open a shared doc by its long id (join box + short-code lookup) */
  function docJoinOpen(code, uid) {
    if (docJoinBusy) { return; }
    docJoinBusy = true;
    db.ref("docs/" + code).once("value", function (snap) {
      if (uid !== myUid()) { docJoinBusy = false; return; }
      if (!snap.exists()) { docJoinBusy = false; docMsg("no doc with that code (or you are not shared on it yet)."); return; }
      var joined = snap.val() || {};
      db.ref("userDocs/" + uid + "/" + code).set(true, function () {
        docJoinBusy = false;
        if (uid !== myUid()) { return; }
        var role = docRoleFor(joined, uid);
        docMsg(role === "viewer" ?
          (joined.viewers && joined.viewers[uid] === true ?
            "shared doc added - you can view it, only editors can change it." :
            "public doc added - you can read it, only editors can change it.") :
          "shared doc added.");
        docOpen(code);
      });
    }, function () { docJoinBusy = false; docMsg("no access - ask the owner to add your username first."); });
  }
  /* owner switches one person between view and edit */
  function docSwitchPerm(personUid, toPerm) {
    if (!docCurrentId || docRole !== "owner") { return; }
    var id = docCurrentId;
    var grant = toPerm === "view" ? "viewers" : "editors";
    var other = toPerm === "view" ? "editors" : "viewers";
    db.ref("docs/" + id + "/" + grant + "/" + personUid).set(true, function (err) {
      if (err) {
        docMsg(toPerm === "view" ?
          "view-only sharing is not available yet." : "could not change that.");
        return;
      }
      db.ref("docs/" + id + "/" + other + "/" + personUid).remove(function (rerr) {
        if (rerr && toPerm === "view") {
          docMsg("they can view now, but removing editor access did not work - try again.");
          return;
        }
        docMsg(toPerm === "view" ? "they can view only now." : "they can edit now.");
      });
    });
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


  /* ---- countdown209: menu, star, visibility, style, undo, versions ---- */
  function docHidePopups() {
    var ids = ["doc-menu-popup", "doc-history-popup", "doc-style-popup",
               "doc-preview-popup", "doc-emoji-popup", "doc-graphics-popup",
               "doc-comments-popup", "doc-find-popup"];
    for (var i = 0; i < ids.length; i++) {
      var p = docEl(ids[i]);
      if (p) { p.className = "doc-popup doc-hidden"; }
    }
  }
  function docCanEdit() { return docRole !== "viewer"; }
  function docSetTitleText(t) {
    var n = docEl("doc-title-text");
    if (n) { n.textContent = t || "untitled"; }
  }
  function docEditTitle(show) {
    var input = docEl("doc-title"), done = docEl("doc-title-done");
    if (!input) { return; }
    if (show && !docCanEdit()) { docMsg("only editors can change the title."); return; }
    input.style.display = show ? "" : "none";
    if (done) { done.style.display = show ? "" : "none"; }
    if (show) { try { input.focus(); input.select(); } catch (eF) {} }
    else { docSetTitleText(input.value); }
  }
  function docMenuOpen() {
    if (!docCurrentId) { return; }
    var edit = docEl("doc-menu-edit"), star = docEl("doc-menu-star"),
        del = docEl("doc-menu-delete");
    if (edit) { edit.style.display = docCanEdit() ? "" : "none"; }
    if (star) {
      star.textContent = docStars[docCurrentId] ? "\u2605 starred - tap to unstar" : "\u2606 star doc";
    }
    var pin = docEl("doc-menu-pin");
    if (pin) {
      pin.textContent = docPinnedId === docCurrentId ? "unpin from home" : "pin to home";
    }
    if (del) {
      del.textContent = docRole === "owner" ? "delete" :
        (docRole === "viewer" ? "remove from my docs" : "leave doc");
    }
    docEl("doc-menu-popup").className = "doc-popup";
  }
  function docLoadStars(cb) {
    var uid = myUid();
    if (!uid) { docStars = {}; if (cb) { cb(); } return; }
    db.ref("docStars/" + uid).once("value", function (snap) {
      if (uid === myUid()) { docStars = snap.val() || {}; }
      if (cb) { cb(); }
    }, function () { if (cb) { cb(); } });
  }
  function docToggleStar(id) {
    var uid = docCheckAuth();
    if (!uid || !id) { return; }
    var on = !docStars[id];
    db.ref("docStars/" + uid + "/" + id).set(on ? true : null, function (err) {
      if (err) { docMsg("starring is not available yet."); return; }
      if (on) { docStars[id] = true; } else { delete docStars[id]; }
      docMsg(on ? "starred! starred docs sit at the top of your list." : "unstarred.");
      if (docCurrentId === id && docEl("doc-menu-popup").className === "doc-popup") {
        docMenuOpen();
      }
      docRenderList();
    });
  }
  function docRenderVisibility() {
    var stat = docEl("doc-vis-status");
    if (!stat) { return; }
    var pub = docVisibility === "public";
    stat.textContent = pub ?
      "this doc is public: anyone signed in with the doc code can read it. only you and your editors can change it." :
      "this doc is private: only you, your editors, and people you shared view-only with can open it.";
    if (docRole !== "owner") {
      stat.textContent += " only the owner can change this.";
    }
    var pb = docEl("doc-vis-public"), pv = docEl("doc-vis-private");
    if (pb) { pb.disabled = pub || docRole !== "owner"; }
    if (pv) { pv.disabled = !pub || docRole !== "owner"; }
  }
  function docSetVisibility(v) {
    if (!docCurrentId || docRole !== "owner") {
      docMsg("only the owner can change public/private."); return;
    }
    var id = docCurrentId;
    db.ref("docs/" + id + "/visibility").set(v, function (err) {
      if (err) { docMsg("public/private is not available yet."); return; }
      if (docCurrentId === id) {
        docVisibility = v; docRenderVisibility();
        if (docCache[id]) { docCache[id].visibility = v; }
      }
      docMsg(v === "public" ?
        "public now - anyone signed in with the doc code can read it." :
        "private now - only you and the people you shared with can open it.");
    });
  }
  /* text style: font + layout, saved on the doc for everyone */
  var DOC_STYLE_OPTS = {
    font: [["serif", "serif"], ["sans", "sans"], ["mono", "mono"]],
    size: [["small", "small"], ["medium", "medium"], ["large", "large"], ["xlarge", "extra large"]],
    align: [["left", "left"], ["center", "center"], ["right", "right"], ["justify", "justify"]],
    spacing: [["tight", "tight"], ["normal", "normal"], ["wide", "wide"]]
  };
  function docStyleClean(s) {
    s = s || {};
    function pick(key, fallback) {
      var opts = DOC_STYLE_OPTS[key];
      for (var i = 0; i < opts.length; i++) {
        if (s[key] === opts[i][0]) { return s[key]; }
      }
      return fallback;
    }
    return { font: pick("font", "serif"), size: pick("size", "medium"),
             align: pick("align", "left"), spacing: pick("spacing", "normal") };
  }
  function docStyleCss(s) {
    s = docStyleClean(s);
    return {
      family: s.font === "sans" ? "Arial,Helvetica,sans-serif" :
        (s.font === "mono" ? "Courier New,monospace" : "Georgia,serif"),
      px: { small: 14, medium: 17, large: 20, xlarge: 24 }[s.size],
      align: s.align,
      lh: { tight: "1.3", normal: "1.6", wide: "2" }[s.spacing]
    };
  }
  function docApplyStyle(s) {
    docStyle = docStyleClean(s);
    var css = docStyleCss(docStyle);
    var body = docEl("doc-body"), title = docEl("doc-title"),
        name = docEl("doc-title-text");
    if (body) {
      body.style.fontFamily = css.family;
      body.style.fontSize = css.px + "px";
      body.style.textAlign = css.align;
      body.style.lineHeight = css.lh;
    }
    if (title) { title.style.fontFamily = css.family; }
    if (name) { name.style.fontFamily = css.family; }
  }
  function docStyleOpen() {
    if (!docCurrentId) { return; }
    docRenderStyleOptions();
    docEl("doc-style-msg").textContent = docCanEdit() ? "" :
      "you can preview text style here, but only editors can save it for everyone.";
    docEl("doc-style-popup").className = "doc-popup";
  }
  function docRenderStyleOptions() {
    var keys = ["font", "size", "align", "spacing"];
    for (var k = 0; k < keys.length; k++) {
      (function (key) {
        var box = docEl("doc-style-" + key);
        if (!box) { return; }
        box.innerHTML = "";
        var opts = DOC_STYLE_OPTS[key];
        for (var i = 0; i < opts.length; i++) {
          (function (val, label) {
            var b = document.createElement("button");
            b.className = "doc-btn doc-btn2" + (docStyle[key] === val ? " doc-picked" : "");
            b.textContent = label;
            b.onclick = function () {
              var next = docStyleClean(docStyle);
              next[key] = val;
              docApplyStyle(next);
              docRenderStyleOptions();
              docStyleSave();
            };
            box.appendChild(b);
          })(opts[i][0], opts[i][1]);
        }
      })(keys[k]);
    }
  }
  function docStyleSave() {
    if (!docCurrentId) { return; }
    if (!docCanEdit()) { return; }
    var id = docCurrentId, style = docStyleClean(docStyle);
    db.ref("docs/" + id + "/style").set(style, function (err) {
      var m = docEl("doc-style-msg");
      if (err) {
        if (m) { m.textContent = "text style could not save for everyone yet - it still shows on this device."; }
        return;
      }
      if (docCache[id]) { docCache[id].style = style; }
      if (m) { m.textContent = "saved - everyone who opens this doc sees this style."; }
    });
  }
  /* undo/redo: local title+body stacks */
  function docUndoPush(stack, state) {
    if (!state) { return stack; }
    stack.push({ title: state.title || "", body: state.body || "" });
    var chars = 0, i;
    for (i = 0; i < stack.length; i++) { chars += stack[i].body.length; }
    while (stack.length > 50 || chars > 2000000) {
      chars -= stack[0].body.length;
      stack.shift();
    }
    return stack;
  }
  function docUpdateUndoBtns() {
    var u = docEl("doc-undo-btn"), r = docEl("doc-redo-btn");
    if (u) { u.disabled = !docUndoStack.length || !docCanEdit(); }
    if (r) { r.disabled = !docRedoStack.length || !docCanEdit(); }
  }
  function docNoteEdit() {
    var now = Date.now();
    var cur = { title: docEl("doc-title").value, body: docEl("doc-body").value };
    if (docLastKnown && (now - docLastUndoPush > 800 ||
        Math.abs(cur.body.length - docLastKnown.body.length) > 200)) {
      docUndoPush(docUndoStack, docLastKnown);
      docRedoStack = [];
      docLastUndoPush = now;
    }
    docLastKnown = cur;
    docUpdateUndoBtns();
  }
  function docApplyUndoState(state) {
    docEl("doc-title").value = state.title;
    docEl("doc-body").value = state.body;
    docSetTitleText(state.title);
    docLastKnown = { title: state.title, body: state.body };
    docLastUndoPush = Date.now();
    docUpdateWords(); docUpdateUndoBtns(); docAutosave();
  }
  function docUndo() {
    if (!docUndoStack.length || !docCanEdit()) { return; }
    docUndoPush(docRedoStack,
      { title: docEl("doc-title").value, body: docEl("doc-body").value });
    docApplyUndoState(docUndoStack.pop());
  }
  function docRedo() {
    if (!docRedoStack.length || !docCanEdit()) { return; }
    docUndoPush(docUndoStack,
      { title: docEl("doc-title").value, body: docEl("doc-body").value });
    docApplyUndoState(docRedoStack.pop());
  }
  /* version history: snapshots in docVersions/<id> */
  function docVersionPruneIds(versions, keep) {
    var ids = [], id;
    for (id in versions) {
      if (versions.hasOwnProperty(id)) { ids.push(id); }
    }
    ids.sort(function (a, b) {
      return ((versions[a] || {}).at || 0) - ((versions[b] || {}).at || 0);
    });
    return ids.length > keep ? ids.slice(0, ids.length - keep) : [];
  }
  function docVersionPrune(id, versions) {
    var drop = docVersionPruneIds(versions || {}, DOC_VERSION_KEEP);
    for (var i = 0; i < drop.length; i++) {
      db.ref("docVersions/" + id + "/" + drop[i]).remove();
    }
  }
  function docVersionSnapshot(manual, cb) {
    var uid = myUid();
    function done(ok) { if (cb) { cb(ok); } }
    if (!uid || !docCurrentId || !docCanEdit() || docVersionBusy) { done(false); return; }
    var id = docCurrentId;
    var title = docEl("doc-title").value, body = docEl("doc-body").value;
    if (!manual && title === docLastVersionTitle && body === docLastVersionBody) {
      done(false); return;
    }
    if (manual && title === docLastVersionTitle && body === docLastVersionBody) {
      docEl("doc-history-msg").textContent = "no changes since the last saved version.";
      done(false); return;
    }
    docVersionBusy = true;
    db.ref("docVersions/" + id).push(
      { title: title, body: body, at: Date.now(), by: uid },
      function (err) {
        docVersionBusy = false;
        if (err) {
          if (manual) {
            docEl("doc-history-msg").textContent = "version history is not available yet.";
          }
          done(false); return;
        }
        if (docCurrentId === id) {
          docLastVersionAt = Date.now();
          docLastVersionTitle = title; docLastVersionBody = body;
        }
        if (manual) {
          docEl("doc-history-msg").textContent = "version saved.";
        }
        db.ref("docVersions/" + id).once("value", function (snap) {
          docVersionPrune(id, snap.val() || {});
        }, function () {});
        done(true);
      });
  }
  function docVersionBaseline(id, d) {
    docLastVersionAt = 0; docLastVersionTitle = null; docLastVersionBody = null;
    if (!docCanEdit()) { return; }
    db.ref("docVersions/" + id).orderByKey().limitToLast(1).once("value",
      function (snap) {
        if (docCurrentId !== id) { return; }
        var v = snap.val(), key = null, k;
        if (v) { for (k in v) { if (v.hasOwnProperty(k)) { key = k; } } }
        if (key && v[key]) {
          docLastVersionAt = v[key].at || 0;
          docLastVersionTitle = v[key].title || "";
          docLastVersionBody = v[key].body || "";
        } else if ((d.title || "") || (d.body || "")) {
          /* first version for an older doc: snapshot what is there */
          docVersionSnapshot(false);
        }
      }, function () {});
  }
  function docHistoryOpen() {
    if (!docCurrentId) { return; }
    docEl("doc-history-popup").className = "doc-popup";
    docEl("doc-version-now").style.display = docCanEdit() ? "" : "none";
    docHistoryLoad();
  }
  function docHistoryLoad() {
    var id = docCurrentId, list = docEl("doc-history-list"),
        msg = docEl("doc-history-msg");
    if (!id || !list) { return; }
    msg.textContent = "loading versions...";
    list.innerHTML = "";
    db.ref("docVersions/" + id).once("value", function (snap) {
      if (docCurrentId !== id) { return; }
      var versions = snap.val() || {}, ids = [], k;
      for (k in versions) {
        if (versions.hasOwnProperty(k)) { ids.push(k); }
      }
      ids.sort(function (a, b) {
        return ((versions[b] || {}).at || 0) - ((versions[a] || {}).at || 0);
      });
      msg.textContent = ids.length ?
        ids.length + (ids.length === 1 ? " saved version" : " saved versions") +
          " - the newest " + DOC_VERSION_KEEP + " are kept." :
        "no saved versions yet - versions save by themselves while you write, or tap save a version now.";
      docVersionPrune(id, versions);
      var uid = myUid();
      ids.forEach(function (vid) {
        var v = versions[vid] || {};
        var box = document.createElement("div"); box.className = "doc-ver";
        var head = document.createElement("p"); head.className = "doc-note";
        head.textContent = fmtMsgStamp(v.at) + " \u00b7 " + docWords(v.body) + " words";
        box.appendChild(head);
        var who = document.createElement("p"); who.className = "doc-note";
        who.textContent = "by \u2026";
        box.appendChild(who);
        if (v.by) {
          db.ref("users/" + v.by + "/name").once("value", function (ns) {
            who.textContent = "by " + (ns.val() || "someone");
          }, function () { who.textContent = "by someone"; });
        }
        var prev = document.createElement("p"); prev.className = "doc-note";
        var text = String(v.body || "").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
        prev.textContent = text ? text.substring(0, 120) + (text.length > 120 ? "\u2026" : "") : "(empty)";
        box.appendChild(prev);
        if (docCanEdit()) {
          var restore = document.createElement("button");
          restore.className = "doc-btn doc-btn2"; restore.textContent = "restore this version";
          restore.onclick = function () { docVersionRestore(v); };
          box.appendChild(restore);
        }
        if (docRole === "owner" || v.by === uid) {
          var del = document.createElement("button");
          del.className = "doc-btn doc-btn2"; del.textContent = "delete version";
          del.onclick = function () {
            db.ref("docVersions/" + id + "/" + vid).remove(function (err) {
              if (err) { msg.textContent = "could not delete that version."; return; }
              docHistoryLoad();
            });
          };
          box.appendChild(del);
        }
        list.appendChild(box);
      });
    }, function () {
      if (docCurrentId === id) {
        msg.textContent = docCanEdit() ?
          "version history is not available yet." :
          "version history is for the owner and editors.";
      }
    });
  }
  function docVersionRestore(v) {
    if (!docCurrentId || !docCanEdit()) { return; }
    askConfirm("restore the version from " + fmtMsgStamp(v.at) +
      "? your current text is saved as a version first, and undo can bring it back.",
      function () {
        docUndoPush(docUndoStack,
          { title: docEl("doc-title").value, body: docEl("doc-body").value });
        docRedoStack = [];
        docVersionSnapshot(true, function () {
          docHidePopups();
          docApplyUndoState({ title: v.title || "", body: v.body || "" });
          docMsg("restored the version from " + fmtMsgStamp(v.at) + ".");
        });
      });
  }


  /* ---- countdown210: pin, formatting, comments, emoji, graphics, find ---- */
  function docPinKey(uid) { return "readium_pinned_doc_" + uid; }
  function docLoadPin(cb) {
    var uid = myUid();
    if (!uid) { docPinnedId = null; if (cb) { cb(); } return; }
    try { docPinnedId = localStorage.getItem(docPinKey(uid)) || null; }
    catch (e) { docPinnedId = null; }
    db.ref("docPins/" + uid).once("value", function (snap) {
      var synced = snap.val();
      if (uid === myUid() && typeof synced === "string" && synced) {
        docPinnedId = synced;
        try { localStorage.setItem(docPinKey(uid), synced); } catch (e2) {}
      }
      if (cb) { cb(); }
    }, function () { if (cb) { cb(); } });
  }
  function docTogglePin(id) {
    var uid = docCheckAuth();
    if (!uid || !id) { return; }
    var pinning = docPinnedId !== id;
    docPinnedId = pinning ? id : null;
    try {
      if (pinning) { localStorage.setItem(docPinKey(uid), id); }
      else { localStorage.removeItem(docPinKey(uid)); }
    } catch (e) {}
    db.ref("docPins/" + uid).set(pinning ? id : null, function (err) {
      docMsg(pinning ?
        (err ? "pinned to home on this device." : "pinned to home! it sits above your pinned apps.") :
        "unpinned from home.");
      if (docCurrentId === id &&
          docEl("doc-menu-popup").className === "doc-popup") { docMenuOpen(); }
    });
  }
  function docBeforeFormat() {
    docUndoPush(docUndoStack,
      { title: docEl("doc-title").value, body: docEl("doc-body").value });
    docRedoStack = [];
  }
  function docAfterFormat(selStart, selEnd) {
    var body = docEl("doc-body");
    docLastKnown = { title: docEl("doc-title").value, body: body.value };
    docLastUndoPush = Date.now();
    docUpdateWords(); docUpdateUndoBtns(); docAutosave();
    try {
      body.focus();
      body.selectionStart = selStart;
      body.selectionEnd = selEnd;
    } catch (e) {}
  }
  function docWrapSelection(before, after, placeholder) {
    if (!docCanEdit()) { docMsg("only editors can format this doc."); return; }
    var body = docEl("doc-body");
    var start = body.selectionStart, end = body.selectionEnd;
    if (start === null || start === undefined) { start = end = body.value.length; }
    var selected = body.value.substring(start, end) || placeholder;
    docBeforeFormat();
    body.value = body.value.substring(0, start) + before + selected + after +
      body.value.substring(end);
    docAfterFormat(start + before.length, start + before.length + selected.length);
  }
  function docLinePrefix(prefix) {
    if (!docCanEdit()) { docMsg("only editors can format this doc."); return; }
    var body = docEl("doc-body");
    var start = body.selectionStart, end = body.selectionEnd;
    if (start === null || start === undefined) { start = end = body.value.length; }
    var lineStart = body.value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
    var lineEnd = body.value.indexOf("\n", end);
    if (lineEnd === -1) { lineEnd = body.value.length; }
    var lines = body.value.substring(lineStart, lineEnd).split("\n");
    var allPrefixed = lines.length > 0;
    var i;
    for (i = 0; i < lines.length; i++) {
      var has = lines[i].indexOf(prefix) === 0 ||
        (prefix === "- [ ] " && /^- \[[xX]\] /.test(lines[i]));
      if (!has) { allPrefixed = false; }
    }
    for (i = 0; i < lines.length; i++) {
      if (allPrefixed) {
        lines[i] = lines[i].replace(/^- \[[ xX]\] /, "").replace(
          new RegExp("^" + prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "");
      } else if (lines[i].indexOf(prefix) !== 0) {
        lines[i] = prefix + lines[i];
      }
    }
    docBeforeFormat();
    var joined = lines.join("\n");
    body.value = body.value.substring(0, lineStart) + joined +
      body.value.substring(lineEnd);
    docAfterFormat(lineStart, lineStart + joined.length);
  }
  function docInsertText(text) {
    if (!docCanEdit()) { docMsg("only editors can change this doc."); return; }
    var body = docEl("doc-body");
    var start = body.selectionStart, end = body.selectionEnd;
    if (start === null || start === undefined) { start = end = body.value.length; }
    docBeforeFormat();
    body.value = body.value.substring(0, start) + text + body.value.substring(end);
    docAfterFormat(start + text.length, start + text.length);
  }
  /* marker text -> safe html. Escapes first, then transforms.
     Graphics only from this site's own preloaded art files. */
  function docFormatHtml(text) {
    function inline(s) {
      s = docEsc(s);
      s = s.replace(/\[\[img:([A-Za-z0-9\/._-]+)\]\]/g, function (m, path) {
        if (/^(split\/[a-z0-9-]+\.(png|jpg)|logo-goat-lunar\.png|edit-pencil\.png)$/.test(path)) {
          return "<img src=\"" + path + "\" alt=\"graphic\">";
        }
        return m;
      });
      s = s.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
      s = s.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
      s = s.replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
      s = s.replace(/__([^_\n]+)__/g, "<u>$1</u>");
      s = s.replace(/\*([^*\n]+)\*/g, "<i>$1</i>");
      return s;
    }
    var lines = String(text || "").split("\n"), out = "", inList = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i], m;
      if ((m = /^- \[( |x|X)\] (.*)$/.exec(line))) {
        if (inList) { out += "</ul>"; inList = false; }
        out += "<div><label><input type=\"checkbox\" data-doc-line=\"" + i + "\"" +
          (m[1] === " " ? "" : " checked") + "> " + inline(m[2]) + "</label></div>";
      } else if ((m = /^\u2022 (.*)$/.exec(line)) || (m = /^- (.*)$/.exec(line))) {
        if (!inList) { out += "<ul>"; inList = true; }
        out += "<li>" + inline(m[1]) + "</li>";
      } else {
        if (inList) { out += "</ul>"; inList = false; }
        out += line.replace(/^\s+|\s+$/g, "") ? "<p>" + inline(line) + "</p>" : "";
      }
    }
    if (inList) { out += "</ul>"; }
    return out;
  }
  function docPreviewOpen() {
    if (!docCurrentId) { return; }
    docEl("doc-preview-title").textContent = docEl("doc-title").value || "untitled";
    var box = docEl("doc-preview-body");
    var css = docStyleCss(docStyle);
    box.style.fontFamily = css.family;
    box.style.fontSize = css.px + "px";
    box.style.textAlign = css.align;
    box.style.lineHeight = css.lh;
    box.innerHTML = docFormatHtml(docEl("doc-body").value) ||
      "<p class=\"doc-note\">nothing written yet.</p>";
    var boxes = box.getElementsByTagName("input");
    for (var i = 0; i < boxes.length; i++) {
      (function (input) {
        input.disabled = !docCanEdit();
        input.onchange = function () {
          docToggleCheckbox(parseInt(input.getAttribute("data-doc-line"), 10),
            input.checked);
        };
      })(boxes[i]);
    }
    docEl("doc-preview-popup").className = "doc-popup";
  }
  function docToggleCheckbox(lineIdx, checked) {
    if (!docCanEdit() || isNaN(lineIdx)) { return; }
    var body = docEl("doc-body");
    var lines = body.value.split("\n");
    if (!lines[lineIdx] || !/^- \[[ xX]\] /.test(lines[lineIdx])) { return; }
    docBeforeFormat();
    lines[lineIdx] = lines[lineIdx].replace(/^- \[[ xX]\] /,
      checked ? "- [x] " : "- [ ] ");
    body.value = lines.join("\n");
    docLastKnown = { title: docEl("doc-title").value, body: body.value };
    docUpdateWords(); docUpdateUndoBtns(); docAutosave();
    docPreviewOpen();
  }
  var DOC_EMOJIS = ["\uD83D\uDE00","\uD83D\uDE02","\uD83D\uDE0A","\uD83D\uDE0D",
    "\uD83E\uDD14","\uD83D\uDE34","\uD83D\uDE2D","\uD83D\uDE21","\uD83D\uDC4D",
    "\uD83D\uDC4E","\uD83D\uDC4F","\uD83D\uDE4F","\u2764\uFE0F","\u2B50",
    "\uD83D\uDD25","\u2728","\uD83C\uDF89","\uD83C\uDF82","\uD83C\uDF55",
    "\u2615","\uD83C\uDF19","\u2600\uFE0F","\uD83C\uDF08","\uD83D\uDC31",
    "\uD83D\uDC36","\uD83D\uDC14","\uD83E\uDD90","\uD83C\uDF38","\uD83C\uDF32",
    "\uD83D\uDCDA","\u270F\uFE0F","\uD83D\uDCA1","\u2753","\u2757","\u2705","\u274C"];
  function docEmojiOpen() {
    var grid = docEl("doc-emoji-grid");
    if (!grid.children.length) {
      DOC_EMOJIS.forEach(function (emo) {
        var b = document.createElement("button");
        b.className = "doc-btn doc-btn2"; b.textContent = emo;
        b.style.fontSize = "24px";
        b.onclick = function () { docHidePopups(); docInsertText(emo); };
        grid.appendChild(b);
      });
    }
    docEl("doc-emoji-popup").className = "doc-popup";
  }
  var DOC_GRAPHICS = [
    ["readium logo", "logo-goat-lunar.png"],
    ["january banner", "split/jan-banner.jpg"],
    ["critter catch", "split/critter-catch.png"],
    ["krillion", "split/krillion.png"],
    ["chickn crossy road", "split/chickn-crossy.png"],
    ["pictionary", "split/pictionary.png"],
    ["snake", "split/snake.png"],
    ["solitaire", "split/solitaire.png"],
    ["tic tac toe", "split/tic-tac-toe.png"],
    ["would you rather", "split/would-you-rather.jpg"],
    ["oregon trail", "split/oregon-trail.jpg"],
    ["outbreak", "split/outbreak.png"],
    ["starfall", "split/starfall.png"],
    ["life sim", "split/life-sim.png"],
    ["uno", "split/uno.png"],
    ["pencil", "edit-pencil.png"]
  ];
  function docGraphicsOpen() {
    var grid = docEl("doc-graphics-grid");
    if (!grid.children.length) {
      DOC_GRAPHICS.forEach(function (g) {
        var b = document.createElement("button");
        b.className = "doc-btn doc-btn2";
        b.setAttribute("aria-label", g[0]);
        var img = document.createElement("img");
        img.src = g[1]; img.alt = g[0]; img.loading = "lazy";
        b.appendChild(img);
        var lab = document.createElement("span");
        lab.textContent = g[0];
        b.appendChild(lab);
        b.onclick = function () {
          docHidePopups();
          docInsertText("\n[[img:" + g[1] + "]]\n");
        };
        grid.appendChild(b);
      });
    }
    docEl("doc-graphics-popup").className = "doc-popup";
  }
  function docCommentsOpen(addMode) {
    if (!docCurrentId) { return; }
    var body = docEl("doc-body");
    var start = body.selectionStart, end = body.selectionEnd;
    docCommentQuote = (start !== null && start !== undefined && end > start) ?
      body.value.substring(start, end).substring(0, 300) : "";
    docEl("doc-comment-quote").textContent = docCommentQuote ?
      "commenting on: \u201c" + docCommentQuote + "\u201d" :
      (docCanEdit() ? "tip: select some text first to comment on that part." : "");
    docEl("doc-comment-input").style.display = docCanEdit() ? "" : "none";
    docEl("doc-comment-post").style.display = docCanEdit() ? "" : "none";
    docEl("doc-comments-popup").className = "doc-popup";
    docCommentsLoad();
    if (addMode && docCanEdit()) {
      try { docEl("doc-comment-input").focus(); } catch (e) {}
    }
  }
  function docCommentsLoad() {
    var id = docCurrentId, list = docEl("doc-comments-list"),
        msg = docEl("doc-comments-msg");
    if (!id || !list) { return; }
    msg.textContent = "loading comments...";
    list.innerHTML = "";
    db.ref("docComments/" + id).once("value", function (snap) {
      if (docCurrentId !== id) { return; }
      var data = snap.val() || {}, ids = [], k;
      for (k in data) { if (data.hasOwnProperty(k)) { ids.push(k); } }
      ids.sort(function (a, b) { return ((data[b] || {}).at || 0) - ((data[a] || {}).at || 0); });
      msg.textContent = ids.length ?
        ids.length + (ids.length === 1 ? " comment" : " comments") :
        "no comments yet.";
      var uid = myUid();
      ids.forEach(function (cid) {
        var c = data[cid] || {};
        var box = document.createElement("div"); box.className = "doc-comment";
        var head = document.createElement("p"); head.className = "doc-note";
        head.textContent = fmtMsgStamp(c.at) + " \u00b7 by \u2026";
        box.appendChild(head);
        if (c.by) {
          db.ref("users/" + c.by + "/name").once("value", function (ns) {
            head.textContent = fmtMsgStamp(c.at) + " \u00b7 by " + (ns.val() || "someone");
          }, function () {});
        }
        if (c.quote) {
          var q = document.createElement("p"); q.className = "doc-note";
          q.textContent = "on: \u201c" + c.quote + "\u201d";
          box.appendChild(q);
        }
        var text = document.createElement("p"); text.className = "doc-note";
        text.textContent = c.text || "";
        box.appendChild(text);
        if (docRole === "owner" || c.by === uid) {
          var del = document.createElement("button");
          del.className = "doc-btn doc-btn2"; del.textContent = "delete comment";
          del.onclick = function () {
            db.ref("docComments/" + id + "/" + cid).remove(function (err) {
              if (err) { msg.textContent = "could not delete that comment."; return; }
              docCommentsLoad();
            });
          };
          box.appendChild(del);
        }
        list.appendChild(box);
      });
    }, function () {
      if (docCurrentId === id) {
        msg.textContent = "comments are not available yet.";
      }
    });
  }
  function docCommentPost() {
    var uid = docCheckAuth();
    if (!uid || !docCurrentId || !docCanEdit()) { return; }
    var input = docEl("doc-comment-input");
    var text = (input.value || "").replace(/^\s+|\s+$/g, "");
    if (!text) {
      docEl("doc-comments-msg").textContent = "write a comment first.";
      return;
    }
    var id = docCurrentId;
    db.ref("docComments/" + id).push({
      by: uid, at: Date.now(),
      text: isMod ? text : censor(text),
      quote: isMod ? docCommentQuote : censor(docCommentQuote)
    }, function (err) {
      if (err) {
        docEl("doc-comments-msg").textContent = "comments are not available yet.";
        return;
      }
      input.value = "";
      docCommentsLoad();
    });
  }
  function docFindOpen() {
    if (!docCurrentId) { return; }
    docEl("doc-find-msg").textContent = "";
    docEl("doc-find-popup").className = "doc-popup";
    try { docEl("doc-find-input").focus(); } catch (e) {}
  }
  function docFindNext() {
    var q = (docEl("doc-find-input").value || "").replace(/^\s+|\s+$/g, "");
    var msg = docEl("doc-find-msg");
    if (!q) { msg.textContent = "type some words to find first."; return; }
    var body = docEl("doc-body");
    var hay = body.value.toLowerCase(), needle = q.toLowerCase();
    var count = 0, pos = 0;
    while (true) {
      pos = hay.indexOf(needle, pos);
      if (pos === -1) { break; }
      count++; pos += needle.length;
    }
    if (!count) { msg.textContent = "no matches in this doc."; return; }
    var from = body.selectionEnd || 0;
    var at = hay.indexOf(needle, from);
    if (at === -1) { at = hay.indexOf(needle); }
    docHidePopups();
    try {
      body.focus();
      body.selectionStart = at;
      body.selectionEnd = at + needle.length;
      var before = body.value.substring(0, at).split("\n").length;
      body.scrollTop = Math.max(0, (before - 3) * 24);
    } catch (e) {}
    docMsg(count + (count === 1 ? " match" : " matches") + " for \u201c" + q + "\u201d - tap find again for the next one.");
  }

  function docRenderList() {
    var uid = myUid(), ids = [], id;
    for (id in docCache) {
      if (!docCache.hasOwnProperty(id)) { continue; }
      if (docSearchQuery) {
        var hay = ((docCache[id].title || "") + " " + (docCache[id].body || ""))
          .toLowerCase();
        if (hay.indexOf(docSearchQuery) === -1) { continue; }
      }
      ids.push(id);
    }
    ids.sort(function (a, b) {
      var sa = docStars[a] ? 1 : 0, sb = docStars[b] ? 1 : 0;
      if (sa !== sb) { return sb - sa; }
      return (docCache[b].updated || 0) - (docCache[a].updated || 0);
    });
    var list = docEl("doc-list"); list.innerHTML = "";
    var emptyEl = docEl("doc-empty");
    emptyEl.className = ids.length ? "doc-note doc-hidden" : "doc-note";
    if (!ids.length) {
      emptyEl.textContent = docSearchQuery ?
        "no docs match that search." : "no docs yet \u2014 tap + new doc to start one.";
    }
    for (var i = 0; i < ids.length; i++) {
      (function (did) {
        var d = docCache[did];
        var b = document.createElement("button"); b.className = "doc-item";
        var t = document.createElement("span"); t.className = "doc-item-t";
        t.textContent = (docStars[did] ? "\u2605 " : "") + (d.title || "untitled");
        var s = document.createElement("span"); s.className = "doc-item-s";
        s.textContent = docWords(d.body) + " words · edited " + fmtMsgStamp(d.updated) +
          (d.visibility === "public" ? " · public" : "") +
          (d.owner !== uid ?
            " · shared with you" + (docRoleFor(d, uid) === "editor" ? " · can edit" : " · can view") :
            ((d.editors || d.viewers) ? " · shared" : ""));
        b.appendChild(t); b.appendChild(s);
        b.onclick = function () { docOpen(did); };
        list.appendChild(b);
      })(ids[i]);
    }
  }
  function docLoadList() {
    var uid = docCheckAuth(); if (!uid) { docMsg("sign in to use docs."); return; }
    docLoadStars(function () {
      if (uid === myUid() && docCache && Object.keys(docCache).length) { docRenderList(); }
    });
    docLoadPin();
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
    docHideShare(); docHidePopups(); docDetach();
    docCurrentId = null; docPendingRemote = null;
    docRole = null; docShortCode = null; docCodeAttempted = "";
    docUndoStack = []; docRedoStack = []; docLastKnown = null;
    docEditTitle(false);
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docRetryDelay = 2000; docConflictUi();
    docTab("docs");
    docLoadList();
  }
  function docRenderEditors(d) {
    var box = docEl("doc-editors"); box.innerHTML = "";
    var uid = myUid(), eds = d.editors || {}, vws = d.viewers || {}, any = false;
    function personRow(personUid, roleLabel, grantPath, switchLabel, switchPerm) {
      any = true;
      var row = document.createElement("p"); row.className = "doc-note";
      var label = document.createElement("span");
      label.textContent = roleLabel + ": …";
      row.appendChild(label);
      var forDoc = docCurrentId;
      db.ref("users/" + personUid + "/name").once("value", function (ns) {
        if (docCurrentId === forDoc) {
          label.textContent = roleLabel + ": " + (ns.val() || personUid);
        }
      });
      if (d.owner === uid) {
        var sw = document.createElement("button");
        sw.className = "doc-btn doc-btn2"; sw.textContent = switchLabel;
        sw.onclick = function () { docSwitchPerm(personUid, switchPerm); };
        var rm = document.createElement("button");
        rm.className = "doc-btn doc-btn2"; rm.textContent = "remove";
        rm.onclick = function () {
          db.ref("docs/" + docCurrentId + "/" + grantPath + "/" + personUid)
            .remove(function (err) {
              docMsg(err ? "could not remove them." :
                (roleLabel === "editor" ? "editor removed." : "viewer removed."));
            });
        };
        row.appendChild(document.createTextNode(" "));
        row.appendChild(sw);
        row.appendChild(document.createTextNode(" "));
        row.appendChild(rm);
      }
      box.appendChild(row);
    }
    for (var eid in eds) {
      if (eds.hasOwnProperty(eid)) {
        personRow(eid, "editor", "editors", "make viewer", "view");
      }
    }
    for (var vid in vws) {
      /* editor wins if someone is somehow on both lists */
      if (vws.hasOwnProperty(vid) && eds[vid] !== true) {
        personRow(vid, "viewer", "viewers", "make editor", "edit");
      }
    }
    if (!any) { box.innerHTML = "<p class=\"doc-note\">no one else yet — just you.</p>"; }
  }
  function docApplyRemote(d) {
    docEl("doc-title").value = d.title || "";
    docEl("doc-body").value = d.body || "";
    docSetTitleText(d.title || "");
    docKnownUpdated = d.updated || 0;
    docCache[docCurrentId] = d;
    /* a collaborator's text replaces ours: old undo states would
       overwrite it, so they go */
    docUndoStack = []; docRedoStack = [];
    docLastKnown = { title: d.title || "", body: d.body || "" };
    docUpdateWords(); docUpdateUndoBtns(); docRenderEditors(d);
  }
  function docSyncMeta(d, uid) {
    docRole = docRoleFor(d, uid);
    docVisibility = d.visibility === "public" ? "public" : "private";
    if (docValidShortCode(d.code)) { docShortCode = d.code; }
    docRenderCode();
    docEnsureCode(d, uid);
    var saveBtn = docEl("doc-save-btn");
    if (saveBtn) { saveBtn.disabled = !docCanEdit(); }
    docApplyStyle(d.style || null);
    docEl("doc-title").readOnly = !docCanEdit();
    docEl("doc-body").readOnly = !docCanEdit();
    var fmtIds = ["doc-fmt-bold", "doc-fmt-italic", "doc-fmt-strike",
      "doc-fmt-underline", "doc-fmt-highlight", "doc-fmt-bullet",
      "doc-fmt-hyphen", "doc-fmt-check", "doc-fmt-emoji", "doc-fmt-graphic",
      "doc-fmt-comment"];
    for (var fi = 0; fi < fmtIds.length; fi++) {
      var fb = docEl(fmtIds[fi]);
      if (fb) { fb.disabled = !docCanEdit(); }
    }
    docRenderVisibility(); docUpdateUndoBtns();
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
    docHideShare(); docHidePopups(); docDetach(); docCurrentId = id;
    /* item 4: never carry the last doc's timestamp/dirty/focus over */
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docRole = null; docVisibility = "private";
    docShortCode = null; docCodeAttempted = ""; docSetSharePerm("edit");
    docSuggestHide();
    docUndoStack = []; docRedoStack = []; docLastKnown = null;
    docLastVersionAt = 0; docLastVersionTitle = null; docLastVersionBody = null;
    docSetTitleText("loading..."); docEditTitle(false);
    docLoadPin();
    docApplyStyle(null); docUpdateUndoBtns();
    docPendingRemote = null; docPendingSave = null; docRetryDelay = 2000;
    docConflictUi();
    docEl("doc-list-view").className = "doc-hidden";
    docEl("doc-files-view").className = "doc-hidden";
    docEl("docs-tabs").className = "doc-hidden";
    docEl("doc-edit-view").className = "";
    docRenderCode();
    docEl("doc-saved").textContent = "loading...";
    try { window.scrollTo(0, 0); } catch (e) {}
    docRef = db.ref("docs/" + id);
    docRef.on("value", function (snap) {
      if (docCurrentId !== id || uid !== myUid()) { return; }
      if (!snap.exists()) { docMsg("this doc was deleted."); docShowList(); return; }
      var d = snap.val();
      docSyncMeta(d, uid);
      docEl("doc-delete-btn").textContent = (d.owner === uid) ? "delete" :
        (docRole === "viewer" ? "remove from my docs" : "leave doc");
      /* item 1: our own save echoing back is not a collaborator save */
      if (docPendingSave && docPendingSave.id === id &&
          (d.updated || 0) === docPendingSave.updated &&
          (d.title || "") === docPendingSave.title &&
          (d.body || "") === docPendingSave.body) {
        docKnownUpdated = d.updated || docKnownUpdated;
        docCache[id] = d;
        docSetTitleText(d.title || "");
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
      if (first) { docVersionBaseline(id, d); }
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
  function docAutosave(immediate) {
    var uid = docCheckAuth();
    if (!uid || !docCurrentId) { return; }
    if (!docCanEdit()) {
      docEl("doc-saved").textContent = "view only - only editors can change this doc";
      return;
    }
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
        /* countdown209: snapshot at most every 5 minutes of writing */
        if (Date.now() - docLastVersionAt >= DOC_VERSION_EVERY &&
            (saveTitle !== docLastVersionTitle || saveBody !== docLastVersionBody)) {
          docVersionSnapshot(false);
        }
      });
    }, immediate ? 0 : 600);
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
      var ph = docFormatHtml(body);
      var css = docStyleCss(docStyle);
      content = "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>" + docEsc(title) +
        "</title></head><body style=\"font-family:" + css.family + ";font-size:" + css.px +
        "px;line-height:" + css.lh + ";text-align:" + css.align +
        ";max-width:640px;margin:0 auto;padding:20px\">\n<h1>" +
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
    showScreen("docs-screen"); docHideShare(); docHidePopups();
    /* never reset away unsaved typing (e.g. notification open, or
       coming back from another screen mid-edit) */
    if (docCurrentId && (docDirty || docPendingRemote)) {
      docMsg("you have unsaved changes in this doc.");
      return;
    }
    docMsg("");
    docDetach(); docCurrentId = null;
    docRole = null; docUndoStack = []; docRedoStack = []; docLastKnown = null;
    docDirty = false; docFocused = false; docKnownUpdated = 0;
    docPendingRemote = null; docConflictUi();
    docTab("docs");
    docMigrateThenLoad();
  }
  document.getElementById("apps-docs-btn").onclick = function () { enterDocs(); };
  docEl("docs-back-btn").onclick = function () {
    docGuardLeave(function () {
      docHidePopups();
      docDetach(); docCurrentId = null; docDirty = false;
      docRole = null; docUndoStack = []; docRedoStack = []; docLastKnown = null;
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
    var uid = docCheckAuth();
    var parsed = docParseJoinCode(docEl("doc-join-code").value || "");
    if (!uid || !parsed) {
      docMsg(uid ? "that doc code does not look right - use the 6-digit code or the long code." :
        "sign in to use docs.");
      return;
    }
    if (docJoinBusy) { return; }
    if (parsed.kind === "long") { docJoinOpen(parsed.id, uid); return; }
    docJoinBusy = true;
    db.ref("docCodes/" + parsed.code + "/doc").once("value", function (snap) {
      docJoinBusy = false;
      if (uid !== myUid()) { return; }
      var target = snap.val();
      if (!docValidId(target)) {
        docMsg("no doc with that code. check the 6 digits, or use the long doc code.");
        return;
      }
      docJoinOpen(target, uid);
    }, function () {
      docJoinBusy = false;
      docMsg("6-digit codes are not available yet - ask for the long doc code, or ask the owner to add your username.");
    });
  };
  docEl("doc-title").oninput = function () {
    docNoteEdit(); docSetTitleText(docEl("doc-title").value); docAutosave();
  };
  docEl("doc-body").oninput = function () {
    docNoteEdit(); docUpdateWords(); docAutosave();
  };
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
      var viewer = docRole === "viewer";
      var listedViewer = !!(d.viewers && d.viewers[uid] === true);
      askConfirm(viewer && !listedViewer ?
        "remove this public doc from your docs? it stays public for everyone else." + unsaved :
        "leave this shared doc? it stays with the owner." + unsaved, function () {
        docDetach();
        db.ref("docStars/" + uid + "/" + id).remove();
        delete docStars[id];
        db.ref("userDocs/" + uid + "/" + id).remove(function () {
          docMsg(viewer ? "removed from your docs." : "left doc."); docShowList();
        });
      });
      return;
    }
    askConfirm("delete \"" + (docEl("doc-title").value || "untitled") + "\" for everyone? its version history goes too. this cannot be undone." + unsaved, function () {
      docDetach();
      /* free the 6-digit code so it can be claimed again later */
      var deadCode = docShortCode || (d && d.code);
      if (docValidShortCode(deadCode)) {
        db.ref("docCodes/" + deadCode).remove();
      }
      /* versions/comments first: their delete rules check the doc owner */
      db.ref("docComments/" + id).remove();
      if (docPinnedId === id) { docTogglePin(id); }
      db.ref("docVersions/" + id).remove(function () {
        db.ref("docs/" + id).remove(function (err) {
          if (err) { docMsg("could not delete."); return; }
          db.ref("userDocs/" + uid + "/" + id).remove();
          db.ref("docStars/" + uid + "/" + id).remove();
          delete docStars[id];
          docMsg("deleted."); docShowList();
        });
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
  function docShareDm(inviteeUid, name, title, docId, preview, note, perm, cb) {
    var me = myUid();
    var docTitle = String(title || "untitled").substring(0, 120);
    var docPreview = String(preview || "").replace(/\s+/g, " ")
      .replace(/^\s+|\s+$/g, "").substring(0, 120);
    var cleanNote = String(note || "").replace(/^\s+|\s+$/g, "").substring(0, 300);
    var text = displayName() + " sent you a doc! " + docTitle +
      (cleanNote ? "\n" + (isMod ? cleanNote : censor(cleanNote)) : "") +
      (docPreview ? "\n\u201c" + docPreview + (docPreview.length >= 120 ? "\u2026" : "") + "\u201d" : "") +
      (perm === "view" ? "\nyou can view it." : "\nyou can edit it.") +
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
    if (!docCurrentId) { return; }
    if (docRole !== "owner") {
      docMsg("only the owner can share this doc. you can still copy the doc code below.");
      return;
    }
    var raw = (docEl("doc-share-name").value || "").toLowerCase();
    var parts = raw.split(/[\s,]+/), names = [], seen = {};
    for (var pi = 0; pi < parts.length; pi++) {
      var nm = parts[pi].replace(/^\s+|\s+$/g, "");
      if (nm && !seen[nm]) { seen[nm] = 1; names.push(nm); }
    }
    if (!names.length) {
      docMsg("type one or more usernames, separated by commas.");
      return;
    }
    if (names.length > 10) {
      docMsg("share with up to 10 people at once - you listed " + names.length + ".");
      return;
    }
    var noteEl = docEl("doc-share-note-text");
    var note = noteEl ? (noteEl.value || "").replace(/^\s+|\s+$/g, "").substring(0, 300) : "";
    var perm = docSharePerm;
    var sharedDocId = docCurrentId;
    var sharedTitle = docEl("doc-title").value || "untitled";
    var sharedBody = docEl("doc-body").value || "";
    docShareBusy = true;
    var added = [], notFound = [], failed = [], dmNotes = [];
    var idx210 = 0;
    function shareNext() {
      if (idx210 >= names.length) {
        docShareBusy = false;
        if (added.length) {
          docEl("doc-share-name").value = "";
          docSuggestHide();
          if (noteEl) { noteEl.value = ""; }
        }
        var msg = "";
        if (added.length) {
          msg += "shared with " + added.join(", ") + " (" +
            (perm === "view" ? "can view" : "can edit") +
            ")! they got a note and a DM" +
            (note ? " with your note" : "") + ".";
        }
        if (notFound.length) {
          msg += (msg ? " " : "") + "no user named " + notFound.join(", ") + ".";
        }
        if (failed.length) {
          msg += (msg ? " " : "") + "could not share with " + failed.join(", ") + ".";
        }
        if (dmNotes.length) { msg += " " + dmNotes.join(" "); }
        docMsg(msg || "nothing shared.");
        return;
      }
      var name = names[idx210++];
      db.ref("usernames/" + name).once("value", function (snap) {
        if (!snap.exists()) { notFound.push(name); shareNext(); return; }
        var inviteeUid = snap.val();
        if (inviteeUid === myUid()) { failed.push(name + " (that's you)"); shareNext(); return; }
        var grantPath = perm === "view" ? "viewers" : "editors";
        var otherPath = perm === "view" ? "editors" : "viewers";
        db.ref("docs/" + sharedDocId + "/" + grantPath + "/" + inviteeUid).set(true, function (err) {
          if (err) {
            /* never fall back to editor when view-only was picked */
            failed.push(name + (perm === "view" ?
              " (view-only sharing is not available yet)" : ""));
            shareNext(); return;
          }
          /* take them off the other list so the permission is exact */
          db.ref("docs/" + sharedDocId + "/" + otherPath + "/" + inviteeUid)
            .remove(function (rerr) {
              if (rerr && perm === "view") {
                dmNotes.push("(" + name +
                  " could still edit - removing editor access did not work, try again.)");
              }
              finishShare();
            });
          function finishShare() {
          added.push(name);
          var left = 2;
          function oneDone() { if (--left === 0) { shareNext(); } }
          var notif = {
            kind: "doc",
            from: displayName(),
            fromUid: myUid(),
            title: sharedTitle,
            text: sharedDocId,
            docId: sharedDocId,
            refPath: "docs",
            at: Date.now()
          };
          notif.perm = perm;
          if (note) { notif.note = isMod ? note : censor(note); }
          db.ref("mentionNotifs/" + inviteeUid).push(notif, function () { oneDone(); });
          docShareDm(inviteeUid, name, sharedTitle, sharedDocId, sharedBody, note, perm,
            function (status) {
              if (status && status.indexOf("DM request") !== -1) {
                dmNotes.push("(" + name + ": " + status + ")");
              }
              oneDone();
            });
          }
        });
      }, function () { failed.push(name); shareNext(); });
    }
    shareNext();
  };
  docEl("doc-share-btn").onclick = function () {
    docEl("doc-share-popup").className = ""; docMsg("");
  };
  docEl("doc-copy-btn").onclick = function () {
    var title = docEl("doc-title").value || "untitled", body = docEl("doc-body").value || "";
    var text = title + "\n\n" + body + "\n\n— from readium docs. doc code: " +
      (docShortCode || docCurrentId) +
      (docShortCode ? " (long code: " + docCurrentId + ")" : "") +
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
