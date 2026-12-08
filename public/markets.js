/* Tessera Desk — Markets page: long/short on the Elysium majors.
   Live prices come from Hyperliquid's public info API. Orders are paper trades kept in this browser. */
(function () {
  "use strict";

  var g = function (id) { return document.getElementById(id); };
  var all = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var HL = "https://api.hyperliquid.xyz/info";
  var MARKETS = [
    { coin: "HYPE", sym: "HYPE", name: "Hyperliquid", ico: "H" },
    { coin: "BTC", sym: "UBTC", name: "Unit Bitcoin", ico: "₿" },
    { coin: "ETH", sym: "UETH", name: "Unit Ethereum", ico: "Ξ" },
    { coin: "SOL", sym: "USOL", name: "Unit Solana", ico: "S" }
  ];
  var FEE = 0.00045, MMR = 0.5; // liquidation estimate: loss reaches most of the initial margin
  var KEY = "tessera-paper-v1", OLD_KEY = "inkbot-paper-v1";
  var ctx = {}, sel = "HYPE", side = "long", tf = "1d";
  var acct = load();

  function read(key) {
    try {
      var a = JSON.parse(localStorage.getItem(key));
      if (a && Array.isArray(a.pos) && isFinite(a.bal)) return a;
    } catch (e) {}
    return null;
  }
  function load() { return read(KEY) || read(OLD_KEY) || { bal: 10000, pos: [] }; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch (e) {} }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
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
      meta.universe.forEach(function (u, i) {
        if (!MARKETS.some(function (m) { return m.coin === u.name; })) return;
        var c = ctxs[i];
        ctx[u.name] = { mark: +c.markPx, oracle: +c.oraclePx, prev: +c.prevDayPx, vol: +c.dayNtlVlm, oi: +c.openInterest * +c.markPx, fund: +c.funding };
      });
    }).catch(function () {
      if (!Object.keys(ctx).length) {
        g("pmRows").innerHTML = '<tr><td colspan="3" style="text-align:left;color:var(--muted)">Prices are not available right now.</td></tr>';
        throw new Error("no prices");
      }
    }).then(function () {
      rows(); head(); ticket(); positions(); checkTriggers();
    }).catch(function () {});
  }

  function rows() {
    g("pmRows").innerHTML = MARKETS.map(function (m) {
      var c = ctx[m.coin] || {}, d = ch(m.coin);
      return '<tr data-coin="' + m.coin + '" aria-selected="' + (m.coin === sel) + '" tabindex="0"><td><span class="dk-tk"><i>' + m.ico +
        "</i><span><b>" + m.sym + "-PERP</b><small>" + m.name + "</small></span></span></td><td>" + px(c.mark) +
        '</td><td class="' + (d >= 0 ? "dk-up" : "dk-down") + '">' + pct(d) + "</td></tr>";
    }).join("");
    var set = function (id, c) { if (ctx[c]) g(id).textContent = px(ctx[c].mark); };
    set("dkHype", "HYPE"); set("dkBtc", "BTC"); set("dkEth", "ETH");
    if (ctx.HYPE) g("dkFund").textContent = fundPct(ctx.HYPE.fund);
  }

  function head() {
    var m = market(sel), c = ctx[sel] || {};
    g("chSym").textContent = m.sym + "-PERP";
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
      var e = acct.pos.filter(function (p) { return p.coin === sel; })[0];
      svg.innerHTML = '<defs><linearGradient id="chG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>' +
        '<polygon points="0,' + H + " " + pts + " " + W + "," + H + '" fill="url(#chG)"/>' +
        '<polyline points="' + pts + '" fill="none" stroke="#fff" stroke-width="1.6" vector-effect="non-scaling-stroke"/>' +
        (e && e.entry >= lo && e.entry <= hi ? '<line x1="0" x2="' + W + '" y1="' + y(e.entry) + '" y2="' + y(e.entry) + '" stroke="#9a9a9a" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>' : "");
    }).catch(function () {
      svg.innerHTML = '<text x="300" y="135" text-anchor="middle" fill="#9a9a9a" font-size="13" font-family="sans-serif">Chart is not available right now.</text>';
    });
  }

  function calc() {
    var margin = num(g("tkMargin").value), lev = +g("tkLev").value, m = mark(sel);
    if (!margin || margin <= 0 || !m) return null;
    var notional = margin * lev, size = notional / m, dir = side === "long" ? 1 : -1;
    var liq = m * (1 - dir * (1 / lev) * (1 - MMR * 0.2));
    return { margin: margin, lev: lev, notional: notional, size: size, entry: m, liq: liq, fee: notional * FEE };
  }

  function ticket() {
    var c = calc(), m = market(sel);
    g("tkLevO").textContent = g("tkLev").value + "×";
    g("tkSize").textContent = c ? c.size.toPrecision(4) + " " + m.sym + " · " + usd(c.notional) : "—";
    g("tkEntry").textContent = c ? px(c.entry) : "—";
    g("tkLiq").textContent = c ? px(c.liq) : "—";
    g("tkFee").textContent = c ? "$" + c.fee.toFixed(2) : "—";
    g("tkBal").textContent = "$" + acct.bal.toFixed(2) + " USDC";
    var go = g("tkGo");
    go.textContent = "Open " + side + " " + m.sym;
    go.classList.toggle("short", side === "short");
  }

  function open(e) {
    e.preventDefault();
    var c = calc(), m = market(sel);
    if (!c) return toast("Enter a margin amount. Prices may still be loading.");
    if (c.margin + c.fee > acct.bal) return toast("Not enough paper balance for this order.");
    var tp = num(g("tkTp").value), sl = num(g("tkSl").value), dir = side === "long" ? 1 : -1;
    if (tp && (tp - c.entry) * dir <= 0) return toast("Take profit must be " + (side === "long" ? "above" : "below") + " the entry price.");
    if (sl && (sl - c.entry) * dir >= 0) return toast("Stop loss must be " + (side === "long" ? "below" : "above") + " the entry price.");
    acct.bal -= c.margin + c.fee;
    acct.pos.unshift({ id: Date.now(), coin: sel, sym: m.sym, side: side, size: c.size, entry: c.entry, margin: c.margin, lev: c.lev, liq: c.liq, tp: tp, sl: sl });
    save(); positions(); ticket(); chart();
    toast("Paper " + side + " opened: " + c.size.toPrecision(4) + " " + m.sym + " at " + px(c.entry) + " (" + c.lev + "×).");
  }

  function pnl(p) { var m = mark(p.coin); return m ? (m - p.entry) * p.size * (p.side === "long" ? 1 : -1) : 0; }

  function close(id, why) {
    var i = -1;
    acct.pos.forEach(function (p, k) { if (p.id === id) i = k; });
    if (i < 0) return;
    var p = acct.pos[i], m = mark(p.coin) || p.entry, v = pnl(p);
    var fee = p.size * m * FEE, ret = Math.max(0, p.margin + v - fee);
    acct.bal += ret; acct.pos.splice(i, 1);
    save(); positions(); ticket(); chart();
    toast(p.sym + " " + p.side + " closed" + (why ? " (" + why + ")" : "") + ": " + (v >= 0 ? "+" : "−") + "$" + Math.abs(v).toFixed(2) + ".");
  }

  function checkTriggers() {
    acct.pos.slice().forEach(function (p) {
      var m = mark(p.coin); if (!m) return;
      var dir = p.side === "long" ? 1 : -1;
      if ((m - p.liq) * dir <= 0) close(p.id, "liquidated");
      else if (p.tp && (m - p.tp) * dir >= 0) close(p.id, "take profit");
      else if (p.sl && (m - p.sl) * dir <= 0) close(p.id, "stop loss");
    });
  }

  function positions() {
    var body = g("pmPos");
    if (!acct.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7">No open positions. Pick a market, choose long or short, and open a paper trade.</td></tr>';
      return;
    }
    body.innerHTML = acct.pos.map(function (p) {
      var v = pnl(p), r = v / p.margin * 100, sd = p.side === "short" ? "short" : "long";
      return '<tr><td><span class="dk-sd ' + sd + '">' + sd + "</span>" + esc(p.sym) + " <small>" + esc(p.lev) + "×</small></td><td>" + (+p.size).toPrecision(4) +
        "</td><td>" + px(p.entry) + "</td><td>" + px(mark(p.coin)) + "</td><td>" + px(p.liq) +
        '</td><td class="' + (v >= 0 ? "dk-up" : "dk-down") + '">' + (v >= 0 ? "+" : "−") + "$" + Math.abs(v).toFixed(2) + " <small>(" + pct(r) + ")</small></td>" +
        '<td><button type="button" data-close="' + (+p.id) + '">Close</button></td></tr>';
    }).join("");
  }

  function pick(coin) { sel = coin; rows(); head(); ticket(); chart(); }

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
      side = b.dataset.side;
      all("#tkSide button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      ticket();
    });
  });
  ["tkMargin", "tkLev"].forEach(function (id) { g(id).addEventListener("input", ticket); });
  g("tkForm").addEventListener("submit", open);
  g("pmPos").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-close]"); if (b) close(+b.dataset.close);
  });
  g("pmReset").addEventListener("click", function () {
    acct = { bal: 10000, pos: [] };
    save(); positions(); ticket(); chart();
    toast("Paper account reset to $10,000 USDC.");
  });

  rows(); positions(); ticket(); refresh(); chart();
  setInterval(function () { if (!document.hidden) refresh(); }, 5000);
  setInterval(function () { if (!document.hidden) chart(); }, 60000);
})();
