/* Tessera Desk — AI desk page. Sends the conversation to /api/desk and shows the reply.
   The four prices at the top come straight from Hyperliquid's public info API. */
(function () {
  "use strict";

  var g = function (id) { return document.getElementById(id); };
  var log = g("agLog"), form = g("agForm"), input = g("agIn"), send = g("agSend"), chips = g("agChips");
  var history = [], busy = false;

  function msg(cls, text) {
    var d = document.createElement("div");
    d.className = "ag-msg " + cls;
    d.textContent = text;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }

  function ask(text) {
    text = String(text || "").trim();
    if (!text || busy) return;
    busy = true; send.disabled = true; chips.hidden = true; input.value = "";
    msg("ag-user", text);
    history.push({ role: "user", content: text });
    var wait = msg("ag-ai ag-wait", "Thinking");

    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 60000);
    fetch("/api/desk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.slice(-10) }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) { return { ok: r.ok, data: data }; });
    }).then(function (res) {
      var reply = res.data && res.data.reply;
      wait.className = "ag-msg ag-ai" + (res.ok ? "" : " ag-err");
      wait.textContent = reply || (res.ok ? "Sorry, no answer." : "The agent could not be reached. Please try again.");
      if (res.ok && reply) history.push({ role: "assistant", content: reply }); else history.pop();
    }).catch(function () {
      wait.className = "ag-msg ag-ai ag-err";
      wait.textContent = "The agent could not be reached. Please try again.";
      history.pop();
    }).then(function () {
      clearTimeout(timer);
      log.scrollTop = log.scrollHeight;
      busy = false; send.disabled = false;
    });
  }

  form.addEventListener("submit", function (e) { e.preventDefault(); ask(input.value); });
  Array.prototype.forEach.call(chips.querySelectorAll("button"), function (b) {
    b.addEventListener("click", function () { ask(b.textContent); });
  });

  /* live prices in the header strip */
  var ids = { HYPE: "agHype", BTC: "agBtc", ETH: "agEth", SOL: "agSol" };
  function px(v) {
    if (v == null || !isFinite(v)) return "—";
    return "$" + (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(v >= 100 ? 2 : 3) : v.toPrecision(4));
  }
  function prices() {
    fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (res) {
        res[0].universe.forEach(function (u, i) { if (ids[u.name]) g(ids[u.name]).textContent = px(+res[1][i].markPx); });
      })
      .catch(function () {});
  }
  prices();
  setInterval(function () { if (!document.hidden) prices(); }, 10000);
})();
