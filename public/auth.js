/* Tessera Desk — the Sign button and the account window, on every page.
   Signing in is handled by Privy (email, Google or a wallet), loaded from /privy/privy.js.
   Email and Google accounts get a wallet made for them by Privy; wallet accounts keep their own wallet.
   Signing in on its own does nothing with funds: live trading still needs its own approval on the Desk. */
(function () {
  "use strict";

  var P = null;          // window.TesseraPrivy once /privy.js has loaded
  var failed = false;    // /privy.js could not be loaded
  var wantOpen = false;  // the user pressed Sign before sign-in was ready
  var modal = null, lastFocus = null, seen = "";

  function st() { return (P && P.state) || { ready: false, authenticated: false }; }
  // What the other scripts see. type "wallet": signed in and the wallet is ready to sign.
  // type "account": signed in, but there is no usable wallet (yet).
  function user() {
    var s = st();
    if (!s.authenticated) return null;
    if (s.address) return { type: "wallet", address: s.address, email: s.email || null, embedded: !!s.embedded };
    return { type: "account", email: s.email || null };
  }
  function short(addr) { return addr.slice(0, 6) + "…" + addr.slice(-4); }
  function label() {
    var u = user();
    if (!u) return "Sign";
    if (u.type === "wallet" && !u.embedded) return short(u.address);
    if (u.email) return u.email.split("@")[0].slice(0, 14);
    return u.address ? short(u.address) : "Account";
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- header buttons ---------- */
  function paint() {
    var u = user(), btns = document.querySelectorAll("[data-sign]");
    for (var i = 0; i < btns.length; i++) {
      var t = btns[i].querySelector("[data-sign-label]") || btns[i];
      t.textContent = label();
      btns[i].classList.toggle("is-in", !!u);
      btns[i].setAttribute("aria-label", u ? "Account: " + (u.email || u.address || "signed in") : "Sign in");
    }
  }
  function announce() {
    var u = user(), key = u ? u.type + "|" + (u.address || "") + "|" + (u.email || "") : "";
    paint();
    if (modal && !modal.hidden) { if (u || failed) render(); else close(); }
    if (key === seen) return;
    seen = key;
    try { document.dispatchEvent(new CustomEvent("tessera-auth", { detail: u })); } catch (e) {}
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

  function row(kind, value) {
    var who = el("div", "au-who");
    who.appendChild(el("span", "au-kind", kind));
    who.appendChild(el("b", null, value));
    return who;
  }
  function render() {
    var title = modal.querySelector("#auTitle"), body = modal.querySelector(".au-body"), u = user();
    body.textContent = "";
    msg("");
    if (!u) {
      title.textContent = "Sign in";
      body.appendChild(el("p", "au-note", failed
        ? "Sign-in could not be loaded. Check your connection and reload the page"
        : "Sign-in is still loading. It opens by itself in a moment"));
      return;
    }
    title.textContent = "Signed in";
    if (u.email) body.appendChild(row("Account", u.email));
    if (u.type === "wallet") {
      body.appendChild(row(u.embedded ? "Your Tessera wallet" : "Wallet", u.address));
      var copy = el("button", "au-btn", "Copy wallet address");
      copy.type = "button";
      copy.addEventListener("click", function () {
        var done = function () { msg("Address copied"); }, bad = function () { msg("Could not copy. Select the address above and copy it by hand", true); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u.address).then(done, bad); else bad();
      });
      body.appendChild(copy);
      if (u.embedded) {
        var exp = el("button", "au-btn", "Export wallet key");
        exp.type = "button";
        exp.addEventListener("click", function () {
          if (!P || !P.exportWallet) { msg("Export is not ready yet. Try again in a moment", true); return; }
          close(); // Privy shows the key in its own window
          P.exportWallet().catch(function () { open(); msg("The key could not be shown. Try again", true); });
        });
        body.appendChild(exp);
        body.appendChild(el("p", "au-note", "Export shows this wallet's private key so you can import it into a wallet app such as MetaMask and move your funds anywhere. Anyone who has the key controls the wallet: never share it, and Tessera Desk will never ask for it"));
      }
      body.appendChild(el("p", "au-note", u.embedded
        ? "This wallet was made for your account and only you can sign with it. To trade live, send USDC and a little ETH (for gas) on the Arbitrum network to this address, then use Deposit on the Desk page"
        : "This is your own wallet. Live trading uses the Hyperliquid account of this address"));
    } else {
      body.appendChild(el("p", "au-note", st().error
        ? "Your wallet could not be opened. Sign out and sign in again"
        : "Your wallet is not connected in this browser yet. If it does not appear in a few seconds, sign out and sign in again"));
    }
    body.appendChild(el("p", "au-note", "Your paper account stays in this browser. Signing in does not move it to other devices"));
    var out = el("button", "au-btn", "Sign out");
    out.type = "button";
    out.addEventListener("click", function () {
      out.disabled = true;
      Promise.resolve(P && P.logout()).catch(function () {}).then(function () { close(); announce(); });
    });
    body.appendChild(out);
  }

  /* ---------- Sign button ---------- */
  function sign() {
    if (user() || failed) return open();
    if (P && st().ready) { wantOpen = false; return P.login(); }
    wantOpen = true; open(); // shows "still loading"; Privy's window opens as soon as it is ready
    loadPrivy();
  }

  /* ---------- Privy bundle ---------- */
  function onPrivy() {
    P = window.TesseraPrivy || P;
    if (P && st().ready) { try { if (st().authenticated) localStorage.setItem(REMEMBER, "1"); else localStorage.removeItem(REMEMBER); } catch (e) {} }
    if (wantOpen && P && st().ready && !st().authenticated) { wantOpen = false; close(); P.login(); }
    announce();
  }
  // The sign-in bundle is large. It is fetched straight away only where it is needed: on the trading pages, and for
  // someone who was signed in on their last visit. Everyone else gets it when they press Sign.
  var REMEMBER = "tessera-signed-v1", asked = false;
  function wasSignedIn() { try { return localStorage.getItem(REMEMBER) === "1"; } catch (e) { return false; } }
  function loadPrivy() {
    if (window.TesseraPrivy) return onPrivy();
    if (asked) return;
    asked = true;
    var s = document.createElement("script");
    s.type = "module"; s.src = "/privy/privy.js";
    s.onload = onPrivy;
    s.onerror = function () { failed = true; announce(); };
    document.head.appendChild(s);
  }

  /* ---------- failure reports ---------- */
  // Tells the site when something failed on this device, so problems on other people's phones can be found and fixed.
  // A report holds what failed and on which page. It never holds an address, a key, an amount or who you are.
  var sent = 0, lastMsg = "";
  function report(kind, msg, where) {
    msg = String((msg && msg.message) || msg || "").slice(0, 300);
    if (!msg || msg === lastMsg || sent >= 6) return;
    if (/User rejected|user denied|cancelled|canceled|^Script error\.?$|ResizeObserver/i.test(msg)) return; // not faults
    lastMsg = msg; sent++;
    var body = JSON.stringify({ kind: kind, msg: msg, where: where || "", page: location.pathname });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon("/api/log", new Blob([body], { type: "application/json" }))) return;
      fetch("/api/log", { method: "POST", headers: { "content-type": "application/json" }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  window.TesseraReport = report;
  window.addEventListener("error", function (e) {
    if (!e || !e.message) return;
    report("script", e.message, (e.filename || "").split("/").pop() + ":" + (e.lineno || 0));
  });
  window.addEventListener("unhandledrejection", function (e) { report("script", e && e.reason, "promise"); });

  /* ---------- start ---------- */
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-sign]");
    if (b) { e.preventDefault(); sign(); }
  });
  document.addEventListener("tessera-privy", onPrivy);
  // the sign-in state used to live in this browser's storage; it is Privy's now
  try { localStorage.removeItem("tessera-user-v1"); sessionStorage.removeItem("tessera-user-v1"); } catch (e) {}
  // other scripts on the page (live trading on Desk and Markets) read the signed-in wallet through this
  window.TesseraAuth = {
    user: user,
    open: sign,
    // resolves to the access token the agent endpoint needs, or null when not signed in
    token: function () {
      if (P && st().ready) return P.token ? P.token() : Promise.resolve(null);
      if (failed || (!wasSignedIn() && asked === false)) return Promise.resolve(null); // never signed in here: nothing to wait for
      // signed in on an earlier visit, but sign-in has not finished loading yet: wait for it instead of saying "sign in"
      loadPrivy();
      return new Promise(function (done) {
        var t0 = Date.now(), poll = setInterval(function () {
          if (P && st().ready) { clearInterval(poll); done(P.token ? P.token() : null); }
          else if (failed || Date.now() - t0 > 12000) { clearInterval(poll); done(null); }
        }, 150);
      });
    },
    provider: function () { return st().address ? st().provider : null; }
  };
  paint();
  // Fetched once the page itself has finished loading and the browser is idle, so it never competes with the page.
  // Pressing Sign before that fetches it at once.
  function whenIdle(fn) {
    var go = function () { if (window.requestIdleCallback) requestIdleCallback(fn, { timeout: 2500 }); else setTimeout(fn, 600); };
    if (document.readyState === "complete") go(); else window.addEventListener("load", go);
  }
  if (/^\/(app|markets|agent)(\.html)?\/?$/.test(location.pathname) || wasSignedIn()) whenIdle(loadPrivy);
  else whenIdle(function () { // warm the browser's cache without running anything, so the first press of Sign is quick
    var l = document.createElement("link"); l.rel = "modulepreload"; l.href = "/privy/privy.js"; document.head.appendChild(l);
  });
})();
