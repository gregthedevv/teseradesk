/* Tessera Desk — autopilot on the Desk page.
   On each check the page sends the account and your limits to the agent (/api/desk, mode "autopilot"),
   gets back one decision (open, close or hold) and checks it against your limits again here.
   Paper mode: the decision is applied to the paper account in this browser. No funds move.
   Live mode: the decision is only SHOWN as a proposal. A real order goes to GMX on Arbitrum (gmx.js)
   only after you press Approve and confirm the transaction in your wallet. It runs only while this page is open and visible. */
(function () {
  "use strict";

  var Paper = window.TesseraPaper;
  var g = function (id) { return document.getElementById(id); };
  var HL = "https://api.hyperliquid.xyz/info";
  var MARKETS = [
    { coin: "HYPE", sym: "HYPE" }, { coin: "BTC", sym: "UBTC" }, { coin: "ETH", sym: "UETH" }, { coin: "SOL", sym: "USOL" }
  ];
  var KEY = "tessera-autopilot-v1";

  var marks = {}, acct = Paper.load();
  var running = false, busy = false, timer = 0;
  var state = loadState();

  // live mode: the signed-in wallet itself, trading on GMX (Arbitrum). There is no exchange account.
  var GMX = window.TesseraGMX;
  var mode = "paper";
  var live = { user: null, acct: null, error: "" };
  var proposal = null, propTimer = 0, working = false;
  var isLive = function () { return mode === "live"; };
  var ready = function () { return isLive() && live.user && live.acct && !live.acct.wrongChain; };

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && typeof s === "object") return { limits: s.limits || null, log: Array.isArray(s.log) ? s.log.slice(0, 60) : [], day: s.day || null, dayLive: s.dayLive || null };
    } catch (e) {}
    return { limits: null, log: [], day: null, dayLive: null };
  }
  function saveState() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

  /* ---------- helpers ---------- */
  function market(c) { for (var i = 0; i < MARKETS.length; i++) if (MARKETS[i].coin === c) return MARKETS[i]; return null; }
  function mark(c) { return marks[c] || null; }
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
    var mk = Array.prototype.filter.call(document.querySelectorAll(".ap-mk input"), function (c) { return c.checked; }).map(function (c) { return c.value; });
    return {
      maxMargin: clampNum(g("apMargin").value, 1, 5000, 100),
      maxLev: Math.round(clampNum(g("apLev").value, 1, 25, 3)),
      maxPos: Math.round(clampNum(g("apPos").value, 1, 4, 2)),
      stopPct: clampNum(g("apStop").value, 0.5, 90, 5),
      every: Math.round(clampNum(g("apEvery").value, 1, 10, 2)),
      markets: mk
    };
  }
  function writeLimits(L) {
    if (!L) return;
    g("apMargin").value = L.maxMargin; g("apLev").value = L.maxLev; g("apPos").value = L.maxPos;
    g("apStop").value = L.stopPct; g("apEvery").value = L.every;
    Array.prototype.forEach.call(document.querySelectorAll(".ap-mk input"), function (c) { c.checked = (L.markets || []).indexOf(c.value) > -1; });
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
  function render() {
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
      cell((+p.size).toPrecision(4)); cell(px(p.entry)); cell(px(mark(p.coin))); cell(p.sl ? px(p.sl) : "—");
      cell(signed(v) + " (" + pct(v / p.margin * 100) + ")", v >= 0 ? "dk-up" : "dk-down");
      var act = cell(""), btn = document.createElement("button");
      btn.type = "button"; btn.textContent = "Close"; btn.dataset.close = p.id; act.appendChild(btn);
      body.appendChild(tr);
    });
  }

  function renderLive() {
    var a = ready() ? live.acct : null, body = g("apPosRows");
    g("apBal").textContent = a ? money(a.free) : "—";
    g("apEq").textContent = a ? money(a.equity) : "—";
    g("apDay").textContent = a ? pct(dayChange()) : "—";
    g("apOpen").textContent = a ? String(a.pos.length) : "—";
    if (!a || !a.pos.length) {
      body.innerHTML = '<tr class="dk-empty"><td colspan="7"></td></tr>';
      body.querySelector("td").textContent = !live.user ? "Connect your wallet to see your GMX positions." : !a ? (live.error || "Loading your wallet…") : "No open positions.";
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
      cell(p.size ? (+p.size.toPrecision(4)) + " ≈ " + money(p.sizeUsd) : money(p.sizeUsd)); cell(px(p.entry)); cell(px(p.mark || mark(p.coin))); cell(p.sl ? px(p.sl) : "—");
      cell(signed(p.pnl) + (p.margin ? " (" + pct(p.pnl / p.margin * 100) + ")" : ""), p.pnl >= 0 ? "dk-up" : "dk-down");
      var act = cell(""), btn = document.createElement("button");
      btn.type = "button"; btn.textContent = "Close"; btn.dataset.closeLive = p.coin; btn.disabled = !p.known || !p.usdcCollateral;
      if (btn.disabled) btn.title = "Close this position on GMX";
      act.appendChild(btn);
      body.appendChild(tr);
    });
  }

  /* ---------- prices and triggers (no AI involved) ---------- */
  function prices() {
    return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (res) {
        res[0].universe.forEach(function (u, i) { var m = +res[1][i].markPx; if (m > 0) marks[u.name] = m; });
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
    if (isLive()) { refreshLive().then(function () { renderSetup(); render(); }); return; }
    prices().then(function (ok) { if (!ok) return; acct = Paper.load(); runTriggers(); render(); });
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

  function check() {
    if (!running || busy) return;
    if (document.hidden) return; // paused while the page is not visible
    busy = true;
    var L = state.limits;
    if (isLive()) { checkLive(L).then(function () { busy = false; render(); }); return; }
    prices().then(function (ok) {
      if (!ok) { log("err", "Live prices could not be loaded, so this check was skipped."); return; }
      acct = Paper.load();
      runTriggers();
      var change = dayChange();
      if (change <= -L.stopPct) { stop("Stopped: equity is down " + Math.abs(change).toFixed(2) + "% today, past your " + L.stopPct + "% limit."); return; }
      return fetch("/api/desk", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "autopilot", limits: L, account: { bal: acct.bal, pos: acct.pos } })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, ok: r.ok, data: data }; });
      }).then(function (res) {
        if (!running) return;
        if (res.status === 503) { stop("Stopped: " + ((res.data && res.data.reply) || "the AI agent is not switched on for this site yet.")); return; }
        if (!res.ok) { log("err", (res.data && res.data.reply) || "The agent could not be reached, so this check was skipped."); return; }
        acct = Paper.load();
        apply(res.data.decision, L);
      }).catch(function () {
        log("err", "The agent could not be reached, so this check was skipped.");
      });
    }).then(function () { busy = false; render(); });
  }

  /* ---------- live mode: wallet and positions ---------- */
  function wallet() { var u = window.TesseraAuth && window.TesseraAuth.user(); return u && u.type === "wallet" ? u.address.toLowerCase() : null; }
  function lvMsg(text) { g("lvMsg").textContent = text || ""; }
  function short(a) { return a.slice(0, 6) + "…" + a.slice(-4); }
  function friendly(e) {
    var m = String((e && (e.shortMessage || e.reason || e.message)) || e || "");
    if (e && (e.code === 4001 || e.code === "ACTION_REJECTED" || /user (rejected|denied)/i.test(m))) return "You cancelled in the wallet. Nothing was sent.";
    if (/insufficient funds/i.test(m)) return "Not enough ETH on Arbitrum to pay the network and execution fees.";
    if (/exceeds (balance|allowance)/i.test(m)) return "Not enough USDC, or the USDC allowance was not confirmed.";
    if (/missing revert data|execution reverted|CALL_EXCEPTION/i.test(m)) return "GMX would reject this transaction, so it was not sent. Nothing left your wallet.";
    return m.slice(0, 200) || "Something went wrong.";
  }
  // In live mode the prices that count are GMX's own, because that is where the order executes.
  function refreshLive() {
    if (!isLive()) return Promise.resolve();
    var user = live.user;
    var p = GMX.prices().then(function (pxs) {
      MARKETS.forEach(function (m) { var q = pxs[m.coin]; if (q) marks[m.coin] = Number((q.min + q.max) / 2n / (10n ** 22n)) / 1e8; });
    });
    if (!user) return p.catch(function () {});
    if (!window.ethereum) { live.error = "No wallet found in this browser."; return p.catch(function () {}); }
    return Promise.all([p, GMX.account(window.ethereum, user)]).then(function (r) {
      if (live.user !== user) return;
      live.acct = r[1]; live.error = r[1].wrongChain ? "Switch your wallet to Arbitrum." : "";
    }).catch(function () { live.acct = null; live.error = "Your wallet or GMX's data service could not be reached. Check your connection."; });
  }
  function syncUser() {
    var w = wallet();
    if (w === live.user) return;
    if (running && isLive()) stop("Stopped: the wallet changed.");
    live.user = w; live.acct = null;
    if (!isLive()) return;
    renderSetup(); render();
    refreshLive().then(function () { renderSetup(); render(); });
  }
  function renderSetup() {
    var main = g("lvMain"), tag = g("lvTag"), text = g("lvText"), a = live.acct, on = ready();
    main.hidden = on || (!!live.user && !a && !live.error);
    if (!live.user) { tag.textContent = "Off"; main.textContent = "Connect wallet"; text.textContent = "Connect the wallet you want to trade from. You will sign a message to prove it is yours."; }
    else if (a && a.wrongChain) { tag.textContent = "Wrong network"; main.textContent = "Switch to Arbitrum"; text.textContent = "Wallet " + short(live.user) + " is connected, but on another network. GMX trades on Arbitrum."; }
    else if (!a) { tag.textContent = "Loading"; main.textContent = "Try again"; text.textContent = live.error || "Reading your wallet…"; }
    else { tag.textContent = "On · real funds"; text.textContent = "Wallet " + short(live.user) + " on Arbitrum: " + money(a.free) + " USDC and " + a.eth.toFixed(5) + " ETH for fees. Start the autopilot to get proposals."; }
    tag.className = "dk-tag" + (on ? " ap-on" : "");
  }
  function liveMain() {
    if (!live.user) { if (window.TesseraAuth) window.TesseraAuth.open(); return; }
    if (!window.ethereum) { lvMsg("No wallet found in this browser."); return; }
    var b = g("lvMain"); b.disabled = true; lvMsg("");
    var job = live.acct && live.acct.wrongChain ? GMX.switchChain(window.ethereum) : Promise.resolve();
    job.then(refreshLive).catch(function (e) { lvMsg(friendly(e)); }).then(function () { b.disabled = false; renderSetup(); render(); });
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
    g("apBalLabel").textContent = on ? "USDC in wallet" : "Paper balance";
    g("apLead").textContent = on ? "The agent watches the majors and proposes real trades on GMX from your own wallet. Nothing is sent until you approve" : "The agent watches the Elysium majors and opens and closes paper trades inside the limits you set";
    g("apHint").textContent = on ? "Limits are checked in code before a proposal is shown and again before an approved order is sent. Stop the autopilot to change them." : "Limits are checked in code before any order is placed, whatever the agent decides. Stop the autopilot to change them.";
    Array.prototype.forEach.call(document.querySelectorAll("[data-sym]"), function (el) { el.textContent = on ? el.dataset.sym : market(el.dataset.sym).sym; });
    if (on) { live.user = null; live.acct = null; syncUser(); renderSetup(); GMX.load().catch(function () { lvMsg("The wallet library could not be downloaded. Check your connection and reload."); }); }
    render(); pulse();
  }

  /* ---------- live mode: one check → one proposal ---------- */
  function checkLive(L) {
    if (proposal || working) return Promise.resolve(); // one proposal at a time
    return refreshLive().then(function () {
      if (!ready()) { stop("Stopped: live trading is not ready. " + (live.error || "")); return; }
      var a = live.acct, change = dayChange();
      if (change <= -L.stopPct) { stop("Stopped: your wallet and positions are down " + Math.abs(change).toFixed(2) + "% today, past your " + L.stopPct + "% limit."); return; }
      var pos = a.pos.filter(function (p) { return market(p.coin); }).map(function (p, i) {
        return { id: i + 1, coin: p.coin, side: p.side, size: p.size, entry: p.entry, margin: p.margin, lev: Math.max(1, Math.round(p.lev)), liq: p.liq, sl: p.sl || null };
      });
      return fetch("/api/desk", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "autopilot", live: true, limits: L, account: { bal: a.free, pos: pos } })
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { status: r.status, ok: r.ok, data: data }; });
      }).then(function (res) {
        if (!running || !isLive()) return;
        if (res.status === 503) { stop("Stopped: " + ((res.data && res.data.reply) || "the AI agent is not switched on for this site yet.")); return; }
        if (!res.ok) { log("err", (res.data && res.data.reply) || "The agent could not be reached, so this check was skipped."); return; }
        var d = res.data.decision || {};
        if (d.action === "close") { var hit = pos.filter(function (p) { return p.id === Number(d.position_id); })[0]; d.coin = hit && hit.coin; }
        propose(d, L);
      }).catch(function () { log("err", "The agent could not be reached, so this check was skipped."); });
    });
  }
  // Checks a decision against the limits, the wallet and GMX's price. Returns a plan, or a string saying why not.
  var MIN_MARGIN = 2; // USDC. GMX's own minimum is lower, but below this the fees outweigh the trade
  function plan(d, L) {
    var a = live.acct, mid = mark(d.coin);
    if (!GMX.MARKETS[d.coin] || !(mid > 0)) return "there is no GMX price for that market.";
    if (d.action === "close") {
      var p = a.pos.filter(function (x) { return x.coin === d.coin; })[0];
      if (!p) return "that position is no longer open.";
      if (!p.usdcCollateral) return "that position does not use USDC as margin, so close it on GMX.";
      return { action: "close", coin: d.coin, side: p.side, sizeUsd: p.sizeUsd, mid: mid, pos: p };
    }
    var side = d.side === "short" ? "short" : d.side === "long" ? "long" : null, dir = side === "long" ? 1 : -1;
    if (!market(d.coin) || !side || L.markets.indexOf(d.coin) < 0) return "the market or side is outside your limits.";
    if (a.pos.length >= L.maxPos) return "you are already at your maximum of " + L.maxPos + " open positions.";
    if (a.pos.some(function (x) { return x.coin === d.coin; })) return "there is already a position in " + d.coin + ".";
    var margin = Math.floor(Math.min(L.maxMargin, Number(d.margin) || 0) * 100) / 100, lev = Math.min(L.maxLev, Math.max(1, Math.round(Number(d.leverage) || 1)));
    var sl = Number(d.stop_loss) || 0, tp = Number(d.take_profit) || 0;
    if (!(margin >= MIN_MARGIN)) return "the margin is below " + money(MIN_MARGIN) + ".";
    if (margin > a.free) return "there is not enough USDC in your wallet (" + money(a.free) + ").";
    if (!(a.eth > 0.0002)) return "your wallet needs a little ETH on Arbitrum for fees.";
    if (!(sl > 0) || (sl - mid) * dir >= 0) return "the stop loss is missing or on the wrong side of the price.";
    if (Math.abs(mid - sl) / mid * lev >= 0.8) return "the stop loss is too far away for " + lev + "× leverage: the position would be liquidated first.";
    if (tp && (tp - mid) * dir <= 0) tp = 0;
    var sizeUsd = margin * lev;
    return { action: "open", coin: d.coin, side: side, lev: lev, margin: margin, sizeUsd: sizeUsd, mid: mid, sl: sl, tp: tp, loss: Math.abs(mid - sl) / mid * sizeUsd };
  }
  function propose(d, L) {
    if (!d || !d.action || d.action === "hold") return log("hold", (d && d.reason) || "Held.");
    if (d.action !== "open" && d.action !== "close") return log("err", "The agent returned something this page does not understand, so nothing was proposed.");
    var pl = plan(d, L);
    if (typeof pl === "string") return log("err", "Not proposed: " + pl);
    proposal = { d: d, L: L, until: Date.now() + 90000 };
    var rows = pl.action === "open"
      ? [["Action", "Open " + pl.side], ["Market", pl.coin + "/USD on GMX"], ["Position size", money(pl.sizeUsd)], ["Margin from wallet", money(pl.margin) + " USDC at " + pl.lev + "×"],
         ["Price now", px(pl.mid)], ["Stop loss", px(pl.sl)], ["Take profit", pl.tp ? px(pl.tp) : "none"], ["Loss if stopped", "about " + money(pl.loss) + " plus fees"]]
      : [["Action", "Close " + pl.side], ["Market", pl.coin + "/USD on GMX"], ["Position size", money(pl.sizeUsd)], ["Price now", px(pl.mid)]];
    var dl = g("lvPropDl"); dl.textContent = "";
    rows.forEach(function (r) {
      var w = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = r[0]; dd.textContent = r[1]; w.appendChild(dt); w.appendChild(dd); dl.appendChild(w);
    });
    g("lvPropTitle").textContent = "The agent proposes a real order";
    g("lvPropWhy").textContent = "Why: " + (d.reason || "no reason given");
    g("lvPropMsg").textContent = ""; g("lvApprove").disabled = false; g("lvSkip").disabled = false;
    g("lvProp").hidden = false;
    log("prop", "Proposed: " + (pl.action === "open" ? "open " + pl.side + " " + pl.coin + " " + pl.lev + "×, " + money(pl.sizeUsd) : "close " + pl.side + " " + pl.coin) + ". Waiting for you.");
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
  function sendOpen(pl, reason, say) {
    return GMX.open(window.ethereum, { account: live.user, coin: pl.coin, isLong: pl.side === "long", margin: pl.margin, lev: pl.lev, sl: pl.sl, tp: pl.tp,
      allowance: (state.limits ? state.limits.maxMargin * state.limits.maxPos : pl.margin) }, say).then(function (res) {
      log("open", "Order sent to GMX: " + pl.side + " " + pl.coin + " " + pl.lev + "×, " + money(pl.sizeUsd) + ", stop loss " + px(pl.sl) + (pl.tp ? ", take profit " + px(pl.tp) : "") + " (transaction " + res.hash.slice(0, 10) + "…).");
      if (reason) log("info", "Why: " + reason);
      say("Waiting for GMX to execute the order…");
      return GMX.waitFor(live.user, pl.coin, true, 60000).then(function (seen) {
        if (seen) log("info", "GMX executed the order. The " + pl.coin + " position is open with its stop loss.");
        else log("err", "GMX has not shown the " + pl.coin + " position after a minute. It may still execute, or GMX cancelled it and returned your USDC. Its stop-loss order may still be listed on GMX: check and cancel it there.");
      });
    });
  }
  function sendClose(pl, why, say) {
    return GMX.close(window.ethereum, live.user, pl.pos, say).then(function (res) {
      log("close", "Close sent to GMX: " + pl.side + " " + pl.coin + " (" + why + ", transaction " + res.hash.slice(0, 10) + "…).");
      say("Waiting for GMX to execute the close…");
      return GMX.waitFor(live.user, pl.coin, false, 60000).then(function (gone) {
        if (gone) log("info", "GMX closed the " + pl.coin + " position. The USDC is back in your wallet.");
        else log("err", "GMX still shows the " + pl.coin + " position after a minute. Check on GMX.");
      });
    });
  }
  function approve() {
    if (!proposal || working || !ready()) return;
    var d = proposal.d, L = proposal.L, out = g("lvPropMsg"), say = function (t) { out.textContent = t; };
    working = true; g("lvApprove").disabled = true; g("lvSkip").disabled = true; g("lvPropTime").textContent = "Sending";
    say("Checking the price again…");
    refreshLive().then(function () {
      if (!ready()) throw new Error("Not sent: " + (live.error || "your wallet is not ready."));
      var pl = plan(d, L); // prices and the wallet may have moved since the proposal was shown
      if (typeof pl === "string") throw new Error("Not sent: " + pl);
      return pl.action === "close" ? sendClose(pl, "approved by you", say) : sendOpen(pl, d.reason, say);
    }).catch(function (e) {
      var msg = friendly(e);
      log("err", /^Not sent/.test(msg) ? msg : "Order not sent: " + msg);
    }).then(function () {
      working = false; clearProposal();
      return refreshLive();
    }).then(function () { renderSetup(); render(); });
  }
  function closeLive(coin, why) {
    if (working || !ready()) return;
    working = true;
    refreshLive().then(function () {
      if (!ready()) throw new Error(live.error || "your wallet is not ready.");
      var pl = plan({ action: "close", coin: coin }, state.limits || readLimits());
      if (typeof pl === "string") throw new Error(pl);
      toast("Confirm the close in your wallet.");
      return sendClose(pl, why, function () {});
    }).catch(function (e) { log("err", "Close not sent: " + friendly(e)); toast("Close not sent: " + friendly(e)); })
      .then(function () { working = false; return refreshLive(); }).then(function () { renderSetup(); render(); });
  }

  /* ---------- start / stop ---------- */
  function setStatus(text, cls) {
    var el = g("apStatus"); el.textContent = text; el.className = "dk-tag" + (cls ? " " + cls : "");
    var b = g("apToggle"); b.textContent = running ? "Stop autopilot" : "Start autopilot"; b.setAttribute("aria-pressed", String(running));
  }
  function start() {
    var L = readLimits();
    if (!L.markets.length) return toast("Pick at least one market.");
    if (isLive() && !ready()) return toast("Connect your wallet on Arbitrum first.");
    state.limits = L; saveState(); writeLimits(L);
    running = true; lockLimits(true);
    setStatus("Running · every " + L.every + " min", "ap-on");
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
