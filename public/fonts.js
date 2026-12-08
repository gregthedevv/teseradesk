// The wordmark font comes from another site and can be slow. Adding its stylesheet from here, after the page has
// been read, means a slow answer from that site no longer holds up the whole page.
(function () {
  var l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://db.onlinewebfonts.com/c/8cb707a9b8a73f8a7403336b861c3074?family=BubbledotICG-FinePos";
  document.head.appendChild(l);
})();
