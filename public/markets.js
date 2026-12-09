/* Tessera Desk — Markets page: long/short on the majors, by hand.
   Live prices come from Hyperliquid's public info API.
   Paper mode: orders are paper trades kept in this browser. No funds move.
   Live mode: orders are real orders on your own Hyperliquid account, sent by hl.js with the trading key
   your wallet approved in this tab. Every real order needs a second tap on Confirm. */
(function () {
  "use strict";

  var g = function (id) { return document.getElementById(id); };
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var HL = "https://api.hyperliquid.xyz/info";
  // Every perp on Hyperliquid's main exchange, read live. Until the first answer arrives the page shows the majors.
  var NAMES = { HYPE: "Hyperliquid", BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana" };
  var MARKETS = ["HYPE", "BTC", "ETH", "SOL"].map(mk);
  var SHOWN = 25; // rows listed when nothing is searched: the most traded markets
  function mk(coin, maxLev) { return { coin: coin, sym: coin, name: NAMES[coin] || "", full: NAMES[coin] || "", ico: coin.replace(/^k(?=[A-Z])/, "").charAt(0).toUpperCase(), maxLev: maxLev || 25 }; }
  var Paper = window.TesseraPaper;
  var ctx = {}, sel = "HYPE", side = "long", tf = "1d";
  var acct = Paper.load();
  function save() { Paper.save(acct); }

  // live mode: the real Hyperliquid account of the signed-in wallet (the same one the Desk uses)
  var HLX = window.TesseraHL;
  var mode = "paper";
  var live = { user: null, agent: null, acct: null, meta: null, error: "", fills: null, fillsAt: 0 };
  var working = false;                 // a real order is being sent
  var armedOpen = 0, armedClose = null; // real orders need a second tap: what is waiting for it
  var isLive = function () { return mode === "live"; };
  var ready = function () { return isLive() && live.user && live.agent && live.acct && live.meta; };
  // in live mode the markets are Hyperliquid's own perps, so they are shown under Hyperliquid's names
  function lbl(m) { return isLive() ? m.coin : m.sym; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // a trade size: plain digits with thousands separators, never an exponent
  function qty(v) { v = +v; if (!isFinite(v)) return "—"; return v >= 1000 ? Math.round(v).toLocaleString("en-US") : String(+v.toPrecision(4)); }
  function fin(v) { return v != null && isFinite(v); }
  function px(v) {
    if (!fin(v)) return "—";
    return "$" + (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(v >= 100 ? 2 : 3) : v.toPrecision(4));
  }
  function usd(v) {
    if (!fin(v)) return "—";
    return v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v / 1e3).toFixed(1) + "K" : "$" + v.toFixed(2);
  }
  function pct(v) { return fin(v) ? (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2) + "%" : "—"; }
  function fundPct(v) { return fin(v) ? (v * 100).toFixed(4) + "%" : "—"; }
  function num(v) { var n = parseFloat(String(v || "").replace(/,/g, "")); return isFinite(n) ? n : null; }
  function mark(c) { return ctx[c] ? ctx[c].mark : null; }
  function market(c) { for (var i = 0; i < MARKETS.length; i++) if (MARKETS[i].coin === c) return MARKETS[i]; return MARKETS[0]; }
  function ch(c) { return ctx[c] && ctx[c].prev ? (ctx[c].mark / ctx[c].prev - 1) * 100 : null; }

  var toastTimer = 0;
  function toast(text) {
    var el = g("dkToast");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 4200);
  }

  function post(body) {
    return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  }

  function refresh() {
    return post({ type: "metaAndAssetCtxs" }).then(function (res) {
      var meta = res[0], ctxs = res[1];
      var list = [];
      meta.universe.forEach(function (u, i) {
        var c = ctxs[i];
        if (u.isDelisted || !c || !(+c.markPx > 0) || !/^[A-Za-z0-9]{1,16}$/.test(u.name)) return;
        list.push(mk(u.name, Math.max(1, Math.round(+u.maxLeverage) || 1)));
        ctx[u.name] = { mark: +c.markPx, oracle: +c.oraclePx, prev: +c.prevDayPx, vol: +c.dayNtlVlm, oi: +c.openInterest * +c.markPx, fund: +c.funding };
      });
      if (list.length) MARKETS = list.sort(function (a, b) { return (ctx[b.coin].vol || 0) - (ctx[a.coin].vol || 0); }); // most traded first
    }).catch(function () {
      if (!Object.keys(ctx).length) {
        g("pmRows").innerHTML = '<tr><td colspan="3" style="text-align:left;color:var(--muted)">Prices are not available right now.</td></tr>';
        throw new Error("no prices");
      }
    }).then(function () {
      return isLive() ? refreshLive() : null;
    }).then(function () {
      rows(); head(); ticket(); positions(); fillsTable(); checkTriggers();
    }).catch(function () {});
  }

  // The rows to list: what the search finds, or else the most traded markets. The selected market and any market
  // with an open position are always in the list.
  function listed() {
    var q = g("pmSearch").value.trim().toUpperCase(), out;
    if (q) out = MARKETS.filter(function (m) { return m.coin.toUpperCase().indexOf(q) > -1 || m.name.toUpperCase().indexOf(q) > -1; }).slice(0, 60);
    else {
      var keep = {}; keep[sel] = 1;
      acct.pos.forEach(function (p) { keep[p.coin] = 1; });
      if (live.acct) live.acct.pos.forEach(function (p) { keep[p.coin] = 1; });
      out = MARKETS.filter(function (m, i) { return i < SHOWN || keep[m.coin]; });
    }
    g("pmCount").textContent = q ? (out.length ? out.length + " found" : "No market matches that. Try the ticker, for example DOGE.")
      : MARKETS.length > out.length ? "Showing the " + out.length + " most traded of " + MARKETS.length + " markets. Search to find the rest." : "";
    return out;
  }
  function rows() {
    g("pmRows").innerHTML = listed().map(function (m) {
      var c = ctx[m.coin] || {}, d = ch(m.coin);
      return '<tr data-coin="' + esc(m.coin) + '" aria-selected="' + (m.coin === sel) + '" tabindex="0"><td><span class="dk-tk"><i>' + esc(m.ico) +
        "</i><span><b>" + esc(m.coin) + "-PERP</b><small>" + esc(m.name || "up to " + m.maxLev + "×") + "</small></span></span></td><td>" + px(c.mark) +
        '</td><td class="' + (d >= 0 ? "dk-up" : "dk-down") + '">' + pct(d) + "</td></tr>";
    }).join("");
    var set = function (id, c) { if (ctx[c]) g(id).textContent = px(ctx[c].mark); };
    set("dkHype", "HYPE"); set("dkBtc", "BTC"); set("dkEth", "ETH");
    if (ctx.HYPE) g("dkFund").textContent = fundPct(ctx.HYPE.fund);
  }

  function head() {
    var m = market(sel), c = ctx[sel] || {};
    g("chSym").textContent = lbl(m) + "-PERP";
    g("chPx").textContent = px(c.mark);
    g("chCh").textContent = pct(ch(sel)) + " 24h";
    g("chOi").textContent = usd(c.oi);
    g("chVol").textContent = usd(c.vol);
    g("chOr").textContent = px(c.oracle);
    g("chFd").textContent = fundPct(c.fund);
  }

  function chart() {
    var now = Date.now(), span = { "1h": [36e5, "1m"], "1d": [864e5, "15m"], "7d": [6048e5, "1h"] }[tf];
    var svg = g("chSvg"), coin = sel;
    return post({ type: "candleSnapshot", req: { coin: coin, interval: span[1], startTime: now - span[0], endTime: now } }).then(function (c) {
      if (coin !== sel) return;
      var v = c.map(function (k) { return +k.c; });
      if (v.length < 2) throw new Error("no candles");
      var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), W = 600, H = 260, pad = 14;
      var y = function (x) { return H - pad - (hi === lo ? 0.5 : (x - lo) / (hi - lo)) * (H - pad * 2); };
      var pts = v.map(function (x, i) { return (i / (v.length - 1) * W).toFixed(1) + "," + y(x).toFixed(1); }).join(" ");
      var e = ((isLive() ? (live.acct && live.acct.pos) : acct.pos) || []).filter(function (p) { return p.coin === sel; })[0];
      svg.innerHTML = '<defs><linearGradient id="chG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>' +
        '<polygon points="0,' + H + " " + pts + " " + W + "," + H + '" fill="url(#chG)"/>' +
        '<polyline points="' + pts + '" fill="none" stroke="#fff" stroke-width="1.6" vector-effect="non-scaling-stroke"/>' +
        (e && e.entry >= lo && e.entry <= hi ? '<line x1="0" x2="' + W + '" y1="' + y(e.entry) + '" y2="' + y(e.entry) + '" stroke="#9a9a9a" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>' : "");
    }).catch(function () {
      svg.innerHTML = '<text x="300" y="135" text-anchor="middle" fill="#9a9a9a" font-size="13" font-family="sans-serif">Chart is not available right now.</text>';
    });
  }

  function calc() {
    return Paper.calc(mark(sel), num(g("tkMargin").value), +g("tkLev").value, side);
  }

  function ticket() {
    var m = market(sel), go = g("tkGo"), top = Math.min(25, m.maxLev || 25); // never above what the exchange allows here
    if (+g("tkLev").max !== top) g("tkLev").max = top;
    var c = calc();
    g("tkLevO").textContent = g("tkLev").value + "×";
    g("tkEntry").textContent = c ? px(c.entry) : "—";
    g("tkFee").textContent = c ? "$" + c.fee.toFixed(2) : "—";
    go.classList.toggle("short", side === "short");
    if (isLive()) {
      var mm = live.meta && live.meta[sel];
      var sz = c && mm ? HLX.floorSz(c.notional / c.entry, mm.szDecimals) : 0;
      g("tkSize").textContent = sz > 0 ? sz + " " + m.coin + " · " + usd(sz * c.entry) : "—";
      g("tkLiq").textContent = "shown once open";
      g("tkBalL").textContent = "Free margin";
      g("tkBal").textContent = live.acct ? "$" + live.acct.free.toFixed(2) + " USDC" : "—";
      if (armedOpen && Date.now() > armedOpen) disarm();
      go.textContent = working ? "Sending…" : armedOpen ? "Confirm real order" : !live.user ? "Sign in" : !live.agent ? "Turn on live trading" : "Open " + side + " " + m.coin;
      go.disabled = working;
      return;
    }
    g("tkSize").textContent = c ? qty(c.size) + " " + m.sym + " · " + usd(c.notional) : "—";
    g("tkLiq").textContent = c ? px(c.liq) : "—";
    g("tkBalL").textContent = "Paper balance";
    g("tkBal").textContent = "$" + acct.bal.toFixed(2) + " USDC";
    go.textContent = "Open " + side + " " + m.sym;
    go.disabled = false;
  }

  function open(e) {
    e.preventDefault();
    if (isLive()) return openLive();
    var c = calc(), m = market(sel);
    if (!c) return toast("Enter a margin amount. Prices may still be loading.");
    var p = Paper.open(acct, m, side, c, num(g("tkTp").value), num(g("tkSl").value));
    if (typeof p === "string") return toast(p);
    save(); positions(); ticket(); chart();
    toast("Paper " + side + " opened: " + qty(c.size) + " " + m.sym + " at " + px(c.entry) + " (" + c.lev + "\u00d7).");
  }

  function pnl(p) { return Paper.pnl(p, mark(p.coin)); }

  function close(id, why) {
    var hit = acct.pos.filter(function (p) { return p.id === id; })[0];
    if (!hit) return;
    var r = Paper.close(acct, id, mark(hit.coin));
    save(); positions(); ticket(); chart();
    toast((isLive() ? "Paper " : "") + r.p.sym + " " + r.p.side + " closed" + (why ? " (" + why + ")" : "") + ": " + (r.pnl >= 0 ? "+" : "\u2212") + "$" + Math.abs(r.pnl).toFixed(2) + ".");
  }

  function checkTriggers() {
    Paper.triggers(acct, mark).forEach(function (t) { close(t.id, t.why); });
  }

  function positions() {
    var body = g("pmPos");
    if (isLive()) return positionsLive(body);
    if (!acct.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7">No open positions. Pick a market, choose long or short, and open a paper trade.</td></tr>';
      return;
    }
    body.innerHTML = acct.pos.map(function (p) {
      var v = pnl(p), r = v / p.margin * 100, sd = p.side === "short" ? "short" : "long";
      return '<tr><td><span class="dk-sd ' + sd + '">' + sd + "</span>" + esc(p.sym) + " <small>" + esc(p.lev) + "×" + (p.by === "autopilot" ? " · autopilot" : "") + "</small></td><td>" + qty(p.size) +
        "</td><td>" + px(p.entry) + "</td><td>" + px(mark(p.coin)) + "</td><td>" + px(p.liq) +
        '</td><td class="' + (v >= 0 ? "dk-up" : "dk-down") + '">' + (v >= 0 ? "+" : "−") + "$" + Math.abs(v).toFixed(2) + " <small>(" + pct(r) + ")</small></td>" +
        '<td><button type="button" data-close="' + (+p.id) + '">Close</button></td></tr>';
    }).join("");
  }

  function pick(coin) { sel = coin; disarm(); rows(); head(); ticket(); chart(); }

  /* ---------- live mode: account ---------- */
  function tell(kind, e) { if (e && e.code === 4001) return; if (window.TesseraReport) window.TesseraReport(kind, e); }
  function eth() { return (window.TesseraAuth && window.TesseraAuth.provider && window.TesseraAuth.provider()) || null; }
  function wallet() { var u = window.TesseraAuth && window.TesseraAuth.user(); return u && u.type === "wallet" ? u.address.toLowerCase() : null; }
  function shortAddr(a) { return a.slice(0, 6) + "…" + a.slice(-4); }
  function tkMsg(t) { g("tkMsg").textContent = t || ""; }
  function mkMsg(t) { g("mkMsg").textContent = t || ""; }
  function friendly(e) {
    var m = String((e && e.message) || e || "");
    if (e && e.code === 4001) return "You cancelled in the wallet. Nothing was changed.";
    if (/must deposit/i.test(m)) return "Hyperliquid has no funded account for this wallet. Deposit on the Desk page, then try again.";
    if (/does not exist/i.test(m)) return "Hyperliquid no longer accepts this tab's trading key. Turn live trading on again.";
    if (/minimum value/i.test(m)) return "Hyperliquid refused: an order must be worth at least $10.";
    if (/insufficient margin|not enough margin/i.test(m)) return "Hyperliquid refused: not enough free margin for this order.";
    return m.slice(0, 200) || "Something went wrong.";
  }
  function keyGone(e) {
    if (!/does not exist/i.test(String(e && e.message))) return;
    HLX.forgetAgent(); live.agent = null; setup();
  }
  function refreshLive() {
    if (!isLive() || !live.user) return Promise.resolve();
    var user = live.user;
    return Promise.all([HLX.account(user), HLX.openOrders(user).catch(function () { return []; }), HLX.meta()]).then(function (r) {
      if (live.user !== user) return;
      r[0].pos.forEach(function (p) {
        (r[1] || []).forEach(function (o) {
          if (o.coin !== p.coin || !o.isTrigger || !o.reduceOnly) return;
          if (/stop/i.test(o.orderType || "")) p.sl = +o.triggerPx; else if (/take/i.test(o.orderType || "")) p.tp = +o.triggerPx;
        });
      });
      live.acct = r[0]; live.meta = r[2]; live.error = "";
      // the trade history changes rarely: read it at most every 30 seconds, and straight after one of our own orders
      if (Date.now() - live.fillsAt < 30000) return;
      live.fillsAt = Date.now();
      return HLX.fills(user, 15).then(function (f) { if (live.user === user) live.fills = f; }).catch(function () {});
    }).catch(function () { live.error = "Your Hyperliquid account could not be loaded. Check your connection."; });
  }
  function syncUser() {
    var w = wallet();
    if (w === live.user) { if (isLive()) setup(); return; }
    live.user = w; live.acct = null; live.fills = null; live.fillsAt = 0; live.agent = w ? HLX.loadAgent(w) : null;
    disarm();
    if (!isLive()) return;
    paint();
    refreshLive().then(paint);
  }
  function fillsTable() {
    var box = g("mkFillsBox"), body = g("mkFills"), f = live.fills;
    box.hidden = !(isLive() && live.user);
    if (box.hidden) return;
    if (!f || !f.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7"></td></tr>';
      body.querySelector("td").textContent = f ? "No trades on this account yet." : "Loading your trades…";
      return;
    }
    body.innerHTML = f.map(function (x) {
      var d = new Date(x.time), when = d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      var pnl = x.pnl ? '<span class="' + (x.pnl >= 0 ? "dk-up" : "dk-down") + '">' + (x.pnl >= 0 ? "+" : "−") + "$" + Math.abs(x.pnl).toFixed(2) + "</span>" : "—";
      return "<tr><td>" + esc(when) + "</td><td>" + esc(x.coin) + "</td><td>" + esc(x.what) + "</td><td>" + esc(x.size) + "</td><td>" + px(x.px) + "</td><td>" + pnl + "</td><td>$" + x.fee.toFixed(x.fee < 1 ? 3 : 2) + "</td></tr>";
    }).join("");
  }
  function paint() { setup(); rows(); head(); ticket(); positions(); fillsTable(); }
  function setup() {
    var main = g("mkMain"), tag = g("mkTag"), text = g("mkText"), u = window.TesseraAuth && window.TesseraAuth.user();
    g("mkOff").hidden = !live.agent;
    main.hidden = !!live.agent;
    if (!live.user) {
      tag.textContent = "Off"; main.textContent = "Sign in";
      text.textContent = u
        ? "You are signed in, but your wallet is not ready in this browser yet. Wait a few seconds, or sign out and sign in again."
        : "Sign in with email, Google or your own wallet. Live trading uses the Hyperliquid account of the wallet you sign in with.";
    } else if (!live.agent) {
      tag.textContent = "Signed in"; main.textContent = "Turn on live trading";
      text.textContent = "Wallet " + shortAddr(live.user) + " is ready. Turn on live trading to let this tab send the orders you confirm.";
    } else {
      tag.textContent = HLX.TESTNET ? "On · testnet" : "On · real funds";
      text.textContent = "Live trading is on for " + shortAddr(live.user) + ". " + (live.acct ? "Free margin on Hyperliquid: $" + live.acct.free.toFixed(2) + "." : (live.error || "Loading your account…"));
    }
    tag.className = "dk-tag" + (live.agent ? " ap-on" : "");
    g("pmTag").textContent = !isLive() ? "Paper mode · live prices" : live.agent ? (HLX.TESTNET ? "Live · testnet" : "Live · real funds") : "Live · not turned on";
  }
  function liveMain() {
    if (!live.user) { if (window.TesseraAuth) window.TesseraAuth.open(); return; }
    if (!eth()) { mkMsg("Your wallet is not ready. Sign out and sign in again."); return; }
    var b = g("mkMain"); b.disabled = true; mkMsg("Approve the trading key in your wallet…");
    HLX.approveAgent(eth(), live.user).then(function (agent) {
      live.agent = agent; mkMsg("");
    }).catch(function (e) { tell("trading-key", e); mkMsg(friendly(e)); }).then(function () { b.disabled = false; return refreshLive(); }).then(paint);
  }
  function setMode(next) {
    if (next === mode || working) return;
    mode = next; disarm(); tkMsg(""); mkMsg("");
    var on = isLive();
    g("mkModePaper").setAttribute("aria-pressed", String(!on)); g("mkModeLive").setAttribute("aria-pressed", String(on));
    g("mkSetup").hidden = !on; g("pmReset").hidden = on;
    g("pmNote").textContent = on
      ? "Live mode sends real orders to your own Hyperliquid account. Positions, prices and liquidation come from Hyperliquid. Trading with leverage can lose your whole margin."
      : "Orders here are simulated against live prices and kept in this browser. No funds move.";
    if (on) { live.user = null; syncUser(); }
    paint(); chart();
    if (on) refreshLive().then(paint);
  }

  /* ---------- live mode: one real order, after a second tap ---------- */
  function disarm() { armedOpen = 0; armedClose = null; }
  // Checks the ticket against the real account. Returns a plan, or a string saying why not.
  function planLive() {
    var a = live.acct, mm = live.meta && live.meta[sel], mid = mark(sel);
    if (!a || !mm || !(mid > 0)) return "Prices or your account are still loading.";
    var margin = num(g("tkMargin").value), lev = Math.max(1, Math.min(Math.round(+g("tkLev").value) || 1, mm.maxLeverage || 25));
    var tp = num(g("tkTp").value) || 0, sl = num(g("tkSl").value) || 0, dir = side === "long" ? 1 : -1;
    if (!(margin > 0)) return "Enter a margin amount.";
    if (margin > a.free) return "You have $" + a.free.toFixed(2) + " free margin on Hyperliquid. Deposit on the Desk page, or use less.";
    if (a.pos.some(function (p) { return p.coin === sel; })) return "You already have a " + sel + " position. Close it before opening another.";
    if (tp && (tp - mid) * dir <= 0) return "Take profit must be " + (side === "long" ? "above" : "below") + " the current price.";
    if (sl && (sl - mid) * dir >= 0) return "Stop loss must be " + (side === "long" ? "below" : "above") + " the current price.";
    var size = HLX.floorSz(margin * lev / mid, mm.szDecimals);
    if (!(size > 0) || size * mid < 10.2) return "Hyperliquid's minimum order is $10. Raise the margin or the leverage.";
    return { coin: sel, side: side, lev: lev, size: size, mid: mid, m: mm,
      sl: sl ? HLX.roundPx(sl, mm.szDecimals) : 0, tp: tp ? HLX.roundPx(tp, mm.szDecimals) : 0 };
  }
  function planText(pl) {
    return pl.side + " " + pl.size + " " + pl.coin + " (about " + usd(pl.size * pl.mid) + ") at " + pl.lev + "×, " +
      (pl.sl ? "stop loss " + px(pl.sl) : "NO stop loss") + (pl.tp ? ", take profit " + px(pl.tp) : "");
  }
  function openLive() {
    if (working) return;
    if (!live.user || !live.agent) { g("mkSetup").scrollIntoView({ block: "center" }); return liveMain(); }
    var pl = planLive();
    if (typeof pl === "string") { disarm(); tkMsg(pl); return ticket(); }
    if (!armedOpen) {
      armedOpen = Date.now() + 8000;
      tkMsg("Real order with real funds: " + planText(pl) + ". Press Confirm within 8 seconds to send it.");
      setTimeout(function () { if (armedOpen && Date.now() >= armedOpen) { disarm(); tkMsg(""); ticket(); } }, 8100);
      return ticket();
    }
    disarm(); working = true; tkMsg("Checking the price again…"); ticket();
    var filled = null;
    refresh().then(function () {
      pl = planLive(); // prices and the account may have moved since the first tap
      if (typeof pl === "string") throw new Error("Not sent: " + pl);
      tkMsg("Setting leverage…");
      return HLX.setLeverage(live.agent, pl.m.asset, pl.lev, pl.m.isolated);
    }).then(function () {
      tkMsg("Sending the order…");
      return HLX.marketOrder(live.agent, pl.m, pl.side === "long", pl.size, pl.mid, 0.01, false);
    }).then(function (fill) {
      filled = fill;
      if (!pl.sl && !pl.tp) return;
      tkMsg("Placing the stop loss and take profit…");
      return HLX.protect(live.agent, pl.m, pl.side === "long", fill.size, pl.sl, pl.tp);
    }).then(function () {
      tkMsg("Opened " + pl.side + " " + filled.size + " " + pl.coin + " at " + px(filled.px) + " (real order)." + (pl.sl ? " Stop loss at " + px(pl.sl) + "." : " It has no stop loss."));
      toast("Real " + pl.side + " opened: " + filled.size + " " + pl.coin + " at " + px(filled.px) + ".");
    }).catch(function (e) {
      keyGone(e);
      if (!/^Not sent/.test(String(e && e.message))) tell(filled ? "order-protect" : "order", e);
      var msg = friendly(e);
      if (filled) tkMsg("IMPORTANT: " + pl.coin + " is OPEN (" + filled.size + " at " + px(filled.px) + ") but its stop loss or take profit was not placed: " + msg + " Close it below or set them on Hyperliquid.");
      else tkMsg(/^Not sent/.test(msg) ? msg : "Order not opened: " + msg);
    }).then(function () { working = false; live.fillsAt = 0; return refreshLive(); }).then(function () { paint(); chart(); });
  }
  function closeLive(coin) {
    if (working || !ready()) return;
    if (!armedClose || armedClose.coin !== coin || Date.now() > armedClose.until) {
      armedClose = { coin: coin, until: Date.now() + 5000 };
      setTimeout(function () { if (armedClose && Date.now() >= armedClose.until) { armedClose = null; positions(); } }, 5100);
      return positions();
    }
    armedClose = null; working = true; ticket(); positions();
    refresh().then(function () {
      var p = live.acct && live.acct.pos.filter(function (x) { return x.coin === coin; })[0], mm = live.meta && live.meta[coin], mid = mark(coin);
      if (!p) throw new Error("That position is no longer open.");
      if (!mm || !(mid > 0)) throw new Error("There is no live price for that market.");
      return HLX.marketOrder(live.agent, mm, p.side !== "long", p.size, mid, 0.02, true).then(function (fill) {
        toast("Closed " + p.side + " " + coin + ": " + fill.size + " at " + px(fill.px) + " (real order).");
        return HLX.cancelTriggers(live.agent, live.user, coin, mm).catch(function () {
          tkMsg("The leftover stop orders for " + coin + " could not be cancelled. Check your open orders on Hyperliquid.");
        });
      });
    }).catch(function (e) { keyGone(e); tell("close", e); toast("Close failed: " + friendly(e)); })
      .then(function () { working = false; live.fillsAt = 0; return refreshLive(); }).then(function () { paint(); chart(); });
  }
  function positionsLive(body) {
    var a = live.acct;
    if (!a || !a.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7"></td></tr>';
      body.querySelector("td").textContent = !live.user ? "Sign in to see your Hyperliquid positions." : !a ? (live.error || "Loading your account…") : "No open positions on Hyperliquid.";
      return;
    }
    body.innerHTML = a.pos.map(function (p) {
      var r = p.margin ? p.pnl / p.margin * 100 : 0, sd = p.side === "short" ? "short" : "long";
      var arm = armedClose && armedClose.coin === p.coin && Date.now() <= armedClose.until;
      var guard = (p.sl ? " · SL " + px(p.sl) : "") + (p.tp ? " · TP " + px(p.tp) : "");
      return '<tr><td><span class="dk-sd ' + sd + '">' + sd + "</span>" + esc(p.coin) + " <small>" + esc(p.lev) + "×" + esc(guard) + "</small></td><td>" + esc(p.size) +
        "</td><td>" + px(p.entry) + "</td><td>" + px(mark(p.coin)) + "</td><td>" + (p.liq > 0 ? px(p.liq) : "—") +
        '</td><td class="' + (p.pnl >= 0 ? "dk-up" : "dk-down") + '">' + (p.pnl >= 0 ? "+" : "−") + "$" + Math.abs(p.pnl).toFixed(2) + " <small>(" + pct(r) + ")</small></td>" +
        '<td><button type="button" data-close-live="' + esc(p.coin) + '"' + (working || !live.agent ? " disabled" : "") + (arm ? ' data-armed="1"' : "") + ">" + (arm ? "Confirm" : "Close") + "</button></td></tr>";
    }).join("");
  }

  g("pmSearch").addEventListener("input", rows);
  g("pmRows").addEventListener("click", function (e) {
    var tr = e.target.closest("tr[data-coin]"); if (tr) pick(tr.dataset.coin);
  });
  g("pmRows").addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    var tr = e.target.closest("tr[data-coin]"); if (tr) { e.preventDefault(); pick(tr.dataset.coin); }
  });
  g("chTf").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-tf]"); if (!b) return;
    tf = b.dataset.tf;
    all("#chTf button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
    chart();
  });
  all("#tkSide button").forEach(function (b) {
    b.addEventListener("click", function () {
      side = b.dataset.side; disarm(); if (isLive()) tkMsg("");
      all("#tkSide button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      ticket();
    });
  });
  ["tkMargin", "tkLev", "tkTp", "tkSl"].forEach(function (id) { g(id).addEventListener("input", function () { disarm(); if (isLive()) tkMsg(""); ticket(); }); });
  g("tkForm").addEventListener("submit", open);
  g("pmPos").addEventListener("click", function (e) {
    var lb = e.target.closest("button[data-close-live]"); if (lb) return closeLive(lb.dataset.closeLive);
    var b = e.target.closest("button[data-close]"); if (b) close(+b.dataset.close);
  });
  g("mkModePaper").addEventListener("click", function () { setMode("paper"); });
  g("mkModeLive").addEventListener("click", function () { setMode("live"); });
  g("mkMain").addEventListener("click", liveMain);
  g("mkOff").addEventListener("click", function () {
    if (working) return;
    HLX.forgetAgent(); live.agent = null; disarm(); mkMsg("Live trading is off in this tab. Open positions stay open on Hyperliquid."); paint();
  });
  document.addEventListener("tessera-auth", syncUser);
  g("pmReset").addEventListener("click", function () {
    acct = Paper.fresh();
    save(); positions(); ticket(); chart();
    toast("Paper account reset to $10,000 USDC.");
  });

  window.addEventListener("storage", function (e) {
    if (e.key !== Paper.KEY) return;
    acct = Paper.load(); positions(); ticket();
  });

  rows(); positions(); ticket(); refresh(); chart();
  setInterval(function () { if (!document.hidden) refresh(); }, 5000);
  setInterval(function () { if (!document.hidden) chart(); }, 60000);
})();
