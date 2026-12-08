/* Tessera Desk — sign in with Google or connect a wallet.
   The signed-in state lives in this browser only (localStorage). The server keeps no user records.
   A connected wallet is only used to show the address: this site never asks it to sign or send anything. */
(function () {
  "use strict";

  var KEY = "tessera-user-v1";
  var user = load();
  var cfg = null;        // { googleClientId } once fetched
  var gsiLoading = null; // Promise while the Google script loads
  var modal = null, lastFocus = null;

  function load() {
    try {
      var u = JSON.parse(localStorage.getItem(KEY));
      if (u && (u.type === "google" || u.type === "wallet")) return u;
    } catch (e) {}
    return null;
  }
  function save() {
    try {
      if (user) localStorage.setItem(KEY, JSON.stringify(user));
      else localStorage.removeItem(KEY);
    } catch (e) {}
  }
  function short(addr) { return addr.slice(0, 6) + "…" + addr.slice(-4); }
  function label() {
    if (!user) return "Sign";
    if (user.type === "wallet") return short(user.address);
    return (user.name || user.email || "Account").split(/[\s@]/)[0].slice(0, 14);
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- header buttons ---------- */
  function paint() {
    var btns = document.querySelectorAll("[data-sign]");
    for (var i = 0; i < btns.length; i++) {
      var t = btns[i].querySelector("[data-sign-label]") || btns[i];
      t.textContent = label();
      btns[i].classList.toggle("is-in", !!user);
      btns[i].setAttribute("aria-label", user ? "Account: " + (user.address || user.email) : "Sign in");
    }
  }

  /* ---------- modal ---------- */
  function build() {
    modal = el("div", "au");
    modal.hidden = true;
    modal.innerHTML =
      '<div class="au-back" data-au-close></div>' +
      '<div class="au-box" role="dialog" aria-modal="true" aria-labelledby="auTitle">' +
        '<button class="au-x" type="button" data-au-close aria-label="Close">×</button>' +
        '<h2 id="auTitle"></h2>' +
        '<div class="au-body"></div>' +
        '<p class="au-msg" role="status" aria-live="polite"></p>' +
      "</div>";
    document.body.appendChild(modal);
    modal.addEventListener("click", function (e) {
      if (e.target.closest("[data-au-close]")) close();
    });
    document.addEventListener("keydown", function (e) {
      if (modal.hidden) return;
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        var f = modal.querySelectorAll("button:not([disabled]), a[href], [tabindex='0']");
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
  }
  function msg(text, bad) {
    var m = modal.querySelector(".au-msg");
    m.textContent = text || "";
    m.classList.toggle("is-bad", !!bad);
  }
  function open() {
    if (!modal) build();
    lastFocus = document.activeElement;
    // close the phone menu first so the dialog is not stacked on top of it
    var burger = document.querySelector(".burger[aria-expanded='true']");
    if (burger) burger.click();
    render();
    modal.hidden = false;
    document.documentElement.classList.add("au-open");
    modal.querySelector(".au-x").focus();
  }
  function close() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.documentElement.classList.remove("au-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function render() {
    var title = modal.querySelector("#auTitle"), body = modal.querySelector(".au-body");
    body.textContent = "";
    msg("");
    if (user) {
      title.textContent = "Signed in";
      var who = el("div", "au-who");
      who.appendChild(el("span", "au-kind", user.type === "wallet" ? "Wallet" : "Google"));
      who.appendChild(el("b", null, user.type === "wallet" ? user.address : user.email));
      body.appendChild(who);
      body.appendChild(el("p", "au-note", "Your paper account stays in this browser. Signing in does not move it to other devices"));
      var out = el("button", "au-btn", "Sign out");
      out.type = "button";
      out.addEventListener("click", signOut);
      body.appendChild(out);
      return;
    }
    title.textContent = "Sign in";

    // Google
    var g = el("div", "au-google");
    g.appendChild(el("p", "au-wait", "Loading Google sign-in…"));
    body.appendChild(g);
    googleInto(g);

    body.appendChild(el("div", "au-or", "or"));

    // Wallet
    var w = el("button", "au-btn", "Connect wallet");
    w.type = "button";
    w.addEventListener("click", function () { connectWallet(w); });
    body.appendChild(w);
    if (!window.ethereum) {
      var help = el("p", "au-note");
      help.appendChild(document.createTextNode("No wallet found in this browser. On a phone, open this site inside your wallet app's browser. "));
      var a = el("a", null, "Open in MetaMask");
      a.href = "https://metamask.app.link/dapp/" + location.host + location.pathname;
      a.rel = "noopener";
      help.appendChild(a);
      body.appendChild(help);
    }
    body.appendChild(el("p", "au-note", "Trading here is paper only. Connecting a wallet just shows your address: the site never asks it to sign or send anything"));
  }

  /* ---------- Google ---------- */
  function getCfg() {
    if (cfg) return Promise.resolve(cfg);
    return fetch("/api/auth").then(function (r) {
      if (!r.ok) throw new Error("cfg");
      return r.json();
    }).then(function (j) { cfg = j; return j; });
  }
  function loadGsi() {
    if (window.google && google.accounts && google.accounts.id) return Promise.resolve();
    if (gsiLoading) return gsiLoading;
    gsiLoading = new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = function () { ok(); };
      s.onerror = function () { gsiLoading = null; fail(new Error("gsi")); };
      document.head.appendChild(s);
    });
    return gsiLoading;
  }
  function googleInto(box) {
    function off(text) {
      box.textContent = "";
      var b = el("button", "au-btn", "Continue with Google");
      b.type = "button";
      b.disabled = true;
      box.appendChild(b);
      box.appendChild(el("p", "au-note", text));
    }
    getCfg().then(function (c) {
      if (!c.googleClientId) { off("Google sign-in is not set up on this site yet"); return null; }
      return loadGsi().then(function () {
        if (!box.isConnected) return;
        google.accounts.id.initialize({ client_id: c.googleClientId, callback: onGoogle, ux_mode: "popup" });
        box.textContent = "";
        var slot = el("div", "au-gslot");
        box.appendChild(slot);
        google.accounts.id.renderButton(slot, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with",
          width: Math.min(320, Math.max(220, box.clientWidth)) });
      });
    }).catch(function () { off("Google sign-in could not be loaded. Check your connection and try again"); });
  }
  function onGoogle(resp) {
    msg("Checking with Google…");
    fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: resp && resp.credential }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok || !res.j.user) { msg("Google sign-in failed. Please try again", true); return; }
        user = { type: "google", email: res.j.user.email, name: res.j.user.name };
        save(); paint(); render();
      })
      .catch(function () { msg("Google sign-in failed. Please try again", true); });
  }

  /* ---------- wallet ---------- */
  function connectWallet(btn) {
    if (!window.ethereum) { msg("No wallet found in this browser", true); return; }
    btn.disabled = true;
    msg("Approve the connection in your wallet…");
    window.ethereum.request({ method: "eth_requestAccounts" }).then(function (accts) {
      var a = accts && accts[0];
      if (!/^0x[0-9a-fA-F]{40}$/.test(a || "")) throw new Error("none");
      user = { type: "wallet", address: a };
      save(); paint(); render();
    }).catch(function (e) {
      btn.disabled = false;
      msg(e && e.code === 4001 ? "Connection cancelled" : e && e.code === -32002 ? "A request is already open in your wallet" : "Could not connect the wallet", true);
    });
  }
  function watchWallet() {
    if (!window.ethereum || !window.ethereum.on) return;
    window.ethereum.on("accountsChanged", function (accts) {
      if (!user || user.type !== "wallet") return;
      if (accts && /^0x[0-9a-fA-F]{40}$/.test(accts[0] || "")) user.address = accts[0];
      else user = null;
      save(); paint();
      if (modal && !modal.hidden) render();
    });
  }

  function signOut() {
    if (user && user.type === "google" && window.google && google.accounts && google.accounts.id) {
      try { google.accounts.id.disableAutoSelect(); } catch (e) {}
    }
    user = null;
    save(); paint(); render();
  }

  /* ---------- start ---------- */
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-sign]");
    if (b) { e.preventDefault(); open(); }
  });
  window.addEventListener("storage", function (e) {
    if (e.key === KEY) { user = load(); paint(); if (modal && !modal.hidden) render(); }
  });
  paint();
  watchWallet();
})();
