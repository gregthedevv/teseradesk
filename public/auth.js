/* Tessera Desk — sign in with Google or connect a wallet.
   The signed-in state lives in this browser only (localStorage). The server keeps no user records.
   A wallet connects only when you press Connect wallet and sign a message; it is never connected on page load. */
(function () {
  "use strict";

  var KEY = "tessera-user-v1";
  var user = load();
  var cfg = null;        // { googleClientId } once fetched
  var gsiLoading = null; // Promise while the Google script loads
  var modal = null, lastFocus = null;

  // Google sign-in is remembered in this browser. A wallet is only remembered for the current tab:
  // open the site again and the wallet is not connected until you connect and sign again.
  function load() {
    try {
      var w = JSON.parse(sessionStorage.getItem(KEY));
      if (w && w.type === "wallet") return w;
    } catch (e) {}
    try {
      var u = JSON.parse(localStorage.getItem(KEY));
      if (u && u.type === "google") return u;
    } catch (e) {}
    return null;
  }
  function save() {
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    try { localStorage.removeItem(KEY); } catch (e) {}
    if (!user) return;
    try { (user.type === "wallet" ? sessionStorage : localStorage).setItem(KEY, JSON.stringify(user)); } catch (e) {}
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
    try { document.dispatchEvent(new CustomEvent("tessera-auth", { detail: user })); } catch (e) {}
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
    // lock the page behind the dialog without the content jumping sideways when the scrollbar goes away
    var gap = window.innerWidth - document.documentElement.clientWidth;
    document.documentElement.style.setProperty("--au-gap", (gap > 0 ? gap : 0) + "px");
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
    var ph = el("div", "au-gslot");
    ph.appendChild(el("span", "au-skel"));
    g.appendChild(ph);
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
    body.appendChild(el("p", "au-note", "You will be asked to sign a message to prove the wallet is yours. It is not a transaction and costs nothing. The wallet is never connected automatically"));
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
        // Google first draws a plain button and then swaps in its real one. Keep the placeholder on top
        // until the real one has loaded, then fade it in, so nothing flashes or jumps.
        var slot = box.querySelector(".au-gslot");
        if (!slot) return;
        var holder = el("div", "au-gbtn");
        slot.appendChild(holder);
        var shown = false;
        function show() {
          if (shown) return;
          shown = true;
          slot.classList.add("is-ready");
        }
        var mo = new MutationObserver(function () {
          var f = holder.querySelector("iframe");
          if (!f) return;
          mo.disconnect();
          f.addEventListener("load", function () { setTimeout(show, 120); });
        });
        mo.observe(holder, { childList: true, subtree: true });
        setTimeout(show, 2500);
        google.accounts.id.renderButton(holder, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with",
          width: Math.min(320, Math.max(220, slot.clientWidth)) });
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
    var addr, text;
    window.ethereum.request({ method: "eth_requestAccounts" }).then(function (accts) {
      addr = accts && accts[0];
      if (!/^0x[0-9a-fA-F]{40}$/.test(addr || "")) throw new Error("none");
      text = location.host + " wants you to sign in with your wallet\n\nAddress: " + addr + "\nTime: " + new Date().toISOString() +
        "\n\nSigning only proves you own this wallet. It does not send a transaction and costs nothing";
      msg("Sign the message in your wallet to finish…");
      return window.ethereum.request({ method: "personal_sign", params: [toHex(text), addr] });
    }).then(function (sig) {
      msg("Checking the signature…");
      return fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: addr, message: text, signature: sig }) });
    }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok || !j.user) throw { server: true }; return j; });
    }).then(function () {
      user = { type: "wallet", address: addr };
      save(); paint(); render();
    }).catch(function (e) {
      btn.disabled = false;
      msg(e && e.code === 4001 ? "Cancelled. The wallet is not connected" : e && e.code === -32002 ? "A request is already open in your wallet" :
        e && e.server ? "The signature could not be verified. The wallet is not connected" : "Could not connect the wallet", true);
    });
  }
  function toHex(text) {
    var bytes = new TextEncoder().encode(text), out = "0x";
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }
  function watchWallet() {
    if (!window.ethereum || !window.ethereum.on) return;
    window.ethereum.on("accountsChanged", function (accts) {
      if (!user || user.type !== "wallet") return;
      // a different account has not signed anything, so it is not signed in
      if (!accts || !accts[0] || accts[0].toLowerCase() !== user.address.toLowerCase()) user = null;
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
    if (e.key === KEY && (!user || user.type !== "wallet")) { user = load(); paint(); if (modal && !modal.hidden) render(); }
  });
  // other scripts on the page (the Desk's live mode) read the signed-in wallet through this
  window.TesseraAuth = { user: function () { return user; }, open: open };
  paint();
  watchWallet();
})();
