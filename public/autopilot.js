/* Tessera Desk — autopilot on the Desk page.
   On each check the page sends the account and your limits to the agent (/api/desk, mode "autopilot"),
   gets back one decision (open, close or hold) and checks it against your limits again here.
   Paper mode: the decision is applied to the paper account in this browser. No funds move.
   Live mode: the decision is only SHOWN as a proposal. A real order is sent to Hyperliquid (hl.js)
   only after you press Approve. It runs only while this page is open and visible. */
(function () {
  "use strict";

  var Paper = window.TesseraPaper;
  var g = function (id) { return document.getElementById(id); };
  var HL = "https://api.hyperliquid.xyz/info";
  var MARKETS = [
    { coin: "HYPE", sym: "HYPE" }, { coin: "BTC", sym: "BTC" }, { coin: "ETH", sym: "ETH" }, { coin: "SOL", sym: "SOL" }
  ];
  var KEY = "tessera-autopilot-v1";

  var marks = {}, acct = Paper.load();
  var running = false, busy = false, timer = 0;
  var state = loadState();

  // live mode: the real Hyperliquid account of the signed-in wallet
  var HLX = window.TesseraHL;
  var mode = "paper";
  var live = { user: null, agent: null, acct: null, meta: null, error: "", walletUsdc: null, gas: null, fills: null, fillsAt: 0 };
  var moving = false; // a deposit or withdrawal is in progress
  var proposal = null, propTimer = 0, working = false;
  var isLive = function () { return mode === "live"; };
  var ready = function () { return isLive() && live.user && live.agent && live.acct && live.meta; };

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && typeof s === "object") return { limits: s.limits || null, log: Array.isArray(s.log) ? s.log.slice(0, 60) : [], day: s.day || null, dayLive: s.dayLive || null };
    } catch (e) {}
    return { limits: null, log: [], day: null, dayLive: null };
  }
  function saveState() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

  /* ---------- helpers ---------- */
  // any market the exchange currently quotes; the majors keep their fuller entries
  function market(c) {
    for (var i = 0; i < MARKETS.length; i++) if (MARKETS[i].coin === c) return MARKETS[i];
    return typeof c === "string" && marks[c] > 0 ? { coin: c, sym: c, name: c } : null;
  }
  /* ---------- markets to watch ---------- */
  var MAX_WATCHED = 6, universe = []; // every market, most traded first, once prices have loaded
  function pickedBoxes() { return Array.prototype.slice.call(g("apMkList").querySelectorAll("input")); }
  function addPick(coin, checked) {
    if (!/^[A-Za-z0-9]{1,16}$/.test(coin) || pickedBoxes().some(function (b) { return b.value === coin; })) return;
    var label = document.createElement("label"), box = document.createElement("input");
    box.type = "checkbox"; box.value = coin; box.checked = !!checked;
    label.appendChild(box); label.appendChild(document.createTextNode(" " + coin));
    g("apMkList").appendChild(label);
  }
  function fillAdd() {
    var sel = g("apAdd"), have = {};
    pickedBoxes().forEach(function (b) { have[b.value] = 1; });
    while (sel.options.length > 1) sel.remove(1);
    universe.forEach(function (c) { if (have[c]) return; var o = document.createElement("option"); o.value = c; o.textContent = c; sel.appendChild(o); });
  }
  function mark(c) { return marks[c] || null; }
  // a trade size: plain digits with thousands separators, never an exponent
  function qty(v) { v = +v; if (!isFinite(v)) return "—"; return v >= 1000 ? Math.round(v).toLocaleString("en-US") : String(+v.toPrecision(4)); }
  function fin(v) { return v != null && isFinite(v); }
  function px(v) {
    if (!fin(v) || !v) return "—";
    return "$" + (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(v >= 100 ? 2 : 3) : v.toPrecision(4));
  }
  function money(v) { return (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function signed(v) { return (v >= 0 ? "+" : "−") + "$" + Math.abs(v).toFixed(2); }
  function pct(v) { return fin(v) ? (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%" : "—"; }
  function num(v) { var n = parseFloat(String(v || "").replace(/,/g, "")); return isFinite(n) ? n : null; }
  function clampNum(v, lo, hi, d) { var n = num(v); return n == null ? d : Math.min(hi, Math.max(lo, n)); }

  var toastTimer = 0;
  function toast(text) {
    var el = g("dkToast"); el.textContent = text; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove("show"); }, 4200);
  }

  /* ---------- limits ---------- */
  function readLimits() {
    var mk = pickedBoxes().filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    return {
      maxMargin: clampNum(g("apMargin").value, 1, 5000, 100),
      maxLev: Math.round(clampNum(g("apLev").value, 1, 25, 3)),
      maxPos: Math.round(clampNum(g("apPos").value, 1, 4, 2)),
      stopPct: clampNum(g("apStop").value, 0.5, 90, 5),
      every: Math.round(clampNum(g("apEvery").value, 1, 10, 2)),
      movePct: [0, 0.3, 0.5, 1, 2].indexOf(+g("apMove").value) > -1 ? +g("apMove").value : 0.5,
      markets: mk
    };
  }
  function writeLimits(L) {
    if (!L) return;
    g("apMargin").value = L.maxMargin; g("apLev").value = L.maxLev; g("apPos").value = L.maxPos;
    g("apStop").value = L.stopPct; g("apEvery").value = L.every;
    g("apMove").value = String(L.movePct == null ? 0.5 : L.movePct);
    (L.markets || []).forEach(function (c) { addPick(c, true); }); // markets added on an earlier visit
    pickedBoxes().forEach(function (c) { c.checked = (L.markets || []).indexOf(c.value) > -1; });
    fillAdd();
  }
  function lockLimits(on) {
    Array.prototype.forEach.call(g("apForm").querySelectorAll("input, select"), function (el) { el.disabled = on; });
  }

  /* ---------- log ---------- */
  var LABEL = { open: "Open", close: "Close", hold: "Hold", stop: "Stop", err: "Skip", info: "Info", prop: "Idea" };
  function log(kind, text) {
    state.log.unshift({ t: Date.now(), kind: kind, text: String(text).slice(0, 400) });
    state.log = state.log.slice(0, 60);
    saveState(); renderLog();
  }
  function renderLog() {
    var ol = g("apLog"); ol.textContent = "";
    if (!state.log.length) {
      var li = document.createElement("li"); li.className = "ap-empty";
      li.textContent = "No decisions yet. Set your limits and start the autopilot.";
      ol.appendChild(li); return;
    }
    state.log.forEach(function (e) {
      var li = document.createElement("li"); li.className = "ap-" + e.kind;
      var t = document.createElement("time"); t.textContent = new Date(e.t).toTimeString().slice(0, 5);
      var b = document.createElement("b"); b.textContent = LABEL[e.kind] || "Info";
      var s = document.createElement("span"); s.textContent = e.text;
      li.appendChild(t); li.appendChild(b); li.appendChild(s); ol.appendChild(li);
    });
  }

  /* ---------- account view ---------- */
  function today() { return new Date().toDateString(); }
  function dayChange() {
    if (isLive()) {
      if (!live.acct) return 0;
      var le = live.acct.equity, key = live.user + "|" + today();
      if (!state.dayLive || state.dayLive.key !== key) { state.dayLive = { key: key, equity: le }; saveState(); }
      return state.dayLive.equity ? (le / state.dayLive.equity - 1) * 100 : 0;
    }
    var eq = Paper.equity(acct, mark);
    if (!state.day || state.day.date !== today()) { state.day = { date: today(), equity: eq }; saveState(); }
    return state.day.equity ? (eq / state.day.equity - 1) * 100 : 0;
  }
  function fillsTable() {
    var box = g("apFillsBox"), body = g("apFills"), f = live.fills;
    box.hidden = !(isLive() && live.user);
    if (box.hidden) return;
    body.textContent = "";
    var cell = function (tr, text, cls) { var td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); };
    if (!f || !f.length) {
      var e = document.createElement("tr"); e.className = "dk-empty"; cell(e, f ? "No trades on this account yet." : "Loading your trades…"); e.firstChild.colSpan = 7; body.appendChild(e);
      return;
    }
    f.forEach(function (x) {
      var d = new Date(x.time), tr = document.createElement("tr");
      cell(tr, d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      cell(tr, x.coin); cell(tr, x.what); cell(tr, String(x.size)); cell(tr, px(x.px));
      cell(tr, x.pnl ? (x.pnl >= 0 ? "+" : "−") + "$" + Math.abs(x.pnl).toFixed(2) : "—", x.pnl ? (x.pnl >= 0 ? "dk-up" : "dk-down") : "");
      cell(tr, "$" + x.fee.toFixed(x.fee < 1 ? 3 : 2));
      body.appendChild(tr);
    });
  }
  function render() {
    fillsTable();
    if (isLive()) return renderLive();
    var eq = Paper.equity(acct, mark);
    g("apBal").textContent = money(acct.bal);
    g("apEq").textContent = money(eq);
    g("apDay").textContent = pct(dayChange());
    g("apOpen").textContent = String(acct.pos.length);
    var body = g("apPosRows");
    if (!acct.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7">No open positions.</td></tr>';
      return;
    }
    body.textContent = "";
    acct.pos.forEach(function (p) {
      var v = Paper.pnl(p, mark(p.coin)), tr = document.createElement("tr");
      var cell = function (text, cls) { var td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; };
      var first = cell("");
      var sd = document.createElement("span"); sd.className = "dk-sd " + (p.side === "short" ? "short" : "long"); sd.textContent = p.side === "short" ? "short" : "long";
      var sm = document.createElement("small"); sm.textContent = " " + p.lev + "×" + (p.by === "autopilot" ? " · autopilot" : "");
      first.appendChild(sd); first.appendChild(document.createTextNode(String(p.sym))); first.appendChild(sm);
      cell(qty(p.size)); cell(px(p.entry)); cell(px(mark(p.coin))); cell(p.sl ? px(p.sl) : "—");
      cell(signed(v) + " (" + pct(v / p.margin * 100) + ")", v >= 0 ? "dk-up" : "dk-down");
      var act = cell(""), btn = document.createElement("button");
      btn.type = "button"; btn.textContent = "Close"; btn.dataset.close = p.id; act.appendChild(btn);
      body.appendChild(tr);
    });
  }

  function renderLive() {
    var a = live.acct, body = g("apPosRows");
    g("apBal").textContent = a ? money(a.free) : "—";
    g("apEq").textContent = a ? money(a.equity) : "—";
    g("apDay").textContent = a ? pct(dayChange()) : "—";
    g("apOpen").textContent = a ? String(a.pos.length) : "—";
    if (!a || !a.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7"></td></tr>';
      body.querySelector("td").textContent = !live.user ? "Sign in to see your Hyperliquid positions." : !a ? (live.error || "Loading your account…") : "No open positions.";
      return;
    }
    body.textContent = "";
    a.pos.forEach(function (p) {
      var tr = document.createElement("tr");
      var cell = function (text, cls) { var td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; };
      var first = cell("");
      var sd = document.createElement("span"); sd.className = "dk-sd " + p.side; sd.textContent = p.side;
      var sm = document.createElement("small"); sm.textContent = " " + p.lev + "×";
      first.appendChild(sd); first.appendChild(document.createTextNode(p.coin)); first.appendChild(sm);
      cell(String(p.size)); cell(px(p.entry)); cell(px(mark(p.coin))); cell(p.sl ? px(p.sl) : "—");
      cell(signed(p.pnl) + (p.margin ? " (" + pct(p.pnl / p.margin * 100) + ")" : ""), p.pnl >= 0 ? "dk-up" : "dk-down");
      var act = cell(""), btn = document.createElement("button");
      btn.type = "button"; btn.textContent = "Close"; btn.dataset.closeLive = p.coin; btn.disabled = !live.agent; act.appendChild(btn);
      body.appendChild(tr);
    });
  }

  /* ---------- prices and triggers (no AI involved) ---------- */
  function prices() {
    return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (res) {
        var vol = {};
        res[0].universe.forEach(function (u, i) {
          var m = +res[1][i].markPx;
          if (u.isDelisted || !(m > 0)) return;
          marks[u.name] = m; vol[u.name] = +res[1][i].dayNtlVlm || 0;
        });
        var first = !universe.length;
        universe = Object.keys(vol).filter(function (c) { return /^[A-Za-z0-9]{1,16}$/.test(c); }).sort(function (a, b) { return vol[b] - vol[a]; });
        if (first) fillAdd();
        return true;
      })
      .catch(function () { return false; });
  }
  function closeById(id, why, by) {
    var hit = acct.pos.filter(function (p) { return p.id === id; })[0];
    if (!hit) return null;
    var r = Paper.close(acct, id, mark(hit.coin));
    Paper.save(acct);
    log("close", (by || "Closed") + " " + r.p.side + " " + r.p.sym + (why ? " (" + why + ")" : "") + ": " + signed(r.pnl) + ".");
    return r;
  }
  function runTriggers() {
    Paper.triggers(acct, mark).forEach(function (t) { closeById(t.id, t.why, "Closed"); });
  }
  function pulse() {
    if (document.hidden || busy || working) return;
    if (isLive()) { if (moving) return; prices().then(refreshLive).then(function () { renderSetup(); render(); nudge(); }); return; }
    prices().then(function (ok) { if (!ok) return; acct = Paper.load(); runTriggers(); render(); nudge(); });
  }

  /* ---------- one autopilot check ---------- */
  function apply(d, L) {
    if (!d || d.action === "hold" || !d.action) return log("hold", (d && d.reason) || "Held.");
    if (d.action === "close") {
      if (!closeById(Number(d.position_id), null, "Agent closed")) return log("err", "The agent chose a position that is no longer open.");
      return log("info", "Why: " + d.reason);
    }
    if (d.action !== "open") return log("err", "The agent returned something this page does not understand, so nothing was done.");
    var m = market(d.coin), side = d.side === "short" ? "short" : d.side === "long" ? "long" : null;
    if (!m || !side || L.markets.indexOf(d.coin) < 0) return log("err", "Blocked: market or side outside your limits.");
    if (acct.pos.length >= L.maxPos) return log("err", "Blocked: already at your maximum of " + L.maxPos + " open positions.");
    if (acct.pos.some(function (p) { return p.coin === d.coin; })) return log("err", "Blocked: there is already a position in " + m.sym + ".");
    var margin = Math.min(L.maxMargin, Number(d.margin) || 0), lev = Math.min(L.maxLev, Math.max(1, Math.round(Number(d.leverage) || 1)));
    var sl = Number(d.stop_loss) || 0, tp = Number(d.take_profit) || 0;
    if (!(sl > 0)) return log("err", "Blocked: the agent gave no stop loss.");
    var p = Paper.open(acct, m, side, Paper.calc(mark(d.coin), margin, lev, side), tp, sl, "autopilot");
    if (typeof p === "string") return log("err", "Blocked: " + p);
    Paper.save(acct);
    log("open", "Agent opened " + side + " " + m.sym + " " + lev + "× with " + money(margin) + " margin at " + px(p.entry) + ". Stop " + px(sl) + (tp ? ", target " + px(tp) : "") + ".");
    log("info", "Why: " + d.reason);
  }

  // Between timed checks the agent also looks again as soon as a watched market has moved by the chosen percentage
  // since its last look. Prices are already refreshed every few seconds, so this costs nothing while markets are quiet.
  var seen = {}, lastCheck = 0;
  function remember(L) { seen = {}; (L.markets || []).forEach(function (c) { if (mark(c) > 0) seen[c] = mark(c); }); lastCheck = Date.now(); }
  function nudge() {
    var L = state.limits;
    if (!running || busy || working || proposal || document.hidden || !L || !(L.movePct > 0)) return;
    if (Date.now() - lastCheck < 30000) return; // never more than two looks a minute
    var hit = null;
    (L.markets || []).forEach(function (c) {
      var now = mark(c);
      if (!(now > 0)) return;
      if (!(seen[c] > 0)) { seen[c] = now; return; }
      var move = (now / seen[c] - 1) * 100;
      if (Math.abs(move) >= L.movePct && (!hit || Math.abs(move) > Math.abs(hit.move))) hit = { coin: c, move: move };
    });
    if (!hit) return;
    log("info", hit.coin + " moved " + (hit.move >= 0 ? "+" : "−") + Math.abs(hit.move).toFixed(2) + "% since the last check, so the agent is looking again now.");
    clearInterval(timer); timer = setInterval(check, L.every * 60000); // the timed checks restart from here
    check();
  }
  function check() {
    if (!running || busy) return;
    if (document.hidden) return; // paused while the page is not visible
    busy = true;
    var L = state.limits;
    remember(L);
    if (isLive()) { checkLive(L).then(function () { busy = false; render(); }); return; }
    prices().then(function (ok) {
      if (!ok) { log("err", "Live prices could not be loaded, so this check was skipped."); return; }
      acct = Paper.load();
      runTriggers();
      var change = dayChange();
      if (change <= -L.stopPct) { stop("Stopped: equity is down " + Math.abs(change).toFixed(2) + "% today, past your " + L.stopPct + "% limit."); return; }
      return agent({ mode: "autopilot", limits: L, account: { bal: acct.bal, pos: acct.pos } }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, ok: r.ok, data: data }; });
      }).then(function (res) {
        if (!running) return;
        if (res.status === 503) { stop("Stopped: " + ((res.data && res.data.reply) || "the AI agent is not switched on for this site yet.")); return; }
        if (res.status === 401) { stop("Stopped: sign in to use the autopilot."); if (window.TesseraAuth && !window.TesseraAuth.user()) window.TesseraAuth.open(); return; }
        if (!res.ok) { log("err", (res.data && res.data.reply) || "The agent could not be reached, so this check was skipped."); return; }
        acct = Paper.load();
        apply(res.data.decision, L);
      }).catch(function () {
        log("err", "The agent could not be reached, so this check was skipped.");
      });
    }).then(function () { busy = false; render(); });
  }

  // One call to the agent. It is for signed-in visitors, so the request carries the sign-in token.
  function agent(body) {
    var A = window.TesseraAuth;
    return (A && A.token ? A.token() : Promise.resolve(null)).then(function (token) {
      if (!token) return { status: 401, ok: false, json: function () { return Promise.resolve({}); } };
      return fetch("/api/desk", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(body) });
    });
  }

  /* ---------- live mode: account ---------- */
  function tell(kind, e) { if (e && e.code === 4001) return; if (window.TesseraReport) window.TesseraReport(kind, e); }
  function eth() { return (window.TesseraAuth && window.TesseraAuth.provider && window.TesseraAuth.provider()) || null; }
  function wallet() { var u = window.TesseraAuth && window.TesseraAuth.user(); return u && u.type === "wallet" ? u.address.toLowerCase() : null; }
  function lvMsg(text) { g("lvMsg").textContent = text || ""; }
  function friendly(e) {
    var m = String((e && e.message) || e || "");
    if (e && e.code === 4001) return "You cancelled in the wallet. Nothing was changed.";
    var gas = /^gas:([\d.]+):([\d.]+)$/.exec(m);
    if (gas) return "Your wallet needs a little ETH on Arbitrum to pay the network fee: about " + gas[1] + " ETH, and it has " + gas[2] + ". Send ETH on the Arbitrum network to your wallet address above, then try again. Your USDC has not moved.";
    if (/insufficient funds/i.test(m)) return "Not enough ETH on Arbitrum to pay the network fee. Send a little ETH on the Arbitrum network to your wallet address above.";
    if (/must deposit/i.test(m)) {
      // Hyperliquid names the address it read from the signature. If that is not this wallet, the signature did not match.
      var seen = (m.match(/0x[0-9a-fA-F]{40}/) || [])[0];
      if (seen && live.user && seen.toLowerCase() !== live.user)
        return "Hyperliquid could not match the signature to your wallet (it read " + seen.slice(0, 8) + "…, your wallet is " + live.user.slice(0, 8) + "…). Try another wallet app, or tell the site owner.";
      return "Hyperliquid has no funded account for this wallet (" + (live.user || "").slice(0, 6) + "…" + (live.user || "").slice(-4) + "). Use Deposit below, then try again.";
    }
    if (/does not exist/i.test(m)) return "Hyperliquid no longer accepts this tab's trading key. Turn live trading on again.";
    if (/minimum value/i.test(m)) return "Hyperliquid refused: an order must be worth at least $10.";
    if (/insufficient margin|not enough margin/i.test(m)) return "Hyperliquid refused: not enough free margin for this order.";
    return m.slice(0, 200) || "Something went wrong.";
  }
  function refreshLive() {
    if (!isLive() || !live.user) return Promise.resolve();
    var user = live.user;
    var wu = eth() ? HLX.walletUsdc(eth(), user).catch(function () { return null; }) : Promise.resolve(null);
    var gi = eth() ? HLX.gasInfo(eth(), user) : Promise.resolve(null);
    return Promise.all([HLX.account(user), HLX.openOrders(user).catch(function () { return []; }), HLX.meta(), wu, gi]).then(function (r) {
      if (live.user !== user) return;
      live.walletUsdc = r[3]; live.gas = r[4];
      r[0].pos.forEach(function (p) {
        (r[1] || []).forEach(function (o) { if (o.coin === p.coin && o.isTrigger && o.reduceOnly && /stop/i.test(o.orderType || "")) p.sl = +o.triggerPx; });
      });
      live.acct = r[0]; live.meta = r[2]; live.error = "";
      if (Date.now() - live.fillsAt < 15000) return; // the trade history changes rarely
      live.fillsAt = Date.now();
      return HLX.fills(user, 15).then(function (f) { if (live.user === user) live.fills = f; }).catch(function () {});
    }).catch(function () { live.error = "Your Hyperliquid account could not be loaded. Check your connection."; });
  }
  function syncUser() {
    var w = wallet();
    if (w === live.user) return;
    if (running && isLive()) stop("Stopped: the wallet changed.");
    live.user = w; live.acct = null; live.walletUsdc = null; live.gas = null; live.fills = null; live.fillsAt = 0; live.agent = w ? HLX.loadAgent(w) : null;
    if (!isLive()) return;
    renderSetup(); render();
    refreshLive().then(function () { renderSetup(); render(); });
  }
  // The way from signing in to a first live trade, with what is already done. It only reads the account.
  function steps() {
    var a = live.acct, gas = live.gas, onHl = !!a && (a.equity > 0 || a.free > 0 || a.pos.length > 0), inWallet = live.walletUsdc > 0;
    var list = [
      ["Sign in", !!live.user, "Press Sign and use email, Google or your own wallet"],
      ["Have a little ETH on Arbitrum for network fees", !live.user ? null : onHl ? true : gas ? gas.enough : null, "Send ETH on the Arbitrum network to your wallet address below. A dollar's worth is plenty"],
      ["Have USDC on Arbitrum in your wallet", !live.user ? null : onHl || inWallet ? true : live.walletUsdc === 0 ? false : null, "Send USDC on the Arbitrum network to your wallet address below"],
      ["Deposit USDC to Hyperliquid", !live.user || !a ? null : onHl, "Enter an amount (5 USDC or more) in Funds below and press Deposit"],
      ["Turn on live trading", !!live.agent, "Press Turn on live trading and approve it in your wallet"]
    ];
    var ol = g("lvSteps"), next = true;
    ol.textContent = "";
    list.forEach(function (s) {
      var li = document.createElement("li"), b = document.createElement("b"), done = s[1] === true;
      li.className = done ? "is-done" : "";
      var isNext = !done && next; // the first step that is not done yet
      b.textContent = done ? "Done" : isNext ? "Next" : "To do";
      li.appendChild(b); li.appendChild(document.createTextNode(s[0]));
      if (isNext) { var hint = document.createElement("small"); hint.textContent = s[2]; li.appendChild(hint); next = false; }
      ol.appendChild(li);
    });
  }
  function renderSetup() {
    steps();
    var main = g("lvMain"), tag = g("lvTag"), text = g("lvText");
    g("lvOff").hidden = !live.agent;
    main.hidden = !!live.agent;
    if (!live.user) { tag.textContent = "Off"; main.textContent = "Sign in"; text.textContent = (window.TesseraAuth && window.TesseraAuth.user()) ? "You are signed in, but your wallet is not ready in this browser yet. Wait a few seconds, or sign out and sign in again." : "Sign in with email, Google or your own wallet. Live trading uses the Hyperliquid account of the wallet you sign in with."; }
    else if (!live.agent) { tag.textContent = "Signed in"; main.textContent = "Turn on live trading"; text.textContent = "Wallet " + live.user.slice(0, 6) + "…" + live.user.slice(-4) + " is ready. Turn on live trading to let this tab send the orders you approve."; }
    else { tag.textContent = HLX.TESTNET ? "On · testnet" : "On · real funds"; text.textContent = "Live trading is on for " + live.user.slice(0, 6) + "…" + live.user.slice(-4) + ". Start the autopilot to get proposals."; }
    tag.className = "dk-tag" + (live.agent ? " ap-on" : "");
    g("lvFunds").hidden = !live.user;
    g("lvAddr").textContent = live.user || "";
    g("lvWalletUsdc").textContent = live.walletUsdc == null ? "switch to Arbitrum to see" : money(live.walletUsdc);
    g("lvHlUsdc").textContent = live.acct ? money(live.acct.free) + " free" : "—";
    g("lvWalletEth").textContent = !live.gas ? "—" : live.gas.haveEth.toFixed(5) + " ETH" + (live.gas.enough ? "" : " · not enough");
    var me = window.TesseraAuth && window.TesseraAuth.user();
    g("lvSendBox").hidden = !(live.user && me && me.embedded);
  }

  /* ---------- live mode: deposit and withdraw ---------- */
  function fundMsg(t) { g("lvFundMsg").textContent = t || ""; }
  // Real money: the first tap shows exactly what will happen, the second tap within a few seconds does it.
  function armed(btn, label, summary) {
    if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; return true; }
    btn.dataset.armed = "1"; btn.textContent = "Confirm"; fundMsg(summary);
    setTimeout(function () { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = label; fundMsg(""); } }, 6000);
    return false;
  }
  function settle(before, want, tries) { // wait until Hyperliquid shows the changed balance
    return refreshLive().then(function () {
      var now = live.acct ? live.acct.free : before;
      renderSetup(); render();
      if (want(now) || tries <= 0) return want(now);
      return new Promise(function (ok) { setTimeout(ok, 5000); }).then(function () { return settle(before, want, tries - 1); });
    });
  }
  function fundsBusy(on) { moving = on; ["lvDeposit", "lvWithdraw", "lvAmt", "lvSend", "lvSendTo", "lvSendAmt"].forEach(function (id) { g(id).disabled = on; }); }
  function sendMsg(t) { g("lvSendMsg").textContent = t || ""; }
  var sendArmed = "";
  function doSend() {
    if (moving || working || !live.user || !eth()) return;
    var to = g("lvSendTo").value.trim(), text = g("lvSendAmt").value.trim(), n = parseFloat(text.replace(",", ".")), btn = g("lvSend");
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) { sendMsg("Enter the address to send to. It starts with 0x and has 42 characters."); return; }
    if (!(n > 0)) { sendMsg("Enter an amount."); return; }
    var key = to + "|" + text;
    if (sendArmed !== key) { // real money: the first tap shows exactly what will happen, the second tap does it
      sendArmed = key; btn.dataset.armed = "1"; btn.textContent = "Confirm";
      sendMsg("Send " + text + " USDC on Arbitrum to " + to + "? This cannot be undone. Press Confirm within 8 seconds, then approve it in your wallet.");
      setTimeout(function () { if (sendArmed === key) { sendArmed = ""; delete btn.dataset.armed; btn.textContent = "Send"; sendMsg(""); } }, 8000);
      return;
    }
    sendArmed = ""; delete btn.dataset.armed; btn.textContent = "Send";
    fundsBusy(true);
    HLX.sendUsdc(eth(), live.user, to, text, sendMsg).then(function (res) {
      log("info", "Sent " + money(res.amount) + " USDC to " + res.to.slice(0, 6) + "…" + res.to.slice(-4) + " (transaction " + res.hash.slice(0, 10) + "…).");
      sendMsg("Sent " + money(res.amount) + " USDC. Arbitrum confirmed the transfer.");
      g("lvSendAmt").value = "";
    }).catch(function (e) { tell("send", e); sendMsg("Not sent: " + friendly(e)); }).then(function () { fundsBusy(false); return refreshLive(); }).then(function () { renderSetup(); render(); });
  }
  function doDeposit() {
    if (moving || working || !live.user || !eth()) return;
    var text = g("lvAmt").value.trim(), n = parseFloat(text.replace(",", "."));
    if (!(n >= HLX.MIN_DEPOSIT)) { fundMsg("Enter at least " + HLX.MIN_DEPOSIT + " USDC. Hyperliquid does not credit smaller deposits and they are lost."); return; }
    if (!armed(g("lvDeposit"), "Deposit", "Send " + text + " USDC from your wallet on Arbitrum to Hyperliquid's bridge (" + HLX.BRIDGE.slice(0, 8) + "…)? Press Confirm, then approve it in your wallet.")) return;
    var before = live.acct ? live.acct.free : 0;
    fundsBusy(true);
    HLX.deposit(eth(), live.user, text, fundMsg).then(function (res) {
      log("info", "Deposit sent: " + money(res.amount) + " USDC to Hyperliquid (transaction " + res.hash.slice(0, 10) + "…).");
      fundMsg("Confirmed on Arbitrum. Waiting for Hyperliquid to credit it…");
      return settle(before, function (v) { return v > before + res.amount * 0.5; }, 24).then(function (ok) {
        fundMsg(ok ? "Deposit credited. You can turn on live trading now." : "Arbitrum confirmed the transfer, but Hyperliquid has not shown it after two minutes. Check your Hyperliquid account before sending more.");
        log(ok ? "info" : "err", ok ? "Hyperliquid credited the deposit." : "Deposit not visible on Hyperliquid yet. Check before sending more.");
        if (ok) g("lvAmt").value = "";
      });
    }).catch(function (e) { tell("deposit", e); fundMsg("Deposit not sent: " + friendly(e)); }).then(function () { fundsBusy(false); return refreshLive(); }).then(function () { renderSetup(); render(); });
  }
  function doWithdraw() {
    if (moving || working || !live.user || !eth()) return;
    var text = g("lvAmt").value.trim(), n = parseFloat(text.replace(",", ".")), free = live.acct ? live.acct.free : 0;
    if (!(n >= 2)) { fundMsg("Enter at least 2 USDC."); return; }
    if (n > free) { fundMsg("You can withdraw up to " + money(free) + " right now. Margin in open positions cannot be withdrawn."); return; }
    if (!armed(g("lvWithdraw"), "Withdraw", "Withdraw " + text + " USDC from Hyperliquid to your own wallet " + live.user.slice(0, 6) + "…" + live.user.slice(-4) + " on Arbitrum? Hyperliquid takes its fee out of this amount. Press Confirm, then sign in your wallet.")) return;
    fundsBusy(true); fundMsg("Sign the withdrawal in your wallet…");
    HLX.withdraw(eth(), live.user, text).then(function (res) {
      log("info", "Withdrawal requested: " + money(res.amount) + " USDC to your wallet on Arbitrum.");
      fundMsg("Hyperliquid accepted the withdrawal. The USDC should reach your wallet on Arbitrum in a few minutes.");
      g("lvAmt").value = "";
      return settle(free, function (v) { return v < free; }, 4);
    }).catch(function (e) { tell("withdraw", e); fundMsg("Withdrawal not sent: " + friendly(e)); }).then(function () { fundsBusy(false); return refreshLive(); }).then(function () { renderSetup(); render(); });
  }
  function liveMain() {
    if (!live.user) { if (window.TesseraAuth) window.TesseraAuth.open(); return; }
    if (!eth()) { lvMsg("Your wallet is not ready. Sign out and sign in again."); return; }
    var b = g("lvMain"); b.disabled = true; lvMsg("Approve the trading key in your wallet…");
    HLX.approveAgent(eth(), live.user).then(function (agent) {
      live.agent = agent; lvMsg("");
      log("info", "Live trading turned on for " + live.user.slice(0, 6) + "…" + live.user.slice(-4) + ".");
    }).catch(function (e) { tell("trading-key", e); lvMsg(friendly(e)); }).then(function () { b.disabled = false; renderSetup(); render(); });
  }
  function setMode(next) {
    if (next === mode) return;
    if (running) stop();
    clearProposal();
    mode = next;
    var on = isLive();
    g("apModePaper").setAttribute("aria-pressed", String(!on)); g("apModeLive").setAttribute("aria-pressed", String(on));
    g("lvSetup").hidden = !on; g("apReset").hidden = on;
    g("apNotePaper").hidden = on; g("apNoteLive").hidden = !on;
    g("apBalLabel").textContent = on ? "Free margin" : "Paper balance";
    g("apLead").textContent = on ? "The agent watches the markets you pick and proposes real trades on your Hyperliquid account. Nothing is sent until you approve" : "The agent watches the markets you pick and opens and closes paper trades inside the limits you set";
    g("apHint").textContent = on ? "Limits are checked in code before a proposal is shown and again before an approved order is sent. Stop the autopilot to change them." : "Limits are checked in code before any order is placed, whatever the agent decides. Stop the autopilot to change them.";
    if (on) { live.user = null; syncUser(); renderSetup(); }
    render(); pulse();
  }

  /* ---------- live mode: one check → one proposal ---------- */
  function checkLive(L) {
    if (proposal || working) return Promise.resolve(); // one proposal at a time
    return prices().then(refreshLive).then(function () {
      if (!ready()) { stop("Stopped: live trading is not ready. " + (live.error || "")); return; }
      var a = live.acct, change = dayChange();
      if (change <= -L.stopPct) { stop("Stopped: your account is down " + Math.abs(change).toFixed(2) + "% today, past your " + L.stopPct + "% limit."); return; }
      var pos = a.pos.filter(function (p) { return market(p.coin); }).map(function (p, i) {
        return { id: i + 1, coin: p.coin, side: p.side, size: p.size, entry: p.entry, margin: p.margin, lev: p.lev, liq: p.liq, sl: p.sl || null };
      });
      return agent({ mode: "autopilot", live: true, limits: L, account: { bal: a.free, pos: pos } }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, ok: r.ok, data: data }; });
      }).then(function (res) {
        if (!running || !isLive()) return;
        if (res.status === 503) { stop("Stopped: " + ((res.data && res.data.reply) || "the AI agent is not switched on for this site yet.")); return; }
        if (res.status === 401) { stop("Stopped: sign in to use the autopilot."); if (window.TesseraAuth && !window.TesseraAuth.user()) window.TesseraAuth.open(); return; }
        if (!res.ok) { log("err", (res.data && res.data.reply) || "The agent could not be reached, so this check was skipped."); return; }
        var d = res.data.decision || {};
        if (d.action === "close") { var hit = pos.filter(function (p) { return p.id === Number(d.position_id); })[0]; d.coin = hit && hit.coin; }
        propose(d, L);
      }).catch(function () { log("err", "The agent could not be reached, so this check was skipped."); });
    });
  }
  // Checks a decision against the limits and the real account. Returns a plan, or a string saying why not.
  function plan(d, L) {
    var a = live.acct, m = live.meta[d.coin], mid = mark(d.coin);
    if (!m || !(mid > 0)) return "there is no live price for that market.";
    if (d.action === "close") {
      var p = a.pos.filter(function (x) { return x.coin === d.coin; })[0];
      return p ? { action: "close", coin: d.coin, side: p.side, size: p.size, mid: mid, m: m } : "that position is no longer open.";
    }
    var side = d.side === "short" ? "short" : d.side === "long" ? "long" : null, dir = side === "long" ? 1 : -1;
    if (!market(d.coin) || !side || L.markets.indexOf(d.coin) < 0) return "the market or side is outside your limits.";
    if (a.pos.length >= L.maxPos) return "you are already at your maximum of " + L.maxPos + " open positions.";
    if (a.pos.some(function (x) { return x.coin === d.coin; })) return "there is already a position in " + d.coin + ".";
    var margin = Math.min(L.maxMargin, Number(d.margin) || 0), lev = Math.min(L.maxLev, m.maxLeverage || L.maxLev, Math.max(1, Math.round(Number(d.leverage) || 1)));
    var sl = Number(d.stop_loss) || 0, tp = Number(d.take_profit) || 0;
    if (!(margin > 0)) return "the agent gave no margin.";
    if (margin > a.free) return "there is not enough free margin (" + money(a.free) + ").";
    if (!(sl > 0) || (sl - mid) * dir >= 0) return "the stop loss is missing or on the wrong side of the price.";
    if (tp && (tp - mid) * dir <= 0) tp = 0;
    var size = HLX.floorSz(margin * lev / mid, m.szDecimals);
    if (!(size > 0) || size * mid < 10.2) return "the order would be below Hyperliquid's $10 minimum.";
    return { action: "open", coin: d.coin, side: side, lev: lev, margin: margin, size: size, mid: mid, m: m,
      sl: HLX.roundPx(sl, m.szDecimals), tp: tp ? HLX.roundPx(tp, m.szDecimals) : 0, loss: Math.abs(mid - sl) * size };
  }
  function propose(d, L) {
    if (!d || !d.action || d.action === "hold") return log("hold", (d && d.reason) || "Held.");
    if (d.action !== "open" && d.action !== "close") return log("err", "The agent returned something this page does not understand, so nothing was proposed.");
    var pl = plan(d, L);
    if (typeof pl === "string") return log("err", "Not proposed: " + pl);
    proposal = { d: d, L: L, until: Date.now() + 90000 };
    var rows = pl.action === "open"
      ? [["Action", "Open " + pl.side], ["Market", pl.coin + " perp"], ["Size", pl.size + " " + pl.coin + " ≈ " + money(pl.size * pl.mid)], ["Margin", money(pl.size * pl.mid / pl.lev) + " at " + pl.lev + "×"],
         ["Price now", px(pl.mid)], ["Stop loss", px(pl.sl)], ["Take profit", pl.tp ? px(pl.tp) : "none"], ["Loss if stopped", "about " + money(pl.loss)]]
      : [["Action", "Close " + pl.side], ["Market", pl.coin + " perp"], ["Size", pl.size + " " + pl.coin + " ≈ " + money(pl.size * pl.mid)], ["Price now", px(pl.mid)]];
    var dl = g("lvPropDl"); dl.textContent = "";
    rows.forEach(function (r) {
      var w = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = r[0]; dd.textContent = r[1]; w.appendChild(dt); w.appendChild(dd); dl.appendChild(w);
    });
    g("lvPropTitle").textContent = "The agent proposes a real order";
    g("lvPropWhy").textContent = "Why: " + (d.reason || "no reason given");
    g("lvPropMsg").textContent = ""; g("lvApprove").disabled = false; g("lvSkip").disabled = false;
    g("lvProp").hidden = false;
    log("prop", "Proposed: " + (pl.action === "open" ? "open " + pl.side + " " + pl.coin + " " + pl.lev + "×, about " + money(pl.size * pl.mid) : "close " + pl.side + " " + pl.coin) + ". Waiting for you.");
    clearInterval(propTimer); propTimer = setInterval(tickProposal, 1000); tickProposal();
    try { g("lvProp").scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) {}
  }
  function tickProposal() {
    if (!proposal || working) return;
    var left = Math.ceil((proposal.until - Date.now()) / 1000);
    if (left <= 0) { log("hold", "The proposal expired without an answer, so nothing was sent."); clearProposal(); return; }
    g("lvPropTime").textContent = "Expires in " + left + "s";
  }
  function clearProposal() {
    clearInterval(propTimer); proposal = null;
    if (g("lvProp")) g("lvProp").hidden = true;
  }

  /* ---------- live mode: sending what you approved ---------- */
  function approve() {
    if (!proposal || working || !ready()) return;
    var d = proposal.d, L = proposal.L, out = g("lvPropMsg");
    working = true; g("lvApprove").disabled = true; g("lvSkip").disabled = true; g("lvPropTime").textContent = "Sending";
    out.textContent = "Checking the price again…";
    prices().then(refreshLive).then(function () {
      var pl = plan(d, L); // prices and the account may have moved since the proposal was shown
      if (typeof pl === "string") throw new Error("Not sent: " + pl);
      if (pl.action === "close") return sendClose(pl, "approved by you");
      out.textContent = "Setting leverage…";
      return HLX.setLeverage(live.agent, pl.m.asset, pl.lev, pl.m.isolated).then(function () {
        out.textContent = "Sending the order…";
        return HLX.marketOrder(live.agent, pl.m, pl.side === "long", pl.size, pl.mid, 0.01, false);
      }).then(function (fill) {
        log("open", "Opened " + pl.side + " " + pl.coin + " " + pl.lev + "×: " + fill.size + " at " + px(fill.px) + " (real order).");
        out.textContent = "Placing the stop loss…";
        return HLX.protect(live.agent, pl.m, pl.side === "long", fill.size, pl.sl, pl.tp).then(function () {
          log("info", "Stop loss placed at " + px(pl.sl) + (pl.tp ? ", take profit at " + px(pl.tp) : "") + ". Why: " + (d.reason || ""));
        }, function (e) {
          // a position without a stop loss is not allowed: close it again straight away
          log("err", "The stop loss could not be placed (" + friendly(e) + "). Closing the position again.");
          return HLX.marketOrder(live.agent, pl.m, pl.side !== "long", fill.size, pl.mid, 0.03, true).then(function () {
            log("close", "Closed " + pl.coin + " again because it had no stop loss.");
          }, function (e2) {
            log("err", "IMPORTANT: " + pl.coin + " is open WITHOUT a stop loss and could not be closed (" + friendly(e2) + "). Close it by hand now.");
          });
        });
      });
    }).catch(function (e) {
      var msg = friendly(e);
      if (/does not exist/i.test(String(e && e.message))) { HLX.forgetAgent(); live.agent = null; if (running) stop("Stopped: " + msg); renderSetup(); }
      log("err", /^Not sent/.test(msg) ? msg : "Order failed: " + msg);
    }).then(function () {
      working = false; clearProposal();
      return refreshLive();
    }).then(render);
  }
  function sendClose(pl, why) {
    return HLX.marketOrder(live.agent, pl.m, pl.side !== "long", pl.size, pl.mid, 0.02, true).then(function (fill) {
      log("close", "Closed " + pl.side + " " + pl.coin + " (" + why + "): " + fill.size + " at " + px(fill.px) + " (real order).");
      return HLX.cancelTriggers(live.agent, live.user, pl.coin, pl.m).catch(function () {
        log("err", "The leftover stop orders for " + pl.coin + " could not be cancelled. Check your open orders on Hyperliquid.");
      });
    });
  }
  function closeLive(coin, why) {
    if (working || !ready()) return;
    working = true;
    prices().then(refreshLive).then(function () {
      var pl = plan({ action: "close", coin: coin }, state.limits || readLimits());
      if (typeof pl === "string") throw new Error(pl);
      return sendClose(pl, why);
    }).catch(function (e) { tell("close", e); log("err", "Close failed: " + friendly(e)); toast("Close failed: " + friendly(e)); })
      .then(function () { working = false; return refreshLive(); }).then(render);
  }

  /* ---------- start / stop ---------- */
  function setStatus(text, cls) {
    var el = g("apStatus"); el.textContent = text; el.className = "dk-tag" + (cls ? " " + cls : "");
    var b = g("apToggle"); b.textContent = running ? "Stop autopilot" : "Start autopilot"; b.setAttribute("aria-pressed", String(running));
  }
  function start() {
    var L = readLimits();
    if (!L.markets.length) return toast("Pick at least one market.");
    if (L.markets.length > MAX_WATCHED) return toast("Pick up to " + MAX_WATCHED + " markets. Untick some first.");
    if (!(window.TesseraAuth && window.TesseraAuth.user())) { toast("Sign in to start the autopilot."); if (window.TesseraAuth) window.TesseraAuth.open(); return; }
    if (isLive() && !ready()) return toast("Turn on live trading first.");
    state.limits = L; saveState(); writeLimits(L);
    running = true; lockLimits(true);
    setStatus("Running · every " + L.every + " min" + (L.movePct > 0 ? " · or on a " + L.movePct + "% move" : ""), "ap-on");
    log("info", (isLive() ? "Live autopilot started: it proposes, you approve. Max " : "Autopilot started. Max ") + money(L.maxMargin) + " margin, " + L.maxLev + "× leverage, " + L.maxPos + " positions, stop at −" + L.stopPct + "% for the day.");
    clearInterval(timer); timer = setInterval(check, L.every * 60000);
    check();
  }
  function stop(reason) {
    running = false; clearInterval(timer); lockLimits(false);
    clearProposal();
    setStatus(reason ? "Stopped" : "Off", reason ? "ap-stopped" : "");
    log("stop", reason || "Autopilot stopped by you. Open positions stay open.");
  }

  /* ---------- wiring ---------- */
  g("apToggle").addEventListener("click", function () { if (running) stop(); else start(); });
  g("apLev").addEventListener("input", function () { g("apLevO").textContent = g("apLev").value + "×"; });
  g("apForm").addEventListener("submit", function (e) { e.preventDefault(); });
  g("apPosRows").addEventListener("click", function (e) {
    var lb = e.target.closest("button[data-close-live]");
    if (lb) {
      // real money: the first tap arms the button, the second tap sends the order
      if (lb.dataset.armed) { closeLive(lb.dataset.closeLive, "by you"); return; }
      lb.dataset.armed = "1"; lb.textContent = "Confirm";
      setTimeout(function () { if (lb.isConnected) { delete lb.dataset.armed; lb.textContent = "Close"; } }, 4000);
      return;
    }
    var b = e.target.closest("button[data-close]"); if (!b) return;
    acct = Paper.load();
    if (closeById(+b.dataset.close, "by you", "Closed")) render();
  });
  g("apReset").addEventListener("click", function () {
    if (running) stop();
    acct = Paper.fresh(); Paper.save(acct);
    state.day = null; state.log = []; saveState();
    renderLog(); render();
    toast("Paper account reset to $10,000 USDC.");
  });
  window.addEventListener("storage", function (e) { if (e.key === Paper.KEY) { acct = Paper.load(); render(); } });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) pulse(); });

  g("apModePaper").addEventListener("click", function () { setMode("paper"); });
  g("apModeLive").addEventListener("click", function () { setMode("live"); });
  g("lvMain").addEventListener("click", liveMain);
  g("lvOff").addEventListener("click", function () { if (running) stop(); HLX.forgetAgent(); live.agent = null; lvMsg("Live trading is off in this tab. Orders already on Hyperliquid, including stop losses, stay there."); renderSetup(); render(); });
  g("lvDeposit").addEventListener("click", doDeposit);
  g("lvWithdraw").addEventListener("click", doWithdraw);
  g("apAdd").addEventListener("change", function () {
    var c = this.value; this.value = "";
    if (!c) return;
    var on = pickedBoxes().filter(function (b) { return b.checked; }).length < MAX_WATCHED;
    addPick(c, on); fillAdd();
    if (!on) toast(c + " was added but not ticked: " + MAX_WATCHED + " markets are already picked.");
  });
  g("lvSend").addEventListener("click", doSend);
  ["lvSendTo", "lvSendAmt"].forEach(function (id) { g(id).addEventListener("input", function () { if (!sendArmed) return; sendArmed = ""; delete g("lvSend").dataset.armed; g("lvSend").textContent = "Send"; sendMsg(""); }); });
  g("lvApprove").addEventListener("click", approve);
  g("lvSkip").addEventListener("click", function () { if (proposal && !working) { log("hold", "You skipped the proposal."); clearProposal(); } });
  document.addEventListener("tessera-auth", syncUser);

  writeLimits(state.limits);
  g("apLevO").textContent = g("apLev").value + "×";
  setStatus("Off", "");
  renderLog(); render(); pulse();
  setInterval(pulse, 10000);

  window.TesseraChat.mount({ mode: "ask", log: g("agLog"), form: g("agForm"), input: g("agIn"), send: g("agSend"), chips: g("agChips") });
})();
