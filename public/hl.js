/* Tessera Desk — live trading on Hyperliquid from the browser.
   How it works: your wallet signs ONE message that approves a trading key ("agent") made in this tab.
   That key can place and cancel orders on your Hyperliquid account. It cannot withdraw or transfer funds.
   It is kept in this tab only (sessionStorage) and is gone when the tab closes.
   Signing follows Hyperliquid's official Python SDK byte for byte (checked against its test vectors). */
(function (root) {
  "use strict";

  var TESTNET = typeof location !== "undefined" && /[?&]testnet=1\b/.test(location.search);
  var API = TESTNET ? "https://api.hyperliquid-testnet.xyz" : "https://api.hyperliquid.xyz";
  var AGENT_KEY = "tessera-agent-v1", AGENT_NAME = "TesseraDesk";

  /* ---------- bytes ---------- */
  function hex(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16); return s; }
  function unhex(h) { h = h.replace(/^0x/, ""); var out = new Uint8Array(h.length / 2); for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16); return out; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function concat(list) {
    var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length;
    var out = new Uint8Array(n), o = 0; for (i = 0; i < list.length; i++) { out.set(list[i], o); o += list[i].length; }
    return out;
  }
  function toBig(bytes) { return BigInt("0x" + (hex(bytes) || "0")); }
  function to32(n) { return unhex(n.toString(16).padStart(64, "0")); }

  /* ---------- keccak-256 ---------- */
  var M64 = (1n << 64n) - 1n;
  var RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
  var ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
  function rotl(x, n) { return n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64; }
  function keccak256(bytes) {
    var rate = 136, padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
    padded.set(bytes); padded[bytes.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
    var s = new Array(25).fill(0n), view = new DataView(padded.buffer), x, y, i;
    for (var off = 0; off < padded.length; off += rate) {
      for (i = 0; i < rate / 8; i++) s[i] ^= view.getBigUint64(off + i * 8, true);
      for (var round = 0; round < 24; round++) {
        var c = [];
        for (x = 0; x < 5; x++) c[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
        for (x = 0; x < 5; x++) { var d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1); for (y = 0; y < 25; y += 5) s[x + y] ^= d; }
        var b = new Array(25);
        for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
        for (x = 0; x < 5; x++) for (y = 0; y < 25; y += 5) s[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & M64 & b[((x + 2) % 5) + y]);
        s[0] ^= RC[round];
      }
    }
    var out = new Uint8Array(32), ov = new DataView(out.buffer);
    for (i = 0; i < 4; i++) ov.setBigUint64(i * 8, s[i], true);
    return out;
  }

  /* ---------- secp256k1 ---------- */
  var P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
  var N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  var G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
  function mod(a, m) { return ((a % m) + m) % m; }
  function inv(a, m) {
    var r0 = mod(a, m), r1 = m, t0 = 1n, t1 = 0n, q, t;
    while (r1) { q = r0 / r1; t = r0 - q * r1; r0 = r1; r1 = t; t = t0 - q * t1; t0 = t1; t1 = t; }
    return mod(t0, m);
  }
  // Jacobian coordinates: one modular inverse per multiplication instead of one per step (matters on phones)
  function jDouble(p) {
    if (!p) return null;
    var X = p[0], Y = p[1], Z = p[2];
    if (Y === 0n) return null;
    var S = mod(4n * X * Y * Y, P), Mm = mod(3n * X * X, P);
    var X3 = mod(Mm * Mm - 2n * S, P);
    return [X3, mod(Mm * (S - X3) - 8n * Y * Y * Y * Y, P), mod(2n * Y * Z, P)];
  }
  function jAdd(p, q) {
    if (!p) return q; if (!q) return p;
    var Z1Z1 = mod(p[2] * p[2], P), Z2Z2 = mod(q[2] * q[2], P);
    var U1 = mod(p[0] * Z2Z2, P), U2 = mod(q[0] * Z1Z1, P);
    var S1 = mod(p[1] * q[2] * Z2Z2, P), S2 = mod(q[1] * p[2] * Z1Z1, P);
    if (U1 === U2) return S1 === S2 ? jDouble(p) : null;
    var H = mod(U2 - U1, P), R = mod(S2 - S1, P), HH = mod(H * H, P), HHH = mod(H * HH, P), V = mod(U1 * HH, P);
    var X3 = mod(R * R - HHH - 2n * V, P);
    return [X3, mod(R * (V - X3) - S1 * HHH, P), mod(H * p[2] * q[2], P)];
  }
  function mul(k, pt) {
    var r = null, a = [pt[0], pt[1], 1n];
    while (k > 0n) { if (k & 1n) r = jAdd(r, a); a = jDouble(a); k >>= 1n; }
    if (!r) return null;
    var zi = inv(r[2], P), zi2 = mod(zi * zi, P);
    return [mod(r[0] * zi2, P), mod(r[1] * zi2 * zi, P)];
  }
  function addressOf(priv) {
    var pub = mul(priv, G);
    return "0x" + hex(keccak256(concat([to32(pub[0]), to32(pub[1])])).subarray(12));
  }

  /* ---------- deterministic signing (RFC 6979, the same nonce rule wallets and the SDK use) ---------- */
  function hmac(key, data) {
    return crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      .then(function (k) { return crypto.subtle.sign("HMAC", k, data); })
      .then(function (b) { return new Uint8Array(b); });
  }
  function nonceK(hash, priv) {
    var x = to32(priv), h1 = to32(mod(toBig(hash), N));
    var V = new Uint8Array(32).fill(1), K = new Uint8Array(32);
    function step(tag) {
      return hmac(K, concat([V, new Uint8Array([tag]), x, h1])).then(function (k) { K = k; return hmac(K, V); }).then(function (v) { V = v; });
    }
    function next() {
      return hmac(K, V).then(function (v) {
        V = v;
        var k = toBig(V);
        if (k >= 1n && k < N) return k;
        return hmac(K, concat([V, new Uint8Array([0])])).then(function (k2) { K = k2; return hmac(K, V); }).then(function (v2) { V = v2; return next(); });
      });
    }
    return step(0).then(function () { return step(1); }).then(next);
  }
  // hash: 32 bytes, priv: BigInt → { r, s, v } formatted like the SDK (hex without leading zeros, v 27/28)
  function sign(hash, priv) {
    return nonceK(hash, priv).then(function (k) {
      var R = mul(k, G), r = mod(R[0], N), s = mod(inv(k, N) * (toBig(hash) + r * priv), N), v = Number(R[1] & 1n);
      if (r === 0n || s === 0n) throw new Error("sign");
      if (s > N / 2n) { s = N - s; v ^= 1; }
      return { r: "0x" + r.toString(16), s: "0x" + s.toString(16), v: 27 + v };
    });
  }

  /* ---------- msgpack (only what the order actions need; key order is kept) ---------- */
  function pack(v, out) {
    var i;
    if (v === null || v === undefined) out.push(0xc0);
    else if (v === false) out.push(0xc2);
    else if (v === true) out.push(0xc3);
    else if (typeof v === "number" || typeof v === "bigint") {
      var n = BigInt(v);
      if (typeof v === "number" && !Number.isInteger(v)) throw new Error("msgpack: floats are sent as strings");
      if (n < 0n) throw new Error("msgpack: negative");
      if (n < 128n) out.push(Number(n));
      else if (n < 256n) out.push(0xcc, Number(n));
      else if (n < 65536n) out.push(0xcd, Number(n >> 8n), Number(n & 255n));
      else if (n < 4294967296n) { out.push(0xce); for (i = 3; i >= 0; i--) out.push(Number((n >> BigInt(i * 8)) & 255n)); }
      else { out.push(0xcf); for (i = 7; i >= 0; i--) out.push(Number((n >> BigInt(i * 8)) & 255n)); }
    } else if (typeof v === "string") {
      var b = utf8(v);
      if (b.length < 32) out.push(0xa0 | b.length);
      else if (b.length < 256) out.push(0xd9, b.length);
      else out.push(0xda, b.length >> 8, b.length & 255);
      for (i = 0; i < b.length; i++) out.push(b[i]);
    } else if (Array.isArray(v)) {
      if (v.length < 16) out.push(0x90 | v.length); else out.push(0xdc, v.length >> 8, v.length & 255);
      for (i = 0; i < v.length; i++) pack(v[i], out);
    } else {
      var keys = Object.keys(v);
      if (keys.length < 16) out.push(0x80 | keys.length); else out.push(0xde, keys.length >> 8, keys.length & 255);
      for (i = 0; i < keys.length; i++) { pack(keys[i], out); pack(v[keys[i]], out); }
    }
    return out;
  }

  /* ---------- Hyperliquid L1 action signing ---------- */
  var enc = function (s) { return keccak256(utf8(s)); };
  var DOMAIN = keccak256(concat([
    enc("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
    enc("Exchange"), enc("1"), to32(1337n), to32(0n)]));
  var AGENT_TYPE = enc("Agent(string source,bytes32 connectionId)");

  function actionHash(action, nonce) {
    var n = BigInt(nonce), nb = new Uint8Array(8);
    for (var i = 0; i < 8; i++) nb[7 - i] = Number((n >> BigInt(i * 8)) & 255n);
    return keccak256(concat([new Uint8Array(pack(action, [])), nb, new Uint8Array([0])])); // 0 = no vault
  }
  function l1Digest(action, nonce, mainnet) {
    var struct = keccak256(concat([AGENT_TYPE, enc(mainnet ? "a" : "b"), actionHash(action, nonce)]));
    return keccak256(concat([new Uint8Array([0x19, 0x01]), DOMAIN, struct]));
  }
  function signL1(action, nonce, priv, mainnet) { return sign(l1Digest(action, nonce, mainnet), priv); }

  /* ---------- numbers on the wire ---------- */
  function wire(x) {
    var r = Number(x).toFixed(8);
    if (Math.abs(parseFloat(r) - x) >= 1e-12) throw new Error("This number has too many decimals: " + x);
    r = r.replace(/\.?0+$/, "");
    return r === "-0" || r === "" ? "0" : r;
  }
  // price: 5 significant figures and at most (6 - szDecimals) decimals, as the exchange requires for perps
  function roundPx(px, szDecimals) { return Number(parseFloat(Number(px).toPrecision(5)).toFixed(Math.max(0, 6 - szDecimals))); }
  // size: rounded DOWN to the asset's step, so an order is never larger than asked
  function floorSz(sz, szDecimals) { var f = Math.pow(10, szDecimals); return Math.floor(sz * f + 1e-9) / f; }

  /* ---------- HTTP ---------- */
  function post(path, body) {
    return fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.text().then(function (t) {
          var j; try { j = JSON.parse(t); } catch (e) { j = null; }
          if (!r.ok) throw new Error((j && (j.response || j.error)) || t.slice(0, 160) || ("HTTP " + r.status));
          return j;
        });
      });
  }
  function info(body) { return post("/info", body); }

  var metaCache = null;
  function meta() {
    if (metaCache) return Promise.resolve(metaCache);
    return info({ type: "meta" }).then(function (m) {
      var map = {};
      m.universe.forEach(function (u, i) { if (!u.isDelisted) map[u.name] = { asset: i, szDecimals: u.szDecimals, maxLeverage: u.maxLeverage, isolated: !!u.onlyIsolated }; });
      metaCache = map;
      return map;
    });
  }
  function mids() { return info({ type: "allMids" }); }

  // The user's real account, in the shape the Desk page uses
  function account(user) {
    return info({ type: "clearinghouseState", user: user }).then(function (s) {
      var pos = (s.assetPositions || []).map(function (a) {
        var p = a.position, szi = +p.szi;
        return { coin: p.coin, side: szi >= 0 ? "long" : "short", size: Math.abs(szi), entry: +p.entryPx, lev: (p.leverage && +p.leverage.value) || 1,
          liq: p.liquidationPx == null ? 0 : +p.liquidationPx, margin: +p.marginUsed, pnl: +p.unrealizedPnl, value: +p.positionValue };
      }).filter(function (p) { return p.size > 0; });
      return { equity: +(s.marginSummary && s.marginSummary.accountValue) || 0, free: +s.withdrawable || 0, pos: pos };
    });
  }
  function openOrders(user) { return info({ type: "frontendOpenOrders", user: user }); }
  // The account's most recent trades, newest first.
  function fills(user, count) {
    return info({ type: "userFills", user: user }).then(function (list) {
      return (Array.isArray(list) ? list : []).slice(0, count || 15).map(function (f) {
        return { coin: String(f.coin), what: String(f.dir || (f.side === "B" ? "Buy" : "Sell")), size: +f.sz, px: +f.px, pnl: +f.closedPnl || 0, fee: +f.fee || 0, time: +f.time };
      });
    });
  }

  /* ---------- the trading key for this tab ---------- */
  function loadAgent(user) {
    try {
      var a = JSON.parse(sessionStorage.getItem(AGENT_KEY));
      if (a && a.user === String(user).toLowerCase() && a.net === API && /^[0-9a-f]{64}$/.test(a.priv)) return a;
    } catch (e) {}
    return null;
  }
  function forgetAgent() { try { sessionStorage.removeItem(AGENT_KEY); } catch (e) {} }

  // Ask the wallet to approve a fresh trading key. One signature; no funds move.
  function approveAgent(ethereum, user) {
    user = String(user).toLowerCase();
    var privBytes = crypto.getRandomValues(new Uint8Array(32)), priv = toBig(privBytes);
    if (priv === 0n || priv >= N) return approveAgent(ethereum, user);
    var agent = addressOf(priv), nonce = Date.now(), chain = TESTNET ? "Testnet" : "Mainnet", chainId;
    return ethereum.request({ method: "eth_chainId" }).then(function (id) {
      // wallets answer with "0xa4b1", "42161" or a plain number
      var n = typeof id === "number" ? id : /^0x/i.test(String(id)) ? parseInt(id, 16) : parseInt(id, 10);
      if (!(n > 0)) throw new Error("The wallet did not report its network");
      chainId = "0x" + n.toString(16);
      var typed = {
        domain: { name: "HyperliquidSignTransaction", version: "1", chainId: parseInt(chainId, 16), verifyingContract: "0x0000000000000000000000000000000000000000" },
        types: {
          EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
          "HyperliquidTransaction:ApproveAgent": [{ name: "hyperliquidChain", type: "string" }, { name: "agentAddress", type: "address" }, { name: "agentName", type: "string" }, { name: "nonce", type: "uint64" }]
        },
        primaryType: "HyperliquidTransaction:ApproveAgent",
        message: { hyperliquidChain: chain, agentAddress: agent, agentName: AGENT_NAME, nonce: nonce }
      };
      return ethereum.request({ method: "eth_signTypedData_v4", params: [user, JSON.stringify(typed)] });
    }).then(function (sig) {
      var b = unhex(sig);
      if (b.length !== 65) throw new Error("The wallet returned an unexpected signature");
      var v = b[64] < 27 ? b[64] + 27 : b[64];
      var action = { type: "approveAgent", hyperliquidChain: chain, signatureChainId: chainId, agentAddress: agent, agentName: AGENT_NAME, nonce: nonce };
      return post("/exchange", { action: action, nonce: nonce, signature: { r: "0x" + hex(b.subarray(0, 32)), s: "0x" + hex(b.subarray(32, 64)), v: v } });
    }).then(function (res) {
      if (!res || res.status !== "ok") throw new Error((res && typeof res.response === "string" && res.response) || "Hyperliquid did not accept the approval");
      var rec = { user: user, addr: agent, priv: hex(privBytes), net: API };
      try { sessionStorage.setItem(AGENT_KEY, JSON.stringify(rec)); } catch (e) {}
      return rec;
    });
  }

  /* ---------- actions signed by the trading key ---------- */
  var lastNonce = 0;
  function exchange(agent, action) {
    var nonce = Math.max(Date.now(), lastNonce + 1); lastNonce = nonce;
    return signL1(action, nonce, BigInt("0x" + agent.priv), !TESTNET).then(function (sig) {
      return post("/exchange", { action: action, nonce: nonce, signature: sig, vaultAddress: null });
    }).then(function (res) {
      if (!res || res.status !== "ok") throw new Error((res && typeof res.response === "string" && res.response) || "Hyperliquid rejected the request");
      return res.response;
    });
  }
  function statuses(resp) {
    var st = (resp && resp.data && resp.data.statuses) || [];
    st.forEach(function (s) { if (s && s.error) throw new Error(s.error); });
    return st;
  }
  function orderWire(asset, isBuy, px, sz, reduceOnly, type) { return { a: asset, b: isBuy, p: wire(px), s: wire(sz), r: reduceOnly, t: type }; }

  // Some markets only allow isolated margin; pass isolated = true for those.
  function setLeverage(agent, asset, lev, isolated) {
    return exchange(agent, { type: "updateLeverage", asset: asset, isCross: !isolated, leverage: lev });
  }
  // Market order = limit order that must fill now (IOC) at no worse than `slip` away from the mid price
  function marketOrder(agent, m, isBuy, sz, mid, slip, reduceOnly) {
    var px = roundPx(mid * (isBuy ? 1 + slip : 1 - slip), m.szDecimals);
    return exchange(agent, { type: "order", orders: [orderWire(m.asset, isBuy, px, sz, !!reduceOnly, { limit: { tif: "Ioc" } })], grouping: "na" })
      .then(function (resp) {
        var f = statuses(resp)[0] && statuses(resp)[0].filled;
        if (!f || !(+f.totalSz > 0)) throw new Error("The order did not fill at this price. Nothing was opened");
        return { size: +f.totalSz, px: +f.avgPx };
      });
  }
  // Stop loss / take profit: reduce-only trigger orders that close the position at market when the price is hit
  function protect(agent, m, isLong, sz, sl, tp) {
    var orders = [];
    function trig(px, kind) {
      var t = roundPx(px, m.szDecimals), worst = roundPx(t * (isLong ? 0.9 : 1.1), m.szDecimals);
      orders.push(orderWire(m.asset, !isLong, worst, sz, true, { trigger: { isMarket: true, triggerPx: wire(t), tpsl: kind } }));
    }
    if (sl > 0) trig(sl, "sl");
    if (tp > 0) trig(tp, "tp");
    if (!orders.length) return Promise.resolve([]);
    return exchange(agent, { type: "order", orders: orders, grouping: "na" }).then(statuses);
  }
  function cancelTriggers(agent, user, coin, m) {
    return openOrders(user).then(function (list) {
      var c = (list || []).filter(function (o) { return o.coin === coin && o.isTrigger && o.reduceOnly; }).map(function (o) { return { a: m.asset, o: o.oid }; });
      if (!c.length) return 0;
      return exchange(agent, { type: "cancel", cancels: c }).then(function () { return c.length; });
    });
  }

  /* ---------- moving USDC between your wallet (Arbitrum) and your Hyperliquid account ----------
     Deposit: a normal USDC transfer from your wallet to Hyperliquid's bridge contract on Arbitrum. Hyperliquid
     credits the account of the address that sent it. Bridge and token addresses are from Hyperliquid's docs.
     Withdraw: your wallet signs a message and Hyperliquid sends the USDC to that same wallet on Arbitrum. */
  var ARB = { id: 42161, hex: "0xa4b1", USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", BRIDGE: "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7" };
  var MIN_DEPOSIT = 5; // Hyperliquid: a smaller deposit is not credited and is lost
  var SEL = { transfer: hex(enc("transfer(address,uint256)").subarray(0, 4)), balanceOf: hex(enc("balanceOf(address)").subarray(0, 4)) };
  function pad32(h) { return String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0"); }
  // "12.5" → 12500000n. Text is parsed digit by digit, so no rounding can change the amount.
  function usdcUnits(text) {
    var m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(String(text).trim().replace(",", "."));
    if (!m) throw new Error("Enter an amount like 10 or 10.5");
    return BigInt(m[1]) * 1000000n + BigInt(((m[2] || "") + "000000").slice(0, 6));
  }
  function unitsText(u) { var w = u / 1000000n, f = (u % 1000000n).toString().padStart(6, "0").replace(/0+$/, ""); return w.toString() + (f ? "." + f : ""); }
  function chainNumber(eth) {
    return eth.request({ method: "eth_chainId" }).then(function (id) { return typeof id === "number" ? id : /^0x/i.test(String(id)) ? parseInt(id, 16) : parseInt(id, 10); });
  }
  function toArbitrum(eth) {
    return chainNumber(eth).then(function (n) {
      if (n === ARB.id) return;
      return eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: ARB.hex }] }).catch(function (e) {
        if (e && (e.code === 4902 || /unrecognized|not added/i.test(String(e.message)))) {
          return eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: ARB.hex, chainName: "Arbitrum One",
            nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://arb1.arbitrum.io/rpc"], blockExplorerUrls: ["https://arbiscan.io"] }] });
        }
        throw e;
      }).then(function () { return chainNumber(eth); }).then(function (n2) { if (n2 !== ARB.id) throw new Error("Your wallet is not on Arbitrum"); });
    });
  }
  function usdcOf(eth, user) {
    return eth.request({ method: "eth_call", params: [{ to: ARB.USDC, data: "0x" + SEL.balanceOf + pad32(user) }, "latest"] })
      .then(function (r) { if (!/^0x[0-9a-fA-F]{1,64}$/.test(r || "")) throw new Error("The wallet could not read your USDC balance"); return BigInt(r); });
  }
  // USDC in the wallet on Arbitrum, or null when the wallet is on another network (nothing is switched here)
  function walletUsdc(eth, user) {
    return chainNumber(eth).then(function (n) { return n === ARB.id ? usdcOf(eth, user).then(function (u) { return Number(u) / 1e6; }) : null; });
  }
  // ETH in the wallet on Arbitrum and a generous estimate of what one USDC transfer costs, both in wei.
  // null when the wallet is on another network or cannot say.
  function gasInfo(eth, user) {
    return chainNumber(eth).then(function (n) {
      if (n !== ARB.id) return null;
      return Promise.all([
        eth.request({ method: "eth_getBalance", params: [user, "latest"] }),
        eth.request({ method: "eth_gasPrice", params: [] })
      ]).then(function (r) {
        if (!/^0x[0-9a-fA-F]+$/.test(r[0] || "") || !/^0x[0-9a-fA-F]+$/.test(r[1] || "")) return null;
        var have = BigInt(r[0]), need = BigInt(r[1]) * 200000n * 2n; // a USDC transfer uses well under 200,000 gas; doubled for price moves
        return { have: have, need: need, enough: have >= need, haveEth: Number(have) / 1e18, needEth: Number(need) / 1e18 };
      });
    }).catch(function () { return null; });
  }
  function needGas(eth, user) {
    return gasInfo(eth, user).then(function (g) {
      if (g && !g.enough) throw new Error("gas:" + g.needEth.toFixed(6) + ":" + g.haveEth.toFixed(6));
    });
  }
  function receipt(eth, hash, ms) {
    var until = Date.now() + ms;
    function tick() {
      return eth.request({ method: "eth_getTransactionReceipt", params: [hash] }).then(function (r) {
        if (r && r.status != null) return r;
        if (Date.now() > until) throw new Error("The transaction is still pending. Check it in your wallet before trying again");
        return new Promise(function (ok) { setTimeout(ok, 2000); }).then(tick);
      });
    }
    return tick();
  }
  function deposit(eth, user, amountText, step) {
    step = step || function () {};
    if (TESTNET) return Promise.reject(new Error("Deposits from this page are switched off on testnet"));
    var amount;
    try { amount = usdcUnits(amountText); } catch (e) { return Promise.reject(e); }
    if (amount < BigInt(MIN_DEPOSIT) * 1000000n) return Promise.reject(new Error("The minimum deposit is " + MIN_DEPOSIT + " USDC. Hyperliquid does not credit smaller amounts"));
    user = String(user).toLowerCase();
    return toArbitrum(eth).then(function () { return needGas(eth, user); }).then(function () { return usdcOf(eth, user); }).then(function (bal) {
      if (bal < amount) throw new Error("Your wallet has " + unitsText(bal) + " USDC on Arbitrum, which is less than this deposit");
      step("Confirm the transfer of " + unitsText(amount) + " USDC in your wallet…");
      return eth.request({ method: "eth_sendTransaction", params: [{ from: user, to: ARB.USDC, value: "0x0", data: "0x" + SEL.transfer + pad32(ARB.BRIDGE) + pad32(amount.toString(16)) }] });
    }).then(function (hash) {
      step("Transfer sent. Waiting for Arbitrum to confirm…");
      return receipt(eth, hash, 120000).then(function (r) {
        if (parseInt(r.status, 16) !== 1) throw new Error("The transfer failed on Arbitrum. Your USDC did not move");
        return { hash: hash, amount: Number(amount) / 1e6 };
      });
    });
  }
  // Send USDC from your wallet to any other address on Arbitrum (for example an exchange deposit address).
  function sendUsdc(eth, user, to, amountText, step) {
    step = step || function () {};
    if (TESTNET) return Promise.reject(new Error("Sending from this page is switched off on testnet"));
    var amount;
    try { amount = usdcUnits(amountText); } catch (e) { return Promise.reject(e); }
    if (!(amount > 0n)) return Promise.reject(new Error("Enter an amount above zero"));
    to = String(to || "").trim(); user = String(user).toLowerCase();
    if (!/^0x[0-9a-fA-F]{40}$/.test(to)) return Promise.reject(new Error("That is not a valid address. It starts with 0x and has 42 characters"));
    if (/^0x0{40}$/.test(to)) return Promise.reject(new Error("That address cannot receive funds"));
    if (to.toLowerCase() === user) return Promise.reject(new Error("That is this wallet's own address"));
    if (to.toLowerCase() === ARB.BRIDGE || to.toLowerCase() === ARB.USDC.toLowerCase()) return Promise.reject(new Error("To move USDC to Hyperliquid use Deposit, not Send"));
    return toArbitrum(eth).then(function () { return needGas(eth, user); }).then(function () { return usdcOf(eth, user); }).then(function (bal) {
      if (bal < amount) throw new Error("Your wallet has " + unitsText(bal) + " USDC on Arbitrum, which is less than this amount");
      step("Confirm sending " + unitsText(amount) + " USDC in your wallet…");
      return eth.request({ method: "eth_sendTransaction", params: [{ from: user, to: ARB.USDC, value: "0x0", data: "0x" + SEL.transfer + pad32(to) + pad32(amount.toString(16)) }] });
    }).then(function (hash) {
      step("Sent. Waiting for Arbitrum to confirm…");
      return receipt(eth, hash, 120000).then(function (r) {
        if (parseInt(r.status, 16) !== 1) throw new Error("The transfer failed on Arbitrum. Your USDC did not move");
        return { hash: hash, amount: Number(amount) / 1e6, to: to };
      });
    });
  }
  function withdraw(eth, user, amountText) {
    var amount;
    try { amount = usdcUnits(amountText); } catch (e) { return Promise.reject(e); }
    if (amount < 2000000n) return Promise.reject(new Error("Withdraw at least 2 USDC: Hyperliquid takes its fee out of the amount"));
    user = String(user).toLowerCase();
    var time = Date.now(), chain = TESTNET ? "Testnet" : "Mainnet", text = unitsText(amount), chainId;
    return chainNumber(eth).then(function (n) {
      if (!(n > 0)) throw new Error("The wallet did not report its network");
      chainId = "0x" + n.toString(16);
      var typed = {
        domain: { name: "HyperliquidSignTransaction", version: "1", chainId: n, verifyingContract: "0x0000000000000000000000000000000000000000" },
        types: {
          EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }],
          "HyperliquidTransaction:Withdraw": [{ name: "hyperliquidChain", type: "string" }, { name: "destination", type: "string" }, { name: "amount", type: "string" }, { name: "time", type: "uint64" }]
        },
        primaryType: "HyperliquidTransaction:Withdraw",
        message: { hyperliquidChain: chain, destination: user, amount: text, time: time }
      };
      return eth.request({ method: "eth_signTypedData_v4", params: [user, JSON.stringify(typed)] });
    }).then(function (sig) {
      var b = unhex(sig);
      if (b.length !== 65) throw new Error("The wallet returned an unexpected signature");
      var action = { type: "withdraw3", hyperliquidChain: chain, signatureChainId: chainId, destination: user, amount: text, time: time };
      return post("/exchange", { action: action, nonce: time, signature: { r: "0x" + hex(b.subarray(0, 32)), s: "0x" + hex(b.subarray(32, 64)), v: b[64] < 27 ? b[64] + 27 : b[64] } });
    }).then(function (res) {
      if (!res || res.status !== "ok") throw new Error((res && typeof res.response === "string" && res.response) || "Hyperliquid did not accept the withdrawal");
      return { amount: Number(amount) / 1e6 };
    });
  }

  root.TesseraHL = {
    TESTNET: TESTNET, API: API,
    meta: meta, mids: mids, account: account, openOrders: openOrders, fills: fills,
    loadAgent: loadAgent, forgetAgent: forgetAgent, approveAgent: approveAgent,
    walletUsdc: walletUsdc, gasInfo: gasInfo, deposit: deposit, sendUsdc: sendUsdc, withdraw: withdraw, MIN_DEPOSIT: MIN_DEPOSIT, BRIDGE: ARB.BRIDGE,
    setLeverage: setLeverage, marketOrder: marketOrder, protect: protect, cancelTriggers: cancelTriggers,
    roundPx: roundPx, floorSz: floorSz, wire: wire,
    _test: { usdcUnits: usdcUnits, unitsText: unitsText, SEL: SEL, signRaw: sign, keccak256: keccak256, hex: hex, unhex: unhex, addressOf: addressOf, actionHash: actionHash, signL1: signL1, pack: pack, orderWire: orderWire }
  };
})(typeof window !== "undefined" ? window : globalThis);
