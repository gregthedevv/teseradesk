/* Tessera Desk — live trading on GMX (Arbitrum) straight from your wallet.
   There is no exchange account and no deposit step: when you approve a trade, your wallet sends one
   transaction that moves the USDC margin from your wallet into the GMX order and creates the order,
   together with its stop loss. GMX keepers execute it a few seconds later.
   Addresses, ABI and order rules follow GMX's own interface SDK (github.com/gmx-io/gmx-interface).
   This site never holds your funds or keys: every transaction is shown and signed in your wallet. */
(function (root) {
  "use strict";

  var CHAIN_ID = 42161, CHAIN_HEX = "0xa4b1";
  var API = "https://arbitrum.gmxapi.io";
  var ADDR = {
    ExchangeRouter: "0x6776c2b52179BC737193DE3bc75262681006AA27",
    OrderVault: "0x31eF83a530Fde1B38EE9A18093A333D8Bbbc40D5",
    SyntheticsRouter: "0x7452c558d45f8afC8c83dAe62C3f8A5BE19c71f6", // the contract that is allowed to pull your USDC
    DataStore: "0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8",
    USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1"
  };
  // GMX markets with USDC as the short/collateral token. `long` is the token profits of a long are paid in.
  var MARKETS = {
    BTC: { market: "0x47c031236e19d024b42f8AE6780E44A573170703", index: "0x47904963fc8b2340414262125aF798B9655E58Cd", long: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", decimals: 8 },
    ETH: { market: "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336", index: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", long: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18 },
    SOL: { market: "0x09400D9DB990D5ed3f35D7be61DfAEB900Af03C9", index: "0x2bcC6D6CdBbDC0a4071e48bb3B969b06B3330c07", long: "0x2bcC6D6CdBbDC0a4071e48bb3B969b06B3330c07", decimals: 9 },
    HYPE: { market: "0xBcb8FE13d02b023e8f94f6881Cc0192fd918A5C0", index: "0xfDFA0A749dA3bCcee20aE0B4AD50E39B26F58f7C", long: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", decimals: 8 }
  };
  var ORDER = { MarketIncrease: 2, MarketDecrease: 4, LimitDecrease: 5, StopLossDecrease: 6 };
  var ZERO = "0x0000000000000000000000000000000000000000", ZERO32 = "0x" + "0".repeat(64);
  var USD = 10n ** 30n, MAX = (1n << 256n) - 1n;
  var SLIPPAGE_BPS = 100n; // 1%: the order is cancelled (margin returned) if the price moves further than this

  var ROUTER_ABI = [
    "function multicall(bytes[] data) payable returns (bytes[] results)",
    "function sendWnt(address receiver, uint256 amount) payable",
    "function sendTokens(address token, address receiver, uint256 amount) payable",
    "function createOrder(((address receiver,address cancellationReceiver,address callbackContract,address uiFeeReceiver,address market,address initialCollateralToken,address[] swapPath) addresses,(uint256 sizeDeltaUsd,uint256 initialCollateralDeltaAmount,uint256 triggerPrice,uint256 acceptablePrice,uint256 executionFee,uint256 callbackGasLimit,uint256 minOutputAmount,uint256 validFromTime) numbers,uint8 orderType,uint8 decreasePositionSwapType,bool isLong,bool shouldUnwrapNativeToken,bool autoCancel,bytes32 referralCode,bytes32[] dataList) params) payable returns (bytes32)",
    "function router() view returns (address)"
  ];
  var ERC20_ABI = ["function balanceOf(address) view returns (uint256)", "function allowance(address owner, address spender) view returns (uint256)", "function approve(address spender, uint256 amount) returns (bool)"];
  var STORE_ABI = ["function getUint(bytes32 key) view returns (uint256)"];

  /* ---------- ethers is only downloaded when Live mode is opened ---------- */
  var E = null, loading = null;
  function load() {
    if (E) return Promise.resolve(E);
    if (root.ethers) { E = root.ethers; return Promise.resolve(E); }
    if (loading) return loading;
    loading = new Promise(function (ok, fail) {
      var s = document.createElement("script");
      s.src = "/vendor/ethers.umd.min.js";
      s.onload = function () { E = root.ethers; if (E) ok(E); else fail(new Error("The wallet library did not load")); };
      s.onerror = function () { loading = null; fail(new Error("The wallet library could not be downloaded")); };
      document.head.appendChild(s);
    });
    return loading;
  }
  function coinOf(marketAddress) {
    var a = String(marketAddress).toLowerCase();
    for (var c in MARKETS) if (MARKETS[c].market.toLowerCase() === a) return c;
    return null;
  }
  function getJson(path) {
    return fetch(API + path).then(function (r) { if (!r.ok) throw new Error("GMX data service answered " + r.status); return r.json(); });
  }
  function num(v, scale) { // big integer string → number, dividing by 10^scale
    if (v == null) return 0;
    var b = BigInt(v), neg = b < 0n; if (neg) b = -b;
    var s = 10n ** BigInt(scale), out = Number(b / s) + Number(b % s) / Number(s);
    return neg ? -out : out;
  }

  /* ---------- prices (USD × 1e30 per whole token, as GMX's API gives them) ---------- */
  function prices() {
    return getJson("/v1/prices/tickers").then(function (j) {
      var map = {}, out = {}, k;
      for (k in j.prices) map[k.toLowerCase()] = j.prices[k];
      function at(addr) { var p = map[addr.toLowerCase()]; if (!p) throw new Error("No GMX price for " + addr); return { min: BigInt(p.minPrice), max: BigInt(p.maxPrice) }; }
      for (var c in MARKETS) out[c] = at(MARKETS[c].index);
      out.USDC = at(ADDR.USDC); out.NATIVE = at(ADDR.WETH);
      return out;
    });
  }

  /* ---------- wallet / chain ---------- */
  function onArbitrum(eth) { return eth.request({ method: "eth_chainId" }).then(function (id) { return (typeof id === "number" ? id : parseInt(id, /^0x/i.test(id) ? 16 : 10)) === CHAIN_ID; }); }
  function switchChain(eth) {
    return eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] }).catch(function (e) {
      if (e && (e.code === 4902 || /unrecognized|not added/i.test(String(e.message)))) {
        return eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: CHAIN_HEX, chainName: "Arbitrum One",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://arb1.arbitrum.io/rpc"], blockExplorerUrls: ["https://arbiscan.io"] }] });
      }
      throw e;
    });
  }

  /* ---------- account: wallet balances + GMX positions ---------- */
  function positions(user) {
    return getJson("/v1/positions?address=" + user + "&includeRelatedOrders=true").then(function (list) {
      return (list || []).map(function (p) {
        var coin = coinOf(p.marketAddress), m = coin && MARKETS[coin];
        var sizeUsd = num(p.sizeInUsd, 30), margin = num(p.collateralUsd, 30);
        var pos = { coin: coin || "other", known: !!m, raw: p, side: p.isLong ? "long" : "short", sizeUsd: sizeUsd, margin: margin,
          size: m ? num(p.sizeInTokens, m.decimals) : 0, entry: num(p.entryPrice, 30), mark: num(p.markPrice, 30), liq: num(p.liquidationPrice, 30),
          pnl: num(p.pnlAfterFees != null ? p.pnlAfterFees : p.pnl, 30), net: p.netValue != null ? num(p.netValue, 30) : margin,
          lev: margin > 0 ? Math.round(sizeUsd / margin * 10) / 10 : 0, usdcCollateral: String(p.collateralTokenAddress).toLowerCase() === ADDR.USDC.toLowerCase(), sl: 0 };
        if (m) (p.relatedOrders || []).forEach(function (o) {
          if (Number(o.orderType) !== ORDER.StopLossDecrease) return;
          var t = num(BigInt(o.triggerPrice) * 10n ** BigInt(m.decimals), 30);
          if (pos.mark > 0 && t > pos.mark / 10 && t < pos.mark * 10) pos.sl = t; // ignore a value in an unexpected format
        });
        return pos;
      }).filter(function (p) { return p.sizeUsd > 0; });
    });
  }
  function account(eth, user) {
    return load().then(function () { return onArbitrum(eth); }).then(function (ok) {
      if (!ok) return { wrongChain: true };
      var provider = new E.BrowserProvider(eth), usdc = new E.Contract(ADDR.USDC, ERC20_ABI, provider);
      return Promise.all([usdc.balanceOf(user), provider.getBalance(user), positions(user)]).then(function (r) {
        var free = num(r[0], 6), pos = r[2];
        return { free: free, eth: num(r[1], 18), pos: pos, equity: pos.reduce(function (s, p) { return s + p.net; }, free) };
      });
    });
  }

  /* ---------- execution fee: what GMX keepers are paid to execute an order (any excess is refunded) ---------- */
  var gasCache = null;
  function gasLimits(provider) {
    if (gasCache && Date.now() - gasCache.at < 300000) return Promise.resolve(gasCache.v);
    var store = new E.Contract(ADDR.DataStore, STORE_ABI, provider);
    var key = function (s) { return E.keccak256(E.AbiCoder.defaultAbiCoder().encode(["string"], [s])); };
    var names = ["INCREASE_ORDER_GAS_LIMIT", "DECREASE_ORDER_GAS_LIMIT", "SINGLE_SWAP_GAS_LIMIT", "ESTIMATED_GAS_FEE_BASE_AMOUNT_V2_1", "ESTIMATED_GAS_FEE_PER_ORACLE_PRICE", "ESTIMATED_GAS_FEE_MULTIPLIER_FACTOR"];
    return Promise.all(names.map(function (n) { return store.getUint(key(n)); })).then(function (v) {
      var out = { increase: v[0], decrease: v[1], swap: v[2], base: v[3], perOracle: v[4], multiplier: v[5] };
      if (out.increase === 0n || out.decrease === 0n) throw new Error("GMX fee settings could not be read. The contracts may have changed");
      gasCache = { at: Date.now(), v: out };
      return out;
    });
  }
  function execFee(gl, gasPrice, isIncrease, swaps) {
    var estimated = (isIncrease ? gl.increase : gl.decrease) + gl.swap * BigInt(swaps);
    var limit = gl.base + gl.perOracle * (3n + BigInt(swaps)) + estimated * gl.multiplier / USD;
    return limit * gasPrice * 13n / 10n; // GMX's interface adds 20% on Arbitrum; 30% here, the excess comes back
  }

  /* ---------- building orders (mirrors buildIncreaseOrderPayload / buildDecreaseOrderPayload in GMX's SDK) ---------- */
  function contractPrice(usdPrice30, decimals) { return usdPrice30 / 10n ** BigInt(decimals); }
  function usdToPrice30(usd) { return BigInt(Math.round(usd * 1e8)) * 10n ** 22n; }
  function withSlippage(price, isIncrease, isLong) {
    var up = isIncrease ? isLong : !isLong;
    return price * (10000n + (up ? SLIPPAGE_BPS : -SLIPPAGE_BPS)) / 10000n;
  }
  function orderParams(o) {
    return {
      addresses: { receiver: o.account, cancellationReceiver: ZERO, callbackContract: ZERO, uiFeeReceiver: ZERO, market: o.market, initialCollateralToken: ADDR.USDC, swapPath: [] },
      numbers: { sizeDeltaUsd: o.sizeDeltaUsd, initialCollateralDeltaAmount: o.collateral || 0n, triggerPrice: o.triggerPrice || 0n, acceptablePrice: o.acceptablePrice,
        executionFee: o.fee, callbackGasLimit: 0n, minOutputAmount: 0n, validFromTime: 0n },
      orderType: o.type, decreasePositionSwapType: o.swapType || 0, isLong: o.isLong, shouldUnwrapNativeToken: false, autoCancel: !!o.autoCancel, referralCode: ZERO32, dataList: []
    };
  }
  // A long's profit is paid in the market's long token: ask GMX to swap it so everything comes back as USDC.
  function payoutSwap(isLong) { return isLong ? 1 : 0; }
  function encode(calls) {
    var I = new E.Interface(ROUTER_ABI), data = [], value = 0n;
    calls.forEach(function (o) {
      data.push(I.encodeFunctionData("sendWnt", [ADDR.OrderVault, o.fee])); value += o.fee;
      if (o.collateral && o.collateral > 0n && o.type === ORDER.MarketIncrease) data.push(I.encodeFunctionData("sendTokens", [ADDR.USDC, ADDR.OrderVault, o.collateral]));
      data.push(I.encodeFunctionData("createOrder", [orderParams(o)]));
    });
    return { data: data, value: value, callData: I.encodeFunctionData("multicall", [data]) };
  }
  // The full plan for opening a position, as numbers. Nothing is sent here.
  function buildOpen(p, px, gl, gasPrice) {
    var m = MARKETS[p.coin];
    if (!m) throw new Error("This market is not supported");
    var collateral = BigInt(Math.round(p.margin * 1e6));
    var collateralUsd = collateral * px.USDC.min / 10n ** 6n;
    var sizeDeltaUsd = collateralUsd * BigInt(p.lev);
    var ref = p.isLong ? px[p.coin].max : px[p.coin].min;
    var feeInc = execFee(gl, gasPrice, true, 0), feeDec = execFee(gl, gasPrice, false, p.isLong ? 1 : 0);
    var common = { account: p.account, market: m.market, isLong: p.isLong };
    var calls = [Object.assign({ type: ORDER.MarketIncrease, sizeDeltaUsd: sizeDeltaUsd, collateral: collateral, fee: feeInc,
      acceptablePrice: contractPrice(withSlippage(ref, true, p.isLong), m.decimals) }, common)];
    function trigger(type, usd) {
      calls.push(Object.assign({ type: type, sizeDeltaUsd: sizeDeltaUsd, fee: feeDec, triggerPrice: contractPrice(usdToPrice30(usd), m.decimals),
        acceptablePrice: p.isLong ? 0n : MAX, swapType: payoutSwap(p.isLong), autoCancel: true }, common));
    }
    if (p.sl > 0) trigger(ORDER.StopLossDecrease, p.sl);
    if (p.tp > 0) trigger(ORDER.LimitDecrease, p.tp);
    var enc = encode(calls);
    return { calls: calls, collateral: collateral, sizeDeltaUsd: sizeDeltaUsd, value: enc.value, data: enc.data, callData: enc.callData, sizeUsd: num(sizeDeltaUsd, 30), feeEth: num(enc.value, 18) };
  }
  function buildClose(p, px, gl, gasPrice) {
    var m = MARKETS[p.coin];
    if (!m) throw new Error("This market is not supported");
    var ref = p.isLong ? px[p.coin].min : px[p.coin].max;
    var enc = encode([{ type: ORDER.MarketDecrease, account: p.account, market: m.market, isLong: p.isLong, sizeDeltaUsd: BigInt(p.sizeInUsd),
      fee: execFee(gl, gasPrice, false, p.isLong ? 1 : 0), acceptablePrice: contractPrice(withSlippage(ref, false, p.isLong), m.decimals), swapType: payoutSwap(p.isLong) }]);
    return { value: enc.value, data: enc.data, callData: enc.callData, feeEth: num(enc.value, 18) };
  }

  /* ---------- sending ---------- */
  function session(eth, user) {
    return load().then(function () { return onArbitrum(eth); }).then(function (ok) {
      if (!ok) throw new Error("Switch your wallet to Arbitrum first");
      var provider = new E.BrowserProvider(eth);
      return Promise.all([provider.getSigner(user), gasLimits(provider), provider.getFeeData(), prices()]).then(function (r) {
        var gasPrice = r[2].gasPrice || r[2].maxFeePerGas;
        if (!gasPrice) throw new Error("The wallet did not report a gas price");
        var router = new E.Contract(ADDR.ExchangeRouter, ROUTER_ABI, r[0]);
        // safety check: the router must still be wired to the contract we give the USDC allowance to
        return router.router().then(function (wired) {
          if (String(wired).toLowerCase() !== ADDR.SyntheticsRouter.toLowerCase()) throw new Error("GMX contracts have changed. Trading is paused until this site is updated");
          return { provider: provider, signer: r[0], gl: r[1], gasPrice: gasPrice, px: r[3], router: router };
        });
      });
    });
  }
  // p: { account, coin, isLong, margin (USDC), lev, sl, tp, allowance (USDC to approve at most) }
  function open(eth, p, step) {
    step = step || function () {};
    return session(eth, p.account).then(function (s) {
      var plan = buildOpen(p, s.px, s.gl, s.gasPrice), usdc = new E.Contract(ADDR.USDC, ERC20_ABI, s.signer);
      return Promise.all([usdc.balanceOf(p.account), usdc.allowance(p.account, ADDR.SyntheticsRouter), s.provider.getBalance(p.account)]).then(function (r) {
        if (r[0] < plan.collateral) throw new Error("Not enough USDC in your wallet on Arbitrum");
        if (r[2] < plan.value) throw new Error("Not enough ETH on Arbitrum for the GMX execution fee (about " + plan.feeEth.toFixed(5) + " ETH) and gas");
        if (r[1] >= plan.collateral) return;
        var cap = BigInt(Math.round(Math.max(p.margin, p.allowance || 0) * 1e6));
        step("Allow GMX to use up to " + num(cap, 6) + " USDC: confirm in your wallet…");
        return usdc.approve(ADDR.SyntheticsRouter, cap).then(function (tx) { step("Waiting for the allowance to confirm…"); return tx.wait(); });
      }).then(function () {
        step("Confirm the order in your wallet…");
        return s.router.multicall(plan.data, { value: plan.value });
      }).then(function (tx) {
        step("Order sent. Waiting for Arbitrum to confirm…");
        return tx.wait().then(function (rc) {
          if (rc && rc.status === 0) throw new Error("The transaction failed on Arbitrum. Your USDC was not used");
          return { hash: tx.hash, sizeUsd: plan.sizeUsd };
        });
      });
    });
  }
  // pos: a position from account()
  function close(eth, user, pos, step) {
    step = step || function () {};
    return session(eth, user).then(function (s) {
      var plan = buildClose({ account: user, coin: pos.coin, isLong: pos.side === "long", sizeInUsd: pos.raw.sizeInUsd }, s.px, s.gl, s.gasPrice);
      step("Confirm the close in your wallet…");
      return s.router.multicall(plan.data, { value: plan.value }).then(function (tx) {
        step("Close sent. Waiting for Arbitrum to confirm…");
        return tx.wait().then(function (rc) {
          if (rc && rc.status === 0) throw new Error("The transaction failed on Arbitrum. The position is unchanged");
          return { hash: tx.hash };
        });
      });
    });
  }
  // GMX executes a few seconds after the transaction: wait until the position shows up (or is gone)
  function waitFor(user, coin, wantOpen, ms) {
    var until = Date.now() + (ms || 60000);
    function tick() {
      return positions(user).then(function (list) {
        var has = list.some(function (p) { return p.coin === coin; });
        if (has === wantOpen) return true;
        if (Date.now() > until) return false;
        return new Promise(function (ok) { setTimeout(ok, 3000); }).then(tick);
      }, function () {
        if (Date.now() > until) return false;
        return new Promise(function (ok) { setTimeout(ok, 3000); }).then(tick);
      });
    }
    return tick();
  }

  root.TesseraGMX = {
    ADDR: ADDR, MARKETS: MARKETS, ORDER: ORDER, CHAIN_ID: CHAIN_ID,
    load: load, prices: prices, onArbitrum: onArbitrum, switchChain: switchChain, account: account, positions: positions,
    open: open, close: close, waitFor: waitFor,
    _test: { buildOpen: buildOpen, buildClose: buildClose, execFee: execFee, ROUTER_ABI: ROUTER_ABI, num: num, setEthers: function (e) { E = e; } }
  };
})(typeof window !== "undefined" ? window : globalThis);
