/* Tessera Desk — chat with the agent. One widget for both pages:
   mode "ask" (perps questions, on Desk) and mode "code" (coding help, on Agent).
   Replies are shown as plain text; fenced code becomes a code block with a Copy button. */
window.TesseraChat = (function () {
  "use strict";

  /* Build a reply from text. Everything is inserted as text nodes, never as HTML. */
  function render(el, text) {
    el.textContent = "";
    var parts = String(text).split(/```/);
    parts.forEach(function (part, i) {
      if (i % 2 === 0) {
        var prose = i === 0 ? part.replace(/\s+$/, "") : part.replace(/^\n+|\s+$/g, "");
        if (prose) el.appendChild(document.createTextNode(prose));
        return;
      }
      var nl = part.indexOf("\n"), lang = nl > -1 ? part.slice(0, nl).trim() : "", body = nl > -1 ? part.slice(nl + 1) : part;
      if (lang.length > 20 || /\s/.test(lang)) { body = part; lang = ""; }
      body = body.replace(/\n$/, "");
      var bar = document.createElement("div"); bar.className = "ag-lang";
      var name = document.createElement("span"); name.textContent = lang || "code";
      var copy = document.createElement("button"); copy.type = "button"; copy.textContent = "Copy";
      copy.addEventListener("click", function () {
        var done = function (ok) { copy.textContent = ok ? "Copied" : "Copy failed"; setTimeout(function () { copy.textContent = "Copy"; }, 1600); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(body).then(function () { done(true); }, function () { done(false); });
        else done(false);
      });
      bar.appendChild(name); bar.appendChild(copy);
      var pre = document.createElement("pre"), code = document.createElement("code");
      code.textContent = body; pre.appendChild(code);
      el.appendChild(bar); el.appendChild(pre);
    });
  }

  function mount(o) {
    var log = o.log, form = o.form, input = o.input, send = o.send, chips = o.chips;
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
      busy = true; send.disabled = true; if (chips) chips.hidden = true; input.value = "";
      msg("ag-user", text);
      history.push({ role: "user", content: text });
      var wait = msg("ag-ai ag-wait", "Thinking");

      var ctrl = typeof AbortController === "function" ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 70000);
      var A = window.TesseraAuth;
      (A && A.token ? A.token() : Promise.resolve(null)).then(function (token) {
        if (!token) { if (A && !A.user()) A.open(); throw { signIn: true }; }
        return fetch("/api/desk", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + token },
          body: JSON.stringify({ mode: o.mode, messages: history.slice(-12) }),
          signal: ctrl ? ctrl.signal : undefined
        });
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { ok: r.ok, data: data }; });
      }).then(function (res) {
        var reply = res.data && res.data.reply;
        wait.className = "ag-msg ag-ai" + (res.ok ? "" : " ag-err");
        if (res.ok && reply) { render(wait, reply); history.push({ role: "assistant", content: reply }); }
        else { wait.textContent = reply || "The agent could not be reached. Please try again."; history.pop(); }
      }).catch(function (e) {
        wait.className = "ag-msg ag-ai ag-err";
        wait.textContent = e && e.signIn ? "Sign in to use the agent, then send your message again." : "The agent could not be reached. Please try again.";
        history.pop();
      }).then(function () {
        clearTimeout(timer);
        wait.scrollIntoView({ block: "nearest" });
        busy = false; send.disabled = false;
      });
    }

    form.addEventListener("submit", function (e) { e.preventDefault(); ask(input.value); });
    if (input.tagName === "TEXTAREA") {
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
      });
    }
    if (chips) Array.prototype.forEach.call(chips.querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () { ask(b.textContent); });
    });
    return { ask: ask };
  }

  return { mount: mount, render: render };
})();
