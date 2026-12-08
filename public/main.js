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

  /* ---------- Candlestick illustration ----------
     Decorative only: candles come from a random walk, not from market data. */
  (function () {
    var canvas = document.querySelector(".chart-bg");
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext("2d");
    var STEP = 15;          // px per candle (body + gap)
    var BODY = 8;           // candle body width
    var LABELS = true;
    var SPEED = 16;         // px per second
    var CANDLE_MS = (STEP / SPEED) * 1000;
    var w = 0, h = 0, dpr = 1;
    var candles = [];
    var price = 100, offset = 0, last = 0, lo = 90, hi = 110, running = false;

    function nextCandle(open) {
      var drift = (Math.random() - 0.48) * 3.2;
      var close = open + drift;
      var c = {
        o: open, c: close, target: close,
        h: Math.max(open, close) + Math.random() * 1.6,
        l: Math.min(open, close) - Math.random() * 1.6,
        mark: null
      };
      if (Math.random() < 0.09) c.mark = drift > 0 ? "LONG" : "SHORT";
      return c;
    }

    function fill() {
      var need = Math.ceil(w / STEP) + 3;
      while (candles.length < need) {
        var c = nextCandle(price);
        price = c.c;
        candles.push(c);
      }
    }

    function resize() {
      var r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      STEP = w < 300 ? 11 : 15;
      BODY = w < 300 ? 6 : 8;
      CANDLE_MS = (STEP / SPEED) * 1000;
      LABELS = w >= 300 && h >= 120;
      fill();
      draw();
    }

    function y(p) {
      var pad = h < 90 ? 7 : 18;
      return pad + (1 - (p - lo) / (hi - lo || 1)) * (h - pad * 2);
    }

    function draw() {
      ctx.clearRect(0, 0, w, h);
      var i, c, x, min = Infinity, max = -Infinity;
      for (i = 0; i < candles.length; i++) {
        min = Math.min(min, candles[i].l);
        max = Math.max(max, candles[i].h);
      }
      lo += (min - 1 - lo) * 0.05;
      hi += (max + 1 - hi) * 0.05;

      // trend line through the closes
      ctx.beginPath();
      for (i = 0; i < candles.length; i++) {
        x = i * STEP - offset + BODY / 2;
        var avg = 0, n = 0;
        for (var k = Math.max(0, i - 4); k <= i; k++) { avg += candles[k].c; n++; }
        if (i === 0) ctx.moveTo(x, y(avg / n)); else ctx.lineTo(x, y(avg / n));
      }
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.lineWidth = 1;
      ctx.font = "500 9px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      for (i = 0; i < candles.length; i++) {
        c = candles[i];
        x = Math.round(i * STEP - offset);
        var up = c.c >= c.o;
        var top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
        var mid = x + BODY / 2;
        ctx.strokeStyle = "#fff";
        ctx.beginPath();
        ctx.moveTo(mid + 0.5, y(c.h));
        ctx.lineTo(mid + 0.5, y(c.l));
        ctx.stroke();
        if (up) {
          ctx.fillStyle = "#fff";
          ctx.fillRect(x, top, BODY, Math.max(2, bot - top));
        } else {
          ctx.fillStyle = "#000";
          ctx.fillRect(x, top, BODY, Math.max(2, bot - top));
          ctx.strokeRect(x + 0.5, top + 0.5, BODY - 1, Math.max(1, bot - top - 1));
        }
        if (c.mark) {
          var above = c.mark === "SHORT";
          var ty = above ? y(c.h) - 8 : y(c.l) + 8;
          ctx.fillStyle = "#fff";
          ctx.beginPath();
          if (above) { ctx.moveTo(mid - 4, ty - 5); ctx.lineTo(mid + 4, ty - 5); ctx.lineTo(mid, ty); }
          else { ctx.moveTo(mid - 4, ty + 5); ctx.lineTo(mid + 4, ty + 5); ctx.lineTo(mid, ty); }
          ctx.fill();
          if (LABELS) ctx.fillText(c.mark, mid, above ? ty - 9 : ty + 16);
        }
      }
    }

    function frame(now) {
      if (!running) return;
      var dt = Math.min(now - (last || now), 60);
      last = now;
      offset += (SPEED * dt) / 1000;

      // the newest candle keeps moving until the next one opens
      var live = candles[candles.length - 1];
      if (Math.random() < 0.08) live.target = live.o + (Math.random() - 0.48) * 3.4;
      live.c += (live.target - live.c) * 0.08;
      live.h = Math.max(live.h, live.o, live.c);
      live.l = Math.min(live.l, live.o, live.c);
      price = live.c;

      while (offset >= STEP) {
        offset -= STEP;
        candles.shift();
        var c = nextCandle(price);
        c.c = c.o;
        c.h = c.o;
        c.l = c.o;
        candles.push(c);
      }
      draw();
      requestAnimationFrame(frame);
    }

    function start() {
      if (running || reduceMotion) return;
      running = true;
      last = 0;
      requestAnimationFrame(frame);
    }

    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) running = false; else start();
    });
    resize();
    lo = Math.min.apply(null, candles.map(function (c) { return c.l; })) - 1;
    hi = Math.max.apply(null, candles.map(function (c) { return c.h; })) + 1;
    draw();
    start();
  })();

  /* ---------- Background video: retry autoplay if the browser blocked it ---------- */
  var video = document.querySelector(".bg-video");
  if (video) {
    var play = video.play();
    if (play && typeof play.catch === "function") {
      play.catch(function () {
        document.addEventListener(
          "pointerdown",
          function () {
            video.play().catch(function () {});
          },
          { once: true }
        );
      });
    }
  }
})();
