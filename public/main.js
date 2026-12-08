(function () {
  "use strict";

  var reduceMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Count-up stats ---------- */
  var values = Array.prototype.slice.call(document.querySelectorAll(".stat-value[data-target]"));

  function format(el, n) {
    var decimals = parseInt(el.dataset.decimals || "0", 10);
    return n.toFixed(decimals) + (el.dataset.suffix || "");
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function countUp(el, i) {
    var target = parseFloat(el.dataset.target);
    if (reduceMotion) {
      el.textContent = format(el, target);
      return;
    }
    var duration = 1500 + i * 80;
    var offset = 480 + i * 90;

    setTimeout(function () {
      var start = null;
      function frame(now) {
        if (start === null) start = now;
        var t = Math.min((now - start) / duration, 1);
        el.textContent = format(el, target * easeOutCubic(t));
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          el.textContent = format(el, target);
        }
      }
      requestAnimationFrame(frame);
    }, offset);
  }

  if ("IntersectionObserver" in window) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          observer.unobserve(entry.target);
          countUp(entry.target, values.indexOf(entry.target));
        });
      },
      { threshold: 0.25 }
    );
    values.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    values.forEach(countUp);
  }

  /* ---------- Mobile menu ---------- */
  var burger = document.querySelector(".burger");
  var overlay = document.querySelector(".overlay");
  var menu = document.querySelector(".mobile-menu");

  function setMenu(open) {
    burger.setAttribute("aria-expanded", String(open));
    burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    overlay.hidden = !open;
    menu.hidden = !open;
    document.body.classList.toggle("menu-open", open);
  }

  function isOpen() {
    return burger.getAttribute("aria-expanded") === "true";
  }

  burger.addEventListener("click", function () {
    setMenu(!isOpen());
  });

  overlay.addEventListener("click", function () {
    setMenu(false);
  });

  menu.addEventListener("click", function (event) {
    if (event.target.closest("a")) setMenu(false);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && isOpen()) {
      setMenu(false);
      burger.focus();
    }
  });

  window.addEventListener("resize", function () {
    if (window.innerWidth > 720 && isOpen()) setMenu(false);
  });

  /* ---------- Reveal sections on scroll ---------- */
  var revealEls = Array.prototype.slice.call(document.querySelectorAll(".rv"));
  if ("IntersectionObserver" in window && !reduceMotion) {
    var revealer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          revealer.unobserve(entry.target);
          entry.target.classList.add("in");
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }
    );
    revealEls.forEach(function (el) { revealer.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("in"); });
  }

  /* ---------- Live markets: Elysium perps, read from Hyperliquid's public info API ----------
     Same source and market list as the desk in /app. Nothing here is generated. */
  (function () {
    var cv = document.getElementById("odFlow");
    var flow = !!(cv && cv.getContext); // the particle stream is optional
    if (!document.getElementById("odStats")) return;
    var $ = function (id) { return document.getElementById(id); };
    var R = function (a, b) { return a + Math.random() * (b - a); };
    var HL = "https://api.hyperliquid.xyz/info";
    var MARKETS = [
      { coin: "HYPE", sym: "HYPE" },
      { coin: "BTC", sym: "UBTC" },
      { coin: "ETH", sym: "UETH" },
      { coin: "SOL", sym: "USOL" }
    ];
    var ctx = {}, visible = false, loaded = false, feedAt = 0;

    /* particle stream (decorative) */
    var cx = flow ? cv.getContext("2d") : null, W = 0, H = 0, ps = [];
    var shades = [255, 225, 195, 165, 135, 110];
    function size() {
      var d = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * d; cv.height = H * d;
      cx.setTransform(d, 0, 0, d, 0, 0);
      cx.fillStyle = "#000"; cx.fillRect(0, 0, W, H);
    }
    function spawn(p, fresh) {
      p.lane = Math.floor(R(0, 6)); p.t = fresh ? R(0, 1) : 0; p.v = R(0.0016, 0.0048);
      p.o = R(-1, 1); p.ph = R(0, 6.28); p.s = R(0.8, 2.1);
      return p;
    }
    function init() { ps = []; var n = W < 520 ? 900 : 1700; for (var i = 0; i < n; i++) ps.push(spawn({}, true)); }
    function draw(now) {
      cx.globalCompositeOperation = "source-over";
      cx.fillStyle = "rgba(0,0,0,.2)"; cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = "lighter";
      var cy = H * 0.56, top = H * 0.3, span = H * 0.62;
      for (var i = 0; i < ps.length; i++) {
        var p = ps[i];
        p.t += p.v; if (p.t > 1) spawn(p, false);
        var e = p.t * p.t * (3 - 2 * p.t), ly = top + span * (p.lane / 5);
        var spread = (1 - e) * 26 + 2;
        var x = p.t * W * 1.02;
        var y = ly + (cy - ly) * e + p.o * spread + Math.sin(p.ph + now * 0.0012 + p.t * 9) * spread * 0.35;
        var g = shades[p.lane], w = e * e, v = (g + (255 - g) * w) | 0;
        cx.fillStyle = "rgba(" + v + "," + v + "," + v + "," + (0.35 + 0.5 * e) + ")";
        cx.fillRect(x, y, p.s + e * 1.5, p.s * 0.8);
      }
    }
    function loop(now) { if (visible) draw(now); requestAnimationFrame(loop); }
    function still() { for (var i = 0; i < 40; i++) draw(i * 16); }

    /* formatting */
    function fin(v) { return v != null && isFinite(v); }
    function price(v) {
      if (!fin(v)) return "—";
      return "$" + (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(v >= 100 ? 2 : 3) : v.toPrecision(4));
    }
    function pct(v, d) { return fin(v) ? (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d == null ? 2 : d) + "%" : "—"; }
    function usd(v) {
      if (!fin(v)) return "—";
      return "$" + (v >= 1e9 ? (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? (v / 1e3).toFixed(0) + "K" : v.toFixed(0));
    }
    function chg(c) { var x = ctx[c]; return x && x.prev ? (x.mark / x.prev - 1) * 100 : null; }
    function fund(c) { var x = ctx[c]; return x && fin(x.fund) ? x.fund * 100 : null; }

    /* build the panels once */
    var statsEl = $("odStats"), ro = $("odRoster"), heat = $("odHeat"), log = $("odLog"), foot = $("odFoot");
    var statB = {}, statS = {}, bar = {}, pill = {}, cells = {};
    MARKETS.forEach(function (m) {
      var d = document.createElement("div");
      d.className = "od-panel od-stat";
      d.innerHTML = "<h3>" + m.sym + "-PERP</h3><b>—</b><small>24h —</small>";
      statsEl.appendChild(d);
      statB[m.coin] = d.querySelector("b"); statS[m.coin] = d.querySelector("small");

      var li = document.createElement("li");
      li.innerHTML = "<span>" + m.sym + '</span><span class="od-bar"><i style="width:0"></i></span><span class="od-pill">—</span>';
      ro.appendChild(li);
      bar[m.coin] = li.querySelector("i"); pill[m.coin] = li.querySelector(".od-pill");
    });
    /* short-window moves come from the prices this page has collected; each mark is kept for ~2 minutes */
    var hist = {};
    function remember(coin, mark, t) {
      var h = hist[coin] || (hist[coin] = []);
      h.push({ t: t, m: mark });
      while (h.length && t - h[0].t > 130000) h.shift();
    }
    function since(ms) {
      return function (coin) {
        var h = hist[coin], x = ctx[coin];
        if (!h || !x) return null;
        var want = Date.now() - ms, ref = null;
        for (var i = 0; i < h.length; i++) { if (h[i].t <= want + 1500) ref = h[i]; else break; }
        return ref && Date.now() - ref.t < ms * 2.2 ? (x.mark / ref.m - 1) * 100 : null; // null until enough history
      };
    }
    var rows = [["10s", since(10000), 0.04, 3], ["1m", since(60000), 0.15, 3], ["24h", chg, 6, 2], ["funding", fund, 0.01, 4]];
    heat.appendChild(document.createElement("span"));
    MARKETS.forEach(function (m) { var s = document.createElement("span"); s.className = "od-h"; s.textContent = m.sym; heat.appendChild(s); });
    rows.forEach(function (r) {
      var s = document.createElement("span"); s.textContent = r[0]; heat.appendChild(s);
      MARKETS.forEach(function (m) {
        var c = document.createElement("span"); c.className = "od-c"; c.textContent = "\u2014"; heat.appendChild(c);
        cells[r[0] + m.coin] = c;
      });
    });
    log.textContent = "Waiting for prices…";

    /* paint everything from the latest numbers */
    function render() {
      var best = null, worst = null;
      MARKETS.forEach(function (m) {
        var x = ctx[m.coin], c = chg(m.coin);
        if (!x) return;
        statB[m.coin].textContent = price(x.mark);
        statS[m.coin].textContent = "24h " + pct(c);
        bar[m.coin].style.width = Math.min(100, Math.abs(c || 0) * 10) + "%";
        pill[m.coin].textContent = pct(c);
        pill[m.coin].className = "od-pill" + (c > 0 ? " od-on" : c < 0 ? " od-hold" : "");
        if (fin(c) && (!best || c > best.c)) best = { m: m, c: c };
        if (fin(c) && (!worst || c < worst.c)) worst = { m: m, c: c };
        rows.forEach(function (r) {
          var v = r[1](m.coin), el = cells[r[0] + m.coin];
          if (!fin(v)) { el.style.background = "#1f1f1f"; el.style.color = ""; el.textContent = "\u2014"; return; }
          var a = Math.min(1, Math.abs(v) / r[2]), al = 0.2 + a * 0.8, text = pct(v, r[3]);
          el.style.background = a < 0.03 ? "#1f1f1f"
            : v > 0 ? "rgba(255,255,255," + al.toFixed(2) + ")"
            : "repeating-linear-gradient(45deg, rgba(154,154,154," + (al * 0.55).toFixed(2) + ") 0 2px, #000 2px 5px)";
          el.style.color = v > 0 && a >= 0.03 && al > 0.5 ? "#000" : "#fff";
          if (el.textContent !== text) {
            el.textContent = text;
            if (!reduceMotion) { el.classList.remove("od-tick"); void el.offsetWidth; el.classList.add("od-tick"); }
          }
        });
      });
      if (flow && best) $("odTag1").textContent = best.m.sym + "-PERP · " + price(ctx[best.m.coin].mark) + " · " + pct(best.c);
      if (flow && worst && worst.m !== best.m) $("odTag2").textContent = worst.m.sym + "-PERP · " + price(ctx[worst.m.coin].mark) + " · " + pct(worst.c);
    }

    /* feed: one line per market per update */
    function feed() {
      if (!loaded) { log.textContent = ""; loaded = true; }
      var t = new Date().toTimeString().slice(0, 8);
      var m = MARKETS[feedAt++ % MARKETS.length], x = ctx[m.coin];
      if (!x) return;
      var d = document.createElement("div");
      d.innerHTML = '<span class="od-t">' + t + '</span>  <span class="od-r">' + (m.sym + "-PERP   ").slice(0, 10) + "</span>mark " + price(x.mark) +
        " · 24h " + pct(chg(m.coin)) + " · funding " + pct(fund(m.coin), 4) + " · OI " + usd(x.oi) + " · vol " + usd(x.vol);
      log.appendChild(d);
      while (log.children.length > 13) log.firstChild.remove();
    }

    function refresh() {
      return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (res) {
          var meta = res[0], ctxs = res[1];
          meta.universe.forEach(function (u, i) {
            if (!MARKETS.some(function (m) { return m.coin === u.name; })) return;
            var c = ctxs[i];
            ctx[u.name] = { mark: +c.markPx, oracle: +c.oraclePx, prev: +c.prevDayPx, vol: +c.dayNtlVlm, oi: +c.openInterest * +c.markPx, fund: +c.funding };
            remember(u.name, +c.markPx, Date.now());
          });
          var first = !loaded;
          render(); feed(); tabTick();
          if (first) { feed(); feed(); feed(); }
          foot.textContent = "Live prices, funding, open interest and volume from Hyperliquid. The desk itself runs in paper mode.";
        })
        .catch(function () {
          if (!Object.keys(ctx).length) {
            log.textContent = "Prices are not available right now.";
            foot.textContent = "Prices are not available right now.";
          }
        });
    }

    /* ---------- tablet: a live one-minute candle chart, switching between the four markets ---------- */
    var tabSvg = document.getElementById("tabChart"), tabSym = $("tabSym"), tabPx = $("tabPx");
    var candles = {}, tabAt = 0, SHOWN = 34;
    function loadCandles(m) {
      var now = Date.now();
      return fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin: m.coin, interval: "1m", startTime: now - 45 * 60000, endTime: now } }) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (rows) {
          var list = rows.map(function (k) { return { t: +k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c }; })
            .filter(function (k) { return k.t > 0 && k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0; });
          if (list.length >= 5) candles[m.coin] = list.slice(-SHOWN);
        })
        .catch(function () {});
    }
    /* fold the newest mark price into each market's last candle, opening a new candle every minute */
    function tabTick() {
      var now = Date.now(), minute = Math.floor(now / 60000) * 60000;
      MARKETS.forEach(function (m) {
        var list = candles[m.coin], x = ctx[m.coin];
        if (!list || !x || !(x.mark > 0)) return;
        var last = list[list.length - 1];
        if (minute > last.t) { list.push({ t: minute, o: last.c, h: Math.max(last.c, x.mark), l: Math.min(last.c, x.mark), c: x.mark }); while (list.length > SHOWN) list.shift(); }
        else { last.c = x.mark; if (x.mark > last.h) last.h = x.mark; if (x.mark < last.l) last.l = x.mark; }
      });
      tabDraw(false);
    }
    function tabDraw(swap) {
      if (!tabSvg) return;
      var m = MARKETS[tabAt % MARKETS.length], list = candles[m.coin];
      if (!list) return; // keep the placeholder drawing until real candles arrive
      var lo = Infinity, hi = -Infinity;
      list.forEach(function (k) { if (k.l < lo) lo = k.l; if (k.h > hi) hi = k.h; });
      var W = 300, top = 44, bot = 205, step = (W - 28) / SHOWN, bw = Math.max(3, step * 0.62), x0 = 14 + (SHOWN - list.length) * step;
      var y = function (p) { return hi === lo ? (top + bot) / 2 : bot - (p - lo) / (hi - lo) * (bot - top); };
      var out = "";
      list.forEach(function (k, i) {
        var x = x0 + i * step, mid = (x + bw / 2).toFixed(1), up = k.c >= k.o;
        var bt = Math.min(y(k.o), y(k.c)), bh = Math.max(1.5, Math.abs(y(k.o) - y(k.c)));
        out += '<path d="M' + mid + " " + y(k.h).toFixed(1) + "V" + y(k.l).toFixed(1) + '"/><rect x="' + x.toFixed(1) + '" y="' + bt.toFixed(1) +
          '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="' + (up ? "currentColor" : "#050505") + '"/>';
      });
      var px = ctx[m.coin] ? ctx[m.coin].mark : list[list.length - 1].c;
      out += '<path d="M0 ' + y(px).toFixed(1) + "H" + W + '" stroke-dasharray="2 4" opacity="0.45"/>';
      tabSvg.innerHTML = out;
      tabSym.textContent = m.sym + "-PERP \u00b7 1m";
      tabPx.textContent = price(px);
      if (swap && !reduceMotion) { tabSvg.classList.remove("swap"); void tabSvg.getBoundingClientRect(); tabSvg.classList.add("swap"); }
    }
    function tabNext() {
      for (var i = 1; i <= MARKETS.length; i++) {
        if (candles[MARKETS[(tabAt + i) % MARKETS.length].coin]) { tabAt = (tabAt + i) % MARKETS.length; break; }
      }
      tabDraw(true);
    }

    /* rotating note */
    var notes = [
      ["Live marks", "Prices, funding and open interest come from Hyperliquid."],
      ["Paper mode", "The desk runs on a paper balance, so no funds are at risk."],
      ["Both directions", "Open a long or a short with the margin and leverage you pick."],
      ["Plan the exit", "Set a take profit and a stop loss on every position."]
    ], ni = 0;
    function note() { ni = (ni + 1) % notes.length; $("odNoteT").textContent = notes[ni][0]; $("odNoteS").textContent = notes[ni][1]; }
    function tagMove() { $("odTag1").style.top = R(26, 44) + "%"; $("odTag2").style.top = R(58, 72) + "%"; }

    if (flow) {
      size(); init();
      window.addEventListener("resize", function () { size(); init(); if (reduceMotion) still(); });
    }
    MARKETS.forEach(function (m) {
      var now = Date.now();
      fetch(HL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "candleSnapshot", req: { coin: m.coin, interval: "1m", startTime: now - 240000, endTime: now } }) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (rows) {
          var k = rows[rows.length - 2]; // the candle that closed about a minute ago
          if (!k || !(+k.c > 0)) return;
          var h = hist[m.coin] || (hist[m.coin] = []);
          h.unshift({ t: Math.min(+k.T || now - 60000, now - 55000), m: +k.c });
        })
        .catch(function () {});
    });
    if (tabSvg) MARKETS.forEach(function (m) { loadCandles(m).then(function () { tabDraw(false); }); });
    refresh();

    var every = function (fn, ms) { setInterval(function () { if (visible && !document.hidden) fn(); }, ms); };
    every(refresh, 5000);
    if (tabSvg && !reduceMotion) every(tabNext, 9000);
    if ("IntersectionObserver" in window) {
      var onScreen = [];
      var watch = new IntersectionObserver(function (en) {
        en.forEach(function (e) { var i = onScreen.indexOf(e.target); if (e.isIntersecting) { if (i < 0) onScreen.push(e.target); } else if (i > -1) onScreen.splice(i, 1); });
        visible = onScreen.length > 0;
      }, { rootMargin: "200px" });
      watch.observe(document.getElementById("markets"));
      if (tabSvg) watch.observe(tabSvg);
    } else {
      visible = true;
    }
    if (!flow) return;
    if (reduceMotion) { still(); return; }
    every(note, 4200); every(tagMove, 2600);
    requestAnimationFrame(loop);
  })();

  /* ---------- Decision log section ----------
     Shows your own autopilot log from this browser when there is one; otherwise the example
     lines already in the page (labelled as an example). Lines are typed out one at a time. */
  (function () {
    var ol = document.getElementById("termLog"), label = document.getElementById("termLabel");
    if (!ol) return;
    var NAME = { open: "Open", close: "Close", hold: "Hold", stop: "Stop", err: "Skip", info: "Note" };
    var rows = [];
    try {
      var saved = JSON.parse(localStorage.getItem("tessera-autopilot-v1"));
      var own = (saved && Array.isArray(saved.log) ? saved.log : []).filter(function (e) { return e && NAME[e.kind] && e.text; }).slice(0, 5).reverse();
      if (own.length >= 2) {
        rows = own.map(function (e) { return { t: new Date(e.t).toTimeString().slice(0, 5), kind: NAME[e.kind], text: String(e.text) }; });
        label.textContent = "From your autopilot · this browser";
      }
    } catch (e) {}
    if (!rows.length) {
      rows = Array.prototype.map.call(ol.children, function (li) {
        return { t: li.querySelector("time").textContent, kind: li.querySelector("b").textContent, text: li.querySelector("span").textContent };
      });
    }

    function line(r, full) {
      var li = document.createElement("li"), t = document.createElement("time"), b = document.createElement("b"), s = document.createElement("span");
      t.textContent = r.t; b.textContent = r.kind; if (r.kind === "Open" || r.kind === "Close") b.className = "on";
      s.textContent = full ? r.text : "";
      li.appendChild(t); li.appendChild(b); li.appendChild(s);
      return li;
    }
    function all() { ol.textContent = ""; rows.forEach(function (r) { ol.appendChild(line(r, true)); }); }

    all();
    if (reduceMotion || !("IntersectionObserver" in window)) return;

    var timer = 0, playing = false;
    function play() {
      if (playing) return; playing = true;
      ol.textContent = "";
      var i = 0;
      (function next() {
        if (i >= rows.length) { timer = setTimeout(function () { playing = false; play(); }, 5200); return; }
        var r = rows[i++], li = line(r, false), s = li.lastChild, n = 0;
        ol.appendChild(li); s.className = "caret";
        (function type() {
          n = Math.min(r.text.length, n + 2);
          s.textContent = r.text.slice(0, n);
          if (n < r.text.length) timer = setTimeout(type, 18);
          else { s.className = ""; timer = setTimeout(next, 650); }
        })();
      })();
    }
    new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) play();
      else { clearTimeout(timer); playing = false; all(); }
    }, { threshold: 0.3 }).observe(ol);
  })();
})();
