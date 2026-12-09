/* Tessera Desk — chat with the agent. One widget for both pages:
   mode "ask" (perps questions, on Desk) and mode "code" (coding help, on Agent).
   Replies are shown as plain text; fenced code becomes a code block with a Copy button and, on the Agent page, a Run button for HTML and JavaScript. */
window.TesseraChat = (function () {
  "use strict";

  /* ---------- running code (Agent page) ----------
     HTML and JavaScript from a reply can be run in a preview. The code runs inside a sandboxed frame (sandbox-run.html):
     a separate, locked box with no access to this site, the sign-in, the wallet or anything saved in the browser. */
  var CONSOLE = '<!doctype html><meta charset="utf-8"><style>body{font:13px/1.5 ui-monospace,Menlo,monospace;margin:12px;background:#0b0b0b;color:#eee;white-space:pre-wrap;word-break:break-word}.e{color:#ff9a9a}.n{color:#8a8a8a}</style><body><script>(function(){function show(a,c){var d=document.createElement("div");if(c)d.className=c;d.textContent=Array.prototype.map.call(a,function(x){try{return typeof x==="string"?x:JSON.stringify(x,null,2)}catch(e){return String(x)}}).join(" ");document.body.appendChild(d)}["log","info","warn","debug"].forEach(function(k){console[k]=function(){show(arguments)}});console.error=function(){show(arguments,"e")};window.alert=function(m){show(["alert: "+m])};addEventListener("error",function(e){show([e.message||"Error"],"e")});addEventListener("unhandledrejection",function(e){show([String(e.reason)],"e")});addEventListener("load",function(){setTimeout(function(){if(document.body.children.length<2)show(["The code ran and printed nothing. Use console.log to show a value."],"n")},300)})})();<\/script>';
  var safeJs = function (s) { return String(s).replace(/<\/script/gi, "<\\/script"); };
  function kind(lang, body) {
    lang = String(lang || "").toLowerCase();
    if (/^(html|htm|xhtml|svg)$/.test(lang) || /^\s*(<!doctype html|<html[\s>])/i.test(body)) return "html";
    if (/^(js|javascript|mjs)$/.test(lang)) return "js";
    return "";
  }
  // The page to run: an HTML block is run with the CSS and JavaScript blocks of the same reply added to it.
  function page(block, all) {
    if (block.kind === "js") return CONSOLE + "<script>" + safeJs(block.body) + "<\/script>";
    var html = block.body, css = "", js = "";
    all.forEach(function (b) {
      if (b === block) return;
      if (b.lang === "css") css += "<style>" + b.body.replace(/<\/style/gi, "") + "</style>";
      else if (b.kind === "js") js += "<script>" + safeJs(b.body) + "<\/script>";
    });
    if (css) html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, function () { return css + "</head>"; }) : css + html;
    if (js) html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, function () { return js + "</body>"; }) : html + js;
    return html;
  }
  function preview(after, html, btn) {
    var old = after.nextSibling;
    if (old && old.className === "ag-run") old.remove();
    var box = document.createElement("div"); box.className = "ag-run";
    var bar = document.createElement("div"); bar.className = "ag-lang";
    var name = document.createElement("span"); name.textContent = "Preview";
    var close = document.createElement("button"); close.type = "button"; close.textContent = "Close";
    var note = document.createElement("p"); note.className = "ag-run-note"; note.textContent = "Starting…";
    var frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts"); // scripts may run, but in a separate origin: no access to this site
    frame.setAttribute("title", "Preview of the code above");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.src = "/sandbox-run";
    function ready(e) {
      if (e.source !== frame.contentWindow || !e.data || e.data.t !== "tessera-run-ready") return;
      window.removeEventListener("message", ready); clearTimeout(timer); note.remove();
      frame.contentWindow.postMessage({ t: "tessera-run", html: html }, "*");
    }
    var timer = setTimeout(function () { window.removeEventListener("message", ready); note.textContent = "The preview could not start. Reload the page and try again."; }, 8000);
    window.addEventListener("message", ready);
    close.addEventListener("click", function () { window.removeEventListener("message", ready); clearTimeout(timer); box.remove(); btn.textContent = "Run"; });
    bar.appendChild(name); bar.appendChild(close);
    box.appendChild(bar); box.appendChild(note); box.appendChild(frame);
    after.parentNode.insertBefore(box, after.nextSibling);
    btn.textContent = "Run again";
  }

  /* Build a reply from text. Everything is inserted as text nodes, never as HTML. */
  function render(el, text, canRun) {
    el.textContent = "";
    var blocks = [];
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
      bar.appendChild(name);
      var pre = document.createElement("pre"), code = document.createElement("code");
      var block = { lang: lang.toLowerCase(), body: body, kind: kind(lang, body) };
      blocks.push(block);
      if (canRun && block.kind) {
        var tools = document.createElement("span"); tools.className = "ag-tools";
        var run = document.createElement("button"); run.type = "button"; run.textContent = "Run";
        run.addEventListener("click", function () { preview(pre, page(block, blocks), run); });
        tools.appendChild(run); tools.appendChild(copy); bar.appendChild(tools);
      } else bar.appendChild(copy);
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
        if (res.ok && reply) { render(wait, reply, !!o.run); history.push({ role: "assistant", content: reply }); }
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
