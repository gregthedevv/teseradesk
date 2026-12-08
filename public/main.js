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
    var phone = window.innerWidth <= 720 || document.documentElement.classList.contains("tall");
    if (!phone && isOpen()) setMenu(false);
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

  /* ---------- Chart clips ---------- */
  Array.prototype.forEach.call(document.querySelectorAll(".hero-video, .clip"), function (clip) {
    if (reduceMotion) {
      clip.removeAttribute("autoplay");
      clip.pause();
      return;
    }
    var started = clip.play();
    if (started && typeof started.catch === "function") {
      started.catch(function () {
        document.addEventListener("pointerdown", function () { clip.play().catch(function () {}); }, { once: true });
      });
    }
  });
})();
