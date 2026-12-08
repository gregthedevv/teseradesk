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

  /* ---------- Agent desk concept: every figure here is simulated in the browser ---------- */
  (function () {
    var cv = document.getElementById("odFlow");
    if (!cv || !cv.getContext) return;
    var $ = function (id) { return document.getElementById(id); };
    var R = function (a, b) { return a + Math.random() * (b - a); };
    var pick = function (a) { return a[Math.floor(Math.random() * a.length)]; };
    var roles = ["scout", "analyst", "risk", "trader", "auditor", "human"];
    var mkts = ["HYPE", "MONTRABOT", "NRO", "ZEP"];
    var pair = function (m) { return m === "HYPE" ? "HYPE/USD" : m + "/HYPE"; };
    var px = function (m) { return m === "HYPE" ? R(20, 60).toFixed(2) : R(0.00004, 0.02).toFixed(6); };
    var visible = false;

    /* particle stream: six lanes funnel into one line */
    var cx = cv.getContext("2d"), W = 0, H = 0, ps = [];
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
    function loop(now) { if (visible) draw(now); if (!reduceMotion) requestAnimationFrame(loop); }
    function still() { for (var i = 0; i < 40; i++) draw(i * 16); }

    /* roster */
    var ro = $("odRoster");
    roles.forEach(function (r) {
      var li = document.createElement("li");
      li.innerHTML = "<span>" + r + '</span><span class="od-bar"><i></i></span><span class="od-pill"></span>';
      ro.appendChild(li);
    });
    function roster() {
      Array.prototype.forEach.call(ro.children, function (li, i) {
        var v = R(0.55, 0.99), pill = li.querySelector(".od-pill");
        li.querySelector("i").style.width = ((v * 100) | 0) + "%";
        var st = i === 5 ? (Math.random() < 0.25 ? "review" : "standby") : (v < 0.62 ? "hold" : pick(["active", "active", "idle"]));
        pill.textContent = st;
        pill.className = "od-pill" + (st === "active" || st === "review" ? " od-on" : st === "hold" ? " od-hold" : "");
      });
    }

    /* heatmap: solid white = buy, striped grey = sell */
    var heat = $("odHeat"), cells = [];
    heat.appendChild(document.createElement("span"));
    mkts.forEach(function (m) { var s = document.createElement("span"); s.className = "od-h"; s.textContent = m; heat.appendChild(s); });
    roles.slice(0, 5).forEach(function (r) {
      var s = document.createElement("span"); s.textContent = r; heat.appendChild(s);
      mkts.forEach(function () { var c = document.createElement("span"); c.className = "od-c"; heat.appendChild(c); cells.push(c); });
    });
    function paint(c) {
      var v = R(-1, 1), a = Math.abs(v), al = (0.2 + a * 0.8).toFixed(2);
      c.style.background = a < 0.15 ? "#1f1f1f"
        : v > 0 ? "rgba(255,255,255," + al + ")"
        : "repeating-linear-gradient(45deg, rgba(154,154,154," + al + ") 0 2px, #000 2px 5px)";
    }
    function heatTick(all) { if (all) cells.forEach(paint); else for (var i = 0; i < 7; i++) paint(pick(cells)); }

    /* stats */
    var dec = 8412, hum = 37;
    function stats() {
      dec += Math.floor(R(1, 6)); if (Math.random() < 0.12) hum++;
      $("odDec").textContent = dec.toLocaleString("en-US");
      $("odAgr").textContent = R(88, 94).toFixed(1) + "%";
      $("odLat").textContent = (R(238, 275) | 0) + " ms";
      $("odHum").textContent = hum;
    }

    /* log */
    var log = $("odLog"), clock = Date.now();
    function line() {
      clock += R(200, 900);
      var t = new Date(clock).toISOString().slice(11, 23), m = pick(mkts), long = Math.random() < 0.55, conf = R(0.7, 0.98);
      var side = long ? '<span class="od-l">BUY </span>' : '<span class="od-sh">SELL</span>';
      var kinds = [
        ["scout", pair(m) + " pool depth " + (R(4, 90) | 0) + "k · 1h vol " + R(-12, 30).toFixed(1) + "%"],
        ["analyst", m + " " + side + " thesis · conf " + conf.toFixed(2)],
        ["risk", "slippage " + R(0.1, 1.4).toFixed(2) + "% · max loss " + R(0.3, 1.2).toFixed(2) + "% · " + (conf < 0.8 ? '<span class="od-sh">hold</span>' : "pass")],
        ["trader", (long ? "BUY " : "SELL") + " " + pair(m) + " @ " + px(m) + " · simulated fill"],
        ["auditor", "decision #" + dec + " recorded · " + Math.floor(R(3, 9)) + " inputs attached"],
        ["human", "conf " + R(0.6, 0.79).toFixed(2) + " under 0.80 · waiting for review"]
      ];
      var k = Math.random() < 0.06 ? kinds[5] : kinds[Math.floor(R(0, 5))];
      var d = document.createElement("div");
      d.innerHTML = '<span class="od-t">' + t + '</span>  <span class="od-r">' + (k[0] + "        ").slice(0, 8) + "</span>" + k[1];
      log.appendChild(d);
      while (log.children.length > 13) log.firstChild.remove();
    }

    /* stream labels and rotating note */
    var notes = [
      ["Each role stays on screen", "You see who proposed, who checked and who sent."],
      ["Every order keeps its inputs", "The auditor attaches the data behind each decision."],
      ["Low confidence goes to a human", "Under 0.80 the desk stops and asks for review."],
      ["Small cost per decision", "Agents share one context, so checks stay cheap."]
    ], ni = 0;
    function tags() {
      var a = pick(mkts), b = pick(mkts);
      $("odTag1").textContent = pair(a) + " · BUY · " + R(0.82, 0.97).toFixed(2); $("odTag1").style.top = R(26, 44) + "%";
      $("odTag2").textContent = pair(b) + " · SELL · " + R(0.8, 0.93).toFixed(2); $("odTag2").style.top = R(58, 72) + "%";
    }
    function note() { ni = (ni + 1) % notes.length; $("odNoteT").textContent = notes[ni][0]; $("odNoteS").textContent = notes[ni][1]; }

    size(); init(); roster(); heatTick(true); stats();
    for (var i = 0; i < 13; i++) line();
    window.addEventListener("resize", function () { size(); init(); if (reduceMotion) still(); });

    if (reduceMotion) { still(); return; }
    /* only animate while the section is on screen */
    var every = function (fn, ms) { setInterval(function () { if (visible && !document.hidden) fn(); }, ms); };
    every(roster, 1800); every(heatTick, 500); every(stats, 900); every(line, 520); every(tags, 2600); every(note, 4200);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (en) { visible = en[0].isIntersecting; }, { rootMargin: "200px" }).observe(document.getElementById("agents"));
    } else {
      visible = true;
    }
    requestAnimationFrame(loop);
  })();
})();
