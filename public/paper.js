/* Tessera Desk — the paper account shared by Markets (by hand) and Desk (autopilot).
   Everything lives in this browser's storage. No funds move. */
window.TesseraPaper = (function () {
  "use strict";
  var KEY = "tessera-paper-v1", OLD_KEY = "inkbot-paper-v1";
  var FEE = 0.00045, MMR = 0.5; // liquidation estimate: loss reaches most of the initial margin
  var START = 10000;

  function read(key) {
    try {
      var a = JSON.parse(localStorage.getItem(key));
      if (a && Array.isArray(a.pos) && isFinite(a.bal)) return a;
    } catch (e) {}
    return null;
  }
  function load() {
    var a = read(KEY) || read(OLD_KEY) || { bal: START, pos: [] };
    a.pos.forEach(function (p) { if (p && p.coin) p.sym = p.coin; }); // positions saved under the old market names
    return a;
  }
  function save(acct) { try { localStorage.setItem(KEY, JSON.stringify(acct)); } catch (e) {} }
  function fresh() { return { bal: START, pos: [] }; }

  /* numbers for an order at the given mark price, or null if it cannot be priced */
  function calc(mark, margin, lev, side) {
    if (!(margin > 0) || !(mark > 0) || !(lev >= 1)) return null;
    var notional = margin * lev, dir = side === "long" ? 1 : -1;
    return { margin: margin, lev: lev, notional: notional, size: notional / mark, entry: mark,
      liq: mark * (1 - dir * (1 / lev) * (1 - MMR * 0.2)), fee: notional * FEE };
  }

  /* open a position; returns it, or a string saying why it was refused */
  function open(acct, market, side, c, tp, sl, by) {
    if (!c) return "Prices are still loading.";
    if (c.margin + c.fee > acct.bal) return "Not enough paper balance for this order.";
    var dir = side === "long" ? 1 : -1;
    if (tp && (tp - c.entry) * dir <= 0) return "Take profit must be " + (side === "long" ? "above" : "below") + " the entry price.";
    if (sl && (sl - c.entry) * dir >= 0) return "Stop loss must be " + (side === "long" ? "below" : "above") + " the entry price.";
    acct.bal -= c.margin + c.fee;
    var p = { id: Date.now(), coin: market.coin, sym: market.sym, side: side, size: c.size, entry: c.entry, margin: c.margin, lev: c.lev, liq: c.liq, tp: tp || null, sl: sl || null };
    if (by) p.by = by;
    acct.pos.unshift(p);
    return p;
  }

  function pnl(p, mark) { return mark ? (mark - p.entry) * p.size * (p.side === "long" ? 1 : -1) : 0; }

  /* close a position at the given mark; returns { p, pnl } or null */
  function close(acct, id, mark) {
    for (var i = 0; i < acct.pos.length; i++) {
      if (acct.pos[i].id !== id) continue;
      var p = acct.pos[i], m = mark || p.entry, v = pnl(p, m);
      acct.bal += Math.max(0, p.margin + v - p.size * m * FEE);
      acct.pos.splice(i, 1);
      return { p: p, pnl: v };
    }
    return null;
  }

  /* positions that hit liquidation, take profit or stop loss at current marks */
  function triggers(acct, markOf) {
    var out = [];
    acct.pos.forEach(function (p) {
      var m = markOf(p.coin); if (!m) return;
      var dir = p.side === "long" ? 1 : -1;
      if ((m - p.liq) * dir <= 0) out.push({ id: p.id, why: "liquidated" });
      else if (p.tp && (m - p.tp) * dir >= 0) out.push({ id: p.id, why: "take profit" });
      else if (p.sl && (m - p.sl) * dir <= 0) out.push({ id: p.id, why: "stop loss" });
    });
    return out;
  }

  /* free balance plus what every open position would return if closed now */
  function equity(acct, markOf) {
    return acct.pos.reduce(function (sum, p) { return sum + Math.max(0, p.margin + pnl(p, markOf(p.coin) || p.entry)); }, acct.bal);
  }

  return { KEY: KEY, FEE: FEE, START: START, load: load, save: save, fresh: fresh, calc: calc, open: open, pnl: pnl, close: close, triggers: triggers, equity: equity };
})();
