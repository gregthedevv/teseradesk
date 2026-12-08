/* Tessera Desk — autopilot on the Desk page.
   On each check the page sends the paper account and your limits to the agent (/api/desk, mode "autopilot"),
   gets back one decision (open, close or hold), checks it against your limits again here, and only then
   applies it to the paper account. It runs only while this page is open and visible. No funds move. */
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

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && typeof s === "object") return { limits: s.limits || null, log: Array.isArray(s.log) ? s.log.slice(0, 60) : [], day: s.day || null };
    } catch (e) {}
    return { limits: null, log: [], day: null };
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
  var LABEL = { open: "Open", close: "Close", hold: "Hold", stop: "Stop", err: "Skip", info: "Info" };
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
    var eq = Paper.equity(acct, mark);
    if (!state.day || state.day.date !== today()) { state.day = { date: today(), equity: eq }; saveState(); }
    return state.day.equity ? (eq / state.day.equity - 1) * 100 : 0;
  }
  function render() {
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

  /* ---------- prices and triggers (no AI involved) ---------- */
  function prices() {
    return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (res) {
        res[0].universe.forEach(function (u, i) { if (market(u.name)) { var m = +res[1][i].markPx; if (m > 0) marks[u.name] = m; } });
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
    if (document.hidden || busy) return;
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

  /* ---------- start / stop ---------- */
  function setStatus(text, cls) {
    var el = g("apStatus"); el.textContent = text; el.className = "dk-tag" + (cls ? " " + cls : "");
    var b = g("apToggle"); b.textContent = running ? "Stop autopilot" : "Start autopilot"; b.setAttribute("aria-pressed", String(running));
  }
  function start() {
    var L = readLimits();
    if (!L.markets.length) return toast("Pick at least one market.");
    state.limits = L; saveState(); writeLimits(L);
    running = true; lockLimits(true);
    setStatus("Running · every " + L.every + " min", "ap-on");
    log("info", "Autopilot started. Max " + money(L.maxMargin) + " margin, " + L.maxLev + "× leverage, " + L.maxPos + " positions, stop at −" + L.stopPct + "% for the day.");
    clearInterval(timer); timer = setInterval(check, L.every * 60000);
    check();
  }
  function stop(reason) {
    running = false; clearInterval(timer); lockLimits(false);
    setStatus(reason ? "Stopped" : "Off", reason ? "ap-stopped" : "");
    log("stop", reason || "Autopilot stopped by you. Open positions stay open.");
  }

  /* ---------- wiring ---------- */
  g("apToggle").addEventListener("click", function () { if (running) stop(); else start(); });
  g("apLev").addEventListener("input", function () { g("apLevO").textContent = g("apLev").value + "×"; });
  g("apForm").addEventListener("submit", function (e) { e.preventDefault(); });
  g("apPosRows").addEventListener("click", function (e) {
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

  writeLimits(state.limits);
  g("apLevO").textContent = g("apLev").value + "×";
  setStatus("Off", "");
  renderLog(); render(); pulse();
  setInterval(pulse, 10000);

  window.TesseraChat.mount({ mode: "ask", log: g("agLog"), form: g("agForm"), input: g("agIn"), send: g("agSend"), chips: g("agChips") });
})();
